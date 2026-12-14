import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'nativewind';
import { DEMO_USER_LOCATIONS, Language, POIS } from '@/data/pois';
import { fetchActiveLanguages, LanguageItem } from '@/services/languageService';
import { fetchPOIs, fetchOfflinePOIs, POI } from '@/services/poiService';
import { useRouter } from 'expo-router';
import * as Location from 'expo-location';
import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { Alert } from 'react-native';
import {
  requestSynthesizeAudio,
  getAudioTaskStatus,
  getAudioFileUrl,
  resolvedAudioUrl,
} from '@/services/audioService';
import { AudioPlayer, createAudioPlayer } from 'expo-audio';
import i18n, { changeAppLanguage } from '@/i18n';
import { loadOfflinePOIs } from '@/services/offlineService';
import { findOfflineAudioUri, getOfflinePackMetadata } from '@/services/offlinePackService';

export type { Language };
export type Tab = 'home' | 'explore' | 'scan' | 'download' | 'settings';
export type DownloadStatus = 'none' | 'downloading' | 'done' | 'failed';
export type LocationMode = 'battery' | 'balanced' | 'accuracy';
export type VoiceId = 'an' | 'hoai-my' | 'nam-minh';
export type DemoLocation = 'near' | 'far';
export type GpsPermissionStatus = 'unknown' | 'granted' | 'denied' | 'undetermined';
export type ThemePreference = 'light' | 'dark' | 'system';
export interface UserLocation {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
}

export interface PlaybackOptions {
  position?: number;
  locale?: string;
  onProgress?: (seconds: number, locale: string) => void;
  onFinish?: () => void;
  onError?: () => void;
  onInterrupted?: () => void;
}

interface AppContextValue {
  // Theme
  themePreference: ThemePreference;
  setThemePreference: (theme: ThemePreference) => void;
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
  gpsLocation: UserLocation | null;
  updateGpsLocation: (location: UserLocation) => void;

  gpsPermissionStatus: GpsPermissionStatus;
  setGpsPermissionStatus: (status: GpsPermissionStatus) => void;
  requestGpsPermission: () => Promise<boolean>;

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
  startPlayback: (
    poiId: string,
    options?: PlaybackOptions & { localOnly?: boolean; localAudioUri?: string }
  ) => Promise<void>;
  togglePlayback: () => Promise<void>;
  stopPlayback: () => Promise<void>;
  playingPOIId: string | null;
  isPlaying: boolean;
  isPlaybackBusy: boolean;
  playerProgress: number;
  speechRate: number;
  setSpeechRate: (rate: number) => void;
  showMiniPlayer: boolean;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  // Theme
  const { setColorScheme } = useColorScheme();

  const [themePreference, setThemePreferenceState] = useState<ThemePreference>('system');

  useEffect(() => {
    let mounted = true;

    const loadTheme = async () => {
      try {
        const savedTheme = await AsyncStorage.getItem('@app_theme');

        if (savedTheme === 'light' || savedTheme === 'dark' || savedTheme === 'system') {
          if (mounted) {
            setThemePreferenceState(savedTheme);
            setColorScheme(savedTheme);
          }
        } else {
          setColorScheme('system');
        }
      } catch (error) {
        console.warn('[Theme] Không thể tải cài đặt theme:', error);
        setColorScheme('system');
      }
    };

    void loadTheme();

    return () => {
      mounted = false;
    };
  }, [setColorScheme]);

  const setThemePreference = useCallback(
    (theme: ThemePreference) => {
      setThemePreferenceState(theme);
      setColorScheme(theme);

      void AsyncStorage.setItem('@app_theme', theme).catch((error) => {
        console.warn('[Theme] Không thể lưu cài đặt theme:', error);
      });
    },
    [setColorScheme]
  );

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
  const [pois, setPoiList] = useState<POI[]>([]);
  const [poiLoadError, setPoiLoadError] = useState(false);
  const [poiRefresh, setPoiRefresh] = useState(0);
  const reloadPOIs = () => setPoiRefresh((value) => value + 1);

  // User location / Geofencing
  const [hasFollowed, setHasFollowed] = useState(false);

