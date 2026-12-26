import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { FolderOpen, MemoryStick, UploadCloud } from 'lucide-react';
import { PhotoItem, FilterMode, PrinterState, ThemeMode, PrintJob, PrinterCapabilities, PrinterSettings, FitMode } from './types';
import { createPrintFile } from './utils/rasterizer';
import { getCropAxis, getFitMode } from './utils/crop';
import { isNeutralAdjust, NEUTRAL_ADJUST, type ColorAdjust } from './utils/adjust';
import { finishDisplayName } from './utils/finish';
import { defaultRollCapacity, formatPaperSize } from './utils/media';
import { Header } from './components/Header';
import { CropViewer } from './components/CropViewer';
import { Filmstrip } from './components/Filmstrip';
import { PrinterSidebar } from './components/PrinterSidebar';
import { QueueDrawer } from './components/QueueDrawer';
import { SettingsModal } from './components/SettingsModal';
import { CameraModal } from './components/CameraModal';
import { CameraStatusChip } from './components/CameraStatusChip';
import type { CameraStatus } from './utils/camera';
import { PendingPrintBar, type PendingPrint } from './components/PendingPrintBar';
import { LoadProgressBar, type LoadProgress } from './components/LoadProgressBar';
import { WelcomeScreen, type WelcomeMessage } from './components/WelcomeScreen';
import { EndEventModal } from './components/EndEventModal';
import { EventNotices } from './components/EventNotices';
import { CardImportModal } from './components/CardImportModal';
import { CardNotices } from './components/CardNotices';
import { useCardImport } from './hooks/useCardImport';
import { useEventRecorder, useEventSync } from './hooks/useEventPersistence';
import {
  photoKey,
  type ArchivedEvent,
  type CameraAutoPrint,
  type EventEndOptions,
  type CurrentEvent,
  type EventRecord,
  type EventStartInput,
} from './utils/event';
import { FileItem } from './vite-env';

const PRINT_DELAY_KEY = 'cullprint_print_delay_sec';
const DEFAULT_PRINT_DELAY_SEC = 2;
const MAX_PRINT_DELAY_SEC = 10;
const clampPrintDelay = (value: number) =>
  Number.isFinite(value) ? Math.max(0, Math.min(MAX_PRINT_DELAY_SEC, Math.round(value))) : DEFAULT_PRINT_DELAY_SEC;

// Bulunamayan etkinlik klasörü (çıkarılmış kart) bu aralıkla yeniden yoklanır
const MISSING_FOLDER_POLL_MS = 3000;

// Kameradan gelen baskı isteği en az bu kadar bekler (fotoğrafçı masada değilken yanlış kareyi durdurabilsin)
const CAMERA_PRINT_DELAY_SEC = 5;
// RAW+JPEG çiftinin ikinci dosyası bu süre içinde gelirse ayrı baskı sayılmaz (büyük ARW Wi‑Fi'da yavaş gelir)
const CAMERA_PAIR_WINDOW_MS = 2 * 60 * 1000;

const errorText = (err: unknown) =>
  // Electron, ana süreç hatasını "Error invoking remote method '…': Error: mesaj" olarak sarar
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

