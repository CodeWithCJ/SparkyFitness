import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError } from 'better-auth/api';
import express from 'express';
// @ts-expect-error cookie-parser has no bundled types in this project
import cookieParser from 'cookie-parser';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';

const { getSession, getApiKeyAccess, listApiKeys, createApiKey, deleteApiKey } =
  vi.hoisted(() => ({
    getSession: vi.fn(),
    getApiKeyAccess: vi.fn(),
    listApiKeys: vi.fn(),
    createApiKey: vi.fn(),
    deleteApiKey: vi.fn(),
  }));

vi.mock('../auth.js', () => ({
  auth: { api: { getSession, listApiKeys, createApiKey, deleteApiKey } },
}));
vi.mock('../models/apiKeyRepository.js', () => ({ getApiKeyAccess }));
vi.mock('../models/userRepository.js', () => ({
  default: {
    ensureUserInitialization: vi.fn().mockResolvedValue(undefined),
    updateUserLastLogin: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isMfaMandatory: vi.fn().mockResolvedValue(false),
}));
vi.mock('../utils/actForUser.js', () => ({
  canActForUser: (active: string, actor: string) =>
    actor === 'alice' && active === 'bob',
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { authenticate } from '../middleware/authMiddleware.js';
import { demoRestrictionGuard } from '../middleware/demoGuardMiddleware.js';
import currentCredentialRoutes from '../routes/auth/currentCredentialRoutes.js';
import apiKeyRoutes from '../routes/auth/apiKeyRoutes.js';
import {
  clearApiKeySessionCache,
  getCachedSession,
} from '../utils/apiKeySessionCache.js';

const app = express();
app.use(express.json(), cookieParser());
app.use('/api/identity', currentCredentialRoutes);
app.use(authenticate, demoRestrictionGuard);
app.use('/api/identity', apiKeyRoutes);
const path = '/api/identity/current-credential';
const expiry = new Date('2099-01-01T00:00:00Z');
const read = 'r'.repeat(64);
const full = 'f'.repeat(64);
const legacy = 'l'.repeat(64);

describe('current credential with the application authentication middleware', () => {
  beforeEach(() => {
    clearApiKeySessionCache();
    vi.clearAllMocks();
    getSession.mockImplementation(async ({ headers }: { headers: Headers }) => {
      const key = headers.get('x-api-key');
      const id =
        key === read
          ? 'read'
          : key === full
            ? 'full'
            : key === legacy
              ? 'legacy'
              : null;
      if (!id && !headers.get('cookie')?.includes('sparky.session_token='))
        return null;
      return {
        user: {
          id: id === 'legacy' ? 'bob' : 'alice',
          email: 'private@example.com',
        },
        session: { id: id ?? 'session-id', expiresAt: expiry, token: 'secret' },
      };
    });
    getApiKeyAccess.mockImplementation(async (owner: string, id: string) => {
      if (owner === 'bob' && id === 'legacy')
        return { permissions: null, expires_at: null };
      if (owner !== 'alice') return undefined;
      return {
        permissions: JSON.stringify({
          sparky: id === 'read' ? ['read'] : ['read', 'write'],
        }),
        expires_at: expiry,
      };
    });
  });

  // The server boots on import. Check the mount order used by the app above.
  it('mounts inspection before the general authentication pass', () => {
    const source = readFileSync(
      new URL('../SparkyFitnessServer.ts', import.meta.url),
      'utf8'
    );
    const inspection = source.indexOf(
      "app.use('/api/identity', currentCredentialRoutes)"
    );
    const generalAuth = source.indexOf('authenticate(req, res, next)');
    expect(inspection).toBeGreaterThan(-1);
    expect(inspection).toBeLessThan(generalAuth);
  });

  it.each([
    [read, 'alice', 'read', expiry.toISOString()],
    [full, 'alice', 'full', expiry.toISOString()],
    [legacy, 'bob', 'full', null],
  ] as const)(
    'reports only the presented key’s scope and actual expiry (%s)',
    async (key, owner, scope, expiresAt) => {
      const result = await request(app)
        .get(path)
        .set('X-API-Key', key)
        .expect(200);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body).toEqual({
        authenticatedUserId: owner,
        activeUserId: owner,
        credentialType: 'apiKey',
        scope,
        expiresAt,
      });
      expect(getSession).toHaveBeenCalledTimes(1);
      expect(getApiKeyAccess).toHaveBeenCalledTimes(1);
      expect(listApiKeys).not.toHaveBeenCalled();
    }
  );

  it('keeps the actor and key scope when switching to an authorized profile', async () => {
    const result = await request(app)
      .get(path)
      .set('Authorization', 'Bearer ' + read)
      .set('Cookie', 'sparky_active_user_id=bob')
      .expect(200);
    expect(result.body).toMatchObject({
      authenticatedUserId: 'alice',
      activeUserId: 'bob',
      scope: 'read',
      credentialType: 'apiKey',
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(getApiKeyAccess).toHaveBeenCalledExactlyOnceWith('alice', 'read');
  });

  it('applies demo restrictions to the authenticated account', async () => {
    vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', 'true');
    vi.stubEnv('SPARKY_FITNESS_DEMO_EMAIL', 'private@example.com');
    try {
      const result = await request(app)
        .get(path)
        .set('X-API-Key', read)
        .set('Content-Type', 'multipart/form-data')
        .expect(403);
      expect(result.body.code).toBe('DEMO_UPLOAD_RESTRICTED');
      expect(getSession).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not use an ambient session to validate an invalid key', async () => {
    await request(app)
      .get(path)
      .set('X-API-Key', 'invalid')
      .set('Cookie', 'sparky.session_token=session')
      .expect(401);
  });

  it('refuses missing credentials and caller-selected identity or credential fields', async () => {
    await request(app)
      .get(path)
      .expect(401)
      .expect('Cache-Control', 'no-store');
    await request(app)
      .get(path)
      .set('X-API-Key', read)
      .query({ keyId: 'full' })
      .expect(400);
    await request(app)
      .get(path)
      .set('X-API-Key', read)
      .send({ userId: 'bob' })
      .expect(400);
    await request(app)
      .get(path)
      .set('X-API-Key', read)
      .set('x-on-behalf-of-user-id', 'bob')
      .expect(400);
  });

  it.each([
    { 'X-API-Key': read, Authorization: 'Bearer ' + full },
    { 'X-API-Key': full, Authorization: 'Bearer ' + read },
    { Authorization: ['Bearer ' + read, 'Bearer ' + full] },
    { 'X-API-Key': [read, full] },
    { Authorization: 'Bearer ' + full + ' extra' },
  ])(
    'rejects ambiguous or malformed credentials before authentication (case %#)',
    async (headers) => {
      await request(app)
        .get(path)
        .set(headers)
        .expect(400)
        .expect('Cache-Control', 'no-store');
      expect(getSession).not.toHaveBeenCalled();
      expect(getApiKeyAccess).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['KEY_DISABLED', 403],
    ['KEY_EXPIRED', 401],
    ['INVALID_API_KEY', 401],
    ['RATE_LIMITED', 429],
  ] as const)('rechecks a cached key and handles %s', async (code, status) => {
    await request(app).get(path).set('X-API-Key', full).expect(200);
    expect(getCachedSession(full)).not.toBeNull();
    getSession.mockRejectedValueOnce(
      APIError.from('UNAUTHORIZED', { code, message: code })
    );
    await request(app)
      .get(path)
      .set('X-API-Key', full)
      .expect(status)
      .expect('Cache-Control', 'no-store');
    expect(getCachedSession(full)).toBeNull();
  });

  it('refuses a key removed between authentication and the scope lookup', async () => {
    getApiKeyAccess.mockResolvedValueOnce(undefined);
    await request(app).get(path).set('X-API-Key', full).expect(401);
  });

  it('distinguishes an unavailable database from a denied key', async () => {
    getApiKeyAccess.mockRejectedValueOnce(
      Object.assign(new Error('unavailable'), { code: 'ECONNREFUSED' })
    );
    await request(app)
      .get(path)
      .set('X-API-Key', full)
      .expect(503)
      .expect('Retry-After', '5');
  });

  it.each([read, full])(
    'reserves listing and management for interactive sessions (%s)',
    async (key) => {
      const auth = { Authorization: 'Bearer ' + key };
      await request(app)
        .get('/api/identity/user-api-keys')
        .set(auth)
        .expect(403);
      await request(app)
        .post('/api/identity/user/generate-api-key')
        .set(auth)
        .send({ name: 'New key' })
        .expect(403);
      await request(app)
        .delete('/api/identity/user/api-key/other')
        .set(auth)
        .expect(403);
      expect(listApiKeys).not.toHaveBeenCalled();
      expect(createApiKey).not.toHaveBeenCalled();
      expect(deleteApiKey).not.toHaveBeenCalled();
    }
  );

  it('lets a signed-in owner inspect the session and manage keys', async () => {
    const cookie = 'sparky.session_token=session';
    const result = await request(app)
      .get(path)
      .set('Cookie', cookie)
      .expect(200);
    expect(result.body).toEqual({
      authenticatedUserId: 'alice',
      activeUserId: 'alice',
      credentialType: 'session',
      scope: 'full',
      expiresAt: expiry.toISOString(),
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(getApiKeyAccess).not.toHaveBeenCalled();
    listApiKeys.mockResolvedValueOnce({
      apiKeys: [{ id: 'read' }, { id: 'full' }],
    });
    await request(app)
      .get('/api/identity/user-api-keys')
      .set('Cookie', cookie)
      .expect(200, [{ id: 'read' }, { id: 'full' }]);
    createApiKey.mockResolvedValueOnce({ id: 'new' });
    await request(app)
      .post('/api/identity/user/generate-api-key')
      .set('Cookie', cookie)
      .send({ name: 'New key' })
      .expect(201);
    await request(app)
      .delete('/api/identity/user/api-key/new')
      .set('Cookie', cookie)
      .expect(200);
  });
});
