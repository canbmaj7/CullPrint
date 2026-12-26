import { app, BrowserWindow, ipcMain, dialog, protocol, nativeImage, shell } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import exifr from 'exifr';
import { printBackend } from './print';
import { renderPrintRasterFile, type RasterRequest } from './raster';
import { RAW_EXTENSIONS, resolveImageSource } from './raw';
import { readShotInfo } from './shot';
import { readJpegDimensions } from './jpeg';
import { EventStore, isInside } from './events';
import { CameraService } from './camera/service';
import { CardWatcher } from './card/detect';
import { Importer, type ImportedFile, type ImportSource } from './card/importer';
import { orientationAngle, readEmbeddedPreview } from './card/preview';
import { scanCard } from './card/scan';
import type { CardScan } from '../src/utils/card';
import type { PrintRequest } from './print/types';
import type { EventEndOptions, EventPatch, EventStartInput } from '../src/utils/event';

// sharp (libvips) opsiyonel: yüklenemezse platformun yerel küçük resim API'sine, o da yoksa orijinale düşülür
let sharpModule: typeof import('sharp') | null | undefined;
async function loadSharp() {
  if (sharpModule === undefined) {
    try {
      sharpModule = (await import('sharp')).default;
    } catch (err) {
      console.warn('CullPrint: sharp yüklenemedi, yedek küçük resim yoluna düşülüyor:', err);
      sharpModule = null;
    }
  }
  return sharpModule;
}

const thumbJobs = new Map<string, Promise<Buffer>>();

// Aynı anda en çok bu kadar küçük resim üretilir: sharp, dosya işlemleriyle aynı 4 iş parçacığını kullanır; hepsini
// doldurursa kart/klasör yoklaması ve dosya okuma bekler. Büyük önizleme (kullanıcının baktığı kare) sıranın önüne geçer.
const MAX_THUMB_JOBS = 3;
let activeThumbJobs = 0;
const waitingThumbs: { isLarge: boolean; start: () => void }[] = [];

async function withThumbSlot<T>(isLarge: boolean, work: () => Promise<T>): Promise<T> {
  if (activeThumbJobs >= MAX_THUMB_JOBS) {
    await new Promise<void>((start) => {
      const firstSmall = waitingThumbs.findIndex((w) => !w.isLarge);
      if (isLarge && firstSmall !== -1) waitingThumbs.splice(firstSmall, 0, { isLarge, start });
      else waitingThumbs.push({ isLarge, start });
    });
  } else {
    activeThumbJobs++;
  }
  try {
    return await work();
  } finally {
    const next = waitingThumbs.shift();
    if (next) next.start(); // yer doğrudan sıradakine geçer
    else activeThumbJobs--;
  }
}

/** Karttaki kareler ve alt şerit için: gömülü önizlemeden küçültür (tam dosyayı okumadan). Önizleme yoksa null. */
async function generateFastThumbnail(filePath: string, size: number, cachePath: string): Promise<Buffer | null> {
  const sharp = await loadSharp();
  const preview = sharp && (await readEmbeddedPreview(filePath).catch(() => null));
  if (!sharp || !preview) return null;
  try {
    const buffer = await sharp(preview.data)
      .rotate(orientationAngle(preview.orientation))
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    await fs.promises.writeFile(cachePath, buffer);
    return buffer;
  } catch {
    return null; // bozuk önizleme: tam dosyadan üretilir
  }
}

async function generateThumbnail(filePath: string, size: number, cachePath: string): Promise<Buffer> {
  let buffer: Buffer;
  const sharp = await loadSharp();
  if (sharp) {
    // rotate(): EXIF yönünü piksellere uygular, önizleme baskı raster'ıyla tutarlı kalır
    buffer = await sharp(filePath)
      .rotate()
      .resize(size, size, { fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 86 })
      .toBuffer();
  } else if (typeof nativeImage.createThumbnailFromPath === 'function') {
    const img = await nativeImage.createThumbnailFromPath(filePath, { width: size, height: size });
    buffer = img.toJPEG(86);
  } else {
    // Linux'ta yerel API yok: orijinali sun (yavaş ama doğru), önbelleğe yazma
    return fs.promises.readFile(filePath);
  }
  await fs.promises.writeFile(cachePath, buffer);
  return buffer;
}

