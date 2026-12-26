import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Download,
  FolderOpen,
  History,
  Loader2,
  Plus,
  Printer,
  X,
} from 'lucide-react';
import type { PrinterState } from '../types';
import type { CameraStatus } from '../utils/camera';
import {
  formatIsoDate,
  parseTrDate,
  summarizeJobs,
  toIsoDate,
  type ArchivedEvent,
  type CurrentEvent,
  type EventStartInput,
} from '../utils/event';
import appIcon from '../../build/icon.svg';

const ARCHIVE_PREVIEW_COUNT = 20;

export interface WelcomeMessage {
  kind: 'success' | 'error';
  text: string;
}

interface WelcomeScreenProps {
  current: CurrentEvent;
  archive: ArchivedEvent[];
  printer: PrinterState | undefined;
  isBusy: boolean;
  message: WelcomeMessage | null;
  onDismissMessage: () => void;
  folderPath: string | null; // yeni etkinliğin klasörü; sürükle-bırakla da gelir
  onChooseFolder: () => void;
  onClearFolder: () => void;
  onContinue: () => void;
  onEnd: () => void;
  onStart: (input: EventStartInput) => void;
  onExportCsv: (id: string) => void;
  cameraStatus: CameraStatus | null;
  onOpenCamera: () => void;
}

