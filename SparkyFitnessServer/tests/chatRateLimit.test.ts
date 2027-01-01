import express from 'express';
// @ts-expect-error supertest has no declarations in this package.
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import chatRoutes from '../routes/chatRoutes.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
// Nobody is signed in: the limit comes first.
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (_req: express.Request, res: express.Response) =>
    res.sendStatus(401),
}));

const app = express();
app.use('/api/chat', chatRoutes);
const turn = '/turns/00000000-0000-4000-8000-000000000001';
const ask = async (method: 'get' | 'post', path: string) =>
  (await request(app)[method](`/api/chat${path}`)).status;

it('limits how often an address may ask, and sending apart from reading', async () => {
  for (let asked = 0; asked < 300; asked += 50) {
    const answers = await Promise.all(
      Array.from({ length: 50 }, () => ask('get', `${turn}/stream`))
    );
    expect(new Set(answers)).toEqual(new Set([401]));
  }
  expect(await ask('get', `${turn}/stream`)).toBe(429);
  expect(await ask('get', '/sparky-chat-history')).toBe(429);

  expect(await ask('post', '/stream')).toBe(401);
  for (let asked = 1; asked < 300; asked++) await ask('post', `${turn}/stop`);
  expect(await ask('post', `${turn}/stop`)).toBe(429);
  const refused = await request(app).post('/api/chat/stream');
  expect(refused.status).toBe(429);
  expect(refused.body.error).toMatch(/too many requests/i);
});
