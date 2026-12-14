import React from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import SettingsToggle from './SettingsToggle';
import { GpsPermissionStatus } from '@/store/AppContext';

export default function GpsSettings({
  autoPlay,
  onAutoPlayChange,
  gpsPermissionStatus,
  onRequestGpsPermission,
}: {
  autoPlay: boolean;
  onAutoPlayChange: (value: boolean) => void;
  gpsPermissionStatus: GpsPermissionStatus;
  onRequestGpsPermission: () => Promise<boolean>;
}) {
  const { t } = useTranslation();

  const isGranted = gpsPermissionStatus === 'granted';

  const permissionLabel =
    gpsPermissionStatus === 'granted'
      ? 'Đã cấp quyền vị trí'
      : gpsPermissionStatus === 'denied'
        ? 'Chưa cấp quyền vị trí'
        : 'Chưa xác định quyền vị trí';

  return (
    <View className="mb-4 rounded-2xl bg-white p-[14px] shadow-sm dark:bg-slate-800">
      {/* Automatic narration */}
      <View className="flex-row items-center justify-between">
        <View className="flex-1 pr-3">
          <Text className="text-[12px] font-semibold text-[#102d4f] dark:text-slate-100">
            {t('settings.autoPlayNearby')}
          </Text>
          <Text className="mt-[3px] text-[10px] text-[#8796ad] dark:text-slate-400">
            {t('settings.autoPlayDescription')}
          </Text>
        </View>

        <SettingsToggle value={autoPlay} onChange={onAutoPlayChange} />
      </View>

      {/* GPS permission */}
      <View className="mt-4 border-t border-[#f0f2f5] pt-4 dark:border-slate-700">
        <Text className="text-[12px] font-semibold text-[#102d4f] dark:text-slate-100">
          Quyền truy cập vị trí
        </Text>

        <View className="mt-2 flex-row items-center justify-between">
          <Text
            className={`text-[11px] ${
              isGranted ? 'text-[#0aa99d] dark:text-teal-400' : 'text-[#d97706] dark:text-amber-400'
            }`}
          >
            {permissionLabel}
          </Text>

          {isGranted && (
            <Text className="text-[10px] font-semibold text-[#0aa99d] dark:text-teal-400">
              Đã bật
            </Text>
          )}
        </View>

        {!isGranted && (
          <Pressable
            onPress={() => void onRequestGpsPermission()}
            className="mt-3 h-10 items-center justify-center rounded-[10px] bg-[#0aa99d]"
          >
            <Text className="text-[11px] font-semibold text-white">Cấp quyền vị trí</Text>
          </Pressable>
        )}

        <Text className="mt-2 text-[10px] leading-4 text-[#8796ad] dark:text-slate-400">
          Ứng dụng cần quyền vị trí để phát hiện địa điểm gần bạn và tự động phát thuyết minh.
        </Text>
      </View>
    </View>
  );
}
