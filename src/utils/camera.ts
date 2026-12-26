// Kablosuz kamera: ana süreç (electron/camera/service.ts) ile arayüzün paylaştığı tipler ve yardımcılar

export interface CameraSettings {
  user: string;
  password: string;
  port: number;
  passivePorts: [number, number];
  /** Etkinlik klasörlerinin açıldığı yer (ör. Resimler/CullPrint) */
  root: string;
}

export interface CameraAddress {
  iface: string;
  address: string;
  hotspot: boolean;
}

export interface CameraStatus {
  running: boolean;
  dir: string | null;
  error: string | null;
  /** Şu an açık FTP bağlantısı olan kamera adresleri */
  connected: string[];
  lastClient: string | null;
  lastFileAt: number | null;
  receivedCount: number;
  /** Son yanlış kullanıcı/şifre denemesi (kameraya bilgiler yanlış girilmiş) */
  authFailedAt: number | null;
  /** Son reddedilen dosya (ör. HEIF ya da video) */
  lastRejected: { name: string; reason: 'type' | 'size' | 'incomplete'; at: number } | null;
  addresses: CameraAddress[];
  settings: CameraSettings;
}

/** Kameraya yazılacak sunucu adresi: önce hotspot (sabit), sonra Wi‑Fi */
export function sortAddresses(addresses: CameraAddress[]): CameraAddress[] {
  return [...addresses].sort((a, b) => Number(b.hotspot) - Number(a.hotspot));
}

/** '12 sn önce', '3 dk önce' */
export function formatAgo(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return `${seconds} sn önce`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} dk önce`;
  return `${Math.round(minutes / 60)} sa önce`;
}

/** Son kareden bu kadar süre içinde bağlantı kapalı olsa da kamera "aktif" sayılır (kamera her aktarımdan sonra bağlantıyı kapatabilir) */
export const CAMERA_ACTIVE_MS = 10 * 60 * 1000;

export type CameraTone = 'online' | 'waiting' | 'error';

/** Üst çubuk ve pencerede ortak durum metni */
export function describeCamera(status: CameraStatus, now: number): { tone: CameraTone; label: string } {
  if (status.error) return { tone: 'error', label: 'Kamera: hata' };
  if (status.authFailedAt !== null) return { tone: 'error', label: 'Kamera: şifre yanlış' };
  if (status.connected.length > 0) return { tone: 'online', label: 'Kamera bağlı' };
  if (status.lastFileAt !== null && now - status.lastFileAt < CAMERA_ACTIVE_MS) return { tone: 'online', label: 'Kamera aktif' };
  return { tone: 'waiting', label: 'Kamera bekleniyor' };
}
