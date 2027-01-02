import { beforeAll, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import { randomUUID } from 'node:crypto';
import { createTestApp, getSession } from './helpers/createTestApp.js';

vi.mock('../services/achievementService.js', () => ({
  achievementsEnabled: vi.fn(async () => false),
  getOverview: vi.fn(),
  leaveLeaderboard: vi.fn(),
}));

import * as achievementService from '../services/achievementService.js';

// The routes as the server mounts them, with its own authentication.
describe('achievement routes in the app', () => {
  const userId = randomUUID();
  const base = '/api/v2/achievements';
  let app: ReturnType<typeof createTestApp>;

  beforeAll(() => {
    getSession.mockResolvedValue({
      user: { id: userId, lastLoginAt: new Date() },
    });
    app = createTestApp();
  });

  it('lets a member leave, and refuses the rest, while the server has it off', async () => {
    await request(app).delete(`${base}/leaderboard/membership`).expect(204);
    expect(achievementService.leaveLeaderboard).toHaveBeenCalledWith(userId);
    await request(app).get(base).expect(403);
    expect(achievementService.getOverview).not.toHaveBeenCalled();
  });
});
