import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'supertest'
import request from 'supertest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  CompareModeError,
  type CompareResponse,
  type CompareSinceResponse,
} from '@workspace/shared';
import compareService from '../services/compareService.js';
import insightsService from '../services/insightsService.js';
import reportRoutesV2 from '../routes/v2/reportRoutes.js';

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'user-1';
    // A delegated request: the signed-in actor differs from the viewed user.
    if (req.headers['x-test-delegated']) {
      req.originalUserId = 'actor-2';
    }
    next();
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../services/compareService.js', () => ({
  default: {
    getCompare: vi.fn(),
    getCompareSince: vi.fn(),
    getCompareSinceMedication: vi.fn(),
  },
}));
vi.mock('../services/insightsService.js', () => ({
  default: { getInsights: vi.fn() },
}));
vi.mock('../services/alcoholWeekService.js', () => ({ default: {} }));
vi.mock('../services/hydrationNutritionRangeService.js', () => ({
  default: {},
}));
vi.mock('../models/exerciseEntry.js', () => ({ default: {} }));

const app = express();
app.use('/api/v2/reports', reportRoutesV2);

const getCompare = vi.mocked(compareService.getCompare);
const getCompareSince = vi.mocked(compareService.getCompareSince);

const answer = { notEnough: true } as unknown as CompareResponse;

describe('GET /api/v2/reports/compare', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns the service answer for the signed-in user', async () => {
    getCompare.mockResolvedValue(answer);

    const res = await request(app).get(
      '/api/v2/reports/compare?a=timeAsleep&b=mood&start=2026-08-01&end=2026-09-30'
    );

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(answer);
    expect(getCompare).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        a: 'timeAsleep',
        b: 'mood',
        mode: 'day',
        timing: 0,
        start: '2026-08-01',
        end: '2026-09-30',
      })
    );
  });

  it('rejects a delegated (on-behalf-of) request', async () => {
    const res = await request(app)
      .get(
        '/api/v2/reports/compare?a=timeAsleep&b=mood&start=2026-08-01&end=2026-09-30'
      )
      .set('x-test-delegated', '1');

    expect(res.statusCode).toBe(403);
    expect(getCompare).not.toHaveBeenCalled();
  });

  it('400 for an unknown metric', async () => {
    const res = await request(app).get(
      '/api/v2/reports/compare?a=nope&b=mood&start=2026-08-01&end=2026-09-30'
    );
    expect(res.statusCode).toBe(400);
    expect(getCompare).not.toHaveBeenCalled();
  });

  it('400 for a 200-day day span', async () => {
    const res = await request(app).get(
      '/api/v2/reports/compare?a=timeAsleep&b=mood&start=2026-01-01&end=2026-07-19'
    );
    expect(res.statusCode).toBe(400);
    expect(getCompare).not.toHaveBeenCalled();
  });

  it('400 for a metric not offered in week mode', async () => {
    const res = await request(app).get(
      '/api/v2/reports/compare?a=mood&b=meditationSessions7d&mode=week&start=2026-01-05&end=2026-06-28'
    );
    expect(res.statusCode).toBe(400);
    expect(getCompare).not.toHaveBeenCalled();
  });

  it('400 when the service rejects a metric for the mode', async () => {
    getCompare.mockRejectedValue(
      new CompareModeError('not offered in week mode')
    );
    const res = await request(app).get(
      '/api/v2/reports/compare?a=timeAsleep&b=mood&start=2026-08-01&end=2026-09-30'
    );
    expect(res.statusCode).toBe(400);
    expect(res.body).toEqual({ error: 'not offered in week mode' });
  });

  it('passes any other RangeError on to the error handler', async () => {
    getCompare.mockRejectedValue(new RangeError('Invalid time value'));
    const res = await request(app).get(
      '/api/v2/reports/compare?a=timeAsleep&b=mood&start=2026-08-01&end=2026-09-30'
    );
    expect(res.statusCode).toBe(500);
  });

  describe('mode=since', () => {
    const sinceAnswer = { mode: 'since' } as unknown as CompareSinceResponse;

    it('returns the since answer and passes the parsed query', async () => {
      getCompareSince.mockResolvedValue(sinceAnswer);

      const res = await request(app).get(
        '/api/v2/reports/compare?a=meditated&b=mood&mode=since&habitStart=2026-06-01&line=7.5'
      );

      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(sinceAnswer);
      expect(getCompareSince).toHaveBeenCalledWith('user-1', {
        a: 'meditated',
        b: 'mood',
        mode: 'since',
        habitStart: '2026-06-01',
        line: 7.5,
      });
      expect(getCompare).not.toHaveBeenCalled();
    });

    it('works without a habitStart', async () => {
      getCompareSince.mockResolvedValue(sinceAnswer);
      const res = await request(app).get(
        '/api/v2/reports/compare?a=meditated&b=mood&mode=since'
      );
      expect(res.statusCode).toBe(200);
      expect(getCompareSince).toHaveBeenCalledTimes(1);
    });

    it('rejects a delegated request', async () => {
      const res = await request(app)
        .get('/api/v2/reports/compare?a=meditated&b=mood&mode=since')
        .set('x-test-delegated', '1');
      expect(res.statusCode).toBe(403);
      expect(getCompareSince).not.toHaveBeenCalled();
    });

    it('400 when the service says habitStart is not before today', async () => {
      getCompareSince.mockRejectedValue(
        new CompareModeError('habitStart must be before today')
      );
      const res = await request(app).get(
        '/api/v2/reports/compare?a=meditated&b=mood&mode=since&habitStart=2099-01-01'
      );
      expect(res.statusCode).toBe(400);
      expect(res.body).toEqual({ error: 'habitStart must be before today' });
    });

    it('400 for a malformed habitStart', async () => {
      const res = await request(app).get(
        '/api/v2/reports/compare?a=meditated&b=mood&mode=since&habitStart=yesterday'
      );
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe('Validation error');
      expect(res.body.details).toHaveProperty('habitStart');
      expect(getCompareSince).not.toHaveBeenCalled();
    });

    it('passes any other error on to the error handler', async () => {
      getCompareSince.mockRejectedValue(new RangeError('Invalid time value'));
      const res = await request(app).get(
        '/api/v2/reports/compare?a=meditated&b=mood&mode=since'
      );
      expect(res.statusCode).toBe(500);
    });
  });
});

