import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  createSparkyChat,
  deleteSparkyChat,
  listSparkyChats,
  renameSparkyChat,
} from '@/api/Chatbot/sparkyChatsService';
import { chatbotKeys } from '@/api/keys/ai';

export const useSparkyChatsQuery = (profileId: string, enabled: boolean) => {
  const { t } = useTranslation();
  return useQuery({
    queryKey: chatbotKeys.chats(profileId),
    queryFn: async () => (await listSparkyChats(profileId)).chats,
    enabled,
    // Another device may have added to them since the panel was last open.
    staleTime: 0,
    meta: { errorMessage: t('chat.list.loadFailed') },
  });
};

export const useCreateSparkyChat = (profileId: string) =>
  useMutation({
    mutationFn: () => createSparkyChat(profileId),
    // The message that needed the chat shows the failure.
    meta: { silentError: true },
  });

export const useRenameSparkyChat = (profileId: string) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: ({ id, title }: { id: string | null; title: string }) =>
      renameSparkyChat(profileId, id, title),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: chatbotKeys.chats(profileId) }),
    meta: { errorMessage: t('chat.list.renameFailed') },
  });
};

export const useDeleteSparkyChat = (profileId: string) => {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string | null) => deleteSparkyChat(profileId, id),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: chatbotKeys.chats(profileId) }),
    meta: { errorMessage: t('chat.list.deleteFailed') },
  });
};
