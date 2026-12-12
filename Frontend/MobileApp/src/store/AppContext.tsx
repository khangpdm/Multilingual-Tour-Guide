import { DEMO_USER_LOCATIONS, Language, POIS } from '@/data/pois';
import { fetchActiveLanguages, LanguageItem } from '@/services/languageService';
import { fetchPOIs, fetchOfflinePOIs, POI } from '@/services/poiService';
import { useRouter } from 'expo-router';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import {
  requestSynthesizeAudio,
  getAudioTaskStatus,
  getAudioFileUrl,
  resolvedAudioUrl,
} from '@/services/audioService';
import { AudioPlayer, createAudioPlayer } from 'expo-audio';
import i18n, { changeAppLanguage } from '@/i18n';
import { listOfflineInstalls, loadOfflinePOIs } from '@/services/offlineService';
import { findOfflineAudioUri, getOfflinePackMetadata } from '@/services/offlinePackService';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type { Language };
export type Tab = 'home' | 'explore' | 'scan' | 'download' | 'settings';
export type DownloadStatus = 'none' | 'downloading' | 'done' | 'failed';
export type LocationMode = 'battery' | 'balanced' | 'accuracy';
export type VoiceId = 'an' | 'hoai-my' | 'nam-minh';
export type DemoLocation = 'near' | 'far';

export interface PlaybackOptions {
  position?: number;
  locale?: string;
  onProgress?: (seconds: number, locale: string) => void;
  onFinish?: () => void;
  onError?: () => void;
  onInterrupted?: () => void;
}

interface AppContextValue {
  // Navigation
  activeTab: Tab;
  setActiveTab: (tab: Tab) => void;
  openPOI: (id: string) => void;
  closePOI: () => void;
  activePOIId: string | null;

  // Map
  userLat: number;
  userLng: number;
  setUserLocation: (lat: number, lng: number) => void;
  selectedMapPOIId: string | null;
  setSelectedMapPOIId: (id: string | null) => void;
  pois: POI[];
  setPoiList: React.Dispatch<React.SetStateAction<POI[]>>;
  poiLoadError: boolean;
  reloadPOIs: () => void;

  // Language
  supportedLanguages: LanguageItem[];
  language: Language;
  setLanguage: (language: Language) => void;
  langMenuOpen: boolean;
  setLangMenuOpen: (open: boolean) => void;
  autoPlay: boolean;
  setAutoPlay: (enabled: boolean) => void;
  triggerRadius: number;
  setTriggerRadius: (radius: number) => void;
  locationMode: LocationMode;
  setLocationMode: (mode: LocationMode) => void;
  wifiOnly: boolean;
  setWifiOnly: (enabled: boolean) => void;
  voice: VoiceId;
  setVoice: (voice: VoiceId) => void;

  // Geofence / Demo
  activationRadius: number;
  setActivationRadius: (r: number) => void;
  demoLocation: DemoLocation;
  setDemoLocation: (m: DemoLocation) => void;
  isDemoMode: boolean;
  setIsDemoMode: (v: boolean) => void;
  hasFollowed: boolean;
  setHasFollowed: React.Dispatch<React.SetStateAction<boolean>>;
  userCoordinates: [number, number] | null;
  setUserCoordinates: React.Dispatch<React.SetStateAction<[number, number] | null>>;

  // Explore Screen
  exploreSearch: string;
  setExploreSearch: (q: string) => void;
  exploreCategory: string;
  setExploreCategory: (c: string) => void;
  exploreSort: 'distance' | 'name';
  setExploreSort: (s: 'distance' | 'name') => void;

  // Home Search
  homeSearch: string;
  setHomeSearch: (q: string) => void;
  selectedCategory: string;
  setSelectedCategory: (category: string) => void;

  // Download Screen
  downloads: Record<string, DownloadStatus>;
  offlineBytes: number;

