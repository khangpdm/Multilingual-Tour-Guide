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
import { listOfflineInstalls, loadOfflinePOIs } from '@/services/offlineService';
import { findOfflineAudioUri, getOfflinePackMetadata } from '@/services/offlinePackService';

export type { Language };
export type Tab = 'home' | 'explore' | 'scan' | 'download' | 'settings';
export type DownloadStatus = 'none' | 'downloading' | 'done' | 'failed';
export type LocationMode = 'battery' | 'balanced' | 'accuracy';
export type DemoLocation = 'near' | 'far';
export type GpsPermissionStatus = 'unknown' | 'granted' | 'denied' | 'undetermined';
export type ThemePreference = 'light' | 'dark' | 'system';
export interface UserLocation {
  latitude: number;
  longitude: number;
  accuracy: number | null;
  timestamp: number;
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
  startPlayback: (poiId: string) => Promise<void>;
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
  const [autoPlay, setAutoPlay] = useState(true);
  const [wifiOnly, setWifiOnly] = useState(true);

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
  const [isPlaybackBusy, setIsPlaybackBusy] = useState(false);
  // --- EXPO-AUDIO PLAYER & FALLBACK LOGIC ---
  const audioPlayerRef = useRef<AudioPlayer | null>(null);
  const playbackRequestRef = useRef(false);

  useEffect(() => {
    return () => {
      if (audioPlayerRef.current) {
        audioPlayerRef.current.remove();
        audioPlayerRef.current = null;
      }
    };
  }, []);

  const statusSubscriptionRef = useRef<any>(null);

  const playAudioUrl = async (url: string): Promise<boolean> => {
    return new Promise((resolve) => {
      try {
        if (statusSubscriptionRef.current) {
          statusSubscriptionRef.current.remove();
          statusSubscriptionRef.current = null;
        }
        if (audioPlayerRef.current) {
          try {
            audioPlayerRef.current.pause();
            audioPlayerRef.current.remove();
          } catch (e) {}
          audioPlayerRef.current = null;
        }

        const player = createAudioPlayer({ uri: url });
        player.setPlaybackRate(speechRate, 'high');
        audioPlayerRef.current = player;

        let resolved = false;

        statusSubscriptionRef.current = player.addListener(
          'playbackStatusUpdate',
          (status: any) => {
            if (status.error) {
              if (!resolved) {
                resolved = true;
                resolve(false);
              }
            }
            if (status.isLoaded) {
              if (!resolved) {
                resolved = true;
                try {
                  player.seekTo(0);
                } catch (e) {}

                player.play();
                setIsPlaying(true);
                setIsPlaybackBusy(false);
                resolve(true);
              }

              setIsPlaying(status.playing);

              if (status.duration > 0) {
                setPlayerProgress((status.currentTime / status.duration) * 100);
              }

              if (status.didJustFinish) {
                setIsPlaying(false);
                setIsPlaybackBusy(false);
                setPlayerProgress(100);
              }
            }
          }
        );

        setTimeout(() => {
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        }, 4000);
      } catch (error) {
        resolve(false);
      }
    });
  };

  const waitForTaskCompletion = async (taskId: string, maxAttempts = 15): Promise<boolean> => {
    for (let i = 0; i < maxAttempts; i++) {
      try {
        const taskData = await getAudioTaskStatus(taskId);
        const state = taskData?.state || taskData?.status;
        if (state === 'COMPLETED' || state === 'completed') {
          return true;
        }
        if (state === 'FAILED' || state === 'failed') {
          return false;
        }
      } catch (e) {}
      await new Promise((resolve) => setTimeout(resolve, 2000)); // Đợi 2s mỗi lần kiểm tra
    }
    return false;
  };

