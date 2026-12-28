import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { afterAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import { loadSecrets } from '../utils/secretLoader.js';
import {
  GRADED_NUTRIENTS_CHANGED_SQL,
  gradedBeforeFromSql,
  gradedInputsSnapshot,
} from '../models/providerGradeInvalidation.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../../.env') });
loadSecrets();
const { endPool, getSystemClient } = await import('../db/poolManager.js');

async function dbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (
    !process.env.SPARKY_FITNESS_DB_HOST ||
    !process.env.SPARKY_FITNESS_DB_NAME
  ) {
    return false;
  }
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    const result = await probe.query(
      "SELECT to_regclass('public.foods') IS NOT NULL AS available"
    );
    return result.rows[0]?.available === true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();

describe.skipIf(!RUN)('20261128120000_add_food_health_score_fields', () => {
  let client: pg.PoolClient;

  beforeEach(async () => {
    client = await getSystemClient();
    await client.query('BEGIN');
  });

  afterEach(async () => {
    try {
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    await endPool();
  });

  async function insertFood(values: Record<string, unknown>) {
    const columns = Object.keys(values);
    await client.query(
      `INSERT INTO foods (name, ${columns.join(', ')})
       VALUES ('health score probe', ${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(values)
    );
  }

  it('leaves the new food columns NULL ("unknown") by default', async () => {
    const { rows } = await client.query(
      `INSERT INTO foods (name) VALUES ('health score probe')
       RETURNING fruit_veg_legume_percent, provider_nutriscore_grade, nutri_score_category`
    );
    expect(rows[0]).toEqual({
      fruit_veg_legume_percent: null,
      provider_nutriscore_grade: null,
      nutri_score_category: null,
    });
  });

  it('keeps added_sugars off foods: it is a per-serving variant nutrient', async () => {
    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.columns
        WHERE column_name = 'added_sugars' AND table_schema = 'public'
          AND table_name IN ('foods', 'food_variants', 'food_entries', 'meal_foods')
        ORDER BY table_name`
    );
    expect(rows.map((r) => r.table_name)).toEqual([
      'food_entries',
      'food_variants',
      'meal_foods',
    ]);
  });

  it.each([
    [{ fruit_veg_legume_percent: 101 }],
    [{ fruit_veg_legume_percent: -0.5 }],
    [{ provider_nutriscore_grade: 'A' }],
    [{ provider_nutriscore_grade: 'unknown' }],
    [{ nutri_score_category: 'water' }],
  ])('rejects %o', async (values) => {
    await expect(insertFood(values)).rejects.toMatchObject({ code: '23514' });
  });

  it('accepts the documented ranges', async () => {
    await expect(
      insertFood({
        fruit_veg_legume_percent: 100,
        provider_nutriscore_grade: 'e',
        nutri_score_category: 'fat_oil_nut',
      })
    ).resolves.toBeUndefined();
  });

  it('defaults front_of_pack_region to none and rejects unknown regions', async () => {
    const { rows } = await client.query(
      `SELECT column_default, is_nullable FROM information_schema.columns
        WHERE table_name = 'user_preferences' AND column_name = 'front_of_pack_region'`
    );
    expect(rows[0]).toEqual({
      column_default: "'none'::text",
      is_nullable: 'NO',
    });
    const { rows: constraints } = await client.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = 'public.user_preferences'::regclass AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%front_of_pack_region%'`
    );
    expect(constraints[0].def).toMatch(/'none'.*'brazil'.*'chile'.*'mexico'/);
  });

  describe('graded_nutrients_changed', () => {
    async function insertVariant(foodId: string, isDefault: boolean) {
      const { rows } = await client.query(
        `INSERT INTO food_variants (food_id, serving_size, serving_unit, calories, is_default)
         VALUES ($1, 100, 'g', 100, $2) RETURNING id`,
        [foodId, isDefault]
      );
      return rows[0].id as string;
    }

    async function editVariant(
      variantId: string,
      calories: number,
      isDefault?: boolean
    ) {
      const { rows } = await client.query(
        `UPDATE food_variants
            SET calories = $2, is_default = COALESCE($3, is_default)
           FROM ${gradedBeforeFromSql('$1')}
          WHERE food_variants.id = $1
          RETURNING ${GRADED_NUTRIENTS_CHANGED_SQL}`,
        [variantId, calories, isDefault ?? null]
      );
      return rows[0].graded_nutrients_changed as boolean;
    }

    let defaultId: string;
    let otherId: string;

    beforeEach(async () => {
      const { rows } = await client.query(
        "INSERT INTO foods (name) VALUES ('health score probe') RETURNING id"
      );
      defaultId = await insertVariant(rows[0].id, true);
      otherId = await insertVariant(rows[0].id, false);
    });

    it('is true when the default serving changes a graded nutrient', async () => {
      expect(await editVariant(defaultId, 90)).toBe(true);
    });

    it('is false when the default serving keeps its graded nutrients', async () => {
      expect(await editVariant(defaultId, 100)).toBe(false);
    });

    it('is false when another serving changes a graded nutrient', async () => {
      expect(await editVariant(otherId, 90)).toBe(false);
    });

    it('is true when an edit changes and demotes the default serving', async () => {
      expect(await editVariant(defaultId, 90, false)).toBe(true);
    });

    it('is true when another serving becomes the default unchanged', async () => {
      expect(await editVariant(otherId, 100, true)).toBe(true);
    });

    it('is false when the default serving is saved as default again', async () => {
      expect(await editVariant(defaultId, 100, true)).toBe(false);
    });
  });

  /**
   * A grade is put back only when the snapshot still matches the serving it
   * was checked against. With two rows marked default, reads show the newest,
   * so the snapshot must follow that one too.
   */
  describe('gradedInputsSnapshot', () => {
    async function insertDefault(foodId: string, calories: number, at: string) {
      const { rows } = await client.query(
        `INSERT INTO food_variants (food_id, serving_size, serving_unit, calories, is_default, updated_at)
         VALUES ($1, 100, 'g', $2, TRUE, $3) RETURNING id`,
        [foodId, calories, at]
      );
      return rows[0].id as string;
    }

    const snapshotCalories = async (foodId: string) =>
      (
        JSON.parse(await gradedInputsSnapshot(client, foodId)) as {
          calories: string;
        }[]
      ).map((row) => Number(row.calories));

    it('describes the newest default serving and follows a switch to another', async () => {
      const { rows } = await client.query(
        "INSERT INTO foods (name) VALUES ('health score probe') RETURNING id"
      );
      const foodId = rows[0].id as string;
      const olderId = await insertDefault(foodId, 100, '2026-01-01T00:00:00Z');
      await insertDefault(foodId, 200, '2026-01-02T00:00:00Z');

      expect(await snapshotCalories(foodId)).toEqual([200]);

      await client.query(
        'UPDATE food_variants SET updated_at = now() WHERE id = $1',
        [olderId]
      );

      expect(await snapshotCalories(foodId)).toEqual([100]);
    });
  });
});
