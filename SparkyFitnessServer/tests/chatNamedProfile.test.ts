import express from 'express';
// @ts-expect-error supertest has no declarations in this package.
import request from 'supertest';
import { beforeEach, expect, it, vi } from 'vitest';
import chatRoutes from '../routes/chatRoutes.js';
import chatService from '../services/chatService.js';
import { cancelChatTurn, getChatTurnStatus } from '../models/chatRepository.js';

vi.mock('../models/chatRepository.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../models/chatRepository.js')>()),
  cancelChatTurn: vi.fn(),
  getChatTurnStatus: vi.fn(),
}));
vi.mock('../utils/actForUser.js', () => ({
  canActForUser: async (owner: string) => owner === 'family',
}));
vi.mock('../services/accountEventService.js', () => ({
  noteAccountAccess: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    // Another tab switched the session to a family member.
    req.userId = 'family';
    req.authenticatedUserId = 'signed-in';
    next();
  },
}));

const app = express();
app.use(express.json());
app.use('/api/chat', chatRoutes);
const TURN = '00000000-0000-4000-8000-000000000001';
const header = 'x-on-behalf-of-user-id';

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(chatService, 'getSparkyChatHistory').mockResolvedValue([]);
});

it.each([
  ['the profile the app names', 'signed-in', 'signed-in'],
  ["the session's when it names none", undefined, 'family'],
])('loads, joins and stops in %s', async (_name, named, profile) => {
  const send = (method: 'get' | 'post', path: string) => {
    const call = request(app)[method](`/api/chat${path}`);
    return named ? call.set(header, named) : call;
  };
  expect((await send('get', '/sparky-chat-history')).status).toBe(200);
  expect(
    vi.mocked(chatService.getSparkyChatHistory).mock.calls[0]!.slice(0, 2)
  ).toEqual(['signed-in', profile]);
  expect((await send('post', `/turns/${TURN}/stop`)).status).toBe(204);
  expect(cancelChatTurn).toHaveBeenCalledWith(
    expect.any(String),
    'signed-in',
    profile,
    TURN
  );
  // The key is derived from the profile too, so a join finds the same turn.
  expect((await send('get', `/turns/${TURN}/stream`)).status).toBe(404);
  expect(vi.mocked(getChatTurnStatus).mock.calls[0]![0]).toBe(
    vi.mocked(cancelChatTurn).mock.calls[0]![0]
  );
});

it('refuses a profile that is not shared', async () => {
  for (const [method, path] of [
    ['get', '/sparky-chat-history'],
    ['post', '/stream'],
    ['get', `/turns/${TURN}/stream`],
    ['post', `/turns/${TURN}/stop`],
  ] as const) {
    const call = request(app)[method](`/api/chat${path}`);
    const refused = await call.set(header, 'stranger');
    expect([path, refused.status]).toEqual([path, 403]);
  }
  expect(chatService.getSparkyChatHistory).not.toHaveBeenCalled();
  expect(cancelChatTurn).not.toHaveBeenCalled();
});

it("finds a coach's messages by an ID in capitals", async () => {
  const coach = 'abcdefab-1111-4111-8111-111111111111';
  const shown = await request(app)
    .get(`/api/chat/sparky-chat-history?coachId=${coach.toUpperCase()}`)
    .set(header, 'signed-in');
  expect(shown.status).toBe(200);
  expect(vi.mocked(chatService.getSparkyChatHistory).mock.calls[0]).toContain(
    coach
  );
});