// Küçük resim önbelleği diskte tutulur: /tmp birçok dağıtımda RAM (tmpfs) üzerindedir
const THUMB_CACHE_DIR =
  process.platform === 'linux'
    ? path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'cullprint', 'thumbs')
    : path.join(app.getPath('userData'), 'thumb-cache');
const SPOOL_DIR = path.join(os.tmpdir(), 'cullprint-spool');
// RAW (ARW) dosyalarından çıkarılan gömülü JPEG'ler; THUMB_CACHE_DIR altında olduğu için açılış/kapanışta onunla silinir
const RAW_CACHE_DIR = path.join(THUMB_CACHE_DIR, 'raw');
// Listeye alınan dosya türleri: RAW'larda önizleme ve baskı gömülü tam boyutlu JPEG'den üretilir (electron/raw.ts)
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', ...RAW_EXTENSIONS]);
// Çalışma süresince son baskı dosyaları inceleme/hata ayıklama için tutulur; CUPS dosyayı lp anında kendi dizinine kopyalar
const SPOOL_KEEP_COUNT = 20;

// Geçici dosyalar (baskı raster'ları, küçük resimler) yalnızca bu çalıştırmaya aittir:
// kapanışta silinir; çökme ya da zorla kapatma artıkları bir sonraki açılışta silinir.
function removeTempFiles() {
  for (const dir of [SPOOL_DIR, THUMB_CACHE_DIR, path.join(os.tmpdir(), 'cullprint-thumbs')]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2 });
    } catch (err) {
      // Windows'ta hâlâ açık bir dosya (ör. süren baskı) silinemeyebilir; sonraki açılışta silinir
      console.warn('Geçici dosyalar silinemedi:', dir, err);
    }
  }
}

async function pruneSpoolDir() {
  try {
    const names = (await fs.promises.readdir(SPOOL_DIR)).filter((n) => n.startsWith('spool_'));
    const files = await Promise.all(
      names.map(async (name) => {
        const filePath = path.join(SPOOL_DIR, name);
        return { filePath, mtimeMs: (await fs.promises.stat(filePath)).mtimeMs };
      })
    );
    files.sort((a, b) => b.mtimeMs - a.mtimeMs);
    await Promise.all(files.slice(SPOOL_KEEP_COUNT).map((f) => fs.promises.unlink(f.filePath).catch(() => {})));
  } catch {
    // dizin henüz yoksa sorun değil
  }
}

function getJpegDimensions(buffer: Buffer) {
  let offset = 2;
  // SOF segmenti tamponun (ilk 64 KB) dışındaysa null döner; büyük EXIF'li dosyalarda (ör. Fujifilm) olur
  while (offset + 9 <= buffer.length) {
    if (buffer[offset] !== 0xff) break;
    const marker = buffer[offset + 1];
    if (marker === 0xc0 || marker === 0xc2) {
      const height = buffer.readUInt16BE(offset + 5);
      const width = buffer.readUInt16BE(offset + 7);
      return { width, height };
    }
    const len = buffer.readUInt16BE(offset + 2);
    offset += 2 + len;
  }
  return null;
}

