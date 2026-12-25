import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APIError } from 'better-auth/api';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';
import {
  apiKeyManagement,
  createTestApp,
  getSession,
} from './helpers/createTestApp.js';
import {
  clearApiKeySessionCache,
  getCachedSession,
} from '../utils/apiKeySessionCache.js';

const { listApiKeys, createApiKey, deleteApiKey } = apiKeyManagement;
const getApiKeyAccess = vi.hoisted(() => vi.fn());
vi.mock('../models/apiKeyRepository.js', () => ({ getApiKeyAccess }));
vi.mock('../models/userRepository.js', () => ({
  default: {
    ensureUserInitialization: vi.fn().mockResolvedValue(undefined),
    updateUserLastLogin: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../utils/actForUser.js', () => ({
  canActForUser: (active: string, actor: string) =>
    actor === 'alice' && active === 'bob',
}));

const app = createTestApp();
const path = '/api/identity/current-credential';
const expiry = new Date('2099-01-01T00:00:00Z');
const read = 'r'.repeat(64);
const full = 'f'.repeat(64);
const legacy = 'l'.repeat(64);
const proxyBasic = 'Basic ' + Buffer.from('proxy:test').toString('base64');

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

  it('authenticates a Bearer key exactly once through the registered app', async () => {
    const result = await request(app)
      .get(path)
      .set('Authorization', 'Bearer ' + read)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(result.body).toEqual({
      authenticatedUserId: 'alice',
      activeUserId: 'alice',
      credentialType: 'apiKey',
      scope: 'read',
      expiresAt: expiry.toISOString(),
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(getApiKeyAccess).toHaveBeenCalledExactlyOnceWith('alice', 'read');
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

  it.each([
    ['X-API-Key', read, 'apiKey', 'read'],
    ['Cookie', 'sparky.session_token=session', 'session', 'full'],
  ])(
    'ignores proxy Basic auth when authenticating via %s',
    async (header, value, credentialType, scope) => {
      const result = await request(app)
        .get(path)
        .set('Authorization', proxyBasic)
        .set(header, value)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(result.body).toMatchObject({ credentialType, scope });
      expect(getSession).toHaveBeenCalledTimes(1);
      expect(getSession.mock.calls[0][0].headers.has('authorization')).toBe(
        false
      );
    }
  );

  it('requires a SparkyFitness credential even behind a Basic auth proxy', async () => {
    await request(app).get(path).set('Authorization', proxyBasic).expect(401);
  });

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
    const previousMode = process.env.SPARKY_FITNESS_DEMO_MODE;
    const previousEmail = process.env.SPARKY_FITNESS_DEMO_EMAIL;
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
      vi.stubEnv('SPARKY_FITNESS_DEMO_MODE', previousMode);
      vi.stubEnv('SPARKY_FITNESS_DEMO_EMAIL', previousEmail);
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
    { Authorization: [proxyBasic, 'Bearer ' + read] },
    { Authorization: ['Bearer ' + read, proxyBasic] },
    { Authorization: [proxyBasic, proxyBasic] },
    { Authorization: proxyBasic + ', Bearer ' + read },
    { Authorization: 'Basic', 'X-API-Key': read },
    { Authorization: 'Digest example', 'X-API-Key': read },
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
