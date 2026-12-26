// Fotoğraf kartı algılama: içinde DCIM klasörü olan bağlama noktaları, 2 sn'de bir yoklanır.
// Linux'ta masaüstü kartı kendiliğinden bağlamıyorsa (KDE varsayılanı) salt okunur bağlanır: karta yazılmaz,
// kart erken çekilse de dosya sistemi zarar görmez.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { CardInfo } from '../../src/utils/card';

const execFileAsync = promisify(execFile);
const POLL_MS = 2000;
const CARD_FILESYSTEMS = new Set(['vfat', 'exfat']);

const isDir = (p: string) => fs.promises.stat(p).then((s) => s.isDirectory(), () => false);

/** CULLPRINT_CARD_DIRS: testte sahte kartların aranacağı dizin(ler) */
async function candidateRoots(): Promise<string[]> {
  if (process.platform === 'win32') {
    return Array.from({ length: 24 }, (_, i) => `${String.fromCharCode(67 + i)}:\\`); // C–Z
  }
  const user = os.userInfo().username;
  const parents = process.env.CULLPRINT_CARD_DIRS
    ? process.env.CULLPRINT_CARD_DIRS.split(path.delimiter)
    : process.platform === 'darwin'
      ? ['/Volumes']
      : [`/run/media/${user}`, `/media/${user}`, '/media'];
  const lists = await Promise.all(
    parents.map(async (parent) => (await fs.promises.readdir(parent).catch(() => [])).map((name) => path.join(parent, name)))
  );
  return lists.flat();
}

export async function findCards(): Promise<CardInfo[]> {
  const roots = await candidateRoots();
  const found = await Promise.all(roots.map((root) => isDir(path.join(root, 'DCIM'))));
  return roots
    .filter((_, i) => found[i])
    .map((root) => ({ root, label: path.basename(root) || root }))
    .sort((a, b) => a.root.localeCompare(b.root));
}

interface BlockDevice {
  path: string;
  type: string;
  rm: boolean;
  hotplug: boolean;
  fstype: string | null;
  mountpoints?: (string | null)[];
  children?: BlockDevice[];
}

/** Bağlanmamış çıkarılabilir FAT/exFAT bölümleri (boş kart yuvasında dosya sistemi yoktur, listeye girmez) */
export function unmountedCardDevices(lsblkJson: string): string[] {
  const all = (list: BlockDevice[]): BlockDevice[] => list.flatMap((d) => [d, ...all(d.children ?? [])]);
  return all((JSON.parse(lsblkJson) as { blockdevices: BlockDevice[] }).blockdevices)
    .filter((d) => (d.rm || d.hotplug) && CARD_FILESYSTEMS.has(d.fstype ?? '') && !(d.mountpoints ?? []).some(Boolean))
    .map((d) => d.path);
}

export class CardWatcher {
  private cards: CardInfo[] = [];
  private timer: NodeJS.Timeout | null = null;
  private busy = false;
  private partitions = '';
  private pending = new Set<string>(); // bir yoklamadır bağlanmamış duran aygıtlar (masaüstüne öncelik verilir)
  private tried = new Set<string>(); // aynı takılışta ikinci kez bağlanmaz: kullanıcı kendisi çıkarmış olabilir

  constructor(private readonly onChange: (cards: CardInfo[]) => void) {}

  get current() {
    return this.cards;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    void this.poll();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async poll() {
    if (this.busy) return;
    this.busy = true;
    try {
      if (process.platform === 'linux' && !process.env.CULLPRINT_CARD_DIRS) await this.mountNewCards();
      const cards = await findCards();
      if (!this.timer || JSON.stringify(cards) === JSON.stringify(this.cards)) return;
      this.cards = cards;
      this.onChange(cards);
    } catch (err) {
      console.error('Kart yoklaması başarısız:', err);
    } finally {
      this.busy = false;
    }
  }

  private async mountNewCards() {
    // Aygıt listesi değişmedikçe lsblk çalıştırma
    const partitions = await fs.promises.readFile('/proc/partitions', 'utf8').catch(() => '');
    if (partitions === this.partitions && this.pending.size === 0) return;
    this.partitions = partitions;
    let devices: string[];
    try {
      const { stdout } = await execFileAsync('lsblk', ['-J', '-o', 'PATH,TYPE,RM,HOTPLUG,FSTYPE,MOUNTPOINTS'], { timeout: 5000 });
      devices = unmountedCardDevices(stdout);
    } catch {
      this.pending.clear();
      return; // lsblk yok: yalnızca masaüstünün bağladıkları görülür
    }
    for (const device of this.tried) if (!partitions.includes(path.basename(device))) this.tried.delete(device);
    const ready = devices.filter((d) => this.pending.has(d) && !this.tried.has(d));
    this.pending = new Set(devices.filter((d) => !this.pending.has(d) && !this.tried.has(d)));
    for (const device of ready) {
      this.tried.add(device);
      try {
        const { stdout } = await execFileAsync(
          'udisksctl',
          ['mount', '--no-user-interaction', '-b', device, '-o', 'ro'],
          { timeout: 15000, env: { ...process.env, LC_ALL: 'C' } }
        );
        const root = stdout.match(/ at (.+?)\.?\s*$/)?.[1];
        // Fotoğraf kartı değilse (ör. USB bellek) olduğu gibi bırakılır
        if (root && !(await isDir(path.join(root, 'DCIM')))) {
          await execFileAsync('udisksctl', ['unmount', '--no-user-interaction', '-b', device], { timeout: 15000 });
        }
      } catch (err) {
        console.warn('Kart bağlanamadı:', device, err instanceof Error ? err.message : err);
      }
    }
  }
}
