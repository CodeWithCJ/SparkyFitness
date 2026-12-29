/**
 * Logging a planned line writes the diary entry and the line's link to it in
 * one transaction, whichever logger does it. Runs against a real, migrated
 * database: failures are raised by a trigger on the link, between the two
 * writes. Skipped unless a test database is configured.
 */

import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { endPool, getPoolStats } from '../db/poolManager.js';
import {
  logPlannerDay,
  logPlannerLine,
} from '../services/mealPlannerService.js';
import mealService from '../services/mealService.js';
import {
  hasTestDatabase,
  ownerClient,
  useSingleClientPool,
} from './helpers/singleClientPool.js';

const RUN = hasTestDatabase();
const DAY = '2026-12-01';
/** Another food with its own serving, as an edit of a line's target. */
const FOOD_TARGET = `food_id = $2,
  variant_id = (SELECT id FROM food_variants WHERE food_id = $2 LIMIT 1)`;

/** A person with two foods and two meals, on a caller-supplied connection. */
function fixture(db: () => pg.Client) {
  const userId = randomUUID();
  const mealType = randomUUID();
  const rice = {
    food: randomUUID(),
    variant: randomUUID(),
    larger: randomUUID(),
  };
  const fish = { food: randomUUID(), variant: randomUUID() };
  const dinner = randomUUID();
  const lunch = randomUUID();
  const menu = randomUUID();

  const seed = async () => {
    await db().query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `planner-${userId}@example.test`]
    );
    await db().query(
      `INSERT INTO meal_types (id, name, user_id, sort_order)
       VALUES ($1, 'Planner test', $2, 99)`,
      [mealType, userId]
    );
    for (const [food, name] of [
      [rice, 'Rice'],
      [fish, 'Fish'],
    ] as const) {
      await db().query(
        'INSERT INTO foods (id, name, user_id, is_custom) VALUES ($1, $2, $3, true)',
        [food.food, name, userId]
      );
      await db().query(
        `INSERT INTO food_variants
           (id, food_id, serving_size, serving_unit, calories, is_default)
         VALUES ($1, $2, 100, 'g', 130, true)`,
        [food.variant, food.food]
      );
    }
    await db().query(
      `INSERT INTO food_variants
         (id, food_id, serving_size, serving_unit, calories)
       VALUES ($1, $2, 250, 'g', 325)`,
      [rice.larger, rice.food]
    );
    for (const [meal, name] of [
      [dinner, 'Dinner'],
      [lunch, 'Lunch'],
      [menu, 'Menu'],
    ]) {
      await db().query(
        `INSERT INTO meals
           (id, user_id, name, serving_size, serving_unit, total_servings)
         VALUES ($1, $2, $3, 1, 'serving', 2)`,
        [meal, userId, name]
      );
    }
    for (const [meal, food, quantity] of [
      [dinner, rice, 200],
      [dinner, fish, 300],
      [lunch, rice, 80],
    ] as const) {
      await db().query(
        `INSERT INTO meal_foods (meal_id, food_id, variant_id, quantity, unit)
         VALUES ($1, $2, $3, $4, 'g')`,
        [meal, food.food, food.variant, quantity]
      );
    }
    // A meal made of another meal, read through extra queries.
    await db().query(
      `INSERT INTO meal_foods (meal_id, child_meal_id, item_type, quantity, unit)
       VALUES ($1, $2, 'meal', 2, 'serving')`,
      [menu, dinner]
    );
  };
  const clear = async () => {
    for (const table of ['meal_plans', 'food_entries', 'food_entry_meals']) {
      await db().query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
    }
  };
  const remove = () =>
    db().query('DELETE FROM public."user" WHERE id = $1', [userId]);

  const planMeal = async (meal = dinner) =>
    String(
      (
        await db().query(
          `INSERT INTO meal_plans
             (user_id, plan_date, meal_type_id, meal_id, is_template)
           VALUES ($1, $2, $3, $4, false) RETURNING id`,
          [userId, DAY, mealType, meal]
        )
      ).rows[0].id
    );
  const planFood = async () =>
    String(
      (
        await db().query(
          `INSERT INTO meal_plans
             (user_id, plan_date, meal_type_id, food_id, variant_id, quantity,
              unit, is_template)
           VALUES ($1, $2, $3, $4, $5, 150, 'g', false) RETURNING id`,
          [userId, DAY, mealType, rice.food, rice.variant]
        )
      ).rows[0].id
    );
  /** A loose entry as the older logger left it: no creator and no link. */
  const olderEntry = (
    food: typeof fish,
    quantity: number,
    createdBy: string | null = null
  ) =>
    db().query(
      `INSERT INTO food_entries
         (user_id, food_id, variant_id, meal_type_id, quantity, unit,
          entry_date, food_name, serving_size, serving_unit, created_by_user_id)
       VALUES ($1, $2, $3, $4, $5, 'g', $6, 'Food', 100, 'g', $7)
       RETURNING id`,
      [userId, food.food, food.variant, mealType, quantity, DAY, createdBy]
    );
  const line = async (id: string) =>
    (await db().query('SELECT * FROM meal_plans WHERE id = $1', [id])).rows[0];
  const diary = async () => {
    const { rows } = await db().query(
      `SELECT (SELECT count(*)::int FROM food_entry_meals WHERE user_id = $1) AS meals,
              (SELECT count(*)::int FROM food_entries WHERE user_id = $1) AS foods`,
      [userId]
    );
    return rows[0] as { meals: number; foods: number };
  };
  return {
    userId,
    rice,
    fish,
    dinner,
    lunch,
    menu,
    seed,
    clear,
    remove,
    planMeal,
    planFood,
    olderEntry,
    line,
    diary,
  };
}

