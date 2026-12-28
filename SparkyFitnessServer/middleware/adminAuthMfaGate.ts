import userRepository from '../models/userRepository.js';
import { canonicalAuthPath } from '../utils/canonicalAuthPath.js';
import { getMfaState, type MfaUserFields } from '../utils/mfaRequirement.js';

/** Better Auth's user-administration routes (list, ban, impersonate, ...). */
export function isBetterAuthAdminRoute(path: string): boolean {
  const normalized = canonicalAuthPath(path);
  // A path that cannot be read is not given the benefit of the doubt.
  if (normalized === null) return true;
  return (
    normalized === '/api/auth/admin' ||
    normalized.startsWith('/api/auth/admin/')
  );
}

interface SessionForGate {
  user: MfaUserFields;
  session?: object | null;
}

/**
 * True when "Enforce MFA for all users" is on and the person behind this
 * session has not set up two-step sign-in. `authenticate` applies that rule
 * to the app's own routes, but Better Auth's admin routes are handed to
 * Better Auth before it runs, so the early /api/auth handler asks here.
 * A session with no signed-in person is left to Better Auth to refuse.
 */
export async function adminAuthRouteNeedsMfaEnrolment(
  session: SessionForGate | null | undefined
): Promise<boolean> {
  if (!session?.user) return false;
  const raw = (
    session.session as { impersonatedBy?: unknown } | null | undefined
  )?.impersonatedBy;
  const impersonatedBy =
    typeof raw === 'string' && raw.length > 0 ? raw : undefined;
  let impersonator: MfaUserFields | undefined;
  if (impersonatedBy) {
    const found = await userRepository.findAuthIdentityById(impersonatedBy);
    // A deactivated admin's impersonation session is not honoured at all.
    if (!found) return true;
    impersonator = found as MfaUserFields;
  }
  const state = await getMfaState(session.user, impersonator);
  return state.required && !state.enrolled;
}
