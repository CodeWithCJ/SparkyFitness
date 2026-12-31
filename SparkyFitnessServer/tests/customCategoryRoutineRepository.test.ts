import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import measurementRepository from '../models/measurementRepository.js';
import habitRepository from '../models/habitRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
}));

interface QueryCall {
  sql: string;
  params: unknown[] | undefined;
}

describe('custom category routine columns in the repository', () => {
  let mockClient: {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };
  let calls: QueryCall[];

  beforeEach(() => {
    calls = [];
    mockClient = {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        calls.push({ sql, params });
        return { rows: [{ id: 'cat-1', name: 'Brush teeth' }], rowCount: 1 };
      }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('selects the routine columns in getCustomCategories', async () => {
    await measurementRepository.getCustomCategories('user-1');
    expect(calls[0].sql).toContain('is_archived');
    expect(calls[0].sql.split('WHERE')[1]).not.toContain('is_archived');
    expect(calls[0].sql).toContain('is_routine');
    expect(calls[0].sql).toContain('routine_group');
    expect(calls[0].sql).toContain('notes');
    expect(calls[0].sql).toContain('schedule_type');
    expect(calls[0].sql).toContain('schedule_days_of_week');
    expect(calls[0].sql).toContain('schedule_interval_days');
    expect(calls[0].sql).toContain('schedule_start_date');
    expect(calls[0].sql).toContain('reminder_times');
  });

  it('inserts the routine columns in createCustomCategory with defaults', async () => {
    await measurementRepository.createCustomCategory({
      user_id: 'user-1',
      created_by_user_id: 'user-1',
      name: 'Brush teeth',
      frequency: 'Daily',
      measurement_type: 'unit',
      data_type: 'boolean',
      is_routine: true,
      routine_group: 'Care',
      notes: 'Twice a day',
      schedule_type: 'daily',
      reminder_times: ['08:00', '21:00'],
    });
    expect(calls[0].sql).toContain('is_routine');
    expect(calls[0].sql).toContain('reminder_times');
    // user_id, name, display_name, frequency, measurement_type, data_type,
    // is_routine, routine_group, notes, schedule_type, days_of_week,
    // interval_days, start_date, reminder_times, created_by_user_id
    expect(calls[0].params?.[6]).toBe(true);
    expect(calls[0].params?.[7]).toBe('Care');
    expect(calls[0].params?.[9]).toBe('daily');
    expect(calls[0].params?.[13]).toEqual(['08:00', '21:00']);
  });

  it('keeps omitted routine columns and clears explicit nulls on update', async () => {
    await measurementRepository.updateCustomCategory(
      'cat-1',
      'user-1',
      'user-1',
      {
        display_name: 'Brush',
        routine_group: null,
        schedule_type: null,
      }
    );
    const { sql, params } = calls[0];
    expect(sql).toContain('routine_group = $9');
    expect(sql).toContain('schedule_type = $10');
    // Omitted columns are not in the SET list at all.
    expect(sql).not.toContain('notes =');
    expect(sql).not.toContain('reminder_times =');
    expect(sql).not.toContain('is_routine =');
    expect(sql).not.toContain('is_archived =');
    expect(params?.[8]).toBeNull();
    expect(params?.[9]).toBeNull();
    // Legacy fields keep their fixed positions.
    expect(params?.[0]).toBeUndefined();
    expect(params?.[1]).toBe('Brush');
    expect(params?.[5]).toBe('user-1');
    expect(params?.[6]).toBe('cat-1');
    expect(params?.[7]).toBe('user-1');
  });

  it('archives with the acting user and restores without rewriting routine fields', async () => {
    expect(
      await measurementRepository.archiveCustomCategory(
        'cat-1',
        'owner',
        'actor'
      )
    ).toBe(true);
    expect(calls[0].sql).toContain('is_archived = true');
    expect(calls[0].sql).toContain('updated_by_user_id = $3');
    expect(calls[0].sql).toContain('WHERE id = $1 AND user_id = $2');
    expect(calls[0].params).toEqual(['cat-1', 'owner', 'actor']);
    await measurementRepository.updateCustomCategory(
      'cat-1',
      'owner',
      'actor',
      { is_archived: false }
    );
    expect(calls[1].sql).toContain('is_archived = $9');
    expect(calls[1].params?.[8]).toBe(false);
    expect(calls[1].sql).not.toContain('is_routine =');
    expect(calls[1].sql).toContain('display_name = COALESCE($2, display_name)');
    await measurementRepository.updateCustomCategory(
      'cat-1',
      'owner',
      'actor',
      { display_name: null, is_archived: false }
    );
    expect(calls[2].sql).toContain('display_name = $2::text');
    expect(calls[2].params?.[1]).toBeNull();
    expect(calls[2].params?.[8]).toBe(false);
    expect(calls[2].sql).not.toContain('AND is_archived = true');

    await measurementRepository.updateCustomCategory(
      'cat-1',
      'owner',
      'actor',
      { display_name: null, is_archived: false },
      { requireArchived: true }
    );
    expect(calls[3].sql).toContain('display_name = $2::text');
    expect(calls[3].params?.[1]).toBeNull();
    expect(calls[3].sql).toContain('AND is_archived = true');
  });

  it('sets is_routine when the update carries it', async () => {
    await measurementRepository.updateCustomCategory(
      'cat-1',
      'user-1',
      'user-1',
      {
        is_routine: true,
      }
    );
    expect(calls[0].sql).toContain('is_routine = $9');
    expect(calls[0].params?.[8]).toBe(true);
  });

  it('ignores a routine column that is present with an undefined value', async () => {
    await measurementRepository.updateCustomCategory(
      'cat-1',
      'user-1',
      'user-1',
      { notes: undefined }
    );
    expect(calls[0].sql).not.toContain('notes =');
    expect(calls[0].params).toHaveLength(8);
  });
});

describe('habitRepository.getRoutinesForDay', () => {
  let mockClient: {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns due, done and streak for each routine', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'r-brush',
          name: 'brush_teeth',
          display_name: 'Brush teeth',
          is_routine: true,
          routine_group: 'Care',
          notes: null,
          schedule_type: 'daily',
          schedule_days_of_week: null,
          schedule_interval_days: null,
          schedule_start_date: null,
          reminder_times: ['08:00'],
        },
        {
          id: 'r-shave',
          name: 'shave',
          display_name: 'Shave',
          is_routine: true,
          routine_group: null,
          notes: null,
          schedule_type: 'specific_days',
          schedule_days_of_week: [1, 3, 5],
          schedule_interval_days: null,
          schedule_start_date: null,
          reminder_times: null,
        },
      ],
    });
    mockClient.query.mockResolvedValueOnce({
      rows: [
        { category_id: 'r-brush', entry_date: '2026-06-24', value: 'true' },
        { category_id: 'r-brush', entry_date: '2026-06-25', value: 'true' },
        { category_id: 'r-brush', entry_date: '2026-06-26', value: 'true' },
        // A false row is not a tick; on the target day it is a No.
        { category_id: 'r-shave', entry_date: '2026-06-22', value: 'false' },
        { category_id: 'r-shave', entry_date: '2026-06-26', value: 'false' },
      ],
    });

    const routines = await habitRepository.getRoutinesForDay(
      'user-1',
      '2026-06-26'
    );

    expect(routines).toHaveLength(2);
    expect(routines[0]).toMatchObject({
      id: 'r-brush',
      routine_group: 'Care',
      due: true,
      done: true,
      streak: 3,
      reminder_times: ['08:00'],
    });
    expect(routines[1]).toMatchObject({
      id: 'r-shave',
      due: true, // 2026-06-26 is a Friday
      done: false,
      streak: 0,
    });
    // No lower bound: true rows up to the day, and the day's own rows.
    const measurementCall = mockClient.query.mock.calls[1];
    const measurementParams = measurementCall[1] as unknown[];
    expect(measurementParams).toHaveLength(3);
    expect(measurementParams[2]).toBe('2026-06-26');
    expect(measurementCall[0]).toContain("value::text = 'true'");
    expect(measurementCall[0]).not.toContain('365');
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('reports a streak longer than a year from all true ticks', async () => {
    mockClient.query.mockResolvedValueOnce({
      rows: [
        {
          id: 'r-brush',
          name: 'brush_teeth',
          display_name: 'Brush teeth',
          is_routine: true,
          routine_group: null,
          notes: null,
          schedule_type: 'daily',
          schedule_days_of_week: null,
          schedule_interval_days: null,
          schedule_start_date: null,
          reminder_times: null,
        },
      ],
    });
    const end = Date.UTC(2026, 5, 26);
    const rows = Array.from({ length: 400 }, (_, index) => ({
      category_id: 'r-brush',
      entry_date: new Date(end - (399 - index) * 86400000)
        .toISOString()
        .slice(0, 10),
      value: 'true',
    }));
    mockClient.query.mockResolvedValueOnce({ rows });

    const routines = await habitRepository.getRoutinesForDay(
      'user-1',
      '2026-06-26'
    );

    expect(routines[0]).toMatchObject({
      id: 'r-brush',
      due: true,
      done: true,
      streak: 400,
    });
  });

  it('returns an empty list without a measurements query when there are no routines', async () => {
    mockClient.query.mockResolvedValueOnce({ rows: [] });
    const routines = await habitRepository.getRoutinesForDay(
      'user-1',
      '2026-06-26'
    );
    expect(routines).toEqual([]);
    expect(mockClient.query).toHaveBeenCalledTimes(1);
  });
});

