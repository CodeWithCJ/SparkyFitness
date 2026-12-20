import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  deletePlateInventory,
  getPlateInventory,
  PlateInventoryChangedError,
  savePlateInventory,
} from '../models/plateInventoryRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const row = {
  id: 'inv-1',
  user_id: 'user-1',
  weight_unit: 'kg',
  plates: [{ weight: 20, pairs: 2 }],
  collars_enabled: false,
  collar_weight: '2.500',
  created_at: '2026-10-24T00:00:00Z',
  updated_at: '2026-10-24T00:00:00Z',
};
const barRows = [
  { id: 'b1', name: null, kind: 'barbell', weight: '20.000' },
  { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: '30.000' },
];
type QueryResult = { rows: Record<string, unknown>[]; rowCount: number };
const query = vi.fn(
  async (_sql: string, _params?: unknown[]): Promise<QueryResult> => ({
    rows: [row],
    rowCount: 1,
  })
);
const release = vi.fn();

const noRows = { rows: [], rowCount: 0 };
const isLinkCheck = (sql: string) =>
  sql.trim().startsWith('SELECT 1 FROM exercise_equipment_links');

/**
 * Inventory queries answer the inventory row, bar reads the bar rows; no
 * exercise is linked to a bar.
 */
function answerRowsAndBars() {
  query.mockImplementation(async (sql: string) => {
    if (isLinkCheck(sql)) return noRows;
    return sql.includes('FROM plate_bars') && sql.trim().startsWith('SELECT')
      ? { rows: barRows, rowCount: barRows.length }
      : { rows: [row], rowCount: 1 };
  });
}

