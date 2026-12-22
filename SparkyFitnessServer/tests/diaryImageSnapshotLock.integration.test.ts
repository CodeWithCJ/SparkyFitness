/**
 * Saving a self-hosted recipe picture (#4031) moves the diary rows that still
 * hold the pre-download value to the local copy. A diary write in flight at the
 * same time must not commit the old value after that move, so both sides meet
 * on one advisory lock per food or meal (models/diaryImageSnapshotLock.ts).
 * These tests run the real writers on separate connections and check both
 * orders: the save waits for a diary write already under way, and a diary
 * write that starts during the save reads what the save stored.
 *
 * Skipped unless a test database is configured.
 */

import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ localizeImages: vi.fn() }));

vi.mock('../db/poolManager.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../db/poolManager.js')>()),
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/imageLocalizer.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/imageLocalizer.js')>()),
  localizeImages: m.localizeImages,
}));

// Saved copies live in a scratch uploads folder: the save checks they are
// still on disk, and the cleanup of a dropped picture deletes them.
const UPLOADS = path.join(os.tmpdir(), `sparky-pics-int-${process.pid}`);
const priorUploadsDir = process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;
process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = UPLOADS;

const { getClient, getSystemClient } = await import('../db/poolManager.js');
const { createFood } = await import('../models/food.js');
const { createFoodEntry, copyReviewedFoodEntriesFromUser } =
  await import('../models/foodEntry.js');
const { foodEntryCopyFingerprint } = await import('@workspace/shared');
// The two-person tests run under the real row-level security, as the app role.
const realPools = await vi.importActual<typeof import('../db/poolManager.js')>(
  '../db/poolManager.js'
);
const { localizeMealImages } = await import('../models/mealRepository.js');
const { updateFoodEntriesSnapshot } = await import('../models/foodMisc.js');
const { default: foodEntryMeals } =
  await import('../models/foodEntryMealRepository.js');
const {
  holdImageSnapshotSource,
  lockImageSnapshotSource,
  holdImageSnapshotSourcesAcrossTransaction,
} = await import('../models/diaryImageSnapshotLock.js');
const { waitForBackgroundWork } = await import('../utils/shutdownHooks.js');
const { removeOrphanedImages } = await import('../middleware/imageUpload.js');

if (priorUploadsDir === undefined) {
  delete process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY;
} else {
  process.env.SPARKY_FITNESS_CUSTOM_UPLOADS_DIRECTORY = priorUploadsDir;
}

/** Writes a saved copy and returns its stored path. */
async function savedCopy(relative: string): Promise<string> {
  const absolute = path.join(UPLOADS, relative);
  await fsp.mkdir(path.dirname(absolute), { recursive: true });
  await fsp.writeFile(absolute, 'img');
  return `/uploads/${relative}`;
}

const onDisk = (stored: string) =>
  fsp
    .access(path.join(UPLOADS, stored.slice('/uploads/'.length)))
    .then(() => true)
    .catch(() => false);

const env = process.env;
const configured =
  env.SKIP_RLS_MATRIX !== '1' &&
  !!env.SPARKY_FITNESS_DB_HOST &&
  !!env.SPARKY_FITNESS_DB_NAME &&
  !!env.SPARKY_FITNESS_DB_USER;

const ROUTE_PATH = `/api/v2/food-provider-images/${randomUUID()}?src=%2Fmedia%2Fpie.png&sig=${'A'.repeat(43)}`;

