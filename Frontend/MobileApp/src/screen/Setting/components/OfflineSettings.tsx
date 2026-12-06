import { IconChevronRight } from '@/components/Icons';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import SettingsToggle from './SettingsToggle';
import { useTranslation } from 'react-i18next';
import { useApp } from '@/store/AppContext';

export default function OfflineSettings({
  wifiOnly,
  onWifiOnlyChange,
}: {
  wifiOnly: boolean;
  onWifiOnlyChange: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const { offlineBytes, setActiveTab } = useApp();
  return (
    <View className="rounded-2xl bg-white p-[14px] shadow-sm dark:bg-slate-800">
      <View className="flex-row items-center justify-between">
        <View>
          <Text className="text-[12px] font-semibold text-[#102d4f] dark:text-slate-100">
            {t('settings.wifiOnly')}
          </Text>
          <Text className="mt-[3px] text-[10px] text-[#8796ad] dark:text-slate-400">
            {t('settings.saveMobileData')}
          </Text>
        </View>
        <SettingsToggle value={wifiOnly} onChange={onWifiOnlyChange} />
      </View>
      <View className="mt-[14px] border-t border-[#f0f2f5] pt-[14px] dark:border-slate-700">
        <View className="flex-row items-center justify-between">
          <Text className="text-[12px] text-[#102d4f] dark:text-slate-200">
            {t('settings.downloadedStorage')}
          </Text>
          <Text className="text-[12px] text-[#102d4f] dark:text-slate-200">
            {(offlineBytes / 1024 / 1024).toFixed(2)} MB
          </Text>
        </View>
        <Pressable
          onPress={() => setActiveTab('download')}
          className="mt-4 flex-row items-center justify-between"
        >
          <Text className="text-[12px] font-semibold text-[#0aa99d] dark:text-teal-400">
            {t('settings.manageOffline')}
          </Text>
          <IconChevronRight color="#0aa99d" size={16} />
        </Pressable>
      </View>
    </View>
  );
}
