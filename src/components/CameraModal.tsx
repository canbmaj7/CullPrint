import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Camera, Check, Copy, KeyRound, Wifi, X } from 'lucide-react';
import { describeCamera, formatAgo, sortAddresses, type CameraStatus } from '../utils/camera';
import type { CameraAutoPrint } from '../utils/event';

interface CameraModalProps {
  status: CameraStatus;
  /** Etkinlik açıksa kameradan baskı ayarı gösterilir */
  autoPrint: CameraAutoPrint | null;
  onChangeAutoPrint: (mode: CameraAutoPrint) => void;
  onRegeneratePassword: () => Promise<void>;
  onSetPort: (port: number) => Promise<void>;
  onClose: () => void;
}

const AUTO_PRINT_OPTIONS: { value: CameraAutoPrint; title: string; text: string }[] = [
  {
    value: 'resent',
    title: 'Kameradan yeniden gönderilen kare',
    text: 'Her kare buraya akar, masada seçip basarsın. Daha önce gelmiş bir kareyi kameradan tekrar gönderirsen kendiliğinden basılır.',
  },
  {
    value: 'all',
    title: 'Gelen her kare',
    text: 'Kamerada otomatik aktarım kapalıyken: yalnızca kameradan seçip gönderdiğin kareler gelir ve hepsi basılır.',
  },
  { value: 'off', title: 'Kapalı', text: 'Kameradan gelen kareler yalnızca listeye eklenir.' },
];

function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="camera-field">
      <dt>{label}</dt>
      <dd>
        <code>{value}</code>
        <button
          type="button"
          className="icon-btn"
          title="Kopyala"
          onClick={() => {
            void navigator.clipboard?.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            });
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </dd>
    </div>
  );
}

