import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import measurementRepository from '../models/measurementRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

describe('measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('returns the row when data exists on or before the requested date', async () => {
    const row = {
      id: 'measurement-1',
      user_id: 'user-1',
      entry_date: '2026-06-12',
      weight: 80,
    };
    mockClient.query.mockResolvedValue({ rows: [row] });

    const result =
      await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
        'user-1',
        '2026-06-12'
      );

    expect(result).toEqual(row);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('selects bmr for the exact date while other fields carry forward', async () => {
    // The one-line fix for issue #2395. Reverting `entry_date = $2` back to `<= $2`
    // for bmr passed the whole suite before this, so the query text is asserted
    // directly: a measured BMR describes the day it was taken, and nothing else.
    mockClient.query.mockResolvedValue({ rows: [{ id: 'm1' }] });

    await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
      'user-1',
      '2026-06-12'
    );

    const sql: string = mockClient.query.mock.calls[0][0];
    const bmrSubselect = sql
      .split('\n')
      .find((line: string) => line.includes(') as bmr'));

    expect(bmrSubselect).toBeDefined();
    expect(bmrSubselect).toContain('entry_date = $2');
    expect(bmrSubselect).not.toContain('entry_date <= $2');

    // Body composition is still carried forward — only bmr changed.
    const weightSubselect = sql
      .split('\n')
      .find((line: string) => line.includes(') as weight'));
    expect(weightSubselect).toContain('entry_date <= $2');
  });

  it('returns null when no data exists', async () => {
    mockClient.query.mockResolvedValue({ rows: [{ id: null }] });

    const result =
      await measurementRepository.getLatestCheckInMeasurementsOnOrBeforeDate(
        'user-1',
        '2026-06-13'
      );

    expect(result).toBeNull();
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });
});