  // Audio Player
  startPlayback: (poiId: string, options?: PlaybackOptions) => Promise<void>;
  togglePlayback: () => Promise<void>;
  stopPlayback: () => Promise<void>;
  playingPOIId: string | null;
  isPlaying: boolean;
  playerProgress: number;
  speechRate: number;
  setSpeechRate: (rate: number) => void;
  showMiniPlayer: boolean;
  selectedVoice: string;
  setSelectedVoice: (v: string) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  // Navigation
  const [activeTab, setActiveTab] = useState<Tab>('home');

  // Language
  const [supportedLanguages, setSupportedLanguages] = useState<LanguageItem[]>([
    { code: 'vi', name: 'Tiếng Việt', flag: '🇻🇳' },
    { code: 'en', name: 'English', flag: '🇺🇸' },
  ]);
  const [language, setLanguageState] = useState<Language>('vi');
  const setLanguage = (nextLanguage: Language) => {
    setLanguageState(nextLanguage);
    void changeAppLanguage(nextLanguage);
  };
  useEffect(() => {
    const syncLanguage = (nextLanguage: string) => {
      if (['vi', 'en', 'fr', 'ja', 'ko', 'zh'].includes(nextLanguage)) {
        setLanguageState(nextLanguage as Language);
      }
    };
    i18n.on('languageChanged', syncLanguage);
    syncLanguage(i18n.language);
    return () => {
      i18n.off('languageChanged', syncLanguage);
    };
  }, []);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [autoPlay, setAutoPlayState] = useState(true);
  const autoPlayChanged = useRef(false);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('vietguide:autoplay')
      .then((value) => {
        if (active && !autoPlayChanged.current && value !== null)
          setAutoPlayState(value === 'true');
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const setAutoPlay = (enabled: boolean) => {
    autoPlayChanged.current = true;
    setAutoPlayState(enabled);
    void AsyncStorage.setItem('vietguide:autoplay', String(enabled)).catch(() => undefined);
  };
  const [wifiOnly, setWifiOnly] = useState(true);
  const [voice, setVoice] = useState<VoiceId>('hoai-my');

  // POI selection
  const [selectedMapPOIId, setSelectedMapPOIId] = useState<string | null>(null);
  const [activePOIId, setActivePOIId] = useState<string | null>(null);

  // Search & Filter
  const [homeSearch, setHomeSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [exploreSearch, setExploreSearch] = useState('');
  const [exploreCategory, setExploreCategory] = useState('all');
  const [exploreSort, setExploreSort] = useState<'distance' | 'name'>('distance');

  // Downloads
  const [downloads, setDownloads] = useState<Record<string, DownloadStatus>>({});
  const [offlineBytes, setOfflineBytes] = useState(0);

  // User location / Geofencing
  const [hasFollowed, setHasFollowed] = useState(false);
  const [userCoordinates, setUserCoordinates] = useState<[number, number] | null>(null);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [demoLocation, setDemoLocationState] = useState<DemoLocation>('near');
  const [activationRadius, setActivationRadius] = useState(1000); // Mặc định 1000m
  const [triggerRadius, setTriggerRadius] = useState(100);
  const [locationMode, setLocationMode] = useState<LocationMode>('balanced');

  const initialLocation = DEMO_USER_LOCATIONS?.near || { lat: 10.7769, lng: 106.7009 };
  const [userLat, setUserLat] = useState<number>(initialLocation.lat);
  const [userLng, setUserLng] = useState<number>(initialLocation.lng);

  // Cập nhật vị trí GPS thực từ Mapbox UserLocation
  const setDemoLocation = (mode: DemoLocation) => {
    setDemoLocationState(mode);
    setIsDemoMode(true);

    if (DEMO_USER_LOCATIONS?.[mode]) {
      setUserLat(DEMO_USER_LOCATIONS[mode].lat);
      setUserLng(DEMO_USER_LOCATIONS[mode].lng);
    }
  };

  const setUserLocation = (lat: number, lng: number) => {
    if (!isDemoMode) {
      setUserLat(lat);
      setUserLng(lng);
    }
  };

  const openPOI = (id: string) => {
    setActivePOIId(id);
    router.push({
      pathname: '/poi/[id]',
      params: { id },
    });
  };

  const [showMiniPlayer, setShowMiniPlayer] = useState(false);

  const closePOI = () => {
    setActivePOIId(null);
    if (isPlaying || playingPOIId) {
      setShowMiniPlayer(true);
    }
  };

  const [selectedVoice, setSelectedVoice] = useState('');
  const [playingPOIId, setPlayingPOIId] = useState<string | null>(null);
  const [playerProgress, setPlayerProgress] = useState(0);
  const [speechRate, setSpeechRateState] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  // --- EXPO-AUDIO PLAYER & FALLBACK LOGIC ---
  const audioPlayerRef = useRef<AudioPlayer | null>(null);

  const playbackGeneration = useRef(0);
  const statusSubscriptionRef = useRef<{ remove: () => void } | null>(null);
  const playbackOptions = useRef<PlaybackOptions | undefined>(undefined);

  const releasePlayer = () => {
    statusSubscriptionRef.current?.remove();
    statusSubscriptionRef.current = null;
    const player = audioPlayerRef.current;
    audioPlayerRef.current = null;
    if (player) player.remove();
  };

  useEffect(
    () => () => {
      playbackGeneration.current += 1;
      releasePlayer();
    },
    []
  );

  const startPlayback = async (poiId: string, options?: PlaybackOptions) => {
    const generation = ++playbackGeneration.current;
    playbackOptions.current?.onInterrupted?.();
    playbackOptions.current = options;
    const current = () => playbackGeneration.current === generation;
    const targetLang = language;
    releasePlayer();
    setPlayingPOIId(poiId);
    setShowMiniPlayer(true);
    setIsPlaying(false);
    setPlayerProgress(0);

    const play = (url: string | undefined | null, locale: string): Promise<boolean> => {
      if (!url || !current()) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        const player = createAudioPlayer({ uri: url }, { updateInterval: 500 });
        audioPlayerRef.current = player;
        let loading = true;
        let started = false;
        let finished = false;
        const active = () => current() && audioPlayerRef.current === player;
        const fail = () => {
          clearTimeout(timer);
          if (active()) releasePlayer();
          resolve(false);
        };
        const timer = setTimeout(fail, 5000);

        statusSubscriptionRef.current = player.addListener('playbackStatusUpdate', (status) => {
          if (!active()) return;
          if (status.error) {
            fail();
            if (started && !finished) {
              setPlayingPOIId(null);
              setIsPlaying(false);
              options?.onError?.();
            }
            return;
          }
          if (loading && status.isLoaded) {
            loading = false;
            void (async () => {
              try {
                if (options?.position && options.locale === locale) {
                  const position = Math.min(options.position, Math.max(0, status.duration - 1));
                  if (position > 0) await player.seekTo(position);
                }
                if (!active()) return;
                player.setPlaybackRate(speechRate, 'high');
                player.play();
                started = true;
                clearTimeout(timer);
                options?.onProgress?.(player.currentTime, locale);
                setIsPlaying(true);
                resolve(true);
              } catch {
                fail();
              }
            })();
            return;
          }
          if (!started || finished) return;
          setIsPlaying(status.playing);
          if (status.duration > 0) {
            setPlayerProgress((status.currentTime / status.duration) * 100);
          }
          if (status.didJustFinish) {
            finished = Boolean(options?.onFinish);
            setIsPlaying(false);
            setPlayerProgress(100);
            options?.onFinish?.();
          } else {
            options?.onProgress?.(status.currentTime, locale);
          }
        });
      }).catch(() => {
        if (current()) releasePlayer();
        return false;
      });
    };

    try {
      const offline = (await loadOfflinePOIs().catch(() => [])).find((item) => item.id === poiId);
      const localUri = offline?.audioUrls?.[targetLang];
      if (await play(localUri, offline?.audioLocales?.[targetLang] ?? targetLang)) return;
      if (
        current() &&
        (await play(await findOfflineAudioUri(poiId, targetLang).catch(() => null), targetLang))
      )
        return;

      const poi = pois.find((item) => item.id === poiId);
      const primaryUrl = getAudioFileUrl(poiId, targetLang);
      const cachedUrl =
        poi?.audioLocales?.[targetLang] === targetLang ? poi?.audioUrls?.[targetLang] : undefined;
      if (await play(cachedUrl || primaryUrl, targetLang)) return;

      if (current()) {
        try {
          const task = await requestSynthesizeAudio(poiId, targetLang);
          if (
            task.status === 'ready' &&
            (await play(
              resolvedAudioUrl(task.audio_url) || primaryUrl,
              task.audio_fallback_locale || targetLang
            ))
          )
            return;
          if (task.status === 'queued' && task.task_id) {
            for (let attempt = 0; current() && attempt < 15; attempt += 1) {
              const result = await getAudioTaskStatus(task.task_id);
              const state = (result.state || result.status)?.toLowerCase();
              if (state === 'completed') {
                if (await play(primaryUrl, targetLang)) return;
                break;
              }
              if (state === 'failed') break;
              await new Promise((resolve) => setTimeout(resolve, 2000));
            }
          }
        } catch {
          // Continue with the English fallback.
        }
      }
      if (targetLang !== 'en') {
        if (await play(offline?.audioUrls?.en, 'en')) return;
        if (await play(poi?.audioUrls?.en || getAudioFileUrl(poiId, 'en'), 'en')) return;
      }
    } catch {
      if (current() && targetLang !== 'en' && (await play(getAudioFileUrl(poiId, 'en'), 'en')))
        return;
    }

    if (!current()) return;
    setPlayingPOIId(null);
    setIsPlaying(false);
    setShowMiniPlayer(false);
    if (options?.onError) options.onError();
    else Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
  };

  const togglePlayback = async () => {
    const player = audioPlayerRef.current;

    if (!player) {
      console.warn('[Audio] Player không tồn tại.');
      return;
    }

    try {
      if (isPlaying) {
        player.pause();
        setIsPlaying(false);
      } else {
        // Nếu audio đã phát hết thì tua về đầu.
        if (playerProgress >= 100) {
          await player.seekTo(0);
          setPlayerProgress(0);
        }

        player.play();
        setIsPlaying(true);
      }
    } catch (error) {
      console.warn('[Audio] Toggle playback error:', error);
    }
  };

  const stopPlayback = async () => {
    playbackGeneration.current += 1;
    playbackOptions.current?.onInterrupted?.();
    playbackOptions.current = undefined;
    releasePlayer();
    setPlayingPOIId(null);
    setIsPlaying(false);
    setPlayerProgress(0);
    setShowMiniPlayer(false);
  };

  const setSpeechRate = (rate: number) => {
    setSpeechRateState(rate);
    const player = audioPlayerRef.current;
    if (player) {
      player.setPlaybackRate(rate, 'high');
    }
  };
  // ------------------------------------------

  useEffect(() => {
    async function loadLanguages() {
      const langs = await fetchActiveLanguages();
      if (langs.length > 0) {
        setSupportedLanguages(langs);
      }
    }
    loadLanguages();
  }, []);

  const [pois, setPoiList] = useState<POI[]>([]);
  const [poiLoadError, setPoiLoadError] = useState(false);
  const [poiRefresh, setPoiRefresh] = useState(0);
  const reloadPOIs = () => setPoiRefresh((value) => value + 1);

  useEffect(() => {
    let closed = false;
    let pending = false;
    async function loadPOIsFromServer() {
      if (pending) return;
      pending = true;
      try {
        if (isDemoMode) {
          await Promise.resolve();
          if (!closed) {
            setPoiList(POIS.map((poi) => ({ ...poi, geofence_radius_m: poi.activationRadius })));
            setPoiLoadError(false);
          }
          return;
        }
        const installs = await listOfflineInstalls();
        if (!closed) {
          setOfflineBytes(installs.reduce((total, item) => total + item.bytes, 0));
          setDownloads(
            Object.fromEntries(
              installs.flatMap((item) => item.pois.map((poi) => [poi.id, 'done' as const]))
            )
          );
        }
        const serverPOIs = await fetchPOIs();
        if (!closed) {
          setPoiList(serverPOIs);
          setPoiLoadError(false);
        }
      } catch {
        if (!closed) setPoiLoadError(true);

        // Ưu tiên POI từ ZIP Offline Pack.
        const offlinePOIs = new Map<string, POI>();

        try {
          const metadata = await getOfflinePackMetadata();

          const readyPacks = Object.values(metadata).filter(
            (pack) => pack.status === 'ready' && Boolean(pack.languages?.[language])
          );

          const zipResults = await Promise.all(
            readyPacks.map((pack) =>
              fetchOfflinePOIs(pack.zone_id, language).catch((error) => {
                console.warn(`[OfflinePack] Không đọc được zone ${pack.zone_id}:`, error);
                return [];
              })
            )
          );

          for (const poisFromPack of zipResults) {
            for (const poi of poisFromPack) {
              if (!offlinePOIs.has(poi.id)) {
                offlinePOIs.set(poi.id, poi);
              }
            }
          }
        } catch (error) {
          console.warn('[OfflinePack] Không thể đọc metadata:', error);
        }

        // Bổ sung POI còn thiếu từ Offline Resource.
        try {
          const saved = await loadOfflinePOIs();

          for (const poi of saved) {
            if (!offlinePOIs.has(poi.id)) {
              offlinePOIs.set(poi.id, poi);
            }
          }
        } catch (error) {
          console.warn('[OfflineResource] Không thể đọc POI:', error);
        }

        if (!closed) {
          setPoiList([...offlinePOIs.values()]);
        }
      } finally {
        pending = false;
      }
    }
    void loadPOIsFromServer();
    const timer = setInterval(() => {
      void loadPOIsFromServer();
    }, 30000);
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }, [isDemoMode, poiRefresh, language]);

  return (
    <AppContext.Provider
      value={{
        // Navigation
        activeTab,
        setActiveTab,
        openPOI,
        closePOI,
        activePOIId,

        // Map
        userLat,
        userLng,
        setUserLocation,
        selectedMapPOIId,
        setSelectedMapPOIId,
        pois,
        setPoiList,
        poiLoadError,
        reloadPOIs,

        // Language & Settings
        supportedLanguages,
        language,
        setLanguage,
        langMenuOpen,
        setLangMenuOpen,
        autoPlay,
        setAutoPlay,
        triggerRadius,
        setTriggerRadius,
        locationMode,
        setLocationMode,
        wifiOnly,
        setWifiOnly,
        voice,
        setVoice,

        // Geofence / Demo
        hasFollowed,
        setHasFollowed,
        userCoordinates,
        setUserCoordinates,
        activationRadius,
        setActivationRadius,
        demoLocation,
        setDemoLocation,
        isDemoMode,
        setIsDemoMode,

        // Explore
        exploreSearch,
        setExploreSearch,
        exploreCategory,
        setExploreCategory,
        exploreSort,
        setExploreSort,

        // Home Search
        homeSearch,
        setHomeSearch,
        selectedCategory,
        setSelectedCategory,

        // Downloads
        downloads,
        offlineBytes,

        // Audio Player
        startPlayback,
        togglePlayback,
        stopPlayback,
        playingPOIId,
        isPlaying,
        playerProgress,
        speechRate,
        setSpeechRate,
        showMiniPlayer,
        selectedVoice,
        setSelectedVoice,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
