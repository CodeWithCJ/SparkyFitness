import { beforeEach, describe, expect, it, vi } from 'vitest';

// Better Auth's own routes (/api/auth/*) skip `authenticate`, so the early
// interceptor asks this guard before handing a request to Better Auth.
const { mockGetSession } = vi.hoisted(() => ({
  mockGetSession: vi.fn(),
}));

vi.mock('../auth.js', () => ({
  auth: { api: { getSession: mockGetSession } },
}));

import { isApiKeyAuthRouteBlocked } from '../middleware/readOnlyApiKeyGuard.js';

const KEY_HEADERS = { 'x-api-key': 'k'.repeat(64) };

describe('isApiKeyAuthRouteBlocked', () => {
  beforeEach(() => {
    mockGetSession.mockReset();
    mockGetSession.mockResolvedValue({
      user: { id: 'u1' },
      session: { id: 'key-1' },
    });
  });

  it('blocks a read-only or full-access API key on /api/auth/api-key/create', async () => {
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'POST',
        path: '/api/auth/api-key/create',
        headers: KEY_HEADERS,
      })
    ).resolves.toBe(true);
  });

  it('blocks an API key on passkey registration routes regardless of method', async () => {
    for (const method of ['GET', 'POST']) {
      for (const path of [
        '/api/auth/passkey/generate-register-options',
        '/api/auth/passkey/verify-registration',
      ]) {
        await expect(
          isApiKeyAuthRouteBlocked({ method, path, headers: KEY_HEADERS })
        ).resolves.toBe(true);
      }
    }
  });

  it('blocks an API key on /api/auth/admin/* routes regardless of method', async () => {
    for (const method of ['GET', 'POST']) {
      await expect(
        isApiKeyAuthRouteBlocked({
          method,
          path: '/api/auth/admin/list-users',
          headers: KEY_HEADERS,
        })
      ).resolves.toBe(true);
    }
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'GET',
        path: '/api/auth/x/../admin/list-users',
        headers: KEY_HEADERS,
      })
    ).resolves.toBe(true);
  });

  it('blocks an API key on /api/auth/change-password', async () => {
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'POST',
        path: '/api/auth/change-password',
        headers: KEY_HEADERS,
      })
    ).resolves.toBe(true);
  });

  it('lets an API key read GET /api/auth/get-session', async () => {
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'GET',
        path: '/api/auth/get-session',
        headers: KEY_HEADERS,
      })
    ).resolves.toBe(false);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('ignores requests without an API key (cookie sessions)', async () => {
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'POST',
        path: '/api/auth/api-key/create',
        headers: {},
      })
    ).resolves.toBe(false);
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'GET',
        path: '/api/auth/admin/list-users',
        headers: {},
      })
    ).resolves.toBe(false);
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('leaves an invalid key to Better Auth', async () => {
    mockGetSession.mockRejectedValue(new Error('INVALID_API_KEY'));
    await expect(
      isApiKeyAuthRouteBlocked({
        method: 'POST',
        path: '/api/auth/api-key/create',
        headers: KEY_HEADERS,
      })
    ).resolves.toBe(false);
  });
});