describe('GET /api/v2/reports/insights', () => {
  const getInsights = vi.mocked(insightsService.getInsights);

  beforeEach(() => {
    vi.clearAllMocks();
    getInsights.mockResolvedValue({
      through: '2026-09-30',
      tested: 0,
      findings: [],
      needed: [],
    });
  });

  it('passes the platform through for the signed-in user', async () => {
    const res = await request(app).get(
      '/api/v2/reports/insights?platform=mobile'
    );
    expect(res.statusCode).toBe(200);
    expect(getInsights).toHaveBeenCalledWith('user-1', 'mobile');
  });

  it('refuses someone acting for the owner', async () => {
    const res = await request(app)
      .get('/api/v2/reports/insights')
      .set('x-test-delegated', '1');
    expect(res.statusCode).toBe(403);
    expect(getInsights).not.toHaveBeenCalled();
  });

  it('400 for an unknown platform', async () => {
    const res = await request(app).get(
      '/api/v2/reports/insights?platform=watch'
    );
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/v2/reports/compare?mode=sinceMedication', () => {
  const MED = '11111111-1111-4111-8111-111111111111';
  const getMedication = vi.mocked(compareService.getCompareSinceMedication);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks about the medication without a habit', async () => {
    getMedication.mockResolvedValue({ mode: 'sinceMedication' } as never);
    const res = await request(app).get(
      `/api/v2/reports/compare?mode=sinceMedication&medicationId=${MED}&b=systolic&habitStart=2026-08-01`
    );
    expect(res.statusCode).toBe(200);
    expect(getMedication).toHaveBeenCalledWith('user-1', {
      mode: 'sinceMedication',
      medicationId: MED,
      b: 'systolic',
      habitStart: '2026-08-01',
    });
  });

  it.each([
    ['a medication ID that is not one', 'medicationId=x&b=systolic'],
    ['the weight trend', `medicationId=${MED}&b=weightTrend`],
  ])('answers 400 for %s', async (_what, params) => {
    const res = await request(app).get(
      `/api/v2/reports/compare?mode=sinceMedication&${params}`
    );
    expect(res.statusCode).toBe(400);
    expect(getMedication).not.toHaveBeenCalled();
  });

  it('refuses someone acting for the person', async () => {
    const res = await request(app)
      .get(
        `/api/v2/reports/compare?mode=sinceMedication&medicationId=${MED}&b=systolic`
      )
      .set('x-test-delegated', '1');
    expect(res.statusCode).toBe(403);
  });
});
