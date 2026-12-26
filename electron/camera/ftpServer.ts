// Kameranın kendi FTP aktarımını (Sony "FTP Transfer") karşılayan küçük, bağımlılıksız FTP sunucusu.
// Electron'a bağlı değildir; Node ile tek başına denenebilir (tests/ftpServer.test.mjs).
//
// Yalnızca fotoğraf almak için yazıldı:
// - Kullanıcı adı + şifre zorunlu, anonim giriş yok.
// - Gelen klasör yapısı düzleştirilir: her dosya incomingDir'e, yalnızca dosya adıyla yazılır (yol kaçışı yok).
// - Yükleme önce gizli '.<ad>.part' dosyasına yazılır, tamamlanınca asıl adına taşınır: izleyen kod yarım dosya görmez.
// - Aynı adla aynı içerik yeniden gelirse kopya yazılmaz, 'resent' olarak bildirilir (kameradan "bunu bas" isteği).
//   Aynı adla farklı içerik gelirse '_2', '_3' eklenir.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

export interface FtpServerOptions {
  port: number;
  user: string;
  password: string;
  incomingDir: string;
  /** Pasif veri bağlantıları için port aralığı (güvenlik duvarında açılacak) */
  passivePorts: [number, number];
  /** Kabul edilen uzantılar (küçük harf, noktalı) */
  allowedExtensions: Set<string>;
  maxFileBytes?: number;
  maxConnections?: number;
  /** Veri bu kadar süre akmazsa bağlantı kopmuş sayılır */
  dataStallMs?: number;
  onFile: (file: ReceivedFile) => void;
  /** Bağlantı, giriş, hata gibi olaylar (durum göstergesi ve tanı için) */
  onActivity?: (activity: FtpActivity) => void;
}

export interface ReceivedFile {
  path: string;
  name: string;
  size: number;
  remoteAddress: string;
  /** Daha önce eksiksiz alınmış aynı kare yeniden geldi (dosya yeniden yazılmadı) */
  resent: boolean;
}

export type FtpActivity =
  | { type: 'connect' | 'disconnect'; remoteAddress: string }
  | { type: 'login'; remoteAddress: string; ok: boolean }
  | { type: 'rejected'; remoteAddress: string; reason: string }
  | { type: 'command'; remoteAddress: string; command: string };

const DEFAULT_MAX_FILE_BYTES = 300 * 1024 * 1024;
const IDLE_TIMEOUT_MS = 5 * 60 * 1000;
const PASSIVE_ACCEPT_TIMEOUT_MS = 30 * 1000;
const DATA_STALL_TIMEOUT_MS = 30 * 1000;
const JPEG_TAIL_BYTES = 64 * 1024;
const MAX_LOGIN_ATTEMPTS = 3;

/** Kameraya girilecek adresler: Wi‑Fi, hotspot vb. tüm IPv4 arayüzleri */
export function listLocalAddresses(): { iface: string; address: string }[] {
  const result: { iface: string; address: string }[] = [];
  for (const [iface, infos] of Object.entries(os.networkInterfaces())) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv4' && !info.internal) result.push({ iface, address: info.address });
    }
  }
  return result;
}

