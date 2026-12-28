import { authClient } from '@/lib/auth-client';

export interface PasskeyRecord {
  id: string;
  name: string | null;
  createdAt: string | Date;
}

export const getPasskeys = async (): Promise<PasskeyRecord[]> => {
  const { data, error } = await authClient.passkey.listUserPasskeys();
  if (error) throw error;
  return (data || []) as PasskeyRecord[];
};
/**
 * Better Auth only lets a session younger than 24 hours register a passkey and
 * answers 403 otherwise. That is a sign-in problem, not an HTTPS one.
 */
export class PasskeyFreshSessionError extends Error {
  constructor() {
    super('A fresh sign-in is required to add a passkey.');
    this.name = 'PasskeyFreshSessionError';
  }
}

export const addPasskey = async (name?: string) => {
  const { data, error } = await authClient.passkey.addPasskey({
    name: name || undefined,
  });
  if (error) {
    // Only the freshness failure is fixed by signing in again; any other 403
    // (an untrusted origin, say) keeps its own error.
    if (
      error.status === 403 &&
      (error as { code?: string }).code === 'SESSION_NOT_FRESH'
    ) {
      throw new PasskeyFreshSessionError();
    }
    throw error;
  }
  return data;
};

export type ReauthResult = 'ok' | 'needs_full_sign_in';

/** Signs the current user in again with their password, refreshing the session. */
export const reauthenticateWithPassword = async (
  email: string,
  password: string
): Promise<ReauthResult> => {
  const { data, error } = await authClient.signIn.email({ email, password });
  if (error) {
    throw new Error(error.message || 'Invalid credentials.');
  }
  // Two-factor accounts need their code, which only the sign-in page asks for.
  if ((data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) {
    return 'needs_full_sign_in';
  }
  return 'ok';
};

export const deletePasskey = async (id: string) => {
  const { error } = await authClient.passkey.deletePasskey({ id });
  if (error) throw error;
};
