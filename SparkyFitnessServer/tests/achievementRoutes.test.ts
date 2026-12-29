import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../services/achievementService.js', () => ({
  achievementsEnabled: vi.fn(),
  getOverview: vi.fn(),
  getHistory: vi.fn(),
  markSeen: vi.fn(),
  joinLeaderboard: vi.fn(),
  leaveLeaderboard: vi.fn(),
  getLeaderboard: vi.fn(),
  getEvents: vi.fn(),
}));
const auth = vi.hoisted(() => ({ userId: 'owner', actor: 'owner' }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = auth.userId;
    req.authenticatedUserId = auth.actor;
    req.originalUserId = auth.actor;
    next();
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import achievementRoutes from '../routes/v2/achievementRoutes.js';
import * as achievementService from '../services/achievementService.js';

const svc = vi.mocked(achievementService);
const app = express();
app.use(express.json());
app.use('/a', achievementRoutes);
app.use(errorHandler);

beforeEach(() => {
  vi.clearAllMocks();
  auth.userId = 'owner';
  auth.actor = 'owner';
  svc.achievementsEnabled.mockResolvedValue(true);
});

describe('achievement routes', () => {
  it('refuses everything but the status while the admin has it off', async () => {
    svc.achievementsEnabled.mockResolvedValue(false);
    expect((await request(app).get('/a/status')).body).toEqual({
      enabled: false,
    });
    const res = await request(app).get('/a');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACHIEVEMENTS_DISABLED');
    expect(svc.getOverview).not.toHaveBeenCalled();
  });

  it('lets a member leave the board while the admin has it off', async () => {
    svc.achievementsEnabled.mockResolvedValue(false);
    const res = await request(app).delete('/a/leaderboard/membership');
    expect(res.status).toBe(204);
    expect(svc.leaveLeaderboard).toHaveBeenCalledWith('owner');
  });

  it('refuses someone acting for the owner', async () => {
    auth.actor = 'delegate';
    for (const call of [
      request(app).get('/a'),
      request(app).get('/a/leaderboard'),
      request(app).post('/a/leaderboard/membership').send({ handle: 'xavier' }),
    ])
      expect((await call).status).toBe(403);
    expect(svc.joinLeaderboard).not.toHaveBeenCalled();
  });

  it('checks dates, periods, names and seen badges', async () => {
    for (const q of [
      '',
      '?from=2027-02-30&to=2027-03-01',
      '?from=2027-02-02&to=2027-02-01',
    ])
      expect((await request(app).get(`/a/history${q}`)).status).toBe(400);
    expect((await request(app).get('/a/leaderboard?period=all')).status).toBe(
      400
    );
    for (const handle of ['  ', 'cj', 'has space', 'é_name'])
      expect(
        (await request(app).post('/a/leaderboard/membership').send({ handle }))
          .status
      ).toBe(400);
    expect(
      (
        await request(app)
          .post('/a/seen')
          .send({ badges: [{ badge: 'x' }] })
      ).status
    ).toBe(400);
  });

  it('lists events for the owner only', async () => {
    svc.getEvents.mockResolvedValue({ events: [] });
    expect((await request(app).get('/a/events')).body).toEqual({ events: [] });
    expect(svc.getEvents).toHaveBeenCalledWith('owner');
    auth.actor = 'delegate';
    expect((await request(app).get('/a/events')).status).toBe(403);
  });

  it('passes valid calls on', async () => {
    svc.getHistory.mockResolvedValue({ days: [] });
    expect(
      (await request(app).get('/a/history?from=2027-01-01&to=2027-01-31'))
        .status
    ).toBe(200);
    expect(svc.getHistory).toHaveBeenCalledWith(
      'owner',
      '2027-01-01',
      '2027-01-31'
    );
    expect(
      (
        await request(app)
          .post('/a/leaderboard/membership')
          .send({ handle: ' Sam ' })
      ).status
    ).toBe(204);
    expect(svc.joinLeaderboard).toHaveBeenCalledWith('owner', 'sam');
    expect(
      (await request(app).delete('/a/leaderboard/membership')).status
    ).toBe(204);
  });
});