/** Kameradan gelen adı güvenli bir dosya adına indirger; uygun değilse null */
export function safeFileName(raw: string): string | null {
  const base = raw.split(/[\\/]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  if (!cleaned || cleaned.startsWith('.') || cleaned.length > 200) return null;
  return cleaned;
}

function timingSafeEqualText(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

async function hashFile(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/**
 * JPEG sonuna kadar geldi mi. Wi‑Fi zayıflayınca kamera veri bağlantısını hatasız da kapatabiliyor, FTP bunu
 * "tamamlandı"dan ayırt edemez. Sıkıştırılmış veride FF D9 geçemez: kuyrukta yoksa dosya yarımdır.
 */
async function isCompleteJpeg(filePath: string): Promise<boolean> {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await file.stat();
    const tail = Buffer.alloc(Math.min(size, JPEG_TAIL_BYTES));
    await file.read(tail, 0, tail.length, size - tail.length);
    return tail.includes(Buffer.from([0xff, 0xd9]));
  } finally {
    await file.close();
  }
}

const normalizeAddress = (address: string | undefined) => (address ?? '').replace(/^::ffff:/, '');

export class CameraFtpServer {
  private server: net.Server | null = null;
  private sessions = new Set<FtpSession>();
  private usedPassivePorts = new Set<number>();
  /** Aynı ada eşzamanlı iki yüklemenin birbirini ezmemesi için dosya adı başına sıra */
  private finalizeChain = new Map<string, Promise<unknown>>();
  /** @internal Süren yüklemeler (ad → iptal): kamera kopup aynı kareyi yeniden gönderince eskisi bırakılır */
  readonly activeUploads = new Map<string, { abort: () => void; finished: Promise<void> }>();

  constructor(readonly options: FtpServerOptions) {}

  get isRunning() {
    return this.server !== null;
  }

  async start(): Promise<void> {
    if (this.server) return;
    await fs.promises.mkdir(this.options.incomingDir, { recursive: true });
    await this.removeStaleParts();
    const server = net.createServer((socket) => this.accept(socket));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.options.port, () => {
        server.off('error', reject);
        resolve();
      });
    });
    server.on('error', (err) => console.error('FTP sunucusu hatası:', err));
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    for (const session of this.sessions) session.destroy();
    this.sessions.clear();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** Önceki çalıştırmadan kalan yarım yüklemeler (kamera yeniden gönderir) */
  private async removeStaleParts() {
    const names = await fs.promises.readdir(this.options.incomingDir).catch(() => [] as string[]);
    await Promise.all(
      names
        .filter((n) => n.startsWith('.') && n.endsWith('.part'))
        .map((n) => fs.promises.rm(path.join(this.options.incomingDir, n), { force: true }))
    );
  }

  private accept(socket: net.Socket) {
    const remoteAddress = normalizeAddress(socket.remoteAddress);
    if (this.sessions.size >= (this.options.maxConnections ?? 8)) {
      socket.end('421 Too many connections\r\n');
      this.options.onActivity?.({ type: 'rejected', remoteAddress, reason: 'too-many-connections' });
      return;
    }
    const session = new FtpSession(this, socket, remoteAddress);
    this.sessions.add(session);
    socket.once('close', () => {
      this.sessions.delete(session);
      this.options.onActivity?.({ type: 'disconnect', remoteAddress });
    });
    this.options.onActivity?.({ type: 'connect', remoteAddress });
  }

  /** @internal Pasif mod için aralıktan boş bir port */
  async openPassiveListener(): Promise<net.Server> {
    const [min, max] = this.options.passivePorts;
    for (let port = min; port <= max; port++) {
      if (this.usedPassivePorts.has(port)) continue;
      this.usedPassivePorts.add(port);
      const listener = net.createServer();
      try {
        await new Promise<void>((resolve, reject) => {
          listener.once('error', reject);
          listener.listen(port, () => resolve());
        });
        listener.once('close', () => this.usedPassivePorts.delete(port));
        return listener;
      } catch {
        this.usedPassivePorts.delete(port);
      }
    }
    throw new Error('Boş pasif port yok');
  }

  /** @internal Tamamlanan yüklemeyi asıl adına taşır; aynı içerik zaten varsa yeniden gönderim sayar */
  finalizeUpload(partPath: string, name: string, remoteAddress: string): Promise<ReceivedFile> {
    const key = name.toLowerCase();
    const run = async (): Promise<ReceivedFile> => {
      const dir = this.options.incomingDir;
      const size = (await fs.promises.stat(partPath)).size;
      const ext = path.extname(name);
      const stem = name.slice(0, name.length - ext.length);
      let partHash: string | null = null;
      for (let n = 1; ; n++) {
        const candidate = n === 1 ? name : `${stem}_${n}${ext}`;
        const target = path.join(dir, candidate);
        const existing = await fs.promises.stat(target).catch(() => null);
        if (!existing) {
          await fs.promises.rename(partPath, target);
          return { path: target, name: candidate, size, remoteAddress, resent: false };
        }
        if (existing.size === size) {
          partHash ??= await hashFile(partPath);
          if ((await hashFile(target)) === partHash) {
            await fs.promises.rm(partPath, { force: true });
            return { path: target, name: candidate, size, remoteAddress, resent: true };
          }
        }
      }
    };
    const previous = this.finalizeChain.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(run);
    this.finalizeChain.set(key, next);
    void next.finally(() => {
      if (this.finalizeChain.get(key) === next) this.finalizeChain.delete(key);
    });
    return next;
  }
}

