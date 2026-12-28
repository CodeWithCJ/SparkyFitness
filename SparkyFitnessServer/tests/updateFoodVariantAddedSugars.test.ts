import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { updateFoodVariant } from '../models/foodVariant.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const ADDED_SUGARS_VALUE_PARAM = 33;
const ADDED_SUGARS_PRESENT_PARAM = 34;

describe('updateFoodVariant added_sugars', () => {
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

    expect(params[ADDED_SUGARS_PRESENT_PARAM]).toBe(false);
    expect(sql).toContain(
      'CASE WHEN $35::boolean THEN $34::numeric ELSE added_sugars END'
    );
  });

  it('keeps the stored value when a spread payload carries it as undefined', async () => {
    const { params } = await run({ added_sugars: undefined });

    expect(params[ADDED_SUGARS_PRESENT_PARAM]).toBe(false);
  });

  it('clears the stored value on an explicit null', async () => {
    const { params } = await run({ added_sugars: null });

    expect(params[ADDED_SUGARS_PRESENT_PARAM]).toBe(true);
    expect(params[ADDED_SUGARS_VALUE_PARAM]).toBeNull();
  });

  it('writes a sent value, zero included', async () => {
    const { params } = await run({ added_sugars: 0 });

    expect(params[ADDED_SUGARS_PRESENT_PARAM]).toBe(true);
    expect(params[ADDED_SUGARS_VALUE_PARAM]).toBe(0);
  });
});
