import { vi, beforeEach, describe, expect, it } from 'vitest';
import { updateFoodVariant } from '../models/foodVariant.js';
import foodDb, {
  updateFood,
  updateFoodVariantNutrition,
} from '../models/food.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const { restoreProviderGrade, getFoodWithGradedInputs } = foodDb;
const FOOD_ID = 'food-1';
const OTHER_FOOD_ID = 'food-2';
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

  const updateCall = () =>
    mockClient.query.mock.calls.find(([sql]: [string]) =>
      sql.includes('UPDATE food_variants SET')
    );

  const answerUpdateWith = (gradedChanged: boolean, clearFails = false) =>
    mockClient.query.mockImplementation(async (sql: string) => {
      if (sql.includes('UPDATE food_variants SET')) {
        return {
          rows: [
            {
              id: VARIANT_ID,
              food_id: FOOD_ID,
              graded_nutrients_changed: gradedChanged,
            },
          ],
        };
      }
      if (clearFails && sql.includes('provider_nutriscore_grade = NULL')) {
        throw new Error('clear failed');
      }
      return { rows: [] };
    });

  const statements = () =>
    mockClient.query.mock.calls.map(([sql]: [string]) => sql.trim());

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

  it('locks the food before clearing, even when it holds no grade', async () => {
    answerUpdateWith(true);

    await updateFoodVariant(VARIANT_ID, { calories: 90 }, USER_ID);

    const sql = statements();
    const foodLock = sql.indexOf(
      'SELECT 1 FROM foods WHERE id = $1 FOR UPDATE'
    );
    const clear = sql.findIndex((s: string) =>
      s.includes('provider_nutriscore_grade = NULL')
    );
    expect(foodLock).toBeGreaterThan(-1);
    expect(foodLock).toBeLessThan(clear);
  });

  it('locks the servings in id order before a default switch writes them', async () => {
    answerUpdateWith(true);

    await updateFoodVariant(
      VARIANT_ID,
      { food_id: FOOD_ID, is_default: true },
      USER_ID
    );

    const sql = statements();
    const servingLock = sql.findIndex((s: string) =>
      /FROM food_variants WHERE id = \$1 OR food_id = \$2 ORDER BY id FOR UPDATE/.test(
        s
      )
    );
    const update = sql.findIndex((s: string) =>
      s.startsWith('UPDATE food_variants SET')
    );
    expect(servingLock).toBeGreaterThan(-1);
    expect(servingLock).toBeLessThan(update);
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

    const [sql] = updateCall();
    expect(sql).toContain('is_default AS before_is_default');
    expect(sql).toContain(
      'food_variants.is_default IS DISTINCT FROM graded_before.before_is_default'
    );
    expect(sql).toContain(
      'food_variants.is_default IS TRUE OR graded_before.before_is_default IS TRUE'
    );
  });

  it.each([
    [
      'updateFoodVariant',
      () => updateFoodVariant(VARIANT_ID, { calories: 90 }, USER_ID),
    ],
    [
      'updateFoodVariantNutrition',
      () => updateFoodVariantNutrition(VARIANT_ID, USER_ID, { calories: 90 }),
    ],
  ])(
    '%s rolls the nutrient update back when the grade clear fails',
    async (_name, update) => {
      answerUpdateWith(true, true);

      await expect(update()).rejects.toThrow('clear failed');

      expect(statements()[0]).toBe('BEGIN');
      expect(statements()).toContain('ROLLBACK');
      expect(statements()).not.toContain('COMMIT');
    }
  );

  it.each([
    ['moves to another food', OTHER_FOOD_ID, [[FOOD_ID], [OTHER_FOOD_ID]]],
    ['stays on its food', FOOD_ID, []],
  ])(
    'clears both foods only when a default serving %s',
    async (_case, beforeFoodId, expectedClears) => {
      mockClient.query.mockImplementation(async (sql: string) =>
        sql.includes('UPDATE food_variants SET')
          ? {
              rows: [
                {
                  id: VARIANT_ID,
                  food_id: FOOD_ID,
                  is_default: true,
                  before_food_id: beforeFoodId,
                  before_is_default: true,
                  graded_nutrients_changed: false,
                },
              ],
            }
          : { rows: [] }
      );

      const variant = await updateFoodVariant(
        VARIANT_ID,
        { food_id: FOOD_ID, is_default: true },
        USER_ID
      );

      expect(
        gradeClears().map(([, params]: [string, unknown[]]) => params)
      ).toEqual(expectedClears);
      expect(variant).not.toHaveProperty('before_food_id');
    }
  );

  it('commits the update and the grade clear together', async () => {
    answerUpdateWith(true);

    await updateFoodVariant(VARIANT_ID, { calories: 90 }, USER_ID);

    const sqls = statements();
    expect(sqls[0]).toBe('BEGIN');
    expect(sqls.at(-1)).toBe('COMMIT');
    expect(gradeClears()).toHaveLength(1);
  });
});

