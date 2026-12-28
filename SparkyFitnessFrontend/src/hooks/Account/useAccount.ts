import {
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { accountService, type RequestKind } from '@/api/Account/accountService';
import {
  createFamilyAccess,
  deleteFamilyAccess,
} from '@/api/Settings/familyAccessService';
import { accountKeys } from '@/api/keys/account';
import { authKeys } from '@/api/keys/auth';
import { familyAccessKeys } from '@/api/keys/settings';

/** Someone else can change these, so they are read again whenever shown. */
export const useAccountRequests = (enabled = true) =>
  useQuery({
    queryKey: accountKeys.requests(),
    queryFn: accountService.getRequests,
    enabled,
    staleTime: 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });

export const useChildAccounts = () =>
  useQuery({
    queryKey: accountKeys.children(),
    queryFn: accountService.getChildren,
  });

export const useRecoveryStatus = () =>
  useQuery({
    queryKey: accountKeys.recovery(),
    queryFn: accountService.getRecovery,
    // A waiting reset becomes claimable while the page is open.
    refetchInterval: (query) =>
      query.state.data?.trustedBy.some((person) => person.request)
        ? 60 * 1000
        : false,
  });

export const useAccountHistory = () =>
  useQuery({
    queryKey: accountKeys.history(),
    queryFn: accountService.getHistory,
  });

export const useAccountInvites = () =>
  useQuery({
    queryKey: accountKeys.invites(),
    queryFn: accountService.listInvites,
  });

/**
 * One account action. The API client already shows the server's message when it
 * fails, so only the success message is added here.
 */
export function useAccountAction<TVariables, TResult>(
  action: (variables: TVariables) => Promise<TResult>,
  successMessage?: string
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: action,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: accountKeys.all }),
        queryClient.invalidateQueries({ queryKey: familyAccessKeys.all }),
        // The profile switcher lists who can be opened.
        queryClient.invalidateQueries({ queryKey: authKeys.identity }),
      ]),
    meta: successMessage ? { successMessage } : undefined,
  });
}

export const useAnswerRequest = () =>
  useAccountAction(
    ({
      kind,
      id,
      accept,
    }: {
      kind: RequestKind;
      id: string;
      accept: boolean;
    }) => accountService.answerRequest(kind, id, accept)
  );

export const useConfirmShare = () =>
  useAccountAction(accountService.confirmShare);

export const useCancelRecovery = (successMessage: string) =>
  useAccountAction(accountService.cancelRecovery, successMessage);

export const useCreateChild = () =>
  useAccountAction(accountService.createChild);

export const useAddParent = (childId: string, successMessage: string) =>
  useAccountAction(
    (vars: { email: string; currentPassword: string }) =>
      accountService.addParent(childId, vars.email, vars.currentPassword),
    successMessage
  );

export const useLeaveChild = () => useAccountAction(accountService.leaveChild);

export const useUpdateChildDateOfBirth = (
  childId: string,
  successMessage: string
) =>
  useAccountAction(
    (value: string) => accountService.updateChildDateOfBirth(childId, value),
    successMessage
  );

export const useSetChildPassword = (childId: string, successMessage: string) =>
  useAccountAction(
    (vars: { password: string; currentPassword: string }) =>
      accountService.setChildPassword(
        childId,
        vars.password,
        vars.currentPassword
      ),
    successMessage
  );

/** A coach, grandparent or anyone else: reports only. */
export const useShareChildReports = (childId: string, successMessage: string) =>
  useAccountAction(
    (email: string) =>
      createFamilyAccess({
        owner_user_id: childId,
        family_email: email,
        access_permissions: {
          can_manage_diary: false,
          can_view_food_library: false,
          can_view_exercise_library: false,
          can_manage_checkin: false,
          can_view_reports: true,
          can_manage_medications: false,
          can_manage_symptoms: false,
          share_external_providers: false,
        },
        access_end_date: null,
      }),
    successMessage
  );

export const useRemoveChildShare = () => useAccountAction(deleteFamilyAccess);

export const useRequestParent = (successMessage: string) =>
  useAccountAction(
    (vars: { email: string; currentPassword: string }) =>
      accountService.requestParent(vars.email, vars.currentPassword),
    successMessage
  );

export const useConfirmParent = () =>
  useAccountAction((vars: { id: string; currentPassword: string }) =>
    accountService.confirmParent(vars.id, vars.currentPassword)
  );

export const useConfirmRecoveryContact = () =>
  useAccountAction((vars: { id: string; password: string }) =>
    accountService.confirmContact(vars.id, vars.password)
  );

export const useCancelParentRequest = () =>
  useAccountAction(accountService.cancelParentRequest);

export const useGenerateRecoveryCodes = () =>
  useAccountAction(accountService.generateCodes);

export const useAddRecoveryContact = (successMessage: string) =>
  useAccountAction(
    (vars: { email: string; waitDays: number; password: string }) =>
      accountService.addContact(vars.email, vars.waitDays, vars.password),
    successMessage
  );

export const useUpdateRecoveryContact = (successMessage: string) =>
  useAccountAction(
    (vars: { id: string; waitDays: number; password: string }) =>
      accountService.updateContact(vars.id, vars.waitDays, vars.password),
    successMessage
  );

export const useRemoveRecoveryContact = () =>
  useAccountAction(accountService.removeContact);

export const useStartRecovery = (successMessage: string) =>
  useAccountAction(accountService.startRecoveryFor, successMessage);

/**
 * The link is shown only once, so it is kept in the cache: the contact can
 * leave the page while it is being made. Signing out clears it.
 */
export function useClaimRecovery() {
  const queryClient = useQueryClient();
  return useAccountAction(async (requestId: string) => {
    const result = await accountService.claimRecovery(requestId);
    queryClient.setQueryData(accountKeys.claimedLink(), result.link);
    return result;
  });
}

export const useClaimedLink = () =>
  useQuery<string>({
    queryKey: accountKeys.claimedLink(),
    queryFn: skipToken,
    gcTime: 24 * 60 * 60 * 1000,
  });

export const useCreateInvite = () =>
  useAccountAction(accountService.createInvite);

export const useRevokeInvite = () =>
  useAccountAction(accountService.revokeInvite);

export const useFindInvite = (token: string) =>
  useQuery({
    queryKey: [...accountKeys.all, 'invite', token],
    queryFn: () => accountService.findInvite(token),
    retry: false,
  });

export const useAcceptInvite = () =>
  useMutation({ mutationFn: accountService.acceptInvite });

export const useRecoverWithCode = () =>
  useMutation({
    mutationFn: ({ email, code }: { email: string; code: string }) =>
      accountService.recoverWithCode(email, code),
  });