async function parseImageInfo(filePath: string) {
  let orientation = 1;
  let width = 6000;
  let height = 4000;

  try {
    // RAW'da boyut ve yön, çıkarılmış gömülü JPEG'den okunur (yön APP1 olarak yazılıdır)
    const source = await resolveImageSource(filePath, RAW_CACHE_DIR);
    const fd = await fs.promises.open(source, 'r');
    let buffer: Buffer;
    let dims: { width: number; height: number } | null;
    try {
      buffer = Buffer.alloc(65536);
      await fd.read(buffer, 0, 65536, 0);
      // 1. JPEG işaretlerinden boyut: önce ilk 64 KB, büyük EXIF'li dosyalarda bölümler atlanarak dosyadan
      dims = getJpegDimensions(buffer) ?? (await readJpegDimensions(fd));
    } finally {
      await fd.close();
    }
    // JPEG değilse (PNG/WebP vb.) ya da bulunamazsa sharp ile başlık okunur
    if (dims) {
      width = dims.width;
      height = dims.height;
    } else {
      const sharp = await loadSharp();
      if (sharp) {
        try {
          const meta = await sharp(source).metadata();
          if (meta.width && meta.height) {
            width = meta.width;
            height = meta.height;
          }
          if (meta.orientation) orientation = meta.orientation;
        } catch {
          // okunamazsa varsayılan boyutlar kalır
        }
      }
    }

    // 2. EXIF yön bilgisi (Buffer üzerinden exifr)
    try {
      // exifr.parse değeri metne çevirir ('Rotate 270 CW'); orientation() sayıyı (1-8) verir
      const exifOrientation = await exifr.orientation(buffer);
      if (exifOrientation) {
        orientation = exifOrientation;
      }
    } catch {
      // EXIF yoksa varsayılan devam
    }
  } catch (err) {
    console.warn('Metadata okuma hatası:', filePath, err);
  }

  if (orientation === 6 || orientation === 8) {
    const tmp = width;
    width = height;
    height = tmp;
  }
  const isLandscape = width >= height;

  return { orientation, width, height, isLandscape, shot: await readShotInfo(filePath) };
}

// Custom protocol for serving local media securely
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      corsEnabled: true,
    },
  },
  {
    scheme: 'media-thumb',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      corsEnabled: true,
    },
  },
]);

let mainWindow: BrowserWindow | null = null;

// Süren ve biten etkinlikler (fotoğraf kopyalanmaz; yalnızca ayarlar ve baskı günlüğü)
const eventStore = new EventStore(path.join(app.getPath('userData'), 'events'), (error) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('event-save-status', error);
});

const sendToWindow = (channel: string, payload: unknown) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
};

// Kablosuz kamera: FTP sunucusu yalnızca kamera kaynaklı etkinlik açıkken çalışır
const cameraService = new CameraService(
  path.join(app.getPath('userData'), 'camera.json'),
  path.join(app.getPath('pictures'), 'CullPrint'),
  {
    onStatus: (status) => sendToWindow('camera-status', status),
    onFile: (file) => {
      // Klasör izleyicisi de görür (2 sn); bu yol kameradan baskı isteğini beklemeden iletir
      const receivedAt = Date.now();
      void (async () => {
        try {
          const stat = await fs.promises.stat(file.path);
          const meta = await parseImageInfo(file.path);
          sendToWindow('camera-file', {
            file: { name: file.name, path: file.path, size: stat.size, lastModified: stat.mtimeMs, ...meta },
            resent: file.resent,
            receivedAt,
          });
        } catch (err) {
          console.error('Kameradan gelen dosya okunamadı:', file.path, err);
        }
      })();
    },
  }
);

// SD kart: takılınca arayüze bildirilir; seçilen kareler etkinlik klasörüne arka planda kopyalanır
const cardWatcher = new CardWatcher((cards) => sendToWindow('cards-changed', cards));
const importer = new Importer(
  (status) => sendToWindow('import-status', status),
  () => cardWatcher.current.map((c) => c.root)
);

// Arayüz süreci çökerse beyaz ekranda kalma: kayıt korunur, pencere karşılama ekranıyla yeniden açılır.
// Açılır açılmaz yine çökerse sonsuz döngüye girme.
const RENDERER_RELOAD_MIN_MS = 15000;
let lastRendererReload = 0;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0d0f12',
    title: 'CullPrint',
    // Pencere/görev çubuğu ikonu (Windows ve macOS paket ikonunu kullanır; Linux'ta gerekli)
    icon: path.join(__dirname, process.env.VITE_DEV_SERVER_URL ? '../public/icon.png' : '../dist/icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  // F12 veya Ctrl+Shift+I ile konsolu açabilme
  mainWindow.webContents.on('before-input-event', (_event, input) => {
    if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
      mainWindow?.webContents.toggleDevTools();
    }
  });

  // Remove default menu for maximum workspace & clean look
  mainWindow.setMenuBarVisibility(false);

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return;
    console.error('Arayüz süreci kapandı:', details.reason);
    eventStore.markRendererGone();
    stopFolderWatch();
    if (Date.now() - lastRendererReload < RENDERER_RELOAD_MIN_MS) return;
    lastRendererReload = Date.now();
    mainWindow?.webContents.reload();
  });
  // Windows oturumu kapanırken will-quit gelmez
  mainWindow.on('session-end', () => eventStore.closeSync());
}

