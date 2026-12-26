import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { formatDuration, summarizeJobs, type EventEndOptions, type EventRecord } from '../utils/event';

interface EndEventModalProps {
  event: EventRecord;
  activeCount: number; // iptal süresinde, hazırlanan ya da yazıcı kuyruğundaki baskılar
  isImporting: boolean; // fotoğraflar hâlâ klasöre kopyalanıyor
  startsNext: boolean; // bitince yeni etkinlik başlayacak
  isEnding: boolean;
  error: string | null;
  onConfirm: (options: EventEndOptions) => void;
  onCancel: () => void;
}

/** Yerel <dialog>: odak pencerede kalır, Esc kapatır, arkadaki ekran etkileşime kapanır */
export const EndEventModal: React.FC<EndEventModalProps> = ({
  event,
  activeCount,
  isImporting,
  startsNext,
  isEnding,
  error,
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const [photoChoice, setPhotoChoice] = useState<'keep' | 'delete'>('keep');
  const summary = summarizeJobs(event.jobs);
  const stats: [string, string | number][] = [
    ['Basılan fotoğraf', summary.photos],
    ['Harcanan kâğıt', summary.copies],
    ['İptal edilen', summary.cancelled],
    ['Hatalı', summary.failed],
    ['Süre', formatDuration(Date.now() - Date.parse(event.createdAt))],
  ];

  return (
    <dialog
      ref={dialogRef}
      className="end-event-dialog"
      aria-labelledby="end-event-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!isEnding) onCancel();
      }}
    >
      <h2 id="end-event-title">Etkinlik bitirilsin mi?</h2>
      <p className="end-event-name">{event.name}</p>
      <dl>
        {stats.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {isImporting && (
        <p className="end-event-blocked" role="alert">
          <AlertTriangle size={15} />
          <span>Fotoğraflar hâlâ alınıyor. Bitmesini bekleyin ya da "Kalanları alma" deyin.</span>
        </p>
      )}
      {activeCount > 0 ? (
        <p className="end-event-blocked" role="alert">
          <AlertTriangle size={15} />
          <span>
            {activeCount} baskı hâlâ sürüyor. Bitmesini bekleyin ya da kuyruktan iptal edin.
          </span>
        </p>
      ) : (
        <p className="end-event-note">
          Baskı listesi geçmişe kaydedilir. Kadraj ve renk ayarları silinir
          {event.ownDir ? '.' : ', fotoğraf dosyalarına dokunulmaz.'}
        </p>
      )}
      {event.ownDir && activeCount === 0 && (
        <fieldset className="end-event-camera">
          <legend>Etkinlik klasöründeki fotoğraflar</legend>
          <p className="end-event-path" title={event.ownDir}>
            {event.ownDir}
          </p>
          <label>
            <input type="radio" name="event-photos" checked={photoChoice === 'keep'} onChange={() => setPhotoChoice('keep')} />
            Sakla (klasörde kalır)
          </label>
          <label>
            <input
              type="radio"
              name="event-photos"
              checked={photoChoice === 'delete'}
              onChange={() => setPhotoChoice('delete')}
            />
            Bilgisayardan sil (karttaki asıllarına dokunulmaz)
          </label>
        </fieldset>
      )}
      {error && (
        <p className="end-event-blocked" role="alert">
          <AlertTriangle size={15} />
          <span>{error}</span>
        </p>
      )}
      <div className="end-event-actions">
        <button type="button" className="secondary-btn" onClick={onCancel} disabled={isEnding} autoFocus>
          Vazgeç
        </button>
        <button
          type="button"
          className={photoChoice === 'delete' ? 'primary-btn danger' : 'primary-btn'}
          onClick={() => onConfirm({ deletePhotos: Boolean(event.ownDir) && photoChoice === 'delete' })}
          disabled={isEnding || isImporting || activeCount > 0}
        >
          {isEnding && <Loader2 size={14} className="animate-spin" />}
          <span>{startsNext ? 'Bitir ve Yenisini Başlat' : 'Bitir ve Kaydet'}</span>
        </button>
      </div>
    </dialog>
  );
};