const body = {
  weight_unit: 'kg' as const,
  bars: [
    { id: 'b1', name: null, kind: 'barbell' as const, weight: 20 },
    { id: 'ssb', name: 'Safety squat bar', kind: 'other' as const, weight: 30 },
  ],
  plates: [{ weight: 20, pairs: 2 }],
  collars_enabled: false,
  collar_weight: 2.5,
};

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [row], rowCount: 1 });
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('plateInventoryRepository', () => {
  it('reads the inventory and its bars in one statement, bars in their order', async () => {
    query.mockResolvedValueOnce({
      rows: [{ ...row, bar_rows: barRows }],
      rowCount: 1,
    });
    const inventory = await getPlateInventory('user-1', 'auth-1');
    expect(getClient).toHaveBeenCalledWith('user-1', 'auth-1');
    expect(inventory?.collar_weight).toBe(2.5);
    expect(inventory?.created_at).toBe('2026-10-24T00:00:00.000Z');
    expect(inventory?.bars).toEqual([
      { id: 'b1', name: null, kind: 'barbell', weight: 20 },
      { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: 30 },
    ]);
    // One query, so a save committing in between cannot mix two inventories.
    expect(query).toHaveBeenCalledOnce();
    expect(query.mock.calls[0]?.[0]).toContain('ORDER BY b.position');
    expect(release).toHaveBeenCalledOnce();
  });

  it('returns null when nothing is saved', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await getPlateInventory('user-1')).toBeNull();
  });

  it('saves the inventory, still writing the JSON list, and records who made the change', async () => {
    answerRowsAndBars();
    await savePlateInventory('user-1', body, 'delegate-1');
    const upsert = query.mock.calls.find(([sql]) =>
      sql.includes('ON CONFLICT (user_id) DO UPDATE')
    );
    const [, params] = upsert!;
    expect(params?.[0]).toBe('user-1');
    // An older server after a rollback reads the same bars.
    expect(params?.[2]).toBe(JSON.stringify(body.bars));
    expect(params?.[6]).toBe('delegate-1');
    expect(release).toHaveBeenCalledOnce();
  });

  it('keeps bars by id: deletes the ones left out and upserts the rest in order', async () => {
    answerRowsAndBars();
    await savePlateInventory('user-1', body);
    const sqls = query.mock.calls.map(([sql]) => sql.trim());
    const deleteAt = sqls.findIndex((sql) =>
      sql.startsWith('DELETE FROM plate_bars')
    );
    const insertAt = sqls.findIndex((sql) =>
      sql.startsWith('INSERT INTO plate_bars')
    );
    expect(deleteAt).toBeGreaterThan(-1);
    expect(insertAt).toBeGreaterThan(deleteAt);
    expect(query.mock.calls[deleteAt]?.[1]).toEqual(['user-1', ['b1', 'ssb']]);
    const [insertSql, insertParams] = query.mock.calls[insertAt]!;
    expect(insertSql).toContain('WITH ORDINALITY');
    expect(insertSql).toContain('ON CONFLICT (user_id, id) DO UPDATE');
    expect(insertParams).toEqual([
      'user-1',
      JSON.stringify(body.bars),
      'user-1',
    ]);
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls.at(-1)).toBe('COMMIT');
  });

  describe('a save edited from a known inventory (expected_updated_at)', () => {
    /** Answers the locked read with `storedAt` (no row when null). */
    function answerStoredAt(storedAt: string | null, upsertRows = [row]) {
      query.mockImplementation(async (sql: string) => {
        const text = sql.trim();
        if (text.startsWith('SELECT updated_at FROM plate_inventories')) {
          return storedAt === null
            ? { rows: [], rowCount: 0 }
            : { rows: [{ updated_at: new Date(storedAt) }], rowCount: 1 };
        }
        if (text.startsWith('INSERT INTO plate_inventories')) {
          return { rows: upsertRows, rowCount: upsertRows.length };
        }
        if (text.includes('FROM plate_bars') && text.startsWith('SELECT')) {
          return { rows: barRows, rowCount: barRows.length };
        }
        return { rows: [], rowCount: 0 };
      });
    }
    const ran = (start: string) =>
      query.mock.calls.some(([sql]) => sql.trim().startsWith(start));

    it('saves when the stored inventory is the one the form opened, checked under a row lock', async () => {
      answerStoredAt('2026-10-24T00:00:00.123456Z');
      await savePlateInventory('user-1', {
        ...body,
        expected_updated_at: '2026-10-24T00:00:00.123Z',
      });
      const lock = query.mock.calls.find(([sql]) =>
        sql.includes('SELECT updated_at FROM plate_inventories')
      );
      expect(lock?.[0]).toContain('FOR UPDATE');
      expect(ran('DELETE FROM plate_bars')).toBe(true);
      expect(ran('INSERT INTO plate_bars')).toBe(true);
      // A form that knows the inventory may delete any bar it left out.
      expect(ran('SELECT 1 FROM exercise_equipment_links')).toBe(false);
      expect(query.mock.calls.at(-1)?.[0]).toBe('COMMIT');
    });

    it('refuses, changing nothing, when the inventory was saved again since', async () => {
      answerStoredAt('2026-10-25T09:00:00.000Z');
      await expect(
        savePlateInventory('user-1', {
          ...body,
          expected_updated_at: '2026-10-24T00:00:00.000Z',
        })
      ).rejects.toBeInstanceOf(PlateInventoryChangedError);
      expect(ran('INSERT INTO plate_inventories')).toBe(false);
      expect(ran('DELETE FROM plate_bars')).toBe(false);
      expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    });

    it('refuses when the inventory it opened was reset since', async () => {
      answerStoredAt(null);
      await expect(
        savePlateInventory('user-1', {
          ...body,
          expected_updated_at: '2026-10-24T00:00:00.000Z',
        })
      ).rejects.toBeInstanceOf(PlateInventoryChangedError);
      expect(ran('INSERT INTO plate_inventories')).toBe(false);
    });

    it('refuses a form opened before any inventory once one is saved', async () => {
      answerStoredAt('2026-10-24T00:00:00.000Z');
      await expect(
        savePlateInventory('user-1', { ...body, expected_updated_at: null })
      ).rejects.toBeInstanceOf(PlateInventoryChangedError);
      expect(ran('INSERT INTO plate_inventories')).toBe(false);
    });

    it('creates the first inventory, but never replaces one another save created meanwhile', async () => {
      answerStoredAt(null);
      await savePlateInventory('user-1', {
        ...body,
        expected_updated_at: null,
      });
      const upsert = query.mock.calls.find(([sql]) =>
        sql.trim().startsWith('INSERT INTO plate_inventories')
      );
      expect(upsert?.[0]).toContain('WHERE NOT $8::boolean');
      expect(upsert?.[1]?.[7]).toBe(true);

      vi.clearAllMocks();
      // The other save committed between the read and the insert: the
      // conditional update leaves its row alone and returns none.
      answerStoredAt(null, []);
      await expect(
        savePlateInventory('user-1', { ...body, expected_updated_at: null })
      ).rejects.toBeInstanceOf(PlateInventoryChangedError);
      expect(ran('DELETE FROM plate_bars')).toBe(false);
    });
  });

  describe('a save from an older client (no expected_updated_at)', () => {
    function answerLinked(linked: boolean) {
      query.mockImplementation(async (sql: string) => {
        const text = sql.trim();
        if (text.startsWith('SELECT 1 FROM exercise_equipment_links')) {
          return linked
            ? { rows: [{}], rowCount: 1 }
            : { rows: [], rowCount: 0 };
        }
        if (text.includes('FROM plate_bars') && text.startsWith('SELECT')) {
          return { rows: barRows, rowCount: barRows.length };
        }
        return { rows: [row], rowCount: 1 };
      });
    }

    it('saves as before when no linked bar would be deleted', async () => {
      answerLinked(false);
      await savePlateInventory('user-1', body);
      const check = query.mock.calls.find(([sql]) =>
        sql.trim().startsWith('SELECT 1 FROM exercise_equipment_links')
      );
      expect(check?.[1]).toEqual(['user-1', ['b1', 'ssb']]);
      const sqls = query.mock.calls.map(([sql]) => sql.trim());
      // Checked after the inventory row is locked by the upsert, before any
      // bar is deleted.
      const upsertAt = sqls.findIndex((sql) =>
        sql.startsWith('INSERT INTO plate_inventories')
      );
      const checkAt = sqls.findIndex((sql) =>
        sql.startsWith('SELECT 1 FROM exercise_equipment_links')
      );
      const deleteAt = sqls.findIndex((sql) =>
        sql.startsWith('DELETE FROM plate_bars')
      );
      expect(upsertAt).toBeLessThan(checkAt);
      expect(checkAt).toBeLessThan(deleteAt);
      expect(sqls.at(-1)).toBe('COMMIT');
    });

    it('refuses, changing nothing, when it would delete a bar an exercise is linked to', async () => {
      answerLinked(true);
      await expect(
        savePlateInventory('user-1', { ...body, bars: [body.bars[0]!] })
      ).rejects.toBeInstanceOf(PlateInventoryChangedError);
      const sqls = query.mock.calls.map(([sql]) => sql.trim());
      expect(sqls.some((sql) => sql.startsWith('DELETE FROM plate_bars'))).toBe(
        false
      );
      expect(sqls.at(-1)).toBe('ROLLBACK');
    });
  });

  it('touches no exercise', async () => {
    answerRowsAndBars();
    await savePlateInventory('user-1', body);
    expect(query.mock.calls.some(([sql]) => sql.includes('exercises'))).toBe(
      false
    );
  });

  it('rolls back and releases the client when the save fails', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('INSERT INTO plate_bars')) throw new Error('boom');
      if (isLinkCheck(sql)) return noRows;
      return { rows: [row], rowCount: 1 };
    });
    await expect(savePlateInventory('user-1', body)).rejects.toThrow('boom');
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });

  it('reports whether a row was deleted and releases the client', async () => {
    expect(await deletePlateInventory('user-1')).toBe(true);
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await deletePlateInventory('user-1')).toBe(false);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
