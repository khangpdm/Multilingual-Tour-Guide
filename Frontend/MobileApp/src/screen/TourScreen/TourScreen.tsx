import { formatDistance } from '@/data/pois';
import { httpGet } from '@/services/httpClient';
import { fetchOfflineReleases, installOffline } from '@/services/offlineService';
import { fetchPOIs, type POI } from '@/services/poiService';
import { loadTourCatalog } from '@/services/tourService';
import { useApp } from '@/store/AppContext';
import { nextStop, useTour } from '@/store/TourContext';
import type { PublishedTour } from '@/types/tour';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { requestForegroundPermissionsAsync } from 'expo-location';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Download,
  Footprints,
  Headphones,
  MapPin,
  Navigation,
  Pause,
  Play,
  QrCode,
} from 'lucide-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { poiLabel } from './TourEntry';
import { useTourCopy } from './tourCopy';
import { useTourLocation } from './useTourLocation';

const ink = '#133c35';
const lime = '#d6f49c';
type Catalog = Awaited<ReturnType<typeof loadTourCatalog>>;

function Button({
  label,
  onPress,
  icon,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  icon?: ReactNode;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`min-h-[52px] flex-row items-center justify-center gap-2 rounded-2xl px-3 py-3 active:opacity-75 ${primary ? 'bg-[#d6f49c]' : 'border border-[#d7e2dc] bg-white'} ${disabled ? 'opacity-50' : ''}`}
    >
      {icon}
      <Text className="shrink text-center text-[15px] font-bold text-[#133c35]">{label}</Text>
    </Pressable>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <Text
      accessibilityRole="alert"
      className="rounded-xl bg-amber-50 px-4 py-3 leading-5 text-amber-950"
    >
      {children}
    </Text>
  );
}

