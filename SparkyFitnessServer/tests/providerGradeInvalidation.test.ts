import { vi, beforeEach, describe, expect, it } from 'vitest';
import { updateFoodVariant } from '../models/foodVariant.js';
import { updateFoodVariantNutrition } from '../models/food.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const FOOD_ID = 'food-1';
const VARIANT_ID = 'variant-1';
const USER_ID = 'user-1';

/**
 * A stored Open Food Facts grade describes OFF's published nutrients. Once a
 * serving's graded nutrients change, other accounts must not keep seeing that
 * grade attributed to OFF.
 */
describe('provider grade invalidation on serving edits', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  const answerUpdateWith = (gradedChanged: boolean) =>
    mockClient.query.mockResolvedValueOnce({
      rows: [
        {
          id: VARIANT_ID,
          food_id: FOOD_ID,
          graded_nutrients_changed: gradedChanged,
        },
      ],
    });

  const gradeClears = () =>
    mockClient.query.mock.calls.filter(([sql]: [string]) =>
      sql.includes('provider_nutriscore_grade = NULL')
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [] }),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(mockClient);
  });

  it('clears the grade when a variant edit changes a graded nutrient', async () => {
    answerUpdateWith(true);

    const variant = await updateFoodVariant(
      VARIANT_ID,
      { calories: 90 },
      USER_ID
    );

    expect(gradeClears()).toHaveLength(1);
    expect(gradeClears()[0][1]).toEqual([FOOD_ID]);
    expect(variant).not.toHaveProperty('graded_nutrients_changed');
  });

  it('keeps the grade when a variant edit leaves the graded nutrients alone', async () => {
    answerUpdateWith(false);

    await updateFoodVariant(VARIANT_ID, { calories: 100 }, USER_ID);

    expect(gradeClears()).toHaveLength(0);
  });

  it('clears the grade when a nutrition overwrite changes a graded nutrient', async () => {
    answerUpdateWith(true);

    await updateFoodVariantNutrition(VARIANT_ID, USER_ID, {
      serving_size: 100,
      serving_unit: 'g',
      calories: 90,
    });

    expect(gradeClears()).toHaveLength(1);
  });

  it('keeps the grade when a non-default variant changes a graded nutrient', async () => {
    answerUpdateWith(false);

    await updateFoodVariant(VARIANT_ID, { calories: 90 }, USER_ID);

    expect(gradeClears()).toHaveLength(0);
  });

  it.each([
    ['updateFoodVariant', () => updateFoodVariant(VARIANT_ID, {}, USER_ID)],
    [
      'updateFoodVariantNutrition',
      () => updateFoodVariantNutrition(VARIANT_ID, USER_ID, {}),
    ],
  ])('%s asks only about the default serving', async (_name, update) => {
    answerUpdateWith(false);

    await update();

    const [sql] = mockClient.query.mock.calls[0];
    expect(sql).toContain('is_default AS before_is_default');
    expect(sql).toContain(
      'food_variants.is_default IS TRUE OR graded_before.before_is_default IS TRUE'
    );
  });
});
