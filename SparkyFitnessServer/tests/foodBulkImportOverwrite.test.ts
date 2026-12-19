import { vi, beforeEach, describe, it, expect } from 'vitest';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import * as poolManagerNamed from '../db/poolManager.js';
import foodRepository, { sanitizeNumeric } from '../models/food.js';
import {
  FOOD_IMPORT_MAX_IMAGES_PER_FOOD,
  FOOD_IMPORT_MAX_ROWS,
  FOOD_IMPORT_MAX_VARIANTS_PER_FOOD,
} from '@workspace/shared';

const UID = 'user-1';

interface QueryCall {
  sql: string;
  params: unknown[];
}

/**
 * Drives createFoodsInBulk through the overwrite path for one food that already
 * exists with one matching variant, and returns every query it issued.
 */
async function runOverwriteImport(
  variant: Record<string, unknown>,
  gradedSnapshots: unknown[][] = []
): Promise<QueryCall[]> {
  const calls: QueryCall[] = [];
  let snapshot = 0;
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('SELECT f.fruit_veg_legume_percent')) {
        return { rows: gradedSnapshots[snapshot++] ?? [] };
      }
      if (sql.includes('SELECT id, name, brand FROM foods')) {
        return { rows: [{ id: 'food-1', name: 'Oats', brand: 'Acme' }] };
      }
      if (sql.includes('SELECT id FROM food_variants')) {
        return { rows: [{ id: 'variant-1' }] };
      }
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  (poolManagerNamed.getClient as ReturnType<typeof vi.fn>).mockResolvedValue(
    client
  );
  await foodRepository.createFoodsInBulk(
    UID,
    [{ name: 'Oats', brand: 'Acme', ...variant }] as never,
    true
  );
  return calls;
}

function variantUpdate(calls: QueryCall[]): QueryCall {
  const call = calls.find(
    (c) => c.sql.includes('UPDATE food_variants SET') && c.sql.includes('iron')
  );
  if (!call) throw new Error('no food_variants nutrient UPDATE was issued');
  return call;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createFoodsInBulk — overwrite preserves omitted nutrients', () => {
  // The CSV importer omits nutrient columns the file never mapped, so they
  // arrive here as undefined. Before the fix, the overwrite UPDATE assigned
  // them directly and sanitizeNumeric(undefined) -> null wiped real stored
  // values for every column the file simply did not carry.
  it('does not overwrite a stored nutrient the import omitted', async () => {
    const calls = await runOverwriteImport({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
      // protein, carbs, fat, ... deliberately absent
    });
    const update = variantUpdate(calls);

    expect(update.sql).toContain('protein = COALESCE($4, protein)');
    expect(update.sql).toContain('iron = COALESCE($19, iron)');
    // $4 is protein: absent from the import, so it must be null and be
    // COALESCEd back to the stored column rather than assigned.
    expect(update.params[3]).toBeNull();
  });

  it('still writes an explicit zero from a mapped but blank cell', async () => {
    // A mapped blank cell parses to 0 in the importer, and 0 is not null, so
    // COALESCE keeps it — clearing a value on purpose must keep working.
    const calls = await runOverwriteImport({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
      protein: 0,
    });
    const update = variantUpdate(calls);

    expect(update.params[3]).toBe(0);
  });

  it('keeps stored custom nutrients when the import carries none', async () => {
    const calls = await runOverwriteImport({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
    });
    const update = variantUpdate(calls);

    expect(update.sql).toContain(
      'custom_nutrients = COALESCE($21, custom_nutrients)'
    );
    expect(update.params[20]).toBeNull();
  });
});

