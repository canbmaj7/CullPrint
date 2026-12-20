import { useCallback, useEffect, useMemo, useRef, type RefObject } from 'react';
import type { FilterMode, PhotoItem, PrintJob } from '../types';
import {
  mergePhotoState,
  photoEdits,
  photoKey,
  samePhotoState,
  toEventJob,
  type EventJob,
  type EventPatch,
  type EventPhotoState,
  type EventRecord,
} from '../utils/event';

export interface EventRecorder {
  attach: (record: EventRecord) => void;
  detach: () => void;
  /** immediate: beklemeden diske yaz (baskı) */
  send: (patch: EventPatch, immediate?: boolean) => void;
  getPhotoState: (file: { name: string; size: number }) => EventPhotoState;
  recordPrintedCount: (key: string, delta: number) => number;
  eventIdRef: RefObject<string | null>;
  statesRef: RefObject<Record<string, EventPhotoState>>;
  handledPhotosRef: RefObject<WeakSet<PhotoItem>>;
  loggedJobsRef: RefObject<Map<string, EventJob['status']>>;
}

/**
 * Açık etkinliğin değişikliklerini ana sürece bildirir (fark olarak; diske yazma electron/events.ts'te).
 * Fotoğraf ayarları ve baskı sayısı etkinlikte yaşar: listeden çıkan fotoğrafın kaydı da korunur,
 * dosya geri gelince (ya da kart başka yola bağlanınca) aynı ayarlar uygulanır.
 */
export function useEventRecorder(): EventRecorder {
  const eventIdRef = useRef<string | null>(null);
  const statesRef = useRef<Record<string, EventPhotoState>>({});
  const handledPhotosRef = useRef(new WeakSet<PhotoItem>());
  const loggedJobsRef = useRef(new Map<string, EventJob['status']>());

  const send = useCallback((patch: EventPatch, immediate = false) => {
    if (!eventIdRef.current || !window.electronAPI) return;
    window.electronAPI
      .updateEvent(eventIdRef.current, patch, immediate)
      .catch((err) => console.error('Etkinlik kaydı güncellenemedi:', err));
  }, []);

  const attach = useCallback((record: EventRecord) => {
    eventIdRef.current = record.id;
    statesRef.current = { ...record.photos };
    handledPhotosRef.current = new WeakSet();
    loggedJobsRef.current = new Map();
  }, []);

  const detach = useCallback(() => {
    eventIdRef.current = null;
    statesRef.current = {};
  }, []);

  const getPhotoState = useCallback(
    (file: { name: string; size: number }): EventPhotoState => statesRef.current[photoKey(file)] ?? {},
    []
  );

  /** Basılan kopya sayısını değiştirir (iptalde negatif), yeni toplamı döner; diske beklemeden yazılır */
  const recordPrintedCount = useCallback(
    (key: string, delta: number): number => {
      const state = { ...statesRef.current[key] };
      const count = Math.max(0, (state.printCount ?? 0) + delta);
      if (count > 0) {
        state.printCount = count;
        if (delta > 0) state.lastPrintedAt = new Date().toISOString();
      } else {
        delete state.printCount;
        delete state.lastPrintedAt;
      }
      const isEmpty = Object.keys(state).length === 0;
      if (isEmpty) delete statesRef.current[key];
      else statesRef.current[key] = state;
      send({ photos: { [key]: isEmpty ? null : state } }, true);
      return count;
    },
    [send]
  );

  return useMemo(
    () => ({
      attach,
      detach,
      send,
      getPhotoState,
      recordPrintedCount,
      eventIdRef,
      statesRef,
      handledPhotosRef,
      loggedJobsRef,
    }),
    [attach, detach, send, getPhotoState, recordPrintedCount]
  );
}

interface SyncOptions {
  photos: PhotoItem[];
  queue: PrintJob[];
  selectedKey: string | undefined;
  filterMode: FilterMode;
  /** Etkinliğin fotoğrafları yüklendi: yükleme sırasındaki geçici (boş) hâl kayda yazılmasın */
  isReady: boolean;
  /** Klasör o an yoksa (kart çıkarılmış) fotoğraf sayısı güncellenmez */
  isFolderMissing: boolean;
  finishName: (value: string) => string;
}

/** Arayüz durumundaki değişiklikleri izleyip kaydediciye aktarır */
export function useEventSync(recorder: EventRecorder, options: SyncOptions) {
  const { send, eventIdRef, statesRef, handledPhotosRef, loggedJobsRef } = recorder;
  const { photos, queue, selectedKey, filterMode, isReady, isFolderMissing } = options;
  const finishNameRef = useRef(options.finishName);
  finishNameRef.current = options.finishName;

  // Kadraj, döndürme, sığdırma, renk: yalnızca değişen fotoğraflar (değişmeyenin nesnesi aynı kalır)
  useEffect(() => {
    if (!eventIdRef.current) return;
    const changed: Record<string, EventPhotoState | null> = {};
    for (const photo of photos) {
      if (handledPhotosRef.current.has(photo)) continue;
      handledPhotosRef.current.add(photo);
      const key = photoKey(photo);
      const prev = statesRef.current[key];
      const next = mergePhotoState(prev, photoEdits(photo));
      if (samePhotoState(prev, next)) continue;
      const isEmpty = Object.keys(next).length === 0;
      if (isEmpty) delete statesRef.current[key];
      else statesRef.current[key] = next;
      changed[key] = isEmpty ? null : next;
    }
    if (Object.keys(changed).length > 0) send({ photos: changed });
  }, [photos, send, eventIdRef, statesRef, handledPhotosRef]);

  // Baskı günlüğü: iş yazıcıya gittiği ve durumu değiştiği anda
  useEffect(() => {
    if (!eventIdRef.current) return;
    const jobs: EventJob[] = [];
    for (const job of queue) {
      const entry = toEventJob(job, finishNameRef.current(job.finish));
      if (!entry || loggedJobsRef.current.get(entry.id) === entry.status) continue;
      loggedJobsRef.current.set(entry.id, entry.status);
      jobs.push(entry);
    }
    if (jobs.length > 0) send({ jobs: jobs.reverse() }, true); // kuyruk yeniden eskiye, günlük eskiden yeniye
  }, [queue, send, eventIdRef, loggedJobsRef]);

  useEffect(() => {
    if (isReady && selectedKey) send({ view: { selectedKey } });
  }, [isReady, selectedKey, send]);

  useEffect(() => {
    if (isReady) send({ view: { filterMode } });
  }, [isReady, filterMode, send]);

  useEffect(() => {
    if (isReady && !isFolderMissing) send({ photoCount: photos.length });
  }, [isReady, isFolderMissing, photos.length, send]);
}