// Tek örnek: ikinci açılış mevcut pencereyi öne getirir. Geçici dosya temizliği başka bir örneğin
// kullandığı dosyaları silmesin diye şart (app.exit: will-quit ve temizlik çalışmadan çıkar).
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  // Etkinlik kaydı eşzamansız yazılır: kapanış, son hâl ve "düzgün kapandı" işareti diske inene dek bekletilir
  let eventsClosed = false;
  app.on('will-quit', (event) => {
    if (!eventsClosed) {
      event.preventDefault();
      void Promise.all([eventStore.close(), cameraService.stop()])
        .catch((err) => console.error('Etkinlik kapanışta kaydedilemedi:', err))
        .finally(() => {
          eventsClosed = true;
          // Bekleyen kayıt yoksa buraya will-quit daha bitmeden gelinir; o anda çağrılan quit yok sayılır
          setImmediate(() => app.quit());
        });
      return;
    }
    removeTempFiles();
  });
}

app.whenReady().then(() => {
  if (!hasInstanceLock) return;
  // Önceki çalıştırmanın (çökme/zorla kapatma) artıklarını sil
  removeTempFiles();
  fs.mkdirSync(THUMB_CACHE_DIR, { recursive: true });
  fs.mkdirSync(SPOOL_DIR, { recursive: true });
  try {
    eventStore.load();
  } catch (err) {
    console.error('Etkinlik dizini açılamadı:', err); // etkinlik başlatılırken kullanıcıya hata gösterilir
  }

  // Register 'media://' protocol handler with direct fs reading
  protocol.handle('media', async (request) => {
    try {
      // Strip 'media://' or 'media:///'
      let raw = request.url.replace(/^media:\/\/+/, '');
      if (process.platform !== 'win32' && !raw.startsWith('/')) {
        raw = '/' + raw;
      }
      let filePath = decodeURIComponent(raw);

      // On Windows: /C:/path -> C:/path
      if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(filePath)) {
        filePath = filePath.slice(1);
      }

      if (!fs.existsSync(filePath)) {
        console.error('CullPrint: Dosya diskte bulunamadı:', filePath);
        return new Response('File not found: ' + filePath, { status: 404 });
      }

      filePath = await resolveImageSource(filePath, RAW_CACHE_DIR);
      const buffer = await fs.promises.readFile(filePath);
      const ext = path.extname(filePath).toLowerCase();
      const mimeTypes: Record<string, string> = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
      };

      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': mimeTypes[ext] || 'image/jpeg',
          'Content-Length': String(buffer.length),
        },
      });
    } catch (err) {
      console.error('CullPrint Media Protocol Hatası:', err);
      return new Response('Media load error', { status: 500 });
    }
  });

  // Register 'media-thumb://' protocol handler for cached thumbnail generation
  protocol.handle('media-thumb', async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get('path');
      const sizeParam = url.searchParams.get('size');

      if (!rawPath) {
        return new Response('File path missing', { status: 400 });
      }

      let filePath = rawPath;
      try {
        filePath = decodeURIComponent(rawPath);
      } catch {
        filePath = rawPath;
      }

      if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(filePath)) {
        filePath = filePath.slice(1);
      }

      if (!fs.existsSync(filePath) && fs.existsSync(rawPath)) {
        filePath = rawPath;
      }

      if (!fs.existsSync(filePath)) {
        console.error('CullPrint: Dosya diskte bulunamadı:', filePath);
        return new Response('File not found: ' + filePath, { status: 404 });
      }

      const size = parseInt(sizeParam || '240', 10) || 240;
      const isFast = url.searchParams.get('fast') === '1'; // karttan seçim penceresi ve alt şerit
      const stat = await fs.promises.stat(filePath);

      const hash = crypto
        .createHash('sha1')
        .update(`${filePath}:${stat.mtimeMs}:${size}${isFast ? ':fast' : ''}`)
        .digest('hex');
      const cachePath = path.join(THUMB_CACHE_DIR, `${hash}.jpg`);

      if (fs.existsSync(cachePath)) {
        const cachedBuffer = await fs.promises.readFile(cachePath);
        return new Response(cachedBuffer, {
          status: 200,
          headers: {
            'Content-Type': 'image/jpeg',
            'Content-Length': String(cachedBuffer.length),
          },
        });
      }

      // Aynı küçük resim için eşzamanlı istekler (önden yükleme + gerçek istek) tek üretimi paylaşır
      let pending = thumbJobs.get(cachePath);
      if (!pending) {
        const original = filePath;
        pending = withThumbSlot(size >= 1000, async () => {
          const fast = isFast ? await generateFastThumbnail(original, size, cachePath) : null;
          return fast ?? generateThumbnail(await resolveImageSource(original, RAW_CACHE_DIR), size, cachePath);
        }).finally(() => thumbJobs.delete(cachePath));
        thumbJobs.set(cachePath, pending);
      }
      const buffer = await pending;

      return new Response(buffer, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Content-Length': String(buffer.length),
        },
      });
    } catch (err) {
      console.error('CullPrint Thumbnail Protocol Hatası:', err);
      return new Response('Thumbnail load error', { status: 500 });
    }
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// IPC Handlers

