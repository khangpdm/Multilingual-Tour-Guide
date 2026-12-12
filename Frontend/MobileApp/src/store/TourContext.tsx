import { API_BASE_URL } from '@/services/httpClient';
import type { POI } from '@/services/poiService';
import type { PublishedTour, TourSession } from '@/types/tour';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { useApp } from './AppContext';

const sessionKey = `guided-tour:v1:${API_BASE_URL}`;
const cooldownMs = 5 * 60_000;

export function nextStop(session: TourSession | null) {
  return session?.stops.find((poi) => !session.outcomes[poi.id]);
}

function useTourState() {
  const { startPlayback, stopPlayback, togglePlayback, playingPOIId, isPlaying } = useApp();
  const [session, setSession] = useState<TourSession | null>(null);
  const [ready, setReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [ownedPoiId, setOwnedPoiId] = useState<string>();
  const [audioError, setAudioError] = useState(false);
  const [undoId, setUndoId] = useState<string>();
  const current = useRef<TourSession | null>(null);
  const writes = useRef(Promise.resolve());
  const playback = useRef<{ sessionId: string; poiId: string } | undefined>(undefined);
  const lastGps = useRef(new Map<string, number>());
  const manual = useRef(new Set<string>());
  const lastCheckpoint = useRef(0);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(sessionKey)
      .then((value) => {
        if (!active || !value) return;
        const saved: TourSession = JSON.parse(value);
        if (saved?.id && Array.isArray(saved.stops) && saved.outcomes) {
          current.current = saved;
          setSession(saved);
        }
      })
      .catch(() => {
        if (active) setStorageError(true);
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const save = useCallback((next: TourSession, render = true) => {
    current.current = next;
    if (render) setSession(next);
    const value = JSON.stringify(next);
    writes.current = writes.current.then(async () => {
      try {
        await AsyncStorage.setItem(sessionKey, value);
        setStorageError(false);
      } catch {
        setStorageError(true);
      }
    });
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && current.current) save(current.current, false);
    });
    return () => subscription.remove();
  }, [save]);

  function stopTourAudio() {
    const target = playback.current;
    playback.current = undefined;
    setOwnedPoiId(undefined);
    if (target?.poiId === playingPOIId || (target && !playingPOIId)) void stopPlayback();
    setLoading(false);
  }

  function begin(tour: PublishedTour, stops: POI[]) {
    stopTourAudio();
    if (playingPOIId) void stopPlayback();
    setAudioError(false);
    setUndoId(undefined);
    manual.current.clear();
    save({ id: randomUUID(), tour, stops, outcomes: {}, position: 0 });
  }

  function record(poiId: string, outcome: 'heard' | 'skipped') {
    const value = current.current;
    if (!value || nextStop(value)?.id !== poiId) return;
    playback.current = undefined;
    setOwnedPoiId(undefined);
    setLoading(false);
    setAudioError(false);
    setUndoId(outcome === 'skipped' ? poiId : undefined);
    save({
      ...value,
      outcomes: { ...value.outcomes, [poiId]: outcome },
      position: 0,
      locale: undefined,
    });
  }

  function listen(source: 'manual' | 'gps' | 'qr', scannedId?: string) {
    const value = current.current;
    const poiId = nextStop(value)?.id;
    if (!value || !poiId || (scannedId && scannedId !== poiId)) return false;
    const owned = playback.current?.poiId === poiId;
    if (
      source === 'gps' &&
      (owned ||
        isPlaying ||
        manual.current.has(poiId) ||
        Date.now() - (lastGps.current.get(poiId) ?? 0) < cooldownMs)
    )
      return false;
    if (source === 'gps') lastGps.current.set(poiId, Date.now());
    else manual.current.add(poiId);
    if (source === 'manual' && owned && playingPOIId === poiId && !loading) {
      if (isPlaying) save(current.current!);
      void togglePlayback();
      return true;
    }
    if (owned && loading) return true;

    const token = { sessionId: value.id, poiId };
    const valid = () =>
      playback.current === token &&
      current.current?.id === token.sessionId &&
      nextStop(current.current)?.id === poiId;
    playback.current = token;
    setOwnedPoiId(poiId);
    lastCheckpoint.current = 0;
    setAudioError(false);
    setLoading(true);
    void startPlayback(poiId, {
      position: value.position,
      locale: value.locale,
      onProgress: (position, locale) => {
        const session = current.current;
        if (!valid() || !session) return;
        setLoading(false);
        const updated = { ...session, position, locale };
        if (Date.now() - lastCheckpoint.current >= 2500 || locale !== session.locale) {
          lastCheckpoint.current = Date.now();
          save(updated);
        } else {
          current.current = updated;
        }
      },
      onFinish: () => {
        if (valid()) {
          record(poiId, 'heard');
          void stopPlayback();
        }
      },
      onError: () => {
        if (!valid()) return;
        playback.current = undefined;
        setOwnedPoiId(undefined);
        setLoading(false);
        setAudioError(true);
      },
      onInterrupted: () => {
        if (!valid()) return;
        if (current.current) save(current.current);
        playback.current = undefined;
        setOwnedPoiId(undefined);
        setLoading(false);
      },
    });
    return true;
  }

  function leaveZone() {
    const value = current.current;
    if (!value || !playback.current) return;
    save(value);
    stopTourAudio();
  }

  function skip() {
    const poiId = nextStop(current.current)?.id;
    if (!poiId) return;
    stopTourAudio();
    record(poiId, 'skipped');
  }

  function undo() {
    const value = current.current;
    if (!value || !undoId || value.outcomes[undoId] !== 'skipped') return;
    stopTourAudio();
    const outcomes = { ...value.outcomes };
    delete outcomes[undoId];
    setUndoId(undefined);
    setAudioError(false);
    save({ ...value, outcomes, position: 0, locale: undefined });
  }

  return {
    session,
    ready,
    storageError,
    begin,
    listen,
    leaveZone,
    skip,
    undo,
    undoId,
    loading,
    audioError,
    playing: !!ownedPoiId && playingPOIId === ownedPoiId && isPlaying,
  };
}

const TourContext = createContext<ReturnType<typeof useTourState> | null>(null);

export function TourProvider({ children }: { children: ReactNode }) {
  const value = useTourState();
  return <TourContext.Provider value={value}>{children}</TourContext.Provider>;
}

export function useTour() {
  const value = useContext(TourContext);
  if (!value) throw new Error('TourProvider is missing');
  return value;
}
