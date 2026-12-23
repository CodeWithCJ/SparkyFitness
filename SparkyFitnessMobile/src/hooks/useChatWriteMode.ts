import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import type { ChatWriteMode, ChatWriteModeResponse } from '@workspace/shared';
import {
  fetchChatWriteMode,
  saveChatWriteMode,
} from '../services/api/chatWriteModeApi';
import { chatWriteModeQueryKey } from './queryKeys';

/** The person's "When Sparky wants to change your data" setting. */
export function useChatWriteMode() {
  const client = useQueryClient();
  const { t } = useTranslation();
  const queryKey = chatWriteModeQueryKey;
  const query = useQuery({
    queryKey,
    queryFn: fetchChatWriteMode,
    staleTime: 0,
    retry: false,
  });
  const mutation = useMutation({
    // One write at a time, so the last pick is the one stored.
    scope: { id: 'chat-write-mode' },
    mutationFn: saveChatWriteMode,
    onMutate: async (mode: ChatWriteMode) => {
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<ChatWriteModeResponse>(queryKey);
      client.setQueryData<ChatWriteModeResponse>(queryKey, { mode });
      return {
        previous,
        query: client.getQueryCache().find({ queryKey, exact: true }),
      };
    },
    // Reload what the server has, whether or not the save worked.
    onSettled: () => client.invalidateQueries({ queryKey }),
    onError: (_error, _mode, context) => {
      // Never leave a mode on screen that the server did not confirm, and
      // never put one account's mode into the next one's cache.
      if (
        context?.query &&
        context.query === client.getQueryCache().find({ queryKey, exact: true })
      )
        client.setQueryData(queryKey, context.previous);
      Toast.show({
        type: 'error',
        text1: t('aiSettings.chatWrite.saveError', {
          defaultValue: 'Could not save. Please try again.',
        }),
      });
    },
  });
  // Undefined while loading and on a server without the setting.
  return { mode: query.data?.mode, save: mutation.mutate };
}
