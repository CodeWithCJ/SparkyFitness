import { vi, beforeEach, describe, expect, it } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { DAILY_MOOD_VALUE_SQL } from '../models/moodRepository.js';
import { MAIN_SLEEP_ORDER_SQL } from '../models/sleepRepository.js';
import coachRepository from '../models/coachRepository.js';
import engagementRepository from '../models/engagementRepository.js';
import habitRepository from '../models/habitRepository.js';
import measurementRepository from '../models/measurementRepository.js';
import reportRepository from '../models/reportRepository.js';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import foodEntryRepository from '../models/foodEntry.js';
import goalRepository from '../models/goalRepository.js';
import fastingRepository from '../models/fastingRepository.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import externalProviderRepository from '../models/externalProviderRepository.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
  signedInUserIdOr: (userId: string) => userId,
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));
// externalProviderRepository imports the encryption module, which requires a
// key from the environment at import time.
vi.mock('../security/encryption', () => ({
  encrypt: vi.fn(),
  decrypt: vi.fn(),
  ENCRYPTION_KEY: 'test-key',
}));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let mockClient: any;

beforeEach(() => {
  mockClient = {
    query: vi.fn().mockResolvedValue({ rows: [] }),
    getTransactionStatus: () => 'I',
    release: vi.fn(),
  };
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue(mockClient);
});

