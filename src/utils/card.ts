// SD karttan fotoğraf alma: ana süreç (electron/card/*) ile arayüzün paylaştığı tipler

export interface CardInfo {
  root: string; // bağlanma noktası; kartın kimliği olarak da kullanılır
  label: string;
}

/** 'new': alınmamış · 'imported': etkinlik klasöründe duruyor · 'removed': alınmış, sonra klasörden silinmiş */
export type CardPhotoState = 'new' | 'imported' | 'removed';

export interface CardPhoto {
  rel: string; // kart köküne göre yol
  path: string;
  name: string;
  size: number;
  /** Çekim saati: saat dilimsiz duvar saati, UTC alanlarıyla (getUTCHours() ekranda gösterilecek saattir) */
  takenAt: number;
  hasRaw: boolean; // yanında aynı adlı RAW var (yalnızca JPEG alınır)
  state: CardPhotoState;
  importedName?: string; // etkinlik klasöründeki adı
}

export interface CardScan {
  root: string;
  photos: CardPhoto[]; // yeniden eskiye
}

export interface ImportStatus {
  active: boolean; // kopyalanacak kare var
  done: number;
  total: number;
  failed: number;
  waitingForCard: boolean; // kart çıkarıldı; geri takılınca sürer
  error: string | null;
}

export const IDLE_IMPORT: ImportStatus = { active: false, done: 0, total: 0, failed: 0, waitingForCard: false, error: null };
