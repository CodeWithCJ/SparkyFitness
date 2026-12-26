import type {
  AcceptAccountInviteRequest,
  AccountHistoryResponse,
  AccountInvite,
  AccountRequestsResponse,
  ChildAccountsResponse,
  CreateAccountInviteRequest,
  CreateAccountInviteResponse,
  CreateChildAccountRequest,
  RecoveryStatusResponse,
} from '@workspace/shared';
import { api } from '@/api/api';

export type RequestKind = 'share' | 'parent' | 'recovery-contact';

export const accountService = {
  getHistory: (): Promise<AccountHistoryResponse> =>
    api.get('/v2/account/history'),
  getRequests: (): Promise<AccountRequestsResponse> =>
    api.get('/v2/account/requests', { suppressErrorToast: true }),
  answerRequest: (
    kind: RequestKind,
    id: string,
    accept: boolean
  ): Promise<{ needsConfirmation?: boolean }> =>
    api.post(
      `/v2/account/requests/${kind}/${id}/${accept ? 'accept' : 'decline'}`
    ),
  confirmShare: (id: string) => api.post(`/v2/account/shares/${id}/confirm`),

  getChildren: (): Promise<ChildAccountsResponse> =>
    api.get('/v2/account/children'),
  createChild: (
    body: CreateChildAccountRequest
  ): Promise<{ child_user_id: string; verificationRequired: boolean }> =>
    api.post('/v2/account/children', { body }),
  addParent: (childId: string, email: string, currentPassword: string) =>
    api.post(`/v2/account/children/${childId}/parents`, {
      body: { email, currentPassword },
    }),
  leaveChild: (childId: string) =>
    api.delete(`/v2/account/children/${childId}`),
  updateChildDateOfBirth: (childId: string, date_of_birth: string) =>
    api.put(`/v2/account/children/${childId}/date-of-birth`, {
      body: { date_of_birth },
    }),
  setChildPassword: (
    childId: string,
    password: string,
    currentPassword: string
  ) =>
    api.put(`/v2/account/children/${childId}/password`, {
      body: { password, currentPassword },
    }),
  requestParent: (email: string, currentPassword: string) =>
    api.post('/v2/account/parents', { body: { email, currentPassword } }),
  confirmParent: (id: string, currentPassword: string) =>
    api.post(`/v2/account/parents/${id}/confirm`, {
      body: { currentPassword },
    }),
  confirmContact: (id: string, currentPassword: string) =>
    api.post(`/v2/account/recovery/contacts/${id}/confirm`, {
      body: { currentPassword },
    }),
  cancelParentRequest: (id: string) => api.delete(`/v2/account/parents/${id}`),

  getRecovery: (): Promise<RecoveryStatusResponse> =>
    api.get('/v2/account/recovery'),
  generateCodes: (currentPassword: string): Promise<{ codes: string[] }> =>
    api.post('/v2/account/recovery/codes', { body: { currentPassword } }),
  addContact: (email: string, wait_days: number, currentPassword: string) =>
    api.post('/v2/account/recovery/contacts', {
      body: { email, wait_days, currentPassword },
    }),
  updateContact: (id: string, wait_days: number, currentPassword: string) =>
    api.put(`/v2/account/recovery/contacts/${id}`, {
      body: { wait_days, currentPassword },
    }),
  removeContact: (id: string) =>
    api.delete(`/v2/account/recovery/contacts/${id}`),
  startRecoveryFor: (userId: string) =>
    api.post(`/v2/account/recovery/for/${userId}`),
  cancelRecovery: (id: string) =>
    api.post(`/v2/account/recovery/requests/${id}/cancel`),
  claimRecovery: (id: string): Promise<{ link: string }> =>
    api.post(`/v2/account/recovery/requests/${id}/claim`),

  listInvites: (): Promise<{ invites: AccountInvite[] }> =>
    api.get('/admin/invites'),
  createInvite: (
    body: CreateAccountInviteRequest
  ): Promise<CreateAccountInviteResponse> =>
    api.post('/admin/invites', { body }),
  revokeInvite: (id: string) => api.delete(`/admin/invites/${id}`),

  // Signed out
  findInvite: (token: string): Promise<{ email: string }> =>
    api.get(`/v2/account-public/invites/${encodeURIComponent(token)}`, {
      suppressErrorToast: true,
    }),
  acceptInvite: (
    body: AcceptAccountInviteRequest
  ): Promise<{ email: string; verificationRequired: boolean }> =>
    api.post('/v2/account-public/invites/accept', { body }),
  recoverWithCode: (email: string, code: string): Promise<{ token: string }> =>
    api.post('/v2/account-public/recover', { body: { email, code } }),
};
