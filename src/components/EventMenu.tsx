import React, { useEffect, useRef } from 'react';
import { ChevronDown, Flag, FolderOpen, Home } from 'lucide-react';

interface EventMenuProps {
  name: string;
  folderPath: string | null; // izlenen klasör; dar pencerede üst çubukta görünmez, burada görünür
  isOpen: boolean;
  onToggle: (open: boolean) => void;
  onOpenFolder: () => void;
  onGoWelcome: () => void;
  onEnd: () => void;
}

/** Üst çubukta etkinlik adı ve menüsü. Açıkken baskı kısayolları çalışmaz (App.tsx). */
export const EventMenu: React.FC<EventMenuProps> = ({ name, folderPath, isOpen, onToggle, onOpenFolder, onGoWelcome, onEnd }) => {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    items()[0]?.focus();
    const handlePointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onToggle(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        onToggle(false);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const list = items();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const index = list.indexOf(document.activeElement as HTMLButtonElement);
        list[(index + step + list.length) % list.length]?.focus();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onToggle]);

  return (
    <div className="event-menu" ref={rootRef}>
      <button
        type="button"
        className="event-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        onClick={() => onToggle(!isOpen)}
        title={name}
      >
        <span>{name}</span>
        <ChevronDown size={14} />
      </button>
      {isOpen && (
        <div className="event-menu-list" role="menu">
          <div className="event-menu-folder" title={folderPath ?? undefined}>
            {folderPath ?? 'Klasör yok: fotoğrafları pencereye sürükleyin'}
          </div>
          {folderPath && (
            <button type="button" role="menuitem" onClick={onOpenFolder}>
              <FolderOpen size={14} />
              Klasörü aç
            </button>
          )}
          <button type="button" role="menuitem" onClick={onGoWelcome}>
            <Home size={14} />
            Karşılama ekranına dön
          </button>
          <button type="button" role="menuitem" onClick={onEnd}>
            <Flag size={14} />
            Etkinliği bitir…
          </button>
        </div>
      )}
    </div>
  );
};