type DataTarget = { kind: 'passive'; listener: net.Server; socket: Promise<net.Socket> } | { kind: 'active'; host: string; port: number };

class FtpSession {
  private buffer = '';
  private user: string | null = null;
  private loggedIn = false;
  private failedLogins = 0;
  private cwd = '/';
  private data: DataTarget | null = null;
  private restOffset = 0;
  private renameFrom: string | null = null;
  private busy: Promise<void> = Promise.resolve();
  private closed = false;
  private transfer: net.Socket | null = null; // süren veri bağlantısı

  constructor(
    private readonly server: CameraFtpServer,
    private readonly socket: net.Socket,
    private readonly remoteAddress: string
  ) {
    socket.setEncoding('utf8');
    socket.setTimeout(IDLE_TIMEOUT_MS, () => this.reply(421, 'Idle timeout').then(() => this.destroy()));
    socket.on('data', (chunk: string) => this.onData(chunk));
    socket.on('error', () => this.destroy());
    socket.on('close', () => this.cleanup());
    void this.reply(220, 'CullPrint FTP ready');
  }

  destroy() {
    this.cleanup();
    this.transfer?.destroy();
    this.socket.destroy();
  }

  private cleanup() {
    if (this.closed) return;
    this.closed = true;
    this.closeData();
    // Veri bağlantısı kontrol bağlantısı düşse de bitebilir; yalnızca takılı kalan kesilir (DATA_STALL)
  }

  private get opts() {
    return this.server.options;
  }

