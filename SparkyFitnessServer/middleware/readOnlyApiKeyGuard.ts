import type { IncomingHttpHeaders } from 'node:http';

interface AuthRouteRequest {
  method?: string;
  path?: string;
  originalUrl?: string;
  headers: IncomingHttpHeaders;
}

// The only Better Auth routes an API key may reach. Every other /api/auth/*
// route manages the account itself (sessions, linked accounts, passkeys, keys,
// two-factor, admin) and is for signed-in people only. Listing what key clients
// need, rather than what they may not reach, keeps routes Better Auth adds
// later closed to keys too.
const API_KEY_AUTH_ALLOWED_ROUTES = new Set<string>([
  'GET /api/auth/get-session',
  'GET /api/auth/ok',
]);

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

function isAllowedApiKeyAuthRoute(method: string | undefined, path: string) {
  const verb = (method ?? 'GET').toUpperCase();
  // HEAD is answered like GET.
  const asGet = verb === 'HEAD' ? 'GET' : verb;
  return API_KEY_AUTH_ALLOWED_ROUTES.has(`${asGet} ${path}`);
}

/**
 * True when a request that carries an API key goes to any of Better Auth's own
 * routes (/api/auth/*) other than those in API_KEY_AUTH_ALLOWED_ROUTES. Those
 * routes are handled by Better Auth directly and never pass through
 * `authenticate`, so this is where API keys of any scope are kept to the routes
 * key clients use. The key is not looked up: a request that sends one is
 * treated as a key request whether or not the key is valid.
 *
 * Call after bridgeBearerAuthHeader, so a Bearer API key has become x-api-key.
 */
export function isApiKeyAuthRouteBlocked(req: AuthRouteRequest): boolean {
  const apiKey = req.headers['x-api-key'];
  const sendsApiKey =
    (typeof apiKey === 'string' && apiKey !== '') ||
    (Array.isArray(apiKey) && apiKey.length > 0);
  if (!sendsApiKey) return false;
  return !isAllowedApiKeyAuthRoute(req.method, normalizeAuthPath(req));
}
