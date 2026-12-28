import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
  applyFoodSourceSyncPlanInTransaction,
  updateOwnMealFoodSnapshotsForFood,
  withLockedFoodForSync,
} from '../models/foodSourceSyncRepository.js';
import type { PoolClient } from 'pg';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('withLockedFoodForSync', () => {
  it('locks custom nutrient definitions before variant and food rows', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT id, user_id')) {
        return { rows: [{ id: 'food-1', user_id: 'user-1' }] };
      }
      if (sql.includes('SELECT * FROM food_variants WHERE food_id = $1')) {
        return { rows: [{ id: 'variant-1', is_default: true }] };
      }
      return { rows: [] };
    });
    const release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);

    const result = await withLockedFoodForSync(
      'user-1',
      'food-1',
      async ({ food, variants }) => ({ food, variants })
    );

    expect(result.found).toBe(true);
    const sqls = query.mock.calls.map(([sql]: [string]) => sql);
    const definitionLock = sqls.findIndex(
      (sql) =>
        sql.includes('user_custom_nutrients') && sql.includes('FOR SHARE')
    );
    const variantLock = sqls.findIndex(
      (sql) => sql.includes('FROM food_variants') && sql.includes('FOR UPDATE')
    );
    const foodLock = sqls.findIndex(
      (sql) => sql.includes('FROM foods') && sql.includes('FOR UPDATE')
    );
    expect(definitionLock).toBeGreaterThanOrEqual(0);
    expect(variantLock).toBeGreaterThan(definitionLock);
    expect(foodLock).toBeGreaterThan(variantLock);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('updateOwnMealFoodSnapshotsForFood', () => {
  const baseRow = {
    id: 'meal-food-1',
    food_id: 'food-1',
    variant_ref: 'variant-1',
    variant_id: 'variant-1',
    variant_updated_at: '2026-12-21 10:00:00+00',
    saved_size: 100,
    saved_unit: 'g',
    variant_size: 100,
    variant_unit: 'g',
    calories: 120,
    protein: 5,
    carbs: 20,
    fat: 3,
  };

  const mockClient = (rows: Record<string, unknown>[]) => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => {
      if (sql.includes('FROM meal_foods mf')) {
        return { rows, rowCount: rows.length };
      }
      if (sql.startsWith('UPDATE meal_foods mf')) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    });
    const release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);
    return { query, release };
  };

  it('guards the snapshot write with the food link and variant revision', async () => {
    const { query, release } = mockClient([baseRow]);

    const result = await updateOwnMealFoodSnapshotsForFood('user-1', 'food-1');

    expect(result).toEqual({ updated: 1, skippedConversion: 0 });
    const sqls = query.mock.calls.map(([sql]) => sql as string);
    expect(sqls.some((sql) => sql.includes('FOR SHARE'))).toBe(false);
    const updateCall = query.mock.calls.find(([sql]) =>
      sql.startsWith('UPDATE meal_foods mf')
    );
    const updateSql = updateCall?.[0] as string;
    const params = updateCall?.[1] as unknown[];
    expect(updateSql).toContain('AND mf.food_id = $2');
    expect(updateSql).toContain(
      'AND mf.variant_id IS NOT DISTINCT FROM $3::uuid'
    );
    expect(updateSql).toContain('AND fv.food_id = $2');
    expect(updateSql).toContain('AND fv.updated_at::text = $5');
    expect(params.slice(0, 5)).toEqual([
      'meal-food-1',
      'food-1',
      'variant-1',
      'variant-1',
      '2026-12-21 10:00:00+00',
    ]);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });

  it('scales a snapshot whose saved serving unit is NULL using the variant unit', async () => {
    const { query } = mockClient([
      {
        ...baseRow,
        saved_size: 100,
        saved_unit: null,
        variant_size: 50,
        variant_unit: 'g',
        calories: 100,
        protein: 10,
        carbs: 20,
        fat: 5,
        dietary_fiber: 2,
      },
    ]);

    const result = await updateOwnMealFoodSnapshotsForFood('user-1', 'food-1');

    expect(result).toEqual({ updated: 1, skippedConversion: 0 });
    const updateCall = query.mock.calls.find(([sql]) =>
      sql.startsWith('UPDATE meal_foods mf')
    );
    const params = updateCall?.[1] as unknown[];
    // Values start after the five guard parameters; calories, protein,
    // carbs and fat are the first four nutrient columns.
    expect(params.slice(5, 9)).toEqual([200, 20, 40, 10]);
  });

  it('leaves the row unchanged when the effective serving basis cannot be resolved', async () => {
    const { query, release } = mockClient([
      { ...baseRow, saved_size: 100, saved_unit: null, variant_size: 0 },
    ]);

    const result = await updateOwnMealFoodSnapshotsForFood('user-1', 'food-1');

    expect(result).toEqual({ updated: 0, skippedConversion: 1 });
    expect(
      query.mock.calls.some(([sql]) => sql.startsWith('UPDATE meal_foods mf'))
    ).toBe(false);
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });
});

describe('applyFoodSourceSyncPlanInTransaction', () => {
  it('adds a provider serving as a non-default imported serving', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    await applyFoodSourceSyncPlanInTransaction(
      { query } as unknown as PoolClient,
      {
        foodId: 'food-1',
        defaultVariantId: 'v-default',
        foodUpdates: {},
        variantUpdates: [],
        variantInserts: [
          {
            serving_size: 1,
            serving_unit: 'nut',
            fields: {
              calories: 11,
              custom_nutrients: { Zinc: 0.1 },
              not_a_column: 5,
            },
          },
        ],
      }
    );
    const insert = query.mock.calls.find(([sql]) =>
      String(sql).includes('INSERT INTO food_variants')
    );
    expect(insert).toBeDefined();
    const [sql, values] = insert as [string, unknown[]];
    expect(sql).toContain(
      'food_id, serving_size, serving_unit, calories, custom_nutrients, is_default, source'
    );
    expect(sql).toContain("FALSE, 'imported'");
    expect(values).toEqual(['food-1', 1, 'nut', 11, '{"Zinc":0.1}']);
  });
});