  private reply(code: number, text: string): Promise<void> {
    return new Promise((resolve) => {
      if (this.socket.destroyed) return resolve();
      this.socket.write(`${code} ${text}\r\n`, () => resolve());
    });
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    if (this.buffer.length > 8192) return this.destroy(); // satır sonu gelmeyen çöp veri
    let index: number;
    while ((index = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      // Komutlar sırayla işlenir (STOR bitmeden sonraki komut yanıtlanmaz)
      this.busy = this.busy.then(() => this.handle(line)).catch((err) => {
        console.error('FTP komut hatası:', err);
        return this.reply(451, 'Local error');
      });
    }
  }

  private async handle(line: string) {
    if (this.closed) return;
    const space = line.indexOf(' ');
    const command = (space === -1 ? line : line.slice(0, space)).toUpperCase();
    const arg = space === -1 ? '' : line.slice(space + 1);
    this.opts.onActivity?.({
      type: 'command',
      remoteAddress: this.remoteAddress,
      command: command === 'PASS' ? 'PASS ***' : line.slice(0, 120),
    });

    switch (command) {
      case 'USER':
        this.user = arg;
        this.loggedIn = false;
        return this.reply(331, 'Password required');
      case 'PASS':
        return this.login(arg);
      case 'QUIT':
        await this.reply(221, 'Bye');
        return this.destroy();
      case 'NOOP':
        return this.reply(200, 'OK');
      case 'FEAT':
        await this.reply(211, 'Features:\r\n EPSV\r\n PASV\r\n SIZE\r\n REST STREAM\r\n UTF8\r\n211 End');
        return;
      case 'OPTS':
        return /^utf8\s+on$/i.test(arg) ? this.reply(200, 'UTF8 enabled') : this.reply(501, 'Option not supported');
      case 'SYST':
        return this.reply(215, 'UNIX Type: L8');
    }

    if (!this.loggedIn) return this.reply(530, 'Please login with USER and PASS');

    switch (command) {
      case 'PWD':
      case 'XPWD':
        return this.reply(257, `"${this.cwd}" is current directory`);
      case 'CWD':
      case 'XCWD':
        // Klasörler sanal: kamera kendi klasör yapısını kurabilsin, dosyalar yine tek yere iner
        this.cwd = path.posix.resolve(this.cwd, arg || '/');
        return this.reply(250, 'Directory changed');
      case 'CDUP':
      case 'XCUP':
        this.cwd = path.posix.dirname(this.cwd);
        return this.reply(250, 'Directory changed');
      case 'MKD':
      case 'XMKD':
        return this.reply(257, `"${path.posix.resolve(this.cwd, arg)}" created`);
      case 'RMD':
      case 'XRMD':
        return this.reply(250, 'OK');
      case 'TYPE':
        return /^[AI]/i.test(arg) ? this.reply(200, 'Type set') : this.reply(504, 'Type not supported');
      case 'MODE':
        return /^S$/i.test(arg) ? this.reply(200, 'Mode set') : this.reply(504, 'Mode not supported');
      case 'STRU':
        return /^F$/i.test(arg) ? this.reply(200, 'Structure set') : this.reply(504, 'Structure not supported');
      case 'ALLO':
        return this.reply(202, 'No storage allocation necessary');
      case 'PASV':
        return this.enterPassive(false);
      case 'EPSV':
        return this.enterPassive(true);
      case 'PORT':
        return this.enterActive(arg);
      case 'REST': {
        const offset = Number(arg);
        if (!Number.isSafeInteger(offset) || offset < 0) return this.reply(501, 'Invalid offset');
        this.restOffset = offset;
        return this.reply(350, `Restarting at ${offset}`);
      }
      case 'STOR':
        return this.store(arg, false);
      case 'APPE':
        return this.store(arg, true);
      case 'SIZE':
        return this.size(arg);
      case 'MDTM':
        return this.mdtm(arg);
      case 'LIST':
      case 'NLST':
      case 'MLSD':
        return this.list(command);
      case 'DELE':
        // Kamera dosyayı silemez: alınan fotoğraflar etkinliğe aittir
        return this.reply(250, 'OK');
      case 'RNFR':
        this.renameFrom = safeFileName(arg);
        return this.renameFrom ? this.reply(350, 'Ready for RNTO') : this.reply(553, 'Bad file name');
      case 'RNTO':
        return this.rename(arg);
      case 'ABOR':
        this.closeData();
        return this.reply(226, 'Abort successful');
      case 'STAT':
        return this.reply(211, 'CullPrint FTP');
      default:
        return this.reply(502, 'Command not implemented');
    }
  }

  private async login(password: string) {
    const ok = this.user !== null && timingSafeEqualText(this.user, this.opts.user) && timingSafeEqualText(password, this.opts.password);
    this.opts.onActivity?.({ type: 'login', remoteAddress: this.remoteAddress, ok });
    if (ok) {
      this.loggedIn = true;
      return this.reply(230, 'Logged in');
    }
    this.failedLogins++;
    // Yanlış şifre denemesini yavaşlat
    await new Promise((resolve) => setTimeout(resolve, 500));
    await this.reply(530, 'Login incorrect');
    if (this.failedLogins >= MAX_LOGIN_ATTEMPTS) this.destroy();
  }

  private closeData() {
    const data = this.data;
    this.data = null;
    if (data?.kind === 'passive') {
      data.listener.close();
      void data.socket.then((s) => s.destroy(), () => {});
    }
  }

  private async enterPassive(extended: boolean) {
    this.closeData();
    let listener: net.Server;
    try {
      listener = await this.server.openPassiveListener();
    } catch {
      return this.reply(425, 'No passive port available');
    }
    const socket = new Promise<net.Socket>((resolve, reject) => {
      const timer = setTimeout(() => {
        listener.close();
        reject(new Error('Pasif bağlantı gelmedi'));
      }, PASSIVE_ACCEPT_TIMEOUT_MS);
      listener.on('connection', (incoming) => {
        // Veri bağlantısı yalnızca kontrol bağlantısının geldiği adresten kabul edilir (bağlantı gaspı yok)
        if (normalizeAddress(incoming.remoteAddress) !== this.remoteAddress) {
          incoming.destroy();
          return;
        }
        clearTimeout(timer);
        listener.close();
        resolve(incoming);
      });
    });
    socket.catch(() => {});
    this.data = { kind: 'passive', listener, socket };
    const port = (listener.address() as net.AddressInfo).port;
    if (extended) return this.reply(229, `Entering Extended Passive Mode (|||${port}|)`);
    // Kameranın bağlandığı yerel adres: hotspot ve Wi‑Fi aynı anda açıkken doğru arayüz bildirilir
    const local = normalizeAddress(this.socket.localAddress);
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(local)) return this.reply(425, 'Use EPSV');
    return this.reply(227, `Entering Passive Mode (${local.replace(/\./g, ',')},${port >> 8},${port & 255})`);
  }