describe('coachRepository', () => {
  it('getNutritionAggregates scopes by user and date range and returns the entry count', async () => {
    const row = { entry_count: 12 };
    mockClient.query.mockResolvedValue({ rows: [row] });

    const result = await coachRepository.getNutritionAggregates(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );

    expect(result).toBe(row);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('FROM food_entries');
    expect(sql).toContain('COUNT(*)::int AS entry_count');
    expect(params).toEqual(['user-1', '2026-06-01', '2026-06-07']);
    expect(mockClient.release).toHaveBeenCalled();
    // Averages moved to the per-day nutrition totals; no per-entry AVG is left.
    expect(sql).not.toContain('AVG(');
  });

  it.each([
    ['getExerciseAggregates', ['user-1', '2026-06-01', '2026-06-07']],
    ['get30DayExerciseAggregates', ['user-1', '2026-06-07']],
  ] as const)(
    '%s counts sessions without Active Calories rows',
    async (fn, args) => {
      mockClient.query.mockResolvedValue({ rows: [{}] });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (coachRepository as any)[fn](...args);
      const [sql] = mockClient.query.mock.calls[0];
      // Real counts are checked in workoutSessionCounts.integration.test.ts.
      expect(sql).toContain(
        "e.exercise_name IS DISTINCT FROM 'Active Calories'"
      );
      expect(sql).toContain('GROUP BY (e.entry_date::text');
    }
  );

  it('getLatestWeightInRange returns null when no weight is logged', async () => {
    const result = await coachRepository.getLatestWeightInRange(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
    expect(result).toBeNull();
  });

  it("getWeightSeries anchors the window on the caller's today", async () => {
    await coachRepository.getWeightSeries('user-1', 14, '2026-06-11');
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('entry_date > ($3::date - $2::int)');
    // Future-dated readings are not part of the trailing window.
    expect(sql).toContain('entry_date <= $3::date');
    expect(sql).not.toContain('CURRENT_DATE');
    expect(params).toEqual(['user-1', 14, '2026-06-11']);
  });

  it("getDailyCalorieSeries anchors the window on the caller's today", async () => {
    await coachRepository.getDailyCalorieSeries('user-1', 14, '2026-06-11');
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('entry_date > ($3::date - $2::int)');
    // Planned meals on later days are not part of the trailing window.
    expect(sql).toContain('entry_date <= $3::date');
    expect(sql).not.toContain('CURRENT_DATE');
    expect(params).toEqual(['user-1', 14, '2026-06-11']);
  });

  it("getDailyCorrelationRows joins food, sleep and mood by day, all anchored on the caller's today", async () => {
    await coachRepository.getDailyCorrelationRows('user-1', 30, '2026-06-11');
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('daily_food');
    expect(sql).toContain('daily_sleep');
    expect(sql).toContain('daily_mood');
    // All three CTEs must carry the anchor — a single toContain would pass
    // with a half-fixed query.
    expect(sql.match(/entry_date > \$3::date - \$2::int/g)).toHaveLength(3);
    // ...and end on it, so planned days do not count as logged ones.
    expect(sql.match(/entry_date <= \$3::date/g)).toHaveLength(3);
    // daily_mood is one row per day, so the LEFT JOIN cannot multiply food rows.
    const start = sql.indexOf('daily_mood AS (');
    const cte = sql.slice(
      start,
      sql.indexOf('SELECT', start + 40 + DAILY_MOOD_VALUE_SQL.length)
    );
    expect(cte).toContain('GROUP BY entry_date');
    expect(cte).toMatch(/HAVING [\s\S]*IS NOT NULL/);
    expect(cte).toContain(DAILY_MOOD_VALUE_SQL);
    expect(DAILY_MOOD_VALUE_SQL).toContain('::int');
    expect(sql).not.toContain('CURRENT_DATE');
    expect(params).toEqual(['user-1', 30, '2026-06-11']);
  });

  it('getDailyCorrelationRows takes one sleep per day, so a night two sources recorded cannot multiply food rows', async () => {
    await coachRepository.getDailyCorrelationRows('user-1', 30, '2026-06-11');
    const [sql] = mockClient.query.mock.calls[0];
    const start = sql.indexOf('daily_sleep AS (');
    const cte = sql.slice(start, sql.indexOf('daily_mood AS (', start));
    expect(cte).toContain('DISTINCT ON (entry_date)');
    expect(cte).toContain(MAIN_SLEEP_ORDER_SQL);
  });

  it('get30DaySleepAggregates counts and averages one main sleep per day', async () => {
    await coachRepository.get30DaySleepAggregates('user-1', '2026-06-11');
    const [sql] = mockClient.query.mock.calls[0];
    expect(sql).toContain('DISTINCT ON (entry_date)');
    expect(sql).toContain(MAIN_SLEEP_ORDER_SQL);
  });

  it('get30DayMoodAggregates counts days with a mood and averages the per-day values', async () => {
    mockClient.query.mockResolvedValue({
      rows: [{ entries: 2, avg_mood: '45' }],
    });
    const result = await coachRepository.get30DayMoodAggregates(
      'user-1',
      '2026-06-11'
    );
    const [sql] = mockClient.query.mock.calls[0];
    expect(sql).toContain(DAILY_MOOD_VALUE_SQL);
    expect(sql).toContain('GROUP BY entry_date');
    expect(sql).toContain('IS NOT NULL');
    expect(result).toEqual({ entries: 2, avg_mood: '45' });
  });

  it('releases the client when a query throws', async () => {
    mockClient.query.mockRejectedValue(new Error('boom'));
    await expect(
      coachRepository.getNutritionAggregates(
        'user-1',
        '2026-06-01',
        '2026-06-07'
      )
    ).rejects.toThrow('boom');
    expect(mockClient.release).toHaveBeenCalled();
  });
});

describe('engagementRepository', () => {
  it('getLastExerciseDate returns the most recent entry_date or null', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [{ entry_date: '2026-06-09' }],
    });
    expect(await engagementRepository.getLastExerciseDate('user-1')).toBe(
      '2026-06-09'
    );

    mockClient.query.mockResolvedValueOnce({ rows: [] });
    expect(await engagementRepository.getLastExerciseDate('user-1')).toBeNull();
  });

  it('getWeightsSince reads weigh-ins from the start day on, oldest first', async () => {
    await engagementRepository.getWeightsSince('user-1', '2026-04-01');
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(params).toEqual(['user-1', '2026-04-01']);
    expect(sql).toContain('entry_date >= $2');
    expect(sql).toContain('ORDER BY entry_date ASC');
  });

  it('getWeeklyLoggedDayCount returns 0 when there are no rows', async () => {
    expect(
      await engagementRepository.getWeeklyLoggedDayCount('user-1', '2026-06-11')
    ).toBe(0);
  });

  it("getWeeklyLoggedDayCount anchors all three UNION branches on the caller's today", async () => {
    await engagementRepository.getWeeklyLoggedDayCount('user-1', '2026-06-11');
    const [sql, params] = mockClient.query.mock.calls[0];
    // All three UNION branches must carry the anchor — a single toContain
    // would pass with a half-fixed query.
    expect(sql.match(/entry_date >= \(\$2::date - 7\)/g)).toHaveLength(3);
    expect(sql).not.toContain('CURRENT_DATE');
    expect(params).toEqual(['user-1', '2026-06-11']);
  });

  it('getLoggedDates returns all distinct logged dates newest first without a lookback cap', async () => {
    const rows = [{ entry_date: '2026-06-11' }, { entry_date: '2026-06-10' }];
    mockClient.query.mockResolvedValueOnce({ rows });

    const result = await engagementRepository.getLoggedDates('user-1');

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('SELECT DISTINCT entry_date');
    expect(sql).toContain('ORDER BY entry_date DESC');
    expect(sql).not.toContain('entry_date >=');
    expect(params).toEqual(['user-1']);
  });

  it('getTodayActivityCounts maps the three count queries and defaults to 0', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [{ count: 3 }] })
      .mockResolvedValueOnce({ rows: [{ count: 1 }] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await engagementRepository.getTodayActivityCounts(
      'user-1',
      '2026-06-11',
      'UTC'
    );

    expect(result).toEqual({
      food_count: 3,
      exercise_count: 1,
      checkin_count: 0,
    });
    expect(mockClient.query).toHaveBeenCalledTimes(3);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it("getTodayActivityCounts anchors every query on the caller's today, bucketing fasts in the user's timezone", async () => {
    await engagementRepository.getTodayActivityCounts(
      'user-1',
      '2026-06-11',
      'Asia/Tokyo'
    );

    const [foodSql, foodParams] = mockClient.query.mock.calls[0];
    expect(foodSql).toContain('entry_date = $2::date');
    expect(foodSql).not.toContain('CURRENT_DATE');
    expect(foodParams).toEqual(['user-1', '2026-06-11']);

    const [exerciseSql, exerciseParams] = mockClient.query.mock.calls[1];
    expect(exerciseSql).toContain('entry_date = $2::date');
    expect(exerciseSql).not.toContain('CURRENT_DATE');
    expect(exerciseParams).toEqual(['user-1', '2026-06-11']);

    const [checkinSql, checkinParams] = mockClient.query.mock.calls[2];
    // All three entry_date branches plus the fasting branch must carry the
    // anchor — a single toContain would pass with a half-fixed query.
    expect(checkinSql.match(/entry_date = \$2::date/g)).toHaveLength(3);
    expect(checkinSql).toContain(
      '(start_time AT TIME ZONE $3)::date = $2::date'
    );
    expect(checkinSql).not.toContain('CURRENT_DATE');
    expect(checkinParams).toEqual(['user-1', '2026-06-11', 'Asia/Tokyo']);
  });
});