function printerStatus(printer: PrinterState | undefined): { tone: 'online' | 'warning' | 'offline'; text: string } {
  if (!printer) return { tone: 'offline', text: 'Yazıcı bulunamadı' };
  if (printer.isDNP && printer.usbConnected === false) return { tone: 'warning', text: 'USB kablosu takılı değil' };
  if (printer.status === 'disabled') {
    return { tone: 'warning', text: printer.pausedByUser ? 'Kuyruk duraklatıldı' : 'Hata ile durdu' };
  }
  return { tone: 'online', text: 'Hazır' };
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  current,
  archive,
  printer,
  isBusy,
  message,
  onDismissMessage,
  folderPath,
  onChooseFolder,
  onClearFolder,
  onContinue,
  onEnd,
  onStart,
  onExportCsv,
  cameraStatus,
  onOpenCamera,
}) => {
  const { event, crashed, notice } = current;
  const [name, setName] = useState('');
  const [dateText, setDateText] = useState(() => formatIsoDate(toIsoDate(new Date())));
  const [showAllArchive, setShowAllArchive] = useState(false);
  const [isCameraSource, setIsCameraSource] = useState(false);
  // Klasör seçilmiş ya da sürüklenmişse o kullanılır; yoksa uygulama etkinlik adıyla klasör açar
  const source: EventStartInput['source'] = folderPath ? 'folder' : isCameraSource ? 'camera' : 'own';
  // Süren etkinlik varken form kapalı durur: o anda iş neredeyse hep "Devam Et"tir
  const [isFormOpen, setIsFormOpen] = useState(false);
  const continueRef = useRef<HTMLButtonElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  // Enter: süren etkinlik varsa devam et, yoksa formu gönder
  useEffect(() => {
    if (event) continueRef.current?.focus();
    else nameRef.current?.focus();
  }, [event?.id]);

  useEffect(() => {
    if (folderPath) setIsFormOpen(true);
  }, [folderPath]);
  useEffect(() => {
    if (event && isFormOpen) nameRef.current?.focus();
  }, [isFormOpen]);

  const switchToOwnFolder = () => {
    setIsCameraSource(false);
    onClearFolder();
  };
  const switchToCamera = () => {
    onClearFolder();
    setIsCameraSource(true);
  };
  const root = cameraStatus?.settings.root ?? 'Resimler/CullPrint';
  const shortRoot = root.split(/[\\/]/).filter(Boolean).slice(-2).join('/');

  const isoDate = parseTrDate(dateText, new Date());
  const summary = event ? summarizeJobs(event.jobs) : null;
  const status = printerStatus(printer);
  const visibleArchive = showAllArchive ? archive : archive.slice(0, ARCHIVE_PREVIEW_COUNT);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isoDate || isBusy) return;
    onStart({ name, date: isoDate, folderPath: source === 'folder' ? folderPath : null, source });
  };

  return (
    <div className="welcome-screen">
      <div className="welcome-scroll">
        <div className="welcome-column">
          <header className="welcome-brand">
            <img src={appIcon} alt="" draggable={false} />
            <div>
              <h1>CullPrint</h1>
              <p>Seç, kadrajla, bas</p>
            </div>
            <div className="welcome-printer" title={printer?.name}>
              <Printer size={14} />
              <span className={`status-indicator-dot ${status.tone}`} />
              <span>{status.text}</span>
            </div>
          </header>

          {message && (
            <div className={`welcome-message ${message.kind}`} role="status">
              {message.kind === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
              <span>{message.text}</span>
              <button type="button" onClick={onDismissMessage} title="Kapat">
                <X size={14} />
              </button>
            </div>
          )}
          {notice && (
            <div className="welcome-message warning" role="alert">
              <AlertTriangle size={15} />
              <span>{notice}</span>
            </div>
          )}

          {event && summary && (
            <section className="welcome-card current" aria-label="Süren etkinlik">
              <div className="welcome-current-info">
                <h2 title={event.name}>{event.name}</h2>
                <p className="welcome-meta">
                  {formatIsoDate(event.date)} · {event.photoCount} fotoğraf · {summary.copies} baskı
                </p>
                <p className="welcome-path" title={event.folderPath ?? undefined}>
                  {event.camera ? 'Kablosuz kamera · ' : ''}
                  {event.folderPath ?? 'Klasörsüz (sürükle-bırak)'}
                </p>
                {crashed && (
                  <p className="welcome-crash">
                    <AlertTriangle size={14} />
                    Uygulama beklenmedik şekilde kapandı. Kadrajlar, renk ayarları ve basılanlar kayıtlı.
                  </p>
                )}
              </div>
              <div className="welcome-current-actions">
                <button ref={continueRef} type="button" className="primary-btn large" onClick={onContinue} disabled={isBusy}>
                  <span>Devam Et</span>
                  <ArrowRight size={16} />
                </button>
                <button type="button" className="secondary-btn" onClick={onEnd} disabled={isBusy}>
                  Etkinliği Bitir…
                </button>
              </div>
            </section>
          )}

          {event && !isFormOpen ? (
            <button type="button" className="welcome-new-toggle" onClick={() => setIsFormOpen(true)}>
              <Plus size={15} />
              Yeni etkinlik
            </button>
          ) : (
          <form className="welcome-card" onSubmit={handleSubmit}>
            <h3>
              <Plus size={15} />
              Yeni etkinlik
            </h3>
            <div className="welcome-fields">
              <label className="welcome-field grow">
                <span>Ad</span>
                <input
                  ref={nameRef}
                  type="text"
                  value={name}
                  maxLength={120}
                  spellCheck={false}
                  placeholder="Ayşe & Mehmet Düğünü"
                  onChange={(e) => setName(e.target.value)}
                />
              </label>
              <label className="welcome-field">
                <span>Tarih</span>
                <div className="welcome-date">
                  <CalendarDays size={14} />
                  <input
                    type="text"
                    inputMode="numeric"
                    value={dateText}
                    aria-invalid={!isoDate}
                    onChange={(e) => setDateText(e.target.value)}
                    onBlur={() => isoDate && setDateText(formatIsoDate(isoDate))}
                  />
                </div>
              </label>
            </div>
            {!isoDate && <p className="welcome-field-error">Tarihi gün.ay.yıl olarak yazın (ör. 29.11.2026).</p>}

            <div className="welcome-target">
              <FolderOpen size={15} />
              {source === 'folder' && folderPath ? (
                <>
                  <span className="welcome-path" title={folderPath}>
                    {folderPath}
                  </span>
                  <button type="button" className="link-btn" onClick={switchToOwnFolder}>
                    Yeni klasör aç
                  </button>
                </>
              ) : (
                <span className="welcome-hint" title={root}>
                  {source === 'camera' ? 'Kameradan Wi‑Fi ile gelen fotoğraflar' : 'Fotoğraflar'}{' '}
                  <code>
                    {shortRoot}/{isoDate ?? '…'} {name.trim() || 'etkinlik adı'}
                  </code>{' '}
                  klasöründe toplanır.
                </span>
              )}
            </div>

            <div className="welcome-submit">
              <div className="welcome-links">
                {source !== 'folder' && (
                  <button type="button" className="link-btn" onClick={onChooseFolder} disabled={isBusy}>
                    Var olan bir klasörü kullan
                  </button>
                )}
                {source === 'camera' ? (
                  <>
                    <button type="button" className="link-btn" onClick={onOpenCamera}>
                      Kamera bağlantı bilgileri
                    </button>
                    <button type="button" className="link-btn" onClick={switchToOwnFolder}>
                      Kamerasız devam et
                    </button>
                  </>
                ) : (
                  <button type="button" className="link-btn" onClick={switchToCamera}>
                    Kamera (Wi‑Fi) ile
                  </button>
                )}
              </div>
              <button type="submit" className={event ? 'secondary-btn' : 'primary-btn large'} disabled={!isoDate || isBusy}>
                {isBusy && <Loader2 size={15} className="animate-spin" />}
                <span>Etkinliği Başlat</span>
              </button>
            </div>
          </form>
          )}

          {archive.length > 0 && (
            <section className="welcome-archive" aria-label="Geçmiş etkinlikler">
              <h3>
                <History size={15} />
                Geçmiş etkinlikler
              </h3>
              <ul>
                {visibleArchive.map((item) => (
                  <li key={item.id}>
                    <span className="archive-name" title={item.name}>
                      {item.name}
                    </span>
                    <span className="archive-date">{formatIsoDate(item.date)}</span>
                    <span className="archive-count">{item.summary.copies} baskı</span>
                    <button
                      type="button"
                      className="secondary-btn small"
                      onClick={() => onExportCsv(item.id)}
                      title="Baskı listesini Excel'de açılabilen CSV dosyası olarak kaydet"
                    >
                      <Download size={13} />
                      <span>CSV</span>
                    </button>
                  </li>
                ))}
              </ul>
              {archive.length > visibleArchive.length && (
                <button type="button" className="secondary-btn small" onClick={() => setShowAllArchive(true)}>
                  Tümünü göster ({archive.length})
                </button>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
