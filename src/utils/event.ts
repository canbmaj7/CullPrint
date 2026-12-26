// Etkinlik (düğün, nişan…) veri modeli ve saf yardımcıları. DOM ve Node kullanmaz:
// hem renderer hem ana süreç (electron/events.ts) buradan okur.
import type { ColorAdjust } from './adjust';
import { isNeutralAdjust } from './adjust';
import type { FilterMode, FitMode, PhotoItem, PrintJob } from '../types';

export const EVENT_VERSION = 1;

/** Kullanıcının dokunduğu fotoğrafın saklanan hâli; varsayılan değerler yazılmaz */
export interface EventPhotoState {
  userRotation?: number;
  cropOffsetX?: number;
  cropOffsetY?: number;
  fitMode?: FitMode;
  adjust?: ColorAdjust;
  printCount?: number;
  lastPrintedAt?: string;
}

/** 'sent': yazıcı kuyruğuna verildi, sonucu (henüz) bilinmiyor */
export type EventJobStatus = 'sent' | 'completed' | 'cancelled' | 'failed';

export interface EventJob {
  id: string;
  at: string;
  name: string;
  photoPath: string;
  copies: number;
  finish: string;
  mediaSize: string;
  printer: string;
  status: EventJobStatus;
}

export interface EventView {
  selectedKey?: string;
  filterMode?: FilterMode;
}

/**
 * Kameradan (Wi‑Fi FTP) gelen kare ne zaman kendiliğinden basılır:
 * 'off' hiç, 'resent' daha önce alınmış kare kameradan yeniden gönderilince, 'all' her gelen kare.
 */
export type CameraAutoPrint = 'off' | 'resent' | 'all';

export interface EventCamera {
  dir: string; // gelen fotoğrafların klasörü (etkinliğin klasörü de budur)
  autoPrint: CameraAutoPrint;
}

export interface EventRecord {
  version: number;
  id: string;
  name: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
  closedCleanly: boolean;
  folderPath: string | null;
  extraFiles: string[]; // sürükle-bırakla eklenen, klasör dışındaki dosyalar
  photoCount: number;
  camera?: EventCamera; // kaynak kablosuz kameraysa
  /** Uygulamanın bu etkinlik için açtığı klasör (<kök>/<tarih> <ad>). Yalnızca bu klasör bitirirken silinebilir. */
  ownDir?: string;
  /** Karttan alınan kareler: karttaki dosyanın photoKey'i → klasördeki adı. Dosya silinse de "alınmıştı" bilgisi kalır. */
  imported: Record<string, string>;
  photos: Record<string, EventPhotoState>; // anahtar: photoKey
  jobs: EventJob[];
  view: EventView;
}

/** Biten etkinliğin geçmişte görünen özeti (fotoğraf listesi ve kadrajlar saklanmaz) */
export interface ArchivedEvent {
  id: string;
  name: string;
  date: string;
  createdAt: string;
  endedAt: string;
  folderPath: string | null;
  photoCount: number;
  summary: EventSummary;
  ownDir?: string; // uygulamanın açtığı fotoğraf klasörü
  photosDeleted?: boolean; // bitirirken ownDir silindi
}

export interface EventSummary {
  prints: number; // basılan iş
  copies: number; // rulodan harcanan kâğıt
  photos: number; // en az bir kez basılan farklı fotoğraf
  cancelled: number;
  failed: number;
}

export interface EventStartInput {
  name: string;
  date: string;
  folderPath: string | null;
  /** 'own' ve 'camera': klasör ana süreçte etkinlik adıyla açılır; 'folder': kullanıcının var olan klasörü (folderPath) */
  source?: 'own' | 'folder' | 'camera';
}

export interface EventEndOptions {
  deletePhotos?: boolean; // yalnızca ownDir silinir
}

/** Arayüzün bildirdiği fark; yalnızca gelen alanlar birleştirilir */
export interface EventPatch {
  folderPath?: string;
  addExtraFiles?: string[];
  photoCount?: number;
  photos?: Record<string, EventPhotoState | null>; // null: kayıt silinir
  jobs?: EventJob[]; // id'ye göre eklenir/güncellenir
  view?: EventView;
  cameraAutoPrint?: CameraAutoPrint;
}

export interface CurrentEvent {
  event: EventRecord | null;
  crashed: boolean; // önceki çalıştırma (ya da arayüz) düzgün kapanmadı
  notice: string | null; // okunamayan kayıt kenara alındıysa kullanıcıya gösterilecek metin
}

// Anahtar dosya yolu DEĞİL, dosyanın kimliğidir: aynı kare SD karttan da diske kopyalanmış hâlinden
// de açılabilir, kartın bağlanma noktası (ör. /run/media/can/<ETİKET>/) her takılışta değişebilir.
// Yol kullanılırsa bu durumların her biri ayrı fotoğraf sayılıp kadraj ve rozet kaybolur. Ad + bayt boyutu
// kopyalamada değişmez; değiştirilme tarihi kopyalarken değişebildiği için anahtara girmez.
export function photoKey(file: { name: string; size: number }): string {
  return `${file.name}|${file.size}`;
}

