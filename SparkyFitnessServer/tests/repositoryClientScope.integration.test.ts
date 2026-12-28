import { randomUUID } from 'node:crypto';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import * as poolManager from '../db/poolManager.js';
import { withClient } from '../db/clientScope.js';
import { getFoodDeletionImpact } from '../models/food.js';
import { getExerciseDeletionImpact } from '../models/exercise.js';
import { updateFoodEntry } from '../models/foodEntry.js';
import { getActivityDetailsByEntryOrPresetId } from '../models/activityDetailsRepository.js';
import {
  hasTestDatabase,
  useSingleClientPool,
} from './helpers/singleClientPool.js';

describe.runIf(hasTestDatabase())(
  'repository client ownership with one app connection',
  () => {
    const owner = randomUUID();
    const other = randomUUID();
    const diary = { can_manage_diary: true };
    const grants = [
      { id: other, permissions: diary },
      { id: randomUUID(), permissions: diary, active: false },
      { id: randomUUID(), permissions: diary, expired: true },
      { id: randomUUID(), permissions: { can_view_reports: true } },
      // Only JSON true should put a delegate in the preview.
      { id: randomUUID(), permissions: { can_manage_diary: 'invalid' } },
      { id: randomUUID(), permissions: { can_manage_diary: 'true' } },
      { id: randomUUID(), permissions: { can_manage_diary: 1 } },
      { id: randomUUID(), permissions: { can_manage_diary: null } },
      { id: randomUUID(), permissions: { diary: true } },
      {
        id: randomUUID(),
        permissions: { diary: true, can_manage_diary: false },
      },
    ];
    const users = [owner, ...grants.map(({ id }) => id)];
    const food = randomUUID();
    const exercise = randomUUID();
    const activity = randomUUID();
    const entry = randomUUID();
    const meal = randomUUID();
    const db = useSingleClientPool();

    async function addTag(userId: string, action: Record<string, unknown>) {
      await db.query(
        `INSERT INTO action_tags (user_id, tag_code, label, action)
         VALUES ($1, $2, 'Fixture', $3)`,
        [userId, randomUUID().replaceAll('-', ''), action]
      );
    }

    beforeAll(async () => {
      const system = poolManager.getRawOwnerPool();
      system.options.max = 1;
      system.options.connectionTimeoutMillis = 750;
      for (const id of users) {
        await db.query(
          'INSERT INTO "user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, id + '@example.test']
        );
      }
      for (const {
        id,
        permissions,
        active = true,
        expired = false,
      } of grants) {
        await db.query(
          `INSERT INTO family_access (owner_user_id, family_user_id, family_email, access_permissions, is_active, status, access_end_date)
           VALUES ($1, $2, $3, $4, $5, 'active', CASE WHEN $6 THEN now() - interval '1 day' END)`,
          [owner, id, id + '@example.test', permissions, active, expired]
        );
      }
      await db.query(
        "INSERT INTO foods (id, user_id, name, shared_with_public) VALUES ($1, $2, 'Rice', true)",
        [food, owner]
      );
      await db.query(
        "INSERT INTO meal_types (id, user_id, name, sort_order) VALUES ($1, $2, 'Fixture', 999)",
        [meal, owner]
      );
      await db.query(
        `INSERT INTO food_entries (id, user_id, meal_type_id, food_id, entry_date, quantity, unit, created_by_user_id)
         VALUES ($1, $2, $3, $4, '2026-10-01', 1, 'g', $2), (gen_random_uuid(), $5, $3, $4, '2026-10-02', 1, 'g', $5)`,
        [entry, owner, meal, food, other]
      );
      await db.query(
        "INSERT INTO exercises (id, user_id, name, source, shared_with_public) VALUES ($1, $2, 'Walk', 'manual', true)",
        [exercise, owner]
      );
      await db.query(
        `INSERT INTO exercise_entries (user_id, exercise_id, duration_minutes, calories_burned, entry_date, id)
         VALUES ($1, $2, 30, 100, '2026-10-01', $4), ($3, $2, 30, 100, '2026-10-02', gen_random_uuid())`,
        [owner, exercise, other, activity]
      );
      await db.query(
        `INSERT INTO exercise_entry_activity_details (exercise_entry_id, created_by_user_id, detail_type, provider_name, detail_data)
         VALUES ($1, $2, 'activity', 'manual', '{"steps":42}')`,
        [activity, owner]
      );
      await addTag(other, { type: 'food', food_id: food.toUpperCase() });
      await db.query(
        "INSERT INTO shopping_list_items (user_id, name, food_id) VALUES ($1, 'Rice', $2)",
        [other, food]
      );
      await db.query(
        `WITH meal AS (INSERT INTO meals (user_id, name) VALUES ($1, 'Fixture') RETURNING id)
         INSERT INTO meal_foods (meal_id, food_id, quantity, unit, item_type) SELECT id, $2, 1, 'g', 'food' FROM meal`,
        [owner, food]
      );
      await db.query(
        `WITH preset AS (INSERT INTO workout_presets (user_id, name) VALUES ($1, 'Fixture') RETURNING id)
         INSERT INTO workout_preset_exercises (workout_preset_id, exercise_id) SELECT id, $2 FROM preset`,
        [other, exercise]
      );
    });

    afterAll(async () => {
      await db.query('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [users]);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      const system = poolManager.getRawOwnerPool();
      expect(system.idleCount).toBe(system.totalCount);
      expect(system.waitingCount).toBe(0);
    });

    async function identity(targetUserId: string, actorUserId: string) {
      const { rows } = await withClient(
        { targetUserId, actorUserId },
        (client) =>
          client.query(
            "SELECT pg_backend_pid() AS pid, current_setting('app.user_id') AS target, current_setting('app.authenticated_user_id') AS actor"
          )
      );
      expect(rows[0]).toMatchObject({
        target: targetUserId,
        actor: actorUserId,
      });
      return rows[0].pid;
    }

    it.each([
      ['food', () => getFoodDeletionImpact(food, owner)],
      ['exercise', () => getExerciseDeletionImpact(exercise, owner)],
    ] as const)(
      'releases both pools after a failed %s impact checkout',
      async (_, impact) => {
        const pid = await identity(owner, other);
        const failure = new Error('database unavailable');
        vi.spyOn(poolManager, 'getClient').mockRejectedValueOnce(failure);
        await expect(impact()).rejects.toBe(failure);
        expect(await identity(other, owner)).toBe(pid);
        vi.spyOn(poolManager, 'getSystemClient').mockImplementationOnce(
          async () => {
            expect(poolManager.getPoolStats()).toMatchObject({
              idleCount: 1,
              waitingCount: 0,
            });
            throw failure;
          }
        );
        await expect(impact()).rejects.toBe(failure);
        expect(await identity(owner, other)).toBe(pid);
      }
    );

    it.each(['food', 'exercise'] as const)(
      'counts a new %s reference committed during application checkout',
      async (kind) => {
        const id = randomUUID();
        if (kind === 'food') {
          await db.query(
            "INSERT INTO foods (id, user_id, name, shared_with_public) VALUES ($1, $2, 'Apple', true)",
            [id, owner]
          );
        } else {
          await db.query(
            "INSERT INTO exercises (id, user_id, name, source, shared_with_public) VALUES ($1, $2, 'Run', 'manual', true)",
            [id, owner]
          );
        }

        // Hold the only slot until another account commits a reference.
        // A zero here would let the deletion service cascade into that row.
        const gate = await poolManager.getClient(owner);
        const addReference = async () => {
          try {
            await vi.waitFor(
              () => expect(poolManager.getPoolStats().waitingCount).toBe(1),
              { interval: 5, timeout: 500 }
            );
            if (kind === 'food') {
              await db.query(
                'INSERT INTO food_favorites (user_id, food_id) VALUES ($1, $2)',
                [other, id]
              );
            } else {
              await db.query(
                `WITH preset AS (INSERT INTO workout_presets (user_id, name) VALUES ($1, 'Race') RETURNING id)
                 INSERT INTO workout_preset_exercises (workout_preset_id, exercise_id) SELECT id, $2 FROM preset`,
                [other, id]
              );
            }
          } finally {
            gate.release();
          }
        };
        const [impact] = await Promise.all([
          kind === 'food'
            ? getFoodDeletionImpact(id, owner)
            : getExerciseDeletionImpact(id, owner),
          addReference(),
        ]);
        expect(impact.otherUserReferences).toBe(1);
      }
    );

    it('keeps other entries private and shows only active, unexpired diary managers to the owner', async () => {
      const sharing = { isPubliclyShared: true, familySharedUsers: [other] };
      const foodImpact = await getFoodDeletionImpact(food, owner);
      expect(foodImpact).toMatchObject({
        ...sharing,
        foodEntriesCount: 2,
        mealFoodsCount: 1,
        currentUserReferences: 2,
        otherUserReferences: 3,
        totalReferences: 5,
      });
      expect(foodImpact.foodEntries.map((row) => row.id)).toEqual([entry]);
      expect(await getExerciseDeletionImpact(exercise, owner)).toMatchObject({
        ...sharing,
        exerciseEntriesCount: 2,
        workoutPresetsCount: 1,
        currentUserReferences: 1,
        otherUserReferences: 2,
        totalReferences: 3,
      });
      const publicItem = { isPubliclyShared: true, familySharedUsers: [] };
      expect(await getFoodDeletionImpact(food, other)).toMatchObject(
        publicItem
      );
      expect(await getExerciseDeletionImpact(exercise, other)).toMatchObject(
        publicItem
      );
    });

    it('counts only another account’s food tags for the requested food', async () => {
      const taggedFood = randomUUID();
      await db.query(
        "INSERT INTO foods (id, user_id, name, shared_with_public) VALUES ($1, $2, 'Pear', true)",
        [taggedFood, owner]
      );
      await addTag(owner, { type: 'food', food_id: taggedFood });
      // A non-food action can still contain a stale food_id in its JSON.
      await addTag(other, {
        type: 'water',
        food_id: taggedFood,
        container_id: 1,
        drinks: 1,
      });
      // The other account also has a food tag for Rice from beforeAll.
      const before = await getFoodDeletionImpact(taggedFood, owner);
      expect(before.otherUserReferences).toBe(0);

      await addTag(other, { type: 'food', food_id: taggedFood.toUpperCase() });
      const after = await getFoodDeletionImpact(taggedFood, owner);
      expect(after.otherUserReferences).toBe(1);
    });

    it('keeps the preview limit separate for the caller and other accounts', async () => {
      const busyFood = randomUUID();
      await db.query(
        "INSERT INTO foods (id, user_id, name) VALUES ($1, $2, 'Oats')",
        [busyFood, owner]
      );
      await db.query(
        `INSERT INTO food_entries (user_id, meal_type_id, food_id, entry_date, quantity, unit, created_by_user_id)
         SELECT id, $2, $3, date '2026-01-01' + n, 1, 'g', id
         FROM unnest($1::uuid[]) AS users(id) CROSS JOIN generate_series(1, 51) AS days(n)`,
        [[owner, other], meal, busyFood]
      );
      const impact = await getFoodDeletionImpact(busyFood, owner);
      expect(impact.foodEntries).toHaveLength(50);
      expect(impact).toMatchObject({
        foodEntriesCount: 100,
        currentUserReferences: 50,
        otherUserReferences: 50,
      });
    });

    it.each([false, true])(
      'releases a failed meal name lookup (parent sync %s)',
      async (sync) => {
        const pid = await identity(owner, other);
        const checkout = vi.spyOn(poolManager, 'getClient');
        // PostgreSQL rejects a zero byte in a text parameter.
        await expect(
          updateFoodEntry(
            entry,
            owner,
            other,
            { meal_type: 'a\0b' },
            undefined,
            sync ? { entryTime: '11:00' } : undefined
          )
        ).rejects.toMatchObject({ code: '22021' });
        expect(checkout).toHaveBeenCalledWith(owner, other);
        expect(await identity(other, owner)).toBe(pid);
      }
    );

    it('scopes activity details to their creator', async () => {
      expect(
        await getActivityDetailsByEntryOrPresetId(owner, activity)
      ).toMatchObject([{ detail_data: { steps: 42 } }]);
      expect(
        await getActivityDetailsByEntryOrPresetId(other, activity)
      ).toEqual([]);
      expect(
        await getActivityDetailsByEntryOrPresetId(owner, null, randomUUID())
      ).toEqual([]);
    });

    it('propagates activity checkout failures and preserves the cause of query failures', async () => {
      const pid = await identity(owner, other);
      const failure = new Error('checkout failed');
      vi.spyOn(poolManager, 'getClient').mockRejectedValueOnce(failure);
      await expect(
        getActivityDetailsByEntryOrPresetId(owner, activity)
      ).rejects.toBe(failure);
      await expect(
        getActivityDetailsByEntryOrPresetId(owner, 'invalid-uuid')
      ).rejects.toMatchObject({
        message: expect.stringContaining('Failed to get activity details'),
        cause: { code: '22P02' },
      });
      expect(await identity(other, owner)).toBe(pid);
    });

    it.each([
      [null, null, 'Either entryId or presetEntryId must be provided.'],
      [
        randomUUID(),
        randomUUID(),
        'Cannot query activity details by both entryId and presetEntryId simultaneously.',
      ],
    ] as const)(
      'rejects invalid activity IDs before checkout (%s, %s)',
      async (id, preset, message) => {
        const pid = await identity(owner, other);
        const checkout = vi.spyOn(poolManager, 'getClient');
        await expect(
          getActivityDetailsByEntryOrPresetId(owner, id, preset)
        ).rejects.toThrow(message);
        expect(checkout).not.toHaveBeenCalled();
        expect(await identity(other, owner)).toBe(pid);
      }
    );
  }
);
