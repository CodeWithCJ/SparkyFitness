import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import meals from '../models/foodEntryMealRepository.js';
import { getFoodEntriesByDate } from '../models/foodEntry.js';
import { getClient } from '../db/poolManager.js';
import { copyFoodEntries } from '../services/foodEntryService.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));

const env = process.env;
const configured =
  env.SKIP_RLS_MATRIX !== '1' &&
  !!env.SPARKY_FITNESS_DB_HOST &&
  !!env.SPARKY_FITNESS_DB_NAME &&
  !!env.SPARKY_FITNESS_DB_USER;

describe.runIf(configured)('same-account meal copies', () => {
  // Separate sessions need shared fixtures. Use a private schema per test,
  // with no fallback to public tables on any of the copy connections.
  const owner = randomUUID();
  const type = randomUUID();
  const foods = [randomUUID(), randomUUID()];
  let pool: pg.Pool;
  let schema: string;
  beforeEach(async () => {
    schema = 'copy_' + randomUUID().replaceAll('-', '');
    pool = new pg.Pool({
      host: env.SPARKY_FITNESS_DB_HOST,
      port: Number(env.SPARKY_FITNESS_DB_PORT) || 5432,
      database: env.SPARKY_FITNESS_DB_NAME,
      user: env.SPARKY_FITNESS_DB_USER,
      password: env.SPARKY_FITNESS_DB_PASSWORD,
      max: 4,
      application_name: schema,
      connectionTimeoutMillis: 2000,
      options: '-c search_path=' + schema,
    });
    vi.mocked(getClient).mockImplementation(() => pool.connect());
    await pool.query(`CREATE SCHEMA ${schema}`);
    await pool.query(`
      CREATE TABLE food_entry_meals (LIKE public.food_entry_meals INCLUDING DEFAULTS);
      CREATE TABLE food_entries (LIKE public.food_entries INCLUDING DEFAULTS);
      CREATE TABLE meal_types (LIKE public.meal_types INCLUDING DEFAULTS);
      CREATE TABLE user_meal_visibilities (LIKE public.user_meal_visibilities);
      CREATE TABLE foods (LIKE public.foods);
      CREATE TABLE meals (LIKE public.meals);
    `);
    await pool.query(
      "INSERT INTO meal_types (id, name, sort_order) VALUES ($1, 'Breakfast', 1)",
      [type]
    );
    for (const [index, foodId] of foods.entries()) {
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
        SELECT user_id, meal_type_id, entry_date, id, $4,
               gen_random_uuid(), unit, quantity, entry_time, CURRENT_TIMESTAMP + quantity * INTERVAL '1 second'
        FROM parent`,
        [owner, type, index + 1, foodId]
      );
    }
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  });

  const copy = (targetDate = '2026-10-02') =>
    copyFoodEntries(owner, owner, '2026-10-01', type, targetDate, type);
  const groups = async () =>
    (
      await pool.query<{
        quantity: number;
        created_at: string;
        timestamps_match: boolean;
      }>(`
            SELECT quantity::int, created_at::text AS created_at,
                   created_at = updated_at AS timestamps_match
            FROM food_entry_meals m
            WHERE entry_date = '2026-10-02'
            ORDER BY m.created_at
          `)
    ).rows;

  // Start with the foods so an extra ungrouped row also fails the assertion.
  const entries = async () =>
    (
      await pool.query<{ food_id: string; group_quantity: number | null }>(`
            SELECT e.food_id, m.quantity::int AS group_quantity
            FROM food_entries e
            LEFT JOIN food_entry_meals m ON m.id = e.food_entry_meal_id
              AND m.entry_date = e.entry_date AND m.user_id = e.user_id
            WHERE e.entry_date = '2026-10-02'
            ORDER BY m.quantity
          `)
    ).rows;

  async function checkCopyAndRetry(retry = copy) {
    const rows = await groups();
    expect(rows.map((row) => row.quantity)).toEqual([1, 2]);
    expect(rows[0]!.created_at).not.toEqual(rows[1]!.created_at);
    expect(rows.every((row) => row.timestamps_match)).toBe(true);
    const expectedEntries = foods.map((food_id, index) => ({
      food_id,
      group_quantity: index + 1,
    }));
    expect(await entries()).toEqual(expectedEntries);
    expect(await retry()).toEqual([]);
    expect(await entries()).toEqual(expectedEntries);
    expect(await groups()).toEqual(rows);
  }

  async function checkRollback(attempt = copy) {
    await pool.query(
      "ALTER TABLE food_entries ADD CONSTRAINT reject_target CHECK(entry_date <> '2026-10-02')"
    );
    await expect(attempt()).rejects.toThrow(/reject_target/);
    expect(await groups()).toEqual([]);
    expect(await entries()).toEqual([]);
    await pool.query('ALTER TABLE food_entries DROP CONSTRAINT reject_target');
  }

  it('keeps distinct groups and their foods together when both times become the same minute', async () => {
    // Two shakes at different source times now share a destination identity key.
    await pool.query(`
      UPDATE food_entry_meals SET entry_time = '09:00' WHERE quantity = 2;
      UPDATE food_entries SET entry_time = '09:00' WHERE quantity = 2;
    `);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-10-03T03:44:13Z'));
      const copyNow = () =>
        copyFoodEntries(
          owner,
          owner,
          '2026-10-01',
          type,
          '2026-10-02',
          type,
          true,
          'America/Los_Angeles'
        );
      // A failed attempt must leave no group behind even if the next copy
      // uses a different clock minute and cannot match the earlier time.
      await checkRollback(copyNow);
      vi.advanceTimersByTime(60_000);
      expect(await copyNow()).toHaveLength(2);
      const { rows } = await pool.query(`
        SELECT m.entry_time AS group_time, e.entry_time AS food_time
        FROM food_entries e JOIN food_entry_meals m ON m.id = e.food_entry_meal_id
        WHERE e.entry_date = '2026-10-02' AND m.entry_date = e.entry_date
      `);
      expect(rows).toEqual([
        { group_time: '20:45:00', food_time: '20:45:00' },
        { group_time: '20:45:00', food_time: '20:45:00' },
      ]);
      vi.advanceTimersByTime(20_000);
      await checkCopyAndRetry(copyNow);
    } finally {
      vi.useRealTimers();
    }
  });

  it('copies stored allergens and traces, preserving empty lists and the legacy null fallback', async () => {
    // The library label changed after logging. Only a NULL snapshot should
    // pick up its current value when the diary is read.
    await pool.query(`
      CREATE TABLE food_variants (LIKE public.food_variants INCLUDING DEFAULTS);
      INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, allergens, traces)
        SELECT variant_id, food_id, 1, 'cup', 100, ARRAY['egg'], ARRAY['wheat'] FROM food_entries;
      UPDATE food_entries SET allergens = ARRAY['milk', 'soy'], traces = ARRAY[]::text[] WHERE quantity = 1;
      UPDATE food_entries SET allergens = NULL, traces = ARRAY['sesame'] WHERE quantity = 2;
    `);
    const labels = ['nuts, mixed', 'baker\'s "blend"'];
    await pool.query(
      `INSERT INTO food_entries (user_id, meal_type_id, entry_date, unit, quantity, allergens, traces)
       VALUES ($1, $2, '2026-10-01', 'cup', 3, $3, NULL)`,
      [owner, type, labels]
    );

    await copy();
    const { rows } = await pool.query(`
      SELECT allergens, traces FROM food_entries
      WHERE entry_date = '2026-10-02' ORDER BY quantity
    `);
    expect(rows).toEqual([
      { allergens: ['milk', 'soy'], traces: [] },
      { allergens: null, traces: ['sesame'] },
      { allergens: labels, traces: null },
    ]);
    const diary = await getFoodEntriesByDate(owner, '2026-10-02');
    expect(diary).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          food_id: foods[0],
          allergens: ['milk', 'soy'],
          traces: [],
        }),
        expect.objectContaining({
          food_id: foods[1],
          allergens: ['egg'],
          traces: ['sesame'],
        }),
      ])
    );
  });

  it('rolls back groups when the food insert fails', async () => {
    await checkRollback();
    expect(await copy()).toHaveLength(2);
    await checkCopyAndRetry();
  });

  it('appends after a matching group committed between BEGIN and the destination read', async () => {
    const read = meals.getFoodEntryMealsByDate;
    vi.spyOn(meals, 'getFoodEntryMealsByDate').mockImplementationOnce(
      async (...args) => {
        // This independent diary write does not take the copy lock.
        await pool.query(
          `
        INSERT INTO food_entry_meals
          (user_id, entry_date, name, created_by_user_id, updated_by_user_id,
           meal_type_id, entry_time, quantity, unit)
        VALUES ($1, '2026-10-02', 'Shake', $1, $1, $2, '08:00', 1, 'cup')`,
          [owner, type]
        );
        return read(...args);
      }
    );
    expect(await copy()).toHaveLength(2);
    await checkCopyAndRetry();
  });

  it.each(['2026-10-02', '20261002'])(
    'serializes a second copy targeting %s while the first has uncommitted groups',
    async (secondDate) => {
      // SHARE lets both calls read the source but holds the first bulk INSERT
      // after group creation. Without serialization both inserts reach the gate.
      const gate = await pool.connect();
      const running: Promise<unknown[]>[] = [];
      const waitForBlocked = (count: number) =>
        vi.waitFor(
          async () => {
            const result = await pool.query(
              `
        SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE application_name = $1 AND cardinality(pg_blocking_pids(pid)) > 0`,
              [schema]
            );
            expect(result.rows[0].n).toBe(count);
          },
          { timeout: 4000 }
        );
      try {
        await gate.query('BEGIN');
        await gate.query('LOCK TABLE food_entries IN SHARE MODE');
        for (const targetDate of ['2026-10-02', secondDate]) {
          const pending = copy(targetDate);
          running.push(pending);
          // Report a rejection through the awaited results even if the gate is closed.
          void pending.catch(() => {});
          await waitForBlocked(running.length);
        }
      } finally {
        await gate.query('ROLLBACK');
        gate.release();
        await Promise.allSettled(running);
      }
      const results = await Promise.all(running);
      expect(results.map((rows) => rows.length)).toEqual([2, 0]);
      await checkCopyAndRetry();
    },
    15000
  );
});
