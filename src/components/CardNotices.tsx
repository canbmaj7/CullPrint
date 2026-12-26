import React from 'react';
import { AlertTriangle, Loader2, MemoryStick, X } from 'lucide-react';
import type { ImportStatus } from '../utils/card';

interface CardNoticesProps {
  newCount: number; // karttaki alınmamış kareler; 0: şerit yok
  onOpen: () => void;
  onDismiss: () => void;
  status: ImportStatus;
  onCancelImport: () => void;
  onDismissError: () => void;
}

/** Kart takıldı şeridi ve arka plandaki kopyalamanın durumu */
export const CardNotices: React.FC<CardNoticesProps> = ({ newCount, onOpen, onDismiss, status, onCancelImport, onDismissError }) => (
  <>
    {status.active && (
      <div className={`event-notice ${status.waitingForCard ? 'warning' : 'info'}`} role="status">
        {status.waitingForCard ? <AlertTriangle size={15} /> : <Loader2 size={15} className="animate-spin" />}
        <span>
          {status.waitingForCard
            ? `Kart çıkarıldı, ${status.total - status.done - status.failed} kare bekliyor. Kartı takınca sürer.`
            : `Fotoğraflar alınıyor: ${status.done} / ${status.total}`}
        </span>
        <button type="button" className="secondary-btn small" onClick={onCancelImport}>
          Kalanları alma
        </button>
      </div>
    )}
    {!status.active && status.error && (
      <div className="event-notice error" role="alert">
        <AlertTriangle size={15} />
        <span title={status.error}>
          {status.failed > 1 ? `${status.failed} kare alınamadı. ` : ''}
          {status.error}
        </span>
        <button type="button" className="icon-btn" onClick={onDismissError} title="Kapat">
          <X size={14} />
        </button>
      </div>
    )}
    {newCount > 0 && !status.active && (
      <div className="event-notice info" role="status">
        <MemoryStick size={15} />
        <span>
          SD kart takıldı · <b>{newCount} yeni kare</b>
        </span>
        <button type="button" className="primary-btn small" onClick={onOpen}>
          Fotoğraf Seç
        </button>
        <button type="button" className="icon-btn" onClick={onDismiss} title="Kapat">
          <X size={14} />
        </button>
      </div>
    )}
  </>
);
