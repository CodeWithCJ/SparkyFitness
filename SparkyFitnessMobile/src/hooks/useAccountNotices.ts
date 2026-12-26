import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Toast from 'react-native-toast-message';
import { useTranslation } from 'react-i18next';
import {
  answerAccountRequest,
  cancelAccountRecovery,
  fetchAccountRequests,
  type AccountRequestKind,
} from '../services/api/accountApi';
import { addLog } from '../services/LogService';
import { getErrorMessage } from '../utils/errors';
import { accountRequestsQueryKey, familyUsersQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Things waiting on the person: a reset someone started on their account and
 * requests to share, parent or be a trusted contact. An older server has no
 * route, which simply leaves the card empty.
 */
export function useAccountNotices() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: accountRequestsQueryKey,
    queryFn: fetchAccountRequests,
    staleTime: 60 * 1000,
    retry: false,
  });
  useRefetchOnFocus(query.refetch, true);

  const settled = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: accountRequestsQueryKey }),
      queryClient.invalidateQueries({ queryKey: familyUsersQueryKey }),
    ]);
  const onError = (error: unknown) => {
    addLog(`[Account] Action failed: ${getErrorMessage(error)}`, 'ERROR');
    Toast.show({
      type: 'error',
      text1: t('account.actionFailed', {
        defaultValue: 'That did not work. Please try again.',
      }),
    });
  };

  const answer = useMutation({
    mutationFn: (vars: {
      kind: AccountRequestKind;
      id: string;
      accept: boolean;
    }) => answerAccountRequest(vars.kind, vars.id, vars.accept),
    onSuccess: (result) => {
      if (result?.needsConfirmation) {
        Toast.show({
          type: 'info',
          text1: t('account.needsConfirmation', {
            defaultValue: 'Accepted. It starts once they confirm it is you.',
          }),
        });
      }
    },
    onError,
    onSettled: settled,
  });
  const cancelRecovery = useMutation({
    mutationFn: cancelAccountRecovery,
    onError,
    onSettled: settled,
  });

  return { data: query.data, answer, cancelRecovery };
}
