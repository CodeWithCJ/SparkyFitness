import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { addDays, todayInZone } from '@workspace/shared';
import engagementRepository from '../models/engagementRepository.js';
import reportRoutesV2 from '../routes/v2/reportRoutes.js';

const actor = vi.hoisted(() => ({ userId: 'user-1' }));
const timeOff = vi.hoisted(() => ({
  pauses: [] as { start: string; end: string | null }[],
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = actor.userId;
    req.authenticatedUserId = 'user-1';
    next();
  },
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../models/engagementRepository.js', () => ({
  default: { getLoggedDates: vi.fn() },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../services/trainingBreakService.js', () => ({
  getTimeOffStateOrNone: vi.fn(async () => ({ pauses: timeOff.pauses })),
}));
vi.mock('../models/yearInReviewRepository.js', () => ({ default: {} }));
vi.mock('../models/exerciseEntry.js', () => ({ default: {} }));
vi.mock('../services/alcoholWeekService.js', () => ({ default: {} }));
vi.mock('../services/hydrationNutritionRangeService.js', () => ({
  default: {},
}));
vi.mock('../services/compareService.js', () => ({ default: {} }));

const getLoggedDates = vi.mocked(engagementRepository.getLoggedDates);

const app = express();
app.use('/v2/reports', reportRoutesV2);

describe('GET /v2/reports/logging-streak', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actor.userId = 'user-1';
    timeOff.pauses = [];
  });

  it('returns the current and longest streak', async () => {
    const today = todayInZone('UTC');
    getLoggedDates.mockResolvedValue(
      [0, 1, 10, 11, 12].map((ago) => ({ entry_date: addDays(today, -ago) }))
    );

    const res = await request(app).get('/v2/reports/logging-streak');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ current: 2, longest: 3 });
    expect(getLoggedDates).toHaveBeenCalledWith('user-1');
  });

  it('does not let a day off break the current streak', async () => {
    const today = todayInZone('UTC');
    getLoggedDates.mockResolvedValue(
      [0, 3, 4].map((ago) => ({ entry_date: addDays(today, -ago) }))
    );
    timeOff.pauses = [{ start: addDays(today, -2), end: addDays(today, -1) }];

    const res = await request(app).get('/v2/reports/logging-streak');

    expect(res.body.current).toBe(3);
  });

  it('is refused for someone acting on the owner’s behalf', async () => {
    actor.userId = 'user-2';

    const res = await request(app).get('/v2/reports/logging-streak');

    expect(res.status).toBe(403);
    expect(getLoggedDates).not.toHaveBeenCalled();
  });
});
