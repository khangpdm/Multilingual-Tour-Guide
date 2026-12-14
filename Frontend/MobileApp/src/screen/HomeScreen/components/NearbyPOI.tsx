import { IconMapPin } from '@/components/Icons';
import { formatDistance, haversineDistance } from '@/data/pois';
import { POI } from '@/services/poiService';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Image, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { getImageSource } from '@/utils/imageSource';
import { useApp } from '@/store/AppContext';

interface NearbyPOIProps {
  nearbyPOIs: POI[];
  language: string;
  userLat: number;
  userLng: number;
  onSelectPOI: (poiId: string) => void;
}

export default function NearbyPOI({
  nearbyPOIs,
  language,
  userLat,
  userLng,
  onSelectPOI,
}: NearbyPOIProps) {
  const { t } = useTranslation();
  if (nearbyPOIs.length === 0) return null;

  return (
    <View className="absolute bottom-2 left-2 right-2">
      <View className="flex-row items-center gap-2 rounded-t-xl bg-orange-500 px-3 py-1.5">
        <IconMapPin size={12} color="#FFFFFF" />
        <Text className="text-xs font-semibold text-white">
          {t('home.nearbyCount', { count: nearbyPOIs.length })}
        </Text>
      </View>

      <View className="rounded-b-xl bg-white/95 p-2 dark:bg-slate-800/95">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
          className="flex-row"
        >
          {nearbyPOIs.map((p) => {
            const poiName =
              typeof p.name === 'object' ? p.name[language as keyof typeof p.name] || '' : p.name;
            const distanceStr = formatDistance(haversineDistance(userLat, userLng, p.lat, p.lng));

            return (
              <TouchableOpacity
                key={p.id}
                activeOpacity={0.8}
                onPress={() => onSelectPOI(p.id)}
                className="flex-row items-center gap-2 rounded-xl border border-orange-200 bg-orange-50 px-2 py-1.5 active:bg-orange-100 dark:border-orange-900 dark:bg-orange-950 dark:active:bg-orange-900"
              >
                <Image
                  source={getImageSource(p.coverImage)}
                  className="h-10 w-10 rounded-lg bg-gray-200 dark:bg-slate-700"
                />
                <View>
                  <Text
                    className="max-w-[100px] text-[10px] font-semibold text-gray-800 dark:text-slate-100"
                    numberOfLines={1}
                  >
                    {poiName}
                  </Text>
                  <Text className="text-[9px] font-medium text-orange-600 dark:text-orange-400">
                    {distanceStr}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </View>
  );
}
