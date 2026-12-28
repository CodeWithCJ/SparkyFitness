import type { IncomingHttpHeaders } from 'node:http';
import { describe, expect, it } from 'vitest';
import { isApiKeyAuthRouteBlocked } from '../middleware/readOnlyApiKeyGuard.js';

// Better Auth's own routes (/api/auth/*) skip `authenticate`, so the early
// interceptor asks this guard before handing a request to Better Auth.
const KEY_HEADERS: IncomingHttpHeaders = { 'x-api-key': 'k'.repeat(64) };

const blocked = (method: string, path: string, headers = KEY_HEADERS) =>
  isApiKeyAuthRouteBlocked({ method, path, headers });

describe('isApiKeyAuthRouteBlocked', () => {
  it('lets an API key reach GET /api/auth/get-session and /api/auth/ok', () => {
    expect(blocked('GET', '/api/auth/get-session')).toBe(false);
    expect(blocked('HEAD', '/api/auth/get-session/')).toBe(false);
    expect(blocked('get', '/api/auth/get-session')).toBe(false);
    expect(blocked('GET', '/api/auth//get-session')).toBe(false);
    expect(blocked('GET', '/api/auth/ok')).toBe(false);
  });

  it('blocks an API key on account writes', () => {
    for (const path of [
      '/api/auth/api-key/create',
      '/api/auth/change-password',
      '/api/auth/sign-out',
      '/api/auth/revoke-sessions',
      '/api/auth/update-user',
    ]) {
      expect(blocked('POST', path)).toBe(true);
    }
  });

  it('blocks an API key on account reads', () => {
    for (const path of [
      '/api/auth/list-sessions',
      '/api/auth/list-sessions/',
      '//api/auth//list-sessions',
      '/api/auth/x/../list-sessions',
      '/api/auth/list-accounts',
      '/api/auth/account-info',
      '/api/auth/api-key/list',
      '/api/auth/passkey/list-user-passkeys',
    ]) {
      for (const method of ['GET', 'HEAD']) {
        expect(blocked(method, path)).toBe(true);
      }
    }
  });

  it('blocks an API key on passkey registration and admin routes', () => {
    for (const method of ['GET', 'POST']) {
      for (const path of [
        '/api/auth/passkey/generate-register-options',
        '/api/auth/passkey/verify-registration',
        '/api/auth/admin/list-users',
        '/api/auth/x/../admin/list-users',
      ]) {
        expect(blocked(method, path)).toBe(true);
      }
    }
  });

  it('blocks a write to an allowed read path and any other route', () => {
    expect(blocked('POST', '/api/auth/get-session')).toBe(true);
    expect(blocked('GET', '/api/auth/get-session/extra')).toBe(true);
    expect(blocked('GET', '/api/auth/some-future-route')).toBe(true);
    expect(blocked('GET', '/api/auth/List-Sessions')).toBe(true);
    // A leading '//' parses as a host, so the path never matches the list.
    expect(blocked('GET', '//api/auth//get-session')).toBe(true);
  });

  it('blocks a key whatever its value or form, without looking it up', () => {
    expect(
      blocked('GET', '/api/auth/list-sessions', { 'x-api-key': 'not-a-key' })
    ).toBe(true);
    expect(
      isApiKeyAuthRouteBlocked({
        method: 'GET',
        path: '/api/auth/list-sessions',
        headers: { 'x-api-key': ['a', 'b'] },
      })
    ).toBe(true);
  });

  it('ignores requests without an API key (cookie sessions)', () => {
    const none: IncomingHttpHeaders = {};
    expect(blocked('POST', '/api/auth/api-key/create', none)).toBe(false);
    expect(blocked('GET', '/api/auth/admin/list-users', none)).toBe(false);
    expect(blocked('GET', '/api/auth/list-sessions', none)).toBe(false);
    expect(blocked('GET', '/api/auth/list-sessions', { 'x-api-key': '' })).toBe(
      false
    );
  });
});
