import { useTour, nextStop } from '@/store/TourContext';
import { useApp } from '@/store/AppContext';
import { useRouter, type Href } from 'expo-router';
import { ArrowUpRight, Footprints } from 'lucide-react-native';
import { Pressable, Text, View } from 'react-native';
import { useTourCopy } from './tourCopy';

export const toursPath = '/tours' as Href;
export const resumeTourPath = '/tours?resume=1' as Href;

export function poiLabel(value: string | Record<string, string | null>, locale: string) {
  return typeof value === 'string' ? value : value[locale] || value.en || value.vi || '';
}

export function TourEntry({ resumeOnly = false }: { resumeOnly?: boolean }) {
  const { session } = useTour();
  const { language } = useApp();
  const router = useRouter();
  const t = useTourCopy();
  const next = nextStop(session);
  if (resumeOnly && !next) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(next ? resumeTourPath : toursPath)}
      className="flex-row items-center gap-3 rounded-2xl bg-[#113b37] px-4 py-3.5 active:opacity-80"
    >
      <View className="h-11 w-11 items-center justify-center rounded-xl bg-[#28544c]">
        <Footprints color="#c9f291" size={22} />
      </View>
      <View className="flex-1">
        <Text className="text-[16px] font-extrabold text-white">
          {t(next ? 'resume' : 'explore')}
        </Text>
        {next && (
          <Text className="mt-0.5 text-sm text-[#c0dcd5]">{poiLabel(next.name, language)}</Text>
        )}
      </View>
      <ArrowUpRight color="#c9f291" size={20} />
    </Pressable>
  );
}
