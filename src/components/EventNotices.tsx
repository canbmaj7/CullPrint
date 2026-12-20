import React from 'react';
import { AlertTriangle, FolderSearch, Info, RefreshCw, X } from 'lucide-react';

interface EventNoticesProps {
  missingFolder: string | null;
  onRetryFolder: () => void;
  onChooseFolder: () => void;
  saveError: string | null;
  info: string | null;
  onDismissInfo: () => void;
}

/** Üst çubuğun altındaki etkinlik uyarıları: kayıp klasör, kaydedilemeyen etkinlik, kısa bilgiler */
export const EventNotices: React.FC<EventNoticesProps> = ({
  missingFolder,
  onRetryFolder,
  onChooseFolder,
  saveError,
  info,
  onDismissInfo,
}) => (
  <>
    {saveError && (
      <div className="event-notice error" role="alert">
        <AlertTriangle size={15} />
        <span title={saveError}>
          Etkinlik diske kaydedilemiyor, yeniden deneniyor. Boş disk alanını kontrol edin.
        </span>
      </div>
    )}
    {missingFolder && (
      <div className="event-notice warning" role="alert">
        <AlertTriangle size={15} />
        <span title={missingFolder}>
          Klasör bulunamadı: <b>{missingFolder}</b>. Kart takılınca kendiliğinden yüklenir.
        </span>
        <button type="button" className="secondary-btn small" onClick={onRetryFolder}>
          <RefreshCw size={13} />
          <span>Tekrar Dene</span>
        </button>
        <button type="button" className="secondary-btn small" onClick={onChooseFolder}>
          <FolderSearch size={13} />
          <span>Başka Klasör Seç</span>
        </button>
      </div>
    )}
    {info && (
      <div className="event-notice info" role="status">
        <Info size={15} />
        <span>{info}</span>
        <button type="button" className="icon-btn" onClick={onDismissInfo} title="Kapat">
          <X size={14} />
        </button>
      </div>
    )}
  </>
);
