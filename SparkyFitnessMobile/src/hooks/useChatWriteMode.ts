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
      client.setQueryData<ChatWriteModeResponse>(queryKey, { mode });
    },
    // Reload what the server has once the save worked.
    onSuccess: () => client.invalidateQueries({ queryKey }),
    onError: () => {
      // The server may or may not have saved it, so show no mode until a read
      // says which. Returned below, so the next save waits for that read.
      const reread = client.resetQueries({ queryKey, exact: true });
      Toast.show({
        type: 'error',
        text1: t('aiSettings.chatWrite.saveError', {
          defaultValue: 'Could not save. Please try again.',
        }),
      });
      return reread;
    },
  });
  // Undefined while loading and on a server without the setting.
  return { mode: query.data?.mode, save: mutation.mutate };
}
