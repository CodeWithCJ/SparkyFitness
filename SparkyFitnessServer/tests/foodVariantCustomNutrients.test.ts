import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateFoodVariant } from '../models/foodVariant.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

// Position of $23 in the UPDATE food_variants parameter list (1-based), so
// index 22 in the JS array.
const CUSTOM_NUTRIENTS_PARAM = 22;

describe('updateFoodVariant custom_nutrients', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  const run = async (variantData: Record<string, unknown>) => {
    await updateFoodVariant(
      'variant-1',
      { calories: 50, ...variantData },
      'user-1'
    );
    const [sql, params] = mockClient.query.mock.calls.find(([text]: [string]) =>
      text.includes('UPDATE food_variants SET')
    );
    return { sql, params };
  };

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{}] }),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('keeps the stored value when the key is omitted', async () => {
    const { sql, params } = await run({});

    expect(params[CUSTOM_NUTRIENTS_PARAM]).toBeUndefined();
    expect(sql).toContain('custom_nutrients = COALESCE($23, custom_nutrients)');
  });

  it('clears the stored value when null is sent', async () => {
    const { params } = await run({ custom_nutrients: null });

    expect(params[CUSTOM_NUTRIENTS_PARAM]).toEqual({});
  });

  it('writes the object when one is sent', async () => {
    const { params } = await run({ custom_nutrients: { Zinc: 3 } });

    expect(params[CUSTOM_NUTRIENTS_PARAM]).toEqual({ Zinc: 3 });
  });
});
