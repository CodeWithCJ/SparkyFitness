import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { passkeyKeys } from '@/api/keys/settings';
import {
  addPasskey,
  deletePasskey,
  getPasskeys,
  PasskeyFreshSessionError,
  reauthenticateWithPasskey,
  reauthenticateWithPassword,
  type PasskeyRecord,
  type ReauthResult,
} from '@/api/Settings/passkey';

export { PasskeyFreshSessionError };
export type { ReauthResult };

import i18n from 'i18next';
export const usePasskeys = () => {
  return useQuery<PasskeyRecord[]>({
    queryKey: passkeyKeys.lists(),
    queryFn: getPasskeys,
    meta: {
      errorMessage: i18n.t(
        'hooks.usePasskeys.failedToFetchPasskeys',
        'Failed to fetch passkeys'
      ),
    },
  });
};

export const useAddPasskeyMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: addPasskey,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: passkeyKeys.lists() });
    },
    meta: {
      successMessage: i18n.t(
        'hooks.usePasskeys.passkeyRegisteredSuccessfully',
        'Passkey registered successfully!'
      ),
      // PasskeySettings shows the failure itself: a stale session opens the
      // re-sign-in dialog, anything else gets the HTTPS hint.
      silentError: true,
    },
  });
};

export const useDeletePasskeyMutation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deletePasskey,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: passkeyKeys.lists() });
    },
    meta: {
      successMessage: i18n.t(
        'hooks.usePasskeys.passkeyDeleted',
        'Passkey deleted.'
      ),
      errorMessage: i18n.t(
        'hooks.usePasskeys.failedToDeletePasskey',
        'Failed to delete passkey'
      ),
    },
  });
};

/** Signs the current user in again so a stale session can add a passkey. */
export const useReauthWithPasswordMutation = () =>
  useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) =>
      reauthenticateWithPassword(email, password),
    // The re-sign-in dialog shows the failure next to the field.
    meta: { silentError: true },
  });

export const useReauthWithPasskeyMutation = () =>
  useMutation({
    mutationFn: reauthenticateWithPasskey,
    meta: { silentError: true },
  });