describe('createFoodsInBulk — health score inputs', () => {
  async function runCreateImport(
    rows: Record<string, unknown>[]
  ): Promise<QueryCall[]> {
    const calls: QueryCall[] = [];
    const client = {
      query: vi.fn(async (sql: string, params: unknown[] = []) => {
        calls.push({ sql, params });
        if (sql.includes('INSERT INTO foods')) {
          return { rows: [{ id: 'food-new' }] };
        }
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    (poolManagerNamed.getClient as ReturnType<typeof vi.fn>).mockResolvedValue(
      client
    );
    await foodRepository.createFoodsInBulk(
      UID,
      rows.map((row) => ({ name: 'Cola', brand: 'Fizz', ...row })) as never,
      false
    );
    return calls;
  }

  function foodInsert(calls: QueryCall[]): QueryCall {
    const call = calls.find((c) => c.sql.includes('INSERT INTO foods'));
    if (!call) throw new Error('no foods INSERT was issued');
    return call;
  }

  it('stores the values a row carries', async () => {
    const insert = foodInsert(
      await runCreateImport([
        {
          serving_size: 100,
          serving_unit: 'ml',
          nutri_score_category: 'beverage',
          fruit_veg_legume_percent: 0,
        },
      ])
    );
    expect(insert.sql).toContain(
      'fruit_veg_legume_percent, nutri_score_category'
    );
    expect(insert.params.slice(11, 13)).toEqual([0, 'beverage']);
  });

  it('stores null for a missing or blank column', async () => {
    const insert = foodInsert(
      await runCreateImport([
        { serving_size: 100, serving_unit: 'ml', nutri_score_category: '' },
      ])
    );
    expect(insert.params.slice(11, 13)).toEqual([null, null]);
  });

  it('takes the first stated value across a food’s variant rows', async () => {
    const insert = foodInsert(
      await runCreateImport([
        { serving_size: 100, serving_unit: 'ml', is_default: true },
        {
          serving_size: 350,
          serving_unit: 'ml',
          nutri_score_category: 'beverage',
        },
      ])
    );
    expect(insert.params[12]).toBe('beverage');
  });

  it('rejects an unknown Nutri-Score category before touching the database', async () => {
    await expect(
      runCreateImport([
        { serving_size: 100, serving_unit: 'g', nutri_score_category: 'water' },
      ])
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('stores added sugars on the variant, null when unknown', async () => {
    const variantInsert = (calls: QueryCall[]) =>
      calls.find((c) => c.sql.includes('INSERT INTO food_variants'))!;
    const stated = variantInsert(
      await runCreateImport([
        { serving_size: 350, serving_unit: 'ml', added_sugars: '10.6' },
      ])
    );
    const blank = variantInsert(
      await runCreateImport([
        { serving_size: 350, serving_unit: 'ml', added_sugars: '' },
      ])
    );
    expect(stated.params.at(-1)).toBe(10.6);
    expect(blank.params.at(-1)).toBeNull();
  });

  it('merges duplicate pending serving rows using overwrite COALESCE order', async () => {
    const calls = await runCreateImport([
      {
        serving_size: 100,
        serving_unit: 'g',
        calories: 100,
        protein: 5,
      },
      {
        serving_size: 100,
        serving_unit: 'g',
        protein: 8,
      },
    ]);
    const variantInserts = calls.filter((c) =>
      c.sql.includes('INSERT INTO food_variants')
    );
    expect(variantInserts).toHaveLength(1);
    // food_id, serving_size, serving_unit, is_default, calories, protein
    expect(variantInserts[0]!.params[4]).toBe(100);
    expect(variantInserts[0]!.params[5]).toBe(8);
  });

  it('preserves the selected default serving across duplicate rows', async () => {
    const calls = await runCreateImport([
      { serving_size: 100, serving_unit: 'g', is_default: true },
      { serving_size: 100, serving_unit: 'g', is_default: false },
    ]);
    const variantInserts = calls.filter((c) =>
      c.sql.includes('INSERT INTO food_variants')
    );
    expect(variantInserts).toHaveLength(1);
    expect(variantInserts[0]!.params[3]).toBe(true);
  });

  it('rejects added sugars that overflow to Infinity', async () => {
    await expect(
      runCreateImport([
        { serving_size: 100, serving_unit: 'g', added_sugars: '1e999' },
      ])
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it.each([
    ['calories overflowing to Infinity', { calories: '1e999' }],
    ['negative protein', { protein: '-3' }],
    ['a negative serving size', { serving_size: -100 }],
  ])('rejects %s', async (_label, values) => {
    await expect(
      runCreateImport([{ serving_size: 100, serving_unit: 'g', ...values }])
    ).rejects.toMatchObject({ name: 'ValidationError' });
  });

  it('keeps zero and unknown nutrients', () => {
    expect(sanitizeNumeric('0')).toBe(0);
    expect(sanitizeNumeric('"12.5"')).toBe(12.5);
    expect(sanitizeNumeric('')).toBeNull();
    expect(sanitizeNumeric('n/a')).toBeNull();
  });

  it('never writes a provider grade from an import row', async () => {
    const insert = foodInsert(
      await runCreateImport([
        {
          serving_size: 100,
          serving_unit: 'g',
          provider_nutriscore_grade: 'a',
        },
      ])
    );
    expect(insert.sql).not.toContain('provider_nutriscore_grade');
    expect(insert.params).not.toContain('a');
  });

  it('rejects an out-of-range percentage before touching the database', async () => {
    await expect(
      runCreateImport([
        {
          serving_size: 100,
          serving_unit: 'g',
          fruit_veg_legume_percent: 120,
        },
      ])
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(poolManagerNamed.getClient).not.toHaveBeenCalled();
  });

  it('keeps stored values on overwrite when the import omits them', async () => {
    const calls = await runOverwriteImport({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
    });
    const update = calls.find((c) => c.sql.includes('UPDATE foods SET'));
    expect(update?.sql).toContain(
      'fruit_veg_legume_percent = COALESCE($6, fruit_veg_legume_percent)'
    );
    expect(update?.params.slice(5, 7)).toEqual([null, null]);
  });

  const gradeCleared = (calls: QueryCall[]) =>
    calls.some((c) => c.sql.includes('SET provider_nutriscore_grade = NULL'));
  const row = { serving_size: 100, serving_unit: 'g', calories: 250 };

  it('clears the stored provider grade when the overwrite changes a scoring input', async () => {
    const calls = await runOverwriteImport(row, [
      [{ calories: '200' }],
      [{ calories: '250' }],
    ]);
    expect(gradeCleared(calls)).toBe(true);
  });

  it('keeps the stored provider grade when the overwrite changes no scoring input', async () => {
    const calls = await runOverwriteImport(row, [
      [{ calories: '250' }],
      [{ calories: '250' }],
    ]);
    expect(gradeCleared(calls)).toBe(false);
  });
});

/**
 * A serving edit locks its serving row and then the food row. An overwrite
 * that wrote the food first would hold the opposite pair and could deadlock
 * against that edit, so it must lock the servings before it touches the food.
 */
describe('createFoodsInBulk — import bounds', () => {
  it('rejects non-array and oversized imports before touching the database', async () => {
    await expect(
      foodRepository.createFoodsInBulk(UID, 'nope' as never)
    ).rejects.toMatchObject({ name: 'ValidationError' });
    await expect(
      foodRepository.createFoodsInBulk(
        UID,
        Array.from({ length: FOOD_IMPORT_MAX_ROWS + 1 }, (_, index) => ({
          name: `Food ${index}`,
        })) as never
      )
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(poolManagerNamed.getClient).not.toHaveBeenCalled();
  });

  it('rejects too many variants for one food before touching the database', async () => {
    await expect(
      foodRepository.createFoodsInBulk(
        UID,
        Array.from(
          { length: FOOD_IMPORT_MAX_VARIANTS_PER_FOOD + 1 },
          (_, index) => ({
            name: 'Oats',
            brand: 'Acme',
            serving_size: index + 1,
            serving_unit: 'g',
          })
        ) as never
      )
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(poolManagerNamed.getClient).not.toHaveBeenCalled();
  });

  it('rejects too many remote images for one food before touching the database', async () => {
    await expect(
      foodRepository.createFoodsInBulk(UID, [
        {
          name: 'Oats',
          brand: 'Acme',
          serving_size: 100,
          serving_unit: 'g',
          images: Array.from(
            { length: FOOD_IMPORT_MAX_IMAGES_PER_FOOD + 1 },
            (_, index) => `https://example.com/${index}.jpg`
          ),
        },
      ] as never)
    ).rejects.toMatchObject({ name: 'ValidationError' });
    expect(poolManagerNamed.getClient).not.toHaveBeenCalled();
  });
});

describe('createFoodsInBulk — overwrite lock order', () => {
  it('locks the servings, then the food, before writing either', async () => {
    const calls = await runOverwriteImport({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
    });
    const indexOf = (fragment: string) =>
      calls.findIndex((c) => c.sql.includes(fragment));

    const servingsLock = indexOf(
      'FROM food_variants WHERE food_id = $1 ORDER BY id FOR UPDATE'
    );
    const foodLock = indexOf('FROM foods WHERE id = $1 FOR UPDATE');
    const foodWrite = indexOf('UPDATE foods SET');
    const servingWrite = indexOf('UPDATE food_variants SET');

    expect(servingsLock).toBeGreaterThanOrEqual(0);
    expect(calls[servingsLock].params).toEqual(['food-1']);
    expect(foodLock).toBeGreaterThan(servingsLock);
    expect(foodWrite).toBeGreaterThan(foodLock);
    expect(servingWrite).toBeGreaterThan(foodLock);
  });
});
