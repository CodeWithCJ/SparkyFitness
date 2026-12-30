import { vi, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
// @ts-expect-error TS(7016): no type declarations shipped for supertest
import request from 'supertest';
import exerciseStatsService from '../services/exerciseStatsService.js';
import zone2TrendService from '../services/zone2TrendService.js';
import exerciseStatsRoutes from '../routes/exerciseStatsRoutes.js';
import { canAccessUserData } from '../utils/permissionUtils.js';

vi.mock('../services/exerciseStatsService.js', () => ({
  default: {
    getExerciseStatsSummary: vi.fn(),
    getPersonalRecordMatrix: vi.fn(),
    getMatchedCourses: vi.fn(),
    getBestEfforts: vi.fn(),
    queryExerciseActivities: vi.fn(),
    getPowerCurve: vi.fn(),
  },
}));
vi.mock('../services/zone2TrendService.js', () => ({
  default: { getZone2Trend: vi.fn() },
}));
vi.mock('../utils/permissionUtils.js', () => ({
  canAccessUserData: vi.fn().mockResolvedValue(true),
}));
const authState = vi.hoisted(() => ({ switched: false }));
vi.mock('../middleware/authMiddleware.js', () => ({
  // types/express.d.ts augments Request with userId/authenticatedUserId, so
  // this mock needs no `any` casts to stand in for the real middleware.
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'user-123';
    req.authenticatedUserId = authState.switched ? 'delegate-456' : 'user-123';
    next();
  },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const app = express();
app.use(express.json());
app.use('/exercise-stats', exerciseStatsRoutes);

const prMatrix = { cardioPRs: [], strength1RMs: [] };
const courses = { courses: [] };

it('accepts the mobile opt-in to include synced Mobility sessions', async () => {
  vi.mocked(exerciseStatsService.queryExerciseActivities).mockResolvedValue({
    items: [],
    totalCount: 0,
    page: 1,
    pageSize: 20,
    totalPages: 1,
  });
  const res = await request(app)
    .get('/exercise-stats/query')
    .query({ category: 'mobility', includeSyncedMobility: 'true' });
  expect(res.status).toBe(200);
  expect(exerciseStatsService.queryExerciseActivities).toHaveBeenCalledWith(
    'user-123',
    expect.objectContaining({
      category: 'mobility',
      includeSyncedMobility: true,
    })
  );
});

it('passes the mobility group and legacy opt-in to the summary endpoint', async () => {
  const res = await request(app).get('/exercise-stats/summary').query({
    activityGroup: 'mobility',
    category: 'Mobility',
    includeSyncedMobility: 'true',
  });
  expect(res.status).toBe(200);
  expect(exerciseStatsService.getExerciseStatsSummary).toHaveBeenCalledWith(
    'user-123',
    expect.objectContaining({
      activityGroup: 'mobility',
      category: 'Mobility',
      includeSyncedMobility: true,
    })
  );
});

beforeEach(() => {
  vi.clearAllMocks();
  authState.switched = false;
  vi.mocked(canAccessUserData).mockResolvedValue(true);
  (
    exerciseStatsService.getPersonalRecordMatrix as ReturnType<typeof vi.fn>
  ).mockResolvedValue(prMatrix);
  (
    exerciseStatsService.getMatchedCourses as ReturnType<typeof vi.fn>
  ).mockResolvedValue(courses);
});

// The routes advertise unitSystem as an enum. Casting the raw query string
// instead of validating it made `unitSystem=invalid` silently fall through to
// metric, so a caller who misspelled "imperial" got the wrong units back with
// a 200 and no indication anything was wrong.
describe.each([
  ['/exercise-stats/prs', 'getPersonalRecordMatrix'] as const,
  ['/exercise-stats/matched-courses', 'getMatchedCourses'] as const,
])('GET %s unitSystem validation', (path, serviceMethod) => {
  it('defaults to metric when unitSystem is omitted', async () => {
    const res = await request(app).get(path);
    expect(res.status).toBe(200);
    expect(exerciseStatsService[serviceMethod]).toHaveBeenCalledWith(
      'user-123',
      'metric'
    );
  });

  it.each(['metric', 'imperial'])('accepts %s', async (unitSystem) => {
    const res = await request(app).get(`${path}?unitSystem=${unitSystem}`);
    expect(res.status).toBe(200);
    expect(exerciseStatsService[serviceMethod]).toHaveBeenCalledWith(
      'user-123',
      unitSystem
    );
  });

  it('rejects an unsupported unitSystem with 400', async () => {
    const res = await request(app).get(`${path}?unitSystem=invalid`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/unitSystem/i);
    expect(exerciseStatsService[serviceMethod]).not.toHaveBeenCalled();
  });

  it('rejects a repeated unitSystem parameter with 400', async () => {
    // Express parses ?a=1&a=2 into an array, which is not the documented enum.
    const res = await request(app).get(
      `${path}?unitSystem=metric&unitSystem=imperial`
    );
    expect(res.status).toBe(400);
    expect(exerciseStatsService[serviceMethod]).not.toHaveBeenCalled();
  });

  it('rejects a casing variant with 400', async () => {
    const res = await request(app).get(`${path}?unitSystem=Imperial`);
    expect(res.status).toBe(400);
    expect(exerciseStatsService[serviceMethod]).not.toHaveBeenCalled();
  });
});

describe('GET /exercise-stats/best-efforts', () => {
  it('returns the board for the authenticated user', async () => {
    const board = { efforts: [], runsAnalyzed: 0, truncated: false };
    (
      exerciseStatsService.getBestEfforts as ReturnType<typeof vi.fn>
    ).mockResolvedValue(board);
    const res = await request(app).get('/exercise-stats/best-efforts');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(board);
    expect(exerciseStatsService.getBestEfforts).toHaveBeenCalledWith(
      'user-123'
    );
  });
});

describe('GET /exercise-stats/power-curve', () => {
  const curve = {
    durations: [5],
    days: 90,
    recent: [null],
    allTime: [null],
    recentRides: 0,
    totalRides: 0,
  };
  beforeEach(() => {
    (
      exerciseStatsService.getPowerCurve as ReturnType<typeof vi.fn>
    ).mockResolvedValue(curve);
  });

  it('reads the last 90 days by default', async () => {
    const res = await request(app).get('/exercise-stats/power-curve');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(curve);
    expect(exerciseStatsService.getPowerCurve).toHaveBeenCalledWith(
      'user-123',
      90
    );
  });

  it('takes a window of 7 to 365 days', async () => {
    await request(app).get('/exercise-stats/power-curve?days=30');
    expect(exerciseStatsService.getPowerCurve).toHaveBeenCalledWith(
      'user-123',
      30
    );
    for (const days of ['3', '400', 'soon', '30.5']) {
      const res = await request(app).get(
        `/exercise-stats/power-curve?days=${days}`
      );
      expect(res.status).toBe(400);
    }
  });

  it("needs reports permission for someone else's curve", async () => {
    const other = '00000000-0000-4000-8000-000000000001';
    (canAccessUserData as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      false
    );
    const res = await request(app).get(
      `/exercise-stats/power-curve?userId=${other}`
    );
    expect(res.status).toBe(403);
    expect(exerciseStatsService.getPowerCurve).not.toHaveBeenCalled();
    expect(canAccessUserData).toHaveBeenCalledWith(
      other,
      'reports',
      'user-123'
    );
  });
});

describe('GET /exercise-stats/zone2-trend', () => {
  it('reads 12 weeks from Monday by default and takes both as options', async () => {
    vi.mocked(zone2TrendService.getZone2Trend).mockResolvedValue({
      range: null,
      weeks: [],
    });
    const res = await request(app).get('/exercise-stats/zone2-trend');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ range: null, weeks: [] });
    expect(zone2TrendService.getZone2Trend).toHaveBeenCalledWith(
      'user-123',
      12,
      1
    );
    await request(app).get(
      '/exercise-stats/zone2-trend?weeks=8&weekStartsOn=0'
    );
    expect(zone2TrendService.getZone2Trend).toHaveBeenLastCalledWith(
      'user-123',
      8,
      0
    );
  });

  it.each(['weeks=2', 'weeks=60', 'weeks=soon', 'weekStartsOn=7'])(
    'refuses %s',
    async (query) => {
      const res = await request(app).get(
        `/exercise-stats/zone2-trend?${query}`
      );
      expect(res.status).toBe(400);
    }
  );
});

describe('switched-context delegate reports permission enforcement', () => {
  it.each([
    ['get', '/exercise-stats/summary', undefined],
    ['post', '/exercise-stats/query', {}],
    ['get', '/exercise-stats/query', undefined],
    ['get', '/exercise-stats/prs', undefined],
    ['get', '/exercise-stats/best-efforts', undefined],
    ['get', '/exercise-stats/matched-courses', undefined],
    ['get', '/exercise-stats/power-curve', undefined],
    ['get', '/exercise-stats/zone2-trend', undefined],
  ] as const)(
    '%s %s returns 403 for a switched-context delegate lacking reports permission',
    async (method, path, body) => {
      authState.switched = true;
      vi.mocked(canAccessUserData).mockResolvedValue(false);
      const req =
        method === 'post'
          ? request(app).post(path).send(body)
          : request(app).get(path);
      const res = await req;
      expect(res.status).toBe(403);
      expect(canAccessUserData).toHaveBeenCalledWith(
        'user-123',
        'reports',
        'delegate-456'
      );
    }
  );
});
