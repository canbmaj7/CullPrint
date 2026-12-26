import { useCallback, useEffect, useRef, useState } from 'react';
import { IDLE_IMPORT, type CardInfo, type CardPhoto, type ImportStatus } from '../utils/card';

interface Options {
  eventId: string | null; // etkinlik ekranı açık değilken null
  isReady: boolean; // etkinliğin fotoğrafları yüklendi
  isEmpty: boolean; // etkinlikte henüz fotoğraf yok
  /** Kart takılınca pencere kendiliğinden açılabilir mi (başka pencere yok, kamera etkinliği değil) */
  canAutoOpen: boolean;
}

/** Takılı kartlar, seçim penceresi ve arka plandaki kopyalamanın durumu */
export function useCardImport({ eventId, isReady, isEmpty, canAutoOpen }: Options) {
  const [cards, setCards] = useState<CardInfo[]>([]);
  const [activeRoot, setActiveRoot] = useState<string | null>(null);
  const [scan, setScan] = useState<{ root: string; photos: CardPhoto[] | null; error: string | null } | null>(null);
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [isOpen, setIsOpen] = useState(false);
  const [isNoticeDismissed, setIsNoticeDismissed] = useState(false);
  const [status, setStatus] = useState<ImportStatus>(IDLE_IMPORT);
  const handledRef = useRef(''); // bu takılışta pencere açıldı/kapatıldı: yeniden kendiliğinden açılmaz

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    const offCards = api.onCardsChanged(setCards);
    const offStatus = api.onImportStatus(setStatus);
    void api.listCards().then(setCards).catch(() => {});
    return () => {
      offCards();
      offStatus();
    };
  }, []);

  // En son takılan kart etkin olur; çıkarılan kartın seçimi ve penceresi kapanır
  const knownRootsRef = useRef<string[]>([]);
  useEffect(() => {
    const roots = cards.map((c) => c.root);
    const added = roots.find((r) => !knownRootsRef.current.includes(r));
    knownRootsRef.current = roots;
    setActiveRoot((prev) => added ?? (prev && roots.includes(prev) ? prev : (roots[0] ?? null)));
  }, [cards]);
  useEffect(() => {
    setSelection(new Set());
    setIsNoticeDismissed(false);
    handledRef.current = '';
    if (!activeRoot) setIsOpen(false);
  }, [activeRoot, eventId]);

  const scanTokenRef = useRef(0);
  const rescan = useCallback(async () => {
    const token = ++scanTokenRef.current;
    if (!activeRoot || !eventId || !window.electronAPI) {
      setScan(null);
      return;
    }
    // Aynı kart yeniden okunurken eski liste ekranda kalır
    setScan((prev) => (prev?.root === activeRoot ? prev : { root: activeRoot, photos: null, error: null }));
    try {
      const { photos } = await window.electronAPI.scanCard(activeRoot);
      if (token === scanTokenRef.current) setScan({ root: activeRoot, photos, error: null });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      if (token === scanTokenRef.current) setScan({ root: activeRoot, photos: null, error });
    }
  }, [activeRoot, eventId]);

  // Etkinlik açılınca, kart değişince ve kopyalama bitince işaretler tazelenir
  useEffect(() => {
    if (!status.active) void rescan();
  }, [rescan, status.active]);

  const newCount = scan?.photos?.filter((p) => p.state === 'new').length ?? 0;

  const open = useCallback(() => {
    handledRef.current = 'opened';
    setIsNoticeDismissed(true);
    setIsOpen(true);
    void rescan();
  }, [rescan]);

  // Boş etkinlikte kart takılınca pencere kendiliğinden açılır; fotoğraf varsa yalnızca şerit çıkar (baskı bölünmesin)
  useEffect(() => {
    if (!isReady || !isEmpty || !canAutoOpen || status.active || newCount === 0 || handledRef.current) return;
    open();
  }, [isReady, isEmpty, canAutoOpen, status.active, newCount, open]);

  const importSelected = useCallback(
    async (rels: string[]) => {
      if (!activeRoot) return;
      await window.electronAPI!.importFromCard(activeRoot, rels);
      setSelection(new Set());
      setIsOpen(false);
    },
    [activeRoot]
  );

  return {
    cards,
    card: cards.find((c) => c.root === activeRoot) ?? null,
    changeCard: setActiveRoot,
    photos: scan?.photos ?? null,
    error: scan?.error ?? null,
    selection,
    setSelection,
    isOpen: isOpen && eventId !== null,
    open,
    close: useCallback(() => setIsOpen(false), []),
    newCount,
    noticeCount: isEmpty || isNoticeDismissed ? 0 : newCount,
    dismissNotice: useCallback(() => setIsNoticeDismissed(true), []),
    importSelected,
    status,
  };
}
