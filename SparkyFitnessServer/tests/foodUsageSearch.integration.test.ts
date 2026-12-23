/**
 * Usage-aware food search, duplicate finder and merge against real rows:
 * ordering by name match and the profile's own recent diary use, the usage
 * window, used_only, and what merge_foods repoints.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { addDays, todayInZone } from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import { searchFoodsWithUsage, type FoodUsageSort } from '../models/food.js';
import {
  findDuplicateFoods,
  mergeFoods,
  MergeFoodsError,
} from '../models/foodMerge.js';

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
const TODAY = todayInZone('UTC');
const WINDOW = { sinceDate: addDays(TODAY, -89), untilDate: TODAY };

describe.runIf(RUN)('food usage search and merge', () => {
  const db = ownerClient();
  const userId = randomUUID();
  const otherId = randomUUID();
  let mealTypeId: string;
  // A unique word keeps other tests' and seeded foods out of the matches.
  const word = `zq${randomUUID().slice(0, 6)}`;

  const addUser = (id: string) =>
    db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [id, `food-usage-${id}@example.test`]
    );
  const addFood = async (
    owner: string,
    name: string,
    extra: { brand?: string; barcode?: string; isPublic?: boolean } = {}
  ) =>
    (
      await db.query(
        `INSERT INTO public.foods (user_id, name, brand, barcode, is_custom, shared_with_public)
         VALUES ($1, $2, $3, $4, true, $5) RETURNING id`,
        [
          owner,
          name,
          extra.brand ?? null,
          extra.barcode ?? null,
          extra.isPublic ?? false,
        ]
      )
    ).rows[0].id as string;
  const addVariant = async (foodId: string, calories: number) =>
    (
      await db.query(
        `INSERT INTO public.food_variants (food_id, serving_size, serving_unit, calories, protein, carbs, fat, is_default)
         VALUES ($1, 100, 'g', $2, 1, 2, 3, true) RETURNING id`,
        [foodId, calories]
      )
    ).rows[0].id as string;
  const log = async (owner: string, foodId: string, daysAgo: number, n = 1) => {
    for (let i = 0; i < n; i++) {
      await db.query(
        `INSERT INTO public.food_entries
           (user_id, food_id, meal_type_id, entry_date, food_name, quantity, unit,
            serving_size, serving_unit, calories, protein, carbs, fat)
         VALUES ($1, $2, $3, $4, 'Logged name', 100, 'g', 100, 'g', 50, 1, 2, 3)`,
        [owner, foodId, mealTypeId, addDays(TODAY, -daysAgo)]
      );
    }
  };

  const addFoodTag = async (owner: string, foodId: string, variantId: string) =>
    (
      await db.query(
        `INSERT INTO public.action_tags (user_id, tag_code, label, action)
         VALUES ($1, $2, 'Snack', $3) RETURNING id`,
        [
          owner,
          randomUUID().replace(/-/g, ''),
          {
            type: 'food',
            food_id: foodId,
            variant_id: variantId,
            quantity: 1,
            unit: 'g',
            meal: 'auto',
          },
        ]
      )
    ).rows[0].id as string;

  const cleanUp = async () => {
    for (const id of [userId, otherId]) {
      await db.query('DELETE FROM public.food_entries WHERE user_id = $1', [
        id,
      ]);
      await db.query('DELETE FROM public.food_favorites WHERE user_id = $1', [
        id,
      ]);
      await db.query('DELETE FROM public.meals WHERE user_id = $1', [id]);
      await db.query('DELETE FROM public.foods WHERE user_id = $1', [id]);
      await db.query('DELETE FROM public."user" WHERE id = $1', [id]);
    }
  };

  beforeAll(async () => {
    await db.connect();
    mealTypeId = (
      await db.query(
        'SELECT id FROM public.meal_types WHERE user_id IS NULL ORDER BY sort_order LIMIT 1'
      )
    ).rows[0].id;
    await addUser(userId);
    await addUser(otherId);
  });

  afterAll(async () => {
    await cleanUp().catch(() => {});
    await db.end().catch(() => {});
    await endPool();
  });

  describe('searchFoodsWithUsage', () => {
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      ids.exactUnused = await addFood(userId, word); // tier 0, logged only long ago / by someone else
      ids.exactUsed = await addFood(userId, word); // tier 0, logged 2x
      ids.prefixUsed = await addFood(userId, `${word} Bread`); // tier 1, logged 5x
      ids.prefixUnused = await addFood(userId, `${word}brot`); // tier 1
      ids.substringUsed = await addFood(userId, `Frozen x${word}s`); // tier 3, logged 20x
      await log(userId, ids.exactUnused, 100); // outside the 90-day window
      await log(otherId, ids.exactUnused, 1, 4); // another account's entries
      await log(userId, ids.exactUsed, 3, 2);
      await log(userId, ids.prefixUsed, 10, 4);
      await log(userId, ids.prefixUsed, 1);
      await log(userId, ids.substringUsed, 5, 20);
    });

    const search = (
      sort: FoodUsageSort,
      opts: { usedOnly?: boolean; term?: string | null } = {}
    ) =>
      searchFoodsWithUsage(userId, {
        searchTerm: opts.term === undefined ? word : opts.term,
        ...WINDOW,
        sort,
        usedOnly: opts.usedOnly ?? false,
        limit: 50,
        offset: 0,
      });

    it('auto: close matches the user logs most first, then the rest', async () => {
      const result = await search('auto');
      expect(result.rows.map((r) => r.id)).toEqual([
        ids.prefixUsed,
        ids.exactUsed,
        ids.exactUnused,
        ids.prefixUnused,
        ids.substringUsed,
      ]);
      expect(result.totalCount).toBe(5);
      expect(result.usedCount).toBe(3);
    });

    it('counts only this profile inside the window', async () => {
      const result = await search('auto');
      const byId = new Map(result.rows.map((r) => [r.id, r]));
      expect(byId.get(ids.exactUnused)).toMatchObject({
        times_used: 0,
        last_used: null,
      });
      expect(byId.get(ids.prefixUsed)).toMatchObject({
        times_used: 5,
        last_used: addDays(TODAY, -1),
      });
    });

    it('browses every food without a search term', async () => {
      const own = new Set(Object.values(ids));
      const browse = async (sort: FoodUsageSort) =>
        (await search(sort, { term: null })).rows.filter((r) => own.has(r.id));

      expect((await browse('auto')).slice(0, 3).map((r) => r.id)).toEqual([
        ids.substringUsed,
        ids.prefixUsed,
        ids.exactUsed,
      ]);
      const names = (await browse('name')).map((r) => r.name.toLowerCase());
      expect(names).toHaveLength(5);
      expect(names).toEqual([...names].sort());
    });

    it('returns what the health score is computed from', async () => {
      await db.query(
        `UPDATE public.foods SET fruit_veg_legume_percent = 40,
           provider_nutriscore_grade = 'b', nutri_score_category = 'general'
         WHERE id = $1`,
        [ids.exactUnused]
      );
      const result = await search('auto');
      const row = result.rows.find((r) => r.id === ids.exactUnused);
      expect(Number(row?.fruit_veg_legume_percent)).toBe(40);
      expect(row).toMatchObject({
        provider_nutriscore_grade: 'b',
        nutri_score_category: 'general',
      });
    });

    it('relevance keeps the name-only order', async () => {
      const result = await search('relevance');
      const order = result.rows.map((r) => r.id);
      expect(new Set(order.slice(0, 2))).toEqual(
        new Set([ids.exactUnused, ids.exactUsed])
      );
      expect(order.slice(2)).toEqual([
        ids.prefixUsed,
        ids.prefixUnused,
        ids.substringUsed,
      ]);
    });

    it('most_used and recent order by usage alone', async () => {
      expect((await search('most_used')).rows.map((r) => r.id)).toEqual([
        ids.substringUsed,
        ids.prefixUsed,
        ids.exactUsed,
        ids.exactUnused,
        ids.prefixUnused,
      ]);
      expect(
        (await search('recent')).rows.slice(0, 3).map((r) => r.id)
      ).toEqual([ids.prefixUsed, ids.exactUsed, ids.substringUsed]);
    });

    it('used_only keeps only foods logged in the window, in rows and counts', async () => {
      const result = await search('auto', { usedOnly: true });
      expect(result.rows.map((r) => r.id)).toEqual([
        ids.prefixUsed,
        ids.exactUsed,
        ids.substringUsed,
      ]);
      expect(result.totalCount).toBe(3);
      expect(result.usedCount).toBe(3);
    });

    it('lists the most logged foods without a search term', async () => {
      const result = await search('most_used', { usedOnly: true, term: null });
      expect(result.rows.map((r) => r.id)).toEqual([
        ids.substringUsed,
        ids.prefixUsed,
        ids.exactUsed,
      ]);
    });

    it('sorts by name with a search term', async () => {
      const result = await search('name');
      expect(result.rows.map((r) => r.name)).toEqual(
        [...result.rows.map((r) => r.name)].sort((x, y) =>
          x < y ? -1 : x > y ? 1 : 0
        )
      );
      expect(result.totalCount).toBe(5);
    });

    it('pages with limit and offset', async () => {
      const page = await searchFoodsWithUsage(userId, {
        searchTerm: word,
        ...WINDOW,
        sort: 'auto',
        usedOnly: false,
        limit: 2,
        offset: 2,
      });
      expect(page.rows.map((r) => r.id)).toEqual([
        ids.exactUnused,
        ids.prefixUnused,
      ]);
      expect(page.totalCount).toBe(5);
    });
  });

  describe('searchFoodsWithUsage with exactName', () => {
    const term = `${word}x`;
    let plain: string;
    let upper: string;

    beforeAll(async () => {
      // More substring matches than the old 500-row name window.
      await db.query(
        `INSERT INTO public.foods (user_id, name, is_custom, shared_with_public)
         SELECT $1, $2 || ' filler ' || n, true, false
         FROM generate_series(1, 520) n`,
        [userId, term]
      );
      plain = await addFood(userId, term);
      upper = await addFood(userId, term.toUpperCase());
      await log(userId, upper, 2, 3);
    });

    const exact = (usedOnly = false) =>
      searchFoodsWithUsage(userId, {
        searchTerm: term,
        exactName: true,
        ...WINDOW,
        sort: 'auto',
        usedOnly,
        limit: 10,
        offset: 0,
      });

    it('matches only equal names, ignoring case, ordered by usage', async () => {
      const result = await exact();
      expect(result.rows.map((r) => r.id)).toEqual([upper, plain]);
      expect(result.totalCount).toBe(2);
      expect(result.usedCount).toBe(1);
      expect(result.rows[0].times_used).toBe(3);
    });

    it('matches nothing for a blank name', async () => {
      // Editing a food can save an empty name; a blank search must not hit it.
      await addFood(userId, '');
      const result = await searchFoodsWithUsage(userId, {
        searchTerm: '   ',
        exactName: true,
        ...WINDOW,
        sort: 'auto',
        usedOnly: false,
        limit: 10,
        offset: 0,
      });
      expect(result.rows).toEqual([]);
      expect(result.totalCount).toBe(0);
    });

    it('keeps only logged foods with usedOnly', async () => {
      const result = await exact(true);
      expect(result.rows.map((r) => r.id)).toEqual([upper]);
      expect(result.totalCount).toBe(1);
    });
  });

  describe('findDuplicateFoods', () => {
    it('groups own foods by name and brand, ignoring case and punctuation', async () => {
      const dupWord = `${word}dup`;
      const a = await addFood(userId, `${dupWord} Yogurt`, { brand: 'Fage' });
      const b = await addFood(userId, `${dupWord.toUpperCase()}-yogurt `, {
        brand: 'FAGE',
      });
      await addFood(userId, `${dupWord} Yogurt`); // no brand: its own group of one
      await addFood(otherId, `${dupWord} Yogurt`, { brand: 'Fage' }); // not this user's
      await addVariant(a, 97);
      await log(userId, b, 2, 3);

      const { rows, truncated } = await findDuplicateFoods(userId, dupWord);
      expect(truncated).toBe(false);
      expect(rows.map((r) => r.id)).toEqual([b, a]);
      expect(new Set(rows.map((r) => r.group_key)).size).toBe(1);
      expect(rows[0]).toMatchObject({ times_used: 3, calories: null });
      expect(rows[1]).toMatchObject({ times_used: 0, calories: 97 });

      // The filter picks groups: a copy spelled differently still shows.
      const spelled = await findDuplicateFoods(userId, `${dupWord} yogurt`);
      expect(spelled.rows.map((r) => r.id)).toEqual([b, a]);
      // Case, spaces and punctuation are ignored in the filter too, and the
      // brand may come first.
      const punct = await findDuplicateFoods(
        userId,
        `${dupWord.toUpperCase()}-Yogurt!`
      );
      expect(punct.rows.map((r) => r.id)).toEqual([b, a]);
      const branded = await findDuplicateFoods(userId, `fage ${dupWord}`);
      expect(branded.rows.map((r) => r.id)).toEqual([b, a]);
      const none = await findDuplicateFoods(userId, `${dupWord} kefir`);
      expect(none.rows).toEqual([]);
      const punctOnly = await findDuplicateFoods(userId, ' -!% ');
      expect(punctOnly.rows).toEqual([]);
    });

    it('cuts the list at whole groups', async () => {
      const cutWord = `${word}cut`;
      for (const name of ['Apple', 'Apple', 'Pear', 'Pear']) {
        await addFood(userId, `${cutWord} ${name}`);
      }
      const all = await findDuplicateFoods(userId, cutWord, 4);
      expect(all).toMatchObject({ truncated: false });
      expect(all.rows).toHaveLength(4);
      const cut = await findDuplicateFoods(userId, cutWord, 3);
      expect(cut.truncated).toBe(true);
      expect(cut.rows.map((r) => r.name)).toEqual([
        `${cutWord} Apple`,
        `${cutWord} Apple`,
      ]);
    });
  });

  describe('mergeFoods', () => {
    it('says the foods are busy when another transaction holds them', async () => {
      const keep = await addFood(userId, `${word} Busy`);
      const remove = await addFood(userId, `${word} busy`);
      const holder = ownerClient();
      await holder.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(
          'SELECT 1 FROM public.foods WHERE id = $1 FOR UPDATE',
          [remove]
        );
        await expect(mergeFoods(userId, keep, [remove])).rejects.toMatchObject({
          code: 'BUSY',
        });
      } finally {
        await holder.query('ROLLBACK').catch(() => {});
        await holder.end().catch(() => {});
      }
      // Nothing was merged.
      const left = await db.query(
        'SELECT id FROM public.foods WHERE id = ANY($1::uuid[])',
        [[keep, remove]]
      );
      expect(left.rowCount).toBe(2);
    }, 15000);

    it('moves variants and references to the kept food and deletes the rest', async () => {
      const keep = await addFood(userId, `${word} Oats`);
      const keepVariant = await addVariant(keep, 380);
      const r1 = await addFood(userId, `${word} oats`, {
        barcode: '12345678',
      });
      const r1Variant = await addVariant(r1, 370);
      const r2 = await addFood(userId, `${word} OATS`);
      await log(userId, r1, 1, 2);
      await log(userId, r2, 1);
      await db.query(
        'INSERT INTO public.food_favorites (user_id, food_id) VALUES ($1, $2), ($1, $3), ($1, $4)',
        [userId, keep, r1, r2]
      );
      const mealId = (
        await db.query(
          "INSERT INTO public.meals (user_id, name) VALUES ($1, 'Breakfast bowl') RETURNING id",
          [userId]
        )
      ).rows[0].id;
      await db.query(
        `INSERT INTO public.meal_foods (meal_id, food_id, variant_id, quantity, unit)
         VALUES ($1, $2, $3, 50, 'g')`,
        [mealId, r1, r1Variant]
      );
      // A meal item with no serving set uses its food's default one.
      await db.query(
        `INSERT INTO public.meal_foods (meal_id, food_id, quantity, unit)
         VALUES ($1, $2, 1, 'serving')`,
        [mealId, r1]
      );
      const containerId = (
        await db.query(
          `INSERT INTO public.user_water_containers (user_id, name, volume, unit, linked_food_id)
           VALUES ($1, 'Oat drink', 250, 'ml', $2) RETURNING id`,
          [userId, r1]
        )
      ).rows[0].id;
      // A food action tag, its id stored in upper case.
      const tagId = await addFoodTag(userId, r1.toUpperCase(), r1Variant);

      // Upper-case ids are valid UUIDs too.
      const result = await mergeFoods(userId, keep.toUpperCase(), [
        r1,
        r2.toUpperCase(),
        r1,
        keep,
      ]);

      expect(result).toMatchObject({
        removed_food_ids: [r1, r2],
        moved_variants: 1,
        moved_diary_entries: 3,
        moved_meal_items: 2,
        moved_favorites: 0,
        moved_action_tags: 1,
        barcode_copied: true,
      });
      const foods = await db.query(
        'SELECT id, barcode FROM public.foods WHERE id = ANY($1::uuid[])',
        [[keep, r1, r2]]
      );
      expect(foods.rows).toEqual([{ id: keep, barcode: '12345678' }]);
      const variants = await db.query(
        'SELECT id, is_default FROM public.food_variants WHERE food_id = $1 ORDER BY is_default DESC',
        [keep]
      );
      expect(variants.rows).toEqual([
        { id: keepVariant, is_default: true },
        { id: r1Variant, is_default: false },
      ]);
      const entries = await db.query(
        'SELECT variant_id FROM public.food_entries WHERE food_id = $1 ORDER BY variant_id',
        [keep]
      );
      // Entries logged without a serving keep r1's; r2 had none to pin.
      expect(entries.rows).toEqual([
        { variant_id: r1Variant },
        { variant_id: r1Variant },
        { variant_id: null },
      ]);
      const mealFoods = await db.query(
        'SELECT food_id, variant_id FROM public.meal_foods WHERE meal_id = $1',
        [mealId]
      );
      // Both keep r1's serving, not the kept food's default.
      expect(mealFoods.rows).toEqual([
        { food_id: keep, variant_id: r1Variant },
        { food_id: keep, variant_id: r1Variant },
      ]);
      const container = await db.query(
        'SELECT linked_food_id, linked_variant_id FROM public.user_water_containers WHERE id = $1',
        [containerId]
      );
      expect(container.rows).toEqual([
        { linked_food_id: keep, linked_variant_id: r1Variant },
      ]);
      const favorites = await db.query(
        'SELECT food_id FROM public.food_favorites WHERE user_id = $1 AND food_id IS NOT NULL',
        [userId]
      );
      expect(favorites.rows).toEqual([{ food_id: keep }]);
      // The tag names the kept food and the serving that moved to it.
      const tag = await db.query(
        'SELECT action FROM public.action_tags WHERE id = $1',
        [tagId]
      );
      expect(tag.rows[0].action).toMatchObject({
        type: 'food',
        food_id: keep,
        variant_id: r1Variant,
        quantity: 1,
      });
    });

    it('refuses, changing nothing, when another account uses a removed food', async () => {
      const keep = await addFood(userId, `${word} Rice`);
      const logged = await addFood(userId, `${word} rice`);
      const starred = await addFood(userId, `${word} RICE`);
      const free = await addFood(userId, `${word} Rice.`);
      const tagged = await addFood(userId, `${word} rice!`);
      const taggedVariant = await addVariant(tagged, 130);
      await log(userId, logged, 1);
      await addFoodTag(otherId, tagged, taggedVariant); // on their own tag
      await log(otherId, logged, 1); // logged in their own diary
      await db.query(
        'INSERT INTO public.food_favorites (user_id, food_id) VALUES ($1, $2)',
        [otherId, starred]
      );

      const error = await mergeFoods(userId, keep, [
        logged,
        starred,
        tagged,
        free,
      ]).catch((e) => e);
      expect(error).toBeInstanceOf(MergeFoodsError);
      expect(error.code).toBe('FORBIDDEN');
      expect(error.message).toContain(
        [logged, starred, tagged].sort().join(', ')
      );
      expect(error.message).not.toContain(free);
      expect(error.message).not.toContain('delete_food');

      // Nothing changed, for either account.
      const left = await db.query(
        'SELECT id FROM public.foods WHERE id = ANY($1::uuid[])',
        [[keep, logged, starred, tagged, free]]
      );
      expect(left.rowCount).toBe(5);
      const entries = await db.query(
        'SELECT user_id FROM public.food_entries WHERE food_id = $1',
        [logged]
      );
      expect(entries.rowCount).toBe(2);

      // The foods no one else uses still merge.
      const merged = await mergeFoods(userId, keep, [free]);
      expect(merged.removed_food_ids).toEqual([free]);
    });

    it("answers the other-accounts check only for the current profile's foods", async () => {
      const mine = await addFood(userId, `${word} Beans`);
      const theirs = await addFood(otherId, `${word} beans`);
      await log(otherId, mine, 1);
      await log(userId, theirs, 1);
      const ask = async (asUser: string) => {
        await db.query('BEGIN');
        try {
          await db.query("SELECT set_config('app.user_id', $1, true)", [
            asUser,
          ]);
          return (
            await db.query(
              'SELECT food_id FROM public.foods_used_by_other_accounts($1::uuid[]) AS food_id',
              [[mine, theirs]]
            )
          ).rows.map((r: { food_id: string }) => r.food_id);
        } finally {
          await db.query('ROLLBACK');
        }
      };
      // Each account learns only about its own food, never the other's.
      expect(await ask(userId)).toEqual([mine]);
      expect(await ask(otherId)).toEqual([theirs]);
      expect(await ask(randomUUID())).toEqual([]);
    });

    it('repoints every table that references foods or food_variants', async () => {
      // A new reference to foods must be repointed (or knowingly left to its
      // ON DELETE rule) by mergeFoods, or a merge silently loses its rows.
      const handled = new Set([
        'food_entries.food_id',
        'food_variants.food_id',
        'meal_foods.food_id',
        'meal_plans.food_id',
        'meal_plan_template_assignments.food_id',
        'recipe_food_mappings.food_id',
        'user_water_containers.linked_food_id',
        'food_favorites.food_id',
        'shopping_list_items.food_id',
        // Pending Open Food Facts contribution of the removed food: dropped.
        'openfoodfacts_sync_queue.food_id',
        // Variant ids survive the merge, so these stay valid.
        'meal_foods.variant_id',
        'meal_plans.variant_id',
        'meal_plan_template_assignments.variant_id',
        'recipe_food_mappings.variant_id',
        'user_water_containers.linked_variant_id',
      ]);
      const refs = await db.query(
        `SELECT c.conrelid::regclass::text || '.' || a.attname AS ref
         FROM pg_constraint c
         JOIN pg_attribute a
           ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
         WHERE c.contype = 'f'
           AND c.confrelid IN ('public.foods'::regclass, 'public.food_variants'::regclass)`
      );
      const unhandled = refs.rows
        .map((r: { ref: string }) => r.ref.replace(/^public\./, ''))
        .filter((ref: string) => !handled.has(ref));
      expect(unhandled).toEqual([]);
    });

    it('gives a kept food without a default serving the moved one', async () => {
      const keep = await addFood(userId, `${word} Tea`);
      const r1 = await addFood(userId, `${word} tea`);
      const moved = await addVariant(r1, 2);
      await mergeFoods(userId, keep, [r1]);
      const variants = await db.query(
        'SELECT id, is_default FROM public.food_variants WHERE food_id = $1',
        [keep]
      );
      expect(variants.rows).toEqual([{ id: moved, is_default: true }]);
    });

    it("promotes a removed food's default serving, not a newer side serving", async () => {
      const keep = await addFood(userId, `${word} Bread`);
      const r1 = await addFood(userId, `${word} bread`);
      const r1Default = await addVariant(r1, 250);
      const side = (
        await db.query(
          `INSERT INTO public.food_variants (food_id, serving_size, serving_unit, calories, is_default)
           VALUES ($1, 1, 'slice', 80, false) RETURNING id`,
          [r1]
        )
      ).rows[0].id;
      await mergeFoods(userId, keep, [r1]);
      const variants = await db.query(
        'SELECT id, is_default FROM public.food_variants WHERE food_id = $1 ORDER BY is_default DESC',
        [keep]
      );
      expect(variants.rows).toEqual([
        { id: r1Default, is_default: true },
        { id: side, is_default: false },
      ]);
    });

    it('moves a favorite the account did not have on the kept food', async () => {
      const keep = await addFood(userId, `${word} Rice`);
      const r1 = await addFood(userId, `${word} rice`);
      await db.query(
        'INSERT INTO public.food_favorites (user_id, food_id) VALUES ($1, $2)',
        [userId, r1]
      );
      const result = await mergeFoods(userId, keep, [r1]);
      expect(result.moved_favorites).toBe(1);
      const favorites = await db.query(
        'SELECT food_id FROM public.food_favorites WHERE user_id = $1 AND food_id = ANY($2::uuid[])',
        [userId, [keep, r1]]
      );
      expect(favorites.rows).toEqual([{ food_id: keep }]);
    });

    it("refuses another account's, public or missing foods and changes nothing", async () => {
      const keep = await addFood(userId, `${word} Milk`);
      const mine = await addFood(userId, `${word} milk`);
      const theirs = await addFood(otherId, `${word} milk`);
      const shared = await addFood(userId, `${word} MILK`, { isPublic: true });
      await log(userId, mine, 1);

      const attempt = async (remove: string[]) => {
        try {
          await mergeFoods(userId, keep, remove);
          return null;
        } catch (error) {
          return error as MergeFoodsError;
        }
      };
      expect((await attempt([mine, theirs]))?.code).toBe('NOT_FOUND');
      expect((await attempt([mine, shared]))?.code).toBe('FORBIDDEN');
      expect((await attempt([mine, randomUUID()]))?.code).toBe('NOT_FOUND');
      expect((await attempt([keep]))?.code).toBe('VALIDATION');

      const still = await db.query(
        'SELECT count(*)::int AS n FROM public.foods WHERE id = ANY($1::uuid[])',
        [[keep, mine, theirs, shared]]
      );
      expect(still.rows[0].n).toBe(4);
      const entry = await db.query(
        'SELECT food_id FROM public.food_entries WHERE user_id = $1 AND food_id = $2',
        [userId, mine]
      );
      expect(entry.rows).toHaveLength(1);
    });
  });
});
