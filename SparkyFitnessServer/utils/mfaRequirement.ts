import {
  MFA_ENROLLMENT_REQUIRED_CODE,
  MFA_REQUIRED_FOR_ADMIN_CODE,
} from '@workspace/shared';
import {
  getMfaMandatorySetting,
  isMfaMandatory,
} from '../models/globalSettingsRepository.js';
import userRepository from '../models/userRepository.js';
import { isDemoEmail } from '../middleware/demoGuardMiddleware.js';

/**
 * "Enforce MFA for all users" (Admin > Login). While it is on, a person who
 * has not set up a second factor reaches only the routes they need to set one
 * up; every other app route, and their API keys, answer 403 with this code
 * until they do. Decisions: agent-docs/auth-and-request-context.md.
 */
export const MFA_ENROLLMENT_REQUIRED = MFA_ENROLLMENT_REQUIRED_CODE;

// The app routes a person without MFA can still reach. Better Auth's own
// routes (two-factor setup, passkey registration, sign-out, get-session) are
// served before `authenticate` and are not listed here.
const ROUTES_OPEN_BEFORE_ENROLMENT = new Set([
  'GET /api/identity/user',
  'GET /api/identity/mfa-status',
  'POST /api/identity/mfa/email-toggle',
]);

// Whether an account has a password, kept briefly: a person with no password
// passes on every request, and this would otherwise be a query each time.
const LOGIN_METHOD_CACHE_MS = 30_000;
const loginMethodCache = new Map<
  string,
  { value: boolean; expiresAt: number }
>();

/** Clears the cached "has a password" answers (tests, or after a change). */
export function clearMfaPasswordCache(): void {
  loginMethodCache.clear();
}

async function hasPassword(userId: string): Promise<boolean> {
  const now = Date.now();
  const cached = loginMethodCache.get(userId);
  if (cached && cached.expiresAt > now) return cached.value;
  const value = !!(await userRepository.getCredentialPasswordHash(userId));
  loginMethodCache.set(userId, {
    value,
    expiresAt: now + LOGIN_METHOD_CACHE_MS,
  });
  if (loginMethodCache.size > 5000) {
    for (const [key, entry] of loginMethodCache) {
      if (entry.expiresAt <= now) loginMethodCache.delete(key);
    }
  }
  return value;
}

/** The fields of a signed-in user this check reads, in either spelling. */
export interface MfaUserFields {
  id: string;
  email?: unknown;
  twoFactorEnabled?: unknown;
  two_factor_enabled?: unknown;
}

/**
 * True when the person has a second factor that their sign-in asks for: TOTP
 * or email codes (both set `two_factor_enabled`, which Better Auth checks on
 * password sign-in), or no password at all, so they can only sign in with a
 * passkey or SSO. A passkey or SSO login next to a password does not count:
 * the password alone would still let them in. `mfa_totp_enabled` is not
 * used, because it is set when TOTP setup starts, before the code is checked.
 */
export async function hasEnrolledMfa(user: MfaUserFields): Promise<boolean> {
  if (user.twoFactorEnabled === true || user.two_factor_enabled === true) {
    return true;
  }
  return !(await hasPassword(user.id));
}

function routeKey(method: string | undefined, originalUrl: string): string {
  const path = originalUrl.split('?')[0] ?? '';
  const trimmed = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const verb = (method ?? 'GET').toUpperCase();
  return `${verb === 'HEAD' ? 'GET' : verb} ${trimmed}`;
}

export interface MfaState {
  /** The switch is on and applies to this session. */
  required: boolean;
  /** The person has a second factor (see hasEnrolledMfa). */
  enrolled: boolean;
}

/**
 * The "Enforce MFA" state of a signed-in session. Never required while the
 * switch is off, or for the demo account (it cannot set one up). An admin's
 * impersonation session counts the admin, not the account being viewed: it is
 * allowed only while the admin who started it has a second factor of their
 * own. Better Auth starts impersonation before `authenticate` runs, so
 * nothing else would stop a password-only admin from using it.
 * `enrolled` is only looked up when it matters.
 */
export async function getMfaState(
  user: MfaUserFields,
  impersonator?: MfaUserFields | null
): Promise<MfaState> {
  // The demo account cannot set up MFA, but a session someone else started on
  // it is judged by that person.
  if (
    !impersonator &&
    typeof user.email === 'string' &&
    isDemoEmail(user.email)
  ) {
    return { required: false, enrolled: true };
  }
  if (!(await isMfaMandatory())) {
    return { required: false, enrolled: true };
  }
  return {
    required: true,
    enrolled: await hasEnrolledMfa(impersonator ?? user),
  };
}

/** Whether a request must be refused until the person sets up MFA. */
export function mustEnrollMfaFirst(
  state: MfaState,
  method: string | undefined,
  originalUrl: string
): boolean {
  return (
    state.required &&
    !state.enrolled &&
    !ROUTES_OPEN_BEFORE_ENROLMENT.has(routeKey(method, originalUrl))
  );
}

/**
 * True when an admin asks to turn "Enforce MFA" on while it is off and they
 * have no second factor themselves: they would be the first one sent to the
 * setup page. Saving with the switch already on, or turning it off, is never
 * refused, because the settings page sends every setting on each save.
 */
export async function refusesTurningOnMfaRequirement(
  admin: MfaUserFields,
  requestedOn: unknown
): Promise<boolean> {
  if (requestedOn !== true) return false;
  if ((await getMfaMandatorySetting()) === true) return false;
  return !(await hasEnrolledMfa(admin));
}

/** The 409 body for refusesTurningOnMfaRequirement. */
export const TURN_ON_MFA_REQUIREMENT_REFUSED = {
  error:
    'Set up two-step sign-in on your own account before requiring it for everyone.',
  code: MFA_REQUIRED_FOR_ADMIN_CODE,
} as const;
