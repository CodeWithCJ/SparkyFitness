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
});