describe('habitRepository', () => {
  it('listHabits selects boolean custom categories for the user', async () => {
    const rows = [{ id: 'habit-1', name: 'meditate', data_type: 'boolean' }];
    mockClient.query.mockResolvedValue({ rows });

    const result = await habitRepository.listHabits('user-1');

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain("data_type = 'boolean'");
    expect(params).toEqual([
      'user-1',
      expect.arrayContaining(['menstruation_flow']),
    ]);
  });

  const habitStatements = () =>
    mockClient.query.mock.calls.map(([sql]: [string]) =>
      sql.trim().split(/\s+/).slice(0, 2).join(' ')
    );
  const habitCall = (prefix: string) =>
    mockClient.query.mock.calls.find(([sql]: [string]) => sql.includes(prefix));

  it('upsertHabitLog sets every row of the day when rows exist', async () => {
    mockClient.query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM custom_categories')) {
        return { rows: [{ id: 'habit-1' }] };
      }
      if (sql.trim().startsWith('UPDATE custom_measurements')) {
        // A frequency that allows several entries a day: two rows updated.
        return { rows: [], rowCount: 2 };
      }
      return { rows: [] };
    });

    await habitRepository.upsertHabitLog(
      'user-1',
      'habit-1',
      '2026-06-11',
      'false'
    );

    expect(habitStatements()).toEqual([
      'BEGIN',
      'SELECT id',
      'SELECT pg_advisory_xact_lock(lock_key)',
      'UPDATE custom_measurements',
      'COMMIT',
    ]);
    const [checkSql, checkParams] = habitCall('FROM custom_categories');
    expect(checkSql).toContain("data_type = 'boolean'");
    expect(checkSql).toContain('FOR SHARE');
    expect(checkParams).toEqual([
      'habit-1',
      'user-1',
      expect.arrayContaining(['menstruation_flow']),
      false,
    ]);
    const [, lockParams] = habitCall('pg_advisory_xact_lock');
    expect(lockParams).toEqual(['user-1', ['habit-1'], ['2026-06-11']]);
    const [updateSql, updateParams] = habitCall('UPDATE custom_measurements');
    // By user, category and day, not one row id, so no stale 'true' row stays.
    expect(updateSql).toContain('entry_date = $4');
    expect(updateParams).toEqual([
      'false',
      'user-1',
      'habit-1',
      '2026-06-11',
      'user-1',
    ]);
    expect(habitCall('INSERT INTO custom_measurements')).toBeUndefined();
  });

  it('upsertHabitLog inserts when no row exists', async () => {
    mockClient.query.mockImplementation(async (sql: string) =>
      sql.includes('FROM custom_categories')
        ? { rows: [{ id: 'habit-1' }] }
        : { rows: [], rowCount: 0 }
    );

    await habitRepository.upsertHabitLog(
      'user-1',
      'habit-1',
      '2026-06-11',
      'false'
    );

    const [, insertParams] = habitCall('INSERT INTO custom_measurements');
    expect(insertParams).toEqual([
      'user-1',
      'habit-1',
      'false',
      '2026-06-11',
      'user-1',
    ]);
    expect(habitStatements().at(-1)).toBe('COMMIT');
  });

  it('upsertHabitLog rejects owner-only or missing categories', async () => {
    mockClient.query.mockResolvedValue({ rows: [] });
    await expect(
      habitRepository.upsertHabitLog(
        'user-1',
        'cat-flow',
        '2026-06-11',
        'light'
      )
    ).rejects.toThrow(/Habit category not found/);
  });

  it('upsertHabitLog requires the category to still be a routine when asked', async () => {
    mockClient.query.mockResolvedValue({ rows: [] });
    await expect(
      habitRepository.upsertHabitLog(
        'user-1',
        'habit-1',
        '2026-06-11',
        'true',
        { requireRoutine: true }
      )
    ).rejects.toThrow('Routine not found.');
    const [checkSql, checkParams] = habitCall('FROM custom_categories');
    expect(checkSql).toContain('($4::boolean = false OR is_routine = true)');
    expect(checkParams).toEqual([
      'habit-1',
      'user-1',
      expect.arrayContaining(['menstruation_flow']),
      true,
    ]);
  });

  it('getHabitHistory adds range clauses only for provided bounds', async () => {
    await habitRepository.getHabitHistory('user-1', 'habit-1');
    let [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).not.toContain('entry_date >=');
    expect(sql).not.toContain('entry_date <=');
    expect(params).toEqual([
      'user-1',
      'habit-1',
      expect.arrayContaining(['menstruation_flow']),
    ]);

    await habitRepository.getHabitHistory(
      'user-1',
      'habit-1',
      '2026-06-01',
      '2026-06-11'
    );
    [sql, params] = mockClient.query.mock.calls[1];
    expect(sql).toContain('entry_date >= $4');
    expect(sql).toContain('entry_date <= $5');
    expect(params).toEqual([
      'user-1',
      'habit-1',
      expect.arrayContaining(['menstruation_flow']),
      '2026-06-01',
      '2026-06-11',
    ]);

    await habitRepository.getHabitHistory(
      'user-1',
      'habit-1',
      undefined,
      '2026-06-11'
    );
    [sql, params] = mockClient.query.mock.calls[2];
    expect(sql).not.toContain('entry_date >=');
    expect(sql).toContain('entry_date <= $4');
    expect(params).toEqual([
      'user-1',
      'habit-1',
      expect.arrayContaining(['menstruation_flow']),
      '2026-06-11',
    ]);
  });
});

