import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import { copyFoodEntries } from '../services/foodEntryService.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const env = process.env;
const configured =
  env.SKIP_RLS_MATRIX !== '1' &&
  !!env.SPARKY_FITNESS_DB_HOST &&
  !!env.SPARKY_FITNESS_DB_NAME &&
  !!env.SPARKY_FITNESS_DB_USER;

it.runIf(configured)(
  'rolls back grouped foods and keeps matching meals in order on retry',
  async () => {
    // One session keeps the tables private to this test. A nested repository
    // checkout during the transaction would time out instead of silently escaping it.
    const pool = new pg.Pool({
      host: env.SPARKY_FITNESS_DB_HOST,
      port: Number(env.SPARKY_FITNESS_DB_PORT) || 5432,
      database: env.SPARKY_FITNESS_DB_NAME,
      user: env.SPARKY_FITNESS_DB_USER,
      password: env.SPARKY_FITNESS_DB_PASSWORD,
      max: 1,
      connectionTimeoutMillis: 2000,
      options: '-c search_path=pg_temp',
    });
    vi.mocked(getClient).mockImplementation(() => pool.connect());
    try {
      const owner = randomUUID();
      const type = randomUUID();
      await pool.query(`
      CREATE TEMP TABLE food_entry_meals (LIKE public.food_entry_meals INCLUDING DEFAULTS);
      CREATE TEMP TABLE food_entries (LIKE public.food_entries INCLUDING DEFAULTS);
      CREATE TEMP TABLE meal_types (LIKE public.meal_types INCLUDING DEFAULTS);
      CREATE TEMP TABLE user_meal_visibilities (LIKE public.user_meal_visibilities);
      CREATE TEMP TABLE foods (LIKE public.foods);
      CREATE TEMP TABLE meals (LIKE public.meals);
      ALTER TABLE food_entries ADD CONSTRAINT reject_target CHECK(entry_date <> '2026-10-02');
    `);
      await pool.query(
        "INSERT INTO meal_types (id, name, sort_order) VALUES ($1, 'Breakfast', 1)",
        [type]
      );
      for (const quantity of [1, 2]) {
        await pool.query(
          `
        WITH parent AS (
          INSERT INTO food_entry_meals
            (user_id, entry_date, name, created_by_user_id, updated_by_user_id,
             meal_type_id, entry_time, quantity, unit)
          VALUES ($1, '2026-10-01', 'Shake', $1, $1, $2, '08:00', $3, 'cup')
          RETURNING id, user_id, meal_type_id, entry_date, quantity, unit, entry_time
        )
        INSERT INTO food_entries
          (user_id, meal_type_id, entry_date, food_entry_meal_id, food_id,
           variant_id, unit, quantity, entry_time, created_at)
        SELECT user_id, meal_type_id, entry_date, id, gen_random_uuid(),
               gen_random_uuid(), unit, quantity, entry_time, CURRENT_TIMESTAMP + quantity * INTERVAL '1 second'
        FROM parent`,
          [owner, type, quantity]
        );
      }
      const copy = () =>
        copyFoodEntries(owner, owner, '2026-10-01', type, '2026-10-02', type);
      const groups = async () =>
        (
          await pool.query<{ quantity: number; created_at: string }>(`
      SELECT quantity::int, created_at::text AS created_at
      FROM food_entry_meals m WHERE entry_date = '2026-10-02' ORDER BY m.created_at
    `)
        ).rows;

      await expect(copy()).rejects.toThrow(/reject_target/);
      expect(await groups()).toEqual([]);
      await pool.query(
        'ALTER TABLE food_entries DROP CONSTRAINT reject_target'
      );

      expect(await copy()).toHaveLength(2);
      const rows = await groups();
      expect(rows.map((row) => row.quantity)).toEqual([1, 2]);
      expect(rows[0]!.created_at).not.toEqual(rows[1]!.created_at);
      expect(await copy()).toEqual([]);
      expect(await groups()).toEqual(rows);
    } finally {
      await pool.end();
    }
  }
);
