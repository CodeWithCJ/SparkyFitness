import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import {
  getLinkedEquipment,
  setExerciseEquipmentLink,
} from '../models/exerciseEquipmentLinkRepository.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const EXERCISE = '11111111-1111-4111-8111-111111111111';
const MACHINE = '22222222-2222-4222-8222-222222222222';

type QueryResult = { rows: Record<string, unknown>[]; rowCount: number };
type Answer = (sql: string, params?: unknown[]) => QueryResult | undefined;
const query = vi.fn(
  async (_sql: string, _params?: unknown[]): Promise<QueryResult> => ({
    rows: [],
    rowCount: 0,
  })
);
const release = vi.fn();

/** Answers each query with the first matching rule, else nothing found. */
function answer(...rules: Answer[]) {
  query.mockImplementation(async (sql: string, params?: unknown[]) => {
    for (const rule of rules) {
      const result = rule(sql, params);
      if (result) return result;
    }
    return { rows: [], rowCount: 0 };
  });
}

const found = (rows: Record<string, unknown>[] = [{}]): QueryResult => ({
  rows,
  rowCount: rows.length,
});
const exerciseVisible: Answer = (sql) =>
  sql.includes('FROM exercises') ? found() : undefined;
const savedLink: Answer = (sql, params) =>
  sql.includes('INSERT INTO exercise_equipment_links')
    ? found([
        {
          exercise_id: params?.[1],
          bar_id: params?.[2],
          gym_machine_id: params?.[3],
        },
      ])
    : undefined;
const sqls = () => query.mock.calls.map(([sql]) => sql.trim());

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue({
    query,
    release,
  } as unknown as PoolClient);
});

