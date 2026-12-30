import express from 'express';
// @ts-expect-error supertest has no declarations in this package.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import sparkyChatRoutes from '../routes/v2/sparkyChatRoutes.js';
import {
  createSparkyChat,
  deleteSparkyChat,
  listSparkyChats,
  renameSparkyChat,
} from '../models/chatRepository.js';

vi.mock('../models/chatRepository.js', () => ({
  createSparkyChat: vi.fn(),
  deleteSparkyChat: vi.fn(),
  listSparkyChats: vi.fn(),
  renameSparkyChat: vi.fn(),
}));
vi.mock('../middleware/ipRateLimit.js', () => ({
  makeIpRateLimit: () => (_req: unknown, _res: unknown, next: () => void) =>
    next(),
}));
vi.mock('../utils/actForUser.js', () => ({ canActForUser: async () => false }));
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
    req.userId = 'family';
    req.authenticatedUserId = 'signed-in';
    next();
  },
}));

const app = express();
app.use(express.json());
app.use('/api/v2/chats', sparkyChatRoutes);
const CHAT = '00000000-0000-4000-8000-000000000001';

describe('/api/v2/chats', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(renameSparkyChat).mockResolvedValue(true);
    vi.mocked(deleteSparkyChat).mockResolvedValue(true);
  });

  it("lists and creates the signed-in person's chats in the active account", async () => {
    const chats = [
      { id: null, title: 'Hi', last_message_at: '2026-01-01T00:00:00.000Z' },
    ];
    vi.mocked(listSparkyChats).mockResolvedValue(chats);
    vi.mocked(createSparkyChat).mockResolvedValue(CHAT);

    expect((await request(app).get('/api/v2/chats')).body).toEqual({ chats });
    const created = await request(app).post('/api/v2/chats');
    expect([created.status, created.body]).toEqual([201, { id: CHAT }]);
    expect(listSparkyChats).toHaveBeenCalledWith('signed-in', 'family');
    expect(createSparkyChat).toHaveBeenCalledWith('signed-in', 'family');
  });

  it.each([
    [CHAT, CHAT],
    ['original', null],
  ])('renames and deletes %s', async (path, id) => {
    const url = `/api/v2/chats/${path}`;
    const renamed = await request(app).patch(url).send({ title: ' Meals ' });
    expect(renamed.status).toBe(204);
    expect((await request(app).delete(url)).status).toBe(204);
    expect(renameSparkyChat).toHaveBeenCalledWith(
      'signed-in',
      'family',
      id,
      'Meals'
    );
    expect(deleteSparkyChat).toHaveBeenCalledWith('signed-in', 'family', id);
  });

  it('answers 404 for a chat that is not theirs', async () => {
    vi.mocked(renameSparkyChat).mockResolvedValue(false);
    vi.mocked(deleteSparkyChat).mockResolvedValue(false);
    const url = `/api/v2/chats/${CHAT}`;
    expect((await request(app).patch(url).send({ title: 'A' })).status).toBe(
      404
    );
    expect((await request(app).delete(url)).status).toBe(404);
  });

  // "original" exists in every profile, so an app names the one it means.
  it('keeps to the profile an app names, or refuses', async () => {
    const remove = (profile: string) =>
      request(app)
        .delete('/api/v2/chats/original')
        .set('x-on-behalf-of-user-id', profile);
    expect((await remove('no-longer-shared')).status).toBe(403);
    expect(deleteSparkyChat).not.toHaveBeenCalled();
    // Saved account IDs are compared as lower-case text.
    expect((await remove('SIGNED-IN')).status).toBe(204);
    expect(deleteSparkyChat).toHaveBeenCalledWith(
      'signed-in',
      'signed-in',
      null
    );
  });

  it('refuses a bad ID or title', async () => {
    const url = `/api/v2/chats/${CHAT}`;
    for (const title of ['  ', 'a'.repeat(101), undefined]) {
      expect((await request(app).patch(url).send({ title })).status).toBe(400);
    }
    expect((await request(app).delete('/api/v2/chats/nope')).status).toBe(400);
    expect(renameSparkyChat).not.toHaveBeenCalled();
    expect(deleteSparkyChat).not.toHaveBeenCalled();
  });
});
