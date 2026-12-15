import { vi, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backfillMissingComposition } from '../models/food.js';
import { getClient } from '../db/poolManager.js';
import { ValidationError } from '../utils/errors.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const OUT_OF_RANGE_PERCENT = 150;
const VALID_PERCENT = 40;

describe('backfillMissingComposition fruit_veg_legume_percent', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('rejects a percent above 100 with a validation error and writes nothing', async () => {
    await expect(
      backfillMissingComposition('food-1', 'user-1', {
        fruit_veg_legume_percent: OUT_OF_RANGE_PERCENT,
      })
    ).rejects.toBeInstanceOf(ValidationError);
    expect(mockClient.query).not.toHaveBeenCalled();
  });

  it('writes a percent inside 0..100', async () => {
    await backfillMissingComposition('food-1', 'user-1', {
      fruit_veg_legume_percent: VALID_PERCENT,
    });

    expect(mockClient.query.mock.calls[0][1]).toEqual([
      'food-1',
      VALID_PERCENT,
    ]);
  });

  it('clears the provider grade in the same statement that fills the share', async () => {
    await backfillMissingComposition('food-1', 'user-1', {
      fruit_veg_legume_percent: VALID_PERCENT,
    });

    const [sql] = mockClient.query.mock.calls[0];
    expect(sql).toContain('provider_nutriscore_grade = NULL');
    expect(sql).toContain('fruit_veg_legume_percent IS NULL');
  });
});

describe('backfillMissingComposition added_sugars', () => {
  const INCOMING_ADDED_SUGARS = 10;
  const INCOMING_SERVING_G = 100;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 1 }),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(mockClient);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('scales the incoming amount onto the stored serving in the same unit', async () => {
    await backfillMissingComposition('food-1', 'user-1', {
      added_sugars: INCOMING_ADDED_SUGARS,
      serving_size: INCOMING_SERVING_G,
      serving_unit: 'g',
    });

    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toContain('* serving_size / $3');
    expect(sql).toContain('lower(serving_unit) = lower($4)');
    expect(params).toEqual([
      'food-1',
      INCOMING_ADDED_SUGARS,
      INCOMING_SERVING_G,
      'g',
    ]);
  });

  it('writes nothing when the incoming serving is unknown', async () => {
    const changed = await backfillMissingComposition('food-1', 'user-1', {
      added_sugars: INCOMING_ADDED_SUGARS,
    });

    expect(changed).toBe(false);
    expect(mockClient.query).not.toHaveBeenCalled();
  });
});