describe('measurementRepository.getWaterTotalsByDateRange', () => {
  it('sums per day over the optional range', async () => {
    const rows = [{ entry_date: '2026-06-10', total_ml: '1500' }];
    mockClient.query.mockResolvedValue({ rows });

    const result = await measurementRepository.getWaterTotalsByDateRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('SUM(water_ml)');
    expect(sql).toContain('GROUP BY entry_date');
    expect(params).toEqual(['user-1', '2026-06-01', '2026-06-11']);
  });

  it('omits range clauses when no bounds are given', async () => {
    await measurementRepository.getWaterTotalsByDateRange('user-1');
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).not.toContain('entry_date >=');
    expect(sql).not.toContain('entry_date <=');
    expect(params).toEqual(['user-1']);
  });

  it.each([
    [undefined, undefined],
    ['2026-06-01', undefined],
    [undefined, '2026-06-11'],
  ])(
    'uses only the ledger checkout for an incomplete range (%s, %s)',
    async (start, end) => {
      await measurementRepository.getWaterTotalsByDateRange(
        'user-1',
        start,
        end
      );
      expect(getClient).toHaveBeenCalledTimes(1);
      expect(mockClient.query).toHaveBeenCalledTimes(1);
    }
  );
});

describe('reportRepository.getDailyNutritionTotalsRange', () => {
  it('returns per-day scaled totals including micros', async () => {
    const rows = [{ entry_date: '2026-06-10', calories: '1900', iron: '8' }];
    mockClient.query.mockResolvedValue({ rows });

    const result = await reportRepository.getDailyNutritionTotalsRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    // Food SUMs are COALESCE-wrapped and carry a dose-scaled supplement contribution.
    // They are `fe.`-qualified because the query now LEFT JOINs food_entries onto a
    // date set unioned with supplement-only days, which makes bare columns ambiguous.
    expect(sql).toContain(
      'COALESCE(SUM(fe.dietary_fiber * fe.quantity / NULLIF(fe.serving_size, 0)), 0)'
    );
    expect(sql).toContain(' as fiber');
    expect(sql).toContain(
      'COALESCE(SUM(fe.sugars * fe.quantity / NULLIF(fe.serving_size, 0)), 0)'
    );
    expect(sql).toContain(' as sugar');
    expect(params).toEqual(['user-1', '2026-06-01', '2026-06-11']);
  });
});

