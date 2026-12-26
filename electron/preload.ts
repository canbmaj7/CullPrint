import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ArchivedEvent, CurrentEvent, EventEndOptions, EventPatch, EventRecord, EventStartInput } from '../src/utils/event';
import type { CameraStatus } from '../src/utils/camera';
import type { CardInfo, CardScan, ImportStatus } from '../src/utils/card';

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
  mediaSize: string; // e.g., 'w432h576'
  finish: string;    // e.g., 'Glossy', 'Matte'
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

export interface RenderRasterParams {
  filePath: string;
  targetWidth: number;
  targetHeight: number;
  cropOffsetX: number;
  cropOffsetY: number;
  userRotation: number;
  fitMode?: 'fill' | 'fit';
  adjust?: { brightness: number; contrast: number; saturation: number; temperature: number };
}

contextBridge.exposeInMainWorld('electronAPI', {
  selectFolder: (): Promise<string | null> => ipcRenderer.invoke('select-folder'),
  readFolder: (folderPath: string): Promise<FileItem[] | null> => ipcRenderer.invoke('read-folder', folderPath),
  loadFiles: (paths: string[]): Promise<{ files: FileItem[]; missing: number }> => ipcRenderer.invoke('load-files', paths),
  pathKind: (target: string): Promise<'dir' | 'file' | 'missing'> => ipcRenderer.invoke('path-kind', target),
  // Klasör/dosya yüklenirken ilerleme (tamamlanan / toplam)
  onLoadProgress: (callback: (progress: { done: number; total: number }) => void): (() => void) => {
    const listener = (_event: unknown, progress: { done: number; total: number }) => callback(progress);
    ipcRenderer.on('load-progress', listener);
    return () => ipcRenderer.removeListener('load-progress', listener);
  },
  watchFolder: (folderPath: string, knownNames: string[]): Promise<boolean> =>
    ipcRenderer.invoke('watch-folder', folderPath, knownNames),
  unwatchFolder: (): Promise<void> => ipcRenderer.invoke('unwatch-folder'),
  onFolderNewFiles: (callback: (files: FileItem[]) => void): (() => void) => {
    const listener = (_event: unknown, files: FileItem[]) => callback(files);
    ipcRenderer.on('folder-new-files', listener);
    return () => ipcRenderer.removeListener('folder-new-files', listener);
  },
  onFolderRemovedFiles: (callback: (paths: string[]) => void): (() => void) => {
    const listener = (_event: unknown, paths: string[]) => callback(paths);
    ipcRenderer.on('folder-removed-files', listener);
    return () => ipcRenderer.removeListener('folder-removed-files', listener);
  },
  getPrinters: (): Promise<PrinterInfo[]> => ipcRenderer.invoke('get-printers'),
  getPrinterOptions: (printerName: string): Promise<PrinterCapabilities & { raw: string }> =>
    ipcRenderer.invoke('get-printer-options', printerName),
  saveTempPrintFile: (base64Data: string): Promise<string> => ipcRenderer.invoke('save-temp-print-file', base64Data),
  renderPrintRaster: (params: RenderRasterParams): Promise<string | null> =>
    ipcRenderer.invoke('render-print-raster', params),
  executePrint: (params: PrintJobParams): Promise<{ success: boolean; output: string; cupsJobId?: string; error?: string }> =>
    ipcRenderer.invoke('execute-print', params),
  cancelPrintJob: (jobId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('cancel-print-job', jobId),
  getCupsQueue: (): Promise<CupsJobInfo[]> => ipcRenderer.invoke('get-cups-queue'),
  getJobState: (cupsJobId: string): Promise<{ state: string; message?: string }> =>
    ipcRenderer.invoke('get-job-state', cupsJobId),
  setPrinterEnabled: (printerName: string, enabled: boolean): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('set-printer-enabled', printerName, enabled),
  getCurrentEvent: (): Promise<CurrentEvent> => ipcRenderer.invoke('event-get-current'),
  startEvent: (input: EventStartInput): Promise<EventRecord> => ipcRenderer.invoke('event-start', input),
  resumeEvent: (): Promise<EventRecord> => ipcRenderer.invoke('event-resume'),
  updateEvent: (id: string, patch: EventPatch, immediate = false): Promise<void> =>
    ipcRenderer.invoke('event-update', id, patch, immediate),
  endEvent: (id: string, options?: EventEndOptions): Promise<ArchivedEvent> => ipcRenderer.invoke('event-end', id, options),
  listCards: (): Promise<CardInfo[]> => ipcRenderer.invoke('card-list'),
  onCardsChanged: (callback: (cards: CardInfo[]) => void): (() => void) => {
    const listener = (_event: unknown, cards: CardInfo[]) => callback(cards);
    ipcRenderer.on('cards-changed', listener);
    return () => ipcRenderer.removeListener('cards-changed', listener);
  },
  scanCard: (root: string): Promise<CardScan> => ipcRenderer.invoke('card-scan', root),
  importFromCard: (root: string, rels: string[]): Promise<void> => ipcRenderer.invoke('card-import', root, rels),
  importFiles: (paths: string[]): Promise<number> => ipcRenderer.invoke('import-files', paths),
  cancelImport: (): Promise<void> => ipcRenderer.invoke('import-cancel'),
  dismissImportError: (): Promise<void> => ipcRenderer.invoke('import-dismiss-error'),
  onImportStatus: (callback: (status: ImportStatus) => void): (() => void) => {
    const listener = (_event: unknown, status: ImportStatus) => callback(status);
    ipcRenderer.on('import-status', listener);
    return () => ipcRenderer.removeListener('import-status', listener);
  },
  // Hata metni ya da null
  openEventFolder: (): Promise<string | null> => ipcRenderer.invoke('event-open-folder'),
  getCameraStatus: (): Promise<CameraStatus> => ipcRenderer.invoke('camera-status'),
  regenerateCameraPassword: (): Promise<CameraStatus> => ipcRenderer.invoke('camera-regenerate-password'),
  setCameraPort: (port: number): Promise<CameraStatus> => ipcRenderer.invoke('camera-set-port', port),
  onCameraStatus: (callback: (status: CameraStatus) => void): (() => void) => {
    const listener = (_event: unknown, status: CameraStatus) => callback(status);
    ipcRenderer.on('camera-status', listener);
    return () => ipcRenderer.removeListener('camera-status', listener);
  },
  onCameraFile: (callback: (payload: { file: FileItem; resent: boolean; receivedAt: number }) => void): (() => void) => {
    const listener = (_event: unknown, payload: { file: FileItem; resent: boolean; receivedAt: number }) => callback(payload);
    ipcRenderer.on('camera-file', listener);
    return () => ipcRenderer.removeListener('camera-file', listener);
  },
  listArchivedEvents: (): Promise<ArchivedEvent[]> => ipcRenderer.invoke('event-list-archive'),
  exportEventCsv: (id: string): Promise<string | null> => ipcRenderer.invoke('event-export-csv', id),
  onEventSaveStatus: (callback: (error: string | null) => void): (() => void) => {
    const listener = (_event: unknown, error: string | null) => callback(error);
    ipcRenderer.on('event-save-status', listener);
    return () => ipcRenderer.removeListener('event-save-status', listener);
  },
  getFilePath: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },
});
