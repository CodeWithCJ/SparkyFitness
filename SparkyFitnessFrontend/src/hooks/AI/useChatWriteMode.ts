import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/useAuth';
import { useActiveUser } from '@/contexts/ActiveUserContext';
import {
  getChatWriteMode,
  saveChatWriteMode,
} from '@/api/Chatbot/chatWriteModeService';

/** The owner's "When Sparky wants to change your data" setting. */
export function useChatWriteMode() {
  const { user } = useAuth();
  const { isActingOnBehalf } = useActiveUser();
  const { t } = useTranslation();
  const client = useQueryClient();
  const queryKey = ['chatWriteMode', user?.id];
  const query = useQuery({
    queryKey,
    queryFn: getChatWriteMode,
    enabled: !!user && user.isDemo === false && !isActingOnBehalf,
    meta: { errorMessage: t('settings.chatWrite.loadError') },
  });
  const mutation = useMutation({
    mutationFn: saveChatWriteMode,
    // A read still running would put the old mode back over the saved one.
    onSuccess: async (data) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, data);
    },
    meta: { errorMessage: t('settings.chatWrite.saveError') },
  });
  return {
    // Undefined while loading, on an older server, or for someone else.
    mode: isActingOnBehalf ? undefined : query.data?.mode,
    saving: mutation.isPending,
    save: mutation.mutate,
  };
}
