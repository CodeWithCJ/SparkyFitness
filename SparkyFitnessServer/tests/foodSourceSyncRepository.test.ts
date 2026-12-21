import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
  updateOwnMealFoodSnapshotsForFood,
  withLockedFoodForSync,
} from '../models/foodSourceSyncRepository.js';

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
  it('guards the snapshot write with the food link and variant revision', async () => {
    const query = vi.fn(async (sql: string, _params?: unknown[]) => {
      if (
        sql === 'SELECT 1 FROM foods WHERE id = $1 AND user_id = $2 FOR SHARE'
      ) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('FROM meal_foods mf')) {
        return {
          rows: [
            {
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
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.startsWith('UPDATE meal_foods mf')) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [] };
    });
    const release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);

    const result = await updateOwnMealFoodSnapshotsForFood('user-1', 'food-1');

    expect(result).toEqual({ updated: 1, skippedConversion: 0 });
    const lockCall = query.mock.calls.find(([sql]) =>
      sql.includes('FOR SHARE')
    );
    expect(lockCall?.[0]).toContain('FROM foods');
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

  it('writes nothing after the food is gone', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM foods')) return { rows: [], rowCount: 0 };
      return { rows: [] };
    });
    const release = vi.fn();
    vi.mocked(getClient).mockResolvedValue({ query, release } as never);

    const result = await updateOwnMealFoodSnapshotsForFood('user-1', 'food-1');

    expect(result).toEqual({ updated: 0, skippedConversion: 0 });
    expect(query.mock.calls.some(([sql]) => sql.includes('meal_foods'))).toBe(
      false
    );
    expect(query).toHaveBeenCalledWith('COMMIT');
    expect(release).toHaveBeenCalledOnce();
  });
});
