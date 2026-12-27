import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import { createTestApp, getSession } from './helpers/createTestApp.js';

const mocks = vi.hoisted(() => ({
  updateUserEmail: vi.fn(),
  updateShare: vi.fn(),
  requestShare: vi.fn(),
  deleteShare: vi.fn(),
}));

vi.mock('../models/apiKeyRepository.js', () => ({
  getApiKeyAccess: vi.fn(async () => ({
    permissions: null,
    expires_at: null,
  })),
}));
vi.mock('../services/authService.js', async (original) => {
  const actual = await original<typeof import('../services/authService.js')>();
  return {
    ...actual,
    default: { ...actual.default, updateUserEmail: mocks.updateUserEmail },
  };
});
vi.mock('../services/familyShareService.js', async (original) => ({
  ...(await original<typeof import('../services/familyShareService.js')>()),
  updateShare: mocks.updateShare,
  requestShare: mocks.requestShare,
  deleteShare: mocks.deleteShare,
}));

const app = createTestApp();

const shareUrl =
  '/api/identity/family-access/11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  getSession.mockResolvedValue({
    user: { id: 'person', lastLoginAt: new Date() },
    session: { id: 'session', createdAt: new Date() },
  });
  mocks.updateUserEmail.mockResolvedValue(true);
  mocks.updateShare.mockResolvedValue({ id: 'share' });
});

describe('routes that need an interactive session', () => {
  it.each([
    ['post', '/api/identity/update-email', { newEmail: 'new@example.com' }],
    ['post', '/api/identity/mfa/email-toggle', { enabled: true }],
    ['post', '/api/identity/family-access', { family_email: 'a@example.com' }],
    ['put', shareUrl, { access_permissions: { can_manage_diary: true } }],
  ] as const)('refuses an API key on %s %s', async (method, url, body) => {
    const agent = request(app);
    const res = await agent[method](url)
      .set('x-api-key', 'a-full-access-key')
      .send(body);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/API key/);
    expect(mocks.updateUserEmail).not.toHaveBeenCalled();
    expect(mocks.requestShare).not.toHaveBeenCalled();
    expect(mocks.updateShare).not.toHaveBeenCalled();
  });

  it('lets a signed-in session through', async () => {
    await request(app)
      .post('/api/identity/update-email')
      .send({ newEmail: 'new@example.com' })
      .expect(200);
    await request(app)
      .put(shareUrl)
      .send({ access_permissions: { can_manage_diary: true } })
      .expect(200);
    expect(mocks.updateUserEmail).toHaveBeenCalledOnce();
    expect(mocks.updateShare).toHaveBeenCalledOnce();
  });
});
