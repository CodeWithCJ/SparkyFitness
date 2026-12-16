import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { readCopyTimeChoice, storeCopyTimeChoice } from '@workspace/shared';
import { useToday } from './useDeviceClock';
import { useServerConfigs } from './useServerConfigs';

export function useCopyTime(targetDate: string) {
  const { activeConfigId } = useServerConfigs();
  const today = useToday();
  const client = useQueryClient();
  const key = 'diary.copyAtCurrentTime.' + activeConfigId;
  const queryKey = ['copyTime', key];
  const { data, isPending } = useQuery({
    queryKey,
    enabled: !!activeConfigId,
    staleTime: Infinity,
    queryFn: async () =>
      readCopyTimeChoice(await AsyncStorage.getItem(key).catch(() => null)),
  });
  const visible = !!activeConfigId && targetDate === today && !isPending;
  return {
    visible,
    enabled: visible && !!data?.enabled,
    skipPrompt: !!data?.skipPrompt,
    change: (enabled: boolean, skipPrompt = !!data?.skipPrompt) => {
      client.setQueryData(queryKey, { enabled, skipPrompt });
      // Keep the in-memory choice if device storage is unavailable.
      void AsyncStorage.setItem(
        key,
        storeCopyTimeChoice(enabled, skipPrompt)
      ).catch(() => undefined);
    },
  };
}