  const [userCoordinates, setUserCoordinates] = useState<[number, number] | null>(null);

  // GPS thật, không chứa tọa độ demo
  const [gpsLocation, setGpsLocation] = useState<UserLocation | null>(null);

  const [gpsPermissionStatus, setGpsPermissionStatus] = useState<GpsPermissionStatus>('unknown');

  const requestGpsPermission = useCallback(async (): Promise<boolean> => {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();

      setGpsPermissionStatus(permission.status);

      return permission.status === 'granted';
    } catch (error) {
      console.warn('[GPS] Không thể yêu cầu quyền vị trí:', error);
      return false;
    }
  }, []);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [demoLocation, setDemoLocationState] = useState<DemoLocation>('near');
  const [activationRadius, setActivationRadius] = useState(1000); // Mặc định 1000m
  const [triggerRadius, setTriggerRadius] = useState(100);
  const [locationMode, setLocationMode] = useState<LocationMode>('accuracy');

  const initialLocation = DEMO_USER_LOCATIONS?.near || { lat: 10.7769, lng: 106.7009 };
  const [userLat, setUserLat] = useState<number>(initialLocation.lat);
  const [userLng, setUserLng] = useState<number>(initialLocation.lng);
  const geofenceInsideRef = useRef<Set<string>>(new Set());
  const geofenceCooldownRef = useRef<Map<string, number>>(new Map());
  const geofenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const geofenceCandidatesRef = useRef<POI[]>([]);

  useEffect(
    () => () => {
      if (geofenceTimerRef.current) clearTimeout(geofenceTimerRef.current);
    },
    []
  );

  // Cập nhật vị trí demo; GPS thực đi qua updateGpsLocation.
  const setDemoLocation = (mode: DemoLocation) => {
    const location = DEMO_USER_LOCATIONS?.[mode];

    if (!location) return;

    setDemoLocationState(mode);
    setIsDemoMode(true);

    // Xóa dữ liệu GPS thật để tránh sử dụng nhầm tọa độ cũ.
    setGpsLocation(null);

    // Cập nhật vị trí hiển thị trên bản đồ.
    setUserLat(location.lat);
    setUserLng(location.lng);
    setUserCoordinates([location.lng, location.lat]);

    setHasFollowed(false);
  };

  const setUserLocation = (lat: number, lng: number) => {
    if (isDemoMode) return;

    setUserLat(lat);
    setUserLng(lng);
    setUserCoordinates([lng, lat]);
  };

  const updateGpsLocation = useCallback(
    (location: UserLocation) => {
      if (isDemoMode) return;

      const { latitude, longitude, accuracy, timestamp } = location;

      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180 ||
        (accuracy !== null && (!Number.isFinite(accuracy) || accuracy < 0)) ||
        !Number.isFinite(timestamp)
      ) {
        return;
      }

      const normalizedLocation: UserLocation = {
        latitude,
        longitude,
        accuracy,
        timestamp,
      };

      setGpsLocation(normalizedLocation);

      setUserLat(latitude);
      setUserLng(longitude);
      setUserCoordinates([longitude, latitude]);
    },
    [isDemoMode]
  );

  const [showMiniPlayer, setShowMiniPlayer] = useState(false);

  const openPOI = useCallback(
    (id: string) => {
      setActivePOIId(id);
      setShowMiniPlayer(false);
      router.push({
        pathname: '/poi/[id]',
        params: { id },
      });
    },
    [router]
  );

  const closePOI = () => {
    setActivePOIId(null);
    if (isPlaying || playingPOIId) {
      setShowMiniPlayer(true);
    }
  };

  const [playingPOIId, setPlayingPOIId] = useState<string | null>(null);
  const [playerProgress, setPlayerProgress] = useState(0);
  const [speechRate, setSpeechRateState] = useState(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);
  const [isPlaybackBusy, setIsPlaybackBusy] = useState(false);
  const audioPlayerRef = useRef<AudioPlayer | null>(null);
  const playbackGeneration = useRef(0);
  const statusSubscriptionRef = useRef<{ remove: () => void } | null>(null);
  const playbackOptions = useRef<PlaybackOptions | undefined>(undefined);

  const releasePlayer = () => {
    statusSubscriptionRef.current?.remove();
    statusSubscriptionRef.current = null;
    const player = audioPlayerRef.current;
    audioPlayerRef.current = null;
    if (player) {
      // Releasing an Expo AudioPlayer frees its native resources, but pausing
      // first also guarantees that a replaced/stopped stream cannot keep playing.
      try {
        player.pause();
      } catch {}
      player.remove();
    }
  };

  useEffect(
    () => () => {
      playbackGeneration.current += 1;
      releasePlayer();
    },
    []
  );

  const startPlayback = async (
    poiId: string,
    options?: PlaybackOptions & { localOnly?: boolean; localAudioUri?: string }
  ): Promise<void> => {
    const generation = ++playbackGeneration.current;
    const previousOptions = playbackOptions.current;
    playbackOptions.current = options;
    previousOptions?.onInterrupted?.();
    const current = () => playbackGeneration.current === generation;
    const targetLang = language;
    const poi = pois.find((item) => item.id === poiId);

    releasePlayer();
    setPlayingPOIId(poiId);
    setShowMiniPlayer(true);
    setIsPlaying(false);
    setIsPlaybackBusy(true);
    setPlayerProgress(0);

    const play = (url: string | undefined | null, locale: string): Promise<boolean> => {
      if (!url || !current()) return Promise.resolve(false);

      return new Promise<boolean>((resolve) => {
        let settled = false;
        let started = false;
        let finished = false;
        let loading = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const finish = (success: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(success);
        };

        try {
          const player = createAudioPlayer({ uri: url }, { updateInterval: 500 });
          audioPlayerRef.current = player;
          const active = () => current() && audioPlayerRef.current === player;
          const fail = () => {
            if (active()) releasePlayer();
            finish(false);
          };

          timer = setTimeout(fail, 8000);
          statusSubscriptionRef.current = player.addListener('playbackStatusUpdate', (status) => {
            if (!active()) return;
            if (status.error) {
              fail();
              if (started && !finished) {
                setPlayingPOIId(null);
                setIsPlaying(false);
                setIsPlaybackBusy(false);
                setShowMiniPlayer(false);
                if (playbackOptions.current === options) playbackOptions.current = undefined;
                if (options?.onError) options.onError();
                else Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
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
                  started = true;
                  player.play();
                  setIsPlaying(true);
                  setIsPlaybackBusy(false);
                  finish(true);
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
            options?.onProgress?.(status.currentTime, locale);
            if (status.didJustFinish) {
              finished = true;
              setIsPlaying(false);
              setPlayerProgress(100);
              if (playbackOptions.current === options) playbackOptions.current = undefined;
              options?.onFinish?.();
            }
          });
        } catch {
          finish(false);
        }
      }).catch(() => false);
    };

    // The worker retries configured TTS providers, so generation can take
    // longer than the old 30-second client polling window.
    const waitForTaskCompletion = async (taskId: string, maxAttempts = 105) => {
      for (let attempt = 0; attempt < maxAttempts && current(); attempt += 1) {
        try {
          const task = await getAudioTaskStatus(taskId);
          const state = (task.state || task.status || '').toLowerCase();
          if (state === 'completed') return true;
          if (state === 'failed') return false;
        } catch {
          // Retry transient polling errors and continue to audio fallback.
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      return false;
    };

    if (options?.localOnly) {
      try {
        const localAudioUri =
          options.localAudioUri || (await findOfflineAudioUri(poiId, targetLang));
        if (current() && localAudioUri && (await play(localAudioUri, targetLang))) return;
      } catch (error) {
        console.warn(`[OfflineAudio] Không thể phát audio local cho ${poiId}:`, error);
      }
      if (current()) {
        setPlayingPOIId(null);
        setIsPlaying(false);
        setIsPlaybackBusy(false);
        setPlayerProgress(0);
        setShowMiniPlayer(false);
        if (playbackOptions.current === options) playbackOptions.current = undefined;
      }
      return;
    }

    try {
      let offlinePoi: POI | undefined;
      try {
        offlinePoi = (await loadOfflinePOIs()).find((item) => item.id === poiId);
      } catch {
        // Offline resources may not exist on this device.
      }
      if (!current()) return;

      if (
        await play(
          offlinePoi?.audioUrls?.[targetLang],
          offlinePoi?.audioLocales?.[targetLang] || targetLang
        )
      )
        return;

      const selectedAudio = poi?.audioUrls?.[targetLang];
      const selectedLocale = poi?.audioLocales?.[targetLang] || targetLang;
      if (selectedAudio?.startsWith('file://') && (await play(selectedAudio, selectedLocale)))
        return;

      const localAudioUri = await findOfflineAudioUri(poiId, targetLang).catch(() => null);
      if (!current()) return;
      if (await play(localAudioUri, targetLang)) return;

      const primaryAudioUrl = getAudioFileUrl(poiId, targetLang);
      // If Mobile reports no audio URL, ask the backend to generate it before
      // making a doomed request to /audio/{poi}/{locale}.mp3.
      if (selectedAudio && (await play(selectedAudio, selectedLocale))) return;
      if (!current()) return;

      try {
        const response = await requestSynthesizeAudio(poiId, targetLang);
        if (!current()) return;
        if (response.status === 'ready') {
          const readyUrl = resolvedAudioUrl(response.audio_url) || primaryAudioUrl;
          if (await play(readyUrl, response.audio_fallback_locale || targetLang)) return;
          if (readyUrl !== primaryAudioUrl && (await play(primaryAudioUrl, targetLang))) return;
        } else if (response.task_id && (await waitForTaskCompletion(response.task_id))) {
          if (!current()) return;
          if (await play(primaryAudioUrl, targetLang)) return;
        }
      } catch (error) {
        console.warn('[Audio] Không thể tổng hợp audio:', error);
      }
      if (!current()) return;

      if (targetLang !== 'en') {
        if (await play(offlinePoi?.audioUrls?.en, offlinePoi?.audioLocales?.en || 'en')) return;
        const englishAudio = poi?.audioUrls?.en;
        if (englishAudio && (await play(englishAudio, poi?.audioLocales?.en || 'en'))) return;
      }

      if (!current()) return;
      setPlayingPOIId(null);
      setIsPlaying(false);
      setIsPlaybackBusy(false);
      setPlayerProgress(0);
      setShowMiniPlayer(false);
      if (playbackOptions.current === options) playbackOptions.current = undefined;
      if (options?.onError) options.onError();
      else Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
    } catch (error) {
      if (!current()) return;
      console.warn('[Audio] Lỗi không mong đợi khi phát audio:', error);
      setPlayingPOIId(null);
      setIsPlaying(false);
      setIsPlaybackBusy(false);
      setShowMiniPlayer(false);
      if (playbackOptions.current === options) playbackOptions.current = undefined;
      if (options?.onError) options.onError();
      else Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
    }
  };

  const startPlaybackRef = useRef(startPlayback);
  useEffect(() => {
    startPlaybackRef.current = startPlayback;
  }, [startPlayback]);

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
    const options = playbackOptions.current;
    playbackOptions.current = undefined;
    releasePlayer();
    setPlayingPOIId(null);
    setIsPlaying(false);
    setIsPlaybackBusy(false);
    setPlayerProgress(0);
    setShowMiniPlayer(false);
    options?.onInterrupted?.();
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
            setPoiList(POIS.map((poi) => ({ ...poi, geofence_radius_m: triggerRadius })));
            setPoiLoadError(false);
          }
          return;
        }
        const offlinePacks = Object.values(await getOfflinePackMetadata());
        const installedPOIs = await Promise.all(
          offlinePacks
            .filter((pack) => pack.languages?.[language])
            .map((pack) => fetchOfflinePOIs(pack.zone_id, language))
        );
        if (!closed) {
          setOfflineBytes(
            offlinePacks.reduce(
              (total, pack) =>
                total +
                pack.common.size_bytes +
                Object.values(pack.languages).reduce((sum, shard) => sum + shard.size_bytes, 0),
              0
            )
          );
          setDownloads(
            Object.fromEntries(installedPOIs.flat().map((poi) => [poi.id, 'done' as const]))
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
  }, [isDemoMode, poiRefresh, language, triggerRadius]);

  // Foreground geofence: trigger once on entry, then re-arm after leaving.
  // Automatic playback is intentionally limited to audio installed from an Offline Pack.
  useEffect(() => {
    const coordinates = userCoordinates;
    if (!coordinates || isDemoMode) {
      if (geofenceTimerRef.current) clearTimeout(geofenceTimerRef.current);
      geofenceTimerRef.current = null;
      geofenceCandidatesRef.current = [];
      geofenceInsideRef.current.clear();
      return;
    }

    const [longitude, latitude] = coordinates;
    const radius = Math.max(20, Math.min(500, triggerRadius));
    const distanceMeters = (poi: POI) => {
      const radians = (degrees: number) => (degrees * Math.PI) / 180;
      const dLat = radians(Number(poi.lat) - latitude);
      const dLng = radians(Number(poi.lng) - longitude);
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(radians(latitude)) * Math.cos(radians(Number(poi.lat))) * Math.sin(dLng / 2) ** 2;
      return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    };

    const insideNow = new Set(
      pois.filter((poi) => distanceMeters(poi) <= radius).map((poi) => poi.id)
    );
    const entered = [...insideNow].filter((id) => !geofenceInsideRef.current.has(id));
    for (const id of geofenceInsideRef.current) {
      if (!insideNow.has(id)) geofenceCooldownRef.current.delete(id);
    }
    geofenceInsideRef.current = insideNow;

    geofenceCandidatesRef.current = geofenceCandidatesRef.current.filter((poi) =>
      insideNow.has(poi.id)
    );
    if (!autoPlay) {
      if (geofenceTimerRef.current) {
        clearTimeout(geofenceTimerRef.current);
        geofenceTimerRef.current = null;
      }
      geofenceCandidatesRef.current = [];
      return;
    }

    const candidates = entered
      .map((id) => pois.find((poi) => poi.id === id))
      .filter((poi): poi is POI => Boolean(poi))
      .sort((a, b) => distanceMeters(a) - distanceMeters(b));
    for (const poi of candidates) {
      if (!geofenceCandidatesRef.current.some((candidate) => candidate.id === poi.id)) {
        geofenceCandidatesRef.current.push(poi);
      }
    }
    if (geofenceCandidatesRef.current.length === 0 || geofenceTimerRef.current) return;

    geofenceTimerRef.current = setTimeout(() => {
      geofenceTimerRef.current = null;
      void (async () => {
        if (isPlayingRef.current) {
          geofenceCandidatesRef.current = [];
          return;
        }
        const readyCandidates = geofenceCandidatesRef.current
          .filter((poi) => geofenceInsideRef.current.has(poi.id))
          .sort((a, b) => distanceMeters(a) - distanceMeters(b));
        geofenceCandidatesRef.current = [];
        for (const poi of readyCandidates) {
          const lastPlayed = geofenceCooldownRef.current.get(poi.id) || 0;
          if (Date.now() - lastPlayed < 5 * 60 * 1000) continue;
          try {
            const localAudioUri = await findOfflineAudioUri(poi.id, language);
            if (!localAudioUri) continue;
            geofenceCooldownRef.current.set(poi.id, Date.now());
            await startPlaybackRef.current(poi.id, { localOnly: true, localAudioUri });
            break;
          } catch (error) {
            console.warn(`[Geofence] Không thể phát audio pack cho ${poi.id}:`, error);
          }
        }
      })();
    }, 3000);
  }, [userCoordinates, pois, triggerRadius, autoPlay, isDemoMode, language, isPlaying]);

  return (
    <AppContext.Provider
      value={{
        themePreference,
        setThemePreference,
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
        gpsLocation,
        updateGpsLocation,
        gpsPermissionStatus,
        setGpsPermissionStatus,
        requestGpsPermission,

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
        isPlaybackBusy,
        playerProgress,
        speechRate,
        setSpeechRate,
        showMiniPlayer,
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
