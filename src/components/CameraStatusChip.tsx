import React, { useEffect, useState } from 'react';
import { Camera } from 'lucide-react';
import { describeCamera, formatAgo, type CameraStatus } from '../utils/camera';

/** Üst çubukta kamera durumu; tıklayınca bağlantı bilgileri açılır */
export const CameraStatusChip: React.FC<{ status: CameraStatus; onClick: () => void }> = ({ status, onClick }) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  const { tone, label } = describeCamera(status, now);
  const detail = status.lastFileAt !== null ? `${status.receivedCount} kare · ${formatAgo(status.lastFileAt, now)}` : null;

  return (
    <button type="button" className={`camera-chip ${tone}`} onClick={onClick} title={`${label} · bağlantı bilgileri`} aria-label={label}>
      <Camera size={15} />
      <span className="camera-state-dot" />
      <span className="camera-chip-text">
        {label}
        {detail && <small>{detail}</small>}
      </span>
    </button>
  );
};
