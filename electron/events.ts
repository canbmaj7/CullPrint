// Etkinlik kaydı: süren etkinlik (current.json) ve biten etkinlikler (archive/<id>.json).
// Electron'a bağlı değildir (dizin dışarıdan verilir), Node ile tek başına denenebilir.
import fs from 'node:fs';
import path from 'node:path';
import {
  defaultEventName,
  EVENT_VERSION,
  summarizeJobs,
  toIsoDate,
  type ArchivedEvent,
  type CurrentEvent,
  type EventJob,
  type EventPatch,
  type EventRecord,
  type EventEndOptions,
  type EventStartInput,
} from '../src/utils/event';
import { formatPaperSize } from '../src/utils/media';

const WRITE_DELAY_MS = 1000;
const WRITE_RETRY_MS = 5000;
const ID_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(-\d+)?$/;
const MAX_NAME_LENGTH = 120;

type ArchiveFile = ArchivedEvent & { version: number; jobs: EventJob[] };

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${toIsoDate(d)}T${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Windows'ta virüs tarayıcı dosyayı kısa süre kilitleyebilir: yeniden adlandırma birkaç kez denenir */
async function renameWithRetry(from: string, to: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 5 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
    }
  }
}

/** Geçici dosya → fsync → yeniden adlandırma: elektrik kesilse de yarım dosya okunmaz */
async function writeAtomic(target: string, content: string) {
  const tmp = `${target}.tmp`;
  const handle = await fs.promises.open(tmp, 'w');
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await renameWithRetry(tmp, target);
}

function parseRecord(text: string): EventRecord {
  const data: unknown = JSON.parse(text);
  if (!isObject(data) || data.version !== EVENT_VERSION || typeof data.id !== 'string' || !ID_PATTERN.test(data.id)) {
    throw new Error('Etkinlik kaydı tanınmadı');
  }
  const now = new Date().toISOString();
  const text_ = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);
  const createdAt = text_(data.createdAt, now);
  return {
    version: EVENT_VERSION,
    id: data.id,
    name: text_(data.name, 'Etkinlik'),
    date: text_(data.date, createdAt.slice(0, 10)),
    createdAt,
    updatedAt: text_(data.updatedAt, createdAt),
    endedAt: null,
    closedCleanly: data.closedCleanly === true,
    folderPath: typeof data.folderPath === 'string' ? data.folderPath : null,
    extraFiles: Array.isArray(data.extraFiles) ? data.extraFiles.filter((f): f is string => typeof f === 'string') : [],
    photoCount: typeof data.photoCount === 'number' ? data.photoCount : 0,
    photos: isObject(data.photos) ? (data.photos as EventRecord['photos']) : {},
    jobs: Array.isArray(data.jobs) ? (data.jobs.filter((j) => isObject(j) && typeof j.id === 'string') as EventJob[]) : [],
    view: isObject(data.view) ? (data.view as EventRecord['view']) : {},
    imported: isObject(data.imported)
      ? Object.fromEntries(Object.entries(data.imported).filter((e): e is [string, string] => typeof e[1] === 'string'))
      : {},
    // Eski kamera etkinliklerinde ownDir yoktu, klasör camera.dir'dedir
    ownDir:
      typeof data.ownDir === 'string'
        ? data.ownDir
        : isObject(data.camera) && typeof data.camera.dir === 'string'
          ? data.camera.dir
          : undefined,
    camera:
      isObject(data.camera) && typeof data.camera.dir === 'string'
        ? { dir: data.camera.dir, autoPrint: ['off', 'resent', 'all'].includes(data.camera.autoPrint as string) ? (data.camera.autoPrint as 'off') : 'resent' }
        : undefined,
  };
}

/** Klasör adı olabilecek metin: '2026-11-29 Ayşe & Mehmet Düğünü' */
export function folderSafeName(text: string): string {
  return text.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '') || 'Etkinlik';
}