describe('provider grade invalidation on food edits', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mockClient: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = {
      query: vi.fn().mockResolvedValue({ rows: [{ id: FOOD_ID }] }),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(mockClient);
  });

  it('clears the grade only when the category or fruit/veg share actually changes', async () => {
    await updateFood(FOOD_ID, USER_ID, { nutri_score_category: 'beverage' });

    const [sql, params] = mockClient.query.mock.calls[0];
    expect(sql).toMatch(
      /WHEN \(\$15::boolean AND \$16 IS DISTINCT FROM fruit_veg_legume_percent\)\s+OR \(\$19::boolean AND \$20 IS DISTINCT FROM nutri_score_category\) THEN NULL/
    );
    // $15 fvl present, $17 grade present, $19 category present
    expect([params[14], params[16], params[18]]).toEqual([false, false, true]);
  });
});

/**
 * A grade put back after an OFF check describes the food as it was before the
 * check; an edit that landed meanwhile must keep it cleared.
 */
describe('restoreProviderGrade', () => {
  const SNAPSHOT_BEFORE = [
    { calories: '200', nutri_score_category: 'beverage' },
  ];
  const SNAPSHOT_AFTER_EDIT = [
    { calories: '200', nutri_score_category: 'general' },
  ];
  const GRADE = 'c';

  const clientAnswering = (snapshotRows: object[]) => ({
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FOR UPDATE')) {
        return { rows: [{ provider_nutriscore_grade: null }] };
      }
      if (sql.includes('SELECT f.fruit_veg_legume_percent'))
        return { rows: snapshotRows };
      return { rows: [] };
    }),
    release: vi.fn(),
  });

  const gradeWrites = (client: ReturnType<typeof clientAnswering>) =>
    client.query.mock.calls.filter(([sql]) =>
      String(sql).startsWith('UPDATE foods SET provider_nutriscore_grade = $2')
    );

  it('stores the grade when nothing changed during the check', async () => {
    const client = clientAnswering(SNAPSHOT_BEFORE);
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(client);

    const stored = await restoreProviderGrade(
      FOOD_ID,
      USER_ID,
      GRADE,
      JSON.stringify(SNAPSHOT_BEFORE)
    );

    expect(stored).toBe(true);
    expect(gradeWrites(client)).toHaveLength(1);
  });

  it('locks only the food, before reading the snapshot', async () => {
    const client = clientAnswering(SNAPSHOT_BEFORE);
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(client);

    await restoreProviderGrade(
      FOOD_ID,
      USER_ID,
      GRADE,
      JSON.stringify(SNAPSHOT_BEFORE)
    );

    const sql = client.query.mock.calls.map(([statement]) => String(statement));
    const foodLock = sql.findIndex((s) =>
      /FROM foods WHERE id = \$1 FOR UPDATE/.test(s)
    );
    const snapshotRead = sql.findIndex((s) =>
      s.includes('SELECT f.fruit_veg_legume_percent')
    );
    expect(sql.some((s) => /food_variants[^;]*FOR UPDATE/.test(s))).toBe(false);
    expect(foodLock).toBeGreaterThan(-1);
    expect(foodLock).toBeLessThan(snapshotRead);
  });

  it('skips the grade when an edit changed the scoring inputs meanwhile', async () => {
    const client = clientAnswering(SNAPSHOT_AFTER_EDIT);
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(client);

    const stored = await restoreProviderGrade(
      FOOD_ID,
      USER_ID,
      GRADE,
      JSON.stringify(SNAPSHOT_BEFORE)
    );

    expect(stored).toBe(false);
    expect(gradeWrites(client)).toHaveLength(0);
  });
});

/**
 * The food sent to Open Food Facts and the snapshot the restore compares
 * against must come from one moment, or an edit and its undo between two
 * separate reads would let a grade checked for other nutrients through.
 */
describe('getFoodWithGradedInputs', () => {
  it('reads the food and the snapshot inside one repeatable-read transaction', async () => {
    const client = {
      query: vi.fn(async (sql: string) =>
        sql.includes('SELECT f.fruit_veg_legume_percent')
          ? { rows: [{ calories: '200' }] }
          : { rows: [{ id: FOOD_ID }] }
      ),
      release: vi.fn(),
    };
    // @ts-expect-error mocked in test
    getClient.mockResolvedValue(client);

    const { food, inputs } = await getFoodWithGradedInputs(FOOD_ID, USER_ID);

    const sql = client.query.mock.calls.map(([statement]) => String(statement));
    expect(sql[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(sql.at(-1)).toBe('COMMIT');
    expect(food).toEqual({ id: FOOD_ID });
    expect(inputs).toBe(JSON.stringify([{ calories: '200' }]));
  });
});
