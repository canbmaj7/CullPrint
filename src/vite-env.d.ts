/// <reference types="vite/client" />
import type { ArchivedEvent, CurrentEvent, EventEndOptions, EventPatch, EventRecord, EventStartInput } from './utils/event';
import type { CameraStatus } from './utils/camera';
import type { CardInfo, CardScan, ImportStatus } from './utils/card';

export interface FileItem {
  name: string;
  path: string;
  size: number;
  lastModified: number;
  orientation?: number;
  width?: number;
  height?: number;
  isLandscape?: boolean;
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

export interface PrinterInfo {
  name: string;
  isDefault: boolean;
  status: string;
  isDNP: boolean;
  usbConnected: boolean;
  stateMessage?: string;
  pausedByUser?: boolean;
  problem?: string;
  notice?: string;
  mediaRemaining?: number;
  markerLevel?: number;
}

export interface PrintJobParams {
  filePath: string;
  printerName: string;
  copies: number;
  mediaSize: string;
  finish: string;
  mediaOptionName?: string;
  finishOptionName?: string;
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
  raw?: string;
}

export interface CupsJobInfo {
  id: string;
  printer: string;
  user: string;
  size: string;
  date: string;
  statusMessage?: string;
  problem?: string;
}

export interface IElectronAPI {
  selectFolder: () => Promise<string | null>;
  // Klasör okunamıyorsa null (boş klasör: [])
  readFolder: (folderPath: string) => Promise<FileItem[] | null>;
  // Dosyalar ve klasörler (klasörün içindeki fotoğraflar açılır); missing: bulunamayan yol sayısı
  loadFiles: (paths: string[]) => Promise<{ files: FileItem[]; missing: number }>;
  pathKind: (target: string) => Promise<'dir' | 'file' | 'missing'>;
  // Klasör/dosya yüklenirken ilerleme (tamamlanan / toplam)
  onLoadProgress: (callback: (progress: { done: number; total: number }) => void) => () => void;
  // Seçili klasöre sonradan düşen (yazımı bitmiş) fotoğrafları bildirir
  // knownNames: listede zaten olan dosya adları; bunlar yeniden bildirilmez
  watchFolder: (folderPath: string, knownNames: string[]) => Promise<boolean>;
  unwatchFolder: () => Promise<void>;
  onFolderNewFiles: (callback: (files: FileItem[]) => void) => () => void;
  // İzlenen klasörden silinen fotoğrafların yolları
  onFolderRemovedFiles: (callback: (paths: string[]) => void) => () => void;
  getPrinters: () => Promise<PrinterInfo[]>;
  getPrinterOptions: (printerName: string) => Promise<PrinterCapabilities & { raw: string }>;
  saveTempPrintFile: (base64Data: string) => Promise<string>;
  // Baskı raster'ını ana süreçte sharp ile üretir; sharp yoksa null (canvas yedeği kullanılır)
  renderPrintRaster: (params: {
    filePath: string;
    targetWidth: number;
    targetHeight: number;
    cropOffsetX: number;
    cropOffsetY: number;
    userRotation: number;
    fitMode?: 'fill' | 'fit';
    adjust?: { brightness: number; contrast: number; saturation: number; temperature: number };
  }) => Promise<string | null>;
  executePrint: (params: PrintJobParams) => Promise<{ success: boolean; output: string; cupsJobId?: string; error?: string }>;
  cancelPrintJob: (jobId: string) => Promise<{ success: boolean; error?: string }>;
  getCupsQueue: () => Promise<CupsJobInfo[]>;
  setPrinterEnabled: (printerName: string, enabled: boolean) => Promise<{ success: boolean; error?: string }>;
  getJobState: (cupsJobId: string) => Promise<{ state: string; message?: string }>;
  getCurrentEvent: () => Promise<CurrentEvent>;
  startEvent: (input: EventStartInput) => Promise<EventRecord>;
  resumeEvent: () => Promise<EventRecord>;
  // immediate: beklemeden diske yaz (baskı); değilse ~1 sn içinde toplu yazılır
  updateEvent: (id: string, patch: EventPatch, immediate?: boolean) => Promise<void>;
  // deletePhotos: uygulamanın açtığı etkinlik klasörü silinir
  endEvent: (id: string, options?: EventEndOptions) => Promise<ArchivedEvent>;
  // İlk çağrı kart yoklamasını başlatır
  listCards: () => Promise<CardInfo[]>;
  onCardsChanged: (callback: (cards: CardInfo[]) => void) => () => void;
  scanCard: (root: string) => Promise<CardScan>;
  // Etkinlik klasörüne arka planda kopyalar; inen kareler onFolderNewFiles ile gelir
  importFromCard: (root: string, rels: string[]) => Promise<void>;
  // Sürüklenen dosya/klasörler; kopyalanacak fotoğraf sayısı
  importFiles: (paths: string[]) => Promise<number>;
  cancelImport: () => Promise<void>;
  dismissImportError: () => Promise<void>;
  onImportStatus: (callback: (status: ImportStatus) => void) => () => void;
  // Etkinlik klasörünü dosya yöneticisinde açar; hata metni ya da null
  openEventFolder: () => Promise<string | null>;
  getCameraStatus: () => Promise<CameraStatus>;
  // Yeni şifre kameraya yeniden girilmelidir
  regenerateCameraPassword: () => Promise<CameraStatus>;
  // 1024–65535; yeni port kameraya yeniden girilmelidir
  setCameraPort: (port: number) => Promise<CameraStatus>;
  onCameraStatus: (callback: (status: CameraStatus) => void) => () => void;
  // Kameradan tamamı alınmış kare; resent: aynı kare daha önce alınmıştı (kameradan baskı isteği)
  onCameraFile: (callback: (payload: { file: FileItem; resent: boolean; receivedAt: number }) => void) => () => void;
  listArchivedEvents: () => Promise<ArchivedEvent[]>;
  // Kaydedilen dosyanın yolu; kullanıcı vazgeçtiyse null
  exportEventCsv: (id: string) => Promise<string | null>;
  onEventSaveStatus: (callback: (error: string | null) => void) => () => void;
  getFilePath: (file: File) => string;
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
  }
}