// 1. Select Folder Dialog
ipcMain.handle('select-folder', async () => {
  if (!mainWindow) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ['openDirectory'],
    title: 'Fotoğraf Klasörü Seçin (SD Kart / Disk)',
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// 2. Read Folder for Images
// Yükleme ilerlemesi: arayüzde klasör/dosya yüklenirken çubuk gösterilir ('load-progress')
const LOAD_CONCURRENCY = 6;

function makeProgressReporter(sender: Electron.WebContents, total: number) {
  let done = 0;
  let lastSent = 0;
  const send = (force: boolean) => {
    const now = Date.now();
    if (!force && now - lastSent < 80) return;
    lastSent = now;
    if (!sender.isDestroyed()) sender.send('load-progress', { done, total });
  };
  return {
    start: () => send(true),
    step: () => {
      done++;
      send(false);
    },
    finish: () => send(true),
  };
}

// EXIF/boyut okuma ve ARW'den gömülü JPEG çıkarma birkaç dosya paralel yürür; sonuç verilen sıradadır
async function loadImageFiles(sender: Electron.WebContents, paths: string[]) {
  const total = paths.length;
  const progress = makeProgressReporter(sender, total);
  const files: (Record<string, unknown> | undefined)[] = new Array(total);
  let next = 0;
  progress.start();
  const worker = async () => {
    for (;;) {
      const i = next++;
      if (i >= total) return;
      const fullPath = paths[i];
      try {
        const stat = await fs.promises.stat(fullPath);
        const meta = await parseImageInfo(fullPath);
        files[i] = { name: path.basename(fullPath), path: fullPath, size: stat.size, lastModified: stat.mtimeMs, ...meta };
      } catch (err) {
        console.warn('Dosya atlandı:', fullPath, err); // bozuk/silinmiş tek dosya tüm klasörü düşürmesin
      }
      progress.step();
    }
  };
  await Promise.all(Array.from({ length: Math.min(LOAD_CONCURRENCY, total) }, worker));
  progress.finish();
  return files.filter((f): f is Record<string, unknown> => Boolean(f));
}

async function listFolderPaths(folderPath: string): Promise<string[]> {
  const names = await listImageNames(folderPath);
  // Sort naturally by file name (e.g. IMG_0001, IMG_0002)
  names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return names.map((name) => path.join(folderPath, name));
}

async function pathKind(target: string): Promise<'dir' | 'file' | 'missing'> {
  try {
    return (await fs.promises.stat(target)).isDirectory() ? 'dir' : 'file';
  } catch {
    return 'missing';
  }
}

ipcMain.handle('path-kind', (_event, target: string) => pathKind(target));

// Klasör okunamıyorsa (kart çıkarılmış) null döner; boş klasörle karışmasın
ipcMain.handle('read-folder', async (event, folderPath: string) => {
  try {
    return await loadImageFiles(event.sender, await listFolderPaths(folderPath));
  } catch (err) {
    console.error('Klasör okuma hatası:', err);
    return null;
  }
});

/** Dosya ve klasör yolları → fotoğraf dosyaları (klasörün içindekiler, alt klasörler hariç) */
async function expandImagePaths(paths: string[]): Promise<string[]> {
  const expanded: string[] = [];
  for (const target of paths) {
    const kind = await pathKind(target);
    if (kind === 'dir') expanded.push(...(await listFolderPaths(target).catch(() => [])));
    else if (kind === 'file' && IMAGE_EXTENSIONS.has(path.extname(target).toLowerCase())) expanded.push(target);
  }
  return [...new Set(expanded)];
}

// Sürükle-bırak ve etkinliğe önceden eklenmiş dosyalar: klasör verilirse içindeki fotoğraflar açılır
ipcMain.handle('load-files', async (event, paths: string[]) => {
  const kinds = await Promise.all(paths.map(pathKind));
  const missing = kinds.filter((kind) => kind === 'missing').length;
  return { files: await loadImageFiles(event.sender, await expandImagePaths(paths)), missing };
});

// 2b. Klasör izleme: seçili klasöre sonradan düşen fotoğraflar listeye eklenir, silinenler listeden çıkar.
// fs.watch yerine 2 sn'lik yoklama: ağ/kart okuyucu/aktarım araçlarında olay kaçırmaz. Dosya boyutu
// iki yoklamada aynı kalana dek beklenir ki hâlâ yazılmakta olan yarım dosya listeye girmesin.
const WATCH_INTERVAL_MS = 2000;
let folderWatchTimer: NodeJS.Timeout | null = null;

function stopFolderWatch() {
  if (folderWatchTimer) clearInterval(folderWatchTimer);
  folderWatchTimer = null;
}

async function listImageNames(folderPath: string): Promise<string[]> {
  const entries = await fs.promises.readdir(folderPath, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && IMAGE_EXTENSIONS.has(path.extname(e.name).toLowerCase()))
    .map((e) => e.name);
}

// knownNames: arayüzün listeye aldığı dosyalar; klasör okunurken düşen kare arada kaybolmasın
ipcMain.handle('watch-folder', async (_event, folderPath: string, knownNames: string[]) => {
  stopFolderWatch();
  const known = new Set(knownNames);
  const lastSize = new Map<string, number>(); // yazılmakta olabilecek dosyaların önceki yoklamadaki boyutu
  const missingPolls = new Map<string, number>(); // bilinen dosyanın art arda kaç yoklamadır görünmediği
  let busy = false;

  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const ready: { name: string; fullPath: string; size: number; mtimeMs: number }[] = [];
      const names = await listImageNames(folderPath);
      const present = new Set(names);

      // Silinenler: iki yoklama üst üste yoksa kalkmış say (aktarım araçları dosyayı kısa süre yeniden adlandırabilir)
      const removed: string[] = [];
      for (const name of known) {
        if (present.has(name)) {
          missingPolls.delete(name);
          continue;
        }
        const count = (missingPolls.get(name) ?? 0) + 1;
        if (count >= 2) {
          known.delete(name);
          missingPolls.delete(name);
          removed.push(path.join(folderPath, name));
        } else {
          missingPolls.set(name, count);
        }
      }
      if (removed.length > 0 && folderWatchTimer === timer) {
        mainWindow?.webContents.send('folder-removed-files', removed);
      }

      for (const name of names) {
        if (known.has(name)) continue;
        const fullPath = path.join(folderPath, name);
        let stat: fs.Stats;
        try {
          stat = await fs.promises.stat(fullPath);
        } catch {
          continue;
        }
        if (stat.size > 0 && lastSize.get(name) === stat.size) ready.push({ name, fullPath, size: stat.size, mtimeMs: stat.mtimeMs });
        else lastSize.set(name, stat.size);
      }
      if (folderWatchTimer !== timer) return; // bu arada izleme durduruldu/değişti
      const items = [];
      for (const f of ready) {
        known.add(f.name);
        lastSize.delete(f.name);
        const meta = await parseImageInfo(f.fullPath);
        items.push({ name: f.name, path: f.fullPath, size: f.size, lastModified: f.mtimeMs, ...meta });
      }
      if (items.length > 0 && folderWatchTimer === timer) {
        items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        mainWindow?.webContents.send('folder-new-files', items);
      }
    } catch (err) {
      // Klasör geçici yoksa (kart çıkarıldı, silindi) sessizce bekle; listeye dokunma, geri gelince devam eder
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.error('Klasör izleme hatası:', err);
    } finally {
      busy = false;
    }
  }, WATCH_INTERVAL_MS);
  folderWatchTimer = timer;
  return true;
});

