import { IconClose, IconPlay } from '@/components/Icons';
import {
  CATEGORY_COLORS,
  CATEGORY_LABEL_KEYS,
  formatDistance,
  haversineDistance,
} from '@/data/pois';
import { POI } from '@/services/poiService';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { getImageSource } from '@/utils/imageSource';

interface PreviewPOIProps {
  selectedPOI: POI;
  language: string;
  userLat: number;
  userLng: number;
  onClose: () => void;
  onStartPlayback: (poiId: string) => void;
  onOpenPOI: (poiId: string) => void;
}

export default function PreviewPOI({
  selectedPOI,
  language,
  userLat,
  userLng,
  onClose,
  onStartPlayback,
  onOpenPOI,
}: PreviewPOIProps) {
  const { t } = useTranslation();
  const poiName =
    typeof selectedPOI.name === 'object'
      ? selectedPOI.name[language as keyof typeof selectedPOI.name] || ''
      : selectedPOI.name;

  const distanceStr = formatDistance(
    haversineDistance(userLat, userLng, selectedPOI.lat, selectedPOI.lng)
  );

  return (
    <View className="absolute bottom-0 left-0 right-0 rounded-t-2xl border-t border-gray-100 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-800">
      <View className="items-center pb-1 pt-2.5">
        <View className="h-1 w-10 rounded-full bg-gray-300 dark:bg-slate-600" />
      </View>

      <View className="flex-row gap-3 px-4 pb-4">
        <Image
          source={getImageSource(selectedPOI.coverImage)}
          className="h-16 w-16 rounded-xl bg-gray-100 dark:bg-slate-700"
        />

        <View className="flex-1">
          <View className="flex-row items-start justify-between">
            <View className="flex-1 pr-2">
              <Text
                className="text-sm font-bold text-gray-800 dark:text-slate-100"
                numberOfLines={1}
              >
                {poiName}
              </Text>
              <View
                className="mt-1 self-start rounded-full px-2 py-0.5"
                style={{
                  backgroundColor:
                    (CATEGORY_COLORS as Record<string, string>)[selectedPOI.category] || '#0D9488',
                }}
              >
                <Text className="text-[10px] font-semibold text-white">
                  {t(
                    CATEGORY_LABEL_KEYS[selectedPOI.category as keyof typeof CATEGORY_LABEL_KEYS] ??
                      'categories.landmark'
                  )}
                </Text>
              </View>
            </View>

            <TouchableOpacity onPress={onClose} className="p-1">
              <IconClose size={16} color="#94A3B8" />
            </TouchableOpacity>
          </View>

          <Text className="mt-1 text-xs font-medium text-orange-500 dark:text-orange-400">
            {t('detail.distanceFromYou', { distance: distanceStr })}
          </Text>
        </View>
      </View>

      <View className="flex-row gap-2 px-4 pb-4">
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => onStartPlayback(selectedPOI.id)}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-xl bg-teal-600 py-2.5 active:bg-teal-700"
        >
          <IconPlay size={14} color="#FFFFFF" />
          <Text className="text-sm font-semibold text-white">{t('detail.listenNarration')}</Text>
        </TouchableOpacity>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => {
            onOpenPOI(selectedPOI.id);
            onClose();
          }}
          className="flex-1 flex-row items-center justify-center gap-2 rounded-xl border-2 border-teal-600 py-2.5 active:bg-teal-50 dark:active:bg-teal-950"
        >
          <Text className="text-sm font-semibold text-teal-600 dark:text-teal-400">
            {t('detail.viewDetails')}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