describe.runIf(RUN)('logging a planned line', () => {
  let db: pg.Client;
  const f = fixture(() => db);
  const log = (id: string) => logPlannerLine(f.userId, f.userId, id);
  const olderLog = (id: string, date: string | null = null) =>
    mealService.logMealPlanEntryToDiary(f.userId, id, date);

  /** Runs `body` while linking any of this person's lines runs `action`. */
  async function whileLinking(action: string, body: () => Promise<void>) {
    const name = `planner_test_${f.userId.replaceAll('-', '')}`;
    await db.query(
      `CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN ${action}; RETURN NEW; END $$`
    );
    await db.query(
      `CREATE TRIGGER ${name} BEFORE UPDATE OF logged_food_entry_id ON meal_plans
       FOR EACH ROW WHEN (NEW.user_id = '${f.userId}'
         AND num_nonnulls(NEW.logged_food_entry_id, NEW.logged_food_entry_meal_id) = 1)
       EXECUTE FUNCTION ${name}()`
    );
    try {
      await body();
    } finally {
      await db.query(`DROP FUNCTION ${name}() CASCADE`);
    }
  }

  /** The backend waiting for a lock, once there is one. */
  async function blockedBackend(): Promise<number> {
    for (let attempt = 0; attempt < 200; attempt++) {
      const { rows } = await db.query(
        `SELECT pid FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
      );
      if (rows[0]) return Number(rows[0].pid);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error('Nothing waited for a lock.');
  }

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    await f.seed();
  });
  beforeEach(f.clear);
  afterAll(async () => {
    await f.remove();
    await db.end();
    await endPool();
  });

  it.each([
    ['meal', f.planMeal, { meals: 1, foods: 2 }],
    ['food', f.planFood, { meals: 0, foods: 1 }],
  ])(
    'leaves no diary entry when linking a %s fails, and a retry logs it once',
    async (_kind, plan, logged) => {
      const id = await plan();
      await whileLinking("RAISE EXCEPTION 'link failed'", async () => {
        await expect(log(id)).rejects.toThrow('link failed');
        expect(await f.diary()).toEqual({ meals: 0, foods: 0 });
        await expect(olderLog(id)).rejects.toThrow('link failed');
        expect(await f.diary()).toEqual({ meals: 0, foods: 0 });
      });
      expect((await log(id)).logged).toBe(true);
      expect(await f.diary()).toEqual(logged);
      await expect(log(id)).rejects.toMatchObject({ code: 'ALREADY_LOGGED' });
      expect(await f.diary()).toEqual(logged);
    }
  );

  it('leaves no diary entry when the connection dies between the writes', async () => {
    const id = await f.planMeal();
    await whileLinking('PERFORM pg_advisory_xact_lock(4573)', async () => {
      await db.query('SELECT pg_advisory_lock(4573)');
      const attempt = expect(log(id)).rejects.toThrow();
      await db.query('SELECT pg_terminate_backend($1)', [
        await blockedBackend(),
      ]);
      await attempt;
      await db.query('SELECT pg_advisory_unlock(4573)');
    });
    expect(await f.diary()).toEqual({ meals: 0, foods: 0 });
    expect((await log(id)).logged).toBe(true);
    expect(await f.diary()).toEqual({ meals: 1, foods: 2 });
  });

  it.each([
    ['two planner requests', log, log],
    ['the planner and the older logger', log, olderLog],
    ['two older logger requests', olderLog, olderLog],
  ])('logs the line once for %s at the same time', async (_name, a, b) => {
    const id = await f.planMeal();
    // The first to reach the link waits there, so the two really overlap.
    await whileLinking('PERFORM pg_advisory_xact_lock(4573)', async () => {
      await db.query('SELECT pg_advisory_lock(4573)');
      const both = Promise.allSettled([a(id), b(id)]);
      await blockedBackend();
      await db.query('SELECT pg_advisory_unlock(4573)');
      for (const result of await both) {
        if (result.status === 'rejected') {
          expect(result.reason).toMatchObject({ code: 'ALREADY_LOGGED' });
        }
      }
    });
    expect(await f.diary()).toEqual({ meals: 1, foods: 2 });
    expect((await f.line(id)).logged_food_entry_meal_id).not.toBeNull();
  });

  it.each([
    ['meal', f.planMeal, 'meal_id = $2', () => f.lunch],
    ['food', f.planFood, FOOD_TARGET, () => f.fish.food],
    ['serving', f.planFood, 'variant_id = $2', () => f.rice.larger],
    ['amount', f.planFood, 'quantity = $2', () => 90],
  ])(
    'logs nothing when the %s changes while the line is being logged',
    async (_name, plan, change, value) => {
      const id = await plan();
      const editor = ownerClient();
      await editor.connect();
      try {
        await editor.query('BEGIN');
        await editor.query(`UPDATE meal_plans SET ${change} WHERE id = $1`, [
          id,
          value(),
        ]);
        const attempt = expect(log(id)).rejects.toMatchObject({
          code: 'PLAN_CHANGED',
        });
        await blockedBackend();
        await editor.query('COMMIT');
        await attempt;
      } finally {
        await editor.end();
      }
      expect(await f.diary()).toEqual({ meals: 0, foods: 0 });
      expect(await f.line(id)).toMatchObject({
        logged_food_entry_id: null,
        logged_food_entry_meal_id: null,
      });
      expect((await log(id)).logged).toBe(true);
    }
  );

  it('knows a line the older logger logged, on its planned date only', async () => {
    const id = await f.planMeal();
    // Another date is not the planned one, so the line can still be logged.
    expect(await olderLog(id, '2026-12-05')).toHaveLength(2);
    expect((await f.line(id)).logged_food_entry_meal_id).toBeNull();
    const entries = await olderLog(id);
    // The older logger writes the whole recipe.
    expect(entries.map((e) => Number(e.quantity)).sort()).toEqual([200, 300]);
    await expect(log(id)).rejects.toMatchObject({ code: 'ALREADY_LOGGED' });
    expect(await olderLog(id)).toEqual([]);
    expect(await f.diary()).toEqual({ meals: 2, foods: 4 });
  });

  it('links an entry the older logger wrote before it stored the link', async () => {
    const meal = await f.planMeal();
    const first = await f.olderEntry(f.rice, 200);
    await f.olderEntry(f.fish, 300);
    await expect(log(meal)).rejects.toMatchObject({ code: 'ALREADY_LOGGED' });
    expect((await f.line(meal)).logged_food_entry_id).toBe(first.rows[0].id);

    const food = await f.planFood();
    await f.olderEntry(f.rice, 150);
    expect(await logPlannerDay(f.userId, f.userId, DAY)).toEqual({
      logged: 0,
      skipped: 1,
    });
    expect((await f.line(food)).logged_food_entry_id).not.toBeNull();
    expect(await f.diary()).toEqual({ meals: 0, foods: 3 });

    // One older entry stands for one line: the same food planned twice.
    const again = await f.planFood();
    expect((await log(again)).logged).toBe(true);
    expect(await f.diary()).toEqual({ meals: 0, foods: 4 });
  });

  it('does not take an entry logged by hand, or part of a meal, for the line', async () => {
    const food = await f.planFood();
    await f.olderEntry(f.rice, 150, f.userId);
    expect((await log(food)).logged).toBe(true);
    const meal = await f.planMeal();
    await f.olderEntry(f.rice, 200);
    expect((await log(meal)).logged).toBe(true);
    expect(await f.diary()).toEqual({ meals: 1, foods: 5 });
  });
});

describe.runIf(RUN)('logging a planned line with one connection', () => {
  const owner = useSingleClientPool();
  const f = fixture(() => owner);
  beforeAll(f.seed);
  beforeEach(f.clear);
  afterAll(f.remove);

  it('never needs a second connection, on success or failure', async () => {
    // A meal inside a meal, whose foods used to be read mid-transaction.
    const menu = await f.planMeal(f.menu);
    expect((await logPlannerLine(f.userId, f.userId, menu)).logged).toBe(true);
    await expect(
      logPlannerLine(f.userId, f.userId, menu)
    ).rejects.toMatchObject({ code: 'ALREADY_LOGGED' });
    const food = await f.planFood();
    expect((await logPlannerLine(f.userId, f.userId, food)).logged).toBe(true);
    const older = await f.planMeal(f.menu);
    expect(
      await mealService.logMealPlanEntryToDiary(f.userId, older, null)
    ).toHaveLength(2);
    expect(getPoolStats().waitingCount).toBe(0);
  });
});