ipcMain.handle('unwatch-folder', () => stopFolderWatch());
app.on('will-quit', stopFolderWatch);

// 3–8. Yazıcı işlemleri platforma göre seçilen arka uca devredilir (electron/print/)
ipcMain.handle('get-printers', () => printBackend.getPrinters());
ipcMain.handle('get-printer-options', (_event, printerName: string) => printBackend.getPrinterOptions(printerName));

// 5. Save Temporary Rendered Crop for Printing
ipcMain.handle('save-temp-print-file', async (_event, base64Data: string) => {
  try {
    // base64Data: "data:image/jpeg;base64,..."
    const matches = base64Data.match(/^data:image\/([a-zA-Z]+);base64,(.+)$/);
    if (!matches) throw new Error('Geçersiz Base64 görsel verisi');

    const ext = matches[1] === 'png' ? 'png' : 'jpg';
    const buffer = Buffer.from(matches[2], 'base64');

    await fs.promises.mkdir(SPOOL_DIR, { recursive: true });
    const fileName = `spool_${Date.now()}_${Math.random().toString(36).substring(7)}.${ext}`;
    const filePath = path.join(SPOOL_DIR, fileName);

    await fs.promises.writeFile(filePath, buffer);
    void pruneSpoolDir();
    return filePath;
  } catch (err) {
    console.error('Geçici baskı dosyası kaydedilemedi:', err);
    throw err;
  }
});

