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
  const preference = useQuery({
    queryKey,
    enabled: !!activeConfigId,
    staleTime: Infinity,
    queryFn: async () => readCopyTimeChoice(await AsyncStorage.getItem(key)),
  });
  const { data } = preference;
  const visible = !!activeConfigId && preference.isSuccess;
  const retry = isLoadingError
    ? refetch
    : preference.isError
      ? preference.refetch
      : undefined;
  return {
    visible,
    ...(retry && { retry: () => void retry() }),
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