describe('exerciseEntry range/usage queries', () => {
  it('getDailyExerciseTotalsRange groups totals by entry_date', async () => {
    await exerciseEntryRepository.getDailyExerciseTotalsRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('GROUP BY ee.entry_date');
    expect(sql).toContain('ee.entry_date BETWEEN $2 AND $3');
    expect(params).toEqual(['user-1', '2026-06-01', '2026-06-11']);
    // Sessions without Active Calories, and the bigint steps sum cast so
    // node-pg returns a number.
    expect(sql).toContain("e.exercise_name IS DISTINCT FROM 'Active Calories'");
    expect(sql).toContain('::float8 AS steps');
  });

  it('getExerciseUsage returns rows with the total count', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [{ count: 9 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] });

    const result = await exerciseEntryRepository.getExerciseUsage(
      'user-1',
      'exercise-1',
      '2026-06-01',
      '2026-06-11',
      20,
      0
    );

    expect(result).toEqual({ rows: [{ id: 'entry-1' }], totalCount: 9 });
    const [, dataParams] = mockClient.query.mock.calls[1];
    expect(dataParams).toEqual([
      'user-1',
      'exercise-1',
      '2026-06-01',
      '2026-06-11',
      20,
      0,
    ]);
  });

  it('getExerciseDiaryRange returns entries plus their sets', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [{ id: 'ee-1' }, { id: 'ee-2' }] })
      .mockResolvedValueOnce({
        rows: [{ id: 's-1', exercise_entry_id: 'ee-1' }],
      });

    const result = await exerciseEntryRepository.getExerciseDiaryRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );

    expect(result).toEqual({
      entries: [{ id: 'ee-1' }, { id: 'ee-2' }],
      sets: [{ id: 's-1', exercise_entry_id: 'ee-1' }],
    });
    const [entriesSql, entriesParams] = mockClient.query.mock.calls[0];
    expect(entriesSql).toContain(
      'LEFT JOIN exercises e ON e.id = ee.exercise_id'
    );
    expect(entriesSql).toContain('ee.entry_date BETWEEN $2 AND $3');
    expect(entriesParams).toEqual(['user-1', '2026-06-01', '2026-06-11']);
    const [setsSql, setsParams] = mockClient.query.mock.calls[1];
    expect(setsSql).toContain('exercise_entry_id = ANY($1)');
    expect(setsParams).toEqual([['ee-1', 'ee-2']]);
  });

  it('getExerciseDiaryPage pages the entries and leaves out daily Active Calories', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ total: 7 }] })
      .mockResolvedValueOnce({ rows: [{ id: 'ee-3' }] })
      .mockResolvedValueOnce({
        rows: [{ id: 's-1', exercise_entry_id: 'ee-3' }],
      })
      .mockResolvedValueOnce({ rows: [] }); // scores

    const result = await exerciseEntryRepository.getExerciseDiaryPage(
      'user-1',
      '2026-06-01',
      '2026-06-11',
      { limit: 2, offset: 2 }
    );

    expect(result).toEqual({
      entries: [{ id: 'ee-3' }],
      sets: [{ id: 's-1', exercise_entry_id: 'ee-3' }],
      sessions: [],
      scores: [],
      totalCount: 7,
    });
    const calls = mockClient.query.mock.calls;
    // One read-only snapshot, so total_count matches the page.
    expect(calls[0][0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(calls[calls.length - 1][0]).toBe('COMMIT');
    const [countSql, countParams] = calls[1];
    expect(countSql).toContain(
      "ee.exercise_name IS DISTINCT FROM 'Active Calories'"
    );
    expect(countParams).toEqual(['user-1', '2026-06-01', '2026-06-11']);
    // A logged workout's exercise named Active Calories is kept.
    expect(countSql).toContain('OR ee.exercise_preset_entry_id IS NOT NULL');
    const [entriesSql, entriesParams] = calls[2];
    expect(entriesSql).toContain(
      "ee.exercise_name IS DISTINCT FROM 'Active Calories'"
    );
    expect(entriesSql).toContain(
      'ORDER BY ee.entry_date ASC NULLS LAST, ee.created_at ASC NULLS LAST, ee.sort_order ASC, ee.id ASC'
    );
    expect(entriesSql).toContain('LIMIT $4 OFFSET $5');
    expect(entriesParams).toEqual(['user-1', '2026-06-01', '2026-06-11', 2, 2]);
    expect(calls[3][1]).toEqual([['ee-3']]);
  });

  it('getExerciseDiaryPage keeps Active Calories when asked', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ total: 0 }] })
      .mockResolvedValueOnce({ rows: [] });

    const result = await exerciseEntryRepository.getExerciseDiaryPage(
      'user-1',
      '2026-06-01',
      '2026-06-11',
      { limit: 20, offset: 0, includeDailyEnergy: true }
    );

    expect(result).toEqual({
      entries: [],
      sets: [],
      sessions: [],
      scores: [],
      totalCount: 0,
    });
    // BEGIN, count, entries, COMMIT: no sets query for an empty page.
    expect(mockClient.query).toHaveBeenCalledTimes(4);
    for (const [sql] of mockClient.query.mock.calls) {
      expect(sql).not.toContain('Active Calories');
    }
  });

  it('getExerciseDiaryPage rolls back when a read fails', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error('boom'));

    await expect(
      exerciseEntryRepository.getExerciseDiaryPage(
        'user-1',
        '2026-06-01',
        '2026-06-11',
        { limit: 20, offset: 0 }
      )
    ).rejects.toThrow('boom');
    expect(mockClient.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(mockClient.release).toHaveBeenCalledWith(undefined);
  });

  it('getLatestFoodDiaryPage rolls back, or discards the connection', async () => {
    const read = () =>
      foodEntryRepository.getLatestFoodDiaryPage('user-1', {
        limit: 20,
        offset: 0,
      });
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error('boom'));
    await expect(read()).rejects.toThrow('boom');
    expect(mockClient.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(mockClient.release).toHaveBeenLastCalledWith(undefined);

    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error('boom'))
      .mockRejectedValueOnce(new Error('connection lost'));
    await expect(read()).rejects.toThrow('boom');
    expect(mockClient.release).toHaveBeenLastCalledWith(true);
  });

  it('getExerciseDiaryPage discards a connection that cannot roll back', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockRejectedValueOnce(new Error('boom'))
      .mockRejectedValueOnce(new Error('connection lost'));

    await expect(
      exerciseEntryRepository.getExerciseDiaryPage(
        'user-1',
        '2026-06-01',
        '2026-06-11',
        { limit: 20, offset: 0 }
      )
    ).rejects.toThrow('boom');
    expect(mockClient.release).toHaveBeenCalledWith(true);
  });

  it('getExerciseDiaryRange skips the sets query when there are no entries', async () => {
    const result = await exerciseEntryRepository.getExerciseDiaryRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );
    expect(result).toEqual({ entries: [], sets: [] });
    expect(mockClient.query).toHaveBeenCalledTimes(1);
  });

  // Answers the snapshot SELECT, the entry INSERT and the refetch so a
  // createExerciseEntry call can run end to end; the dedup lookup, when it
  // happens, finds nothing.
  function mockEntryCreateQueries() {
    mockClient.query.mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM exercise_entries')) {
        return { rows: [] };
      }
      if (sql.includes('FROM exercises WHERE id')) {
        return {
          rows: [
            { name: 'Running', calories_per_hour: 300, category: 'custom' },
          ],
        };
      }
      return { rows: [{ id: 'ee-new' }] };
    });
  }

  function findQueryCall(snippet: string) {
    return mockClient.query.mock.calls.find((call: unknown[]) =>
      String(call[0]).includes(snippet)
    );
  }

  it('createExerciseEntry dedupes manual same-exercise/same-date entries by default', async () => {
    mockEntryCreateQueries();
    await exerciseEntryRepository.createExerciseEntry(
      'user-1',
      { exercise_id: 'ex-1', entry_date: '2026-06-11' },
      'actor-1'
    );
    expect(findQueryCall('exercise_preset_entry_id IS NULL')).toBeDefined();
    expect(findQueryCall('INSERT INTO exercise_entries')).toBeDefined();
  });

  it('createExerciseEntry always inserts when skipDuplicateCheck is set', async () => {
    mockEntryCreateQueries();
    await exerciseEntryRepository.createExerciseEntry(
      'user-1',
      { exercise_id: 'ex-1', entry_date: '2026-06-11' },
      'actor-1',
      'Manual',
      null,
      { skipDuplicateCheck: true }
    );
    expect(findQueryCall('exercise_preset_entry_id IS NULL')).toBeUndefined();
    expect(findQueryCall('INSERT INTO exercise_entries')).toBeDefined();
  });

  it('updateExerciseEntry persists steps', async () => {
    mockClient.query.mockResolvedValue({ rows: [{ id: 'ee-1' }] });
    await exerciseEntryRepository.updateExerciseEntry(
      'ee-1',
      'user-1',
      'actor-1',
      { steps: 1234 }
    );
    const updateCall = mockClient.query.mock.calls.find((call: unknown[]) =>
      String(call[0]).includes('UPDATE exercise_entries')
    );
    expect(updateCall).toBeDefined();
    const [sql, params] = updateCall!;
    expect(sql).toContain('steps = $25');
    expect(params[24]).toBe(1234);
  });
});