describe('habitRepository.getRoutineForDay', () => {
  let mockClient: {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns one routine with its due, done and streak state', async () => {
    mockClient.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'r-brush',
            name: 'brush_teeth',
            display_name: 'Brush teeth',
            is_routine: true,
            routine_group: 'Care',
            notes: null,
            schedule_type: 'daily',
            schedule_days_of_week: null,
            schedule_interval_days: null,
            schedule_start_date: null,
            reminder_times: ['08:00'],
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          { entry_date: '2026-06-25', value: 'true' },
          { entry_date: '2026-06-26', value: 'true' },
        ],
      });

    const routine = await habitRepository.getRoutineForDay(
      'user-1',
      'r-brush',
      '2026-06-26'
    );

    expect(routine).toMatchObject({
      id: 'r-brush',
      routine_group: 'Care',
      due: true,
      done: true,
      streak: 2,
      reminder_times: ['08:00'],
    });
    const [categorySql, categoryParams] = mockClient.query.mock.calls[0];
    expect(categorySql).toContain('is_routine = true');
    expect(categorySql).toContain('NOT is_archived');
    expect(categorySql).toContain("data_type = 'boolean'");
    expect(categorySql).toContain('user_id = $2');
    expect(categorySql).toContain('name <> ALL($3::text[])');
    expect(categoryParams).toEqual([
      'r-brush',
      'user-1',
      expect.arrayContaining(['menstruation_flow']),
    ]);
    const [measurementSql, measurementParams] = mockClient.query.mock.calls[1];
    expect(measurementSql).toContain("value::text = 'true'");
    expect(measurementSql).toContain('entry_date <= $3');
    expect(measurementParams).toEqual(['user-1', 'r-brush', '2026-06-26']);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('returns null without reading ticks when the category is not a routine the user owns', async () => {
    mockClient.query.mockResolvedValueOnce({ rows: [] });

    await expect(
      habitRepository.getRoutineForDay('user-1', 'r-1', '2026-06-26')
    ).resolves.toBeNull();
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });
});

