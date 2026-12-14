import { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StatusBar } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';

import { useApp } from '@/store/AppContext';
import { fetchOfflinePOIs, fetchPOIByQR, qrToken } from '@/services/poiService';
import { ApiError } from '@/services/httpClient';
import { getOfflinePackMetadata } from '@/services/offlinePackService';
import { IconFlash, IconClose } from '@/components/Icons';
import { useTranslation } from 'react-i18next';
import { useRouter } from 'expo-router';
import { useTour } from '@/store/TourContext';
import { resumeTourPath } from '@/screen/TourScreen/TourEntry';

type ScanState = 'idle' | 'scanning' | 'success' | 'invalid' | 'missing';

export default function QRScanScreen() {
  const { t } = useTranslation();
  const { openPOI, language, setPoiList, activeTab, setActiveTab } = useApp();
  const router = useRouter();
  const { listen } = useTour();
  const navigation = useRef({ listen, openPOI, router });
  useEffect(() => {
    navigation.current = { listen, openPOI, router };
  }, [listen, openPOI, router]);
  const [permission, requestPermission] = useCameraPermissions();
  const [flash, setFlash] = useState(false);
  const [state, setState] = useState<ScanState>('idle');
  const [scannedLabel, setScannedLabel] = useState('');
  const [connectionError, setConnectionError] = useState(false);
  const generationRef = useRef(0);

  const lockedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      generationRef.current += 1;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const resetScanner = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    lockedRef.current = false;
    generationRef.current += 1;
    setConnectionError(false);
    setState('idle');
    setScannedLabel('');
  }, []);

  const handleBarcodeScanned = useCallback(
    async ({ data, type }: BarcodeScanningResult) => {
      if (type !== 'qr' || lockedRef.current) return;

      lockedRef.current = true;
      setState('scanning');

      const token = qrToken(data);

      if (!token) {
        setState('invalid');
        return;
      }

      const generation = ++generationRef.current;
      let poi;
      try {
        poi = await fetchPOIByQR(token, language);
      } catch (error) {
        if (generation !== generationRef.current) return;
        const notFound = error instanceof ApiError && error.status === 404;
        if (!notFound) {
          try {
            const packs = await getOfflinePackMetadata();
            const localPois = await Promise.all(
              Object.values(packs)
                .filter((pack) => pack.languages?.[language])
                .map((pack) => fetchOfflinePOIs(pack.zone_id, language))
            );
            poi = localPois.flat().find((item) => item.qrCode === token);
          } catch {}
        }
        if (!poi) {
          setConnectionError(!notFound);
          setState('missing');
          return;
        }
      }
      if (generation !== generationRef.current) return;
      setPoiList((current) => [...current.filter((item) => item.id !== poi.id), poi]);
      setScannedLabel(
        typeof poi.name === 'string' ? poi.name : poi.name[language] || poi.name.en || ''
      );
      setState('success');

      timerRef.current = setTimeout(() => {
        const actions = navigation.current;
        if (actions.listen('qr', poi.id)) {
          setActiveTab('home');
          actions.router.push(resumeTourPath);
        } else actions.openPOI(poi.id);
        timerRef.current = null;
        lockedRef.current = false;
        setState('idle');
        setScannedLabel('');
      }, 700);
    },
    [language, setPoiList, setActiveTab]
  );

  if (activeTab !== 'scan') return null;

  if (!permission) {
    return (
      <View className="flex-1 items-center justify-center bg-white px-6 dark:bg-gray-950">
        <Text className="text-center text-sm text-gray-800 dark:text-white">
          {t('qr.checkingPermission')}
        </Text>
      </View>
    );
  }

  if (!permission.granted) {
    return (
      <View className="flex-1 items-center justify-center bg-white px-7 dark:bg-gray-950">
        <Text className="mb-3 text-center text-xl font-bold text-gray-900 dark:text-white">
          {t('qr.permissionTitle')}
        </Text>

        <Text className="mb-6 text-center text-sm leading-6 text-gray-600 dark:text-gray-300">
          {t('qr.permissionDescription')}
        </Text>

        <Pressable
          onPress={requestPermission}
          className="rounded-xl bg-teal-600 px-6 py-3 active:bg-teal-700"
        >
          <Text className="font-bold text-white">{t('qr.grantPermission')}</Text>
        </Pressable>
      </View>
    );
  }

  const isError = state === 'invalid' || state === 'missing';

  const statusMessage: Record<ScanState, string> = {
    idle: t('qr.status.idle'),
    scanning: t('qr.status.scanning'),
    success: t('qr.status.success'),
    invalid: t('qr.status.invalid'),
    missing: connectionError
      ? t('connection.unavailable', {
          defaultValue: 'Không kết nối được backend. Kiểm tra địa chỉ API và kết nối mạng.',
        })
      : t('qr.status.missing'),
  };

  const frameColor =
    state === 'success' ? 'border-green-500' : isError ? 'border-red-500' : 'border-teal-500';

  const corners = [
    {
      position: 'left-0 top-0',
      border: 'border-l-4 border-t-4 rounded-tl',
    },
    {
      position: 'right-0 top-0',
      border: 'border-r-4 border-t-4 rounded-tr',
    },
    {
      position: 'bottom-0 left-0',
      border: 'border-b-4 border-l-4 rounded-bl',
    },
    {
      position: 'bottom-0 right-0',
      border: 'border-b-4 border-r-4 rounded-br',
    },
  ];

  return (
    <View className="flex-1 bg-black">
      <StatusBar barStyle="light-content" backgroundColor="#000000" />

      {/* Camera thật */}
      <View className="relative flex-1 overflow-hidden bg-gray-950">
        <CameraView
          style={{ flex: 1 }}
          facing="back"
          enableTorch={flash}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={
            activeTab === 'scan' && state === 'idle' ? handleBarcodeScanned : undefined
          }
        />

        {/* Lớp phủ nhẹ trên camera */}
        <View pointerEvents="none" className="absolute inset-0 bg-black/20" />

        <View className="absolute left-4 top-4 rounded-full bg-black/60 px-3 py-2">
          <Text className="text-[10px] font-bold tracking-wide text-white">
            {t('qr.title').toLocaleUpperCase()}
          </Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={flash ? t('qr.turnFlashOff') : t('qr.turnFlashOn')}
          onPress={() => setFlash((value) => !value)}
          className={`absolute right-4 top-4 h-11 w-11 items-center justify-center rounded-full ${
            flash ? 'bg-yellow-400' : 'bg-white/20'
          }`}
        >
          <IconFlash size={20} />
        </Pressable>

        {/* Khung nhận diện */}
        <View className="absolute inset-0 items-center justify-center px-6">
          <View className="relative h-56 w-56 items-center justify-center">
            {corners.map((corner, index) => (
              <View
                key={index}
                className={`absolute h-10 w-10 ${corner.position} ${corner.border} ${frameColor}`}
              />
            ))}

            {state === 'scanning' && (
              <View className="h-12 w-12 items-center justify-center rounded-full border-4 border-teal-400">
                <View className="h-6 w-6 rounded-full bg-teal-400/30" />
              </View>
            )}

            {state === 'success' && (
              <View className="h-14 w-14 items-center justify-center rounded-full bg-green-500">
                <Text className="text-3xl font-bold text-white">✓</Text>
              </View>
            )}

            {isError && (
              <View className="h-14 w-14 items-center justify-center rounded-full bg-red-500">
                <Text className="text-3xl font-bold text-white">!</Text>
              </View>
            )}
          </View>

          <Text
            className={`mt-5 px-5 text-center text-sm leading-6 ${
              state === 'success'
                ? 'font-semibold text-green-300'
                : isError
                  ? 'text-red-300'
                  : 'text-white'
            }`}
          >
            {statusMessage[state]}
          </Text>

          {state === 'success' && (
            <Text className="mt-2 text-center text-sm text-white">{scannedLabel}</Text>
          )}

          {isError && (
            <Pressable
              onPress={resetScanner}
              className="mt-4 flex-row items-center gap-2 rounded-full bg-white/15 px-5 py-3"
            >
              <IconClose size={16} />
              <Text className="font-semibold text-white">{t('qr.retry')}</Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Hướng dẫn */}
      <View className="bg-white px-5 pb-7 pt-5 dark:bg-gray-900">
        <Text className="mb-3 text-xs font-bold tracking-widest text-gray-500 dark:text-gray-400">
          {t('qr.instructions').toLocaleUpperCase()}
        </Text>

        <View className="mb-4 flex-row items-start gap-3">
          <View className="h-7 w-7 items-center justify-center rounded-full bg-teal-900">
            <Text className="text-sm font-bold text-teal-300">1</Text>
          </View>
          <View className="flex-1">
            <Text className="mb-1 text-sm font-semibold text-gray-900 dark:text-white">
              {t('qr.step1Title')}
            </Text>
            <Text className="text-xs leading-5 text-gray-600 dark:text-gray-400">
              {t('qr.step1Description')}
            </Text>
          </View>
        </View>

        <View className="flex-row items-start gap-3">
          <View className="h-7 w-7 items-center justify-center rounded-full bg-teal-900">
            <Text className="text-sm font-bold text-teal-300">2</Text>
          </View>
          <View className="flex-1">
            <Text className="mb-1 text-sm font-semibold text-white">{t('qr.step2Title')}</Text>
            <Text className="text-xs leading-5 text-gray-400">{t('qr.step2Description')}</Text>
          </View>
        </View>
      </View>
    </View>
  );
}