/** Kameraya bir kez girilecek bağlantı bilgileri, kamera durumu ve kameradan baskı ayarı */
export const CameraModal: React.FC<CameraModalProps> = ({
  status,
  autoPrint,
  onChangeAutoPrint,
  onRegeneratePassword,
  onSetPort,
  onClose,
}) => {
  const [isEditingPort, setIsEditingPort] = useState(false);
  const [portDraft, setPortDraft] = useState('');
  const [portError, setPortError] = useState<string | null>(null);
  const savePort = async () => {
    setPortError(null);
    try {
      await onSetPort(Number(portDraft));
      setIsEditingPort(false);
    } catch (err) {
      // IPC hata metni: "Error invoking remote method ...: Error: <mesaj>"
      setPortError(String(err instanceof Error ? err.message : err).replace(/^.*Error: /, ''));
    }
  };
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      dialog?.close();
    };
  }, []);

  const { settings } = status;
  const addresses = sortAddresses(status.addresses);
  const state = describeCamera(status, now);
  const authFailedRecently = status.authFailedAt !== null && now - status.authFailedAt < 10 * 60 * 1000;

  return (
    <dialog
      ref={dialogRef}
      className="camera-dialog"
      aria-labelledby="camera-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="camera-dialog-head">
        <Camera size={18} />
        <h2 id="camera-dialog-title">Kablosuz kamera</h2>
        <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
          <X size={16} />
        </button>
      </header>

      <div className="camera-dialog-body">
        {status.dir && (
          <p className={`camera-state ${state.tone}`}>
            <span className="camera-state-dot" />
            {status.error
              ? status.error
              : status.connected.length > 0
                ? `Kamera bağlı (${status.connected.join(', ')})`
                : state.tone === 'waiting'
                  ? 'Sunucu açık, kamera bekleniyor'
                  : state.label}
            {status.lastFileAt !== null && (
              <span className="camera-state-meta">
                {status.receivedCount} kare · son kare {formatAgo(status.lastFileAt, now)}
              </span>
            )}
          </p>
        )}
        {authFailedRecently && (
          <p className="camera-alert" role="alert">
            <AlertTriangle size={15} />
            Kamera bağlanmayı denedi ama kullanıcı adı ya da şifre yanlış. Kameradaki bilgileri aşağıdakilerle karşılaştır.
          </p>
        )}
        {status.lastRejected && (
          <p className="camera-alert" role="alert">
            <AlertTriangle size={15} />
            {status.lastRejected.name}{' '}
            {status.lastRejected.reason === 'type'
              ? 'alınmadı: yalnızca JPEG ve ARW desteklenir (HEIF ve video gönderme).'
              : status.lastRejected.reason === 'incomplete'
                ? 'yarım geldi, listeye eklenmedi: bağlantı zayıf. Kamera yeniden gönderir; gelmezse kareyi elle gönder.'
                : 'alınmadı: dosya çok büyük.'}
          </p>
        )}

        <section>
          <h3>
            <Wifi size={14} />
            Kameraya girilecek bilgiler
          </h3>
          {addresses.length === 0 ? (
            <p className="camera-alert">
              <AlertTriangle size={15} />
              Bilgisayar hiçbir ağa bağlı değil. Wi‑Fi'a bağlan ya da hotspot aç.
            </p>
          ) : (
            <dl className="camera-fields">
              {addresses.map((a) => (
                <CopyValue
                  key={`${a.iface}-${a.address}`}
                  label={a.hotspot ? `Sunucu (hotspot, sabit)` : `Sunucu (${a.iface})`}
                  value={a.address}
                />
              ))}
              <CopyValue label="Port" value={String(settings.port)} />
              <CopyValue label="Kullanıcı" value={settings.user} />
              <CopyValue label="Şifre" value={settings.password} />
            </dl>
          )}
          {isEditingPort && (
            <form
              className="camera-port-form"
              onSubmit={(e) => {
                e.preventDefault();
                void savePort();
              }}
            >
              <label>
                Yeni port
                <input
                  type="text"
                  inputMode="numeric"
                  value={portDraft}
                  onChange={(e) => setPortDraft(e.target.value.replace(/\D/g, '').slice(0, 5))}
                  autoFocus
                />
              </label>
              <button type="button" className="secondary-btn small" onClick={() => setIsEditingPort(false)}>
                Vazgeç
              </button>
              <button type="submit" className="secondary-btn small" disabled={!portDraft}>
                Kaydet
              </button>
              {portError && <p className="camera-port-error">{portError}</p>}
              <p className="camera-note">Yeni port kameradaki sunucu ayarına da girilmeli.</p>
            </form>
          )}
          <div className="camera-regenerate">
            {!isEditingPort && !confirmRegenerate && (
              <button
                type="button"
                className="secondary-btn small"
                onClick={() => {
                  setPortDraft(String(settings.port === 2121 ? 2122 : 2121));
                  setPortError(null);
                  setIsEditingPort(true);
                }}
              >
                <span>Portu değiştir</span>
              </button>
            )}
            {confirmRegenerate ? (
              <>
                <span>Yeni şifre kameraya yeniden girilmeli.</span>
                <button type="button" className="secondary-btn small" onClick={() => setConfirmRegenerate(false)}>
                  Vazgeç
                </button>
                <button
                  type="button"
                  className="secondary-btn small"
                  onClick={() => void onRegeneratePassword().then(() => setConfirmRegenerate(false))}
                >
                  Yenile
                </button>
              </>
            ) : (
              <button type="button" className="secondary-btn small" onClick={() => setConfirmRegenerate(true)}>
                <KeyRound size={13} />
                <span>Şifreyi yenile</span>
              </button>
            )}
          </div>
        </section>

        <section>
          <h3>Sony kamerada</h3>
          <ol className="camera-steps">
            <li>
              MENU → Ağ → FTP Aktarımı → Sunucu Ayarı: yukarıdaki sunucu, port, kullanıcı ve şifre. Pasif Mod: Açık,
              Güvenli Protokol: Kapalı, Dizin: boş.
            </li>
            <li>Kamerayı bilgisayarla aynı Wi‑Fi'a ya da bilgisayarın hotspot'una bağla.</li>
            <li>
              Tek kare göndermek için "FTP Trans. (This Img.)" komutunu bir özel tuşa ata. Her kare aksın istersen
              Otomatik FTP Aktarımı'nı aç.
            </li>
            <li>
              Sunucu adresi olarak hotspot adresini girersen her mekânda aynı kalır. Wi‑Fi adresi ağdan ağa değişebilir.
            </li>
          </ol>
          <p className="camera-note">
            Yalnızca JPEG ve ARW alınır. Windows ilk açılışta güvenlik duvarı izni sorar: özel ağlara izin ver. Fotoğraflar{' '}
            <code>{status.dir ?? settings.root}</code> klasörüne iner.
          </p>
        </section>

        {autoPrint !== null && (
          <section>
            <h3>Kameradan baskı</h3>
            <div className="camera-options" role="radiogroup">
              {AUTO_PRINT_OPTIONS.map((option) => (
                <label key={option.value} className={`camera-option ${autoPrint === option.value ? 'active' : ''}`}>
                  <input
                    type="radio"
                    name="camera-auto-print"
                    checked={autoPrint === option.value}
                    onChange={() => onChangeAutoPrint(option.value)}
                  />
                  <span>
                    <b>{option.title}</b>
                    <small>{option.text}</small>
                  </span>
                </label>
              ))}
            </div>
            <p className="camera-note">
              Kendiliğinden baskı 1 kopya ve o anki kâğıt/yüzeyle gider, 5 sn iptal süresi vardır (Esc). Yazıcı hatadaysa
              basılmaz, uyarı çıkar.
            </p>
          </section>
        )}
      </div>
    </dialog>
  );
};
