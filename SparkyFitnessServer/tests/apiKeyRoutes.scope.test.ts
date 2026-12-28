import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS(7016): no types for supertest
import request from 'supertest';
import express from 'express';

// The scope is chosen when the key is created (#2678).
const { mockCreateApiKey, mockDeleteApiKey } = vi.hoisted(() => ({
  mockCreateApiKey: vi.fn(),
  mockDeleteApiKey: vi.fn(),
}));

vi.mock('../auth.js', () => ({
  auth: {
    api: { createApiKey: mockCreateApiKey, deleteApiKey: mockDeleteApiKey },
  },
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: {
      authenticatedUserId?: string;
      userId?: string;
      viaApiKey?: boolean;
      headers: Record<string, string | undefined>;
    },
    _res: unknown,
    next: () => void
  ) => {
    req.viaApiKey = req.headers['x-test-via-api-key'] === '1';
    req.authenticatedUserId = 'u1';
    req.userId = 'u1';
    next();
  },
}));
vi.mock('../middleware/demoGuardMiddleware.js', () => ({
  demoGuard: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import apiKeyRoutes from '../routes/auth/apiKeyRoutes.js';

const app = express();
app.use(express.json());
app.use('/identity', apiKeyRoutes);

describe('POST /identity/user/generate-api-key scope (#2678)', () => {
  beforeEach(() => {
    mockCreateApiKey.mockReset();
    mockCreateApiKey.mockResolvedValue({
      id: 'key-1',
      key: 'secret',
      name: 'n',
      createdAt: '2026-10-07',
    });
  });

  it('creates a read-only key', async () => {
    const res = await request(app)
      .post('/identity/user/generate-api-key')
      .send({ name: 'Claude', scope: 'read' });
    expect(res.status).toBe(201);
    expect(res.body.apiKey.scope).toBe('read');
    expect(mockCreateApiKey).toHaveBeenCalledWith({
      body: expect.objectContaining({
        userId: 'u1',
        name: 'Claude',
        permissions: { sparky: ['read'] },
      }),
    });
  });

  it('defaults to full access and a one-year expiry', async () => {
    const res = await request(app)
      .post('/identity/user/generate-api-key')
      .send({ name: 'Shortcut' });
    expect(res.status).toBe(201);
    expect(res.body.apiKey.scope).toBe('full');
    expect(mockCreateApiKey.mock.calls[0][0].body).toMatchObject({
      permissions: { sparky: ['read', 'write'] },
      expiresIn: 31536000,
    });
  });

  it('passes a null expiry through as never expiring', async () => {
    await request(app)
      .post('/identity/user/generate-api-key')
      .send({ name: 'Shortcut', expiresIn: null });
    expect(mockCreateApiKey.mock.calls[0][0].body.expiresIn).toBeNull();
  });

  it.each([
    [{}],
    [{ name: '' }],
    [{ name: 'x', scope: 'admin' }],
    [{ name: 'x', expiresIn: -5 }],
  ])('rejects an invalid body %j with 400', async (body) => {
    const res = await request(app)
      .post('/identity/user/generate-api-key')
      .send(body);
    expect(res.status).toBe(400);
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });
});

describe('API keys cannot manage API keys', () => {
  beforeEach(() => {
    mockCreateApiKey.mockReset();
    mockDeleteApiKey.mockReset();
    mockDeleteApiKey.mockResolvedValue({ success: true });
  });

  it('refuses creating a key when the request used an API key', async () => {
    const res = await request(app)
      .post('/identity/user/generate-api-key')
      .set('x-test-via-api-key', '1')
      .send({ name: 'successor' });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/Sign in to manage API keys/);
    expect(mockCreateApiKey).not.toHaveBeenCalled();
  });

  it('refuses deleting a key when the request used an API key', async () => {
    const res = await request(app)
      .delete('/identity/user/api-key/key-2')
      .set('x-test-via-api-key', '1');
    expect(res.status).toBe(403);
    expect(mockDeleteApiKey).not.toHaveBeenCalled();
  });

  it('still lets a signed-in session create a key', async () => {
    mockCreateApiKey.mockResolvedValue({
      id: 'k',
      key: 's',
      name: 'n',
      createdAt: '2026-12-22',
    });
    const res = await request(app)
      .post('/identity/user/generate-api-key')
      .send({ name: 'n' });
    expect(res.status).toBe(201);
  });
});
