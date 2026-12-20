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

const { getClient, getSystemClient } = await import('../db/poolManager.js');
const { createFood } = await import('../models/food.js');
const { createFoodEntry } = await import('../models/foodEntry.js');
const { localizeMealImages } = await import('../models/mealRepository.js');
const { default: foodEntryMeals } =
  await import('../models/foodEntryMealRepository.js');
const {
  holdImageSnapshotSource,
  lockImageSnapshotSource,
  refreshCopiedMealImages,
} = await import('../models/diaryImageSnapshotLock.js');
const { waitForBackgroundWork } = await import('../utils/shutdownHooks.js');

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
        logging.release();
      }
      await waitForBackgroundWork();

      expect(await imagesOf('foods', food.id)).toEqual(local);
      expect(await imagesOf('food_entries', entryId)).toEqual(local);
    });

    it('an entry logged during the food save reads the saved copy', async () => {
      const local = ['/uploads/foods/x/pie_87654321.png'];
      const { foodId, variantId } = await newFood();

      const saving = await pool.connect();
      let logged: Promise<{ images: unknown }>;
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
            food_id: foodId,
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
        saving.release();
      }

      expect((await logged).images).toEqual(local);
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
        await other.query('ROLLBACK');
        other.release();
      }
    });

    it('the meal save waits for a meal being logged and then moves it', async () => {
      const local = ['/uploads/meals/x/curry_12345678.png'];
      const mealId = await newMeal();

      const logging = await pool.connect();
      let loggedId: string;
      let saved: Promise<unknown>;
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
        logging.release();
      }

      expect(await saved).toEqual(local);
      expect(await imagesOf('meals', mealId)).toEqual(local);
      expect(await imagesOf('food_entry_meals', loggedId)).toEqual(local);
    });

    it('a meal logged during the meal save reads the saved copy', async () => {
      const local = ['/uploads/meals/x/curry_87654321.png'];
      const mealId = await newMeal();

      const saving = await pool.connect();
      let logged: Promise<{ images: unknown }>;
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
        saving.release();
      }

      expect((await logged).images).toEqual(local);
    });

    describe('a meal copied in a snapshot older than the save', () => {
      const local = ['/uploads/meals/x/curry_11111111.png'];

      async function copiedRow(mealId: string, images: unknown) {
        const row = await pool.query<{ id: string }>(
          `INSERT INTO food_entry_meals
             (user_id, meal_template_id, meal_type_id, entry_date, name,
              quantity, unit, created_by_user_id, updated_by_user_id, images)
           VALUES ($1, $2, $3, '2026-12-03', 'Curry', 1, 'serving', $1, $1,
                   $4::jsonb)
           RETURNING id`,
          [owner, mealId, type, JSON.stringify(images)]
        );
        return row.rows[0]!.id;
      }

      it('waits for a save in progress and then takes the saved copy', async () => {
        const mealId = await newMeal();
        const copyId = await copiedRow(mealId, [ROUTE_PATH]);

        const saving = await pool.connect();
        const copying = await pool.connect();
        try {
          await saving.query('BEGIN');
          await lockImageSnapshotSource(saving, 'meal', mealId);
          await saving.query(
            'UPDATE meals SET images = $1::jsonb WHERE id = $2',
            [JSON.stringify(local), mealId]
          );
          const refreshed = refreshCopiedMealImages(copying, [
            {
              id: copyId,
              mealTemplateId: mealId,
              images: JSON.stringify([ROUTE_PATH]),
            },
          ]);
          await waitForBlockedAdvisoryLock();
          await saving.query('COMMIT');
          await refreshed;
        } finally {
          saving.release();
          copying.release();
        }

        expect(await imagesOf('food_entry_meals', copyId)).toEqual(local);
      });

      it('takes a copy saved before it ran, and leaves a changed row alone', async () => {
        const mealId = await newMeal();
        await pool.query('UPDATE meals SET images = $1::jsonb WHERE id = $2', [
          JSON.stringify(local),
          mealId,
        ]);
        const stale = await copiedRow(mealId, [ROUTE_PATH]);
        // A photo set on the copied entry since the copy is never replaced.
        const ownPhoto = ['/uploads/food_entry_meals/y/mine.png'];
        const changed = await copiedRow(mealId, ownPhoto);

        const client = await pool.connect();
        try {
          await refreshCopiedMealImages(client, [
            {
              id: stale,
              mealTemplateId: mealId,
              images: JSON.stringify([ROUTE_PATH]),
            },
            {
              id: changed,
              mealTemplateId: mealId,
              images: JSON.stringify([ROUTE_PATH]),
            },
          ]);
        } finally {
          client.release();
        }

        expect(await imagesOf('food_entry_meals', stale)).toEqual(local);
        expect(await imagesOf('food_entry_meals', changed)).toEqual(ownPhoto);
      });

      it('keeps the route path while the template has no copy of its own yet', async () => {
        const mealId = await newMeal();
        const copyId = await copiedRow(mealId, [ROUTE_PATH]);
        const client = await pool.connect();
        try {
          await refreshCopiedMealImages(client, [
            {
              id: copyId,
              mealTemplateId: mealId,
              images: JSON.stringify([ROUTE_PATH]),
            },
          ]);
        } finally {
          client.release();
        }
        expect(await imagesOf('food_entry_meals', copyId)).toEqual([
          ROUTE_PATH,
        ]);
      });
    });
  }
);
