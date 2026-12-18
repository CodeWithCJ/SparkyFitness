import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import dailyCompletenessRoutes from '../routes/v2/dailyCompletenessRoutes.js';
import {
  getCompletenessForRange,
  upsertCompletenessStatus,
  clearCompletenessStatus,
} from '../services/dailyCompletenessService.js';
import errorHandler from '../middleware/errorHandler.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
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

const delegation = vi.hoisted(
  () => new Map<string, { diary: boolean; reports: boolean }>()
);

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    const target = req.header('x-target-user');
    if (target) req.userId = target;
    next();
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction
      ) => {
        if (req.userId === req.authenticatedUserId) return next();
        const grant = delegation.get(String(req.userId));
        const isWrite = req.method !== 'GET';
        if (
          !grant ||
          (isWrite ? !grant.diary : !grant.diary && !grant.reports)
        ) {
          return res.status(403).json({ error: 'Forbidden' });
        }
        next();
      }
  ),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/daily-completeness', dailyCompletenessRoutes);
app.use(errorHandler);

const query = vi.fn();
const release = vi.fn();

const explicitRows = (
  rows: Array<{ entry_date: string; category: string; status: string }>
) => rows;

function useSqlResponses(overrides: {
  explicit?: Array<{ entry_date: string; category: string; status: string }>;
  food?: string[];
  drinks?: string[];
  medication?: Array<{
    entry_date: string;
    has_medication: boolean;
    has_supplements: boolean;
  }>;
  upsert?: unknown;
  clearRowCount?: number;
}) {
  query.mockImplementation(async (sql: string) => {
    const text = String(sql);
    if (text.includes('INSERT INTO daily_completeness_status')) {
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('DELETE FROM daily_completeness_status')) {
      return { rows: [], rowCount: overrides.clearRowCount ?? 0 };
    }
    if (text.includes('FROM daily_completeness_status')) {
      return { rows: overrides.explicit ?? [] };
    }
    if (text.includes('FROM food_entries')) {
      return {
        rows: (overrides.food ?? []).map((entry_date) => ({ entry_date })),
      };
    }
    if (text.includes('FROM water_intake_entries')) {
      return {
        rows: (overrides.drinks ?? []).map((entry_date) => ({ entry_date })),
      };
    }
    if (text.includes('FROM medication_entries')) {
      return { rows: overrides.medication ?? [] };
    }
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delegation.clear();
  query.mockReset();
  release.mockReset();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
  useSqlResponses({});
});

describe('daily completeness service', () => {
  it('merges explicit statuses with derived entry presence for every day', async () => {
    useSqlResponses({
      explicit: explicitRows([
        { entry_date: '2026-12-15', category: 'food', status: 'complete' },
      ]),
      food: ['2026-12-15'],
      drinks: ['2026-12-15'],
      medication: [
        {
          entry_date: '2026-12-15',
          has_medication: true,
          has_supplements: false,
        },
      ],
    });

    const result = await getCompletenessForRange(
      'user-1',
      'auth-1',
      '2026-12-14',
      '2026-12-15'
    );

    expect(result.startDate).toBe('2026-12-14');
    expect(result.endDate).toBe('2026-12-15');
    expect(result.days.map((day) => day.date)).toEqual([
      '2026-12-14',
      '2026-12-15',
    ]);
    expect(result.days[0]!.categories).toEqual([
      { category: 'food', explicitStatus: null, derivedHasEntries: false },
      { category: 'drinks', explicitStatus: null, derivedHasEntries: false },
      {
        category: 'medication',
        explicitStatus: null,
        derivedHasEntries: false,
      },
      {
        category: 'supplements',
        explicitStatus: null,
        derivedHasEntries: false,
      },
    ]);
    expect(result.days[1]!.categories).toEqual([
      {
        category: 'food',
        explicitStatus: 'complete',
        derivedHasEntries: true,
      },
      { category: 'drinks', explicitStatus: null, derivedHasEntries: true },
      { category: 'medication', explicitStatus: null, derivedHasEntries: true },
      {
        category: 'supplements',
        explicitStatus: null,
        derivedHasEntries: false,
      },
    ]);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith('user-1', 'auth-1');
    expect(release).toHaveBeenCalled();
  });

  it('splits medication and supplements by nutrient snapshot presence', async () => {
    useSqlResponses({
      medication: [
        {
          entry_date: '2026-12-15',
          has_medication: false,
          has_supplements: true,
        },
      ],
    });
    const result = await getCompletenessForRange(
      'user-1',
      'user-1',
      '2026-12-15',
      '2026-12-15'
    );
    const states = Object.fromEntries(
      result.days[0]!.categories.map((state) => [
        state.category,
        state.derivedHasEntries,
      ])
    );
    expect(states).toEqual({
      food: false,
      drinks: false,
      medication: false,
      supplements: true,
    });
  });

  it('rejects a reversed or overly long date range', async () => {
    await expect(
      getCompletenessForRange('user-1', 'user-1', '2026-12-16', '2026-12-15')
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      getCompletenessForRange('user-1', 'user-1', '2025-01-01', '2026-12-15')
    ).rejects.toMatchObject({ status: 400 });
    expect(vi.mocked(getClient)).not.toHaveBeenCalled();
  });

  it('upserts an explicit status and returns the derived state', async () => {
    useSqlResponses({ drinks: ['2026-12-15'] });
    const state = await upsertCompletenessStatus('user-1', 'auth-1', {
      entryDate: '2026-12-15',
      category: 'drinks',
      status: 'complete_none',
    });
    expect(state).toEqual({
      category: 'drinks',
      explicitStatus: 'complete_none',
      derivedHasEntries: true,
    });
    const insertCall = query.mock.calls.find((call: unknown[]) =>
      String(call[0]).includes('INSERT INTO daily_completeness_status')
    );
    expect(insertCall?.[1]).toEqual([
      'user-1',
      '2026-12-15',
      'drinks',
      'complete_none',
    ]);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith('user-1', 'auth-1');
  });

  it('clears an explicit status', async () => {
    useSqlResponses({ clearRowCount: 1 });
    await expect(
      clearCompletenessStatus('user-1', 'user-1', {
        entryDate: '2026-12-15',
        category: 'food',
      })
    ).resolves.toEqual({ cleared: true });

    useSqlResponses({ clearRowCount: 0 });
    await expect(
      clearCompletenessStatus('user-1', 'user-1', {
        entryDate: '2026-12-15',
        category: 'food',
      })
    ).resolves.toEqual({ cleared: false });
  });
});

describe('daily completeness routes', () => {
  it('defaults to today in the user timezone when no dates are given', async () => {
    const res = await request(app).get('/api/v2/daily-completeness');
    expect(res.statusCode).toBe(200);
    expect(res.body.days).toHaveLength(1);
    expect(res.body.startDate).toBe(res.body.endDate);
    expect(res.body.days[0].categories).toHaveLength(4);
  });

  it('uses a single provided date for both ends of the range', async () => {
    const res = await request(app).get(
      '/api/v2/daily-completeness?startDate=2026-12-15'
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.startDate).toBe('2026-12-15');
    expect(res.body.endDate).toBe('2026-12-15');
  });

  it('rejects invalid and reversed ranges with 400', async () => {
    expect(
      (
        await request(app).get(
          '/api/v2/daily-completeness?startDate=2026-12-16&endDate=2026-12-15'
        )
      ).statusCode
    ).toBe(400);
    expect(
      (
        await request(app).get(
          '/api/v2/daily-completeness?startDate=not-a-date'
        )
      ).statusCode
    ).toBe(400);
  });

  it('validates and applies PUT and DELETE payloads', async () => {
    const badPut = await request(app)
      .put('/api/v2/daily-completeness')
      .send({ entryDate: '2026-12-15', category: 'food', status: 'nope' });
    expect(badPut.statusCode).toBe(400);

    useSqlResponses({});
    const put = await request(app).put('/api/v2/daily-completeness').send({
      entryDate: '2026-12-15',
      category: 'food',
      status: 'complete',
    });
    expect(put.statusCode).toBe(200);
    expect(put.body).toEqual({
      category: 'food',
      explicitStatus: 'complete',
      derivedHasEntries: false,
    });

    const badDelete = await request(app).delete(
      '/api/v2/daily-completeness?entryDate=2026-12-15'
    );
    expect(badDelete.statusCode).toBe(400);

    useSqlResponses({ clearRowCount: 1 });
    const del = await request(app).delete(
      '/api/v2/daily-completeness?entryDate=2026-12-15&category=food'
    );
    expect(del.statusCode).toBe(200);
    expect(del.body).toEqual({ cleared: true });
  });

  it('lets diary delegates read/write and blocks reports-only writes', async () => {
    delegation.set('owner-id', { diary: false, reports: true });
    expect(
      (
        await request(app)
          .get('/api/v2/daily-completeness?startDate=2026-12-15')
          .set('x-target-user', 'owner-id')
      ).statusCode
    ).toBe(200);
    expect(
      (
        await request(app)
          .put('/api/v2/daily-completeness')
          .set('x-target-user', 'owner-id')
          .send({
            entryDate: '2026-12-15',
            category: 'food',
            status: 'partial',
          })
      ).statusCode
    ).toBe(403);

    delegation.set('owner-id', { diary: true, reports: false });
    useSqlResponses({});
    const write = await request(app)
      .put('/api/v2/daily-completeness')
      .set('x-target-user', 'owner-id')
      .send({
        entryDate: '2026-12-15',
        category: 'food',
        status: 'partial',
      });
    expect(write.statusCode).toBe(200);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith(
      'owner-id',
      'test-user-id'
    );
  });
});
