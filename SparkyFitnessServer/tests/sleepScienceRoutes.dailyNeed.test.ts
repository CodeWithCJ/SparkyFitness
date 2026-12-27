import express, { type RequestHandler } from 'express';
// @ts-expect-error TS7016: supertest has no declarations in this workspace.
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import router from '../routes/sleepScienceRoutes.js';
import sleepScienceService from '../services/sleepScienceService.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: ((req, _res, next) => {
    req.userId = 'active';
    next();
  }) satisfies RequestHandler,
}));
vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn().mockResolvedValue(true),
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../services/sleepScienceService.js', () => ({
  default: { getDailyNeed: vi.fn().mockResolvedValue({ total_need: 8 }) },
}));

const app = express().use(router);

describe('GET /sleep-science/daily-need', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ['', 'active'],
    ['&targetUserId=undefined', 'active'],
    ['&targetUserId=family', 'family'],
  ])(
    'uses the same account for timezone and sleep need (%s)',
    async (query, user) => {
      await request(app).get(`/daily-need?date=2026-11-04${query}`).expect(200);
      expect(loadUserTimezone).toHaveBeenCalledExactlyOnceWith(user);
      expect(sleepScienceService.getDailyNeed).toHaveBeenCalledExactlyOnceWith(
        user,
        '2026-11-04'
      );
    }
  );

  it('rejects repeated targets before reading a timezone or sleep need', async () => {
    await request(app)
      .get('/daily-need?targetUserId=active&targetUserId=family')
      .expect(400);
    expect(loadUserTimezone).not.toHaveBeenCalled();
    expect(sleepScienceService.getDailyNeed).not.toHaveBeenCalled();
  });
});