describe.runIf(configured)(
  'diary pictures while a recipe picture is saved',
  () => {
    const owner = randomUUID();
    const type = randomUUID();
    let pool: pg.Pool;
    let schema: string;

    beforeEach(async () => {
      vi.clearAllMocks();
      m.localizeImages.mockResolvedValue(null);
      // The copies the lock tests hand to the save.
      await Promise.all(
        [
          'foods/x/pie_12345678.png',
          'meals/x/curry_12345678.png',
          'meals/x/curry_11111111.png',
        ].map(savedCopy)
      );
      // Separate sessions need shared fixtures: a private schema per test, with
      // the real tables' columns, defaults and indexes but no triggers.
      schema = 'pics_' + randomUUID().replaceAll('-', '');
      pool = new pg.Pool({
        host: env.SPARKY_FITNESS_DB_HOST,
        port: Number(env.SPARKY_FITNESS_DB_PORT) || 5432,
        database: env.SPARKY_FITNESS_DB_NAME,
        user: env.SPARKY_FITNESS_DB_USER,
        password: env.SPARKY_FITNESS_DB_PASSWORD,
        max: 6,
        application_name: schema,
        connectionTimeoutMillis: 2000,
        options: '-c search_path=' + schema,
      });
      vi.mocked(getClient).mockImplementation(() => pool.connect());
      vi.mocked(getSystemClient).mockImplementation(() => pool.connect());
      await pool.query(`CREATE SCHEMA ${schema}`);
      await pool.query(`
      CREATE TABLE foods (LIKE public.foods INCLUDING ALL);
      CREATE TABLE food_variants (LIKE public.food_variants INCLUDING ALL);
      CREATE TABLE food_entries (LIKE public.food_entries INCLUDING ALL);
      CREATE TABLE meal_types (LIKE public.meal_types INCLUDING ALL);
      CREATE TABLE meals (LIKE public.meals INCLUDING ALL);
      CREATE TABLE food_entry_meals (LIKE public.food_entry_meals INCLUDING ALL);
    `);
      await pool.query(
        "INSERT INTO meal_types (id, name, sort_order) VALUES ($1, 'Dinner', 1)",
        [type]
      );
    });

    afterEach(async () => {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await pool.end();
        await fsp.rm(UPLOADS, { recursive: true, force: true });
      }
    });

    /** Resolves once a lock request of this test's sessions is waiting. */
    async function waitForBlockedAdvisoryLock() {
      // Stays under vitest's 5 s test timeout, so a missing lock fails cleanly.
      for (let attempt = 0; attempt < 60; attempt++) {
        const waiting = await pool.query(
          `SELECT 1 FROM pg_locks l
         JOIN pg_stat_activity a ON a.pid = l.pid
         WHERE l.locktype = 'advisory' AND NOT l.granted
           AND a.application_name = $1`,
          [schema]
        );
        if (waiting.rows.length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('Nothing waited for the picture lock.');
    }

    async function newFood() {
      const food = (await createFood({
        name: 'Pie',
        user_id: owner,
        images: [ROUTE_PATH],
        serving_size: 1,
        serving_unit: 'serving',
      } as Parameters<typeof createFood>[0])) as { id: string };
      // createFood's own background save is a no-op here (no localized copy).
      await waitForBackgroundWork();
      const variant = await pool.query<{ id: string }>(
        'SELECT id FROM food_variants WHERE food_id = $1',
        [food.id]
      );
      return { foodId: food.id, variantId: variant.rows[0]!.id };
    }

    async function newMeal() {
      const mealId = randomUUID();
      await pool.query(
        "INSERT INTO meals (id, user_id, name, images) VALUES ($1, $2, 'Curry', $3::jsonb)",
        [mealId, owner, JSON.stringify([ROUTE_PATH])]
      );
      return mealId;
    }

    const imagesOf = async (table: string, id: string) =>
      (await pool.query(`SELECT images FROM ${table} WHERE id = $1`, [id]))
        .rows[0]?.images;

    /**
     * Ends a test's own connections whatever happened: an open transaction is
     * rolled back and session locks are freed before the client goes back to
     * the pool (pg does neither on release), which also unblocks any writer
     * still waiting on them; those writers are then awaited, so afterEach
     * never drops the schema under a running query.
     */
    async function finish(
      clients: pg.PoolClient[],
      pending: Array<Promise<unknown> | undefined> = []
    ) {
      for (const client of clients) {
        await client.query('ROLLBACK').catch(() => {});
        await client.query('SELECT pg_advisory_unlock_all()').catch(() => {});
        client.release();
      }
      await Promise.allSettled(pending.filter(Boolean));
    }

    it('the food save waits for an entry being logged and then moves it', async () => {
      const local = ['/uploads/foods/x/pie_12345678.png'];
      let finishDownload: (value: string[]) => void = () => {};
      m.localizeImages.mockReturnValueOnce(
        new Promise<string[]>((resolve) => {
          finishDownload = resolve;
        })
      );
      // The save runs in the background and is still downloading.
      const food = (await createFood({
        name: 'Pie',
        user_id: owner,
        images: [ROUTE_PATH],
        serving_size: 1,
        serving_unit: 'serving',
      } as Parameters<typeof createFood>[0])) as { id: string };

      // An entry is being logged from the food: it holds the lock and has
      // copied the route path, but has not committed yet.
      const logging = await pool.connect();
      let entryId: string;
      try {
        await logging.query('BEGIN');
        await holdImageSnapshotSource(logging, 'food', food.id);
        entryId = (
          await logging.query<{ id: string }>(
            `INSERT INTO food_entries
             (user_id, meal_type_id, entry_date, food_id, variant_id, unit,
              quantity, images)
           SELECT $1, $2, '2026-12-01', id, gen_random_uuid(), 'serving', 1,
                  images
           FROM foods WHERE id = $3
           RETURNING id`,
            [owner, type, food.id]
          )
        ).rows[0]!.id;

        finishDownload(local);
        await waitForBlockedAdvisoryLock();
        await logging.query('COMMIT');
      } finally {
        finishDownload([]);
        await finish([logging], [waitForBackgroundWork()]);
      }

      expect(await imagesOf('foods', food.id)).toEqual(local);
      expect(await imagesOf('food_entries', entryId)).toEqual(local);
    });

    it('an entry logged during the food save reads the saved copy', async () => {
      const local = ['/uploads/foods/x/pie_87654321.png'];
      const { foodId, variantId } = await newFood();

      const saving = await pool.connect();
      let logged: Promise<{ images: unknown }> | undefined;
      try {
        await saving.query('BEGIN');
        await lockImageSnapshotSource(saving, 'food', foodId);
        await saving.query(
          'UPDATE foods SET images = $1::jsonb WHERE id = $2',
          [JSON.stringify(local), foodId]
        );
        logged = createFoodEntry(
          {
            user_id: owner,
            // Upper case on purpose: the lock key must not depend on it.
            food_id: foodId.toUpperCase(),
            variant_id: variantId,
            meal_type_id: type,
            quantity: 1,
            unit: 'serving',
            entry_date: '2026-12-01',
          } as Parameters<typeof createFoodEntry>[0],
          owner
        ) as Promise<{ images: unknown }>;
        await waitForBlockedAdvisoryLock();
        await saving.query('COMMIT');
      } finally {
        await finish([saving], [logged]);
      }

      expect((await logged!).images).toEqual(local);
    });

    it('"Update past entries" during the food save writes the saved copy, not the old path', async () => {
      const local = ['/uploads/foods/x/pie_12345678.png'];
      const { foodId, variantId } = await newFood();
      const entry = (await createFoodEntry(
        {
          user_id: owner,
          food_id: foodId,
          variant_id: variantId,
          meal_type_id: type,
          quantity: 1,
          unit: 'serving',
          entry_date: '2026-12-01',
        } as Parameters<typeof createFoodEntry>[0],
        owner
      )) as { id: string };

      // The save holds the lock and has moved the food and the entry, but has
      // not committed. The refresh was handed the food as read before it.
      const saving = await pool.connect();
      let refresh: Promise<unknown> | undefined;
      try {
        await saving.query('BEGIN');
        await lockImageSnapshotSource(saving, 'food', foodId);
        await saving.query(
          'UPDATE foods SET images = $1::jsonb WHERE id = $2',
          [JSON.stringify(local), foodId]
        );
        await saving.query(
          'UPDATE food_entries SET images = $1::jsonb WHERE food_id = $2 AND images = $3::jsonb',
          [JSON.stringify(local), foodId, JSON.stringify([ROUTE_PATH])]
        );
        refresh = updateFoodEntriesSnapshot(
          owner,
          foodId,
          variantId,
          {
            food_name: 'Pie',
            serving_size: 1,
            serving_unit: 'serving',
            calories: 0,
            images: [ROUTE_PATH],
          } as Parameters<typeof updateFoodEntriesSnapshot>[3],
          true
        );
        await waitForBlockedAdvisoryLock();
        await saving.query('COMMIT');
      } finally {
        await finish([saving], [refresh]);
      }

      await refresh;
      expect(await imagesOf('food_entries', entry.id)).toEqual(local);
    });

    it('two entries logged at once do not wait for each other', async () => {
      const { foodId, variantId } = await newFood();
      const other = await pool.connect();
      try {
        await other.query('BEGIN');
        await holdImageSnapshotSource(other, 'food', foodId);
        const entry = (await createFoodEntry(
          {
            user_id: owner,
            food_id: foodId,
            variant_id: variantId,
            meal_type_id: type,
            quantity: 1,
            unit: 'serving',
            entry_date: '2026-12-02',
          } as Parameters<typeof createFoodEntry>[0],
          owner
        )) as { images: unknown };
        expect(entry.images).toEqual([ROUTE_PATH]);
      } finally {
        await finish([other]);
      }
    });

    it('the meal save waits for a meal being logged and then moves it', async () => {
      const local = ['/uploads/meals/x/curry_12345678.png'];
      const mealId = await newMeal();

      const logging = await pool.connect();
      let loggedId: string;
      let saved: Promise<unknown> | undefined;
      try {
        await logging.query('BEGIN');
        const row = (await foodEntryMeals.createFoodEntryMealWithClient(
          logging,
          {
            user_id: owner,
            meal_template_id: mealId,
            meal_type_id: type,
            entry_date: '2026-12-01',
            name: 'Curry',
            quantity: 1,
            unit: 'serving',
          } as Parameters<
            typeof foodEntryMeals.createFoodEntryMealWithClient
          >[1],
          owner
        )) as { id: string; images: unknown };
        expect(row.images).toEqual([ROUTE_PATH]);
        loggedId = row.id;

        m.localizeImages.mockResolvedValueOnce(local);
        saved = localizeMealImages(mealId, owner, [ROUTE_PATH]);
        await waitForBlockedAdvisoryLock();
        await logging.query('COMMIT');
      } finally {
        await finish([logging], [saved]);
      }

      expect(await saved!).toEqual(local);
      expect(await imagesOf('meals', mealId)).toEqual(local);
      expect(await imagesOf('food_entry_meals', loggedId)).toEqual(local);
    });

    it('a meal logged during the meal save reads the saved copy', async () => {
      const local = ['/uploads/meals/x/curry_87654321.png'];
      const mealId = await newMeal();

      const saving = await pool.connect();
      let logged: Promise<{ images: unknown }> | undefined;
      try {
        await saving.query('BEGIN');
        await lockImageSnapshotSource(saving, 'meal', mealId);
        await saving.query(
          'UPDATE meals SET images = $1::jsonb WHERE id = $2',
          [JSON.stringify(local), mealId]
        );
        logged = foodEntryMeals.createFoodEntryMeal(
          {
            user_id: owner,
            meal_template_id: mealId,
            meal_type_id: type,
            entry_date: '2026-12-01',
            name: 'Curry',
            quantity: 1,
            unit: 'serving',
          } as Parameters<typeof foodEntryMeals.createFoodEntryMeal>[0],
          owner
        ) as Promise<{ images: unknown }>;
        await waitForBlockedAdvisoryLock();
        await saving.query('COMMIT');
      } finally {
        await finish([saving], [logged]);
      }

      expect((await logged!).images).toEqual(local);
    });

    describe('a dropped picture cleaned up while the same file is saved again', () => {
      it('the cleanup waits for the food save and keeps the file it stored', async () => {
        const { foodId } = await newFood();
        // A download of the same bytes landed on the file name a removed
        // picture had; the save is writing it back now.
        const local = await savedCopy(`foods/${foodId}/pie_aaaaaaaa.png`);
        const saving = await pool.connect();
        let cleanup: Promise<void> | undefined;
        try {
          await saving.query('BEGIN');
          await lockImageSnapshotSource(saving, 'food', foodId);
          await saving.query(
            'UPDATE foods SET images = $1::jsonb WHERE id = $2',
            [JSON.stringify([local]), foodId]
          );
          cleanup = removeOrphanedImages([local], [], {
            domain: 'foods',
            entityId: foodId,
          });
          await waitForBlockedAdvisoryLock();
          await saving.query('COMMIT');
        } finally {
          await finish([saving], [cleanup]);
        }

        expect(await imagesOf('foods', foodId)).toEqual([local]);
        expect(await onDisk(local)).toBe(true);
      });

      it('the cleanup waits for the meal save and keeps the file it stored', async () => {
        const mealId = await newMeal();
        const local = await savedCopy(`meals/${mealId}/curry_aaaaaaaa.png`);
        const saving = await pool.connect();
        let cleanup: Promise<void> | undefined;
        try {
          await saving.query('BEGIN');
          await lockImageSnapshotSource(saving, 'meal', mealId);
          await saving.query(
            'UPDATE meals SET images = $1::jsonb WHERE id = $2',
            [JSON.stringify([local]), mealId]
          );
          cleanup = removeOrphanedImages([local], [], {
            domain: 'meals',
            entityId: mealId,
          });
          await waitForBlockedAdvisoryLock();
          await saving.query('COMMIT');
        } finally {
          await finish([saving], [cleanup]);
        }

        expect(await onDisk(local)).toBe(true);
      });

      it('still deletes the file once nothing shows it', async () => {
        const { foodId } = await newFood();
        const local = await savedCopy(`foods/${foodId}/pie_bbbbbbbb.png`);
        await removeOrphanedImages([local], [], {
          domain: 'foods',
          entityId: foodId,
        });
        expect(await onDisk(local)).toBe(false);
      });

      it('a save whose copy the cleanup removed first stores nothing', async () => {
        let finishDownload: (value: string[]) => void = () => {};
        m.localizeImages.mockReturnValueOnce(
          new Promise<string[]>((resolve) => {
            finishDownload = resolve;
          })
        );
        const food = (await createFood({
          name: 'Pie',
          user_id: owner,
          images: [ROUTE_PATH],
          serving_size: 1,
          serving_unit: 'serving',
        } as Parameters<typeof createFood>[0])) as { id: string };
        const variant = await pool.query<{ id: string }>(
          'SELECT id FROM food_variants WHERE food_id = $1',
          [food.id]
        );
        const entry = (await createFoodEntry(
          {
            user_id: owner,
            food_id: food.id,
            variant_id: variant.rows[0]!.id,
            meal_type_id: type,
            quantity: 1,
            unit: 'serving',
            entry_date: '2026-12-04',
          } as Parameters<typeof createFoodEntry>[0],
          owner
        )) as { id: string };

        // Downloaded, then deleted by the cleanup before the write-back.
        const local = await savedCopy(`foods/${food.id}/pie_cccccccc.png`);
        await fsp.rm(path.join(UPLOADS, local.slice('/uploads/'.length)));
        finishDownload([local]);
        await waitForBackgroundWork();

        expect(await imagesOf('foods', food.id)).toEqual([ROUTE_PATH]);
        expect(await imagesOf('food_entries', entry.id)).toEqual([ROUTE_PATH]);
      });
    });

    describe('a meal copied in a SERIALIZABLE transaction', () => {
      const local = ['/uploads/meals/x/curry_11111111.png'];

      /** What the reviewed family copy writes for one logged meal. */
      async function copyMeal(client: pg.PoolClient, mealId: string) {
        const row = await client.query<{ id: string; images: unknown }>(
          `INSERT INTO food_entry_meals
             (user_id, meal_template_id, meal_type_id, entry_date, name,
              quantity, unit, created_by_user_id, updated_by_user_id, images)
           VALUES ($1, $2, $3, '2026-12-03', 'Curry', 1, 'serving', $1, $1,
                   COALESCE((SELECT images FROM meals WHERE id = $2), '[]'::jsonb))
           RETURNING id, images`,
          [owner, mealId, type]
        );
        return row.rows[0]!;
      }

      it('the meal save waits for the copy and then moves it', async () => {
        const mealId = await newMeal();
        const copying = await pool.connect();
        let saved: Promise<unknown> | undefined;
        let copyId: string;
        try {
          const release = await holdImageSnapshotSourcesAcrossTransaction(
            copying,
            'meal',
            [mealId]
          );
          await copying.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
          const copied = await copyMeal(copying, mealId);
          expect(copied.images).toEqual([ROUTE_PATH]);
          copyId = copied.id;

          m.localizeImages.mockResolvedValueOnce(local);
          saved = localizeMealImages(mealId, owner, [ROUTE_PATH]);
          await waitForBlockedAdvisoryLock();
          await copying.query('COMMIT');
          await release();
        } finally {
          await finish([copying], [saved]);
        }

        expect(await saved!).toEqual(local);
        expect(await imagesOf('food_entry_meals', copyId)).toEqual(local);
      });

      it('a copy that starts during the save reads the saved copy', async () => {
        const mealId = await newMeal();
        const saving = await pool.connect();
        const copying = await pool.connect();
        let held: Promise<() => Promise<void>> | undefined;
        let copyId: string;
        try {
          await saving.query('BEGIN');
          await lockImageSnapshotSource(saving, 'meal', mealId);
          await saving.query(
            'UPDATE meals SET images = $1::jsonb WHERE id = $2',
            [JSON.stringify(local), mealId]
          );
          // Upper case on purpose: the lock key must not depend on it.
          held = holdImageSnapshotSourcesAcrossTransaction(copying, 'meal', [
            mealId.toUpperCase(),
          ]);
          await waitForBlockedAdvisoryLock();
          await saving.query('COMMIT');

          const release = await held;
          // The snapshot is made after the save committed.
          await copying.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
          const copied = await copyMeal(copying, mealId);
          copyId = copied.id;
          await copying.query('COMMIT');
          await release();
        } finally {
          await finish([saving, copying], [held]);
        }

        expect(await imagesOf('food_entry_meals', copyId)).toEqual(local);
      });

      it('releases every session lock it took', async () => {
        const first = await newMeal();
        const second = await newMeal();
        const copying = await pool.connect();
        try {
          const release = await holdImageSnapshotSourcesAcrossTransaction(
            copying,
            'meal',
            [first, second, first]
          );
          const heldNow = await copying.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()"
          );
          expect(heldNow.rows[0].n).toBe(2);
          await release();
          const afterRelease = await copying.query(
            "SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND pid = pg_backend_pid()"
          );
          expect(afterRelease.rows[0].n).toBe(0);
        } finally {
          await finish([copying]);
        }
      });
    });
  }
);

