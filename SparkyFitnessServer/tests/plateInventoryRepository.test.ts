import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { BARS_MAX } from '@workspace/shared';
import {
  deletePlateInventory,
  getPlateInventory,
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

/** Inventory queries answer the inventory row, bar reads the bar rows. */
function answerRowsAndBars() {
  query.mockImplementation(async (sql: string) =>
    sql.includes('FROM plate_bars') && sql.trim().startsWith('SELECT')
      ? { rows: barRows, rowCount: barRows.length }
      : { rows: [row], rowCount: 1 }
  );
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
    expect(query.mock.calls[deleteAt]?.[1]).toEqual([
      'user-1',
      ['b1', 'ssb'],
      null,
    ]);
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

  it('deletes only bars the client saw, and keeps one added elsewhere after the sent ones', async () => {
    // Stored: b1 and ssb. This client opened with b1 only (ssb was added by
    // another session since), and saves b1.
    answerRowsAndBars();
    const saved = await savePlateInventory('user-1', {
      ...body,
      bars: [body.bars[0]!],
      based_on_bar_ids: ['b1'],
    });
    const deleteCall = query.mock.calls.find(([sql]) =>
      sql.trim().startsWith('DELETE FROM plate_bars')
    );
    expect(deleteCall?.[0]).toContain('id = ANY($3::text[])');
    expect(deleteCall?.[1]).toEqual(['user-1', ['b1'], ['b1']]);
    const reposition = query.mock.calls.find(([sql]) =>
      sql.trim().startsWith('UPDATE plate_bars')
    );
    expect(reposition?.[1]).toEqual(['user-1', ['ssb'], 1]);
    const jsonWrite = query.mock.calls.find(([sql]) =>
      sql.trim().startsWith('UPDATE plate_inventories SET bars')
    );
    expect(JSON.parse(jsonWrite?.[1]?.[1] as string)).toEqual([
      { id: 'b1', name: null, kind: 'barbell', weight: 20 },
      { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: 30 },
    ]);
    expect(saved.bars.map((bar) => bar.id)).toEqual(['b1', 'ssb']);
  });

  it('never keeps more bars than the limit: an unseen bar past it is deleted', async () => {
    const full = Array.from({ length: BARS_MAX }, (_, i) => ({
      id: `bar-${i}`,
      name: null,
      kind: 'barbell' as const,
      weight: 20,
    }));
    const stored = [
      ...full.map((bar) => ({ ...bar, weight: '20.000' })),
      { id: 'ssb', name: 'Safety squat bar', kind: 'other', weight: '30.000' },
    ];
    query.mockImplementation(async (sql: string) =>
      sql.includes('FROM plate_bars') && sql.trim().startsWith('SELECT')
        ? { rows: stored, rowCount: stored.length }
        : { rows: [row], rowCount: 1 }
    );
    const saved = await savePlateInventory('user-1', {
      ...body,
      bars: full,
      based_on_bar_ids: full.map((bar) => bar.id),
    });
    const dropped = query.mock.calls.find(
      ([sql, params]) =>
        sql.trim().startsWith('DELETE FROM plate_bars') && params?.length === 2
    );
    expect(dropped?.[1]).toEqual(['user-1', ['ssb']]);
    expect(saved.bars).toHaveLength(BARS_MAX);
  });

  it('writes no extra statements when every stored bar was sent', async () => {
    answerRowsAndBars();
    await savePlateInventory('user-1', {
      ...body,
      based_on_bar_ids: ['b1', 'ssb'],
    });
    const sqls = query.mock.calls.map(([sql]) => sql.trim());
    expect(sqls.some((sql) => sql.startsWith('UPDATE plate_bars'))).toBe(false);
    expect(
      sqls.some((sql) => sql.startsWith('UPDATE plate_inventories SET bars'))
    ).toBe(false);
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
