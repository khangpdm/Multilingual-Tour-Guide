import React from 'react';
import { useTranslation } from 'react-i18next';
import { PanResponder, Text, View } from 'react-native';

const MIN_RATE = 0.5;
const MAX_RATE = 2;

export default function VoiceSettings({
  speechRate,
  onSpeechRateChange,
}: {
  speechRate: number;
  onSpeechRateChange: (rate: number) => void;
}) {
  const { t } = useTranslation();
  const [sliderWidth, setSliderWidth] = React.useState(0);

  const updateSpeechRate = (position: number) => {
    if (sliderWidth <= 0) return;

    const percentage = Math.min(1, Math.max(0, position / sliderWidth));
    const rate = MIN_RATE + percentage * (MAX_RATE - MIN_RATE);

    onSpeechRateChange(Math.round(rate * 20) / 20);
  };

  const speechRatePanResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => updateSpeechRate(event.nativeEvent.locationX),
        onPanResponderMove: (event) => updateSpeechRate(event.nativeEvent.locationX),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sliderWidth]
  );

  const ratePercentage = ((speechRate - MIN_RATE) / (MAX_RATE - MIN_RATE)) * 100;

  return (
    <View className="mb-4 rounded-2xl bg-white p-[14px] shadow-sm dark:bg-slate-800">
      <View className="flex-row items-center justify-between">
        <Text className="text-[12px] font-semibold text-[#102d4f] dark:text-slate-100">
          {t('settings.readingSpeed')}
        </Text>

        <Text className="text-[12px] font-bold text-[#0aa99d]">{speechRate.toFixed(2)}×</Text>
      </View>

      <View
        {...speechRatePanResponder.panHandlers}
        accessibilityLabel={t('settings.readingSpeed')}
        accessibilityRole="adjustable"
        onLayout={(event) => setSliderWidth(event.nativeEvent.layout.width)}
        className="mt-[6px] h-6 justify-center bg-[#b9f1ec] dark:bg-slate-600"
      >
        <View className="h-[3px] bg-[#0aa99d]" style={{ width: `${ratePercentage}%` }} />

        <View
          className="absolute top-[5px] h-[14px] w-[14px] rounded-[8px] bg-[#0aa99d]"
          style={{
            left: `${ratePercentage}%`,
            marginLeft: -7,
          }}
        />
      </View>

      <View className="mt-[7px] flex-row justify-between">
        <Text className="text-[9px] text-[#8796ad] dark:text-slate-400">0.5×</Text>
        <Text className="text-[9px] text-[#8796ad] dark:text-slate-400">2.0×</Text>
      </View>
    </View>
  );
}
