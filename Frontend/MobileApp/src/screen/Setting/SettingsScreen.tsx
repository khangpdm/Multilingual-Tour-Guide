import GpsSettings from '@/screen/Setting/components/GpsSettings';
import LanguageSettings from '@/screen/Setting/components/LanguageSettings';
import OfflineSettings from '@/screen/Setting/components/OfflineSettings';
import SettingSectionTitle from '@/screen/Setting/components/SettingSectionTitle';
import VoiceSettings from '@/screen/Setting/components/VoiceSettings';
import ThemeSettings from '@/screen/Setting/components/ThemeSettings';
import { useApp } from '@/store/AppContext';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text } from 'react-native';

export default function SettingsScreen() {
  const { t } = useTranslation();
  const {
    language,
    setLanguage,
    autoPlay,
    setAutoPlay,
    wifiOnly,
    setWifiOnly,
    speechRate,
    setSpeechRate,
    gpsPermissionStatus,
    requestGpsPermission,
    themePreference,
    setThemePreference,
  } = useApp();

  return (
    <ScrollView
      contentContainerClassName="px-4 pb-7 pt-3"
      showsVerticalScrollIndicator={false}
      className="flex-1 bg-[#f7f9fb] dark:bg-[#0f172a]"
    >
      <Text className="mb-[18px] text-[20px] font-bold text-[#102d4f] dark:text-white">
        {t('settings.title')}
      </Text>

      <SettingSectionTitle>{t('settings.language').toLocaleUpperCase()}</SettingSectionTitle>
      <LanguageSettings language={language} onLanguageChange={setLanguage} />

      <SettingSectionTitle withTopSpacing>
        {t('settings.theme').toLocaleUpperCase()}
      </SettingSectionTitle>
      <ThemeSettings themePreference={themePreference} onThemeChange={setThemePreference} />

      <SettingSectionTitle withTopSpacing>
        {t('settings.gpsAutoplay').toLocaleUpperCase()}
      </SettingSectionTitle>
      <GpsSettings
        autoPlay={autoPlay}
        onAutoPlayChange={setAutoPlay}
        gpsPermissionStatus={gpsPermissionStatus}
        onRequestGpsPermission={requestGpsPermission}
      />

      <SettingSectionTitle>{t('settings.voice').toLocaleUpperCase()}</SettingSectionTitle>
      <VoiceSettings speechRate={speechRate} onSpeechRateChange={setSpeechRate} />

      <SettingSectionTitle>{t('settings.offline').toLocaleUpperCase()}</SettingSectionTitle>
      <OfflineSettings wifiOnly={wifiOnly} onWifiOnlyChange={setWifiOnly} />
    </ScrollView>
  );
}
