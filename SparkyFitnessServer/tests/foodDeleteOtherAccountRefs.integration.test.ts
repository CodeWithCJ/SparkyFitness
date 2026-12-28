import pg from 'pg';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getSystemClient, endPool } from '../db/poolManager.js';
import { deleteFood } from '../services/foodCoreService.js';
import { hasTestDatabase } from './helpers/singleClientPool.js';

// Explicit app-role DB environment only. Never falls back to a local default DB.
async function databaseAvailable(): Promise<boolean> {
  if (!hasTestDatabase()) return false;
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (!process.env.SPARKY_FITNESS_APP_DB_USER) {
    if (required)
      throw new Error('The test database requires an application role');
    return false;
  }
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}
const RUN = await databaseAvailable();

const owner = randomUUID();
const other = randomUUID();
const provider = randomUUID();
const createdFoods: string[] = [];

async function sys<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const client: PoolClient = await getSystemClient();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    client.release();
  }
}

async function newFood(): Promise<string> {
  const id = randomUUID();
  await sys('INSERT INTO foods (id, user_id, name) VALUES ($1, $2, $3)', [
    id,
    owner,
    'delete-other-refs-' + id,
  ]);
  createdFoods.push(id);
  return id;
}

// The owner's food, the owner's own use of it aside: the only thing that ties
// it to another account is the single row each test adds.
describe.runIf(RUN)(
  'deleteFood hides a food that only another account favorites, maps or links',
  () => {
    beforeAll(async () => {
      for (const id of [owner, other])
        await sys(
          'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, 'food-delete-other-refs-' + id + '@example.test']
        );
      await sys(
        `INSERT INTO external_data_providers (id, user_id, provider_name, provider_type, is_active, is_public)
         VALUES ($1, $2, 'food-delete-other-refs', 'mealie', true, false)`,
        [provider, other]
      );
    });
    afterAll(async () => {
      try {
        await sys('DELETE FROM foods WHERE id = ANY($1::uuid[])', [
          createdFoods,
        ]);
        await sys('DELETE FROM external_data_providers WHERE id = $1', [
          provider,
        ]);
        await sys('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
          [owner, other],
        ]);
      } finally {
        await endPool();
      }
    });

    async function foodState(foodId: string) {
      const rows = await sys<{ is_quick_food: boolean }>(
        'SELECT is_quick_food FROM foods WHERE id = $1',
        [foodId]
      );
      return rows[0];
    }

    it("keeps another account's favorite", async () => {
      const foodId = await newFood();
      await sys(
        'INSERT INTO food_favorites (user_id, food_id) VALUES ($1, $2)',
        [other, foodId]
      );

      const result = await deleteFood(owner, foodId, 'delete');

      expect(result.status).toBe('hidden');
      expect(await foodState(foodId)).toMatchObject({ is_quick_food: true });
      const favorites = await sys(
        'SELECT 1 FROM food_favorites WHERE user_id = $1 AND food_id = $2',
        [other, foodId]
      );
      expect(favorites).toHaveLength(1);
    });

    it("keeps another account's recipe mapping", async () => {
      const foodId = await newFood();
      const variantId = randomUUID();
      await sys(
        `INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, 100, 'g', 100, 1, 1, 1)`,
        [variantId, foodId]
      );
      await sys(
        `INSERT INTO recipe_food_mappings (user_id, provider_id, source_food_key, food_id, variant_id, quantity_per_source_unit, unit)
         VALUES ($1, $2, $3, $4, $5, 1, 'g')`,
        [other, provider, 'k|' + foodId, foodId, variantId]
      );

      const result = await deleteFood(owner, foodId, 'delete');

      expect(result.status).toBe('hidden');
      expect(await foodState(foodId)).toMatchObject({ is_quick_food: true });
      const mappings = await sys(
        'SELECT 1 FROM recipe_food_mappings WHERE user_id = $1 AND food_id = $2',
        [other, foodId]
      );
      expect(mappings).toHaveLength(1);
    });

    it("keeps another account's water container linked", async () => {
      const foodId = await newFood();
      const variantId = randomUUID();
      await sys(
        `INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, 100, 'ml', 0, 0, 0, 0)`,
        [variantId, foodId]
      );
      const [container] = await sys<{ id: number }>(
        `INSERT INTO user_water_containers (user_id, name, volume, unit, linked_food_id)
         VALUES ($1, 'delete-other-refs', 250, 'ml', $2) RETURNING id`,
        [other, foodId]
      );

      const result = await deleteFood(owner, foodId, 'delete');

      expect(result.status).toBe('hidden');
      expect(await foodState(foodId)).toMatchObject({ is_quick_food: true });
      const rows = await sys<{ linked_food_id: string | null }>(
        'SELECT linked_food_id FROM user_water_containers WHERE id = $1',
        [container!.id]
      );
      expect(rows[0]!.linked_food_id).toBe(foodId);
    });

    it("keeps another account's water container linked to a variant", async () => {
      const foodId = await newFood();
      const variantId = randomUUID();
      await sys(
        `INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, 100, 'ml', 0, 0, 0, 0)`,
        [variantId, foodId]
      );
      const [container] = await sys<{ id: number }>(
        `INSERT INTO user_water_containers (user_id, name, volume, unit, linked_variant_id)
         VALUES ($1, 'delete-other-refs', 250, 'ml', $2) RETURNING id`,
        [other, variantId]
      );

      const result = await deleteFood(owner, foodId, 'delete');

      expect(result.status).toBe('hidden');
      const rows = await sys<{ linked_variant_id: string | null }>(
        'SELECT linked_variant_id FROM user_water_containers WHERE id = $1',
        [container!.id]
      );
      expect(rows[0]!.linked_variant_id).toBe(variantId);
    });

    it("hides instead of purging the owner's diary with delete_with_history", async () => {
      const foodId = await newFood();
      await sys(
        'INSERT INTO food_favorites (user_id, food_id) VALUES ($1, $2)',
        [other, foodId]
      );
      const [meal] = await sys<{ id: string }>(
        'SELECT id FROM meal_types ORDER BY sort_order LIMIT 1'
      );
      const variantId = randomUUID();
      await sys(
        `INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, 100, 'g', 100, 1, 1, 1)`,
        [variantId, foodId]
      );
      await sys(
        `INSERT INTO food_entries (user_id, food_id, variant_id, meal_type_id, quantity, unit, entry_date, food_name, serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, $3, $4, 1, 'g', CURRENT_DATE, 'x', 100, 'g', 100, 1, 1, 1)`,
        [owner, foodId, variantId, meal!.id]
      );

      const result = await deleteFood(owner, foodId, 'delete_with_history');

      expect(result.status).toBe('hidden');
      const entries = await sys(
        'SELECT 1 FROM food_entries WHERE user_id = $1 AND food_id = $2',
        [owner, foodId]
      );
      expect(entries).toHaveLength(1);
    });

    it('still deletes a food nobody else references', async () => {
      const foodId = await newFood();
      const result = await deleteFood(owner, foodId, 'delete');
      expect(result.status).toBe('deleted');
      expect(await foodState(foodId)).toBeUndefined();
    });
  }
);
