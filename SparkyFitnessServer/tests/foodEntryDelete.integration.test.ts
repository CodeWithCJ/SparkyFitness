import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withClient } from '../db/clientScope.js';
import { deleteDiaryEntries } from '../models/foodEntryDelete.js';
import * as hydration from '../models/measurementRepository.js';
import {
  hasTestDatabase,
  useSingleClientPool,
} from './helpers/singleClientPool.js';

describe.runIf(hasTestDatabase())('atomic diary selection deletion', () => {
  const db = useSingleClientPool();
  const user = randomUUID();
  const other = randomUUID();
  const food = randomUUID();
  const meal = randomUUID();
  const ingredient = randomUUID();
  const untouched = randomUUID();
  const day = '2026-12-23';
  const selection = {
    sourceDate: day,
    foodEntryIds: [food],
    loggedMealIds: [meal],
  };

  beforeEach(async () => {
    for (const id of [user, other]) {
      await db.query(
        'INSERT INTO "user" (id,email,email_verified) VALUES ($1,$2,true)',
        [id, id + '@example.test']
      );
    }
    const type = (
      await db.query("SELECT id FROM meal_types WHERE name='breakfast' LIMIT 1")
    ).rows[0].id;
    await db.query(
      `INSERT INTO food_entry_meals
       (id,user_id,entry_date,name,created_by_user_id,updated_by_user_id,meal_type_id,quantity,unit)
       VALUES ($1,$2,$3,'Shake',$2,$2,$4,1,'cup')`,
      [meal, user, day, type]
    );
    await db.query(
      `INSERT INTO food_entries (id,user_id,meal_type_id,entry_date,food_entry_meal_id,unit,quantity)
       VALUES ($1,$2,$3,$4,NULL,'cup',1), ($5,$2,$3,$4,$6,'cup',1), ($7,$2,$3,$4,NULL,'cup',1)`,
      [food, user, type, day, ingredient, meal, untouched]
    );
    await db.query(
      `INSERT INTO water_intake_entries (user_id,entry_date,water_ml,source,food_entry_id,food_entry_meal_id)
       VALUES ($1,$2,150,'manual',$3,NULL), ($1,$2,200,'manual',NULL,$4),
              ($1,$2,50,'manual',NULL,NULL)`,
      [user, day, food, meal]
    );
    await db.query(
      "INSERT INTO water_intake (user_id,entry_date,water_ml,source) VALUES ($1,$2,400,'manual')",
      [user, day]
    );
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await db.query('DELETE FROM "user" WHERE id IN ($1,$2)', [user, other]);
  });

  async function diary() {
    const { rows } = await db.query(
      `SELECT (SELECT count(*)::int FROM food_entries WHERE user_id=$1) AS foods,
        (SELECT count(*)::int FROM food_entry_meals WHERE user_id=$1) AS meals,
        (SELECT count(*)::int FROM water_intake_entries WHERE user_id=$1) AS drinks,
        (SELECT water_ml::int FROM water_intake WHERE user_id=$1) AS total`,
      [user]
    );
    return rows[0];
  }

  const original = { foods: 3, meals: 1, drinks: 3, total: 400 };
  const removed = { foods: 1, meals: 0, drinks: 1, total: 50 };

  it('deletes the selection and its drinks, leaving unrelated entries alone', async () => {
    await deleteDiaryEntries(user, user, selection);
    expect(await diary()).toEqual(removed);
    expect(
      (await db.query('SELECT id FROM food_entries WHERE user_id=$1', [user]))
        .rows
    ).toEqual([{ id: untouched }]);
    await expect(
      deleteDiaryEntries(user, user, selection)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual(removed);
  });

  it('can delete a standalone food and a logged meal independently', async () => {
    await deleteDiaryEntries(user, user, { ...selection, loggedMealIds: [] });
    expect(await diary()).toEqual({
      foods: 2,
      meals: 1,
      drinks: 2,
      total: 250,
    });
    await deleteDiaryEntries(user, user, { ...selection, foodEntryIds: [] });
    expect(await diary()).toEqual(removed);
  });

  it('rejects a mixed selection containing a food from a different diary', async () => {
    await db.query('UPDATE food_entries SET user_id=$1 WHERE id=$2', [
      other,
      untouched,
    ]);
    await expect(
      deleteDiaryEntries(user, user, {
        ...selection,
        foodEntryIds: [food, untouched],
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual({ ...original, foods: 2 });
    expect(
      (
        await db.query('SELECT user_id FROM food_entries WHERE id=$1', [
          untouched,
        ])
      ).rows
    ).toEqual([{ user_id: other }]);
  });

  it.each([
    { foodEntryIds: [food, randomUUID()] },
    { loggedMealIds: [meal, randomUUID()] },
    { foodEntryIds: [ingredient] },
    { sourceDate: '2026-12-22' },
  ])('rejects the entire stale or invalid selection (%o)', async (invalid) => {
    await expect(
      deleteDiaryEntries(user, user, { ...selection, ...invalid })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual(original);
  });

  it('refuses to cascade into a different diary day', async () => {
    await db.query(
      "UPDATE food_entries SET entry_date='2026-12-24' WHERE id=$1",
      [ingredient]
    );
    await expect(
      deleteDiaryEntries(user, user, selection)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual(original);
  });

  it('aborts if a drink changes day while waiting for the water lock', async () => {
    const lock = hydration.lockWaterAggregates;
    vi.spyOn(hydration, 'lockWaterAggregates').mockImplementationOnce(
      async (...args) => {
        await db.query(
          'UPDATE water_intake_entries SET entry_date = entry_date + 1 WHERE food_entry_id = $1',
          [food]
        );
        await lock(...args);
      }
    );
    await expect(
      deleteDiaryEntries(user, user, selection)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual(original);
  });

  it('rolls back food, meal, ingredient, linked drinks and totals after a late failure', async () => {
    const recompute = hydration.recomputeWaterAggregate;
    vi.spyOn(hydration, 'recomputeWaterAggregate').mockImplementationOnce(
      async (...args) => {
        await recompute(...args);
        throw new Error('late failure');
      }
    );
    await expect(deleteDiaryEntries(user, user, selection)).rejects.toThrow(
      'late failure'
    );
    expect(await diary()).toEqual(original);
  });

  it('respects delegate access and changes actor and target on the same connection', async () => {
    const identity = (id: string) =>
      withClient(
        { targetUserId: id, actorUserId: id },
        async (client) =>
          (
            await client.query(
              "SELECT pg_backend_pid() AS pid, current_setting('app.user_id') AS target, current_setting('app.authenticated_user_id') AS actor"
            )
          ).rows[0]
      );
    const before = await identity(user);
    expect(before).toMatchObject({ target: user, actor: user });
    await db.query(
      `INSERT INTO family_access (owner_user_id,family_user_id,family_email,access_permissions,is_active,status)
       VALUES ($1,$2,$3,'{"can_view_reports":true}',true,'active')`,
      [user, other, other + '@example.test']
    );
    await expect(
      deleteDiaryEntries(user, other, selection)
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(await diary()).toEqual(original);
    expect(await identity(other)).toEqual({
      pid: before.pid,
      target: other,
      actor: other,
    });
    await db.query(
      'UPDATE family_access SET access_permissions=$3 WHERE owner_user_id=$1 AND family_user_id=$2',
      [user, other, { can_manage_diary: true }]
    );
    await deleteDiaryEntries(user, other, selection);
    expect(await diary()).toEqual(removed);
    expect(
      (
        await db.query(
          'SELECT updated_by_user_id FROM water_intake WHERE user_id=$1',
          [user]
        )
      ).rows[0].updated_by_user_id
    ).toBe(other);
    expect(await identity(user)).toEqual(before);
  });
});
