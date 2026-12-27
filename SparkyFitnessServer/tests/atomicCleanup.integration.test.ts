import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { withClient } from '../db/clientScope.js';
import { withFixedActor } from '../db/poolManager.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import { createFoodEntriesFromTemplate } from '../models/foodTemplate.js';
import {
  deleteSleepEntry,
  deleteSleepStageEventsByEntryId,
} from '../models/sleepRepository.js';
import customNutrientService from '../services/customNutrientService.js';
import {
  hasTestDatabase,
  useSingleClientPool,
} from './helpers/singleClientPool.js';

describe.runIf(hasTestDatabase())(
  'atomic cleanup with one app connection',
  () => {
    const db = useSingleClientPool();
    const owner = randomUUID();
    const delegate = randomUUID();
    const reader = randomUUID();
    const users = [owner, delegate, reader];

    beforeAll(async () => {
      for (const id of users) {
        await db.query(
          'INSERT INTO "user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, id + '@example.test']
        );
      }
      await db.query(
        `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
       VALUES ($1, $2, $3, '{"can_manage_checkin":true,"can_manage_diary":true,"can_view_food_library":true}', true, 'active'),
              ($1, $4, $5, '{"can_view_reports":true}', true, 'active')`,
        [
          owner,
          delegate,
          delegate + '@example.test',
          reader,
          reader + '@example.test',
        ]
      );
    });

    afterAll(async () => {
      await db.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [users]);
    });

    async function identity(targetUserId: string, actorUserId: string) {
      const { rows } = await withClient(
        { targetUserId, actorUserId },
        (client) =>
          client.query(`SELECT pg_backend_pid() AS pid, current_setting('app.user_id') AS target,
                       current_setting('app.authenticated_user_id') AS actor`)
      );
      expect(rows[0]).toEqual({
        pid: expect.any(Number),
        target: targetUserId,
        actor: actorUserId,
      });
      return rows[0].pid;
    }

    // Fail the last write in PostgreSQL, after the earlier rows have changed.
    // A checkout timeout from a nested helper must not count as this failure.
    async function failWrite(
      event:
        | 'DELETE ON sleep_entries'
        | 'INSERT ON food_entries'
        | 'UPDATE ON user_goals',
      operation: () => Promise<unknown>
    ) {
      const name = 'fail_cleanup_' + randomUUID().replaceAll('-', '');
      const row = event.startsWith('DELETE') ? 'OLD' : 'NEW';
      await db.query(`
      CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'late cleanup failure'; END;
      $$;
      CREATE TRIGGER ${name} AFTER ${event}
        FOR EACH ROW WHEN (${row}.user_id = '${owner}') EXECUTE FUNCTION ${name}();
    `);
      try {
        await expect(operation()).rejects.toThrow('late cleanup failure');
      } finally {
        await db.query(`DROP FUNCTION ${name}() CASCADE`);
      }
    }

    it('keeps stages with a failed sleep delete, then cascades for a check-in delegate', async () => {
      const entry = randomUUID();
      await db.query(
        `INSERT INTO sleep_entries (id, user_id, entry_date, bedtime, wake_time, duration_in_seconds, source)
       VALUES ($1,$2,'2026-06-01','2026-06-01 01:00Z','2026-06-01 02:00Z',3600,'manual')`,
        [entry, owner]
      );
      const addStage = () =>
        db.query(
          `INSERT INTO sleep_entry_stages (entry_id, user_id, start_time, end_time, stage_type, duration_in_seconds)
       SELECT id, user_id, bedtime, wake_time, 'asleep', duration_in_seconds FROM sleep_entries WHERE id=$1`,
          [entry]
        );
      const counts = async () =>
        (
          await db.query(
            `SELECT (SELECT COUNT(*)::int FROM sleep_entries WHERE id=$1) AS entries,
              (SELECT COUNT(*)::int FROM sleep_entry_stages WHERE entry_id=$1) AS stages`,
            [entry]
          )
        ).rows[0];
      await addStage();
      const remove = () => deleteSleepEntry(owner, entry);
      const pid = await identity(owner, delegate);
      await expect(withFixedActor(reader, remove)).rejects.toThrow('not found');
      await failWrite('DELETE ON sleep_entries', () =>
        withFixedActor(delegate, remove)
      );
      expect(await counts()).toEqual({ entries: 1, stages: 1 });
      expect(await identity(reader, reader)).toBe(pid);
      await deleteSleepStageEventsByEntryId(owner, entry);
      expect(await counts()).toEqual({ entries: 1, stages: 0 });
      await addStage();
      await withFixedActor(delegate, remove);
      expect(await counts()).toEqual({ entries: 0, stages: 0 });
      expect(await identity(owner, owner)).toBe(pid);
    });

    it('rolls back failed generation and preserves breakfast insertion order when a delegate retries', async () => {
      const food = randomUUID();
      const variant = randomUUID();
      const breakfasts = ['Porridge', 'Bowl', 'Pudding'];
      const mealIds = breakfasts.map(() => randomUUID());
      const plan = randomUUID();
      const day = '2026-06-01';
      await db.query(
        "INSERT INTO foods (id, user_id, name) VALUES ($1,$2,'Rice')",
        [food, owner]
      );
      await db.query(
        "INSERT INTO food_variants (id, food_id, serving_size, serving_unit) VALUES ($1,$2,100,'g')",
        [variant, food]
      );
      await db.query(
        `INSERT INTO meal_plan_templates (id, user_id, plan_name, start_date, end_date)
       VALUES ($1,$2,'Plan',$3,$3)`,
        [plan, owner, day]
      );
      for (const [index, meal] of mealIds.entries()) {
        await db.query(
          'INSERT INTO meals (id, user_id, name) VALUES ($1,$2,$3)',
          [meal, owner, breakfasts[index]]
        );
        await db.query(
          `INSERT INTO meal_foods (meal_id, food_id, variant_id, quantity, unit, item_type)
           VALUES ($1,$2,$3,100,'g','food')`,
          [meal, food, variant]
        );
        await db.query(
          `INSERT INTO meal_plan_template_assignments (template_id, day_of_week, meal_type_id, item_type, meal_id, quantity, unit)
           SELECT $1, 1, id, 'meal', $2, 1, 'serving' FROM meal_types WHERE user_id IS NULL AND name='breakfast'`,
          [plan, meal]
        );
      }
      const generate = () => createFoodEntriesFromTemplate(plan, owner, day);
      const meals = async () =>
        (
          await db.query(
            `SELECT m.name, f.food_id, f.quantity::int AS quantity
       FROM food_entry_meals m FULL JOIN food_entries f ON f.food_entry_meal_id = m.id
       WHERE m.meal_template_id = ANY($1::uuid[]) OR f.meal_plan_template_id=$2
       ORDER BY m.created_at`,
            [mealIds, plan]
          )
        ).rows;
      await expect(withFixedActor(reader, generate)).rejects.toThrow(
        'access denied'
      );
      const pid = await identity(owner, owner);
      await failWrite('INSERT ON food_entries', generate);
      expect(await identity(reader, reader)).toBe(pid);
      expect(await meals()).toEqual([]);
      // Assignments have no stored position. Observe this retry's insert
      // sequence without replacing the real PostgreSQL writes.
      const insert = vi.spyOn(
        foodEntryMealRepository,
        'createFoodEntryMealWithClient'
      );
      let insertionOrder: string[];
      try {
        await withFixedActor(delegate, generate);
        insertionOrder = insert.mock.calls.map(([, meal]) => meal.name);
      } finally {
        insert.mockRestore();
      }
      expect(await identity(reader, reader)).toBe(pid);
      expect([...insertionOrder].sort()).toEqual([...breakfasts].sort());
      expect(await meals()).toEqual(
        insertionOrder.map((name) => ({ name, food_id: food, quantity: 100 }))
      );
      // Compare in PostgreSQL because JS Dates lose microseconds.
      const { rows } = await db.query(
        `SELECT count(DISTINCT created_at)::int AS stamps FROM food_entry_meals
         WHERE meal_template_id = ANY($1::uuid[])`,
        [mealIds]
      );
      expect(rows[0].stamps).toBe(breakfasts.length);
    });

    it('keeps display and goal preferences with the definition on a late error or a forbidden display change', async () => {
      const nutrient = randomUUID();
      await db.query(
        "INSERT INTO user_custom_nutrients (id, user_id, name, unit) VALUES ($1,$2,'Boron','mg')",
        [nutrient, owner]
      );
      await db.query(
        "INSERT INTO user_nutrient_goal_preferences (user_id, nutrient_key, goal_type) VALUES ($1,'Boron','minimum')",
        [owner]
      );
      await db.query(
        `INSERT INTO user_nutrient_display_preferences (user_id, view_group, platform, visible_nutrients)
       VALUES ($1,'goal','desktop','["protein","Boron","fat"]'), ($1,'goal','mobile',to_jsonb('["Boron"]'::text))`,
        [owner]
      );
      await db.query(
        `INSERT INTO user_goals (user_id, goal_date, custom_nutrients)
       VALUES ($1,'2000-01-01','{"Boron":1}'), ($1,'2099-01-01','{"Boron":2}')`,
        [owner]
      );
      const remove = () =>
        customNutrientService.deleteCustomNutrient(owner, nutrient);
      const stored = async () =>
        (
          await db.query(
            `SELECT EXISTS (SELECT 1 FROM user_custom_nutrients WHERE id=$2) AS definition,
              EXISTS (SELECT 1 FROM user_nutrient_goal_preferences WHERE user_id=$1 AND nutrient_key='Boron') AS direction,
              (SELECT jsonb_agg(visible_nutrients ORDER BY platform) FROM user_nutrient_display_preferences WHERE user_id=$1 AND view_group='goal') AS views,
              (SELECT jsonb_agg(custom_nutrients ORDER BY goal_date) FROM user_goals WHERE user_id=$1) AS goals`,
            [owner, nutrient]
          )
        ).rows[0];
      const before = await stored();
      await failWrite('UPDATE ON user_goals', remove);
      expect(await stored()).toEqual(before);
      await expect(withFixedActor(delegate, remove)).rejects.toMatchObject({
        code: '42501',
      });
      expect(await stored()).toEqual(before);
      expect(await remove()).toBe(true);
      expect(await stored()).toEqual({
        definition: false,
        direction: false,
        views: [['protein', 'fat'], []],
        goals: [{ Boron: 1 }, {}],
      });
      expect(await remove()).toBe(false);
    });
  }
);
