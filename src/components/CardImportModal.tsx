import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import type { CardInfo, CardPhoto } from '../utils/card';

type Tab = 'new' | 'all' | 'imported';

interface CardImportModalProps {
  cards: CardInfo[];
  card: CardInfo;
  onChangeCard: (root: string) => void;
  photos: CardPhoto[] | null; // null: kart okunuyor
  error: string | null;
  selection: ReadonlySet<string>; // CardPhoto.rel; pencere kapanınca da korunur
  onChangeSelection: (selection: Set<string>) => void;
  getPrintCount: (file: { name: string; size: number }) => number;
  onImport: (rels: string[]) => Promise<void>;
  onClose: () => void;
}

const pad = (n: number) => String(n).padStart(2, '0');
const DAY_FORMAT = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const timeOf = (ms: number) => `${pad(new Date(ms).getUTCHours())}:${pad(new Date(ms).getUTCMinutes())}`;
const thumbSrc = (photo: CardPhoto, size: number) =>
  `media-thumb://thumb?path=${encodeURIComponent(photo.path)}&size=${size}&fast=1`;

function formatBytes(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** Saat saat gruplar: '26 Aralık · 16.00–17.00' */
function groupByHour(photos: CardPhoto[]): { label: string; photos: CardPhoto[] }[] {
  const groups: { label: string; photos: CardPhoto[] }[] = [];
  for (const photo of photos) {
    const hour = new Date(photo.takenAt).getUTCHours();
    const label = `${DAY_FORMAT.format(photo.takenAt)} · ${pad(hour)}.00–${pad((hour + 1) % 24)}.00`;
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, photos: [] });
    groups[groups.length - 1].photos.push(photo);
  }
  return groups;
}