// 5b. Baskı raster'ı ana süreçte sharp ile: arayüz iş parçacığı beklemez, orijinal dosyadan okunur.
// sharp yoksa null döner, renderer canvas yoluna düşer (src/utils/rasterizer.ts).
ipcMain.handle(
  'render-print-raster',
  async (
    _event,
    req: RasterRequest
  ) => {
    const sharp = await loadSharp();
    if (!sharp) return null;

    await fs.promises.mkdir(SPOOL_DIR, { recursive: true });
    const filePath = path.join(SPOOL_DIR, `spool_${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`);
    const source = await resolveImageSource(req.filePath, RAW_CACHE_DIR);
    await renderPrintRasterFile(sharp, { ...req, filePath: source }, filePath);
    void pruneSpoolDir();
    return filePath;
  }
);

ipcMain.handle('execute-print', (_event, request: PrintRequest) => printBackend.executePrint(request));
ipcMain.handle('cancel-print-job', (_event, jobId: string) => printBackend.cancelJob(jobId));
ipcMain.handle('set-printer-enabled', (_event, printerName: string, enabled: boolean) =>
  printBackend.setPrinterEnabled(printerName, enabled)
);
ipcMain.handle('get-job-state', (_event, jobId: string) => printBackend.getJobState(jobId));
ipcMain.handle('get-cups-queue', () => printBackend.getQueue());

// 9. Etkinlikler (electron/events.ts)
ipcMain.handle('event-get-current', () => eventStore.getCurrent());
// Etkinlik açılınca kamera kaynağıysa alım başlar; açılamasa da etkinlik açılır (durum arayüzde görünür)
async function syncCamera(record: { camera?: { dir: string }; ownDir?: string } | null) {
  if (record?.ownDir) await fs.promises.mkdir(record.ownDir, { recursive: true }).catch(() => {});
  if (record?.camera) {
    await cameraService.start(record.camera.dir);
  } else {
    await cameraService.stop();
  }
}
ipcMain.handle('event-start', async (_event, input: EventStartInput) => {
  const record = await eventStore.start(input, cameraService.root);
  await syncCamera(record);
  return record;
});
ipcMain.handle('event-resume', async () => {
  const record = await eventStore.resume();
  await syncCamera(record);
  return record;
});
ipcMain.handle('event-update', (_event, id: string, patch: EventPatch, immediate: boolean) =>
  eventStore.update(id, patch, immediate)
);
ipcMain.handle('event-end', async (_event, id: string, options: EventEndOptions = {}) => {
  await importer.cancel();
  // Silinecek klasöre yazan sunucu önce kapanır
  await cameraService.stop();
  return eventStore.end(id, options, cameraService.root);
});
// SD karttan ve sürükleyip bırakarak alma (electron/card/)
ipcMain.handle('card-list', () => {
  cardWatcher.start();
  return cardWatcher.current;
});
ipcMain.handle('card-scan', async (_event, root: string): Promise<CardScan> => {
  if (!cardWatcher.current.some((c) => c.root === root)) throw new Error('Kart takılı değil.');
  const { event } = eventStore.getCurrent();
  return { root, photos: await scanCard(root, event?.imported ?? {}, event?.folderPath ?? null) };
});

