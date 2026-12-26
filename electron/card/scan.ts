// Karttaki fotoğrafların listesi ve hangilerinin etkinliğe alınmış olduğu
import fs from 'node:fs';
import path from 'node:path';
import exifr from 'exifr';
import { photoKey } from '../../src/utils/event';
import type { CardPhoto } from '../../src/utils/card';
import { parseExifWallClock } from '../shot';

const JPEG = new Set(['.jpg', '.jpeg']);
const RAW = new Set(['.arw']);
const MAX_DEPTH = 3;
const QUARTER_HOUR = 15 * 60 * 1000;

interface Found {
  rel: string;
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
  hasRaw: boolean;
}

/** EXIF çekim saati, saat dilimsiz: '2026:12:26 14:06:17' → UTC alanları 14:06:17 olan ms */
export async function readWallClock(filePath: string): Promise<number | null> {
  const fd = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    const exif = await exifr.parse(buffer.subarray(0, bytesRead), { pick: ['DateTimeOriginal'], reviveValues: false });
    return parseExifWallClock(exif?.DateTimeOriginal) ?? null;
  } catch {
    return null;
  } finally {
    await fd.close();
  }
}

/** Dosya tarihi → çekim saati farkı. exFAT/FAT tarihleri bilgisayarda saatlerce kayık okunabilir; klasördeki tek kareden ölçülür. */
async function clockOffset(sample: Found): Promise<number> {
  const wall = await readWallClock(sample.path).catch(() => null);
  if (wall === null) return -new Date(sample.mtimeMs).getTimezoneOffset() * 60 * 1000;
  return Math.round((wall - sample.mtimeMs) / QUARTER_HOUR) * QUARTER_HOUR;
}

export async function scanCard(
  root: string,
  imported: Record<string, string>,
  eventFolder: string | null
): Promise<CardPhoto[]> {
  const inFolder = new Map<string, number>(); // etkinlik klasöründeki dosyalar: ad → boyut
  if (eventFolder) {
    const names = await fs.promises.readdir(eventFolder).catch(() => [] as string[]);
    await Promise.all(
      names.map(async (name) => {
        const stat = await fs.promises.stat(path.join(eventFolder, name)).catch(() => null);
        if (stat?.isFile()) inFolder.set(name, stat.size);
      })
    );
  }

  const photos: CardPhoto[] = [];
  const visit = async (dir: string, depth: number): Promise<void> => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile() && !e.name.startsWith('.'));
    const stem = (name: string) => path.parse(name).name.toLowerCase();
    const isKind = (kinds: Set<string>) => (e: fs.Dirent) => kinds.has(path.extname(e.name).toLowerCase());
    const raws = files.filter(isKind(RAW));
    const jpegs = files.filter(isKind(JPEG));
    const jpegStems = new Set(jpegs.map((e) => stem(e.name)));
    const rawStems = new Set(raws.map((e) => stem(e.name)));
    // RAW+JPEG çifti tek karedir, JPEG'i alınır; yalnız RAW varsa RAW
    const chosen = [...jpegs, ...raws.filter((e) => !jpegStems.has(stem(e.name)))];
    const found = (
      await Promise.all(
        chosen.map(async (e): Promise<Found | null> => {
          const full = path.join(dir, e.name);
          const stat = await fs.promises.stat(full).catch(() => null);
          if (!stat || stat.size === 0) return null;
          const hasRaw = jpegStems.has(stem(e.name)) && rawStems.has(stem(e.name));
          return { rel: path.relative(root, full), path: full, name: e.name, size: stat.size, mtimeMs: stat.mtimeMs, hasRaw };
        })
      )
    ).filter((f): f is Found => f !== null);
    if (found.length > 0) {
      const offset = await clockOffset(found.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a)));
      for (const { mtimeMs, ...file } of found) {
        const key = photoKey(file);
        const importedName = imported[key] ?? (inFolder.get(file.name) === file.size ? file.name : undefined);
        const isPresent = importedName !== undefined && inFolder.get(importedName) === file.size;
        photos.push({
          ...file,
          takenAt: mtimeMs + offset,
          state: isPresent ? 'imported' : importedName !== undefined ? 'removed' : 'new',
          importedName,
        });
      }
    }
    if (depth < MAX_DEPTH) {
      for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) await visit(path.join(dir, e.name), depth + 1);
    }
  };
  await visit(path.join(root, 'DCIM'), 1);
  return photos.sort((a, b) => b.takenAt - a.takenAt || b.name.localeCompare(a.name, undefined, { numeric: true }));
}