/** True when the app role row-level security runs as can be reached. */
async function rlsReachable(): Promise<boolean> {
  if (
    env.SKIP_RLS_MATRIX === '1' ||
    !env.SPARKY_FITNESS_APP_DB_USER ||
    !env.SPARKY_FITNESS_DB_HOST
  ) {
    return false;
  }
  const probe = new pg.Client({
    host: env.SPARKY_FITNESS_DB_HOST,
    port: Number(env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: env.SPARKY_FITNESS_DB_NAME,
    user: env.SPARKY_FITNESS_APP_DB_USER,
    password: env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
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

/**
 * B copies A's logged meal into B's own diary while A's recipe picture save is
 * still downloading, then the save stores a partly localized array. The save
 * runs as A, so it moves only diary rows A may edit: with a one-way family
 * grant (B manages A's diary, A has no access to B's) B's copy keeps the route
 * path, exactly as a row logged from a shared meal does; with a grant both
 * ways it moves too. Moving rows A cannot edit would mean writing another
 * person's diary outside row-level security.
 */
describe.runIf(await rlsReachable())(
  "a meal copied into another person's diary while its picture is saved",
  () => {
    const A = '00000000-0000-4000-b431-00000000000a';
    const B = '00000000-0000-4000-b431-00000000000b';
    const provider = randomUUID();
    const P1 = `/api/v2/food-provider-images/${provider}?src=%2Fmedia%2Fone.png&sig=${'A'.repeat(43)}`;
    const P2 = `/api/v2/food-provider-images/${provider}?src=%2Fmedia%2Ftwo.png&sig=${'B'.repeat(43)}`;
    let sys: pg.PoolClient;
    let mealTypeId: string;
    let mealId: string;
    let sourceMealId: string;
    let sourceEntryId: string;

    async function grant(
      owner: string,
      family: string,
      permissions: Record<string, boolean>
    ) {
      await sys.query(
        `INSERT INTO public.family_access
           (owner_user_id, family_user_id, family_email, access_permissions, is_active, status)
         VALUES ($1, $2, $3, $4::jsonb, true, 'active')`,
        [
          owner,
          family,
          `pics-${family}@example.test`,
          JSON.stringify(permissions),
        ]
      );
    }

    beforeEach(async () => {
      vi.clearAllMocks();
      vi.mocked(getClient).mockImplementation(realPools.getClient);
      vi.mocked(getSystemClient).mockImplementation(realPools.getSystemClient);
      sys = await realPools.getSystemClient();
      await sys.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
        [A, B],
      ]);
      for (const id of [A, B]) {
        await sys.query(
          'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
          [id, `pics-${id}@example.test`]
        );
      }
      // B may manage A's diary and see A's food library (so the copy takes the
      // template's pictures); A has no access to B's diary.
      await grant(A, B, {
        can_manage_diary: true,
        can_view_food_library: true,
      });
      const type = await sys.query<{ id: string }>(
        'SELECT id FROM public.meal_types WHERE user_id IS NULL ORDER BY sort_order LIMIT 1'
      );
      mealTypeId = type.rows[0]!.id;
      mealId = (
        await sys.query<{ id: string }>(
          `INSERT INTO public.meals (user_id, name, images)
           VALUES ($1, 'Curry', $2::jsonb) RETURNING id`,
          [A, JSON.stringify([P1, P2])]
        )
      ).rows[0]!.id;
      // A logged the meal; its pictures are the template's route paths.
      sourceMealId = (
        await sys.query<{ id: string }>(
          `INSERT INTO public.food_entry_meals
             (user_id, meal_template_id, meal_type_id, entry_date, name,
              quantity, unit, created_by_user_id, updated_by_user_id, images)
           VALUES ($1, $2, $3, '2026-12-05', 'Curry', 1, 'serving', $1, $1, $4::jsonb)
           RETURNING id`,
          [A, mealId, mealTypeId, JSON.stringify([P1, P2])]
        )
      ).rows[0]!.id;
      sourceEntryId = (
        await sys.query<{ id: string }>(
          `INSERT INTO public.food_entries
             (user_id, meal_type_id, entry_date, food_entry_meal_id, quantity,
              unit, food_name, serving_size, serving_unit, calories,
              created_by_user_id, updated_by_user_id)
           VALUES ($1, $2, '2026-12-05', $3, 1, 'serving', 'Curry', 1,
                   'serving', 450, $1, $1)
           RETURNING id`,
          [A, mealTypeId, sourceMealId]
        )
      ).rows[0]!.id;
    });

    afterEach(async () => {
      try {
        await sys.query(
          'DELETE FROM public."user" WHERE id = ANY($1::uuid[])',
          [[A, B]]
        );
        await fsp.rm(UPLOADS, { recursive: true, force: true });
      } finally {
        sys.release();
      }
    });

    /** B copies A's reviewed meal into B's own diary, as B. */
    async function copyAsB() {
      const reviewed = await sys.query(
        `SELECT id, food_id, meal_id, meal_type_id, quantity, unit, entry_time,
                variant_id, meal_plan_template_id, food_entry_meal_id, food_name,
                brand_name, serving_size, serving_unit, calories, protein, carbs,
                fat, saturated_fat, polyunsaturated_fat, monounsaturated_fat,
                trans_fat, cholesterol, sodium, potassium, dietary_fiber, sugars,
                vitamin_a, vitamin_c, calcium, iron, glycemic_index,
                custom_nutrients, notes, caffeine_mg, water_ml, alcohol_g,
                added_sugars
         FROM public.food_entries WHERE id = $1`,
        [sourceEntryId]
      );
      await copyReviewedFoodEntriesFromUser({
        targetUserId: B,
        actingUserId: B,
        sourceUserId: A,
        sourceDate: '2026-12-05',
        sourceMealTypeId: mealTypeId,
        targetDate: '2026-12-06',
        targetMealTypeId: mealTypeId,
        reviewedEntries: [
          {
            entryId: sourceEntryId,
            sourceFingerprint: foodEntryCopyFingerprint(reviewed.rows[0]),
          },
        ],
      });
      const copied = await sys.query<{ id: string; images: unknown }>(
        `SELECT id, images FROM public.food_entry_meals
         WHERE user_id = $1 AND meal_template_id = $2`,
        [B, mealId]
      );
      expect(copied.rows).toHaveLength(1);
      expect(copied.rows[0]!.images).toEqual([P1, P2]);
      return copied.rows[0]!.id;
    }

    /** A's save finishes: one picture saved, the other download failed. */
    async function saveAsA() {
      const local = await savedCopy(`meals/${mealId}/one_aaaaaaaa.png`);
      m.localizeImages.mockResolvedValueOnce([local, P2]);
      expect(await localizeMealImages(mealId, A, [P1, P2])).toEqual([
        local,
        P2,
      ]);
      return local;
    }

    const imagesOfRow = async (table: string, id: string) =>
      (
        await sys.query(`SELECT images FROM public.${table} WHERE id = $1`, [
          id,
        ])
      ).rows[0]?.images;

    it('keeps the route path on the copy when the saver cannot edit that diary', async () => {
      const copyId = await copyAsB();
      const local = await saveAsA();

      expect(await imagesOfRow('meals', mealId)).toEqual([local, P2]);
      expect(await imagesOfRow('food_entry_meals', sourceMealId)).toEqual([
        local,
        P2,
      ]);
      expect(await imagesOfRow('food_entry_meals', copyId)).toEqual([P1, P2]);
    });

    it('moves the copy too when the saver may manage that diary', async () => {
      await grant(B, A, { can_manage_diary: true });
      const copyId = await copyAsB();
      const local = await saveAsA();

      expect(await imagesOfRow('food_entry_meals', sourceMealId)).toEqual([
        local,
        P2,
      ]);
      expect(await imagesOfRow('food_entry_meals', copyId)).toEqual([
        local,
        P2,
      ]);
    });
  }
);