function importTarget() {
  const { event } = eventStore.getCurrent();
  if (!event?.folderPath) throw new Error('Etkinliğin klasörü yok.');
  const { id, folderPath } = event;
  const onFile = (file: ImportedFile, isFromCard: boolean) => {
    if (isFromCard) eventStore.markImported(id, file.sourceKey, file.name);
    void parseImageInfo(file.path).then((meta) => {
      // Etkinlik bu arada bittiyse listeye düşmesin; açık listede olan kare arayüzde yinelenmez
      if (eventStore.getCurrent().event?.id !== id) return;
      sendToWindow('folder-new-files', [{ name: file.name, path: file.path, size: file.size, lastModified: file.mtimeMs, ...meta }]);
    });
  };
  return { folder: folderPath, onFile };
}

ipcMain.handle('card-import', async (_event, root: string, rels: string[]) => {
  const { folder, onFile } = importTarget();
  if (!cardWatcher.current.some((c) => c.root === root)) throw new Error('Kart takılı değil.');
  if (path.resolve(folder) === path.resolve(root) || isInside(root, folder)) throw new Error('Etkinliğin klasörü zaten bu kartta.');
  const sources: ImportSource[] = [];
  for (const rel of rels) {
    const full = path.resolve(root, rel);
    if (!isInside(root, full)) continue;
    const stat = await fs.promises.stat(full);
    sources.push({ root, rel, size: stat.size });
  }
  // Çekim sırasıyla insin
  sources.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
  await importer.enqueue(folder, sources, (file) => onFile(file, true));
});
// Pencereye bırakılan dosya ve klasörler; alınacak fotoğraf sayısını döner
ipcMain.handle('import-files', async (_event, targets: string[]): Promise<number> => {
  const { folder, onFile } = importTarget();
  const sources: ImportSource[] = [];
  for (const file of await expandImagePaths(targets)) {
    if (path.resolve(path.dirname(file)) === path.resolve(folder)) continue;
    const stat = await fs.promises.stat(file);
    sources.push({ root: path.dirname(file), rel: path.basename(file), size: stat.size });
  }
  await importer.enqueue(folder, sources, (file) => onFile(file, false));
  return sources.length;
});
ipcMain.handle('import-cancel', () => importer.cancel());
ipcMain.handle('import-dismiss-error', () => importer.dismissError());
app.on('will-quit', () => cardWatcher.stop());

// Etkinliğin fotoğraf klasörünü dosya yöneticisinde açar
ipcMain.handle('event-open-folder', async (): Promise<string | null> => {
  const folder = eventStore.getCurrent().event?.folderPath;
  if (!folder || (await pathKind(folder)) !== 'dir') return 'Etkinlik klasörü bulunamadı.';
  return (await shell.openPath(folder)) || null;
});
ipcMain.handle('camera-status', () => cameraService.status());
ipcMain.handle('camera-regenerate-password', () => cameraService.regeneratePassword());
ipcMain.handle('camera-set-port', (_event, port: number) => cameraService.setPort(Number(port)));
ipcMain.handle('event-list-archive', () => eventStore.listArchive());
ipcMain.handle('event-export-csv', async (_event, id: string): Promise<string | null> => {
  if (!mainWindow) return null;
  const { fileName, content } = await eventStore.exportCsv(id);
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Baskı Listesini Kaydet (CSV)',
    defaultPath: path.join(app.getPath('documents'), fileName),
    filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }],
  });
  if (result.canceled || !result.filePath) return null;
  await fs.promises.writeFile(result.filePath, content, 'utf8');
  return result.filePath;
});