describe('habitRepository.getRoutineAnswers', () => {
  let mockClient: {
    query: ReturnType<typeof vi.fn>;
    release: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient as never);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('excludes archived routines when loading routine answers for insights', async () => {
    mockClient.query
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'r-brush',
            name: 'brush_teeth',
            display_name: 'Brush teeth',
            is_routine: true,
            routine_group: 'Care',
            notes: null,
            schedule_type: 'daily',
            schedule_days_of_week: null,
            schedule_interval_days: null,
            schedule_start_date: null,
            reminder_times: null,
            first_answer_date: '2026-06-01',
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            category_id: 'r-brush',
            entry_date: '2026-06-26',
            value: 'true',
          },
        ],
      });

    const result = await habitRepository.getRoutineAnswers(
      'user-1',
      '2026-06-01',
      '2026-06-26'
    );

    expect(result.routines).toHaveLength(1);
    expect(result.answers).toHaveLength(1);
    const [categorySql, categoryParams] = mockClient.query.mock.calls[0];
    expect(categorySql).toContain('c.is_routine = true');
    expect(categorySql).toContain('NOT c.is_archived');
    expect(categorySql).toContain("c.data_type = 'boolean'");
    expect(categoryParams).toEqual([
      'user-1',
      expect.arrayContaining(['menstruation_flow']),
    ]);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });
});