describe('exerciseEquipmentLinkRepository', () => {
  it('links an existing bar in one transaction', async () => {
    answer(
      exerciseVisible,
      (sql) => (sql.includes('FROM plate_bars') ? found() : undefined),
      savedLink
    );
    const link = await setExerciseEquipmentLink(
      'user-1',
      EXERCISE,
      { bar_id: 'ssb' },
      'user-1'
    );
    expect(link).toEqual({
      exercise_id: EXERCISE,
      bar_id: 'ssb',
      gym_machine_id: null,
    });
    expect(sqls()[0]).toBe('BEGIN');
    expect(sqls().at(-1)).toBe('COMMIT');
    expect(release).toHaveBeenCalledOnce();
    // Takes the inventory row's share lock before looking for the bar, so a
    // plates-and-bars save runs before or after it, never in between.
    const lockAt = sqls().findIndex((sql) =>
      sql.includes('FROM plate_inventories WHERE user_id = $1 FOR SHARE')
    );
    const barAt = sqls().findIndex((sql) =>
      sql.includes('SELECT 1 FROM plate_bars')
    );
    expect(lockAt).toBeGreaterThan(-1);
    expect(lockAt).toBeLessThan(barAt);
  });

  it('locks an inventory another save made after the first lock found none', async () => {
    // The first lock finds no inventory row; by the bar check another save
    // has committed the inventory with the bar.
    let inventoryLocks = 0;
    answer(
      exerciseVisible,
      (sql) => {
        if (
          !sql.includes('FROM plate_inventories WHERE user_id = $1 FOR SHARE')
        )
          return undefined;
        inventoryLocks += 1;
        return inventoryLocks === 1 ? { rows: [], rowCount: 0 } : found();
      },
      (sql) => (sql.includes('FROM plate_bars') ? found() : undefined),
      savedLink
    );
    const link = await setExerciseEquipmentLink('user-1', EXERCISE, {
      bar_id: 'ssb',
    });
    expect(link?.bar_id).toBe('ssb');
    expect(inventoryLocks).toBe(2);
    // The bar is checked again once the row is locked.
    const order = sqls().filter(
      (sql) =>
        sql.includes('FOR SHARE') || sql.includes('SELECT 1 FROM plate_bars')
    );
    expect(order.map((sql) => sql.includes('FOR SHARE'))).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it('refuses a bar a save removed before the new inventory was locked', async () => {
    let inventoryLocks = 0;
    let barReads = 0;
    answer(
      exerciseVisible,
      (sql) => {
        if (
          !sql.includes('FROM plate_inventories WHERE user_id = $1 FOR SHARE')
        )
          return undefined;
        inventoryLocks += 1;
        return inventoryLocks === 1 ? { rows: [], rowCount: 0 } : found();
      },
      (sql) => {
        if (!sql.includes('FROM plate_bars')) return undefined;
        barReads += 1;
        return barReads === 1 ? found() : { rows: [], rowCount: 0 };
      }
    );
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { bar_id: 'ssb' })
    ).rejects.toThrow('not in your plate inventory');
    expect(sqls().at(-1)).toBe('ROLLBACK');
  });

  it('answers null for an exercise the person cannot see', async () => {
    answer();
    expect(
      await setExerciseEquipmentLink('user-1', EXERCISE, { bar_id: 'ssb' })
    ).toBeNull();
    expect(sqls().at(-1)).toBe('ROLLBACK');
    expect(sqls().some((sql) => sql.startsWith('INSERT'))).toBe(false);
  });

  it('refuses a bar that is not in the inventory', async () => {
    answer(exerciseVisible, (sql) =>
      sql.includes('FROM plate_inventories') ? found() : undefined
    );
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { bar_id: 'nope' })
    ).rejects.toThrow('not in your plate inventory');
    expect(sqls().at(-1)).toBe('ROLLBACK');
  });

  it('saves the standard inventory first for a standard bar never saved', async () => {
    answer(
      exerciseVisible,
      (sql) =>
        sql.includes('FROM user_preferences')
          ? found([{ default_weight_unit: 'lbs' }])
          : undefined,
      (sql) =>
        sql.includes('INSERT INTO plate_inventories')
          ? found([
              {
                id: 'inv',
                user_id: 'user-1',
                weight_unit: 'lbs',
                plates: [],
                collars_enabled: false,
                collar_weight: 5,
                created_at: '2026-12-17T00:00:00Z',
                updated_at: '2026-12-17T00:00:00Z',
              },
            ])
          : undefined,
      savedLink
    );
    await setExerciseEquipmentLink('user-1', EXERCISE, {
      bar_id: 'preset-trap',
    });
    const inventory = query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO plate_inventories')
    );
    expect(inventory?.[1]?.[1]).toBe('lbs');
    expect(JSON.parse(String(inventory?.[1]?.[2]))).toContainEqual(
      expect.objectContaining({ id: 'preset-trap', kind: 'trap', weight: 55 })
    );
    expect(sqls().at(-1)).toBe('COMMIT');
  });

  it('never replaces an inventory that already exists for a standard bar', async () => {
    // The insert finds an inventory (saved earlier, or by a save that
    // committed first) that has no such bar.
    answer(exerciseVisible);
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { bar_id: 'preset-trap' })
    ).rejects.toThrow('not in your plate inventory');
    const inventoryWrite = query.mock.calls.find(([sql]) =>
      sql.includes('INSERT INTO plate_inventories')
    );
    expect(inventoryWrite?.[0]).toContain('DO NOTHING');
    expect(sqls().some((sql) => sql.includes('DO UPDATE'))).toBe(false);
    expect(sqls().some((sql) => sql.startsWith('DELETE'))).toBe(false);
    expect(sqls().some((sql) => sql.includes('INSERT INTO plate_bars'))).toBe(
      false
    );
    expect(sqls().at(-1)).toBe('ROLLBACK');
  });

  it('links a standard bar that a save committed first holds', async () => {
    let barReads = 0;
    answer(
      exerciseVisible,
      (sql) => {
        if (!sql.includes('FROM plate_bars')) return undefined;
        barReads += 1;
        // Absent at first, present once the other save has committed.
        return barReads === 1 ? { rows: [], rowCount: 0 } : found();
      },
      savedLink
    );
    const link = await setExerciseEquipmentLink('user-1', EXERCISE, {
      bar_id: 'preset-trap',
    });
    expect(link?.bar_id).toBe('preset-trap');
    expect(sqls().some((sql) => sql.includes('INSERT INTO plate_bars'))).toBe(
      false
    );
    expect(sqls().at(-1)).toBe('COMMIT');
  });

  it('only creates the standard inventory for a standard bar id', async () => {
    answer(exerciseVisible);
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { bar_id: 'custom-1' })
    ).rejects.toThrow('not in your plate inventory');
    expect(
      query.mock.calls.some(([sql]) =>
        sql.includes('INSERT INTO plate_inventories')
      )
    ).toBe(false);
  });

  it('links a plate-loaded machine and refuses one that is not', async () => {
    answer(
      exerciseVisible,
      (sql) =>
        sql.includes('FROM gym_machines')
          ? found([{ plate_loaded: true }])
          : undefined,
      savedLink
    );
    const link = await setExerciseEquipmentLink('user-1', EXERCISE, {
      gym_machine_id: MACHINE,
    });
    expect(link?.gym_machine_id).toBe(MACHINE);

    answer(exerciseVisible, (sql) =>
      sql.includes('FROM gym_machines')
        ? found([{ plate_loaded: false }])
        : undefined
    );
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { gym_machine_id: MACHINE })
    ).rejects.toThrow('plate-loaded');

    answer(exerciseVisible);
    await expect(
      setExerciseEquipmentLink('user-1', EXERCISE, { gym_machine_id: MACHINE })
    ).rejects.toThrow('not one of yours');
  });

  it('maps each link to the equipment it counts as', async () => {
    answer((sql) =>
      sql.includes('FROM exercise_equipment_links')
        ? found([
            {
              exercise_id: 'e1',
              bar_kind: 'other',
              machine_plate_loaded: null,
            },
            { exercise_id: 'e2', bar_kind: 'ez', machine_plate_loaded: null },
            { exercise_id: 'e3', bar_kind: null, machine_plate_loaded: true },
            { exercise_id: 'e4', bar_kind: null, machine_plate_loaded: false },
          ])
        : undefined
    );
    const linked = await getLinkedEquipment('user-1');
    expect([...linked]).toEqual([
      ['e1', 'barbell'],
      ['e2', 'e-z curl bar'],
      ['e3', 'machine'],
    ]);
  });
});
