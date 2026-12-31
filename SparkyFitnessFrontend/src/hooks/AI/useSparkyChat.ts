import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  loadUserPreferences,
  loadChatHistory,
  deleteChatMessage,
  isChatTurnRunning,
  stopChatTurn,
  waitForChatTurn,
} from '@/api/Chatbot/sparkyChatService';
import { chatbotKeys } from '@/api/keys/ai';
import { isApprovalBeingSaved, pause, pendingTurnId } from '@/utils/chatTurn';
import {
  useChatInvalidation,
  useDiaryInvalidation,
} from '@/hooks/useInvalidateKeys';

export const useChatPreferencesQuery = () => {
  const { t } = useTranslation();

  return useQuery({
    queryKey: chatbotKeys.preferences(),
    queryFn: () => loadUserPreferences(),
    meta: {
      errorMessage: t(
        'chat.errorLoadingPreferences',
        'Failed to load chat preferences.'
      ),
    },
  });
};

export const useChatHistoryQuery = (
  profileId: string,
  autoClearSetting: string,
  enabled: boolean,
  coachId: string | null = null,
  chatId: string | null = null
) => {
  return useQuery({
    queryKey: chatbotKeys.history(autoClearSetting, coachId, chatId),
    queryFn: async ({ signal }) => {
      const loadMessages = () =>
        loadChatHistory(profileId, autoClearSetting, coachId, chatId);
      for (;;) {
        const messages = await loadMessages();
        const turnId = pendingTurnId(messages);
        // Saving an answered approval can take a while. Until then the message
        // still asks for it, and the answer cannot be joined.
        if (!turnId || !isApprovalBeingSaved(messages)) return messages;
        if (!(await isChatTurnRunning(profileId, turnId)))
          return loadMessages();
        await pause(signal, 1000);
      }
    },
    enabled,
    // A thread takes its messages when it mounts, so it is loaded fresh each
    // time it is opened (see openedAt where it is used): a cached
    // one lacks what was written since.
    staleTime: 0,
    gcTime: 0,
  });
};

export const useDeleteChatMessage = () => {
  const queryClient = useQueryClient();
  return async (id: string) => {
    await deleteChatMessage(id);
    const queryKey = [...chatbotKeys.all, 'history'];
    // Also a load on its way, which may have the message still in it.
    await queryClient.cancelQueries({ queryKey });
    queryClient.setQueriesData<Array<{ id: string }>>({ queryKey }, (entries) =>
      entries?.filter((entry) => entry.id !== id)
    );
    // Starts the cancelled loads again.
    void queryClient.invalidateQueries({ queryKey });
  };
};

/**
 * What to do when an answer stops arriving. `left` is whether the thread went
 * off screen: the answer is then finished without it, and what it logs shows
 * once it is done.
 */
export const useEndChatTurn = (profileId: string) => {
  const queryClient = useQueryClient();
  const invalidateDiary = useDiaryInvalidation();
  const invalidateChat = useChatInvalidation();
  const refresh = () => {
    invalidateDiary();
    invalidateChat();
    void queryClient.invalidateQueries({ queryKey: ['foodAssistant'] });
  };
  return (turnId: string | null, isAbort: boolean, left: boolean) => {
    refresh();
    if (!turnId || !isAbort) return Promise.resolve();
    // A failed Stop shows its own error.
    return (
      left
        ? waitForChatTurn(profileId, turnId)
        : stopChatTurn(profileId, turnId)
    )
      .catch(() => {})
      .then(refresh);
  };
};
