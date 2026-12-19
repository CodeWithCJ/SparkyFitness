import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import {
  dailyScoresRangeResponseSchema,
  dailyScoresResponseSchema,
} from '@workspace/shared';

const { getDailyScores, getDailyScoresRange, canAccessUserData } = vi.hoisted(
  () => ({
    getDailyScores: vi.fn(),
    getDailyScoresRange: vi.fn(),
    canAccessUserData: vi.fn(),
  })
);

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
}));
vi.mock('../services/dailyScoresService.js', () => ({
  default: { getDailyScores, getDailyScoresRange },
}));
vi.mock('../services/reportService.js', () => ({ default: {} }));
vi.mock('../utils/permissionUtils.js', () => ({ canAccessUserData }));

import reportRoutes from '../routes/reportRoutes.js';

const app = express();
app.use(express.json());
app.use('/api/reports', reportRoutes);
app.use(errorHandler);

const body = {
  date: '2026-11-02',
  recovery: {
    score: 72,
    status: 'ok',
    readiness: {
      score: 72,
      level: 'high',
      factors: { hrv: 90, restingHeartRate: 80, sleep: 75 },
      weakest: null,
    },
  },
  strain: {
    score: 55,
    status: 'ok',
    level: 'moderate',
    raw: 140,
    anchor: 250,
    components: { cardio: 40, muscular: 80, allDay: 20 },
    effortAssumed: true,
  },
  sleep: {
    score: 81,
    status: 'ok',
    parts: [
      { key: 'duration', weight: 45, score: 90, points: 40.5 },
      { key: 'regularity', weight: 25, score: null, points: 0 },
    ],
    needHours: 8,
    deviceScore: 84,
    source: 'Oura',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  canAccessUserData.mockResolvedValue(true);
});

describe('GET /api/reports/daily-scores', () => {
  it('answers the three scores for the day asked', async () => {
    getDailyScores.mockResolvedValue(body);
    const res = await request(app).get(
      '/api/reports/daily-scores?date=2026-11-02'
    );
    expect(res.status).toBe(200);
    expect(dailyScoresResponseSchema.safeParse(res.body).success).toBe(true);
    expect(getDailyScores).toHaveBeenCalledWith('test-user-id', '2026-11-02');
    expect(canAccessUserData).not.toHaveBeenCalled();
  });

  it('defaults to today when no date is given', async () => {
    getDailyScores.mockResolvedValue(body);
    await request(app).get('/api/reports/daily-scores');
    expect(getDailyScores).toHaveBeenCalledWith('test-user-id', undefined);
  });

  it('refuses a date that is not a day', async () => {
    const res = await request(app).get(
      '/api/reports/daily-scores?date=2026-13-45'
    );
    expect(res.status).toBe(400);
    expect(getDailyScores).not.toHaveBeenCalled();
  });

  it('checks the reports permission before reading another user', async () => {
    getDailyScores.mockResolvedValue(body);
    canAccessUserData.mockResolvedValue(false);
    const res = await request(app).get(
      '/api/reports/daily-scores?userId=other-user'
    );
    expect(res.status).toBe(403);
    expect(canAccessUserData).toHaveBeenCalledWith(
      'other-user',
      'reports',
      'test-user-id'
    );
    expect(getDailyScores).not.toHaveBeenCalled();
  });
});

describe('GET /api/reports/daily-scores/range', () => {
  const rangeBody = {
    start: '2026-11-01',
    end: '2026-11-02',
    days: [
      {
        date: '2026-11-01',
        recovery: { score: null, status: 'learning' },
        strain: { score: 40, status: 'ok' },
        sleep: { score: 81, scoreSource: 'device' },
      },
      {
        date: '2026-11-02',
        recovery: { score: 72, status: 'ok' },
        strain: { score: null, status: 'noData' },
        sleep: { score: null, scoreSource: null },
      },
    ],
  };

  it('answers one point per day of the range', async () => {
    getDailyScoresRange.mockResolvedValue(rangeBody);
    const res = await request(app).get(
      '/api/reports/daily-scores/range?start=2026-11-01&end=2026-11-02'
    );
    expect(res.status).toBe(200);
    expect(dailyScoresRangeResponseSchema.safeParse(res.body).success).toBe(
      true
    );
    expect(getDailyScoresRange).toHaveBeenCalledWith(
      'test-user-id',
      '2026-11-01',
      '2026-11-02'
    );
  });

  it.each([
    ['a missing end', 'start=2026-11-01'],
    ['a day that is not a day', 'start=2026-11-01&end=2026-11-32'],
    ['start after end', 'start=2026-11-03&end=2026-11-01'],
    ['more than 31 days', 'start=2026-10-01&end=2026-11-01'],
  ])('refuses %s', async (_label, query) => {
    const res = await request(app).get(
      `/api/reports/daily-scores/range?${query}`
    );
    expect(res.status).toBe(400);
    expect(getDailyScoresRange).not.toHaveBeenCalled();
  });

  it('takes exactly 31 days', async () => {
    getDailyScoresRange.mockResolvedValue(rangeBody);
    const res = await request(app).get(
      '/api/reports/daily-scores/range?start=2026-10-02&end=2026-11-01'
    );
    expect(res.status).toBe(200);
  });

  it('checks the reports permission before reading another user', async () => {
    canAccessUserData.mockResolvedValue(false);
    const res = await request(app).get(
      '/api/reports/daily-scores/range?start=2026-11-01&end=2026-11-02&userId=other-user'
    );
    expect(res.status).toBe(403);
    expect(getDailyScoresRange).not.toHaveBeenCalled();
  });
});
