// Fotoğrafları etkinlik klasörüne sırayla kopyalar (karttan seçilenler ve sürüklenen dosyalar).
// Kaynağa hiç yazılmaz. Dosya gizli bir geçici adla yazılır, boyutu doğrulanınca asıl adını alır:
// klasör izleyicisi ve baskı yarım dosya görmez.
import fs from 'node:fs';
import path from 'node:path';
import { photoKey } from '../../src/utils/event';
import { IDLE_IMPORT, type ImportStatus } from '../../src/utils/card';

const TEMP_SUFFIX = '.cullprint-part';
const FREE_SPACE_RESERVE = 200 * 1024 * 1024;
const GONE_CODES = new Set(['EIO', 'ENODEV', 'ENXIO', 'ENOTCONN']); // okurken kart çekildi

export interface ImportSource {
  root: string; // kart kökü (ya da sürüklenen dosyanın klasörü)
  rel: string;
  size: number;
}

export interface ImportedFile {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  sourceKey: string; // kaynaktaki dosyanın photoKey'i
}

interface Task extends ImportSource {
  dir: string;
  onFile: (file: ImportedFile) => void;
  readErrors: number;
}

const MAX_READ_ERRORS = 3; // kart takılıyken okunamayan (bozuk) kare atlanır

const exists = (p: string) => fs.promises.stat(p).then(() => true, () => false);

export class Importer {
  private queue: Task[] = [];
  private running: Promise<void> | null = null;
  private status: ImportStatus = IDLE_IMPORT;
  private generation = 0; // iptalde artar: o an süren kopya bitince sonucu bildirilmez

  constructor(
    private readonly onStatus: (status: ImportStatus) => void,
    /** Kart başka bir noktaya bağlanmış olabilir: bekleyen kareler bu köklerde de aranır */
    private readonly cardRoots: () => string[] = () => [],
    private readonly retryMs = 1500
  ) {}

  get current() {
    return this.status;
  }

  private set(patch: Partial<ImportStatus>) {
    this.status = { ...this.status, ...patch };
    this.onStatus(this.status);
  }

  /** Kuyruğa ekler (kopyayı beklemez). Yer yoksa hiçbirini almaz, hata fırlatır. */
  async enqueue(dir: string, sources: ImportSource[], onFile: (file: ImportedFile) => void) {
    const queued = new Set(this.queue.map((t) => `${t.root}\0${t.rel}`));
    const tasks = sources.filter((s) => !queued.has(`${s.root}\0${s.rel}`)).map((s) => ({ ...s, dir, onFile, readErrors: 0 }));
    if (tasks.length === 0) return;
    const needed = [...this.queue, ...tasks].reduce((sum, t) => sum + t.size, 0);
    const { bavail, bsize } = await fs.promises.statfs(dir);
    if (bavail * bsize < needed + FREE_SPACE_RESERVE) {
      const missing = Math.ceil((needed + FREE_SPACE_RESERVE - bavail * bsize) / 1e6);
      throw new Error(`Diskte yer yok: ${missing} MB daha gerekiyor.`);
    }
    if (!this.status.active) this.status = { ...IDLE_IMPORT, active: true };
    this.queue.push(...tasks);
    this.set({ total: this.status.total + tasks.length });
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
  }

  /** Bekleyenleri bırakır, süren kopyanın bitmesini bekler. Alınmış kareler kalır. */
  async cancel() {
    this.generation++;
    this.queue = [];
    await this.running;
    if (this.status !== IDLE_IMPORT) {
      this.status = IDLE_IMPORT;
      this.onStatus(this.status);
    }
  }

  dismissError() {
    if (!this.status.active) this.set({ error: null, failed: 0 });
  }

