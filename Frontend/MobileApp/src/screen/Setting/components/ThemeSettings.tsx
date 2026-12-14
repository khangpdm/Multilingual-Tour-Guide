import { IconCheck } from '@/components/Icons';
import { ThemePreference } from '@/store/AppContext';
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';

const themes: { value: ThemePreference; labelKey: string }[] = [
  { value: 'system', labelKey: 'themeSystem' },
  { value: 'light', labelKey: 'themeLight' },
  { value: 'dark', labelKey: 'themeDark' },
];

export default function ThemeSettings({
  themePreference,
  onThemeChange,
}: {
  themePreference: ThemePreference;
  onThemeChange: (theme: ThemePreference) => void;
}) {
  const { t } = useTranslation();

  return (
    <View className="rounded-2xl bg-white p-3 shadow-sm dark:bg-[#1e293b]">
      <Text className="mb-3 text-[10px] text-[#8796ad] dark:text-[#a0aec0]">
        {t('settings.themeDescription')}
      </Text>

      <View className="gap-2">
        {themes.map((theme) => {
          const selected = themePreference === theme.value;

          return (
            <Pressable
              key={theme.value}
              onPress={() => onThemeChange(theme.value)}
              className={`min-h-[42px] flex-row items-center justify-between rounded-[10px] border px-3 ${
                selected
                  ? 'border-[#0aa99d] bg-[#effcfb] dark:bg-[#123b3b]'
                  : 'border-[#edf0f4] bg-[#f8fafc] dark:border-[#334155] dark:bg-[#273449]'
              }`}
            >
              <Text
                className={`text-[12px] ${
                  selected
                    ? 'font-semibold text-[#0a827b] dark:text-[#5eead4]'
                    : 'text-[#102d4f] dark:text-[#e2e8f0]'
                }`}
              >
                {t(`settings.${theme.labelKey}`)}
              </Text>

              {selected && <IconCheck size={16} color="#0aa99d" />}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
