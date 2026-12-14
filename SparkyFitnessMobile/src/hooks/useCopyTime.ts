import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isValidTimeZone } from '@workspace/shared';
import { useTodayInZone } from './useDeviceClock';
import { usePreferences } from './usePreferences';
import { useServerConfigs } from './useServerConfigs';

export function useCopyTime(targetDate: string) {
  const { activeConfigId } = useServerConfigs();
  const { preferences } = usePreferences();
  const zone = preferences?.timezone;
  const today = useTodayInZone(zone && isValidTimeZone(zone) ? zone : 'UTC');
  const client = useQueryClient();
  const key = 'diary.copyAtCurrentTime.' + activeConfigId;
  const queryKey = ['copyTime', key];
  const { data, isPending } = useQuery({
    queryKey,
    enabled: !!activeConfigId,
    staleTime: Infinity,
    queryFn: async () =>
      (await AsyncStorage.getItem(key).catch(() => null)) === 'true',
  });
  const visible = !!activeConfigId && targetDate === today && !isPending;
  return {
    visible,
    enabled: visible && data === true,
    change: (enabled: boolean) => {
      client.setQueryData(queryKey, enabled);
      // Keep the in-memory choice if device storage is unavailable.
      void AsyncStorage.setItem(key, String(enabled)).catch(() => undefined);
    },
  };
}
