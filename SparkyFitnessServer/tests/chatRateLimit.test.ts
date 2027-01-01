import { randomUUID } from 'node:crypto';
// @ts-expect-error supertest has no declarations in this package.
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createTestApp, getSession } from './helpers/createTestApp.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/userRepository.js', () => ({
  default: { ensureUserInitialization: vi.fn() },
}));

const app = createTestApp();
// Refused as invalid right after the limit, so that nothing is read or sent.
const ask = async (method: 'get' | 'post', path: string) =>
  (await request(app)[method](`/api/chat${path}`).send({})).status;
const askOften = async (method: 'get' | 'post', path: string) => {
  const answers = new Set<number>();
  for (let asked = 0; asked < 300; asked += 50)
    for (const status of await Promise.all(
      Array.from({ length: 50 }, () => ask(method, path))
    ))
      answers.add(status);
  return [...answers];
};

it('limits how often an address may ask, and sending apart from reading', async () => {
  // Nobody is signed in: refused before the limit, and not counted.
  expect(await askOften('get', '/turns/x/stream')).toEqual([401]);
  expect(await ask('get', '/turns/x/stream')).toBe(401);

  getSession.mockResolvedValue({
    user: { id: randomUUID(), lastLoginAt: new Date() },
  });
  expect(await askOften('get', '/turns/x/stream')).toEqual([400]);
  expect(await ask('get', '/turns/x/stream')).toBe(429);
  expect(await ask('get', '/sparky-chat-history')).toBe(429);

  expect(await askOften('post', '/turns/x/stop')).toEqual([400]);
  expect(await ask('post', '/turns/x/stop')).toBe(429);
  const refused = await request(app).post('/api/chat/stream').send({});
  expect(refused.status).toBe(429);
  expect(refused.body.error).toMatch(/too many requests/i);
});