describe('foodEntry recent/usage queries', () => {
  it('getFoodUsage returns rows with the total count and defaults count to 0', async () => {
    mockClient.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: 'entry-1' }] });

    const result = await foodEntryRepository.getFoodUsage(
      'user-1',
      'food-1',
      '2026-06-01',
      '2026-06-11',
      20,
      40
    );

    expect(result).toEqual({ rows: [{ id: 'entry-1' }], totalCount: 0 });
    const [, dataParams] = mockClient.query.mock.calls[1];
    expect(dataParams).toEqual([
      'user-1',
      'food-1',
      '2026-06-01',
      '2026-06-11',
      20,
      40,
    ]);
  });
});

describe('goalRepository.getGoalTimeline', () => {
  it('returns the compact goal history newest first', async () => {
    const rows = [
      {
        id: 'goal-1',
        goal_date: '2026-06-01',
        calories: 2200,
        protein: null,
        carbs: null,
        fat: null,
        water_goal_ml: null,
      },
    ];
    mockClient.query.mockResolvedValue({ rows });

    const result = await goalRepository.getGoalTimeline('user-1');

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain(
      'SELECT id, goal_date, calories, protein, carbs, fat, water_goal_ml'
    );
    expect(sql).toContain('ORDER BY goal_date DESC');
    expect(params).toEqual(['user-1']);
  });
});

