import { isReadOnlyApiKeyPermissions } from '@workspace/shared';
import { getApiKeyAccess } from '../models/apiKeyRepository.js';

/**
 * POST endpoints a read-only API key may still call. They do not change the
 * user's data: /mcp filters its own tools per action (see ai/mcp/toolAccess.ts),
 * and the AI ones only send the request to the user's AI provider.
 */
const READ_ONLY_POST_ALLOWLIST = new Set([
  '/mcp',
  '/api/ai/convert-unit',
  '/api/foods/scan-label',
  // Only works out suggestions; applying and undoing stay blocked.
  '/api/v2/training-planner/suggest',
  // Only reads the saved workouts to find the attempt to compare with.
  '/api/v2/hybrid-race/last-attempt',
]);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function normalizePath(originalUrl: string): string {
  const path = originalUrl.split('?')[0] ?? '';
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
}

/** Whether a read-only API key may make this request. */
export function isRequestAllowedForReadOnlyKey(
  method: string | undefined,
  originalUrl: string
): boolean {
  const upper = (method ?? 'GET').toUpperCase();
  if (SAFE_METHODS.has(upper)) return true;
  if (upper !== 'POST') return false;
  return READ_ONLY_POST_ALLOWLIST.has(normalizePath(originalUrl));
}

/** Whether a request method can change data (anything but GET/HEAD/OPTIONS). */
export function isMutatingMethod(method: string | undefined): boolean {
  return !SAFE_METHODS.has((method ?? 'GET').toUpperCase());
}

/**
 * Resolves the scope of the API key behind an API-key session. Better Auth's
 * api-key plugin builds that session with `session.id` set to the key's id.
 *
 * Better Auth synthesizes a session expiry even for permanent keys. Take
 * the actual expiry and permissions from the same row. Missing rows are
 * distinct from legacy keys that have a null permissions column.
 */
export async function resolveApiKeyAccess(
  userId: string,
  apiKeyId: string | undefined
) {
  if (!apiKeyId) return undefined;
  const key = await getApiKeyAccess(userId, apiKeyId);
  if (!key) return undefined;
  return {
    readOnly: isReadOnlyApiKeyPermissions(key.permissions),
    expiresAt: key.expires_at,
  };
}
