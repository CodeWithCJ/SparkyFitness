import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { withLockedFoodForSync } from '../models/foodSourceSyncRepository.js';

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