describe('measurementRepository.getLatestManualCustomEntriesOnOrBeforeDate', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const runQuery = async () => {
    mockClient.query.mockResolvedValue({ rows: [] });
    await measurementRepository.getLatestManualCustomEntriesOnOrBeforeDate(
      'user-1',
      '2026-05-10'
    );
    return mockClient.query.mock.calls[0][0] as string;
  };

  it('binds the user and the day in order and scopes the client to the user', async () => {
    // A swap of the two parameters would keep every other assertion green while
    // returning another user's rows, so the binding order is asserted directly.
    await runQuery();

    expect(mockClient.query.mock.calls[0][1]).toEqual(['user-1', '2026-05-10']);
    expect(vi.mocked(getClient)).toHaveBeenCalledWith('user-1');
  });

  it('resolves one row per category in a single query', async () => {
    const sql = await runQuery();
    expect(sql).toContain('DISTINCT ON (cm.category_id)');
    expect(mockClient.query).toHaveBeenCalledTimes(1);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('bounds the lookup to on-or-before the requested day', async () => {
    const sql = await runQuery();
    expect(sql).toContain('cm.entry_date <= $2');
    expect(sql).not.toContain('cm.entry_date = $2');
  });

  it('restricts suggestions to manual sources so a sync sample is never offered', async () => {
    const sql = await runQuery();
    expect(sql).toContain("cm.source = 'manual'");
    expect(sql).toContain('cm.value IS NOT NULL');
  });

  it('orders by day then timestamp so the newest manual value wins', async () => {
    const sql = await runQuery();
    expect(sql).toContain(
      'ORDER BY cm.category_id, cm.entry_date DESC, cm.entry_timestamp DESC, cm.id DESC'
    );
  });
});

describe('measurementRepository.upsertStepData', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const findQuery = (fragment: string): { text: string; values: any[] } =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    mockClient.query.mock.calls
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((call: any[]) => ({ text: call[0], values: call[1] }))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .find((call: any) => call.text.includes(fragment));

  beforeEach(() => {
    mockClient = {
      query: vi.fn(),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  // Regression: a smaller/partial sync read must not clobber a complete day's
  // total. The web Daily Steps chart showed 13,441 while the mobile check-in
  // showed 4,252 because a later, smaller device/provider read overwrote the
  // full total in check_in_measurements.steps.
  it('updates existing days with a max-wins GREATEST so a smaller read cannot lower the total', async () => {
    mockClient.query.mockImplementation(async (text: string) => {
      if (text.startsWith('SELECT')) {
        return { rows: [{ id: 'ci-1', steps: 13441 }] };
      }
      return { rows: [{ id: 'ci-1', steps: 13441 }] };
    });

    await measurementRepository.upsertStepData(
      'user-1',
      'acting-1',
      4252,
      '2026-07-07',
      'Fitbit'
    );

    const update = findQuery('UPDATE check_in_measurements');
    expect(update).toBeDefined();
    expect(update.text).toContain('steps = GREATEST($1::integer, steps)');
    expect(update.values).toEqual([4252, 'acting-1', '2026-07-07', 'user-1']);
  });

  it('inserts the incoming value verbatim when no row exists for the day', async () => {
    mockClient.query.mockImplementation(async (text: string) => {
      if (text.startsWith('SELECT')) {
        return { rows: [] };
      }
      return { rows: [{ id: 'ci-2', steps: 4252 }] };
    });

    await measurementRepository.upsertStepData(
      'user-1',
      'acting-1',
      4252,
      '2026-07-07',
      'Fitbit'
    );

    expect(findQuery('UPDATE check_in_measurements')).toBeUndefined();
    const insert = findQuery('INSERT INTO check_in_measurements');
    expect(insert).toBeDefined();
    expect(insert.values).toEqual(['user-1', '2026-07-07', 4252, 'acting-1']);
  });
});

describe('measurementRepository.getLatestWeightHeight', () => {
  it('prefers prior measurements and falls back to the earliest later value for each field', async () => {
    const client = {
      query: vi
        .fn()
        .mockResolvedValue({ rows: [{ weight: '80', height: '180' }] }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(client);

    const result = await measurementRepository.getLatestWeightHeight(
      'user-1',
      '2026-08-08'
    );

    expect(result).toEqual({ weightKg: 80, heightCm: 180 });
    const [sql, params] = client.query.mock.calls[0];
    expect(params).toEqual(['user-1', '2026-08-08']);
    for (const field of ['weight', 'height']) {
      expect(sql).toContain(
        `WHERE user_id = $1 AND entry_date <= $2 AND ${field} IS NOT NULL AND ${field} > 0`
      );
      expect(sql).toContain(
        `WHERE user_id = $1 AND entry_date > $2 AND ${field} IS NOT NULL AND ${field} > 0`
      );
    }
    expect(sql).toContain('COALESCE((SELECT weight');
    expect(sql).toContain('COALESCE((SELECT height');
    expect(sql).toContain('ORDER BY entry_date ASC, updated_at DESC LIMIT 1');
    expect(client.release).toHaveBeenCalledOnce();
  });
});

describe('measurementRepository.getCustomMeasurementsByDateRange', () => {
  it('excludes a reading linked to another user’s category but keeps archived history', async () => {
    // Execute the range query with both valid and mismatched ownership.
    const db = new DatabaseSync(':memory:');
    try {
      db.exec(`
        CREATE TABLE custom_categories (id TEXT, user_id TEXT, is_archived BOOLEAN);
        CREATE TABLE custom_measurements (category_id TEXT, user_id TEXT, entry_date TEXT, entry_timestamp TEXT, entry_hour INTEGER, value TEXT);
        INSERT INTO custom_categories VALUES ('own', 'u1', true), ('other', 'u2', false);
        INSERT INTO custom_measurements VALUES
          ('own','u1','2026-08-01',NULL,NULL,'10'),
          ('other','u1','2026-08-01',NULL,NULL,'20'),
          ('own','u2','2026-08-01',NULL,NULL,'30');
      `);
      vi.mocked(getClient).mockResolvedValue({
        query: async (sql: string, [user, category, from, to]: string[]) => ({
          rows: db
            .prepare(sql)
            .all({ $1: user, $2: category, $3: from, $4: to }),
        }),
        release: vi.fn(),
      } as never);
      const range = (id: string) =>
        measurementRepository.getCustomMeasurementsByDateRange(
          'u1',
          id,
          '2026-08-01',
          '2026-08-30'
        );
      expect(await range('other')).toEqual([]);
      expect(await range('own')).toEqual([
        expect.objectContaining({ value: '10' }),
      ]);
    } finally {
      db.close();
    }
  });

  it('selects entry_date and entry_timestamp next to the older date and timestamp aliases', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    await measurementRepository.getCustomMeasurementsByDateRange(
      'user-1',
      'cat-1',
      '2026-08-01',
      '2026-08-30'
    );

    const sql = String(query.mock.calls[0][0]);
    const columns = sql.slice(sql.indexOf('SELECT') + 6, sql.indexOf(' FROM '));
    const selected = columns.split(',').map((c) => c.trim());
    expect(selected).toEqual(
      expect.arrayContaining([
        'cm.entry_date',
        'cm.entry_timestamp',
        'cm.entry_date AS date',
        'cm.entry_timestamp AS timestamp',
      ])
    );
    expect(sql).toMatch(
      /JOIN custom_categories cc\s+ON cc\.id = cm\.category_id\s+AND cc\.user_id = cm\.user_id/i
    );
  });
});

describe('measurementRepository.deleteCustomCategory', () => {
  it('deletes custom_measurements before deleting the category inside a transaction', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM custom_categories')) {
        return { rows: [{ id: 'cat-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    const deleted = await measurementRepository.deleteCustomCategory(
      'cat-1',
      'user-1'
    );

    expect(deleted).toBe(true);
    const sqls = query.mock.calls.map((c) => String(c[0]));
    const delReadingsIdx = sqls.findIndex((s) =>
      s.includes('DELETE FROM custom_measurements')
    );
    const delCatIdx = sqls.findIndex((s) =>
      s.includes('DELETE FROM custom_categories')
    );
    expect(sqls[0]).toBe('BEGIN');
    expect(delReadingsIdx).toBeGreaterThan(0);
    expect(delCatIdx).toBeGreaterThan(delReadingsIdx);
    expect(sqls[sqls.length - 1]).toBe('COMMIT');
  });

  it('returns false without deleting measurements when the category does not exist', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('SELECT id FROM custom_categories')) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    const deleted = await measurementRepository.deleteCustomCategory(
      'missing-cat',
      'user-1'
    );

    expect(deleted).toBe(false);
    const sqls = query.mock.calls.map((c) => String(c[0]));
    expect(
      sqls.some((s) => s.includes('DELETE FROM custom_measurements'))
    ).toBe(false);
    expect(sqls.some((s) => s.includes('DELETE FROM custom_categories'))).toBe(
      false
    );
  });
});

describe('measurementRepository.upsertCustomMeasurement category lock', () => {
  it('acquires the day advisory lock before FOR SHARE on custom_categories', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM custom_categories')) {
        return { rows: [{ id: 'cat-1' }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO custom_measurements')) {
        return { rows: [{ id: 'cm-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    await measurementRepository.upsertCustomMeasurement(
      'user-1',
      'user-1',
      'cat-1',
      75,
      '2026-12-01',
      0,
      '2026-12-01T00:00:00Z',
      null,
      'Daily',
      'manual'
    );

    const sqls = query.mock.calls.map((c) => String(c[0]));
    const unitLockIdx = sqls.findIndex((s) =>
      s.includes('pg_advisory_xact_lock_shared(')
    );
    const dayLockIdx = sqls.findIndex((s) =>
      s.includes('pg_advisory_xact_lock(')
    );
    const catLockIdx = sqls.findIndex(
      (s) => s.includes('FROM custom_categories') && s.includes('FOR SHARE')
    );
    expect(unitLockIdx).toBeGreaterThan(0);
    expect(dayLockIdx).toBeGreaterThan(unitLockIdx);
    expect(catLockIdx).toBeGreaterThan(dayLockIdx);
  });

  it('surfaces 42501/403 when a read-only delegate can select the category but not lock it FOR SHARE', async () => {
    const query = vi.fn().mockImplementation(async (sql: string) => {
      if (sql.includes('FROM custom_categories') && sql.includes('FOR SHARE')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM custom_categories')) {
        return { rows: [{ id: 'cat-1' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    vi.mocked(getClient).mockResolvedValue({
      query,
      release: vi.fn(),
    } as never);

    await expect(
      measurementRepository.upsertCustomMeasurement(
        'user-1',
        'delegate-reports',
        'cat-1',
        90,
        '2026-01-09',
        0,
        '2026-01-09T00:00:00Z',
        null,
        'Daily',
        'manual'
      )
    ).rejects.toMatchObject({ code: '42501', statusCode: 403 });
  });
});
