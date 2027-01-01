import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import Toast from 'react-native-toast-message';
import {
  deleteSparkyChat,
  fetchSparkyChats,
  renameSparkyChat,
} from '../services/api/sparkyChatsApi';
import { sparkyChatsQueryKey } from './queryKeys';

/** `data` is null when the server has only the one chat. */
export function useSparkyChats(enabled: boolean) {
  return useQuery({
    queryKey: sparkyChatsQueryKey,
    queryFn: fetchSparkyChats,
    enabled,
    // Fresh on each opening of the screen, which opens the chat used last.
    staleTime: 0,
    gcTime: 0,
    retry: 1,
  });
}

function useRefreshChats() {
  const queryClient = useQueryClient();
  return () =>
    void queryClient.invalidateQueries({ queryKey: sparkyChatsQueryKey });
}

export function useRenameSparkyChat() {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({ id, title }: { id: string | null; title: string }) =>
      renameSparkyChat(id, title),
    onSettled: useRefreshChats(),
    onError: () =>
      Toast.show({
        type: 'error',
        text1: t('chat.list.renameFailed', {
          defaultValue: 'Could not rename this chat.',
        }),
      }),
  });
}

export function useDeleteSparkyChat() {
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string | null) => deleteSparkyChat(id),
    onSettled: useRefreshChats(),
    onError: () =>
      Toast.show({
        type: 'error',
        text1: t('chat.list.deleteFailed', {
          defaultValue: 'Could not delete this chat.',
        }),
      }),
  });
}
