import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import mealDb from '../models/mealRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
}));

describe('meal model search query builder', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    vi.mocked(getClient).mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('splits multi-word search queries and prioritizes exact matches', async () => {
    await mealDb.searchMeals('chicken rice bowl', 'user-1', 10);

    expect(mockClient.query).toHaveBeenCalled();
    const [sql, params] = mockClient.query.mock.calls[0];

    // Split terms should be first for WHERE clause
    expect(params[0]).toBe('%chicken%');
    expect(params[1]).toBe('%rice%');
    expect(params[2]).toBe('%bowl%');
    expect(params.slice(3, 7)).toEqual([
      'chicken rice bowl',
      'chicken rice bowl%',
      '(^|\\W)chicken rice bowl(\\W|$)',
      '%chicken rice bowl%',
    ]);
    // Limit should be last
    expect(params[7]).toBe(10);

    expect(sql).toContain('unaccent(name) ILIKE unaccent($1)');
    expect(sql).toContain('unaccent(name) ILIKE unaccent($2)');
    expect(sql).toContain('unaccent(name) ILIKE unaccent($3)');
    expect(sql).toContain(
      'ORDER BY (CASE WHEN LOWER(unaccent(name)) = LOWER(unaccent($4::text)) THEN 0 WHEN unaccent(name) ILIKE unaccent($5::text) THEN 1 WHEN unaccent(name) ~* unaccent($6::text) THEN 2 WHEN unaccent(name) ILIKE unaccent($7::text) THEN 3 ELSE 4 END), name ASC'
    );
    expect(sql).toContain('LIMIT $8');
  });

  it('borrows live added sugars only when the row reports the variant serving size and unit', async () => {
    mockClient.query.mockResolvedValueOnce({ rows: [{ id: 'meal-1' }] });
    await mealDb.getMealById('meal-1', 'user-1');
    const [ingredientSql] = mockClient.query.mock.calls[1];
    expect(ingredientSql).toContain(
      'COALESCE(mf.added_sugars, CASE WHEN COALESCE(mf.serving_size, fv.serving_size) = fv.serving_size AND COALESCE(mf.serving_unit, fv.serving_unit) IS NOT DISTINCT FROM fv.serving_unit THEN fv.added_sugars END) AS added_sugars'
    );
    expect(ingredientSql).toContain('COALESCE(mf.sugars, fv.sugars) AS sugars');
  });
});
