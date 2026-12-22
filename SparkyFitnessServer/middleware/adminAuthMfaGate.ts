import userRepository from '../models/userRepository.js';
import { getMfaState, type MfaUserFields } from '../utils/mfaRequirement.js';

/**
 * The path as Better Auth will read it: dot segments resolved, repeated
 * slashes and a trailing slash dropped, percent escapes decoded, lower case.
 * Matching the raw path would let `/api/auth/x/../admin/...` or
 * `/api/auth/%61dmin/...` slip past the prefix test.
 */
function normalizedAuthPath(rawPath: string): string | null {
  try {
    const pathname = new URL(rawPath, 'http://localhost').pathname;
    const decoded = decodeURIComponent(pathname);
    return (
      decoded.replace(/\/+/g, '/').replace(/\/+$/, '').toLowerCase() || '/'
    );
  } catch {
    return null;
  }
}

/** Better Auth's user-administration routes (list, ban, impersonate, ...). */
export function isBetterAuthAdminRoute(path: string): boolean {
  const normalized = normalizedAuthPath(path);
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
