import { randomUUID } from 'node:crypto';
import type { MealCopyRequest } from '@workspace/shared';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteFoodEntry, getFoodEntriesByDate } from '../models/foodEntry.js';
import { getClient } from '../db/poolManager.js';
import {
  getFoodEntryMealWithComponents,
  updateFoodEntryMeal,
} from '../services/foodEntryService.js';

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
      -- Copy the production CHECKs too. In particular, a NULL serving size
      -- is valid but turning it into zero must fail here just as it does in production.
      CREATE TABLE food_entries (LIKE public.food_entries INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
      CREATE TABLE meal_copy_operations (LIKE public.meal_copy_operations INCLUDING ALL);
      CREATE TABLE meal_types (LIKE public.meal_types INCLUDING DEFAULTS);
      CREATE TABLE user_meal_visibilities (LIKE public.user_meal_visibilities);
      CREATE TABLE foods (LIKE public.foods INCLUDING DEFAULTS);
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

  const meal = (targetDates = ['2026-10-02']) => ({
    kind: 'meal' as const,
    sourceDate: '2026-10-01',
    client_id: randomUUID(),
    expectedOwnerId: owner,
    sourceMealTypeId: type,
    targetMealTypeId: type,
    targetDates,
    useCurrentTime: false,
  });
  const batch = (selection: MealCopyRequest) =>
    createOrReplayMealCopy(owner, owner, selection);
  const defaultMeal = meal();
  const copy = () => batch(defaultMeal);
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
    expect(await retry()).toEqual({
      copied: 1,
      skippedEmpty: 0,
      replayed: true,
    });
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
        batch({
          ...defaultMeal,
          useCurrentTime: true,
          copyTimezone: 'America/Los_Angeles',
        });
      // A failed attempt must leave no group behind even if the next copy
      // uses a different clock minute and cannot match the earlier time.
      await checkRollback(copyNow);
      vi.advanceTimersByTime(60_000);
      expect(await copyNow()).toMatchObject({ copied: 1, replayed: false });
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

  it('preserves unknown and fractional serving sizes in meal copies', async () => {
    await pool.query(`
      UPDATE food_entries SET serving_size = CASE WHEN quantity = 2 THEN 2.5 END
    `);
    await copy();
    const { rows } = await pool.query(`
      SELECT serving_size::float8 FROM food_entries
      WHERE entry_date = '2026-10-02' ORDER BY quantity
    `);
    expect(rows).toEqual([{ serving_size: null }, { serving_size: 2.5 }]);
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

  // Two servings of the same food can have different historical labels. The
  // current variant is deliberately different from both of them.
  async function copiedMealWithLabels() {
    await pool.query(`
      CREATE TABLE food_variants (LIKE public.food_variants INCLUDING DEFAULTS);
      INSERT INTO foods (id, name, user_id)
        SELECT food_id, 'Granola', user_id FROM food_entries;
      INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, is_default, allergens, traces)
        SELECT variant_id, food_id, 1, 'cup', 100, TRUE, ARRAY['egg'], ARRAY['wheat'] FROM food_entries;
      UPDATE food_entries SET food_name = 'Granola', serving_size = 1, serving_unit = 'cup',
        calories = 100, allergens = ARRAY['milk'], traces = ARRAY[]::text[] WHERE quantity = 1;
      INSERT INTO food_entries (user_id, meal_type_id, entry_date, food_entry_meal_id,
        food_id, variant_id, food_name, unit, quantity, serving_size, serving_unit,
        calories, allergens, traces)
        SELECT user_id, meal_type_id, entry_date, food_entry_meal_id, food_id, variant_id,
          food_name, unit, 3, serving_size, serving_unit, calories, NULL, ARRAY['sesame']
        FROM food_entries WHERE quantity = 1;
    `);
    await copy();
    const { rows } = await pool.query(
      "SELECT food_entry_meal_id FROM food_entries WHERE entry_date = '2026-10-02' AND quantity = 1"
    );
    return rows[0].food_entry_meal_id as string;
  }

  async function editorFoods(id: string) {
    const meal = await getFoodEntryMealWithComponents(owner, id);
    const rows: {
      food_entry_id: string;
      quantity: number;
      food_id: string | null;
      variant_id: string | null;
    }[] = meal.foods;
    return rows.sort((a, b) => a.quantity - b.quantity);
  }

  const storedLabels = async (id: string) =>
    (
      await pool.query(
        'SELECT allergens, traces FROM food_entries WHERE food_entry_meal_id = $1 ORDER BY quantity',
        [id]
      )
    ).rows;

  it('keeps each copied ingredient’s own labels through reordering and repeat edits', async () => {
    const id = await copiedMealWithLabels();
    const [first, second] = await editorFoods(id);
    const edit = {
      foods: [
        { ...second, quantity: 2 },
        { ...first, quantity: 4 },
      ],
    };
    const expected = [
      { allergens: null, traces: ['sesame'] },
      { allergens: ['milk'], traces: [] },
    ];
    await updateFoodEntryMeal(owner, owner, id, edit);
    expect(await storedLabels(id)).toEqual(expected);
    // An offline client may retry the same save after losing the response.
    await updateFoodEntryMeal(owner, owner, id, edit);
    expect(await storedLabels(id)).toEqual(expected);
  });

  it('uses the current variant for additions and replacements, never client-supplied labels', async () => {
    const id = await copiedMealWithLabels();
    const [first, second] = await editorFoods(id);
    const variant = randomUUID();
    await pool.query(
      `INSERT INTO food_variants (id, food_id, serving_size, serving_unit, calories, allergens, traces)
        VALUES ($1, $2, 1, 'cup', 100, ARRAY[]::text[], ARRAY['soy'])`,
      [variant, first.food_id]
    );
    const added = {
      ...first,
      food_entry_id: null,
      quantity: 5,
      allergens: ['wrong'],
    };
    await updateFoodEntryMeal(owner, owner, id, {
      foods: [first, { ...second, variant_id: variant }, added],
    });
    expect(await storedLabels(id)).toEqual([
      { allergens: ['milk'], traces: [] },
      { allergens: [], traces: ['soy'] },
      { allergens: ['egg'], traces: ['wheat'] },
    ]);
  });

  it('keeps detached ingredients and never relinks a missing variant to the default', async () => {
    const id = await copiedMealWithLabels();
    await pool.query(
      `UPDATE food_entries SET food_id = CASE WHEN quantity = 1 THEN NULL ELSE food_id END,
        variant_id = NULL WHERE food_entry_meal_id = $1`,
      [id]
    );
    const foods = await editorFoods(id);
    const labels = await storedLabels(id);
    await updateFoodEntryMeal(owner, owner, id, { foods });
    expect(await storedLabels(id)).toEqual(labels);
    expect(await editorFoods(id)).toEqual(foods);
  });

  it.each(['food', 'variant'])(
    'keeps labels when an offline edit is replayed after deleting the %s',
    async (deleted) => {
      const id = await copiedMealWithLabels();
      const foods = await editorFoods(id);
      const labels = await storedLabels(id);
      await pool.query('DELETE FROM food_variants WHERE food_id = $1', [
        foods[0].food_id,
      ]);
      if (deleted === 'food') {
        // LIKE does not copy the production ON DELETE SET NULL foreign key.
        await pool.query('DELETE FROM foods WHERE id = $1', [foods[0].food_id]);
        await pool.query(
          'UPDATE food_entries SET food_id = NULL WHERE food_entry_meal_id = $1',
          [id]
        );
      }

      // A lost response means the outbox sends the original IDs a second
      // time, even though the first save has already cleared the dead links.
      for (let attempt = 0; attempt < 2; attempt++) {
        await updateFoodEntryMeal(owner, owner, id, { foods });
        expect(await storedLabels(id)).toEqual(labels);
        expect(await editorFoods(id)).toEqual(
          foods.map((food) => ({
            ...food,
            food_id: deleted === 'food' ? null : food.food_id,
            variant_id: null,
          }))
        );
      }
    }
  );

  it.each([true, false])(
    'reserves the identified serving when a legacy addition has no ID (added first: %s)',
    async (addedFirst) => {
      const id = await copiedMealWithLabels();
      const [first] = await editorFoods(id);
      await updateFoodEntryMeal(owner, owner, id, { foods: [first] });
      const added = { ...first, food_entry_id: undefined, quantity: 2 };
      await updateFoodEntryMeal(owner, owner, id, {
        foods: addedFirst ? [added, first] : [first, added],
      });
      expect(await storedLabels(id)).toEqual([
        { allergens: ['milk'], traces: [] },
        { allergens: ['egg'], traces: ['wheat'] },
      ]);
    }
  );

  it('rejects an ID-less addition when either serving could have the historical label', async () => {
    const id = await copiedMealWithLabels();
    const [first] = await editorFoods(id);
    await updateFoodEntryMeal(owner, owner, id, { foods: [first] });
    const legacy = { ...first, food_entry_id: undefined };
    await expect(
      updateFoodEntryMeal(owner, owner, id, {
        foods: [{ ...legacy, quantity: 2 }, legacy],
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await storedLabels(id)).toEqual([
      { allergens: ['milk'], traces: [] },
    ]);
  });

  it('rolls back a stale, repeated or ambiguous edit instead of guessing the labels', async () => {
    const id = await copiedMealWithLabels();
    const [first, second] = await editorFoods(id);
    const { rows } = await pool.query(
      'SELECT id FROM food_entries WHERE food_entry_meal_id <> $1 LIMIT 1',
      [id]
    );
    const labels = await storedLabels(id);
    for (const foods of [
      [first, { ...second, food_entry_id: rows[0].id }],
      [first, { ...second, food_entry_id: first.food_entry_id }],
      [first, second].map((row) => ({ ...row, food_entry_id: undefined })),
    ]) {
      await expect(
        updateFoodEntryMeal(owner, owner, id, {
          name: 'Should roll back',
          foods,
        })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await storedLabels(id)).toEqual(labels);
      expect((await getFoodEntryMealWithComponents(owner, id)).name).toBe(
        'Shake'
      );
    }
  });

  it('accepts older clients when all matching components have the same stored labels', async () => {
    const id = await copiedMealWithLabels();
    await pool.query(
      `UPDATE food_entries SET allergens = NULL, traces = ARRAY[]::text[]
        WHERE food_entry_meal_id = $1`,
      [id]
    );
    // Older editors also allow the server to resolve the default variant.
    const [first, second] = await editorFoods(id);
    const foods = [
      { ...first, food_entry_id: undefined },
      { ...second, food_entry_id: undefined, variant_id: undefined },
    ];
    await updateFoodEntryMeal(owner, owner, id, { foods });
    expect(await storedLabels(id)).toEqual([
      { allergens: null, traces: [] },
      { allergens: null, traces: [] },
    ]);
  });

  it('refuses a variant belonging to a different food before replacing any rows', async () => {
    const id = await copiedMealWithLabels();
    const [first] = await editorFoods(id);
    const labels = await storedLabels(id);
    await expect(
      updateFoodEntryMeal(owner, owner, id, {
        foods: [{ ...first, food_id: foods[1] }],
      })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await storedLabels(id)).toEqual(labels);
  });

  it('rolls back groups when the food insert fails', async () => {
    await checkRollback();
    expect(await copy()).toMatchObject({ copied: 1, replayed: false });
    await checkCopyAndRetry();
  });

  it('preserves cooked weights and keeps matching existing groups separate', async () => {
    await pool.query(
      'UPDATE food_entries SET cooked_quantity = 300 WHERE quantity = 1'
    );
    await pool.query(
      `
        INSERT INTO food_entry_meals
          (user_id, entry_date, name, created_by_user_id, updated_by_user_id,
           meal_type_id, entry_time, quantity, unit)
        VALUES ($1, '2026-10-02', 'Shake', $1, $1, $2, '08:00', 1, 'cup')`,
      [owner, type]
    );
    await copy();
    expect(await groups()).toHaveLength(3);
    const { rows } = await pool.query(`
      SELECT cooked_quantity::int AS weight FROM food_entries
      WHERE entry_date = '2026-10-02' ORDER BY quantity`);
    expect(rows).toEqual([{ weight: 300 }, { weight: null }]);
  });

  it('serializes independent copies into the same destination', async () => {
    // SHARE lets both calls read the source but holds the first bulk INSERT
    // after group creation. Without serialization both inserts reach the gate.
    const gate = await pool.connect();
    const running: ReturnType<typeof batch>[] = [];
    const waitForWriter = (lock: 'relation' | 'advisory', blocker: number) =>
      vi.waitFor(
        async () => {
          const { rows } = await pool.query<{ pid: number }>(
            `SELECT l.pid
             FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
             WHERE a.application_name = $1 AND NOT l.granted
               AND l.locktype = $2
               AND (l.locktype <> 'relation' OR l.relation = 'food_entries'::regclass)
               AND $3::int = ANY(pg_blocking_pids(l.pid))`,
            [schema, lock, blocker]
          );
          expect(rows).toHaveLength(1);
          return rows[0]!.pid;
        },
        { timeout: 4000 }
      );
    const startCopy = () => {
      const pending = batch(meal());
      running.push(pending);
      // Report a rejection through the awaited results even if the gate is closed.
      void pending.catch(() => {});
    };
    try {
      await gate.query('BEGIN');
      await gate.query('LOCK TABLE food_entries IN SHARE MODE');
      const { rows } = await gate.query<{ pid: number }>(
        'SELECT pg_backend_pid() AS pid'
      );
      startCopy();
      const firstWriter = await waitForWriter('relation', rows[0]!.pid);
      startCopy();
      // Without the destination lock both writers wait directly on the gate.
      await waitForWriter('advisory', firstWriter);
    } finally {
      await gate.query('ROLLBACK');
      gate.release();
      await Promise.allSettled(running);
    }
    const results = await Promise.all(running);
    expect(results.map((result) => result.replayed)).toEqual([false, false]);
    expect(await groups()).toHaveLength(4);
    expect(await entries()).toHaveLength(4);
  }, 15000);

  describe('atomic selections', () => {
    const day = (mealTypeIds?: string[]) => ({
      kind: 'day' as const,
      sourceDate: '2026-10-01',
      targetDate: '2026-10-02',
      client_id: randomUUID(),
      expectedOwnerId: owner,
      mealTypeIds,
    });
    const destination = async () =>
      (
        await pool.query(`
        SELECT (SELECT count(*)::int FROM food_entries WHERE entry_date <> '2026-10-01') AS foods,
               (SELECT count(*)::int FROM food_entry_meals WHERE entry_date <> '2026-10-01') AS groups,
               (SELECT count(*)::int FROM meal_copy_operations) AS receipts
    `)
      ).rows[0];
    async function addType() {
      const id = randomUUID();
      await pool.query(
        "INSERT INTO meal_types (id,name,user_id) VALUES ($1,'Breakfast',$2)",
        [id, owner]
      );
      return id;
    }

    it('copies 3 and then 8 breakfast rows an hour apart and deletes only 3 copies', async () => {
      const { rows } = await pool.query<{ id: string }>(
        `
        INSERT INTO food_entries (user_id,meal_type_id,entry_date,food_id,unit,quantity,entry_time)
        SELECT $1,$2,'2026-10-01',$3,'g',n,'06:30' FROM generate_series(1,13) n RETURNING id`,
        [owner, type, foods[0]]
      );
      const ids = rows.map((row) => row.id);
      const selection = {
        kind: 'entries' as const,
        client_id: randomUUID(),
        expectedOwnerId: owner,
        sourceDate: '2026-10-01',
        targetDate: '2026-10-02',
        targetMealTypeId: type,
        useCurrentTime: true,
        copyTimezone: 'America/Los_Angeles',
        foodEntryIds: ids.slice(0, 3),
        loggedMealIds: [],
      };
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-10-02T17:45:00Z'));
        expect((await batch(selection)).copied).toBe(3);
        vi.advanceTimersByTime(3600000);
        expect(
          (
            await batch({
              ...selection,
              foodEntryIds: ids.slice(0, 3).reverse(),
            })
          ).replayed
        ).toBe(true);
        const next = { ...selection, foodEntryIds: ids.slice(3, 11) };
        await expect(batch(next)).rejects.toMatchObject({ statusCode: 409 });
        expect((await batch({ ...next, client_id: randomUUID() })).copied).toBe(
          8
        );
        expect(
          (
            await pool.query(`SELECT entry_time,array_agg(quantity::int ORDER BY quantity) AS amounts
            FROM food_entries WHERE entry_date='2026-10-02' GROUP BY entry_time ORDER BY entry_time`)
          ).rows
        ).toEqual([
          { entry_time: '10:45:00', amounts: [1, 2, 3] },
          { entry_time: '11:45:00', amounts: [4, 5, 6, 7, 8, 9, 10, 11] },
        ]);
        expect(await destination()).toEqual({
          foods: 11,
          groups: 0,
          receipts: 2,
        });
        const mistakes = await pool.query<{ id: string }>(`
          SELECT id FROM food_entries WHERE entry_date='2026-10-02'
          AND quantity IN (2, 5, 9)`);
        for (const row of mistakes.rows) {
          expect(await deleteFoodEntry(row.id, owner)).toBe(true);
        }
        const remaining = await pool.query(`
          SELECT array_agg(quantity::int ORDER BY quantity) AS amounts
          FROM food_entries WHERE entry_date='2026-10-02'`);
        expect(remaining.rows[0].amounts).toEqual([1, 3, 4, 6, 7, 8, 10, 11]);
        const originals = await pool.query(`
          SELECT id FROM food_entries WHERE entry_date='2026-10-01'
          AND food_entry_meal_id IS NULL ORDER BY quantity`);
        expect(originals.rows).toEqual(rows);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['2026-10-01', '2026-10-03'],
      ['2026-10-03', '2026-10-03'],
      ['2026-10-03', '2026-10-01'],
    ])(
      'rejects a logged meal from %s when its parent is on October 1 and its second ingredient is on %s',
      async (sourceDate, secondDate) => {
        const {
          rows: [parent],
        } = await pool.query<{ id: string }>(
          'SELECT id FROM food_entry_meals LIMIT 1'
        );
        await pool.query(
          `UPDATE food_entries
              SET food_entry_meal_id = $1,
                  entry_date = CASE WHEN food_id = $2 THEN $3::date ELSE $4::date END`,
          [parent.id, foods[1], secondDate, sourceDate]
        );
        const {
          rows: [standalone],
        } = await pool.query<{ id: string }>(
          `INSERT INTO food_entries (user_id, meal_type_id, entry_date, food_id, unit, quantity)
           VALUES ($1, $2, $3, $4, 'g', 10) RETURNING id`,
          [owner, type, sourceDate, foods[0]]
        );
        const selection = {
          kind: 'entries' as const,
          client_id: randomUUID(),
          expectedOwnerId: owner,
          sourceDate,
          targetDate: '2026-10-02',
          targetMealTypeId: type,
          useCurrentTime: false,
          foodEntryIds: [standalone.id],
          loggedMealIds: [parent.id],
        };
        const before = await destination();
        await expect(batch(selection)).rejects.toMatchObject({
          statusCode: 409,
        });
        expect(await destination()).toEqual(before);

        // Repair the source and retry the same key. The failed batch must not
        // have committed either the standalone food or a success receipt.
        await pool.query(
          'UPDATE food_entry_meals SET entry_date = $1 WHERE id = $2',
          [sourceDate, parent.id]
        );
        await pool.query(
          'UPDATE food_entries SET entry_date = $1 WHERE food_entry_meal_id = $2',
          [sourceDate, parent.id]
        );
        expect(await batch(selection)).toEqual({
          copied: 2,
          skippedEmpty: 0,
          replayed: false,
        });
        expect((await batch(selection)).replayed).toBe(true);
        const result = await pool.query(`
        SELECT count(*)::int AS foods, count(food_entry_meal_id)::int AS ingredients
        FROM food_entries WHERE entry_date = '2026-10-02'`);
        expect(result.rows).toEqual([{ foods: 3, ingredients: 2 }]);
      }
    );

    it('requires complete logged meals and rolls back a missing or mismatched selection', async () => {
      const {
        rows: [group],
      } = await pool.query(
        'SELECT id,food_entry_meal_id FROM food_entries LIMIT 1'
      );
      await pool.query('UPDATE food_entries SET food_entry_meal_id=$1', [
        group.food_entry_meal_id,
      ]);
      const selection = {
        kind: 'entries' as const,
        client_id: randomUUID(),
        expectedOwnerId: owner,
        sourceDate: '2026-10-01',
        targetDate: '2026-10-02',
        targetMealTypeId: type,
        useCurrentTime: false,
        foodEntryIds: [],
        loggedMealIds: [group.food_entry_meal_id],
      };
      for (const change of [
        { foodEntryIds: [group.id] },
        { foodEntryIds: [randomUUID()] },
        { sourceDate: '2026-10-03' },
      ]) {
        await expect(batch({ ...selection, ...change })).rejects.toMatchObject({
          statusCode: 409,
        });
      }
      expect(await destination()).toEqual({ foods: 0, groups: 0, receipts: 0 });
      expect((await batch(selection)).copied).toBe(1);
      expect(await destination()).toEqual({ foods: 2, groups: 1, receipts: 1 });
    });

    it('rejects a changed diary even before the first meal copy reaches the server', async () => {
      await expect(
        batch({ ...meal(), expectedOwnerId: randomUUID() })
      ).rejects.toMatchObject({
        statusCode: 409,
        code: 'DIARY_OWNER_CHANGED',
      });
      expect(await destination()).toEqual({ foods: 0, groups: 0, receipts: 0 });
    });

    it('preserves linked and retired food snapshots across three days and a replay', async () => {
      // A retained diary entry can have a stale variant after its food is
      // deleted. Both entries still carry the labels recorded at log time.
      const variant = randomUUID();
      await pool.query(`UPDATE food_entries SET food_id = NULL, calories = 120, serving_size = NULL,
        allergens = ARRAY['milk'], traces = ARRAY[]::text[] WHERE quantity = 1`);
      await pool.query(
        `UPDATE food_entries SET variant_id = $1, calories = 200, serving_size = 2.5,
          allergens = ARRAY['soy', 'wheat'], traces = ARRAY['sesame'] WHERE quantity = 2`,
        [variant]
      );

      const dates = ['2026-10-02', '2026-10-03', '2026-10-04'];
      const selection = meal(dates);
      const expected = dates.flatMap((day) => [
        {
          day,
          food_id: null,
          variant_id: null,
          calories: 120,
          serving_size: null,
          allergens: ['milk'],
          traces: [],
        },
        {
          day,
          food_id: foods[1],
          variant_id: variant,
          calories: 200,
          serving_size: 2.5,
          allergens: ['soy', 'wheat'],
          traces: ['sesame'],
        },
      ]);
      for (const replayed of [false, true]) {
        expect(await batch(selection)).toEqual({
          copied: 3,
          skippedEmpty: 0,
          replayed,
        });
        const { rows } = await pool.query(`
          SELECT entry_date::text AS day, food_id, variant_id, calories::int,
                 serving_size::float8, allergens, traces
          FROM food_entries WHERE entry_date <> '2026-10-01'
          ORDER BY entry_date, quantity
        `);
        expect(rows).toEqual(expected);
        expect(await destination()).toEqual({
          foods: 6,
          groups: 6,
          receipts: 1,
        });
      }
    });

    it('rolls back the last of 31 days including all groups and the receipt, then retries', async () => {
      const selection = meal(
        Array.from(
          { length: 31 },
          (_, i) => '2026-12-' + String(i + 1).padStart(2, '0')
        )
      );
      await pool.query(
        "ALTER TABLE food_entries ADD CONSTRAINT reject_last CHECK(entry_date <> '2026-12-31')"
      );
      await expect(batch(selection)).rejects.toThrow(/reject_last/);
      expect(await destination()).toEqual({ foods: 0, groups: 0, receipts: 0 });
      await pool.query('ALTER TABLE food_entries DROP CONSTRAINT reject_last');
      expect(await batch(selection)).toEqual({
        copied: 31,
        skippedEmpty: 0,
        replayed: false,
      });
      expect(await destination()).toEqual({
        foods: 62,
        groups: 62,
        receipts: 1,
      });
      expect(
        await batch({
          ...selection,
          targetDates: [...selection.targetDates].reverse(),
        })
      ).toEqual({ copied: 31, skippedEmpty: 0, replayed: true });
      expect(await destination()).toEqual({
        foods: 62,
        groups: 62,
        receipts: 1,
      });
    }, 30_000);

    it('rolls back if the second populated meal fails, keeping same-name categories distinct on retry', async () => {
      const other = await addType();
      await pool.query(
        `INSERT INTO food_entries (user_id,meal_type_id,entry_date,unit,quantity,food_id)
        VALUES ($1,$2,'2026-10-01','cup',2,$3)`,
        [owner, other, foods[0]]
      );
      const selection = day([type, other]);
      const last = [type, other].sort()[1];
      await pool.query(
        `ALTER TABLE food_entries ADD CONSTRAINT reject_second CHECK(entry_date <> '2026-10-02' OR meal_type_id <> '${last}')`
      );
      await expect(batch(selection)).rejects.toThrow(/reject_second/);
      expect(await destination()).toEqual({ foods: 0, groups: 0, receipts: 0 });
      await pool.query(
        'ALTER TABLE food_entries DROP CONSTRAINT reject_second'
      );
      expect(await batch(selection)).toEqual({
        copied: 2,
        skippedEmpty: 0,
        replayed: false,
      });
      expect(await destination()).toEqual({ foods: 3, groups: 2, receipts: 1 });
      const result = await pool.query(
        "SELECT meal_type_id, variant_id FROM food_entries WHERE entry_date='2026-10-02' AND food_entry_meal_id IS NULL"
      );
      expect(result.rows).toEqual([{ meal_type_id: other, variant_id: null }]);
      expect(await batch(day())).toEqual({
        copied: 2,
        skippedEmpty: 0,
        replayed: false,
      });
      expect(await destination()).toEqual({ foods: 6, groups: 4, receipts: 2 });
    });

    it('counts valid empty meals and replays the original counts after the source changes', async () => {
      const other = await addType();
      const selection = day([other, type]);
      expect(await batch(selection)).toEqual({
        copied: 1,
        skippedEmpty: 1,
        replayed: false,
      });
      const empty = day([other]);
      expect(await batch(empty)).toEqual({
        copied: 0,
        skippedEmpty: 1,
        replayed: false,
      });
      await pool.query(
        'UPDATE food_entries SET meal_type_id=$1 WHERE entry_date=$2',
        [other, selection.sourceDate]
      );
      expect(await batch(empty)).toEqual({
        copied: 0,
        skippedEmpty: 1,
        replayed: true,
      });
      await pool.query('DELETE FROM meal_types WHERE id=$1', [type]);
      expect(await batch({ ...selection, mealTypeIds: [type, other] })).toEqual(
        { copied: 1, skippedEmpty: 1, replayed: true }
      );
      expect(await destination()).toEqual({ foods: 2, groups: 2, receipts: 2 });
    });

    it('distinguishes an unknown meal from an empty one and a changed request from a retry', async () => {
      await expect(batch(day([type, randomUUID()]))).rejects.toMatchObject({
        statusCode: 400,
      });
      await expect(
        batch({ ...meal(), targetMealTypeId: randomUUID() })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(await destination()).toEqual({ foods: 0, groups: 0, receipts: 0 });
      const selection = meal();
      await batch(selection);
      await expect(
        batch({ ...selection, targetDates: ['2026-11-01'] })
      ).rejects.toMatchObject({ statusCode: 409 });
      expect(await destination()).toEqual({ foods: 2, groups: 2, receipts: 1 });
    });

    it('keeps the original minute on replay and creates a new serving for a new key', async () => {
      const selection = {
        ...meal(),
        useCurrentTime: true,
        copyTimezone: 'America/Los_Angeles',
      };
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2026-10-02T17:45:00Z'));
        await batch(selection);
        vi.advanceTimersByTime(60_000);
        expect((await batch(selection)).replayed).toBe(true);
        await batch({ ...selection, client_id: randomUUID() });
        const { rows } =
          await pool.query(`SELECT m.entry_time, e.entry_time AS food_time
        FROM food_entries e JOIN food_entry_meals m ON e.food_entry_meal_id=m.id
        WHERE e.entry_date='2026-10-02' ORDER BY e.entry_time`);
        expect(rows).toEqual(
          ['10:45:00', '10:45:00', '10:46:00', '10:46:00'].map((time) => ({
            entry_time: time,
            food_time: time,
          }))
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps 100 g and 170 g shakes distinct at the same time, even with a matching food and variant', async () => {
      await pool.query('DELETE FROM food_entries WHERE quantity=2');
      await pool.query('UPDATE food_entries SET quantity=100');
      await batch(meal());
      await pool.query(
        "UPDATE food_entries SET quantity=170 WHERE entry_date='2026-10-01'"
      );
      const request = meal();
      await batch(request);
      await batch(request);
      const { rows } =
        await pool.query(`SELECT count(DISTINCT food_entry_meal_id)::int AS groups, sum(quantity)::int AS grams
        FROM food_entries WHERE entry_date='2026-10-02'`);
      expect(rows).toEqual([{ groups: 2, grams: 270 }]);
    });

    it('serializes concurrent retries and independent copies in opposite date order', async () => {
      const selection = meal(['2026-10-02', '2026-10-03']);
      const reversed = {
        ...selection,
        targetDates: [...selection.targetDates].reverse(),
      };
      const results = await Promise.all([
        batch(selection),
        batch(reversed),
        batch({ ...reversed, client_id: randomUUID() }),
      ]);
      expect(results.map((r) => r.replayed).sort()).toEqual([
        false,
        false,
        true,
      ]);
      expect(await destination()).toEqual({ foods: 8, groups: 8, receipts: 2 });
    });
  });
});