  const startPlayback = async (poiId: string): Promise<void> => {
    if (playbackRequestRef.current) {
      console.warn('[Audio] Đang có yêu cầu phát audio khác. Bỏ qua:', poiId);
      return;
    }

    playbackRequestRef.current = true;
    setIsPlaybackBusy(true);

    const targetLang = language;
    let playbackSucceeded = false;

    setPlayingPOIId(poiId);
    setShowMiniPlayer(true);
    setPlayerProgress(0);

    try {
      const selected = pois.find((item) => item.id === poiId);
      const selectedAudio = selected?.audioUrls?.[targetLang] || selected?.audioUrls?.en;

      if (selectedAudio?.startsWith('file://')) {
        if (await playAudioUrl(selectedAudio)) {
          playbackSucceeded = true;
          return;
        }
      }

      // BƯỚC 1: Ưu tiên audio đã tải về thiết bị.
      try {
        const localAudioUri = await findOfflineAudioUri(poiId, targetLang);

        if (localAudioUri) {
          console.log(`[OfflineAudio] Phát audio local: ${localAudioUri}`);

          if (await playAudioUrl(localAudioUri)) {
            playbackSucceeded = true;
            return;
          }

          console.warn('[OfflineAudio] Phát audio local thất bại.');
        } else {
          console.log(`[OfflineAudio] Không tìm thấy audio local cho ${poiId}/${targetLang}`);
        }
      } catch (error) {
        console.warn('[OfflineAudio] Lỗi đọc audio local:', error);
      }

      // BƯỚC 2: Fallback sang Backend.
      const primaryAudioUrl = getAudioFileUrl(poiId, targetLang);

      console.log(`[Audio] Thử phát URL trực tiếp: ${primaryAudioUrl}`);

      if (await playAudioUrl(primaryAudioUrl)) {
        playbackSucceeded = true;
        return;
      }

      // BƯỚC 3: Yêu cầu backend tổng hợp audio.
      console.log(`[Audio Fallback] Chưa có sẵn file [${targetLang}]. Đang gọi API synthesize...`);

      try {
        const response = await requestSynthesizeAudio(poiId, targetLang);

        if (response.status === 'ready') {
          const readyUrl = resolvedAudioUrl(response.audio_url) || primaryAudioUrl;

          if (await playAudioUrl(readyUrl)) {
            playbackSucceeded = true;
            return;
          }
        } else if (response.status === 'queued' && response.task_id) {
          console.log(`[Audio Fallback] Đã xếp hàng task: ${response.task_id}. Đang chờ render...`);

          const isCompleted = await waitForTaskCompletion(response.task_id);

          if (isCompleted && (await playAudioUrl(primaryAudioUrl))) {
            playbackSucceeded = true;
            return;
          }
        }
      } catch (error) {
        console.warn('[Audio Fallback] Lỗi khi gọi synthesize hoặc chờ task:', error);
      }

      // BƯỚC 4: Fallback sang tiếng Anh.
      if (targetLang !== 'en') {
        console.log('[Audio Fallback] Đang chuyển sang audio tiếng Anh...');

        const fallbackEnUrl = getAudioFileUrl(poiId, 'en');

        if (await playAudioUrl(fallbackEnUrl)) {
          playbackSucceeded = true;
          return;
        }
      }

      // BƯỚC 5: Fallback cuối cùng sang Offline Resource.
      try {
        const offline = (await loadOfflinePOIs()).find((item) => item.id === poiId);

        const offlineAudio = offline?.audioUrls?.[targetLang] || offline?.audioUrls?.en;

        if (offlineAudio && (await playAudioUrl(offlineAudio))) {
          playbackSucceeded = true;
          return;
        }
      } catch (error) {
        console.warn('[OfflineResource] Lỗi đọc audio:', error);
      }

      // Không tìm được audio phù hợp.
      Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
    } catch (error) {
      console.warn('[Audio] Lỗi không mong đợi khi phát audio:', error);

      Alert.alert(i18n.t('detail.audioNarration'), i18n.t('detail.noAudio'));
    } finally {
      // Nếu phát thất bại, giải phóng trạng thái POI đang phát.
      if (!playbackSucceeded) {
        setPlayingPOIId((currentId) => (currentId === poiId ? null : currentId));
        setIsPlaying(false);
        setIsPlaybackBusy(false);
        setPlayerProgress(0);
        setShowMiniPlayer(false);
      }

      // Luôn giải phóng khóa, kể cả khi return hoặc xảy ra lỗi.
      playbackRequestRef.current = false;
    }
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
    if (audioPlayerRef.current) {
      audioPlayerRef.current.pause();
      audioPlayerRef.current.remove();
      audioPlayerRef.current = null;
    }
    setPlayingPOIId(null);
    setIsPlaying(false);
    setIsPlaybackBusy(false);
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
            const demoPois: POI[] = POIS.map((item) => ({
              ...item,
              geofence_radius_m: triggerRadius,
            }));
            setPoiList(demoPois);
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
