import React from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { IconClose, IconPause, IconPlay } from '@/components/Icons';
import { useApp } from '@/store/AppContext';

export default function MiniPlayer() {
  const {
    playingPOIId,
    pois,
    language,
    showMiniPlayer,
    isPlaying,
    isPlaybackBusy,
    playerProgress,
    togglePlayback,
    stopPlayback,
    openPOI,
  } = useApp();

  const { t } = useTranslation();

  if (!showMiniPlayer || !playingPOIId) {
    return null;
  }

  const currentPOI = pois.find((poi) => poi.id === playingPOIId);

  const poiName = currentPOI
    ? typeof currentPOI.name === 'string'
      ? currentPOI.name
      : (currentPOI.name?.[language] ?? currentPOI.name?.vi ?? currentPOI.name?.en ?? playingPOIId)
    : playingPOIId;

  const progress = Math.max(0, Math.min(100, playerProgress));

  return (
    <View className="border-t border-slate-200 bg-white px-3 pt-2 pb-2 dark:border-slate-700 dark:bg-slate-900">
      <View className="flex-row items-center">
        {/* POI information */}
        <Pressable
          className="flex-1 flex-row items-center"
          onPress={() => {
            if (currentPOI) {
              openPOI(currentPOI.id);
            }
          }}
          disabled={!currentPOI}
          accessibilityRole="button"
          accessibilityLabel={poiName}
        >
          {currentPOI?.coverImage ? (
            <Image
              source={{ uri: currentPOI.coverImage }}
              className="h-11 w-11 rounded-lg bg-slate-200 dark:bg-slate-700"
              resizeMode="cover"
            />
          ) : (
            <View className="h-11 w-11 items-center justify-center rounded-lg bg-teal-100 dark:bg-teal-900">
              <Text className="text-xl font-bold text-teal-700 dark:text-teal-300">♪</Text>
            </View>
          )}

          <View className="ml-3 flex-1 justify-center">
            <Text className="text-xs text-slate-500 dark:text-slate-400" numberOfLines={1}>
              {t('detail.audioNarration')}
            </Text>

            <Text
              className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-white"
              numberOfLines={1}
            >
              {poiName}
            </Text>
          </View>
        </Pressable>

        {/* Playback controls */}
        <View className="ml-2 flex-row items-center">
          <Pressable
            className="h-10 w-10 items-center justify-center"
            onPress={() => {
              void togglePlayback();
            }}
            disabled={isPlaybackBusy}
            accessibilityRole="button"
            accessibilityLabel={isPlaying ? t('pauseNarration') : t('playNarration')}
          >
            {isPlaybackBusy ? (
              <ActivityIndicator size="small" color="#0d9488" />
            ) : isPlaying ? (
              <IconPause size={21} color="#0d9488" />
            ) : (
              <IconPlay size={21} color="#0d9488" />
            )}
          </Pressable>

          <Pressable
            className="ml-1 h-10 w-10 items-center justify-center"
            onPress={() => {
              void stopPlayback();
            }}
            accessibilityRole="button"
            accessibilityLabel={t('stopNarration', {
              defaultValue: 'Stop narration',
            })}
          >
            <IconClose size={20} color="#64748b" />
          </Pressable>
        </View>
      </View>

      {/* Playback progress */}
      <View className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
        <View
          className="h-full rounded-full bg-teal-600"
          style={{ width: `${progress}%` as `${number}%` }}
        />
      </View>
    </View>
  );
}
