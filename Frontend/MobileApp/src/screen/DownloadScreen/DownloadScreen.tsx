import { IconDownload, IconFlash, IconTrash, IconWifi } from '@/components/Icons';
import { useApp } from '@/store/AppContext';
import {
  fetchOfflineManifest,
  fetchOfflineZones,
  downloadOfflinePack,
  getOfflinePackMetadata,
  removeOfflinePack,
  type OfflinePackManifest,
  type OfflinePackMetadata,
  type OfflineZone,
  type OfflineDownloadProgress,
} from '@/services/offlinePackService';
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getNetworkStateAsync, NetworkStateType } from 'expo-network';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';

function sizeLabel(size: number) {
  return `${(size / 1024 / 1024).toFixed(2)} MB`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Không thể tải dữ liệu Offline Pack.';
}

export default function DownloadScreen() {
  const { t } = useTranslation();
  const { wifiOnly, reloadPOIs } = useApp();

  const [installedPacks, setInstalledPacks] = useState<Record<string, OfflinePackMetadata>>({});
  const [loadError, setLoadError] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [zones, setZones] = useState<OfflineZone[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState('');
  const [languages, setLanguages] = useState(['vi']);
  const [manifest, setManifest] = useState<OfflinePackManifest | null>(null);
  const [loadingZones, setLoadingZones] = useState(true);
  const [error, setError] = useState('');
  const [errorKey, setErrorKey] = useState('');
  const [progress, setProgress] = useState<Record<string, OfflineDownloadProgress>>({});
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  useEffect(() => {
    let active = true;
    getOfflinePackMetadata()
      .then((items) => {
        if (active) {
          setInstalledPacks(items);
          setLoadError(false);
        }
      })
      .catch(() => {
        if (active) setLoadError(true);
      });
    return () => {
      active = false;
    };
  }, [refresh]);
  const selectionKey = `${selectedZoneId}:${languages.join(',')}`;
  const manifestMatchesSelection =
    manifest?.zone_id === selectedZoneId &&
    manifest.language_shards.length === languages.length &&
    manifest.language_shards.every((shard) => languages.includes(shard.language_code));
  const loadingManifest = Boolean(
    selectedZoneId && languages.length > 0 && !manifestMatchesSelection && errorKey !== selectionKey
  );
  const selectedZone = zones.find((zone) => zone.zone_id === selectedZoneId);
  const selectableLanguages = selectedZone?.available_languages ?? [];

  useEffect(() => {
    let active = true;
    fetchOfflineZones()
      .then((result) => {
        if (!active) return;
        setZones(result);
        const available = result[0]?.available_languages ?? [];
        if (available.length)
          setLanguages((current) =>
            current.every((language) => available.includes(language))
              ? current
              : [available.includes('vi') ? 'vi' : available[0]]
          );
        setSelectedZoneId((current) => current || result[0]?.zone_id || '');
        setError('');
      })
      .catch((reason: unknown) => {
        if (active) setError(errorMessage(reason));
      })
      .finally(() => {
        if (active) setLoadingZones(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedZoneId || languages.length === 0) {
      return;
    }
    let active = true;
    fetchOfflineManifest(selectedZoneId, languages)
      .then((result) => {
        if (!active) return;
        setManifest(result);
        setError('');
        setErrorKey('');
      })
      .catch((reason: unknown) => {
        if (active) {
          setManifest(null);
          setError(errorMessage(reason));
          setErrorKey(selectionKey);
        }
      });

    return () => {
      active = false;
    };
  }, [languages, selectedZoneId, selectionKey]);

  function removePack(pack: OfflinePackMetadata, zoneName: string) {
    Alert.alert(t('offline.removeTitle'), zoneName, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('common.confirm'),
        style: 'destructive',
        onPress: () => {
          void removeOfflinePack(pack.zone_id)
            .then(() => {
              reloadPOIs();
              setRefresh((value) => value + 1);
            })
            .catch(() => Alert.alert(t('download.title'), t('offline.failed')));
        },
      },
    ]);
  }
  const toggleLanguage = (language: string) => {
    setLanguages((current) =>
      current.includes(language)
        ? current.length === 1
          ? current
          : current.filter((item) => item !== language)
        : current.length >= 3
          ? current
          : [...current, language]
    );
  };

  const startDownload = async () => {
    if (!manifest || downloading) return;
    setDownloading(true);
    setDownloadError('');
    setProgress({});
    try {
      if (wifiOnly && (await getNetworkStateAsync()).type !== NetworkStateType.WIFI) {
        throw new Error('OFFLINE_WIFI_REQUIRED');
      }
      const saved = await downloadOfflinePack(manifest, languages, (part, value) => {
        setProgress((current) => ({ ...current, [part]: value }));
      });
      setInstalledPacks((current) => ({ ...current, [saved.zone_id]: saved }));
      reloadPOIs();
    } catch (reason: unknown) {
      setDownloadError(errorMessage(reason));
    } finally {
      setDownloading(false);
    }
  };

  const installed = Object.values(installedPacks);
  const offlineResourceBytes = installed.reduce(
    (total, item) =>
      total +
      item.common.size_bytes +
      Object.values(item.languages).reduce((sum, shard) => sum + shard.size_bytes, 0),
    0
  );
  return (
    <View className="flex-1 bg-slate-50 dark:bg-slate-950">
      <ScrollView showsVerticalScrollIndicator={false} contentContainerClassName="pb-6">
        <View className="border-b border-slate-100 bg-white px-4 pb-4 pt-3 dark:bg-slate-900 dark:border-slate-800">
          <Text className="text-[20px] font-extrabold text-slate-900 dark:text-slate-100">
            {t('download.title')}
          </Text>
          <View className="mt-3 flex-row items-center rounded-2xl bg-teal-50 px-4 py-3 dark:bg-teal-950">
            <View className="mr-3 h-10 w-10 items-center justify-center rounded-xl bg-teal-100 dark:bg-teal-900">
              <IconDownload size={20} color="#0d9488" />
            </View>
            <View className="flex-1">
              <Text className="text-[13px] font-bold text-teal-700 dark:text-teal-300">
                Offline Pack
              </Text>
              <Text className="mt-0.5 text-[11px] text-teal-600 dark:text-teal-400">
                Chọn Zone và ngôn ngữ để xem manifest từ máy chủ.
              </Text>
            </View>
            <Pressable className="flex-row items-center rounded-full bg-teal-500 px-4 py-2">
              <IconWifi size={14} color="#FFFFFF" />
              <Text className="ml-1.5 text-[12px] font-bold text-white">Wi-Fi</Text>
            </Pressable>
          </View>

          <View className="mt-2.5 flex-row items-center justify-center">
            <IconFlash size={12} color="#f97316" />
            <Text className="ml-1.5 text-[11px] text-slate-400">{t('download.wifiOnly')}</Text>
          </View>
        </View>

        <View className="px-4 pt-4">
          {error && errorKey === selectionKey ? (
            <View className="rounded-2xl border border-red-200 bg-red-50 p-4 dark:bg-red-950 dark:border-red-900">
              <Text className="font-semibold text-red-700 dark:text-red-300">
                Không thể tải Offline Pack
              </Text>
              <Text className="mt-1 text-[12px] text-red-600 dark:text-red-400">{error}</Text>
            </View>
          ) : null}
          {downloadError ? (
            <View className="rounded-2xl border border-red-200 bg-red-50 p-4 dark:bg-red-950 dark:border-red-900">
              <Text className="font-semibold text-red-700 dark:text-red-300">
                Download thất bại
              </Text>
              <Text className="mt-1 text-[12px] text-red-600 dark:text-red-400">
                {downloadError}
              </Text>
            </View>
          ) : null}

          <Text className="mb-2 mt-4 text-[12px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Khu vực
          </Text>
          {loadingZones ? (
            <ActivityIndicator color="#0d9488" />
          ) : zones.length === 0 ? (
            <Text className="rounded-2xl bg-white p-4 text-slate-500 dark:bg-slate-900 dark:text-slate-400">
              Chưa có Zone khả dụng cho Offline Pack.
            </Text>
          ) : (
            zones.map((zone) => (
              <Pressable
                key={zone.zone_id}
                onPress={() => {
                  setSelectedZoneId(zone.zone_id);
                  const available = zone.available_languages ?? [];
                  if (
                    available.length &&
                    languages.some((language) => !available.includes(language))
                  ) {
                    setLanguages([available.includes('vi') ? 'vi' : available[0]]);
                  }
                }}
                className={`mb-2 rounded-2xl border p-4 ${
                  selectedZoneId === zone.zone_id
                    ? 'border-teal-500 bg-teal-50 dark:bg-teal-950'
                    : 'border-slate-200 bg-white dark:bg-slate-900 dark:border-slate-700'
                }`}
              >
                <Text className="font-bold text-slate-800 dark:text-slate-100">{zone.name}</Text>
                <Text className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  {zone.zone_id}
                </Text>
              </Pressable>
            ))
          )}

          <Text className="mb-2 mt-4 text-[12px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Ngôn ngữ
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {selectableLanguages.map((language) => (
              <Pressable
                key={language}
                onPress={() => toggleLanguage(language)}
                className={`rounded-full border px-4 py-2 ${
                  languages.includes(language)
                    ? 'border-teal-500 bg-teal-500'
                    : 'border-slate-200 bg-white dark:bg-slate-900 dark:border-slate-700'
                }`}
              >
                <Text
                  className={`text-[12px] font-semibold ${
                    languages.includes(language)
                      ? 'text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {language.toUpperCase()}
                </Text>
              </Pressable>
            ))}
          </View>
          {selectedZone && !selectableLanguages.length ? (
            <Text className="mt-2 text-xs text-orange-700 dark:text-orange-300">
              Zone này chưa có language shard đã build và sẵn sàng.
            </Text>
          ) : null}
          {languages.length >= 3 ? (
            <Text className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              Tối đa 3 ngôn ngữ trong một lần đồng bộ.
            </Text>
          ) : null}

          {loadingManifest ? (
            <ActivityIndicator className="mt-6" color="#0d9488" />
          ) : manifest && manifestMatchesSelection ? (
            <View className="mt-6 rounded-2xl border border-slate-200 bg-white p-4 dark:bg-slate-900 dark:border-slate-700">
              <Text className="font-bold text-slate-800 dark:text-slate-100">
                Release v{manifest.version}
              </Text>
              <Text className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {manifest.release_id}
              </Text>
              <Text className="mt-4 font-semibold text-slate-700 dark:text-slate-200">
                Common Pack
              </Text>
              <Text className="mt-1 text-[12px] text-slate-500 dark:text-slate-400">
                {sizeLabel(manifest.common_pack.size_bytes)}
              </Text>
              {manifest.language_shards.map((shard) => (
                <View
                  key={shard.language_code}
                  className="mt-3 border-t border-slate-100 pt-3 dark:border-slate-800"
                >
                  <Text className="font-semibold text-slate-700 dark:text-slate-200">
                    {shard.language_code.toUpperCase()} Shard
                  </Text>
                  <Text className="mt-1 text-[12px] text-slate-500 dark:text-slate-400">
                    {sizeLabel(shard.size_bytes)}
                  </Text>
                </View>
              ))}
              <Pressable
                onPress={startDownload}
                disabled={downloading}
                className={`mt-5 items-center rounded-xl px-4 py-3 ${
                  downloading ? 'bg-slate-300 dark:bg-slate-700' : 'bg-teal-500'
                }`}
              >
                <Text className="font-bold text-white">
                  {downloading ? 'Đang tải...' : 'Tải Offline Pack'}
                </Text>
              </Pressable>
              {Object.entries(progress).map(([part, value]) => (
                <View key={part} className="mt-3">
                  <View className="flex-row justify-between">
                    <Text className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {part === 'common' ? 'Common' : part.toUpperCase()}
                    </Text>
                    <Text className="text-[11px] text-slate-500 dark:text-slate-400">
                      {Math.round(value.progress * 100)}%
                    </Text>
                  </View>
                  <View className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <View
                      className="h-full bg-teal-500"
                      style={{ width: `${Math.round(value.progress * 100)}%` }}
                    />
                  </View>
                </View>
              ))}
              {installedPacks[manifest.zone_id]?.release_id === manifest.release_id &&
              installedPacks[manifest.zone_id].status === 'ready' ? (
                <Text className="mt-4 text-[12px] font-semibold text-teal-700 dark:text-teal-300">
                  Đã lưu Offline Pack v{installedPacks[manifest.zone_id].version}
                </Text>
              ) : installedPacks[manifest.zone_id]?.release_id === manifest.release_id ? (
                <Text className="mt-4 text-[12px] font-semibold text-amber-700 dark:text-amber-300">
                  Common Pack đã lưu; một hoặc nhiều Language Shard chưa hoàn tất.
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>

        <View className="mx-4 mt-6 rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900">
          <Text className="text-base font-extrabold text-slate-900 dark:text-slate-100">
            {t('offline.published')}
          </Text>

          <Text className="mt-2 text-sm text-teal-700 dark:text-teal-300">
            {t('offline.saved', {
              count: installed.length,
              size: (offlineResourceBytes / 1024 / 1024).toFixed(2),
            })}
          </Text>

          <Text className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            {t('offline.explanation')}
          </Text>

          <Pressable
            onPress={() => setRefresh((value) => value + 1)}
            disabled={downloading}
            accessibilityRole="button"
          >
            <Text className="mt-3 font-semibold text-teal-700 dark:text-teal-300">
              {t('offline.refresh')}
            </Text>
          </Pressable>
        </View>

        {Platform.OS === 'web' ? (
          <Text className="mx-4 mt-3 text-sm text-orange-800 dark:text-orange-300">
            {t('offline.nativeOnly')}
          </Text>
        ) : null}

        {loadError ? (
          <Text className="mx-4 mt-3 text-sm text-orange-800 dark:text-orange-300">
            {t('connection.unavailable')}
          </Text>
        ) : null}

        <View className="px-4">
          <Text className="mb-3 mt-4 text-sm font-bold uppercase text-slate-600 dark:text-slate-300">
            {t('offline.published')}
          </Text>
          {!installed.length && (
            <Text className="text-sm text-slate-500 dark:text-slate-400">{t('offline.empty')}</Text>
          )}
          {installed.map((pack) => {
            const zoneName =
              zones.find((item) => item.zone_id === pack.zone_id)?.name || pack.zone_id;
            const shardBytes = Object.values(pack.languages).reduce(
              (sum, shard) => sum + shard.size_bytes,
              0
            );
            return (
              <View
                key={pack.zone_id}
                className="mb-3 flex-row items-center justify-between rounded-2xl border border-teal-200 bg-teal-50 p-4 dark:border-teal-900 dark:bg-teal-950"
              >
                <View className="flex-1">
                  <Text className="font-bold text-slate-800 dark:text-slate-100">
                    {zoneName} · v{pack.version}
                  </Text>
                  <Text className="mt-1 text-sm text-teal-700 dark:text-teal-300">
                    {Object.keys(pack.languages)
                      .map((code) => code.toUpperCase())
                      .join(', ')}{' '}
                    · {sizeLabel(pack.common.size_bytes + shardBytes)}
                  </Text>
                  <Text className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {pack.status === 'ready' ? t('offline.ready') : 'Có shard chưa hoàn tất'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => removePack(pack, zoneName)}
                  accessibilityLabel={t('offline.removeTitle')}
                  accessibilityRole="button"
                  className="p-3"
                >
                  <IconTrash size={20} color="#dc2626" />
                </Pressable>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
