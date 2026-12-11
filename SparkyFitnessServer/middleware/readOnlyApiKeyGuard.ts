import type { IncomingHttpHeaders } from 'node:http';
import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../auth.js';
import { isMutatingMethod } from '../utils/apiKeyScope.js';

interface AuthRouteRequest {
  method?: string;
  path?: string;
  originalUrl?: string;
  headers: IncomingHttpHeaders;
}

const ALLOWED_API_KEY_AUTH_MUTATION_PATHS = new Set<string>();

function normalizeAuthPath(req: AuthRouteRequest): string {
  const raw = req.path ?? req.originalUrl?.split('?')[0] ?? '';
  let pathname = raw;
  try {
    pathname = new URL(raw, 'http://localhost').pathname;
  } catch {
    // Fall back to raw path if URL parsing fails.
  }
  const collapsed = pathname.replace(/\/+/g, '/').replace(/\/+$/, '');
  return collapsed || '/';
}

function isBlockedApiKeyAuthPath(path: string): boolean {
  return (
    path === '/api/auth/passkey/generate-register-options' ||
    path === '/api/auth/passkey/verify-registration' ||
    path === '/api/auth/admin' ||
    path.startsWith('/api/auth/admin/')
  );
}

/**
 * True when an API key sends a mutating request to Better Auth's own routes
 * (/api/auth/*), or any request to passkey registration or admin routes.
 * Those routes are handled by Better Auth directly and never pass through
 * `authenticate`, so API keys of any scope are restricted from account-level
 * actions here.
 *
 * Call after bridgeBearerAuthHeader, so a Bearer API key has become x-api-key.
 */
export async function isApiKeyAuthRouteBlocked(
  req: AuthRouteRequest
): Promise<boolean> {
  const path = normalizeAuthPath(req);
  const restricted =
    isBlockedApiKeyAuthPath(path) ||
    (isMutatingMethod(req.method) &&
      !ALLOWED_API_KEY_AUTH_MUTATION_PATHS.has(path));
  if (!restricted) return false;
  if (
    typeof req.headers['x-api-key'] !== 'string' ||
    !req.headers['x-api-key']
  ) {
    return false;
  }
  let session: Awaited<ReturnType<typeof auth.api.getSession>>;
  try {
    session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });
  } catch {
    // Invalid, disabled, expired or rate-limited key: Better Auth's handler
    // rejects the request itself with the matching error.
    return false;
  }
  return Boolean(session?.user);
}
