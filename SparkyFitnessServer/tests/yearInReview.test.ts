import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import yearInReviewRepository, {
  type YearInReviewRows,
} from '../models/yearInReviewRepository.js';
import reportRoutesV2 from '../routes/v2/reportRoutes.js';

const actor = vi.hoisted(() => ({ userId: 'user-1' }));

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
vi.mock('../models/yearInReviewRepository.js', () => ({
  default: { getYearInReviewRows: vi.fn() },
}));
vi.mock('../models/exerciseEntry.js', () => ({ default: {} }));
vi.mock('../services/alcoholWeekService.js', () => ({ default: {} }));
vi.mock('../services/hydrationNutritionRangeService.js', () => ({
  default: {},
}));
vi.mock('../services/compareService.js', () => ({ default: {} }));

const getRows = vi.mocked(yearInReviewRepository.getYearInReviewRows);

const app = express();
app.use('/v2/reports', reportRoutesV2);

const empty: YearInReviewRows = {
  months: [],
  trainedDays: [],
  topExercises: [],
  totalVolumeKg: 0,
  totalDistanceKm: 0,
  foodDays: 0,
  topFoods: [],
  totalSteps: null,
  averageSleepSeconds: null,
};

describe('GET /v2/reports/year-in-review', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actor.userId = 'user-1';
  });

  it('leaves every section null for a year with nothing logged', async () => {
    getRows.mockResolvedValue(empty);

    const res = await request(app).get('/v2/reports/year-in-review?year=2026');

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({
      year: 2026,
      workouts: null,
      consistency: null,
      topExercises: null,
      food: null,
      stepsAndSleep: null,
    });
    expect(getRows).toHaveBeenCalledWith('user-1', '2026-01-01', '2026-12-31');
  });

  it('totals the months and finds the longest streak', async () => {
    getRows.mockResolvedValue({
      ...empty,
      months: [
        { month: 1, workouts: 2, minutes: 90.4 },
        { month: 3, workouts: 1, minutes: 30 },
      ],
      // Across a month end, then a gap.
      trainedDays: ['2026-01-30', '2026-01-31', '2026-02-01', '2026-03-05'],
      totalSteps: 12345,
      totalVolumeKg: 1000.4,
      foodDays: 2,
      topFoods: [{ name: 'Oats', days: 2 }],
    });

    const res = await request(app).get('/v2/reports/year-in-review?year=2026');

    expect(res.body.workouts).toEqual({
      count: 3,
      activeMinutes: 120,
      byMonth: [2, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      totalVolumeKg: 1000,
      totalDistanceKm: null,
    });
    expect(res.body.consistency).toEqual({
      longestStreakDays: 3,
      trainedDays: 4,
      bestMonth: 0,
      // One day each on Fri, Sat, Sun and Thu: the tie goes to Sunday.
      favouriteWeekday: 0,
    });
    expect(res.body.food).toEqual({
      daysLogged: 2,
      topFoods: [{ name: 'Oats', days: 2 }],
    });
    expect(res.body.stepsAndSleep).toEqual({
      totalSteps: 12345,
      averageSleepSeconds: null,
    });
  });

  it.each([
    [0.4, 0.01],
    [-20, -1.5],
  ])('has no total for volume %f and distance %f', async (volume, distance) => {
    getRows.mockResolvedValue({
      ...empty,
      months: [{ month: 1, workouts: 1, minutes: 10 }],
      totalVolumeKg: volume,
      totalDistanceKm: distance,
    });

    const res = await request(app).get('/v2/reports/year-in-review?year=2026');

    expect(res.body.workouts.totalVolumeKg).toBeNull();
    expect(res.body.workouts.totalDistanceKm).toBeNull();
  });

  it.each(['', '?year=abc', '?year=1999', '?year=2026.5'])(
    'rejects "%s"',
    async (query) => {
      const res = await request(app).get(`/v2/reports/year-in-review${query}`);
      expect(res.statusCode).toBe(400);
      expect(getRows).not.toHaveBeenCalled();
    }
  );

  it('refuses someone acting for the owner', async () => {
    actor.userId = 'owner-2';

    const res = await request(app).get('/v2/reports/year-in-review?year=2026');

    expect(res.statusCode).toBe(403);
    expect(getRows).not.toHaveBeenCalled();
  });
});