  private async run() {
    await this.removeStaleParts();
    while (this.queue.length > 0) {
      const task = this.queue[0];
      const { generation } = this;
      const source = await this.locate(task);
      if (generation !== this.generation) continue;
      if (!source) {
        if (!(await exists(task.root))) {
          if (!this.status.waitingForCard) this.set({ waitingForCard: true });
          await new Promise((resolve) => setTimeout(resolve, this.retryMs));
          continue;
        }
        this.queue.shift();
        this.set({ failed: this.status.failed + 1, error: `${path.basename(task.rel)} bulunamadı.` });
        continue;
      }
      if (this.status.waitingForCard) this.set({ waitingForCard: false });
      try {
        const file = await this.copy(source, task);
        // İptal edildiyse de dosya tamdır ve klasördedir: alındığı kaydedilir
        task.onFile(file);
        if (generation !== this.generation) continue;
        this.queue.shift();
        this.set({ done: this.status.done + 1 });
      } catch (err) {
        if (generation !== this.generation) continue;
        const code = (err as NodeJS.ErrnoException).code ?? '';
        const isSourceGone = !(await exists(source));
        if (isSourceGone || (GONE_CODES.has(code) && ++task.readErrors < MAX_READ_ERRORS)) {
          await new Promise((resolve) => setTimeout(resolve, this.retryMs)); // locate() kartı bekler
          continue;
        }
        console.error('Kopyalanamadı:', source, err);
        if (code === 'ENOSPC') {
          this.set({ failed: this.status.failed + this.queue.length, error: 'Disk doldu, kalan kareler alınamadı.' });
          this.queue = [];
          break;
        }
        this.queue.shift();
        this.set({ failed: this.status.failed + 1, error: `${path.basename(task.rel)} alınamadı: ${(err as Error).message}` });
      }
    }
    if (this.status.active) this.set({ active: false, waitingForCard: false });
  }

  /** Boyutu da tutan dosya: başka bir kart aynı adla başka kare taşıyabilir */
  private async locate(task: Task): Promise<string | null> {
    for (const root of new Set([task.root, ...this.cardRoots()])) {
      const candidate = path.join(root, task.rel);
      const stat = await fs.promises.stat(candidate).catch(() => null);
      if (stat?.isFile() && stat.size === task.size) return candidate;
    }
    return null;
  }

  private async copy(source: string, task: Task): Promise<ImportedFile> {
    const original = path.basename(task.rel);
    const sourceKey = photoKey({ name: original, size: task.size });
    const { name: stem, ext } = path.parse(original);
    let name = original;
    for (let n = 2; ; n++) {
      const stat = await fs.promises.stat(path.join(task.dir, name)).catch(() => null);
      if (!stat) break;
      // Aynı ad ve boyut: kare zaten klasörde
      if (stat.size === task.size) return { path: path.join(task.dir, name), name, size: stat.size, mtimeMs: stat.mtimeMs, sourceKey };
      name = `${stem}_${n}${ext}`;
    }
    const target = path.join(task.dir, name);
    const temp = path.join(task.dir, `.${name}${TEMP_SUFFIX}`);
    try {
      const { atime, mtime } = await fs.promises.stat(source);
      await fs.promises.copyFile(source, temp);
      const handle = await fs.promises.open(temp, 'r+');
      try {
        const { size } = await handle.stat();
        if (size !== task.size) throw Object.assign(new Error('Kopya eksik kaldı'), { code: 'EIO' });
        await handle.utimes(atime, mtime);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await fs.promises.rename(temp, target);
      return { path: target, name, size: task.size, mtimeMs: mtime.getTime(), sourceKey };
    } catch (err) {
      await fs.promises.rm(temp, { force: true }).catch(() => {});
      throw err;
    }
  }

  /** Uygulama kopya sırasında kapandıysa kalan yarım dosyalar */
  private async removeStaleParts() {
    for (const dir of new Set(this.queue.map((t) => t.dir))) {
      const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
      await Promise.all(
        names.filter((n) => n.startsWith('.') && n.endsWith(TEMP_SUFFIX)).map((n) => fs.promises.rm(path.join(dir, n), { force: true }))
      );
    }
  }
}