/** Karttaki fotoğraflardan seçip etkinlik klasörüne alma. Açıkken baskı kısayolları çalışmaz (App.tsx). */
export const CardImportModal: React.FC<CardImportModalProps> = ({
  cards,
  card,
  onChangeCard,
  photos,
  error,
  selection,
  onChangeSelection,
  getPrintCount,
  onImport,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>('new');
  const [focusRel, setFocusRel] = useState<string | null>(null);
  const [isLarge, setIsLarge] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const anchorRef = useRef<string | null>(null); // Shift ile aralık seçiminin başı

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const all = useMemo(() => photos ?? [], [photos]);
  const counts = useMemo(() => {
    const fresh = all.filter((p) => p.state === 'new').length;
    return { new: fresh, all: all.length, imported: all.length - fresh };
  }, [all]);
  const visible = useMemo(
    () => (tab === 'all' ? all : all.filter((p) => (tab === 'new' ? p.state === 'new' : p.state !== 'new'))),
    [all, tab]
  );
  const groups = useMemo(() => groupByHour(visible), [visible]);
  const selected = useMemo(() => all.filter((p) => selection.has(p.rel) && p.state !== 'imported'), [all, selection]);

  const focusIndex = Math.max(0, visible.findIndex((p) => p.rel === focusRel));
  const focused: CardPhoto | undefined = visible[focusIndex];

  const focusTile = (index: number) => {
    const photo = visible[Math.max(0, Math.min(visible.length - 1, index))];
    if (!photo) return;
    setFocusRel(photo.rel);
    const tile = gridRef.current?.querySelector<HTMLElement>(`[data-rel="${CSS.escape(photo.rel)}"]`);
    tile?.focus({ preventScroll: true });
    tile?.scrollIntoView({ block: 'nearest' });
  };

  const setMany = (list: CardPhoto[], isOn: boolean) => {
    const next = new Set(selection);
    for (const photo of list) {
      if (photo.state === 'imported') continue;
      if (isOn) next.add(photo.rel);
      else next.delete(photo.rel);
    }
    onChangeSelection(next);
  };

  const toggle = (photo: CardPhoto, extend: boolean) => {
    const anchor = extend ? visible.findIndex((p) => p.rel === anchorRef.current) : -1;
    setFocusRel(photo.rel);
    if (anchor !== -1) {
      const index = visible.indexOf(photo);
      setMany(visible.slice(Math.min(anchor, index), Math.max(anchor, index) + 1), true);
      return;
    }
    anchorRef.current = photo.rel;
    setMany([photo], !selection.has(photo.rel));
  };

  const start = async () => {
    if (selected.length === 0 || isStarting) return;
    setIsStarting(true);
    setStartError(null);
    try {
      await onImport(selected.map((p) => p.rel));
    } catch (err) {
      setStartError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, ''));
      setIsStarting(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement;
    const isTile = target.dataset.rel !== undefined;
    // Sekme, düğme ve kart seçicideki Enter/Space/oklar kendi işini yapar
    const isOwnControl = !isLarge && !isTile && /^(BUTTON|SELECT)$/.test(target.tagName);
    const columns = () => {
      const grid = gridRef.current?.querySelector('.card-grid');
      return grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 1;
    };
    switch (e.key) {
      case 'ArrowLeft':
      case 'ArrowRight':
      case 'ArrowUp':
      case 'ArrowDown': {
        if (target.tagName === 'SELECT') return;
        const isVertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
        const sign = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        focusTile(focusIndex + sign * (isVertical && !isLarge ? columns() : 1));
        break;
      }
      case ' ':
        if (isOwnControl || !focused) return;
        if (!e.repeat) toggle(focused, e.shiftKey);
        break;
      case 'Enter':
        if (isOwnControl || isLarge) return;
        if (!e.repeat) void start();
        break;
      case 'f':
      case 'F':
        if (focused) setIsLarge((v) => !v);
        break;
      case 'a':
      case 'A':
        if (!(e.ctrlKey || e.metaKey) || isLarge) return;
        setMany(visible, true);
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  const stateBadge = (photo: CardPhoto) => {
    const prints = photo.importedName ? getPrintCount({ name: photo.importedName, size: photo.size }) : 0;
    return (
      <>
        {photo.state === 'imported' && (
          <span className="card-badge done">
            <Check size={11} strokeWidth={3} />
            Alındı
          </span>
        )}
        {photo.state === 'removed' && (
          <span className="card-badge removed" title="Alınmıştı, etkinlik klasöründen silinmiş. Seçip yeniden alabilirsiniz.">
            Silinmiş
          </span>
        )}
        {prints > 0 && <span className="card-badge">{prints} baskı</span>}
      </>
    );
  };

  const tabs: [Tab, string][] = [
    ['new', 'Yeni'],
    ['all', 'Tümü'],
    ['imported', 'Alınan'],
  ];

  return (
    <dialog
      ref={dialogRef}
      className="card-import-dialog"
      aria-labelledby="card-import-title"
      onKeyDown={handleKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        if (isLarge) setIsLarge(false);
        else onClose();
      }}
    >
      <header className="card-import-header">
        <h2 id="card-import-title">Karttan fotoğraf al</h2>
        {cards.length > 1 ? (
          <select value={card.root} onChange={(e) => onChangeCard(e.target.value)} aria-label="Kart">
            {cards.map((c) => (
              <option key={c.root} value={c.root}>
                {c.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="card-import-label" title={card.root}>
            {card.label}
          </span>
        )}
        <div className="filter-group" role="group" aria-label="Göster">
          {tabs.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`filter-tab ${tab === value ? 'active' : ''}`}
              aria-pressed={tab === value}
              onClick={() => setTab(value)}
            >
              {label} ({counts[value]})
            </button>
          ))}
        </div>
        <button type="button" className="icon-btn" onClick={onClose} title="Kapat (Esc)">
          <X size={16} />
        </button>
      </header>

      <div className="card-import-body" ref={gridRef}>
        {error ? (
          <p className="card-import-empty">Kart okunamadı: {error}</p>
        ) : photos === null ? (
          <p className="card-import-empty">
            <Loader2 size={16} className="animate-spin" /> Kart okunuyor…
          </p>
        ) : visible.length === 0 ? (
          <p className="card-import-empty">
            {all.length === 0
              ? 'Kartta fotoğraf yok (JPG, ARW).'
              : tab === 'new'
                ? 'Yeni kare yok, karttaki her şey alınmış.'
                : 'Bu karttan henüz kare alınmadı.'}
          </p>
        ) : (
          groups.map((group) => {
            const pickable = group.photos.filter((p) => p.state !== 'imported');
            const isAllOn = pickable.length > 0 && pickable.every((p) => selection.has(p.rel));
            return (
              <section key={group.label}>
                <div className="card-group-header">
                  <h3>{group.label}</h3>
                  <span>{group.photos.length} kare</span>
                  {pickable.length > 0 && (
                    <button type="button" className="link-btn" onClick={() => setMany(pickable, !isAllOn)}>
                      {isAllOn ? 'Seçimi kaldır' : 'Hepsini seç'}
                    </button>
                  )}
                </div>
                <div className="card-grid">
                  {group.photos.map((photo) => {
                    const isOn = selection.has(photo.rel) && photo.state !== 'imported';
                    return (
                      <button
                        key={photo.rel}
                        type="button"
                        data-rel={photo.rel}
                        className={`card-tile ${isOn ? 'selected' : ''} ${photo.state}`}
                        aria-pressed={isOn}
                        aria-disabled={photo.state === 'imported'}
                        tabIndex={photo === focused ? 0 : -1}
                        title={`${photo.name}${photo.hasRaw ? ' (RAW kartta kalır)' : ''} · çift tık: büyüt`}
                        onClick={(e) => toggle(photo, e.shiftKey)}
                        onDoubleClick={() => setIsLarge(true)}
                        onFocus={() => setFocusRel(photo.rel)}
                      >
                        <img src={thumbSrc(photo, 320)} alt="" loading="lazy" decoding="async" draggable={false} />
                        <span className="card-check">{isOn && <Check size={13} strokeWidth={3} />}</span>
                        <span className="card-badges">{stateBadge(photo)}</span>
                        <span className="card-tile-name">
                          <span>{photo.name}</span>
                          <span>{timeOf(photo.takenAt)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}
      </div>

      {isLarge && focused && (
        <div className="card-large" role="group" aria-label={focused.name}>
          <img key={focused.rel} src={thumbSrc(focused, 1600)} alt={focused.name} draggable={false} onDoubleClick={() => setIsLarge(false)} />
          <button type="button" className="card-large-nav prev" tabIndex={-1} onClick={() => focusTile(focusIndex - 1)} disabled={focusIndex === 0} title="Önceki (←)">
            <ChevronLeft size={24} />
          </button>
          <button type="button" className="card-large-nav next" tabIndex={-1} onClick={() => focusTile(focusIndex + 1)} disabled={focusIndex >= visible.length - 1} title="Sonraki (→)">
            <ChevronRight size={24} />
          </button>
          <div className="card-large-bar">
            <span>
              {focused.name} · {timeOf(focused.takenAt)} · {focusIndex + 1} / {visible.length}
            </span>
            {stateBadge(focused)}
            {focused.state !== 'imported' && (
              <button type="button" className={selection.has(focused.rel) ? 'primary-btn' : 'secondary-btn'} tabIndex={-1} onClick={() => toggle(focused, false)}>
                <Check size={14} />
                <span>{selection.has(focused.rel) ? 'Seçildi' : 'Seç'} (Space)</span>
              </button>
            )}
            <button type="button" className="secondary-btn" tabIndex={-1} onClick={() => setIsLarge(false)}>
              Kapat (Esc)
            </button>
          </div>
        </div>
      )}

      <footer className="card-import-footer">
        <span className={startError ? 'card-import-error' : ''} role={startError ? 'alert' : undefined}>
          {startError ??
            (selected.length > 0
              ? `${selected.length} kare seçili · ${formatBytes(selected.reduce((sum, p) => sum + p.size, 0))}`
              : 'Tıkla: seç · Shift+tık: aralık · Çift tık: büyüt')}
        </span>
        {selected.length > 0 && (
          <button type="button" className="link-btn" onClick={() => onChangeSelection(new Set())}>
            Seçimi temizle
          </button>
        )}
        <button type="button" className="secondary-btn" onClick={onClose}>
          Vazgeç
        </button>
        <button type="button" className="primary-btn" onClick={() => void start()} disabled={selected.length === 0 || isStarting}>
          {isStarting && <Loader2 size={14} className="animate-spin" />}
          <span>{selected.length > 0 ? `${selected.length} Kareyi Al` : 'Kare seçin'}</span>
        </button>
      </footer>
    </dialog>
  );
};
