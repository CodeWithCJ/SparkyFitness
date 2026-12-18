/**
 * The foreign keys of a meal-linked drink (#2898): deleting the saved meal
 * unlinks the drink, and deleting the logged meal removes its water row.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';

function ownerClient() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

describe.runIf(RUN)('meal-linked drink foreign keys', () => {
  let db: pg.Client;
  const userId = randomUUID();

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `drink-meal-${userId}@example.test`]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
  });

  it('unlinks on a meal delete and cascades from the logged meal', async () => {
    const mealId = randomUUID();
    const loggedMealId = randomUUID();
    await db.query(
      'INSERT INTO public.meals (id, user_id, name) VALUES ($1, $2, $3)',
      [mealId, userId, 'Shake']
    );
    await db.query(
      `INSERT INTO public.food_entry_meals
         (id, user_id, meal_template_id, entry_date, name, created_by_user_id, updated_by_user_id, meal_type_id)
       VALUES ($1, $2, $3, '2026-12-14', 'Shake', $2, $2,
               (SELECT id FROM public.meal_types LIMIT 1))`,
      [loggedMealId, userId, mealId]
    );
    await db.query(
      `INSERT INTO public.user_water_containers (user_id, name, volume, unit, linked_meal_id)
       VALUES ($1, 'Shake', 400, 'ml', $2)`,
      [userId, mealId]
    );
    await db.query(
      `INSERT INTO public.water_intake_entries (user_id, entry_date, water_ml, food_entry_meal_id)
       VALUES ($1, '2026-12-14', 400, $2)`,
      [userId, loggedMealId]
    );

    await db.query('DELETE FROM public.food_entry_meals WHERE id = $1', [
      loggedMealId,
    ]);
    await db.query('DELETE FROM public.meals WHERE id = $1', [mealId]);

    const water = await db.query(
      'SELECT id FROM public.water_intake_entries WHERE user_id = $1',
      [userId]
    );
    expect(water.rowCount).toBe(0);
    const links = await db.query(
      'SELECT linked_meal_id FROM public.user_water_containers WHERE user_id = $1',
      [userId]
    );
    expect(links.rows).toEqual([{ linked_meal_id: null }]);
  });
});