  private enterActive(arg: string) {
    this.closeData();
    const parts = arg.split(',').map(Number);
    if (parts.length !== 6 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
      return this.reply(501, 'Bad PORT');
    }
    const host = parts.slice(0, 4).join('.');
    // Başka bir makineye bağlantı açtırılamaz (FTP bounce)
    if (host !== this.remoteAddress) return this.reply(504, 'PORT must point to client');
    this.data = { kind: 'active', host, port: parts[4] * 256 + parts[5] };
    return this.reply(200, 'PORT OK');
  }

  private async openData(): Promise<net.Socket | null> {
    const data = this.data;
    this.data = null;
    if (!data) {
      await this.reply(425, 'Use PASV or PORT first');
      return null;
    }
    try {
      if (data.kind === 'passive') return await data.socket;
      return await new Promise<net.Socket>((resolve, reject) => {
        const s = net.connect(data.port, data.host, () => resolve(s));
        s.once('error', reject);
      });
    } catch {
      await this.reply(425, 'Cannot open data connection');
      return null;
    }
  }

  private partPath(name: string) {
    return path.join(this.opts.incomingDir, `.${name}.part`);
  }

  /** Aynı adın yüklemeleri tek geçici dosyayı paylaşır: yenisi başlamadan eskisi (kopmuş bağlantı) bitirilir */
  private async store(rawName: string, append: boolean) {
    const key = (safeFileName(rawName) ?? '').toLowerCase();
    const uploads = this.server.activeUploads;
    for (let old = uploads.get(key); old; old = uploads.get(key)) {
      old.abort();
      await old.finished;
    }
    let release = () => {};
    const entry = { abort: () => this.destroy(), finished: new Promise<void>((resolve) => (release = resolve)) };
    uploads.set(key, entry);
    try {
      await this.receive(rawName, append);
    } finally {
      uploads.delete(key);
      release();
    }
  }

  private async receive(rawName: string, append: boolean) {
    const offset = this.restOffset;
    this.restOffset = 0;
    const name = safeFileName(rawName);
    const ext = name ? path.extname(name).toLowerCase() : '';
    if (!name || !this.opts.allowedExtensions.has(ext)) {
      this.closeData();
      this.opts.onActivity?.({ type: 'rejected', remoteAddress: this.remoteAddress, reason: `file-type:${rawName.slice(0, 80)}` });
      return this.reply(553, 'File type not allowed');
    }

    const partPath = this.partPath(name);
    // Kesilen yüklemeye devam: REST n ya da APPE, yalnızca elimizdeki yarım dosyanın üstüne
    let start = 0;
    if (offset > 0 || append) {
      const partSize = (await fs.promises.stat(partPath).catch(() => null))?.size ?? 0;
      start = append ? partSize : offset;
      if (start > partSize) {
        this.closeData();
        return this.reply(554, 'Restart offset beyond received data');
      }
      if (start > 0) await fs.promises.truncate(partPath, start);
    }

    const socket = await this.openData();
    if (!socket) return;
    await this.reply(150, 'Opening data connection');

    const maxBytes = this.opts.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    const file = fs.createWriteStream(partPath, { flags: start > 0 ? 'r+' : 'w', start });
    let received = start;
    let tooLarge = false;
    let ended = false;
    let stalled = false;
    this.transfer = socket;
    const ok = await new Promise<boolean>((resolve) => {
      let settled = false;
      const done = (value: boolean) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      socket.on('data', (chunk: Buffer) => {
        received += chunk.length;
        if (received > maxBytes) {
          tooLarge = true;
          socket.destroy();
          file.destroy();
          done(false);
          return;
        }
        if (!file.write(chunk)) {
          socket.pause();
          file.once('drain', () => socket.resume());
        }
      });
      // Gönderen veri bağlantısını düzgün kapatınca dosya tamamdır; hata/kopma = yarım
      socket.once('end', () => {
        ended = true;
        file.end(() => done(true));
      });
      socket.setTimeout(this.opts.dataStallMs ?? DATA_STALL_TIMEOUT_MS, () => {
        if (ended || socket.isPaused()) return; // paused: bekleyen kamera değil, disk
        stalled = true;
        socket.destroy();
      });
      socket.on('error', () => {}); // ardından 'close' gelir
      socket.once('close', () => {
        if (ended) return;
        file.end(() => done(false));
      });
      file.once('error', () => {
        socket.destroy();
        done(false);
      });
    });
    this.transfer = null;
    // ARW için ucuz bir bütünlük işareti yok; orada yalnızca kopma algılanır
    const isCut = ok && (ext === '.jpg' || ext === '.jpeg') && !(await isCompleteJpeg(partPath));

    if (!ok || isCut) {
      if (tooLarge) {
        await fs.promises.rm(partPath, { force: true });
        this.opts.onActivity?.({ type: 'rejected', remoteAddress: this.remoteAddress, reason: `too-large:${name}` });
        return this.reply(552, 'File too large');
      }
      // Yarım dosya kalır: kamera yeniden bağlanınca REST/APPE ile devam edebilir
      this.opts.onActivity?.({ type: 'rejected', remoteAddress: this.remoteAddress, reason: `incomplete:${name}` });
      await this.reply(426, 'Transfer aborted');
      if (stalled) this.destroy(); // kamera ağdan düştü: "bağlı" görünmesin, yeniden bağlanınca yer kaplamasın
      return;
    }

    try {
      const result = await this.server.finalizeUpload(partPath, name, this.remoteAddress);
      await this.reply(226, 'Transfer complete');
      this.opts.onFile(result);
    } catch (err) {
      console.error('Gelen dosya kaydedilemedi:', err);
      await this.reply(451, 'Could not save file');
    }
  }

