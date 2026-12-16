import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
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
  bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 20 }],
  plates: [{ weight: 20, pairs: 2 }],
  collars_enabled: false,
  collar_weight: '2.500',
  created_at: '2026-10-24T00:00:00Z',
  updated_at: '2026-10-24T00:00:00Z',
};
type QueryResult = { rows: Record<string, unknown>[]; rowCount: number };
const query = vi.fn(
  async (_sql: string, _params?: unknown[]): Promise<QueryResult> => ({
    rows: [row],
    rowCount: 1,
  })
);
const release = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  query.mockResolvedValue({ rows: [row], rowCount: 1 });
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('plateInventoryRepository', () => {
  it('reads through an RLS-scoped client and maps numeric columns', async () => {
    const inventory = await getPlateInventory('user-1', 'auth-1');
    expect(getClient).toHaveBeenCalledWith('user-1', 'auth-1');
    expect(inventory?.collar_weight).toBe(2.5);
    expect(inventory?.created_at).toBe('2026-10-24T00:00:00.000Z');
    expect(release).toHaveBeenCalledOnce();
  });

  it('returns null when nothing is saved', async () => {
    query.mockResolvedValueOnce({ rows: [], rowCount: 0 });
    expect(await getPlateInventory('user-1')).toBeNull();
  });

  it('upserts on the user and records who made the change', async () => {
    await savePlateInventory(
      'user-1',
      {
        weight_unit: 'kg',
        bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 20 }],
        plates: [{ weight: 20, pairs: 2 }],
        collars_enabled: false,
        collar_weight: 2.5,
      },
      'delegate-1'
    );
    const upsert = query.mock.calls.find(([sql]) =>
      sql.includes('ON CONFLICT (user_id) DO UPDATE')
    );
    expect(upsert).toBeDefined();
    const [, params] = upsert!;
    expect(params?.[0]).toBe('user-1');
    expect(params?.[2]).toBe(
      JSON.stringify([{ id: 'b1', name: null, kind: 'barbell', weight: 20 }])
    );
    expect(params?.[6]).toBe('delegate-1');
    expect(release).toHaveBeenCalledOnce();
  });

  it("renames a renamed bar in the person's exercise tags in the same transaction", async () => {
    const calls: string[] = [];
    query.mockImplementation(async (sql: string) => {
      calls.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [
            { bars: [{ id: 'b1', name: 'SSB', kind: 'other', weight: 30 }] },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT id, equipment FROM exercises')) {
        return {
          rows: [
            { id: 'e1', equipment: '["ssb","barbell"]' },
            { id: 'e2', equipment: '["dumbbell"]' },
            { id: 'e3', equipment: '"SSB"' },
          ],
          rowCount: 3,
        };
      }
      if (sql.includes('UPDATE exercises')) return { rows: [], rowCount: 2 };
      return { rows: [row], rowCount: 1 };
    });

    const saved = await savePlateInventory('user-1', {
      weight_unit: 'kg',
      bars: [{ id: 'b1', name: 'Safety squat bar', kind: 'other', weight: 30 }],
      plates: [{ weight: 20, pairs: 2 }],
      collars_enabled: false,
      collar_weight: 2.5,
    });

    expect(saved.exercises_renamed).toBe(2);
    // The exercises are locked as they are read, so an edit made meanwhile
    // is not overwritten.
    const read = query.mock.calls.find(([sql]) =>
      sql.includes('SELECT id, equipment FROM exercises')
    );
    expect(read?.[0]).toContain('FOR NO KEY UPDATE');
    const update = query.mock.calls.find(([sql]) =>
      sql.includes('UPDATE exercises')
    );
    expect(update?.[1]).toEqual([
      ['e1', 'e3'],
      [
        JSON.stringify(['Safety squat bar', 'barbell']),
        JSON.stringify(['Safety squat bar']),
      ],
      'user-1',
    ]);
    expect(calls[0]).toBe('BEGIN');
    expect(calls.at(-1)).toBe('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('rolls back when the rename reaches fewer exercises than it read', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FOR UPDATE') && !sql.includes('FROM exercises')) {
        return {
          rows: [
            { bars: [{ id: 'b1', name: 'SSB', kind: 'other', weight: 30 }] },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('SELECT id, equipment FROM exercises')) {
        return {
          rows: [
            { id: 'e1', equipment: '["ssb"]' },
            { id: 'e2', equipment: '["SSB"]' },
          ],
          rowCount: 2,
        };
      }
      if (sql.includes('UPDATE exercises')) return { rows: [], rowCount: 1 };
      return { rows: [row], rowCount: 1 };
    });

    await expect(
      savePlateInventory('user-1', {
        weight_unit: 'kg',
        bars: [
          { id: 'b1', name: 'Safety squat bar', kind: 'other', weight: 30 },
        ],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
      })
    ).rejects.toThrow('1 of 2');
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(
      query.mock.calls.some(([sql]) => String(sql).trim() === 'COMMIT')
    ).toBe(false);
    expect(release).toHaveBeenCalledOnce();
  });

  it('refuses a bar named like a plate-loaded machine and rolls back', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM gym_machines')) {
        return { rows: [{ name: 'Leg press' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    await expect(
      savePlateInventory('user-1', {
        weight_unit: 'kg',
        bars: [{ id: 'b1', name: 'LEG PRESS', kind: 'other', weight: 30 }],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
      })
    ).rejects.toThrow('plate-loaded machines');
    // Only plate-loaded machines' names are equipment tags.
    const read = query.mock.calls.find(([sql]) =>
      String(sql).includes('FROM gym_machines')
    );
    expect(read?.[0]).toContain('plate_loaded');
    expect(
      query.mock.calls.some(([sql]) => String(sql).includes('ON CONFLICT'))
    ).toBe(false);
    expect(query.mock.calls.at(-1)?.[0]).toBe('ROLLBACK');
    expect(release).toHaveBeenCalledOnce();
  });

  it('touches no exercise when no bar was renamed', async () => {
    const saved = await savePlateInventory('user-1', {
      weight_unit: 'kg',
      bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 20 }],
      plates: [],
      collars_enabled: false,
      collar_weight: 0,
    });
    expect(saved.exercises_renamed).toBe(0);
    expect(query.mock.calls.some(([sql]) => sql.includes('exercises'))).toBe(
      false
    );
  });

  it('rolls back and releases the client when the save fails', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.includes('ON CONFLICT')) throw new Error('boom');
      return { rows: [], rowCount: 0 };
    });
    await expect(
      savePlateInventory('user-1', {
        weight_unit: 'kg',
        bars: [{ id: 'b1', name: null, kind: 'barbell', weight: 20 }],
        plates: [],
        collars_enabled: false,
        collar_weight: 0,
      })
    ).rejects.toThrow('boom');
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