export const App: React.FC = () => {
  const [currentFolder, setCurrentFolder] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [isDragOver, setIsDragOver] = useState<boolean>(false);
  const dragCounterRef = useRef<number>(0);

  // Etkinlik: 'loading' yalnızca açılışta kayıt okunana dek
  const [appMode, setAppMode] = useState<'loading' | 'welcome' | 'event'>('loading');
  const [openedEvent, setOpenedEvent] = useState<{ id: string; name: string; isCamera: boolean; hasOwnDir: boolean } | null>(null);
  // Kablosuz kamera
  const [cameraStatus, setCameraStatus] = useState<CameraStatus | null>(null);
  const [cameraAutoPrint, setCameraAutoPrint] = useState<CameraAutoPrint>('resent');
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [isEventReady, setIsEventReady] = useState(false);
  const [missingFolder, setMissingFolder] = useState<string | null>(null);
  const [eventInfo, setEventInfo] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isEventMenuOpen, setIsEventMenuOpen] = useState(false);
  // Açık etkinlik değişince artar: eskisine ait, hâlâ süren yüklemeler sonucunu yeni listeye yazmasın
  const eventTokenRef = useRef(0);
  const recorder = useEventRecorder();
  const { getPhotoState, recordPrintedCount } = recorder;
  // Karşılama ekranı
  const [currentEvent, setCurrentEvent] = useState<CurrentEvent>({ event: null, crashed: false, notice: null });
  const [archivedEvents, setArchivedEvents] = useState<ArchivedEvent[]>([]);
  const [draftFolder, setDraftFolder] = useState<string | null>(null);
  const [welcomeMessage, setWelcomeMessage] = useState<WelcomeMessage | null>(null);
  const [isEventBusy, setIsEventBusy] = useState(false);
  // Etkinlik bitirme onayı; next doluysa bitince o etkinlik başlatılır
  const [endDialog, setEndDialog] = useState<{ event: EventRecord; next: EventStartInput | null } | null>(null);
  const [isEnding, setIsEnding] = useState(false);
  const [endError, setEndError] = useState<string | null>(null);

  // SD karttan alma
  const cardImport = useCardImport({
    eventId: appMode === 'event' ? (openedEvent?.id ?? null) : null,
    isReady: isEventReady,
    isEmpty: photos.length === 0,
    canAutoOpen: !openedEvent?.isCamera && !missingFolder && !isEventMenuOpen && !endDialog && !isCameraOpen,
  });
  const isCardOpen = cardImport.isOpen;

  // Tema Yönetimi (Dark / Light / Neutral)
  const [theme, setTheme] = useState<ThemeMode>(() => {
    return (localStorage.getItem('cullprint_theme') as ThemeMode) || 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('cullprint_theme', theme);
  }, [theme]);

  const toggleTheme = () => {
    setTheme((prev) => {
      if (prev === 'dark') return 'light';
      if (prev === 'light') return 'neutral';
      return 'dark';
    });
  };

  // Kuyruk çekmecesi yalnızca bu çalıştırmaya aittir; kalıcı baskı günlüğü etkinlikte tutulur (hooks/useEventPersistence.ts).
  // Rulo sayacı ise fiziksel ruloyu izlediği için kalıcıdır.
  const [queue, setQueue] = useState<PrintJob[]>([]);

  const [rollPrintsCount, setRollPrintsCount] = useState<number>(() => {
    const saved = localStorage.getItem('cullprint_roll_prints');
    return saved ? parseInt(saved, 10) : 0;
  });

  const [isQueueOpen, setIsQueueOpen] = useState<boolean>(false);

  // Eski sürümlerin kalıcı kuyruk ve "Basıldı" kayıtlarını temizle (ikisi de artık etkinlikte)
  useEffect(() => {
    localStorage.removeItem('cullprint_queue');
    localStorage.removeItem('cullprint_printed_counts');
  }, []);

  useEffect(() => {
    localStorage.setItem('cullprint_roll_prints', rollPrintsCount.toString());
  }, [rollPrintsCount]);

  // Yazıcı Ayarları
  const [printers, setPrinters] = useState<PrinterState[]>([]);
  const [selectedPrinter, setSelectedPrinter] = useState<string>('');
  const [finish, setFinish] = useState<string>('Glossy');
  const [copies, setCopies] = useState<number>(1);
  const [lastPrintStatus, setLastPrintStatus] = useState<{ success: boolean; message: string } | null>(null);

  const [printerCapabilities, setPrinterCapabilities] = useState<PrinterCapabilities | null>(null);
  const [isLoadingCapabilities, setIsLoadingCapabilities] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [printerSettings, setPrinterSettings] = useState<PrinterSettings>({
    mediaSize: 'w432h576',
    finishOptionName: 'StpLaminate',
    finishValue: 'Glossy',
  });

  // Seçili yazıcıya göre kayıtlı ayarları yükle
  useEffect(() => {
    if (!selectedPrinter) return;
    const storageKey = `cullprint_printer_settings_${selectedPrinter.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const saved = localStorage.getItem(storageKey);
    if (saved) {
      try {
        const parsed: PrinterSettings = JSON.parse(saved);
        setPrinterSettings(parsed);
        if (parsed.finishValue) {
          setFinish(parsed.finishValue);
        }
      } catch {
        setPrinterSettings({ mediaSize: 'w432h576', finishOptionName: 'StpLaminate', finishValue: 'Glossy' });
      }
    } else {
      setPrinterSettings({ mediaSize: 'w432h576', finishOptionName: 'StpLaminate', finishValue: 'Glossy' });
    }
  }, [selectedPrinter]);

  // Ayarlar modalı açıldığında yazıcı yeteneklerini sorgula
  useEffect(() => {
    if (!isSettingsOpen || !selectedPrinter || !window.electronAPI) return;

    if (!printerCapabilities || printerCapabilities.printerName !== selectedPrinter) {
      let isMounted = true;
      setIsLoadingCapabilities(true);
      window.electronAPI
        .getPrinterOptions(selectedPrinter)
        .then((caps) => {
          if (isMounted) {
            setPrinterCapabilities(caps);
          }
        })
        .catch((err) => {
          console.error('Yazıcı yetenekleri alınamadı:', err);
        })
        .finally(() => {
          if (isMounted) {
            setIsLoadingCapabilities(false);
          }
        });

      return () => {
        isMounted = false;
      };
    }
  }, [isSettingsOpen, selectedPrinter, printerCapabilities]);

  const handleSaveSettings = useCallback(
    (settings: PrinterSettings) => {
      setPrinterSettings(settings);
      if (settings.finishValue) {
        setFinish(settings.finishValue);
      }
      if (selectedPrinter) {
        const storageKey = `cullprint_printer_settings_${selectedPrinter.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
        localStorage.setItem(storageKey, JSON.stringify(settings));
      }
    },
    [selectedPrinter]
  );

  // Periyodik CUPS senkronu güncel kuyruğu okuyabilsin; sonucu sorulan işler iki kez işlenmesin
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const resolvingJobIdsRef = useRef<Set<string>>(new Set());

  // CUPS'ta takılı kalan işin nedeni (ör. "Printer open failure"); yazıcı 'idle' görünse bile
  const [cupsJobProblem, setCupsJobProblem] = useState<string | null>(null);

  // CUPS Kuyruğunu Canlı İzle ve Tamamlanan İşleri Güncelle
  useEffect(() => {
    if (!window.electronAPI) return;
    const syncCupsQueue = async () => {
      try {
        const activeCupsJobs = await window.electronAPI!.getCupsQueue();
        const cupsJobsById = new Map(activeCupsJobs.map((j) => [j.id, j]));
        setCupsJobProblem(activeCupsJobs.find((j) => j.problem)?.problem ?? null);

        // Kuyruktan çıkan işlerin gerçek sonucunu sor: tamamlandı mı, dışarıdan iptal mi, hata mı
        const finishedJobs = queueRef.current.filter(
          (job) =>
            job.cupsJobId &&
            (job.status === 'printing' || job.status === 'queued') &&
            !cupsJobsById.has(job.cupsJobId) &&
            !resolvingJobIdsRef.current.has(job.id)
        );
        finishedJobs.forEach((job) => resolvingJobIdsRef.current.add(job.id));
        const outcomes = new Map<string, { state: string; message?: string }>();
        await Promise.all(
          finishedJobs.map(async (job) => {
            try {
              outcomes.set(job.id, await window.electronAPI!.getJobState(job.cupsJobId!));
            } catch {
              // Sorgu başarısızsa işi takılı bırakma: eskisi gibi tamamlandı sayılır
              outcomes.set(job.id, { state: 'unknown' });
            }
          })
        );

        // Uygulama dışından iptal edilen iş basılmadı: rozeti ve rulo sayacını geri al
        for (const job of finishedJobs) {
          if (outcomes.get(job.id)?.state !== 'canceled') continue;
          const printCount = recordPrintedCount(job.photoKey, -job.copies);
          setPhotos((prev) =>
            prev.map((p) => (photoKey(p) === job.photoKey ? { ...p, printed: printCount > 0, printCount } : p))
          );
          setRollPrintsCount((prev) => Math.max(0, prev - job.copies));
        }

        setQueue((prev) =>
          prev.map((job) => {
            if (job.cupsJobId && (job.status === 'printing' || job.status === 'queued')) {
              const outcome = outcomes.get(job.id);
              if (outcome) {
                resolvingJobIdsRef.current.delete(job.id);
                if (outcome.state === 'canceled') {
                  return { ...job, status: 'cancelled', errorMessage: undefined };
                }
                if (outcome.state === 'aborted') {
                  return { ...job, status: 'failed', errorMessage: outcome.message || 'Baskı yazıcı sistemi tarafından durduruldu' };
                }
                // 'completed' ya da ipptool yoksa 'unknown': eskisi gibi tamamlandı say
                return { ...job, status: 'completed', errorMessage: undefined };
              }
              const cupsJob = cupsJobsById.get(job.cupsJobId);
              // CUPS'ta takılı kalan işin nedenini çekmecede göster, sorun geçince kaldır
              if (cupsJob && cupsJob.problem !== job.errorMessage) {
                return { ...job, errorMessage: cupsJob.problem };
              }
            }
            return job;
          })
        );
      } catch {
        // ignore
      }
    };

    const interval = setInterval(syncCupsQueue, 3000);
    return () => clearInterval(interval);
  }, [recordPrintedCount]);

  // 1. Sistemdeki Yazıcıları Yükle ve USB Takılmasını Canlı İzle
  useEffect(() => {
    async function loadPrinters() {
      if (!window.electronAPI) return;
      try {
        const list = await window.electronAPI.getPrinters();
        setPrinters(list);

        // DNP DS620 varsa öncelikli seç
        if (!selectedPrinter) {
          const dnp = list.find((p) => p.isDNP);
          if (dnp) {
            setSelectedPrinter(dnp.name);
          } else if (list.length > 0) {
            const def = list.find((p) => p.isDefault) || list[0];
            setSelectedPrinter(def.name);
          }
        }
      } catch (err) {
        console.error('Yazıcılar yüklenirken hata:', err);
      }
    }

    loadPrinters();
    // USB takılıp çıkarıldığında canlı algılamak için her 4 saniyede bir kontrol et
    const interval = setInterval(loadPrinters, 4000);
    return () => clearInterval(interval);
  }, [selectedPrinter]);

  // CUPS kuyruğunu duraklat / devam ettir
  const [isTogglingQueue, setIsTogglingQueue] = useState(false);
  const handleToggleQueue = useCallback(async () => {
    const printer = printers.find((p) => p.name === selectedPrinter);
    if (!window.electronAPI || !printer || isTogglingQueue) return;
    const enable = printer.status === 'disabled';
    setIsTogglingQueue(true);
    try {
      const res = await window.electronAPI.setPrinterEnabled(printer.name, enable);
      if (res.success) {
        setPrinters(await window.electronAPI.getPrinters());
      } else {
        setLastPrintStatus({
          success: false,
          message: `Kuyruk ${enable ? 'başlatılamadı' : 'duraklatılamadı'}: ${res.error || 'Bilinmeyen hata'}`,
        });
      }
    } finally {
      setIsTogglingQueue(false);
    }
  }, [printers, selectedPrinter, isTogglingQueue]);

  // Yardımcı: dosyaları listeye ekler; etkinlikte kayıtlı kadraj, renk ve baskı bilgisi geri giydirilir
  const toPhotoItem = useCallback(
    (file: FileItem): PhotoItem => {
        const saved = getPhotoState(file);
        const printCount = saved.printCount ?? 0;
        return {
          ...file,
          printed: printCount > 0,
          printCount,
          cropOffsetX: saved.cropOffsetX ?? 0,
          cropOffsetY: saved.cropOffsetY ?? 0,
          userRotation: saved.userRotation ?? 0,
          fitMode: saved.fitMode,
          adjust: saved.adjust,
          orientation: file.orientation ?? 1,
          width: file.width || 6000,
          height: file.height || 4000,
          isLandscape: file.isLandscape ?? ((file.width || 6000) >= (file.height || 4000)),
        };
    },
    [getPhotoState]
  );

  const addFilesToPhotos = useCallback(
    (newFiles: FileItem[], position: 'start' | 'end' = 'end') => {
      const newPhotos = newFiles.map(toPhotoItem);

      setPhotos((prev) => {
        // Listede zaten olan fotoğrafın nesnesi korunur, yalnızca yeniler eklenir
        const seen = new Set(prev.map((p) => p.path));
        const added = newPhotos.filter((p) => {
          if (seen.has(p.path)) return false;
          seen.add(p.path);
          return true;
        });
        return position === 'start' ? [...added, ...prev] : [...prev, ...added];
      });
    },
    [toPhotoItem]
  );

  // Etkinliğin klasörünü izle: sonradan düşen fotoğraflar listenin sonuna eklenir (seçim ve kuyruk bozulmaz)
  const folderNamesRef = useRef<string[]>([]); // klasör okunduğunda listeye giren adlar; sonrasını izleyici bildirir
  useEffect(() => {
    if (!currentFolder || !window.electronAPI) return;
    const api = window.electronAPI;
    const unsubscribeNew = api.onFolderNewFiles((files) => addFilesToPhotos(files));
    // Klasörden silinen fotoğraf listede kalmasın (önizleme ve baskı dosyayı bulamaz); seçim aşağıdaki efektle düzelir
    const unsubscribeRemoved = api.onFolderRemovedFiles((paths) => {
      const gone = new Set(paths);
      setPhotos((prev) => prev.filter((p) => !gone.has(p.path)));
    });
    void api.watchFolder(currentFolder, folderNamesRef.current);
    return () => {
      unsubscribeNew();
      unsubscribeRemoved();
      void api.unwatchFolder();
    };
  }, [currentFolder, addFilesToPhotos]);

  // Klasör/dosya yüklenirken ilerleme çubuğu (ilerleme ana süreçten 'load-progress' ile gelir)
  const [loadProgress, setLoadProgress] = useState<LoadProgress | null>(null);
  // Etiket yalnızca bir yükleme sürerken doludur: gecikmeli bir olay çubuğu geri getirmesin, dosya diyalogu
  // açıkken de çubuk görünmesin (ilk ilerleme olayı diyalog kapanınca gelir)
  const loadLabelRef = useRef<string | null>(null);
  useEffect(() => {
    if (!window.electronAPI) return;
    return window.electronAPI.onLoadProgress(({ done, total }) => {
      if (loadLabelRef.current) setLoadProgress({ done, total, label: loadLabelRef.current });
    });
  }, []);

  const withLoadProgress = useCallback(async <T,>(label: string, load: () => Promise<T>): Promise<T> => {
    loadLabelRef.current = label;
    setLoadProgress({ done: 0, total: 0, label });
    try {
      return await load();
    } finally {
      loadLabelRef.current = null;
      setLoadProgress(null);
    }
  }, []);

  // 2.6 Drag & Drop (Sürükle - Bırak)
  const handleDragEnter = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current += 1;
    setIsDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounterRef.current -= 1;
    if (dragCounterRef.current <= 0) {
      dragCounterRef.current = 0;
      setIsDragOver(false);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
    dragCounterRef.current = 0;

    const api = window.electronAPI;
    if (!api || !e.dataTransfer.files) return;
    // Yollar await'ten önce alınır: dataTransfer olaydan sonra boşalır
    const paths = Array.from(e.dataTransfer.files)
      .map((file) => api.getFilePath(file))
      .filter(Boolean);
    if (paths.length === 0) return;

    if (appMode !== 'event') {
      if ((await api.pathKind(paths[0])) === 'dir') {
        setDraftFolder(paths[0]);
        setWelcomeMessage(null);
      } else {
        setWelcomeMessage({
          kind: 'error',
          text: 'Buraya fotoğraf klasörünü bırakın. Tek tek fotoğrafları etkinlik başladıktan sonra ekleyebilirsiniz.',
        });
      }
      return;
    }

    // Etkinliğin kendi klasörü varsa bırakılanlar oraya kopyalanır, indikçe listeye düşer
    if (openedEvent?.hasOwnDir) {
      try {
        if ((await api.importFiles(paths)) === 0) {
          setEventInfo('Bırakılanlar arasında eklenecek yeni fotoğraf yok (JPG, PNG, WebP, ARW).');
        }
      } catch (err) {
        setEventInfo(`Fotoğraflar eklenemedi: ${errorText(err)}`);
      }
      return;
    }

    const token = eventTokenRef.current;
    const { files } = await withLoadProgress('Fotoğraflar ekleniyor', () => api.loadFiles(paths));
    if (token !== eventTokenRef.current) return; // bu arada etkinlik değişti
    if (files.length === 0) {
      setEventInfo('Bırakılanlar arasında desteklenen fotoğraf yok (JPG, PNG, WebP, ARW).');
      return;
    }
    // İzlenen klasördekiler devam ederken zaten okunur; yalnızca dışarıdan eklenenler kaydedilir
    const extra = files.filter((f) => f.path.slice(0, -f.name.length - 1) !== currentFolder).map((f) => f.path);
    if (extra.length > 0) recorder.send({ addExtraFiles: extra });
    addFilesToPhotos(files);
  };

  // Filtrelenmiş Fotoğraf Listesi
  const filteredPhotos = useMemo(() => {
    if (filterMode === 'printed') return photos.filter((p) => p.printed);
    if (filterMode === 'unprinted') return photos.filter((p) => !p.printed);
    return photos;
  }, [photos, filterMode]);

  // Liste değişince (ör. "Basılmayan" filtresinde basılan fotoğraf çıkınca) seçim görüntülenen fotoğrafta kalır;
  // o fotoğraf listeden çıktıysa aynı sıradaki (liste sonuysa son) fotoğraf seçilir.
  const viewedPathRef = useRef<string | null>(null);
  useEffect(() => {
    const viewedPath = viewedPathRef.current;
    const idx = viewedPath ? filteredPhotos.findIndex((p) => p.path === viewedPath) : -1;
    if (idx !== -1) {
      setSelectedIndex(idx);
    } else if (filteredPhotos.length > 0) {
      setSelectedIndex((prev) => Math.min(prev, filteredPhotos.length - 1));
    }
  }, [filteredPhotos]);

  // Seçili aktif fotoğraf
  const currentPhoto = filteredPhotos[selectedIndex] || null;

  // Bu fotoğrafın kadraj modu (F ile değişir)
  const currentFitMode = getFitMode(currentPhoto);
  // Yukarıdaki efektten sonra çalışır: liste değişiminde önce eski görüntülenen fotoğraf okunur
  useEffect(() => {
    viewedPathRef.current = currentPhoto?.path ?? null;
  }, [currentPhoto?.path]);

  // Komşu fotoğrafların 1600px önizlemesini önden çöz: ok tuşuyla geçiş anında olsun
  useEffect(() => {
    const neighbors = [selectedIndex + 1, selectedIndex - 1, selectedIndex + 2]
      .map((i) => filteredPhotos[i])
      .filter((p): p is PhotoItem => Boolean(p));
    const imgs = neighbors.map((p) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = `media-thumb://thumb?path=${encodeURIComponent(p.path)}&size=1600`;
      return img;
    });
    return () => {
      imgs.forEach((img) => {
        img.src = '';
      });
    };
  }, [selectedIndex, filteredPhotos]);

  // 3. Döndürme ve Kadraj Ayarları
  const handleRotate = useCallback(() => {
    if (!currentPhoto) return;
    setPhotos((prev) =>
      prev.map((p) =>
        p.path === currentPhoto.path
          ? { ...p, userRotation: ((p.userRotation || 0) + 90) % 360 }
          : p
      )
    );
  }, [currentPhoto]);

  const handleAdjustCrop = useCallback((deltaX: number, deltaY: number) => {
    if (!currentPhoto) return;
    setPhotos((prev) =>
      prev.map((p) => {
        if (p.path !== currentPhoto.path) return p;
        const newX = Math.max(-100, Math.min(100, (p.cropOffsetX || 0) + deltaX));
        const newY = Math.max(-100, Math.min(100, (p.cropOffsetY || 0) + deltaY));
        return { ...p, cropOffsetX: newX, cropOffsetY: newY };
      })
    );
  }, [currentPhoto]);

  const handleResetCrop = useCallback(() => {
    if (!currentPhoto) return;
    setPhotos((prev) =>
      prev.map((p) =>
        p.path === currentPhoto.path
          ? { ...p, cropOffsetX: 0, cropOffsetY: 0 }
          : p
      )
    );
  }, [currentPhoto]);

  // Sayfaya sığdır ↔ kâğıdı doldur: yalnızca bu fotoğraf için (F). Seri akışta tek bir kare
  // kırpılmadan basılabilsin diye fotoğraf başına tutulur, kalıcı bir ayarı yoktur.
  const handleToggleFit = useCallback(() => {
    if (!currentPhoto) return;
    const next: FitMode = getFitMode(currentPhoto) === 'fit' ? 'fill' : 'fit';
    setPhotos((prev) => prev.map((p) => (p.path === currentPhoto.path ? { ...p, fitMode: next } : p)));
  }, [currentPhoto]);

  // Renk ayarı (parlaklık, kontrast, doygunluk, sıcaklık): bu fotoğraf için; baskı anında işe sabitlenir
  const handleAdjustChange = useCallback(
    (next: ColorAdjust) => {
      if (!currentPhoto) return;
      setPhotos((prev) => prev.map((p) => (p.path === currentPhoto.path ? { ...p, adjust: next } : p)));
    },
    [currentPhoto]
  );
  const handleResetAdjust = useCallback(() => handleAdjustChange({ ...NEUTRAL_ADJUST }), [handleAdjustChange]);
  // Aynı ışıkta çekilmiş seri için: seçili karenin ayarı listedeki tüm fotoğraflara kopyalanır
  const handleApplyAdjustToAll = useCallback(() => {
    if (!currentPhoto) return;
    const source = currentPhoto.adjust ?? NEUTRAL_ADJUST;
    setPhotos((prev) => prev.map((p) => ({ ...p, adjust: { ...source } })));
  }, [currentPhoto]);

  // Mesajlarda sürücünün seçenek etiketi kullanılır (Windows'ta yüzey değeri sürücü kimliğidir)
  const finishName = (value: string) =>
    finishDisplayName(
      value,
      printerCapabilities?.options
        .find((o) => o.name === printerCapabilities.finishOptionName)
        ?.choices.find((c) => c.value === value)?.label
    );

  // 4. Yazdırma (Baskı Motoru)
  // Baskılar arka planda sırayla hazırlanıp gönderilir: arayüz beklemez, kullanıcı gezinip basmaya devam eder.
  const printChainRef = useRef<Promise<void>>(Promise.resolve());
  const [preparingCount, setPreparingCount] = useState(0);
  // Hazırlanmakta olan fotoğraflar: aynı fotoğrafın yanlışlıkla art arda iki kez gönderilmesini engeller
  const preparingPathsRef = useRef<Set<string>>(new Set());
  // İptali süren işler: yazıcı yanıtı gelene kadar butonu kilitler (çift tıklamayı önler)
  const [cancellingJobIds, setCancellingJobIds] = useState<Set<string>>(() => new Set());
  // Hazırlanırken iptal istenen işler: sırası gelince hiç gönderilmez, gönderildiyse anında geri çekilir
  const cancelRequestedRef = useRef<Set<string>>(new Set());

  // Baskı öncesi iptal süresi: Space/Enter'dan sonra iş bu kadar bekler, Esc/İptal ile vazgeçilebilir (0 = anında)
  const [printDelaySec, setPrintDelaySec] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(PRINT_DELAY_KEY);
      if (saved !== null) return clampPrintDelay(Number(saved));
    } catch {}
    return DEFAULT_PRINT_DELAY_SEC;
  });
  const handleChangePrintDelay = useCallback((seconds: number) => {
    const value = clampPrintDelay(seconds);
    setPrintDelaySec(value);
    try {
      localStorage.setItem(PRINT_DELAY_KEY, String(value));
    } catch {}
  }, []);
  // Bekleyenlerin tek doğruluk kaynağı ref'tir (klavye işleyicisi ve zamanlayıcılar güncel listeyi buradan okur)
  const [pendingPrints, setPendingPrints] = useState<PendingPrint[]>([]);
  const pendingPrintsRef = useRef<PendingPrint[]>([]);
  const pendingTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const updatePending = useCallback((update: (prev: PendingPrint[]) => PendingPrint[]) => {
    pendingPrintsRef.current = update(pendingPrintsRef.current);
    setPendingPrints(pendingPrintsRef.current);
  }, []);
  const cancelPendingPrint = useCallback(
    (id: string) => {
      const timer = pendingTimersRef.current.get(id);
      if (timer) clearTimeout(timer);
      pendingTimersRef.current.delete(id);
      updatePending((prev) => prev.filter((p) => p.id !== id));
    },
    [updatePending]
  );
  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  const enqueuePrint = useCallback(
    (job: PrintJob, effectiveIsLandscape: boolean, isReprint: boolean) => {
      if (!window.electronAPI || !selectedPrinter || preparingPathsRef.current.has(job.photoPath)) return;

      // Ayarlar basıldığı anda sabitlenir; kullanıcı sonra başka yazıcı/kâğıt seçse de bu iş etkilenmez
      const printerName = selectedPrinter;
      const mediaOptionName = printerCapabilities?.mediaOptionName || undefined;
      const finishOptionName = printerCapabilities?.finishOptionName || undefined;
      const summary = `${job.copies} kopya, ${finishName(job.finish)}`;

      preparingPathsRef.current.add(job.photoPath);
      setPreparingCount((n) => n + 1);
      setQueue((prev) => [{ ...job, printerName }, ...prev]);

      const markCancelled = () => {
        cancelRequestedRef.current.delete(job.id);
        setQueue((prev) => prev.map((j) => (j.id === job.id ? { ...j, status: 'cancelled' } : j)));
        setCancellingJobIds((prev) => {
          const next = new Set(prev);
          next.delete(job.id);
          return next;
        });
      };

      printChainRef.current = printChainRef.current.then(async () => {
        try {
          if (cancelRequestedRef.current.has(job.id)) {
            markCancelled();
            return;
          }
          // 1. Tam çözünürlüklü baskı raster'ı (ana süreçte sharp; yoksa canvas yedeği)
          const spoolPath = await createPrintFile({
            filePath: job.photoPath,
            isLandscape: effectiveIsLandscape,
            cropOffsetX: job.cropOffsetX,
            cropOffsetY: job.cropOffsetY,
            userRotation: job.userRotation,
            mediaSizeToken: job.mediaSize,
            fitMode: job.fitMode,
            adjust: job.adjust,
            dpi: 300,
          });

          // 2. Yazıcı kuyruğuna gönder
          const printResult = await window.electronAPI!.executePrint({
            filePath: spoolPath,
            printerName,
            copies: job.copies,
            mediaSize: job.mediaSize,
            finish: job.finish,
            mediaOptionName,
            finishOptionName,
          });

          if (printResult.success && cancelRequestedRef.current.has(job.id)) {
            // Hazırlanırken iptal istendi: kuyruğa ulaşan işi hemen geri çek (basıldı sayılmaz)
            const res = printResult.cupsJobId
              ? await window.electronAPI!.cancelPrintJob(printResult.cupsJobId)
              : { success: false, error: 'İş numarası alınamadı' };
            if (res.success) {
              markCancelled();
              return;
            }
            cancelRequestedRef.current.delete(job.id);
            setLastPrintStatus({ success: false, message: `${job.photoName} iptal edilemedi: ${res.error || 'Bilinmeyen hata'}` });
          }

          if (printResult.success) {
            setRollPrintsCount((prev) => prev + job.copies);
            setQueue((prev) =>
              prev.map((j) =>
                j.id === job.id
                  ? { ...j, cupsJobId: printResult.cupsJobId, status: printResult.cupsJobId ? 'queued' : 'completed' }
                  : j
              )
            );
            // Basıldı rozeti (etkinlik kaydından)
            const printCount = recordPrintedCount(job.photoKey, job.copies);
            setPhotos((prev) =>
              prev.map((p) => (photoKey(p) === job.photoKey ? { ...p, printed: true, printCount } : p))
            );
            setLastPrintStatus({
              success: true,
              message: `${job.photoName} ${isReprint ? 'tekrar ' : ''}kuyruğa gönderildi (${summary}).`,
            });
          } else {
            setQueue((prev) =>
              prev.map((j) => (j.id === job.id ? { ...j, status: 'failed', errorMessage: printResult.error } : j))
            );
            setLastPrintStatus({
              success: false,
              message: `${job.photoName}: yazdırma hatası: ${printResult.error || 'Bilinmeyen hata'}`,
            });
          }
        } catch (err) {
          console.error('Yazdırma işlemi başarısız:', err);
          setQueue((prev) =>
            prev.map((j) =>
              j.id === job.id ? { ...j, status: 'failed', errorMessage: 'Baskı hazırlığı sırasında hata oluştu' } : j
            )
          );
          setLastPrintStatus({ success: false, message: `${job.photoName}: baskı hazırlığı sırasında hata oluştu.` });
        } finally {
          preparingPathsRef.current.delete(job.photoPath);
          setPreparingCount((n) => n - 1);
        }
      });
    },
    // finishName printerCapabilities'e bağlı
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedPrinter, printerCapabilities, recordPrintedCount]
  );

  // Fotoğrafı iptal süresiyle (Esc) kuyruğa hazırlar; ayarlar bu anda işe sabitlenir
  const schedulePrint = useCallback(
    (photo: PhotoItem, jobCopies: number, delaySec: number, fromCamera = false) => {
      const isRotated90 = photo.userRotation === 90 || photo.userRotation === 270;
      const effectiveIsLandscape = isRotated90 ? !photo.isLandscape : (photo.isLandscape ?? true);
      setLastPrintStatus(null);
      const job: PrintJob = {
        id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        photoName: photo.name,
        photoPath: photo.path,
        photoKey: photoKey(photo),
        copies: jobCopies,
        finish: printerSettings.finishValue || finish,
        mediaSize: printerSettings.mediaSize,
        timestamp: Date.now(),
        status: 'printing',
        cropOffsetX: photo.cropOffsetX || 0,
        cropOffsetY: photo.cropOffsetY || 0,
        userRotation: photo.userRotation || 0,
        fitMode: getFitMode(photo),
        // Nötr ayar hiç saklanmaz: eski davranışla bit düzeyinde aynı baskı
        adjust: isNeutralAdjust(photo.adjust) ? undefined : { ...photo.adjust! },
      };

      if (delaySec <= 0) {
        enqueuePrint(job, effectiveIsLandscape, false);
        return true;
      }
      // Aynı kare zaten iptal süresindeyse ikinci kez bekletme/basma
      if (pendingPrintsRef.current.some((p) => p.photoPath === photo.path)) return false;

      // İş (ayarlar, yazıcı, kâğıt dahil) basıldığı anda sabitlendi; süre dolunca olduğu gibi kuyruğa girer
      const delayMs = delaySec * 1000;
      updatePending((prev) => [...prev, { id: job.id, photoPath: photo.path, photoName: photo.name, delayMs, fromCamera }]);
      const timer = setTimeout(() => {
        pendingTimersRef.current.delete(job.id);
        updatePending((prev) => prev.filter((p) => p.id !== job.id));
        enqueuePrint(job, effectiveIsLandscape, false);
      }, delayMs);
      pendingTimersRef.current.set(job.id, timer);
      return true;
    },
    [finish, printerSettings, enqueuePrint, updatePending]
  );

  const handlePrint = useCallback(() => {
    if (currentPhoto) schedulePrint(currentPhoto, copies, printDelaySec);
  }, [currentPhoto, copies, printDelaySec, schedulePrint]);

  // 4.5. Tekrar Bas (Reprint) - Kuyruk Çekmecesinden
  const handleReprintJob = useCallback(
    (job: PrintJob) => {
      const targetPhoto = photos.find((p) => p.path === job.photoPath);
      const isRotated90 = job.userRotation === 90 || job.userRotation === 270;
      const effectiveIsLandscape = isRotated90
        ? !(targetPhoto?.isLandscape ?? true)
        : (targetPhoto?.isLandscape ?? true);
      setLastPrintStatus(null);
      enqueuePrint(
        {
          ...job,
          id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          finish: job.finish || printerSettings.finishValue || finish,
          mediaSize: job.mediaSize || printerSettings.mediaSize,
          fitMode: job.fitMode || 'fill',
          timestamp: Date.now(),
          status: 'printing',
          cupsJobId: undefined,
          errorMessage: undefined,
        },
        effectiveIsLandscape,
        true
      );
    },
    [photos, printerSettings, finish, enqueuePrint]
  );

  // 4.6. Kuyruktaki İşi İptal Et

  const handleCancelJob = useCallback(async (job: PrintJob) => {
    if (!window.electronAPI) return;
    if (!job.cupsJobId) {
      // Henüz hazırlanıyor: sırası gelince gönderilmez (ya da gönderildiği anda geri çekilir)
      if (job.status === 'printing') {
        cancelRequestedRef.current.add(job.id);
        setCancellingJobIds((prev) => new Set(prev).add(job.id));
      }
      return;
    }

    setCancellingJobIds((prev) => new Set(prev).add(job.id));
    try {
      const res = await window.electronAPI.cancelPrintJob(job.cupsJobId);
      if (res.success) {
        setQueue((prev) =>
          prev.map((j) =>
            j.id === job.id ? { ...j, status: 'cancelled' } : j
          )
        );
        // İptal edilen iş basılmadı: rozeti ve rulo sayacını geri al
        const printCount = recordPrintedCount(job.photoKey, -job.copies);
        setPhotos((prev) =>
          prev.map((p) =>
            photoKey(p) === job.photoKey ? { ...p, printed: printCount > 0, printCount } : p
          )
        );
        setRollPrintsCount((prev) => Math.max(0, prev - job.copies));
      } else {
        setLastPrintStatus({
          success: false,
          message: `İş iptal edilemedi: ${res.error || 'Bilinmeyen hata'}`,
        });
      }
    } catch (err) {
      console.error('İş iptal edilemedi:', err);
    } finally {
      setCancellingJobIds((prev) => {
        const next = new Set(prev);
        next.delete(job.id);
        return next;
      });
    }
  }, [recordPrintedCount]);

  const handleCancelAll = useCallback(() => {
    queueRef.current
      .filter((j) => j.status === 'printing' || j.status === 'queued')
      .forEach((j) => void handleCancelJob(j));
  }, [handleCancelJob]);

  const handleClearHistory = useCallback(() => {
    setQueue((prev) => prev.filter((j) => j.status === 'printing' || j.status === 'queued'));
  }, []);

  const handleResetRoll = useCallback(() => {
    setRollPrintsCount(0);
  }, []);

  // Elle rulo sayacının kapasitesi kâğıt boyutu başına saklanır (varsayılan: 6x8 → 200, 4x6 → 400)
  const rollCapacityKey = `cullprint_roll_capacity_${printerSettings.mediaSize.replace(/\|.*$/, '')}`;
  const [rollCapacity, setRollCapacity] = useState<number>(200);
  useEffect(() => {
    const saved = Number(localStorage.getItem(rollCapacityKey));
    setRollCapacity(saved > 0 ? saved : defaultRollCapacity(printerSettings.mediaSize));
  }, [rollCapacityKey, printerSettings.mediaSize]);
  const handleChangeRollCapacity = useCallback(
    (capacity: number) => {
      if (!Number.isFinite(capacity) || capacity < 1) return;
      setRollCapacity(capacity);
      localStorage.setItem(rollCapacityKey, String(capacity));
    },
    [rollCapacityKey]
  );

  // 5. Global Klavye Kısayolları
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Karşılama ekranı, etkinlik menüsü ve bitirme penceresi kendi tuşlarını yönetir: Enter/Space baskı başlatmasın
      if (appMode !== 'event' || isEventMenuOpen || endDialog || isCameraOpen || isCardOpen) return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') {
        return;
      }

      // Ayarlar açıkken yalnızca Escape; kuyruk çekmecesi açıkken Escape ve Q (kapatmak için)
      if (isSettingsOpen && e.key !== 'Escape') {
        return;
      }
      if (isQueueOpen && e.key !== 'Escape' && e.key !== 'q' && e.key !== 'Q') {
        return;
      }

      switch (e.key) {
        case ' ':
        case 'Enter':
          e.preventDefault();
          // Basılı tutulan tuşun otomatik tekrarı yeni baskı başlatmasın
          if (!e.repeat) handlePrint();
          break;

        case 'ArrowLeft':
          e.preventDefault();
          setSelectedIndex((prev) => Math.max(0, prev - 1));
          break;

        case 'ArrowRight':
          e.preventDefault();
          setSelectedIndex((prev) => Math.min(filteredPhotos.length - 1, prev + 1));
          break;

        // Yukarı/Aşağı: fotoğrafın kırpıldığı eksende kaydır (dikeyde üst/alt, yatayda sol/sağ);
        // Sol/Sağ oklar fotoğraf değiştirmeye ayrılmış
        case 'ArrowUp':
        case 'ArrowDown': {
          e.preventDefault();
          if (!currentPhoto) break;
          if (currentFitMode === 'fit') break; // sığdırmada kırpma yok, kaydıracak bir şey de yok
          const step = e.key === 'ArrowUp' ? -5 : 5; // Yukarı: kafa kurtar / sola kaydır
          if (getCropAxis(currentPhoto, printerSettings.mediaSize) === 'x') {
            handleAdjustCrop(step, 0);
          } else {
            handleAdjustCrop(0, step);
          }
          break;
        }

        case 'r':
        case 'R':
          e.preventDefault();
          handleRotate();
          break;

        case 'c':
        case 'C':
          e.preventDefault();
          handleResetCrop();
          break;

        case 'f':
        case 'F':
          e.preventDefault();
          handleToggleFit();
          break;

        case 'q':
        case 'Q':
          e.preventDefault();
          setIsQueueOpen((prev) => !prev);
          break;

        case 'Escape':
          if (isSettingsOpen) {
            e.preventDefault();
            setIsSettingsOpen(false);
            break;
          }
          if (isQueueOpen) {
            e.preventDefault();
            setIsQueueOpen(false);
            break;
          }
          // Hiçbir panel açık değilse Esc, iptal süresindeki en son baskıyı geri alır
          {
            const latest = pendingPrintsRef.current[pendingPrintsRef.current.length - 1];
            if (latest) {
              e.preventDefault();
              cancelPendingPrint(latest.id);
            }
          }
          break;

        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
        case '9':
          setCopies(parseInt(e.key, 10));
          break;

        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    handlePrint,
    handleAdjustCrop,
    handleRotate,
    handleResetCrop,
    handleToggleFit,
    currentPhoto,
    currentFitMode,
    filteredPhotos.length,
    isQueueOpen,
    isSettingsOpen,
    cancelPendingPrint,
    appMode,
    isEventMenuOpen,
    endDialog,
    isCameraOpen,
    isCardOpen,
  ]);

  // İstatistikler
  const printedCount = useMemo(() => photos.filter((p) => p.printed).length, [photos]);
  const unprintedCount = photos.length - printedCount;
  const activeJobCount = useMemo(
    () => queue.filter((j) => j.status === 'printing' || j.status === 'queued').length,
    [queue]
  );

  // 6. Etkinlik
  useEventSync(recorder, {
    photos,
    queue,
    selectedKey: currentPhoto ? photoKey(currentPhoto) : undefined,
    filterMode,
    isReady: isEventReady,
    isFolderMissing: missingFolder !== null,
    finishName,
  });

  useEffect(() => window.electronAPI?.onEventSaveStatus(setSaveError), []);

  const refreshWelcome = useCallback(async () => {
    if (!window.electronAPI) return;
    const [current, archive] = await Promise.all([
      window.electronAPI.getCurrentEvent(),
      window.electronAPI.listArchivedEvents(),
    ]);
    setCurrentEvent(current);
    setArchivedEvents(archive);
  }, []);

  useEffect(() => {
    refreshWelcome()
      .catch((err) => setWelcomeMessage({ kind: 'error', text: `Etkinlikler okunamadı: ${errorText(err)}` }))
      .finally(() => setAppMode('welcome'));
  }, [refreshWelcome]);

  // Klasörü okur ve izlemeyi başlatır; klasör yoksa etkinlik bozulmaz, gelmesi beklenir
  const loadEventFolder = useCallback(
    async (folder: string): Promise<FileItem[]> => {
      const token = eventTokenRef.current;
      const files = await window.electronAPI!.readFolder(folder);
      if (token !== eventTokenRef.current) return [];
      if (!files) {
        setCurrentFolder(null);
        setMissingFolder(folder);
        return [];
      }
      folderNamesRef.current = files.map((f) => f.name);
      setMissingFolder(null);
      setCurrentFolder(folder);
      return files;
    },
    []
  );

  const closeOpenedEvent = useCallback(() => {
    eventTokenRef.current++;
    recorder.detach();
    setOpenedEvent(null);
    setIsEventReady(false);
    setCurrentFolder(null);
    setMissingFolder(null);
    setEventInfo(null);
    setPhotos([]);
    setQueue([]);
    setSelectedIndex(0);
    setFilterMode('all');
    setCopies(1);
    setLastPrintStatus(null);
    setIsQueueOpen(false);
    setIsSettingsOpen(false);
  }, [recorder]);

  const openEvent = useCallback(
    async (record: EventRecord) => {
      const api = window.electronAPI!;
      closeOpenedEvent();
      const token = eventTokenRef.current;
      recorder.attach(record);
      setOpenedEvent({ id: record.id, name: record.name, isCamera: Boolean(record.camera), hasOwnDir: Boolean(record.ownDir) });
      setCameraAutoPrint(record.camera?.autoPrint ?? 'resent');
      setFilterMode(record.view.filterMode ?? 'all');
      setWelcomeMessage(null);
      setAppMode('event');
      try {
        await withLoadProgress('Fotoğraflar yükleniyor', async () => {
          const folderFiles = record.folderPath ? await loadEventFolder(record.folderPath) : [];
          const extra = record.extraFiles.length > 0 ? await api.loadFiles(record.extraFiles) : { files: [], missing: 0 };
          if (token !== eventTokenRef.current) return;
          const files = [...folderFiles, ...extra.files];
          // Kaldığı fotoğraf seçili açılır (seçim, liste değişince viewedPathRef'i izler)
          const selected = files.find((f) => photoKey(f) === record.view.selectedKey);
          if (selected) viewedPathRef.current = selected.path;
          addFilesToPhotos(files, 'start');
          if (extra.missing > 0) {
            setEventInfo(`Etkinliğe eklenmiş ${extra.missing} fotoğraf yerinde yok. Ayarları kayıtlı, dosyalar dönünce uygulanır.`);
          }
        });
      } catch (err) {
        console.error('Etkinlik fotoğrafları yüklenemedi:', err);
        if (token === eventTokenRef.current) setEventInfo(`Fotoğraflar yüklenemedi: ${errorText(err)}`);
      }
      if (token === eventTokenRef.current) setIsEventReady(true);
    },
    [closeOpenedEvent, recorder, withLoadProgress, loadEventFolder, addFilesToPhotos]
  );

  // Kayıp klasör: kart takılınca kendiliğinden yüklenir; yol değiştiyse kullanıcı yenisini gösterir
  const isRetryingFolderRef = useRef(false);
  const retryMissingFolder = useCallback(
    async (folder: string) => {
      if (!window.electronAPI || isRetryingFolderRef.current) return;
      isRetryingFolderRef.current = true;
      const token = eventTokenRef.current;
      try {
        if ((await window.electronAPI.pathKind(folder)) !== 'dir' || token !== eventTokenRef.current) return;
        const files = await withLoadProgress('Fotoğraflar yükleniyor', () => loadEventFolder(folder));
        if (token === eventTokenRef.current) addFilesToPhotos(files, 'start');
      } finally {
        isRetryingFolderRef.current = false;
      }
    },
    [withLoadProgress, loadEventFolder, addFilesToPhotos]
  );
  useEffect(() => {
    if (!missingFolder || !isEventReady) return;
    const interval = setInterval(() => void retryMissingFolder(missingFolder), MISSING_FOLDER_POLL_MS);
    return () => clearInterval(interval);
  }, [missingFolder, isEventReady, retryMissingFolder]);

  const handleReplaceMissingFolder = async () => {
    const token = eventTokenRef.current;
    const folder = await window.electronAPI?.selectFolder();
    if (!folder || token !== eventTokenRef.current) return;
    recorder.send({ folderPath: folder }, true);
    setMissingFolder(folder);
    await retryMissingFolder(folder);
  };

  const handleChooseDraftFolder = async () => {
    const folder = await window.electronAPI?.selectFolder();
    if (folder) setDraftFolder(folder);
  };

  // Karşılama ekranındaki işlemler: aynı anda tek işlem, hata kullanıcıya gösterilir
  const runEventAction = async (failure: string, action: () => Promise<void>) => {
    if (isEventBusy) return;
    setIsEventBusy(true);
    try {
      await action();
    } catch (err) {
      console.error(failure, err);
      setWelcomeMessage({ kind: 'error', text: `${failure}: ${errorText(err)}` });
    } finally {
      setIsEventBusy(false);
    }
  };

  const startEvent = async (input: EventStartInput) => {
    const record = await window.electronAPI!.startEvent(input);
    setDraftFolder(null);
    void openEvent(record);
  };

  const requestEndEvent = async (next: EventStartInput | null) => {
    setIsEventMenuOpen(false);
    const { event } = await window.electronAPI!.getCurrentEvent();
    if (!event) return;
    setEndError(null);
    setEndDialog({ event, next });
  };

  const handleStartEvent = (input: EventStartInput) =>
    runEventAction('Etkinlik başlatılamadı', () =>
      currentEvent.event ? requestEndEvent(input) : startEvent(input)
    );

  const handleContinueEvent = () =>
    runEventAction('Etkinlik açılamadı', async () => {
      if (openedEvent && openedEvent.id === currentEvent.event?.id) {
        setWelcomeMessage(null);
        setAppMode('event');
        return;
      }
      void openEvent(await window.electronAPI!.resumeEvent());
    });

  const handleGoWelcome = () => {
    setIsEventMenuOpen(false);
    setIsQueueOpen(false);
    setIsSettingsOpen(false);
    void runEventAction('Etkinlikler okunamadı', refreshWelcome).then(() => setAppMode('welcome'));
  };

  const handleOpenFolder = async () => {
    setIsEventMenuOpen(false);
    const error = await window.electronAPI?.openEventFolder();
    if (error) setEventInfo(error);
  };

  const handleConfirmEnd = async (endOptions: EventEndOptions) => {
    if (!endDialog || isEnding || activePrintCount > 0) return;
    setIsEnding(true);
    setEndError(null);
    try {
      const ended = await window.electronAPI!.endEvent(endDialog.event.id, endOptions);
      const { next } = endDialog;
      closeOpenedEvent();
      setEndDialog(null);
      setAppMode('welcome');
      const isDeleteFailed = Boolean(endOptions.deletePhotos && !ended.photosDeleted);
      const photosNote = !ended.ownDir
        ? ''
        : ended.photosDeleted
          ? ' Fotoğraflar bilgisayardan silindi.'
          : isDeleteFailed
            ? ` Fotoğraflar silinemedi: ${ended.ownDir}`
            : ended.photoCount > 0
              ? ` Fotoğraflar: ${ended.ownDir}`
              : '';
      setWelcomeMessage({
        kind: isDeleteFailed ? 'error' : 'success',
        text: `${ended.name} bitti ve geçmişe kaydedildi.${photosNote}`,
      });
      await refreshWelcome();
      if (next) await startEvent(next);
    } catch (err) {
      console.error('Etkinlik bitirilemedi:', err);
      const text = errorText(err);
      setEndError(`İşlem tamamlanamadı: ${text}`);
      setWelcomeMessage({ kind: 'error', text: `İşlem tamamlanamadı: ${text}` });
    } finally {
      setIsEnding(false);
    }
  };

  // Kablosuz kamera: durum, gelen kare ve kameradan baskı isteği
  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    void api.getCameraStatus().then(setCameraStatus).catch(() => {});
    return api.onCameraStatus(setCameraStatus);
  }, []);

  const photosRef = useRef(photos);
  photosRef.current = photos;
  const activePrinter = printers.find((p) => p.name === selectedPrinter);
  // Kendiliğinden baskıyı engelleyen durum (kullanıcı masada olmayabilir: sessizce boşa iş gönderme)
  const cameraPrintBlocker = !activePrinter
    ? 'yazıcı bulunamadı'
    : activePrinter.isDNP && activePrinter.usbConnected === false
      ? 'yazıcının USB kablosu takılı değil'
      : activePrinter.status === 'disabled' && !activePrinter.pausedByUser
        ? 'yazıcı hata ile durdu'
        : activePrinter.mediaRemaining === 0
          ? 'yazıcıda kâğıt bitti'
          : null;
  // RAW+JPEG kaydında aynı kare iki dosya (DSC01.ARW + DSC01.JPG) olarak gelir: yalnız ilki basılır
  const cameraPrintedStemsRef = useRef(new Map<string, { name: string; at: number }>());
  const handleCameraFileRef = useRef<(file: FileItem, resent: boolean, receivedAt: number) => void>(() => {});
  handleCameraFileRef.current = (file, resent, receivedAt) => {
    addFilesToPhotos([file]);
    if (cameraAutoPrint === 'off' || (cameraAutoPrint === 'resent' && !resent)) return;
    // Etkinlik ekranı açılmadan (karşılama ekranındayken) alınmış kare sonradan kendiliğinden basılmaz
    if (receivedAt < cameraListenSinceRef.current) return;
    // Listede varsa masada yapılan kadraj/renk ayarıyla, yoksa ortalı varsayılanla
    const photo = photosRef.current.find((p) => p.path === file.path) ?? toPhotoItem(file);
    if (cameraPrintBlocker) {
      const message = `Kameradan baskı isteği (${file.name}) basılmadı: ${cameraPrintBlocker}.`;
      setLastPrintStatus({ success: false, message });
      setEventInfo(message);
      return;
    }
    const stem = file.name.replace(/\.[^.]+$/, '').toLowerCase();
    const previous = cameraPrintedStemsRef.current.get(stem);
    if (previous && previous.name !== file.name && receivedAt - previous.at < CAMERA_PAIR_WINDOW_MS) return;
    cameraPrintedStemsRef.current.set(stem, { name: file.name, at: receivedAt });
    schedulePrint(photo, 1, Math.max(printDelaySec, CAMERA_PRINT_DELAY_SEC), true);
  };
  const isCameraEvent = openedEvent?.isCamera ?? false;
  // Yalnızca etkinlik ekranı açıkken (iptal çubuğu görünürken) dinlenir; karşılamada gelen kare klasör izleyicisiyle eklenir
  const isCameraLive = isCameraEvent && appMode === 'event';
  const cameraListenSinceRef = useRef(Infinity);
  useEffect(() => {
    if (!isCameraLive || !window.electronAPI) return;
    cameraListenSinceRef.current = Date.now();
    const off = window.electronAPI.onCameraFile(({ file, resent, receivedAt }) =>
      handleCameraFileRef.current(file, resent, receivedAt)
    );
    return () => {
      cameraListenSinceRef.current = Infinity;
      off();
    };
  }, [isCameraLive]);

  const handleChangeCameraAutoPrint = (mode: CameraAutoPrint) => {
    setCameraAutoPrint(mode);
    recorder.send({ cameraAutoPrint: mode }, true);
  };

  const handleExportCsv = (id: string) =>
    runEventAction('CSV kaydedilemedi', async () => {
      const saved = await window.electronAPI!.exportEventCsv(id);
      if (saved) setWelcomeMessage({ kind: 'success', text: `Baskı listesi kaydedildi: ${saved}` });
    });

  // Bitirmeyi engelleyen baskılar: iptal süresindekiler, hazırlananlar, yazıcı kuyruğundakiler
  const activePrintCount = pendingPrints.length + activeJobCount;
  // Bitirme penceresi açıkken biten/iptal edilen iş özete yansısın
  const isEndDialogOpen = endDialog !== null;
  useEffect(() => {
    if (!isEndDialogOpen) return;
    void window.electronAPI?.getCurrentEvent().then(({ event }) => {
      if (event) setEndDialog((prev) => (prev && prev.event.id === event.id ? { ...prev, event } : prev));
    });
  }, [isEndDialogOpen, queue]);

  return (
    <div
      className="app-shell"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* Sürükle - Bırak Tam Ekran Katmanı */}
      {isDragOver && (
        <div className="drag-drop-overlay">
          <UploadCloud size={64} className="drag-drop-icon" />
          <span className="drag-drop-title">
            {appMode === 'event' ? 'Fotoğrafları Buraya Bırakın' : 'Fotoğraf Klasörünü Buraya Bırakın'}
          </span>
          <span className="drag-drop-subtitle">
            {appMode !== 'event'
              ? 'Yeni etkinliğin klasörü olacak'
              : openedEvent?.hasOwnDir
                ? 'Etkinliğin klasörüne kopyalanacak'
                : 'Fotoğraflar ya da klasörler etkinliğe eklenecek'}
          </span>
        </div>
      )}

      {appMode === 'welcome' && (
        <WelcomeScreen
          current={currentEvent}
          archive={archivedEvents}
          printer={printers.find((p) => p.name === selectedPrinter)}
          isBusy={isEventBusy || isEnding}
          message={welcomeMessage}
          onDismissMessage={() => setWelcomeMessage(null)}
          folderPath={draftFolder}
          onChooseFolder={handleChooseDraftFolder}
          onClearFolder={() => setDraftFolder(null)}
          onContinue={handleContinueEvent}
          onEnd={() => void runEventAction('Etkinlik bitirilemedi', () => requestEndEvent(null))}
          onStart={handleStartEvent}
          onExportCsv={handleExportCsv}
          cameraStatus={cameraStatus}
          onOpenCamera={() => setIsCameraOpen(true)}
        />
      )}

      {appMode === 'event' && (
        <>
        {/* Üst Bar */}
        <Header
          cameraChip={
            isCameraEvent && cameraStatus ? (
              <CameraStatusChip status={cameraStatus} onClick={() => setIsCameraOpen(true)} />
            ) : undefined
          }
          cardButton={
            cardImport.card && openedEvent ? (
              <button type="button" className="queue-trigger-btn" onClick={cardImport.open} title={`Karttan fotoğraf seç (${cardImport.card.label})`}>
                <MemoryStick size={15} />
                <span>Karttan Al</span>
                {cardImport.newCount > 0 && <span className="queue-badge" title="Alınmamış kareler">{cardImport.newCount}</span>}
              </button>
            ) : undefined
          }
          eventName={openedEvent?.name ?? ''}
          isEventMenuOpen={isEventMenuOpen}
          onToggleEventMenu={setIsEventMenuOpen}
          onOpenFolder={() => void handleOpenFolder()}
          onGoWelcome={handleGoWelcome}
          onEndEvent={() => void runEventAction('Etkinlik bitirilemedi', () => requestEndEvent(null))}
          currentFolder={currentFolder}
          totalCount={photos.length}
          printedCount={printedCount}
          unprintedCount={unprintedCount}
          filterMode={filterMode}
          theme={theme}
          activeJobCount={activeJobCount}
          onToggleTheme={toggleTheme}
          onFilterChange={(mode) => {
            setFilterMode(mode);
            setSelectedIndex(0);
          }}
          onToggleQueue={() => setIsQueueOpen((prev) => !prev)}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        <EventNotices
          missingFolder={missingFolder}
          onRetryFolder={() => missingFolder && void retryMissingFolder(missingFolder)}
          onChooseFolder={() => void handleReplaceMissingFolder()}
          saveError={saveError}
          info={eventInfo}
          onDismissInfo={() => setEventInfo(null)}
        />

        <CardNotices
          newCount={cardImport.noticeCount}
          onOpen={cardImport.open}
          onDismiss={cardImport.dismissNotice}
          status={cardImport.status}
          onCancelImport={() => void window.electronAPI?.cancelImport()}
          onDismissError={() => void window.electronAPI?.dismissImportError()}
        />

        {/* Ana Gövde (Orta Kadraj + Sağ Yazıcı Paneli) */}
        <div className="app-main-layout">
          <main className="stage-area">
            <CropViewer
              photo={currentPhoto}
              mediaSize={printerSettings.mediaSize}
              fitMode={currentFitMode}
              onRotate={handleRotate}
              onAdjustCrop={handleAdjustCrop}
              onResetCrop={handleResetCrop}
              onToggleFit={handleToggleFit}
              emptyActions={
                photos.length === 0 && currentFolder ? (
                  <>
                    {cardImport.card ? (
                      <button type="button" className="primary-btn large" onClick={cardImport.open}>
                        <MemoryStick size={16} />
                        <span>Karttan Al</span>
                      </button>
                    ) : (
                      <span className="empty-desc">SD kartı takın, fotoğraf seçme penceresi açılır.</span>
                    )}
                    <button type="button" className="secondary-btn" onClick={() => void handleOpenFolder()}>
                      <FolderOpen size={15} />
                      <span>Klasörü Aç</span>
                    </button>
                  </>
                ) : undefined
              }
            />
          </main>

          <PrinterSidebar
            printers={printers}
            selectedPrinter={selectedPrinter}
            onSelectPrinter={setSelectedPrinter}
            finish={printerSettings.finishValue || finish}
            onChangeFinish={(val) => {
              setFinish(val);
              setPrinterSettings((prev) => ({ ...prev, finishValue: val }));
            }}
            copies={copies}
            onChangeCopies={setCopies}
            preparingCount={preparingCount}
            onPrint={handlePrint}
            hasPhoto={Boolean(currentPhoto)}
            lastPrintStatus={lastPrintStatus}
            currentSettings={printerSettings}
            capabilities={printerCapabilities}
            onOpenSettings={() => setIsSettingsOpen(true)}
            onToggleQueue={handleToggleQueue}
            cupsJobProblem={cupsJobProblem}
            isTogglingQueue={isTogglingQueue}
            adjust={currentPhoto?.adjust ?? NEUTRAL_ADJUST}
            onAdjustChange={handleAdjustChange}
            onResetAdjust={handleResetAdjust}
            onApplyAdjustToAll={handleApplyAdjustToAll}
          />
        </div>

        {/* Alt Şerit (Küçük Resim Galerisi) */}
        <footer className="app-footer">
          <Filmstrip
            photos={filteredPhotos}
            selectedIndex={selectedIndex}
            onSelect={(idx) => setSelectedIndex(idx)}
          />
        </footer>

        {/* Baskı Kuyruğu Çekmecesi (Slide-Over Drawer) */}
        <QueueDrawer
          isOpen={isQueueOpen}
          onClose={() => setIsQueueOpen(false)}
          queue={queue}
          onCancelJob={handleCancelJob}
          cancellingJobIds={cancellingJobIds}
          onReprintJob={handleReprintJob}
          onClearHistory={handleClearHistory}
          onCancelAll={handleCancelAll}
          rollPrintsCount={rollPrintsCount}
          onResetRoll={handleResetRoll}
          rollCapacity={rollCapacity}
          onChangeRollCapacity={handleChangeRollCapacity}
          paperLabel={formatPaperSize(printerSettings.mediaSize)}
          printerMediaRemaining={printers.find((p) => p.name === selectedPrinter)?.mediaRemaining}
          printerMarkerLevel={printers.find((p) => p.name === selectedPrinter)?.markerLevel}
        />

        </>
      )}

      <LoadProgressBar progress={loadProgress} />
      <PendingPrintBar items={pendingPrints} onCancel={cancelPendingPrint} />

      {isCameraOpen && cameraStatus && (
        <CameraModal
          status={cameraStatus}
          autoPrint={isCameraEvent && appMode === 'event' ? cameraAutoPrint : null}
          onChangeAutoPrint={handleChangeCameraAutoPrint}
          onRegeneratePassword={async () => {
            setCameraStatus(await window.electronAPI!.regenerateCameraPassword());
          }}
          onSetPort={async (port) => {
            setCameraStatus(await window.electronAPI!.setCameraPort(port));
          }}
          onClose={() => setIsCameraOpen(false)}
        />
      )}

      {isCardOpen && cardImport.card && (
        <CardImportModal
          key={cardImport.card.root}
          cards={cardImport.cards}
          card={cardImport.card}
          onChangeCard={cardImport.changeCard}
          photos={cardImport.photos}
          error={cardImport.error}
          selection={cardImport.selection}
          onChangeSelection={cardImport.setSelection}
          getPrintCount={(file) => getPhotoState(file).printCount ?? 0}
          onImport={cardImport.importSelected}
          onClose={cardImport.close}
        />
      )}

      {endDialog && (
        <EndEventModal
          isImporting={cardImport.status.active && !cardImport.status.waitingForCard}
          event={endDialog.event}
          activeCount={activePrintCount}
          startsNext={endDialog.next !== null}
          isEnding={isEnding}
          error={endError}
          onConfirm={(options) => void handleConfirmEnd(options)}
          onCancel={() => setEndDialog(null)}
        />
      )}

      {/* Yazıcı Ayarları Modalı */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        printerName={selectedPrinter}
        capabilities={printerCapabilities}
        isLoadingCapabilities={isLoadingCapabilities}
        currentSettings={printerSettings}
        onSave={handleSaveSettings}
        printDelaySeconds={printDelaySec}
        onChangePrintDelay={handleChangePrintDelay}
      />
    </div>
  );
};