  private async size(rawName: string) {
    const name = safeFileName(rawName);
    if (!name) return this.reply(550, 'No such file');
    // Yarım dosya varsa onun boyutu: kesilen yüklemeye kaldığı yerden devam edilebilsin
    const stat =
      (await fs.promises.stat(this.partPath(name)).catch(() => null)) ??
      (await fs.promises.stat(path.join(this.opts.incomingDir, name)).catch(() => null));
    return stat?.isFile() ? this.reply(213, String(stat.size)) : this.reply(550, 'No such file');
  }

  private async mdtm(rawName: string) {
    const name = safeFileName(rawName);
    const stat = name ? await fs.promises.stat(path.join(this.opts.incomingDir, name)).catch(() => null) : null;
    if (!stat?.isFile()) return this.reply(550, 'No such file');
    const d = new Date(stat.mtimeMs);
    const p = (n: number) => String(n).padStart(2, '0');
    return this.reply(213, `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`);
  }

  private async list(command: string) {
    const socket = await this.openData();
    if (!socket) return;
    await this.reply(150, 'Here comes the listing');
    // Kamera klasörün boş olduğunu görse yeter; alınan dosyaların adları dışarı verilmez
    await new Promise<void>((resolve) => socket.end(resolve));
    return this.reply(226, command === 'MLSD' ? 'MLSD complete' : 'Directory send OK');
  }

  private async rename(rawTo: string) {
    const from = this.renameFrom;
    this.renameFrom = null;
    const to = safeFileName(rawTo);
    if (!from || !to) return this.reply(503, 'RNFR required');
    if (!this.opts.allowedExtensions.has(path.extname(to).toLowerCase())) return this.reply(553, 'File type not allowed');
    // Bazı istemciler geçici adla yükleyip sonra yeniden adlandırır: alınmış dosya yeni adıyla bildirilir
    const source = path.join(this.opts.incomingDir, from);
    if (!(await fs.promises.stat(source).catch(() => null))?.isFile()) return this.reply(550, 'No such file');
    const partPath = this.partPath(to);
    await fs.promises.rename(source, partPath);
    const result = await this.server.finalizeUpload(partPath, to, this.remoteAddress);
    await this.reply(250, 'Rename successful');
    this.opts.onFile(result);
  }
}
