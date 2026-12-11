import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 — no @types/supertest in project
import request from 'supertest';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import {
  adaptiveTdeeRangeResponseSchema,
  type AdaptiveTdeeResult,
} from '@workspace/shared';
import adaptiveTdeeService from '../services/AdaptiveTdeeService.js';

vi.mock('../services/AdaptiveTdeeService.js', () => ({
  default: {
    calculateAdaptiveTdee: vi.fn(),
    calculateAdaptiveTdeeRange: vi.fn(),
  },
}));
vi.mock('../middleware/ipRateLimit.js', () => ({
  makeIpRateLimit: () => (_req: unknown, _res: unknown, next: () => void) =>
    next(),
}));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (_req: Request, _res: Response, next: NextFunction) => next(),
}));
vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

const USER = '11111111-1111-4111-8111-111111111111';

/** What the service answers for a day: the full single-day result plus extras. */
function resultFor(
  day: string,
  overrides: Partial<AdaptiveTdeeResult> = {}
): AdaptiveTdeeResult {
  return {
    tdee: 2500,
    confidence: 'HIGH',
    isFallback: false,
    daysOfData: 40,
    lastCalculated: `${day}T12:00:00.000Z`,
    estimateStatus: 'adaptive',
    avgIntake: 2300,
    rawTdee: 2510,
    clampMin: 2000,
    clampMax: 3000,
    ...overrides,
  };
}

async function buildApp() {
  const { default: router } = await import('../routes/adaptiveTdeeRoutes.js');
  const app = express();
  app.use((req, _res, next) => {
    (req as Request & { userId?: string }).userId = USER;
    next();
  });
  app.use('/api/adaptive-tdee', router);
  return app;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(adaptiveTdeeService.calculateAdaptiveTdeeRange).mockImplementation(
    async (_user, _start, _end, options) =>
      Object.fromEntries(
        (options?.days ?? []).map((day) => [day, resultFor(day)])
      )
  );
});

describe('GET /adaptive-tdee/range', () => {
  it('answers one row per day for a short range, matching the contract', async () => {
    const app = await buildApp();
    const res = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2026-08-01&endDate=2026-08-10'
    );

    expect(res.status).toBe(200);
    expect(adaptiveTdeeRangeResponseSchema.safeParse(res.body).success).toBe(
      true
    );
    expect(res.body.granularity).toBe('daily');
    expect(res.body.days).toHaveLength(10);
    expect(res.body.days[0].date).toBe('2026-08-01');
    expect(res.body.days[9].date).toBe('2026-08-10');
  });

  it('leaves out the request time and the fields the chart has no use for', async () => {
    const app = await buildApp();
    const res = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2026-08-01&endDate=2026-08-02'
    );
    expect(res.body.days[0]).not.toHaveProperty('lastCalculated');
    // The cap bounds and raw figure are included: the chart says when a day is held at
    // the limit and which way the logs point.
    expect(res.body.days[0]).not.toHaveProperty('weightChangeCalories');
  });

  it('answers a week apart past 186 days and always ends on the end day', async () => {
    const app = await buildApp();
    const res = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2025-01-01&endDate=2026-08-10'
    );

    expect(res.status).toBe(200);
    expect(res.body.granularity).toBe('weekly');
    const dates: string[] = res.body.days.map((d: { date: string }) => d.date);
    expect(dates[dates.length - 1]).toBe('2026-08-10');
    for (let i = 1; i < dates.length; i++) {
      const gap =
        (Date.parse(`${dates[i]}T00:00:00Z`) -
          Date.parse(`${dates[i - 1]}T00:00:00Z`)) /
        86_400_000;
      expect(gap).toBe(7);
    }
    expect(dates.length).toBeLessThan(100);
  });

  it('honours an explicit granularity', async () => {
    const app = await buildApp();
    const weekly = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2026-08-01&endDate=2026-08-30&granularity=weekly'
    );
    expect(weekly.body.granularity).toBe('weekly');
    expect(weekly.body.days).toHaveLength(5);
  });

  it('asks the service for exactly the sampled days, without filling the cache', async () => {
    const app = await buildApp();
    await request(app).get(
      '/api/adaptive-tdee/range?startDate=2026-08-01&endDate=2026-08-03'
    );
    expect(adaptiveTdeeService.calculateAdaptiveTdeeRange).toHaveBeenCalledWith(
      USER,
      '2026-08-01',
      '2026-08-03',
      {
        days: ['2026-08-01', '2026-08-02', '2026-08-03'],
        populateCache: false,
      }
    );
  });

  it('keeps a fallback day flagged so a client never draws it as a measurement', async () => {
    vi.mocked(adaptiveTdeeService.calculateAdaptiveTdeeRange).mockResolvedValue(
      {
        '2026-08-01': resultFor('2026-08-01', {
          isFallback: true,
          estimateStatus: 'fallback',
          fallbackReason: 'Insufficient weight history',
        }),
      }
    );
    const app = await buildApp();
    const res = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2026-08-01&endDate=2026-08-01'
    );
    expect(res.body.days[0]).toMatchObject({
      isFallback: true,
      estimateStatus: 'fallback',
      fallbackReason: 'Insufficient weight history',
    });
  });

  it('rejects a missing or malformed range with 400 and never reaches the service', async () => {
    const app = await buildApp();
    for (const query of [
      '',
      '?startDate=2026-08-01',
      '?startDate=2026-13-45&endDate=2026-08-20',
      '?startDate=2026-08-20&endDate=2026-08-01',
      '?startDate=2026-08-01&endDate=2026-08-20&granularity=hourly',
    ]) {
      const res = await request(app).get(`/api/adaptive-tdee/range${query}`);
      expect(res.status, query).toBe(400);
    }
    expect(
      adaptiveTdeeService.calculateAdaptiveTdeeRange
    ).not.toHaveBeenCalled();
  });

  it('rejects a range over 1830 days and accepts exactly 1830', async () => {
    const app = await buildApp();
    // 2021-08-12 .. 2026-08-15 is 1,830 days inclusive; one day earlier is 1,831.
    const exact = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2021-08-12&endDate=2026-08-15'
    );
    expect(exact.status).toBe(200);
    const over = await request(app).get(
      '/api/adaptive-tdee/range?startDate=2021-08-11&endDate=2026-08-15'
    );
    expect(over.status).toBe(400);
  });

  it('leaves the single-day route as it was', async () => {
    vi.mocked(adaptiveTdeeService.calculateAdaptiveTdee).mockResolvedValue(
      resultFor('2026-08-01')
    );
    const app = await buildApp();
    const res = await request(app).get('/api/adaptive-tdee?date=2026-08-01');
    expect(res.status).toBe(200);
    expect(res.body.tdee).toBe(2500);
    expect(adaptiveTdeeService.calculateAdaptiveTdee).toHaveBeenCalledWith(
      USER,
      '2026-08-01'
    );
  });
});
