import AsyncStorage from '@react-native-async-storage/async-storage';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type CopyTimeTool,
  copyTimeStorageKey,
  readCopyTimeChoice,
  storeCopyTimeChoice,
} from '@workspace/shared';
import { useServerConfigs } from './useServerConfigs';

export function useCopyTime(tool: CopyTimeTool) {
  const { activeConfigId, isLoadingError, refetch } = useServerConfigs();
  const client = useQueryClient();
  const key = copyTimeStorageKey(tool, activeConfigId);
  const queryKey = ['copyTime', key];
  const { data, isPending } = useQuery({
    queryKey,
    enabled: !!activeConfigId,
    staleTime: Infinity,
    queryFn: async () =>
      readCopyTimeChoice(await AsyncStorage.getItem(key).catch(() => null)),
  });
  const visible = !!activeConfigId && !isPending;
  return {
    visible,
    // A failed background refresh still leaves a usable cached server id.
    ...(isLoadingError && { retry: () => void refetch() }),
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
