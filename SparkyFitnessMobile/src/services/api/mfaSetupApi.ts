import {
  mfaStatusResponseSchema,
  type MfaStatusResponse,
} from '@workspace/shared';
import { addLog } from '../LogService';
import { saveSessionToken, type ServerConfig } from '../storage';
import { getErrorMessage } from '../../utils/errors';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';

// Better Auth checks the Origin of state-changing requests; the app sends the
// one it is known by, as for a password change.
const APP_ORIGIN = 'sparkyfitnessmobile://';

/**
 * Whether the server requires two-step sign-in ("Enforce MFA for all users")
 * and whether this account has it. Null when the server is older than the
 * requirement (it answers 404) or answers something unreadable: nothing is
 * blocked then, the server still refuses what it must.
 */
export const fetchMfaStatus = async (): Promise<MfaStatusResponse | null> => {
  try {
    const data = await apiFetch<unknown>({
      endpoint: '/api/identity/mfa-status',
      serviceName: 'MFA API',
      operation: 'get two-step sign-in status',
    });
    const parsed = mfaStatusResponseSchema.safeParse(data);
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) return null;
    throw error;
  }
};

/** What turning on an authenticator app returns, ready to show. */
export interface TotpSetup {
  /** The `otpauth://` link; an authenticator app opens it. */
  uri: string;
  /** The same secret as text, to type into an app that cannot open the link. */
  secret: string;
  /** One-time recovery codes, shown once. */
  recoveryCodes: string[];
}

function secretFromUri(uri: string): string {
  const match = /[?&]secret=([^&]+)/i.exec(uri);
  return match?.[1] ? decodeURIComponent(match[1]) : '';
}

function readTotpSetup(body: unknown): TotpSetup {
  const data = (body ?? {}) as { totpURI?: unknown; backupCodes?: unknown };
  const uri = typeof data.totpURI === 'string' ? data.totpURI : '';
  const secret = secretFromUri(uri);
  if (!uri || !secret) {
    throw new Error('The server did not return an authenticator app setup.');
  }
  const recoveryCodes = Array.isArray(data.backupCodes)
    ? data.backupCodes.filter((c): c is string => typeof c === 'string')
    : [];
  return { uri, secret, recoveryCodes };
}

/**
 * Starts setting up an authenticator app. Needs the account password (an
 * account with none is never asked to set this up). Nothing is turned on
 * until the first code is checked with `finishTotpSetup`.
 */
export const startTotpSetup = async (
  password: string,
  serverConfig: ServerConfig
): Promise<TotpSetup> => {
  const body = await apiFetch<unknown>({
    endpoint: '/api/auth/two-factor/enable',
    serviceName: 'MFA API',
    operation: 'start authenticator app setup',
    method: 'POST',
    body: { password, method: 'totp' },
    headers: { Origin: APP_ORIGIN },
    // A failed answer must not put the password or secret in the app log.
    logResponseBody: false,
    serverConfig,
  });
  return readTotpSetup(body);
};

/** Turning on two-step sign-in worked, but the new session could not be kept. */
export class MfaSessionNotSavedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MfaSessionNotSavedError';
  }
}

/**
 * Checks the first code from the authenticator app, which turns it on. The
 * server then replaces this session with a new one, so the new token is kept
 * or the next request would be signed out (as after a password change).
 */
export const finishTotpSetup = async (
  code: string,
  serverConfig: ServerConfig
): Promise<void> => {
  const body = await apiFetch<{ token?: string | null } | null>({
    endpoint: '/api/auth/two-factor/verify-totp',
    serviceName: 'MFA API',
    operation: 'verify authenticator app setup',
    method: 'POST',
    body: { code },
    headers: { Origin: APP_ORIGIN },
    logResponseBody: false,
    serverConfig,
  });
  const token = body?.token;
  if (token && token !== serverConfig.sessionToken) {
    try {
      await saveSessionToken(serverConfig.id, token);
    } catch (error) {
      addLog(
        `[MFA API] Two-step sign-in is on, but the new session was not saved: ${getErrorMessage(error)}`,
        'ERROR'
      );
      throw new MfaSessionNotSavedError(getErrorMessage(error));
    }
  }
};

/** Turns on email codes, for a server that can send email. */
export const enableEmailCodes = async (
  serverConfig: ServerConfig
): Promise<void> => {
  await apiFetch<unknown>({
    endpoint: '/api/identity/mfa/email-toggle',
    serviceName: 'MFA API',
    operation: 'turn on email codes',
    method: 'POST',
    body: { enabled: true },
    serverConfig,
  });
};