/** dir, root'un içinde mi (silmeden önce: yanlış yolu asla silme) */
export function isInside(root: string, dir: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(dir));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export class EventStore {
  private current: EventRecord | null = null;
  private crashed = false;
  private notice: string | null = null;
  private active = false; // etkinlik bu çalıştırmada açıldı mı (kapanışta "düzgün kapandı" yazılır)

  private timer: NodeJS.Timeout | null = null;
  private dirty = false;
  private writing: Promise<void> | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly dir: string,
    /** Kayıt diske yazılamadığında mesajla, düzelince null ile çağrılır */
    private readonly onSaveStatus: (error: string | null) => void = () => {}
  ) {}

  private get currentPath() {
    return path.join(this.dir, 'current.json');
  }
  private get archiveDir() {
    return path.join(this.dir, 'archive');
  }

  load() {
    fs.mkdirSync(this.archiveDir, { recursive: true });
    let text: string;
    try {
      text = fs.readFileSync(this.currentPath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('Etkinlik kaydı okunamadı:', err);
        this.setAside();
      }
      return;
    }
    try {
      const record = parseRecord(text);
      if (fs.existsSync(path.join(this.archiveDir, `${record.id}.json`))) {
        // Bitirme, arşive yazdıktan sonra ama current.json silinmeden kesilmiş: etkinlik zaten geçmişte
        fs.rmSync(this.currentPath, { force: true });
        return;
      }
      this.current = record;
      this.crashed = !record.closedCleanly;
    } catch (err) {
      console.error('Etkinlik kaydı bozuk:', err);
      this.setAside();
    }
  }

  /** Okunamayan kayıt silinmez, kenara alınır */
  private setAside() {
    const name = `current.broken-${stamp(new Date())}.json`;
    try {
      fs.renameSync(this.currentPath, path.join(this.dir, name));
      this.notice = `Önceki etkinliğin kaydı okunamadı ve kenara alındı (${path.join(this.dir, name)}).`;
    } catch (err) {
      console.error('Bozuk kayıt taşınamadı:', err);
      this.notice = 'Önceki etkinliğin kaydı okunamadı.';
    }
  }

  getCurrent(): CurrentEvent {
    return { event: this.current, crashed: this.crashed, notice: this.notice };
  }

  /** root: etkinlik klasörlerinin açıldığı yer (ör. Resimler/CullPrint); kaynak 'folder' ise kullanılmaz */
  async start(input: EventStartInput, root?: string): Promise<EventRecord> {
    if (this.current) throw new Error('Süren bir etkinlik var; önce onu bitirin.');
    const now = new Date();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : toIsoDate(now);
    const base = stamp(now);
    let id = base;
    for (let n = 2; fs.existsSync(path.join(this.archiveDir, `${id}.json`)); n++) id = `${base}-${n}`;
    const name = input.name.trim().slice(0, MAX_NAME_LENGTH) || defaultEventName(date, now);

    let ownDir: string | undefined;
    if (input.source === 'own' || input.source === 'camera') {
      if (!root) throw new Error('Etkinlik klasörünün yeri belirlenemedi.');
      const stem = folderSafeName(`${date} ${name}`);
      ownDir = path.join(root, stem);
      for (let n = 2; fs.existsSync(ownDir); n++) ownDir = path.join(root, `${stem} (${n})`);
      await fs.promises.mkdir(ownDir, { recursive: true });
    }

    const record: EventRecord = {
      version: EVENT_VERSION,
      id,
      name,
      date,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      endedAt: null,
      closedCleanly: false,
      folderPath: ownDir ?? (input.folderPath || null),
      extraFiles: [],
      photoCount: 0,
      camera: input.source === 'camera' && ownDir ? { dir: ownDir, autoPrint: 'resent' } : undefined,
      ownDir,
      imported: {},
      photos: {},
      jobs: [],
      view: {},
    };
    // İlk kayıt diske inmeden etkinlik başlamış sayılmaz (dolu/salt okunur disk baştan anlaşılsın)
    await writeAtomic(this.currentPath, JSON.stringify(record));
    this.current = record;
    this.crashed = false;
    this.notice = null;
    this.active = true;
    return record;
  }

  /** Kullanıcı "Devam Et" dedi: bundan sonra düzgün kapanmazsa çökme sayılır */
  async resume(): Promise<EventRecord> {
    if (!this.current) throw new Error('Süren etkinlik yok.');
    this.active = true;
    this.crashed = false;
    this.current.closedCleanly = false;
    this.schedule(true);
    return this.current;
  }

  update(id: string, patch: EventPatch, immediate: boolean) {
    const record = this.current;
    if (!record || record.id !== id) return; // biten etkinliğe geç gelen bildirim
    if (patch.folderPath !== undefined) record.folderPath = patch.folderPath;
    if (patch.addExtraFiles) record.extraFiles = [...new Set([...record.extraFiles, ...patch.addExtraFiles])];
    if (patch.photoCount !== undefined) record.photoCount = patch.photoCount;
    for (const [key, state] of Object.entries(patch.photos ?? {})) {
      if (state) record.photos[key] = state;
      else delete record.photos[key];
    }
    for (const job of patch.jobs ?? []) {
      const index = record.jobs.findIndex((j) => j.id === job.id);
      if (index === -1) record.jobs.push(job);
      else record.jobs[index] = job;
    }
    if (patch.view) record.view = { ...record.view, ...patch.view };
    if (patch.cameraAutoPrint && record.camera) record.camera.autoPrint = patch.cameraAutoPrint;
    record.updatedAt = new Date().toISOString();
    this.schedule(immediate);
  }

  /** Karttan alınan kare klasöre yazıldı */
  markImported(id: string, key: string, name: string) {
    if (!this.current || this.current.id !== id) return;
    this.current.imported[key] = name;
    this.schedule(false);
  }

  /** root: fotoğraflar silinecekse yalnızca bu klasörün içindeki etkinlik klasörü silinir */
  async end(id: string, options: EventEndOptions = {}, root?: string): Promise<ArchivedEvent> {
    const record = this.current;
    if (!record || record.id !== id) throw new Error('Süren etkinlik bulunamadı.');
    const { version, name, date, createdAt, folderPath, photoCount, jobs, ownDir } = record;
    const isOwnDirSafe = Boolean(ownDir && root && isInside(root, ownDir));
    const deletePhotos = Boolean(options.deletePhotos && ownDir);
    if (deletePhotos && !isOwnDirSafe) {
      throw new Error('Etkinlik klasörü beklenen yerde değil, silinmedi.');
    }
    const summary: ArchivedEvent = {
      id,
      name,
      date,
      createdAt,
      endedAt: new Date().toISOString(),
      folderPath,
      photoCount,
      summary: summarizeJobs(jobs),
      ownDir,
      photosDeleted: ownDir ? deletePhotos : undefined,
    };
    const file: ArchiveFile = { version, ...summary, jobs };
    await writeAtomic(path.join(this.archiveDir, `${id}.json`), JSON.stringify(file));

    // Arşiv diskte: artık current.json yazılmamalı (süren yazma biter, sonra silinir)
    this.current = null;
    this.active = false;
    this.crashed = false;
    this.clearTimer();
    this.dirty = false;
    await this.writing;
    await fs.promises.rm(this.currentPath, { force: true }).catch((err) => {
      console.warn('current.json silinemedi, sonraki açılışta silinir:', err); // load() arşivde görüp atar
    });
    if (deletePhotos) {
      // Etkinlik zaten geçmişte: silme yarım kalsa da kayıt tutarlı, kalan dosyalar elle silinebilir
      await fs.promises.rm(ownDir!, { recursive: true, force: true, maxRetries: 2 }).catch((err) => {
        console.error('Etkinlik fotoğrafları silinemedi:', err);
        summary.photosDeleted = false;
      });
    } else if (isOwnDirSafe) {
      // Hiç fotoğraf girmemiş klasör ortada kalmasın (rmdir dolu klasöre dokunmaz)
      await fs.promises.rmdir(ownDir!).catch(() => {});
    }
    return summary;
  }

  async listArchive(): Promise<ArchivedEvent[]> {
    const names = await fs.promises.readdir(this.archiveDir).catch(() => [] as string[]);
    const items = await Promise.all(
      names
        .filter((n) => n.endsWith('.json') && ID_PATTERN.test(n.slice(0, -5)))
        .map(async (n) => {
          try {
            const { jobs, version: _version, ...rest } = await this.readArchive(n.slice(0, -5));
            return { ...rest, summary: summarizeJobs(jobs) };
          } catch (err) {
            console.warn('Geçmiş etkinlik atlandı:', n, err);
            return null;
          }
        })
    );
    return items
      .filter((i): i is ArchivedEvent => i !== null)
      .sort((a, b) => b.endedAt.localeCompare(a.endedAt));
  }

  private async readArchive(id: string): Promise<ArchiveFile> {
    if (!ID_PATTERN.test(id)) throw new Error('Geçersiz etkinlik kimliği');
    const data: unknown = JSON.parse(await fs.promises.readFile(path.join(this.archiveDir, `${id}.json`), 'utf8'));
    if (!isObject(data) || data.id !== id || typeof data.endedAt !== 'string' || !Array.isArray(data.jobs)) {
      throw new Error('Geçmiş kaydı tanınmadı');
    }
    return data as unknown as ArchiveFile;
  }

  async exportCsv(id: string): Promise<{ fileName: string; content: string }> {
    const event = await this.readArchive(id);
    return { fileName: `${folderSafeName(`${event.date} ${event.name}`)}.csv`, content: jobsToCsv(event.jobs) };
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(immediate: boolean, delay = WRITE_DELAY_MS) {
    this.dirty = true;
    if (immediate) {
      void this.flush();
    } else if (!this.timer) {
      this.timer = setTimeout(() => void this.flush(), delay);
    }
  }

  /** Bekleyen değişiklikleri yazar; yazma sürerken gelenler aynı turda yeniden yazılır */
  flush(): Promise<void> {
    this.clearTimer();
    if (!this.writing) {
      this.writing = this.writeLoop().finally(() => {
        this.writing = null;
      });
    }
    return this.writing;
  }

  private async writeLoop() {
    while (this.dirty && this.current) {
      this.dirty = false;
      try {
        await writeAtomic(this.currentPath, JSON.stringify(this.current));
        this.reportStatus(null);
      } catch (err) {
        console.error('Etkinlik kaydedilemedi:', err);
        this.reportStatus(err instanceof Error ? err.message : String(err));
        if (this.current) this.schedule(false, WRITE_RETRY_MS);
        return;
      }
    }
  }

  private reportStatus(error: string | null) {
    if (error === this.lastError) return;
    this.lastError = error;
    this.onSaveStatus(error);
  }

  /** Arayüz süreci çöktü: son hâl korunur, karşılama ekranı uyarıyla "Devam Et" gösterir */
  markRendererGone() {
    if (!this.current || !this.active) return;
    this.crashed = true;
    this.active = false;
    this.schedule(true);
  }

  private markClean(): boolean {
    if (!this.current || !this.active) return false;
    this.current.closedCleanly = true;
    this.dirty = true;
    return true;
  }

  /** Normal kapanış */
  async close() {
    this.markClean();
    await this.flush();
    this.clearTimer();
    if (this.dirty) await this.flush(); // süren yazma tam bitmişken işaretlenmiş olabilir
    this.clearTimer(); // başarısız yazmanın yeniden denemesi kapanışı tutmasın
  }

  /** İşletim sistemi oturumu kapanıyor (Windows): beklemeye zaman yok, eşzamanlı yaz */
  closeSync() {
    if (!this.markClean()) return;
    const tmp = `${this.currentPath}.exit.tmp`;
    try {
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeSync(fd, JSON.stringify(this.current));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.currentPath);
      this.dirty = false;
    } catch (err) {
      console.error('Etkinlik kapanışta kaydedilemedi:', err);
    }
  }
}

const STATUS_LABELS: Record<EventJob['status'], string> = {
  sent: 'Gönderildi',
  completed: 'Basıldı',
  cancelled: 'İptal',
  failed: 'Hata',
};

// Türkçe Excel'de çift tıklayınca sütunlara ayrılsın: UTF-8 BOM, noktalı virgül, CRLF
export function jobsToCsv(jobs: EventJob[]): string {
  const cell = (value: string | number) => {
    let text = String(value);
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`; // formül olarak çalışmasın
    return /[";\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = jobs.map((job) => {
    const at = new Date(job.at);
    return [
      `${pad(at.getDate())}.${pad(at.getMonth() + 1)}.${at.getFullYear()}`,
      `${pad(at.getHours())}:${pad(at.getMinutes())}:${pad(at.getSeconds())}`,
      job.name,
      job.copies,
      formatPaperSize(job.mediaSize),
      job.finish,
      job.printer,
      STATUS_LABELS[job.status] ?? job.status,
      job.photoPath,
    ];
  });
  const header = ['Tarih', 'Saat', 'Fotoğraf', 'Kopya', 'Kâğıt', 'Yüzey', 'Yazıcı', 'Durum', 'Dosya yolu'];
  return '\ufeff' + [header, ...rows].map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
