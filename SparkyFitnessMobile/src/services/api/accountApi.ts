import type {
  AccountRequestsResponse,
  ChildAccountsResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';

export type AccountRequestKind = 'share' | 'parent' | 'recovery-contact';

export function fetchAccountRequests(): Promise<AccountRequestsResponse> {
  return apiFetch<AccountRequestsResponse>({
    endpoint: '/api/v2/account/requests',
    serviceName: 'Account API',
    operation: 'fetch account requests',
  });
}

export async function answerAccountRequest(
  kind: AccountRequestKind,
  id: string,
  accept: boolean
): Promise<{ needsConfirmation?: boolean }> {
  return apiFetch<{ needsConfirmation?: boolean }>({
    endpoint: `/api/v2/account/requests/${kind}/${id}/${accept ? 'accept' : 'decline'}`,
    serviceName: 'Account API',
    operation: 'answer account request',
    method: 'POST',
  });
}

export async function cancelAccountRecovery(id: string): Promise<void> {
  await apiFetch({
    endpoint: `/api/v2/account/recovery/requests/${id}/cancel`,
    serviceName: 'Account API',
    operation: 'cancel account recovery',
    method: 'POST',
  });
}

export function fetchChildAccounts(): Promise<ChildAccountsResponse> {
  return apiFetch<ChildAccountsResponse>({
    endpoint: '/api/v2/account/children',
    serviceName: 'Account API',
    operation: 'fetch child accounts',
  });
}
