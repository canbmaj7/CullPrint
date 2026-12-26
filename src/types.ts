import type { ColorAdjust } from './utils/adjust';

/**
 * Fotoğrafın kâğıda oturma biçimi.
 * 'fill': kâğıt tamamen dolar, taşan kenarlar kesilir (varsayılan, kadraj kaydırma burada anlamlı).
 * 'fit':  fotoğrafın tamamı basılır, oran tutmadığı için kısa kenarlarda beyaz şerit kalır.
 */
export type FitMode = 'fill' | 'fit';

export interface PhotoItem {
  name: string;
  path: string;
  size: number;
  lastModified: number;
  orientation?: number; // EXIF: 1 = normal, 6 = 90 CW, 8 = 270 CW, 3 = 180
  isLandscape?: boolean;
  width?: number;
  height?: number;
  printed: boolean;
  printCount: number;
  cropOffsetY: number; // -100 to 100 percentage offset for vertical crop
  cropOffsetX: number; // -100 to 100 percentage offset for horizontal crop
  userRotation: number; // 0, 90, 180, 270
  fitMode?: FitMode; // tanımsız = 'fill'; F tuşu bu fotoğraf için sığdırmaya geçirir
  adjust?: ColorAdjust; // renk ayarı; tanımsız = nötr (hiç uygulanmaz)
  // Çekim bilgisi (EXIF); takenAt, saat dilimsiz yazılan çekim saatinin UTC alanlarıyla ms karşılığıdır (olduğu gibi gösterilir)
  shot?: {
    takenAt?: number;
    camera?: string;
    lens?: string;
    exposureTime?: number;
    fNumber?: number;
    iso?: number;
    focalLength?: number;
  };
}

export type FilterMode = 'all' | 'unprinted' | 'printed';

export type ThemeMode = 'dark' | 'light' | 'neutral';

export interface PrinterState {
  name: string;
  isDefault: boolean;
  status: string;
  isDNP: boolean;
  usbConnected?: boolean;
  stateMessage?: string;
  pausedByUser?: boolean;
  problem?: string;
  notice?: string;
  mediaRemaining?: number;
  markerLevel?: number;
}

export interface PrintJob {
  id: string;
  cupsJobId?: string;
  photoName: string;
  photoPath: string;
  // "Basıldı" sayacının anahtarı (ad + boyut): iş oluşturulurken sabitlenir ki fotoğraf listeden
  // çıksa bile iptal edildiğinde sayaç doğru kayıttan düşülsün
  photoKey: string;
  copies: number;
  finish: string;
  mediaSize: string;
  printerName?: string; // kuyruğa girerken sabitlenir (baskı günlüğü)
  timestamp: number;
  status: 'queued' | 'printing' | 'completed' | 'failed' | 'cancelled';
  errorMessage?: string;
  cropOffsetX: number;
  cropOffsetY: number;
  userRotation: number;
  fitMode: FitMode; // baskı anında sabitlenir; tekrar basmada da aynı kalır
  adjust?: ColorAdjust; // renk ayarı da baskı anında sabitlenir; tekrar basmada aynı kalır
}

export interface PrinterOptionChoice {
  value: string;
  label: string;
  isDefault: boolean;
}

export interface PrinterOption {
  name: string;
  label: string;
  choices: PrinterOptionChoice[];
}

export interface PrinterCapabilities {
  printerName: string;
  options: PrinterOption[];
  mediaOptionName: string | null;
  finishOptionName: string | null;
}

export interface PrinterSettings {
  mediaSize: string;
  finishOptionName?: string;
  finishValue?: string;
}

export interface CupsJob {
  id: string;
  printer: string;
  user: string;
  size: string;
  date: string;
}