function Hero({
  title,
  zone,
  subtitle,
  image,
}: {
  title: string;
  zone: string;
  subtitle?: string;
  image?: string;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  return (
    <View className="overflow-hidden rounded-[28px] bg-[#133c35]">
      {image && failedImage !== image ? (
        <Image
          source={{ uri: image }}
          onError={() => setFailedImage(image)}
          resizeMode="cover"
          className="h-48 w-full"
        />
      ) : (
        <View className="h-32 justify-center overflow-hidden bg-[#28554a] pl-7">
          <View className="absolute -right-9 -top-16 h-60 w-60 rounded-full border border-[#5b7d62]" />
          <View className="absolute -right-3 -top-10 h-48 w-48 rounded-full border border-[#5b7d62]" />
          <Footprints color={lime} size={42} strokeWidth={1.5} />
        </View>
      )}
      <View className="gap-2 px-5 pb-5 pt-4">
        <Text className="text-sm font-bold text-[#d6f49c]">{zone}</Text>
        <Text
          accessibilityRole="header"
          className="text-[30px] font-extrabold leading-9 text-white"
        >
          {title}
        </Text>
        {!!subtitle && <Text className="text-sm leading-5 text-[#c7dfd5]">{subtitle}</Text>}
      </View>
    </View>
  );
}

function StopList({
  stops,
  current,
  outcomes = {},
  notes = {},
  replay,
}: {
  stops: POI[];
  current?: string;
  outcomes?: Record<string, string>;
  notes?: Record<string, string>;
  replay?: (id: string) => void;
}) {
  const { language, playingPOIId, isPlaying } = useApp();
  const t = useTourCopy();
  return (
    <View className="gap-2">
      <Text accessibilityRole="header" className="mb-1 text-xl font-extrabold text-[#133c35]">
        {t('itinerary')}
      </Text>
      {stops.map((stop, index) => (
        <View
          key={stop.id}
          className={`min-h-[66px] flex-row items-center gap-3 rounded-2xl border px-3 py-2.5 ${current === stop.id ? 'border-[#99b477] bg-[#eff7e1]' : 'border-[#e0e8e2] bg-white'}`}
        >
          <View
            className={`h-9 w-9 items-center justify-center rounded-full ${current === stop.id ? 'bg-[#d6f49c]' : 'bg-[#edf3ef]'}`}
          >
            {outcomes[stop.id] === 'heard' ? (
              <Check size={18} color={ink} />
            ) : (
              <Text className="font-bold text-[#133c35]">{index + 1}</Text>
            )}
          </View>
          <View className="flex-1">
            <Text className="text-[15px] font-bold text-[#133c35]">
              {poiLabel(stop.name, language) || t('stop', { number: index + 1 })}
            </Text>
            {!!notes[stop.id] && (
              <Text className="mt-1 text-sm leading-5 text-[#52665e]">{notes[stop.id]}</Text>
            )}
            {!!outcomes[stop.id] && (
              <Text className="mt-0.5 text-xs text-[#52665e]">
                {t(outcomes[stop.id] === 'heard' ? 'heard' : 'skipped')}
              </Text>
            )}
          </View>
          {replay && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${t('replay')} ${poiLabel(stop.name, language)}`}
              onPress={() => replay(stop.id)}
              className="h-11 w-11 items-center justify-center rounded-full bg-[#edf3ef]"
            >
              {isPlaying && playingPOIId === stop.id ? (
                <Pause size={19} color={ink} />
              ) : (
                <Play size={19} color={ink} />
              )}
            </Pressable>
          )}
        </View>
      ))}
    </View>
  );
}

export default function TourScreen() {
  const router = useRouter();
  const { resume } = useLocalSearchParams<{ resume?: string }>();
  const {
    language,
    pois,
    autoPlay,
    wifiOnly,
    setActiveTab,
    startPlayback,
    togglePlayback,
    playingPOIId,
    playerProgress,
  } = useApp();
  const tour = useTour();
  const t = useTourCopy();
  const [requestedView, setView] = useState<'catalog' | 'detail' | 'walk'>(
    resume ? 'walk' : 'catalog'
  );
  const view = requestedView === 'walk' && tour.ready && !tour.session ? 'catalog' : requestedView;
  const [selected, setSelected] = useState<PublishedTour>();
  const [catalog, setCatalog] = useState<Catalog>();
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [download, setDownload] = useState<number>();
  const [message, setMessage] = useState<'unavailable' | 'downloadUnavailable' | 'downloadError'>();
  const request = useRef(0);
  const startLock = useRef(false);
  const next = nextStop(tour.session);
  const location = useTourLocation(
    view === 'walk' && autoPlay,
    next,
    () => tour.listen('gps'),
    tour.leaveZone
  );

  const refresh = useCallback(async () => {
    const id = ++request.current;
    setRefreshing(true);
    const data = await loadTourCatalog();
    if (id === request.current) {
      setCatalog(data);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (view === 'catalog') void refresh();
      return () => {
        request.current += 1;
      };
    }, [refresh, view])
  );

  const tourName = (item: PublishedTour) => item.names?.[language] || item.name;
  const tourSummary = (item: PublishedTour) =>
    [
      t('stops', { count: item.poi_ids.length }),
      item.duration_minutes && t('minutes', { count: item.duration_minutes }),
    ]
      .filter(Boolean)
      .join('  ·  ');

  function packStops(data: Catalog | undefined, item: PublishedTour) {
    return data?.installed.find((pack) =>
      pack.tours?.some((entry) => entry.tour_id === item.tour_id && entry.version === item.version)
    );
  }

  function orderedStops(item: PublishedTour, points: POI[]) {
    const byId = new Map(points.map((point) => [point.id, point]));
    return item.poi_ids.flatMap((id) => {
      const point = byId.get(id);
      return point ? [point] : [];
    });
  }

  function preview(item: PublishedTour) {
    return orderedStops(item, [...pois, ...(packStops(catalog, item)?.pois ?? [])]);
  }

  function open(item: PublishedTour) {
    setSelected(item);
    setMessage(undefined);
    setView('detail');
  }

  async function start(item: PublishedTour) {
    if (startLock.current) return;
    startLock.current = true;
    setStarting(true);
    setMessage(undefined);
    try {
      const latest = await loadTourCatalog();
      setCatalog(latest);
      const confirmed = latest.tours.find(
        (entry) => entry.tour_id === item.tour_id && entry.version === item.version
      );
      const pack = confirmed && packStops(latest, confirmed);
      const points = pack?.pois ?? (latest.online ? await fetchPOIs().catch(() => pois) : []);
      const stops = confirmed ? orderedStops(confirmed, points) : [];
      if (!confirmed || stops.length !== confirmed.poi_ids.length) {
        setMessage('unavailable');
        return;
      }
      if (autoPlay) await requestForegroundPermissionsAsync().catch(() => undefined);
      tour.begin(confirmed, stops);
      setView('walk');
    } finally {
      setStarting(false);
      startLock.current = false;
    }
  }

  function confirmStart(item: PublishedTour) {
    if (!next) {
      void start(item);
      return;
    }
    Alert.alert(t('replaceTitle'), t('replaceBody'), [
      { text: t('cancel'), style: 'cancel' },
      {
        text: t('start'),
        onPress: () => {
          void start(item);
        },
      },
    ]);
  }

  async function getDownload(item: PublishedTour) {
    setDownload(0);
    setMessage(undefined);
    try {
      const pack = (await fetchOfflineReleases()).find((entry) => entry.zone_id === item.zone_id);
      const part =
        pack &&
        (await httpGet<{ tours?: PublishedTour[] }>(
          `/offline-packs/${encodeURIComponent(pack.id)}/manifest/common`
        ));
      if (
        !pack ||
        !part ||
        !part.tours?.some(
          (entry) => entry.tour_id === item.tour_id && entry.version === item.version
        )
      ) {
        setMessage('downloadUnavailable');
        return;
      }
      await installOffline(pack, language, wifiOnly, setDownload);
      await refresh();
    } catch {
      setMessage('downloadError');
    } finally {
      setDownload(undefined);
    }
  }

  const inWalk = view === 'walk' && !!tour.session;
  const detail = view === 'detail' ? selected : undefined;
  const current = tour.session;
  const sameSession = detail && current?.tour.tour_id === detail.tour_id;
  const resumeExisting = sameSession && !!next;
  const working = starting || download !== undefined;
  const title = inWalk && current ? tourName(current.tour) : t('catalog');
  const saved = detail && packStops(catalog, detail);
  const count = current ? Object.keys(current.outcomes).length : 0;
  const finished = inWalk && !next;
  const gpsHint =
    location.status === 'ready'
      ? location.distance === undefined || location.distance <= (next?.geofence_radius_m || 30)
        ? t('gpsReady')
        : t('gpsNear', { distance: formatDistance(location.distance) })
      : t(
          location.status === 'finding'
            ? 'gpsSearching'
            : location.status === 'unavailable'
              ? 'gpsError'
              : 'gpsManual'
        );

  return (
    <SafeAreaView className="flex-1 bg-[#f5f8f3]">
      <View className="min-h-[57px] flex-row items-center gap-3 border-b border-[#e0e8e2] px-4">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('back')}
          disabled={working}
          onPress={() => {
            if (detail) setView('catalog');
            else if (router.canGoBack()) router.back();
            else router.replace('/');
          }}
          className="h-11 w-11 items-center justify-center rounded-full bg-white active:opacity-70"
        >
          <ArrowLeft size={21} color={ink} />
        </Pressable>
        <Text className="flex-1 text-lg font-extrabold text-[#133c35]" numberOfLines={1}>
          {title}
        </Text>
        {inWalk && (
          <Pressable
            accessibilityRole="button"
            onPress={() => setView('catalog')}
            className="min-h-[44px] justify-center px-2"
          >
            <Text className="font-bold text-[#305a41]">{t('browse')}</Text>
          </Pressable>
        )}
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 24, gap: 16 }}>
        {(!tour.ready || (view === 'catalog' && refreshing && !catalog)) && (
          <ActivityIndicator color={ink} size="large" className="mt-8" />
        )}
        {tour.storageError && <Notice>{t('storageError')}</Notice>}
        {message && <Notice>{t(message)}</Notice>}

        {view === 'catalog' && catalog && (
          <>
            {!catalog.online && <Notice>{t('offline')}</Notice>}
            {catalog.tours.map((item) => {
              const first = preview(item)[0];
              return (
                <Pressable
                  key={item.tour_id}
                  accessibilityRole="button"
                  onPress={() => open(item)}
                  className="active:opacity-80"
                >
                  <Hero
                    title={tourName(item)}
                    zone={item.zone_name}
                    image={first?.coverImage}
                    subtitle={
                      first
                        ? `${tourSummary(item)}  ·  ${t('startAt', { name: poiLabel(first.name, language) })}`
                        : tourSummary(item)
                    }
                  />
                  <View className="absolute bottom-4 right-4 h-9 w-9 items-center justify-center rounded-full bg-[#d6f49c]">
                    <ChevronRight color={ink} size={21} />
                  </View>
                </Pressable>
              );
            })}
            {!catalog.tours.length && (
              <Text className="py-6 text-center text-base font-semibold text-[#52665e]">
                {t('noTours')}
              </Text>
            )}
            {!catalog.online && (
              <Button label={t('retry')} disabled={refreshing} onPress={() => void refresh()} />
            )}
          </>
        )}

        {detail && (
          <>
            <Hero
              title={tourName(detail)}
              zone={detail.zone_name}
              image={preview(detail)[0]?.coverImage}
              subtitle={tourSummary(detail)}
            />
            {!!detail.description && (
              <Text className="px-1 text-[16px] leading-6 text-[#3d574e]">
                {detail.description}
              </Text>
            )}
            <StopList stops={preview(detail)} notes={detail.stop_notes} />
            <Button
              label={
                download === undefined
                  ? t(saved ? 'downloaded' : 'download')
                  : t('downloading', { percent: download })
              }
              icon={saved ? <Check color={ink} size={19} /> : <Download color={ink} size={19} />}
              disabled={!!saved || working || catalog?.online !== true}
              onPress={() => void getDownload(detail)}
            />
          </>
        )}

        {inWalk && current && (
          <>
            <View className="gap-3 rounded-[28px] bg-[#133c35] px-5 pb-5 pt-5">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="shrink text-sm font-bold text-[#d6f49c]">
                  {t(finished ? 'finished' : tour.playing ? 'listening' : 'next')}
                </Text>
                <Text className="text-sm font-bold text-white">
                  {t('progress', { done: count, total: current.stops.length })}
                </Text>
              </View>
              <View
                accessibilityRole="progressbar"
                accessibilityValue={{ min: 0, max: current.stops.length, now: count }}
                className="h-2 overflow-hidden rounded-full bg-[#436c5e]"
              >
                <View
                  className="h-full rounded-full bg-[#d6f49c]"
                  style={{ width: `${(count / current.stops.length) * 100}%` }}
                />
              </View>
              <Text
                accessibilityRole="header"
                className="text-[29px] font-extrabold leading-9 text-white"
              >
                {next ? poiLabel(next.name, language) || t('next') : tourName(current.tour)}
              </Text>
              {next ? (
                <>
                  <Text className="text-sm leading-5 text-[#c7dfd5]">{gpsHint}</Text>
                  {(tour.playing || playingPOIId === next.id) && !tour.loading && (
                    <View className="h-1 overflow-hidden rounded-full bg-[#436c5e]">
                      <View
                        className="h-full rounded-full bg-white"
                        style={{ width: `${Math.max(0, Math.min(100, playerProgress))}%` }}
                      />
                    </View>
                  )}
                  {current.locale && current.locale !== language && (
                    <Text className="text-xs text-[#d6f49c]">
                      {t('fallback', {
                        language:
                          current.locale === 'en'
                            ? language === 'vi'
                              ? 'tiếng Anh'
                              : 'English'
                            : current.locale,
                      })}
                    </Text>
                  )}
                </>
              ) : (
                <Text className="text-sm text-[#c7dfd5]">
                  {t('heard')}{' '}
                  {Object.values(current.outcomes).filter((value) => value === 'heard').length} ·{' '}
                  {t('skipped')}{' '}
                  {Object.values(current.outcomes).filter((value) => value === 'skipped').length}
                </Text>
              )}
            </View>
            {next?.coverImage && (
              <Image
                source={{ uri: next.coverImage }}
                resizeMode="cover"
                className="h-40 w-full rounded-[22px] bg-[#e3ece4]"
              />
            )}
            {tour.audioError && next && (
              <View className="gap-2">
                <Notice>{t('audioError')}</Notice>
                <Text
                  selectable
                  className="rounded-2xl bg-white px-4 py-3 text-[15px] leading-6 text-[#133c35]"
                >
                  {poiLabel(next.ttsScript, language)}
                </Text>
              </View>
            )}
            {tour.undoId && (
              <View className="flex-row items-center justify-between gap-2 rounded-2xl bg-[#e7efd9] px-4">
                <Text className="flex-1 text-[#133c35]">{t('skippedNotice')}</Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={tour.undo}
                  className="min-h-[48px] justify-center"
                >
                  <Text className="font-bold text-[#133c35]">{t('undo')}</Text>
                </Pressable>
              </View>
            )}
            <StopList
              stops={current.stops}
              current={next?.id}
              outcomes={current.outcomes}
              notes={current.tour.stop_notes}
              replay={
                finished
                  ? (id) => {
                      if (playingPOIId === id) void togglePlayback();
                      else void startPlayback(id);
                    }
                  : undefined
              }
            />
            {next && (
              <Button
                label={t('navigation')}
                icon={<Navigation size={18} color={ink} />}
                onPress={() =>
                  void Linking.openURL(
                    `https://www.google.com/maps/dir/?api=1&destination=${next.lat},${next.lng}&travelmode=walking`
                  ).catch(() => undefined)
                }
              />
            )}
          </>
        )}
      </ScrollView>
      {detail && (
        <View className="border-t border-[#dce6dd] px-4 pb-2 pt-3">
          <Button
            primary
            disabled={working || !tour.ready}
            label={t(resumeExisting ? 'resume' : 'start')}
            icon={
              starting ? <ActivityIndicator color={ink} /> : <ArrowRight color={ink} size={20} />
            }
            onPress={() => (resumeExisting ? setView('walk') : confirmStart(detail))}
          />
        </View>
      )}
      {inWalk && next && (
        <View className="gap-2 border-t border-[#dce6dd] px-4 pb-2 pt-3">
          <Button
            primary
            disabled={tour.loading}
            label={t(
              tour.loading
                ? 'loading'
                : tour.playing
                  ? 'pause'
                  : tour.audioError
                    ? 'retry'
                    : current?.position
                      ? 'continueAudio'
                      : 'listen'
            )}
            icon={
              tour.loading ? (
                <ActivityIndicator color={ink} />
              ) : tour.playing ? (
                <Pause size={20} color={ink} />
              ) : (
                <Headphones size={20} color={ink} />
              )
            }
            onPress={() => {
              tour.listen('manual');
            }}
          />
          <View className="flex-row gap-2">
            <View className="flex-1">
              <Button
                label={t('scan')}
                icon={<QrCode color={ink} size={18} />}
                onPress={() => {
                  setActiveTab('scan');
                  router.dismissTo('/');
                }}
              />
            </View>
            <View className="flex-1">
              <Button label={t('skip')} onPress={tour.skip} />
            </View>
          </View>
        </View>
      )}
      {finished && (
        <View className="border-t border-[#dce6dd] px-4 pb-2 pt-3">
          <Button
            primary
            label={t('browse')}
            icon={<MapPin size={18} color={ink} />}
            onPress={() => setView('catalog')}
          />
        </View>
      )}
    </SafeAreaView>
  );
}