describe('foodEntryMealRepository.getFoodEntryMealsByDateRange', () => {
  it('returns flat meal-container rows for the range in diary order', async () => {
    const rows = [{ id: 'fem-1', name: 'Protein Shake' }];
    mockClient.query.mockResolvedValue({ rows });

    const result = await foodEntryMealRepository.getFoodEntryMealsByDateRange(
      'user-1',
      '2026-06-01',
      '2026-06-11'
    );

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('FROM food_entry_meals fem');
    expect(sql).toContain(
      'LEFT JOIN meal_types mt ON fem.meal_type_id = mt.id'
    );
    expect(sql).toContain('fem.entry_date BETWEEN $2 AND $3');
    expect(sql).toContain('ORDER BY fem.entry_date ASC, fem.created_at ASC');
    expect(params).toEqual(['user-1', '2026-06-01', '2026-06-11']);
    expect(mockClient.release).toHaveBeenCalled();
  });
});

describe('externalProviderRepository.getActiveProvidersByTypes', () => {
  it('filters to active providers of the given types in cascade order', async () => {
    const rows = [
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ];
    mockClient.query.mockResolvedValue({ rows });

    const result = await externalProviderRepository.getActiveProvidersByTypes(
      'user-1',
      ['usda', 'openfoodfacts']
    );

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('FROM external_data_providers');
    expect(sql).toContain('is_active = TRUE');
    expect(sql).toContain('provider_type = ANY($2::text[])');
    expect(sql).toContain(
      'ORDER BY edp.sort_order ASC NULLS LAST, edp.created_at DESC'
    );
    expect(params).toEqual(['user-1', ['usda', 'openfoodfacts']]);
    expect(mockClient.release).toHaveBeenCalled();
  });
});

describe('fastingRepository.getFastingLogsOverlappingDay', () => {
  it('matches windows overlapping the user-timezone day, including open-ended fasts', async () => {
    const rows = [{ id: 'f1', status: 'ACTIVE' }];
    mockClient.query.mockResolvedValue({ rows });

    const result = await fastingRepository.getFastingLogsOverlappingDay(
      'user-1',
      '2026-06-01',
      'Pacific/Auckland'
    );

    expect(result).toBe(rows);
    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('(start_time AT TIME ZONE $3)::date <= $2::date');
    expect(sql).toContain(
      'end_time IS NULL OR (end_time AT TIME ZONE $3)::date >= $2::date'
    );
    // No bare ::date casts left — those bucket by the DB session timezone.
    expect(sql).not.toContain('start_time::date');
    expect(sql).not.toContain('end_time::date');
    expect(sql).toContain('ORDER BY start_time ASC');
    expect(params).toEqual(['user-1', '2026-06-01', 'Pacific/Auckland']);
    expect(mockClient.release).toHaveBeenCalled();
  });
});