/** Fotoğrafın saklanacak kadraj/renk ayarları; baskı sayısı ayrı tutulur (recordPrintedCount) */
export function photoEdits(photo: PhotoItem): EventPhotoState {
  const edits: EventPhotoState = {};
  if (photo.userRotation) edits.userRotation = photo.userRotation;
  if (photo.cropOffsetX) edits.cropOffsetX = photo.cropOffsetX;
  if (photo.cropOffsetY) edits.cropOffsetY = photo.cropOffsetY;
  if (photo.fitMode === 'fit') edits.fitMode = 'fit';
  if (photo.adjust && !isNeutralAdjust(photo.adjust)) edits.adjust = { ...photo.adjust };
  return edits;
}

/** Baskı bilgisini koruyup kadraj/renk alanlarını yeniler */
export function mergePhotoState(prev: EventPhotoState | undefined, edits: EventPhotoState): EventPhotoState {
  const next: EventPhotoState = { ...edits };
  if (prev?.printCount) next.printCount = prev.printCount;
  if (prev?.lastPrintedAt) next.lastPrintedAt = prev.lastPrintedAt;
  return next;
}

export function samePhotoState(a: EventPhotoState | undefined, b: EventPhotoState): boolean {
  const x = a ?? {};
  return (
    (x.userRotation ?? 0) === (b.userRotation ?? 0) &&
    (x.cropOffsetX ?? 0) === (b.cropOffsetX ?? 0) &&
    (x.cropOffsetY ?? 0) === (b.cropOffsetY ?? 0) &&
    (x.fitMode ?? 'fill') === (b.fitMode ?? 'fill') &&
    (x.adjust?.brightness ?? 0) === (b.adjust?.brightness ?? 0) &&
    (x.adjust?.contrast ?? 0) === (b.adjust?.contrast ?? 0) &&
    (x.adjust?.saturation ?? 0) === (b.adjust?.saturation ?? 0) &&
    (x.adjust?.temperature ?? 0) === (b.adjust?.temperature ?? 0) &&
    (x.printCount ?? 0) === (b.printCount ?? 0) &&
    x.lastPrintedAt === b.lastPrintedAt
  );
}

/** Kuyruk işinin günlük kaydı; yazıcıya henüz gitmemiş (hazırlanan) iş günlüğe girmez */
export function toEventJob(job: PrintJob, finishLabel: string): EventJob | null {
  let status: EventJobStatus;
  if (job.status === 'printing') return null;
  if (job.status === 'queued') status = 'sent';
  else status = job.status;
  return {
    id: job.id,
    at: new Date(job.timestamp).toISOString(),
    name: job.photoName,
    photoPath: job.photoPath,
    copies: job.copies,
    finish: finishLabel,
    mediaSize: job.mediaSize,
    printer: job.printerName ?? '',
    status,
  };
}

export function summarizeJobs(jobs: EventJob[]): EventSummary {
  const summary: EventSummary = { prints: 0, copies: 0, photos: 0, cancelled: 0, failed: 0 };
  const printed = new Set<string>();
  for (const job of jobs) {
    if (job.status === 'cancelled') summary.cancelled++;
    else if (job.status === 'failed') summary.failed++;
    else {
      summary.prints++;
      summary.copies += job.copies;
      printed.add(job.photoPath);
    }
  }
  summary.photos = printed.size;
  return summary;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Yerel takvim günü: 2026-11-29 */
export function toIsoDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 2026-11-29 → 29.11.2026 */
export function formatIsoDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : iso;
}

/** '29.11.2026', '29/11/26', '29.11' (bu yıl) → 2026-11-29; geçersiz tarih → null */
export function parseTrDate(text: string, today: Date): string | null {
  const match = /^(\d{1,2})[./\- ](\d{1,2})(?:[./\- ](\d{4}|\d{2}))?$/.exec(text.trim());
  if (!match) return null;
  const year = !match[3] ? today.getFullYear() : match[3].length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
  const date = new Date(year, Number(match[2]) - 1, Number(match[1]));
  const valid =
    date.getFullYear() === year && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[1]);
  return valid ? toIsoDate(date) : null;
}

/** Ad boş bırakılırsa: 'Etkinlik 29.11.2026 14:05' */
export function defaultEventName(isoDate: string, now: Date): string {
  return `Etkinlik ${formatIsoDate(isoDate)} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return hours > 0 ? `${days} gün ${hours} sa` : `${days} gün`;
  if (hours > 0) return minutes % 60 > 0 ? `${hours} sa ${minutes % 60} dk` : `${hours} sa`;
  return `${minutes} dk`;
}
