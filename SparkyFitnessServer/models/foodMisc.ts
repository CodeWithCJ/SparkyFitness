import { getClient, getSystemClient } from '../db/poolManager.js';
import { holdImageSnapshotSource } from './diaryImageSnapshotLock.js';
import { FOOD_VARIANT_NUTRIENT_FIELDS } from '@workspace/shared';
import type { FoodVariantNutrientField } from '@workspace/shared';
import type { FoodEntrySnapshot } from '../types/nutrition.js';
import { convertEntryQuantity } from '../utils/foodEntryQuantityConversion.js';
import { normalizePortionUnit } from '../utils/foodPortionResolver.js';
import {
  doseScale,
  supplementScanWhere,
  supplementFixedAgg,
  supplementCountable,
  supplementFixedSubquery,
  supplementCustomUnion,
  supplementCustomTotals,
} from './supplementSql.js';
import { PREFERRED_DEFAULT_VARIANT_JOIN_SQL } from './providerGradeInvalidation.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

const DEFAULT_VARIANT_JSON_SQL = `
  json_build_object(
    'id', fv.id,
    'serving_size', fv.serving_size,
    'serving_unit', fv.serving_unit,
    'calories', fv.calories,
    'protein', fv.protein,
    'carbs', fv.carbs,
    'fat', fv.fat,
    'saturated_fat', fv.saturated_fat,
    'polyunsaturated_fat', fv.polyunsaturated_fat,
    'monounsaturated_fat', fv.monounsaturated_fat,
    'trans_fat', fv.trans_fat,
    'cholesterol', fv.cholesterol,
    'sodium', fv.sodium,
    'potassium', fv.potassium,
    'dietary_fiber', fv.dietary_fiber,
    'sugars', fv.sugars,
    'vitamin_a', fv.vitamin_a,
    'vitamin_c', fv.vitamin_c,
    'calcium', fv.calcium,
    'iron', fv.iron,
    'caffeine_mg', fv.caffeine_mg,
    'water_ml', fv.water_ml,
    'alcohol_g', fv.alcohol_g,
    'added_sugars', fv.added_sugars,
    'abv_percent', fv.abv_percent,
    'is_default', fv.is_default,
    'glycemic_index', fv.glycemic_index,
    'custom_nutrients', fv.custom_nutrients,
    'user_id', f.user_id,
    'source', fv.source,
    'ai_confidence', fv.ai_confidence
  ) AS default_variant
`;

async function getFoodDataProviderById(providerId: string) {
  const client = await getSystemClient(); // System-level operation
  try {
    const result = await client.query(
      'SELECT * FROM external_data_providers WHERE id = $1',
      [providerId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
async function getRecentFoods(
  userId: string,
  limit: number,
  mealType?: string | null
) {
  const client = await getClient(userId); // User-specific operation
  const queryParams: (string | number)[] = [userId];
  let mealTypeCondition = '';
  if (mealType) {
    queryParams.push(mealType);
    mealTypeCondition = `AND (LOWER(mt.name) = LOWER($${queryParams.length}) OR fe.meal_type_id::text = $${queryParams.length})`;
  }
  queryParams.push(limit);
  try {
    const result = await client.query(
      `WITH RecentFoodEntries AS (
        SELECT
          fe.food_id,
          MAX(fe.entry_date) AS last_used_date
        FROM food_entries fe
        LEFT JOIN meal_types mt ON fe.meal_type_id = mt.id 
        WHERE fe.user_id = $1 ${mealTypeCondition}
        GROUP BY fe.food_id
        ORDER BY last_used_date DESC
        LIMIT $${queryParams.length}
      )
      SELECT
        f.id,
        f.name,
        f.brand,
        f.barcode,
        f.is_custom,
        f.user_id,
        f.shared_with_public,
        f.provider_external_id,
        f.provider_type,
        f.provider_verified,
        f.images,
        f.fruit_veg_legume_percent,
        f.provider_nutriscore_grade,
        f.nutri_score_category,
        rfe.last_used_date,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      JOIN RecentFoodEntries rfe ON f.id = rfe.food_id
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE f.is_quick_food = FALSE
      ORDER BY rfe.last_used_date DESC`,
      queryParams
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getTopFoods(
  userId: string,
  limit: number,
  mealType?: string | null
) {
  const client = await getClient(userId); // User-specific operation
  const queryParams: (string | number)[] = [userId];
  let mealTypeCondition = '';
  if (mealType) {
    queryParams.push(mealType);
    mealTypeCondition = `AND (LOWER(mt.name) = LOWER($${queryParams.length}) OR fe.meal_type_id::text = $${queryParams.length})`;
  }
  queryParams.push(limit);
  try {
    const result = await client.query(
      `WITH TopFoodEntries AS (
        SELECT
          fe.food_id,
          COUNT(fe.food_id) AS usage_count
        FROM food_entries fe
        LEFT JOIN meal_types mt ON fe.meal_type_id = mt.id
        WHERE fe.user_id = $1 ${mealTypeCondition}
        GROUP BY fe.food_id
        ORDER BY usage_count DESC
        LIMIT $${queryParams.length}
      )
      SELECT
        f.id,
        f.name,
        f.brand,
        f.barcode,
        f.is_custom,
        f.user_id,
        f.shared_with_public,
        f.provider_external_id,
        f.provider_type,
        f.provider_verified,
        f.images,
        f.fruit_veg_legume_percent,
        f.provider_nutriscore_grade,
        f.nutri_score_category,
        tfe.usage_count,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      JOIN TopFoodEntries tfe ON f.id = tfe.food_id
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE f.is_quick_food = FALSE
      ORDER BY tfe.usage_count DESC`,
      queryParams
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getFavoriteFoods(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT
        f.id,
        f.name,
        f.brand,
        f.barcode,
        f.is_custom,
        f.user_id,
        f.shared_with_public,
        f.provider_external_id,
        f.provider_type,
        f.provider_verified,
        f.images,
        f.fruit_veg_legume_percent,
        f.provider_nutriscore_grade,
        f.nutri_score_category,
        ff.created_at AS favorited_at,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM food_favorites ff
      JOIN foods f ON f.id = ff.food_id
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE ff.user_id = $1
        AND ff.food_id IS NOT NULL
        AND f.is_quick_food = FALSE
      ORDER BY ff.created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function addFoodFavorite(userId: string, foodId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `INSERT INTO food_favorites (user_id, food_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, food_id) DO NOTHING`,
      [userId, foodId]
    );
  } finally {
    client.release();
  }
}
async function removeFoodFavorite(userId: string, foodId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `DELETE FROM food_favorites
       WHERE user_id = $1 AND food_id = $2`,
      [userId, foodId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}
/**
 * The supplement arm of a day's intake, on its own.
 *
 * `getDailyNutritionSummary` already folds these into its food totals, but the Diary
 * computes eaten calories and its macro totals separately (in JS, from food entries), so
 * it needs the supplement contribution as a distinct number: once to add into the totals,
 * and once to show as its own line, so what is displayed still reconciles against the
 * food rows the user can see.
 *
 * Fields are `FOOD_VARIANT_NUTRIENT_FIELDS`, the same list `reportRepository` applies
 * `supplementFixedSubquery` to for the range query and the same fixed fields the Diary's summary
 * card can render. This selected only the five macro fields until #2145, which is how a
 * supplement's calcium reached Reports but not the Diary card beside it. Returns zeros
 * rather than nulls on a day with no supplements, so callers can add unconditionally.
 *
 * Custom nutrients come back alongside them, aggregated by name. Most micronutrients are
 * custom: only six catalog entries have a fixed column, so magnesium, vitamin D, zinc and
 * the B vitamins reach the client through `custom_nutrients` or not at all. This endpoint
 * carried none of them until #2145; `getDailyNutritionSummary` already unions them into
 * its food totals, but the Diary does not call that.
 *
 * Unlike the callers that add a supplement total onto a food SUM, this one has no food arm
 * to correlate against, so the seventeen fields are summed in a single pass over the day's
 * doses rather than as seventeen scalar subqueries that each rescan the same rows. The
 * outer COALESCE is what the per-subquery COALESCE used to do: with no GROUP BY the inner
 * aggregate still yields exactly one row on a day with no doses, but a row of NULLs.
 */
async function getDailySupplementTotals(userId: string, date: string) {
  const client = await getClient(userId);
  try {
    const sums = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (field) => `${supplementFixedAgg(field, 'me')} AS ${field}`
    ).join(',\n          ');
    const selects = FOOD_VARIANT_NUTRIENT_FIELDS.map(
      (field) => `COALESCE(supplement_fixed.${field}, 0) AS ${field}`
    ).join(',\n        ');
    const result = await client.query(
      `SELECT
        ${selects},
        ${supplementCustomTotals('$1', '$2')} AS custom_nutrients
      FROM (
        SELECT
          ${sums}
        FROM medication_entries me
        WHERE ${supplementScanWhere('me', '$1', '$2')}
      ) supplement_fixed`,
      [userId, date]
    );
    const row = result.rows[0] ?? {};
    const customRow = (row.custom_nutrients ?? {}) as Record<string, unknown>;
    return {
      ...(Object.fromEntries(
        FOOD_VARIANT_NUTRIENT_FIELDS.map((field) => [
          field,
          Number(row[field]) || 0,
        ])
      ) as Record<FoodVariantNutrientField, number>),
      // A key whose every contribution failed `sf_try_numeric` sums to NULL and arrives as
      // JSON null, so these are coerced the same way the fixed columns are.
      custom_nutrients: Object.fromEntries(
        Object.entries(customRow).map(([name, value]) => [
          name,
          Number(value) || 0,
        ])
      ),
    };
  } finally {
    client.release();
  }
}

async function getDailyNutritionSummary(userId: string, date: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT
        COALESCE(SUM(fe.calories * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('calories', '$1', '$2')} AS total_calories,
        COALESCE(SUM(fe.protein * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('protein', '$1', '$2')} AS total_protein,
        COALESCE(SUM(fe.carbs * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('carbs', '$1', '$2')} AS total_carbs,
        COALESCE(SUM(fe.fat * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('fat', '$1', '$2')} AS total_fat,
        COALESCE(SUM(fe.dietary_fiber * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('dietary_fiber', '$1', '$2')} AS total_dietary_fiber,
        COALESCE(
          (
            SELECT jsonb_object_agg(key, value)
            FROM (
              SELECT key, SUM(scaled) as value
              FROM (
                SELECT key, (NULLIF(TRIM(value), '')::numeric) * fe2.quantity / NULLIF(fe2.serving_size, 0) AS scaled
                FROM food_entries fe2
                CROSS JOIN LATERAL jsonb_each_text(fe2.custom_nutrients)
                WHERE fe2.user_id = $1 AND fe2.entry_date = $2${supplementCustomUnion('$1', '$2')}
              ) combined
              GROUP BY key
            ) custom_agg
          ),
          '{}'::jsonb
        ) AS total_custom_nutrients
       FROM food_entries fe
       WHERE fe.user_id = $1 AND fe.entry_date = $2`,
      [userId, date]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}

// The driving date set is the UNION of days with food and days with taken supplement
// entries, so a day on which the user logged only supplements still returns a row. The
// food aggregates LEFT JOIN onto that set and COALESCE to zero, which is the honest
// answer for a day with no food logged.
async function getDailyNutritionSummariesByDates(
  userId: string,
  dates: string[]
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        d.entry_date,
        COALESCE(SUM(fe.calories * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('calories', 'd.user_id', 'd.entry_date')} AS total_calories,
        COALESCE(SUM(fe.protein * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('protein', 'd.user_id', 'd.entry_date')} AS total_protein,
        COALESCE(SUM(fe.carbs * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('carbs', 'd.user_id', 'd.entry_date')} AS total_carbs,
        COALESCE(SUM(fe.fat * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('fat', 'd.user_id', 'd.entry_date')} AS total_fat,
        COALESCE(SUM(fe.dietary_fiber * fe.quantity / NULLIF(fe.serving_size, 0)), 0) + ${supplementFixedSubquery('dietary_fiber', 'd.user_id', 'd.entry_date')} AS total_dietary_fiber,
        COALESCE(
          (
            SELECT jsonb_object_agg(key, value)
            FROM (
              SELECT key, SUM(scaled) as value
              FROM (
                SELECT key, (NULLIF(TRIM(value), '')::numeric) * fe2.quantity / NULLIF(fe2.serving_size, 0) AS scaled
                FROM food_entries fe2
                CROSS JOIN LATERAL jsonb_each_text(fe2.custom_nutrients)
                WHERE fe2.user_id = d.user_id AND fe2.entry_date = d.entry_date${supplementCustomUnion('d.user_id', 'd.entry_date')}
              ) combined
              GROUP BY key
            ) custom_agg
          ),
          '{}'::jsonb
        ) AS total_custom_nutrients
       FROM (
         SELECT DISTINCT user_id, entry_date
           FROM food_entries
          WHERE user_id = $1 AND entry_date = ANY($2::date[])
         UNION
         SELECT DISTINCT me.user_id, me.entry_date
           FROM medication_entries me
          WHERE me.user_id = $1 AND me.entry_date = ANY($2::date[])
            AND ${supplementCountable('me')}
       ) d
       LEFT JOIN food_entries fe
              ON fe.user_id = d.user_id AND fe.entry_date = d.entry_date
       GROUP BY d.user_id, d.entry_date`,
      [userId, dates]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

// The double-counting rule (#1557/#2115): a food_entries row contributes
// food-derived water iff no water_intake_entries row references it via
// food_entry_id (or its meal via food_entry_meal_id, #2898) -- that link means the drink was already logged (and
// counted) as a ledger row by the container->food feature. water_ml on the
// entry wins over the volume fallback; sf_volume_unit_to_ml returns NULL for
// non-volume units (and for the food vocabulary's weight 'oz'), which
// COALESCE then floors to 0.
// 0 means "unknown", the same as every other nutrient column: food_variants
// .water_ml carries DEFAULT 0 like its neighbours, and the food form saves a
// blank field as 0, so a user has no way to record a deliberate zero. Treating
// 0 as "this drink holds no water" would therefore have suppressed the volume
// fallback for every food nobody had explicitly filled in -- which is nearly
// all of them -- taking sf_volume_unit_to_ml and the 'fl oz' unit with it.
// This also matches the container path, which already falls back on
// water_ml <= 0 (see upsertWaterIntake in services/measurementService.ts).
const FOOD_DERIVED_WATER_EXPR = `COALESCE(
  NULLIF(fe.water_ml, 0) * fe.quantity / NULLIF(fe.serving_size, 0),
  fe.quantity * sf_volume_unit_to_ml(fe.unit),
  0
)`;

async function getFoodDerivedWaterMlForDate(userId: string, date: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COALESCE(SUM(${FOOD_DERIVED_WATER_EXPR}), 0) AS food_ml
       FROM food_entries fe
       WHERE fe.user_id = $1 AND fe.entry_date = $2
         AND NOT EXISTS (
           SELECT 1 FROM water_intake_entries wie
           WHERE wie.food_entry_id = fe.id
              OR wie.food_entry_meal_id = fe.food_entry_meal_id
         )`,
      [userId, date]
    );
    return Number(result.rows[0]?.food_ml || 0);
  } finally {
    client.release();
  }
}

async function getFoodDerivedWaterMlByDateRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT fe.entry_date, COALESCE(SUM(${FOOD_DERIVED_WATER_EXPR}), 0) AS food_ml
       FROM food_entries fe
       WHERE fe.user_id = $1 AND fe.entry_date BETWEEN $2 AND $3
         AND NOT EXISTS (
           SELECT 1 FROM water_intake_entries wie
           WHERE wie.food_entry_id = fe.id
              OR wie.food_entry_meal_id = fe.food_entry_meal_id
         )
       GROUP BY fe.entry_date`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function getFoodsNeedingReview(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (fe.food_id, fe.variant_id)
          fe.food_id,
          fe.variant_id,
          fe.food_name,
          fe.brand_name,
          fe.updated_at AS entry_updated_at,
          fe.created_at AS entry_created_at,
          fe.user_id AS food_owner_id
       FROM food_entries fe
       WHERE fe.user_id = $1
         AND fe.updated_at > fe.created_at -- Food entry has been updated since it was created
         AND NOT EXISTS (
             SELECT 1 FROM user_ignored_updates uiu
             WHERE uiu.user_id = $1
               AND uiu.variant_id = fe.variant_id
               AND uiu.ignored_at_timestamp = fe.updated_at
         )
       ORDER BY fe.food_id, fe.variant_id, fe.created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
/**
 * Rewrites the snapshot past diary entries were logged with.
 *
 * `syncImages` decides what happens to the photo column:
 *  - `false` - `images` is left out of the UPDATE entirely, so every entry
 *    keeps whatever photo it is showing today (inherited or diary-set).
 *  - `true` - every matching entry is forced onto the food's current photos,
 *    including entries where the user picked their own photo in the diary.
 *
 * The diary-set photos that get replaced are returned so the caller can unlink
 * their files: nothing else references `/uploads/food_entries/<entryId>/...`,
 * so they would otherwise sit on disk forever.
 */
async function updateFoodEntriesSnapshot(
  userId: string,
  foodId: string,
  variantId: string,
  newSnapshotData: FoodEntrySnapshot,
  syncImages: boolean = true,
  expectedSource?: {
    foodUpdatedAt: string;
    variantUpdatedAt: string;
  }
): Promise<{
  rowCount: number;
  replacedEntryImages: string[];
  // The entries whose photos were read: the only image folders the caller may
  // clean up (a stored path can name any folder).
  syncedEntryIds: string[];
  /** True when a newer food/variant revision skipped the propagation. */
  superseded: boolean;
}> {
  const client = await getClient(userId); // User-specific operation
  try {
    // The read and the overwrite share one transaction, and the read takes row
    // locks. Without them a diary photo saved between the two statements would
    // be overwritten by the UPDATE while going unreported here, leaking its
    // file: nothing would ever reference it again, and nothing would delete it.
    await client.query('BEGIN');

    // The photos come from the food as it is inside this transaction, not as
    // the caller read it earlier: a recipe picture save (#4031) that finished
    // in between would otherwise have this refresh put the route path back
    // over the local copy it just gave these entries. The food's picture lock
    // makes a save in progress finish first, and a save that starts now wait
    // and then move these entries itself (models/diaryImageSnapshotLock.ts).
    // Taken before the entry row locks, in the order the save takes them.
    let images = newSnapshotData.images ?? [];
    if (syncImages) {
      await holdImageSnapshotSource(client, 'food', foodId);
      const food = await client.query(
        'SELECT images FROM foods WHERE id = $1',
        [foodId]
      );
      if (food.rows.length > 0) {
        const stored: unknown = food.rows[0].images;
        images = Array.isArray(stored)
          ? stored.filter(
              (image): image is string =>
                typeof image === 'string' && image.length > 0
            )
          : [];
      }
    }

    if (expectedSource) {
      // Bulk sync propagates the revision it committed. Lock the variant then
      // the food (the serving-edit lock order) and skip if the owner saved a
      // newer edit first, so an older bulk propagation cannot overwrite a
      // newer explicit diary refresh.
      const variantRow = await client.query(
        `SELECT updated_at::text AS updated_at
           FROM food_variants
          WHERE id = $1 AND food_id = $2
          FOR SHARE`,
        [variantId, foodId]
      );
      const foodRow = await client.query(
        `SELECT updated_at::text AS updated_at
           FROM foods
          WHERE id = $1
          FOR SHARE`,
        [foodId]
      );
      const variantUpdatedAt = variantRow.rows[0]?.updated_at as
        string | undefined;
      const foodUpdatedAt = foodRow.rows[0]?.updated_at as string | undefined;
      if (
        variantUpdatedAt !== expectedSource.variantUpdatedAt ||
        foodUpdatedAt !== expectedSource.foodUpdatedAt
      ) {
        await client.query('ROLLBACK');
        return {
          rowCount: 0,
          replacedEntryImages: [],
          syncedEntryIds: [],
          superseded: true,
        };
      }
    }

    // Locks the rows the UPDATE touches and reads what it needs from them:
    // each entry's current serving, so its logged quantity can be carried into
    // the new serving unit, and (when photos are synced) its diary-set photos.
    // Only diary-set paths are reported — an inherited path points at the
    // food's own upload directory and must never be unlinked from here.
    // The whole images column, not the unnested paths: FOR UPDATE cannot be
    // applied to a set-returning function or a DISTINCT query.
    const existing = await client.query(
      `SELECT id, quantity, serving_size, serving_unit, unit, images
         FROM food_entries
        WHERE user_id = $1
          AND food_id = $2
          AND variant_id = $3
          FOR UPDATE`,
      [userId, foodId, variantId]
    );
    const rows = (existing.rows ?? []) as {
      id: string;
      quantity: number | string | null;
      serving_size: number | string | null;
      serving_unit: string | null;
      unit: string | null;
      images: unknown;
    }[];

    let replacedEntryImages: string[] = [];
    if (syncImages) {
      const seen = new Set<string>();
      for (const row of rows) {
        for (const image of Array.isArray(row.images) ? row.images : []) {
          const path = String(image);
          if (path.startsWith('/uploads/food_entries/')) seen.add(path);
        }
      }
      replacedEntryImages = [...seen];
    }

    // Entries whose serving unit changes get their quantity converted (see
    // convertEntryQuantity); everything else keeps the quantity it has.
    const convertedIds: string[] = [];
    const convertedQuantities: (number | null)[] = [];
    const toNumber = (value: number | string | null | undefined) =>
      value === null || value === undefined ? null : Number(value);
    const newServingSize = toNumber(newSnapshotData.serving_size);
    // Entries whose serving unit changes but whose quantity cannot be carried
    // into it (old serving size unknown) are left out of the update entirely:
    // taking the new serving without a converted quantity is the bug this
    // conversion exists to prevent.
    const updatableIds: string[] = [];
    // Compared in standard spelling: "grams" and "g" are the same unit, and treating them as
    // different would drop the entry from the update instead of carrying its quantity over.
    const newUnit = normalizePortionUnit(newSnapshotData.serving_unit ?? '');
    // An entry logged in the same unit under another spelling ("grams" against
    // "g") keeps its quantity, but its own `unit` has to follow the food to the
    // spelling the variant now uses: the editor and the water total compare that
    // column against serving_unit as an exact string.
    const newUnitSpelling = (newSnapshotData.serving_unit ?? '').trim();
    // Every reader lowercases this column before comparing it, so a case variant
    // of the standard spelling is safe to write back. An alias is not: the water
    // total's `sf_volume_unit_to_ml` returns NULL for `milliliters`, so an entry
    // logged `ml` keeps it when the food spells the same serving that way.
    const newUnitIsReaderSafe = newUnitSpelling.toLowerCase() === newUnit;
    const spellingOnly = (unit: string | null) =>
      newUnitIsReaderSafe &&
      normalizePortionUnit(unit ?? '') === newUnit &&
      (unit ?? '') !== newUnitSpelling;
    for (const row of rows) {
      const unitChanged =
        normalizePortionUnit(row.serving_unit ?? '') !== newUnit;
      const quantity = toNumber(row.quantity);
      // Only the entry's own logged unit decides this: an entry logged as
      // `2 serving` on an `ounces` snapshot is not in ounces, so its unit stays.
      const resyncSpelling = spellingOnly(row.unit);
      if (quantity === null) {
        if (!unitChanged) {
          updatableIds.push(String(row.id));
          if (resyncSpelling) {
            convertedIds.push(String(row.id));
            convertedQuantities.push(null);
          }
        }
        continue;
      }
      const converted = convertEntryQuantity(
        quantity,
        toNumber(row.serving_size),
        row.serving_unit,
        newServingSize,
        newSnapshotData.serving_unit ?? null
      );
      if (converted === null) {
        if (!unitChanged) {
          updatableIds.push(String(row.id));
          if (resyncSpelling) {
            convertedIds.push(String(row.id));
            convertedQuantities.push(quantity);
          }
        }
        continue;
      }
      updatableIds.push(String(row.id));
      convertedIds.push(String(row.id));
      convertedQuantities.push(converted);
    }

    const result = await client.query(
      `UPDATE food_entries
       SET
          food_name = $1,
          brand_name = $2,
          serving_size = $3,
          serving_unit = $4,
          calories = $5,
          protein = $6,
          carbs = $7,
          fat = $8,
          saturated_fat = $9,
          polyunsaturated_fat = $10,
          monounsaturated_fat = $11,
          trans_fat = $12,
          cholesterol = $13,
          sodium = $14,
          potassium = $15,
          dietary_fiber = $16,
          sugars = $17,
          vitamin_a = $18,
          vitamin_c = $19,
          calcium = $20,
          iron = $21,
          glycemic_index = $22,
          custom_nutrients = $23,
          caffeine_mg = $24,
          water_ml = $25,
          alcohol_g = $26,
          added_sugars = $27,
          allergens = $34::text[],
          traces = $35::text[],
          -- Right-hand sides read the row as it was, so serving_unit here is
          -- the entry's old unit. Converted rows move to the new unit.
          quantity = COALESCE(
            (SELECT v.quantity
               FROM unnest($31::text[], $32::numeric[]) AS v(id, quantity)
              WHERE v.id = food_entries.id::text),
            quantity
          ),
          unit = CASE
            WHEN food_entries.id::text = ANY($31::text[]) THEN $4
            ELSE unit
          END
          -- The user picked "nutrition only", so the photo column is left out
          -- of the statement and every entry keeps the photo it shows today.
          ${syncImages ? ', images = $36::jsonb' : ''}
       WHERE user_id = $28 AND food_id = $29 AND variant_id = $30
         -- Only the rows locked and read above: an entry logged after that
         -- read would otherwise get the new serving with an unconverted quantity.
         AND food_entries.id::text = ANY($33::text[])
       RETURNING id`,
      [
        newSnapshotData.food_name,
        newSnapshotData.brand_name,
        newSnapshotData.serving_size,
        newSnapshotData.serving_unit,
        newSnapshotData.calories,
        newSnapshotData.protein,
        newSnapshotData.carbs,
        newSnapshotData.fat,
        newSnapshotData.saturated_fat,
        newSnapshotData.polyunsaturated_fat,
        newSnapshotData.monounsaturated_fat,
        newSnapshotData.trans_fat,
        newSnapshotData.cholesterol,
        newSnapshotData.sodium,
        newSnapshotData.potassium,
        newSnapshotData.dietary_fiber,
        newSnapshotData.sugars,
        newSnapshotData.vitamin_a,
        newSnapshotData.vitamin_c,
        newSnapshotData.calcium,
        newSnapshotData.iron,
        newSnapshotData.glycemic_index,
        newSnapshotData.custom_nutrients || {},
        newSnapshotData.caffeine_mg,
        newSnapshotData.water_ml,
        newSnapshotData.alcohol_g,
        newSnapshotData.added_sugars,
        userId,
        foodId,
        variantId,
        convertedIds,
        convertedQuantities,
        updatableIds,
        newSnapshotData.allergens ?? null,
        newSnapshotData.traces ?? null,
        // Postgres rejects a bind with more parameters than the statement
        // references, so $36 is only supplied when the SET clause uses it.
        ...(syncImages ? [JSON.stringify(images)] : []),
      ]
    );
    // Entries left out above keep their serving and nutrition, but allergen
    // warnings do not depend on the serving, so they still get the new ones.
    const skippedIds = rows
      .map((row) => String(row.id))
      .filter((id) => !updatableIds.includes(id));
    let skippedUpdated = 0;
    if (skippedIds.length > 0) {
      const skippedResult = await client.query(
        `UPDATE food_entries
            SET allergens = $1::text[], traces = $2::text[]
          WHERE user_id = $3 AND id::text = ANY($4::text[])`,
        [
          newSnapshotData.allergens ?? null,
          newSnapshotData.traces ?? null,
          userId,
          skippedIds,
        ]
      );
      skippedUpdated = skippedResult.rowCount ?? 0;
    }
    // Committed before the caller unlinks anything: a file deleted for a
    // transaction that then rolled back would be gone with its row intact.
    await client.query('COMMIT');

    return {
      rowCount: (result.rowCount ?? 0) + skippedUpdated,
      syncedEntryIds: rows.map((row) => String(row.id)),
      // Only report photos that actually stopped being referenced.
      replacedEntryImages: replacedEntryImages.filter(
        (image) => !images.includes(image)
      ),
      superseded: false,
    };
  } catch (error) {
    // Best-effort: the connection may already be unusable, and the original
    // error is the one worth surfacing.
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
async function clearUserIgnoredUpdate(userId: string, variantId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `DELETE FROM user_ignored_updates
       WHERE user_id = $1 AND variant_id = $2`,
      [userId, variantId]
    );
  } finally {
    client.release();
  }
}
/** Nutrients read as timed doses for a kinetics curve. */
type DoseNutrientField = Extract<
  FoodVariantNutrientField,
  'caffeine_mg' | 'alcohol_g'
>;

export interface RawNutrientDose {
  source: 'food' | 'supplement';
  entry_date: string;
  entry_time: string | null;
  meal_default_time: string | null;
  taken_at: Date | string | null;
  /** In the nutrient's own unit (mg of caffeine, g of alcohol). */
  amount: number;
  name: string;
}

/**
 * Every logged dose of one nutrient dated `startDate`..`endDate`: diary food
 * scaled to the quantity eaten, plus supplements actually taken. `field` comes
 * from the typed whitelist above, never from a request, so it is safe to
 * interpolate as a column and JSON key.
 */
async function getNutrientDosesForWindow(
  userId: string,
  startDate: string,
  endDate: string,
  field: DoseNutrientField
): Promise<RawNutrientDose[]> {
  const client = await getClient(userId);
  try {
    const foodSql = `
      SELECT 
        'food' AS source,
        fe.entry_date::text AS entry_date,
        fe.entry_time::text AS entry_time,
        COALESCE(umv.default_time, mt.default_time)::text AS meal_default_time,
        NULL::timestamp AS taken_at,
        (fe.${field} * fe.quantity / NULLIF(fe.serving_size, 0))::numeric AS amount,
        COALESCE(fe.food_name, 'Food') AS name
      FROM food_entries fe
      LEFT JOIN meal_types mt ON mt.id = fe.meal_type_id
      -- The user's own meal times live in user_meal_visibilities; meal_types
      -- carries the system default, which is NULL for the built-in meals.
      -- Reading only the base table anchored every untimed entry at noon even
      -- for a user who had set Snacks to 16:00, as getAllMealTypes already
      -- COALESCEs these two.
      LEFT JOIN user_meal_visibilities umv
        ON umv.meal_type_id = fe.meal_type_id AND umv.user_id = $1
      WHERE fe.user_id = $1
        AND fe.entry_date >= $2
        AND fe.entry_date <= $3
        AND fe.${field} IS NOT NULL
        AND fe.${field} > 0
        AND fe.quantity > 0
    `;
    const suppSql = `
      SELECT
        'supplement' AS source,
        me.entry_date::text AS entry_date,
        NULL::text AS entry_time,
        NULL::text AS meal_default_time,
        me.taken_at,
        (public.sf_try_numeric(me.nutrients_snapshot->>'${field}') * ${doseScale('me')})::numeric AS amount,
        COALESCE(me.med_name_snapshot, 'Supplement') AS name
      FROM medication_entries me
      WHERE me.user_id = $1
        AND me.entry_date >= $2
        AND me.entry_date <= $3
        AND ${supplementCountable('me')}
        AND public.sf_try_numeric(me.nutrients_snapshot->>'${field}') > 0
    `;

    const combinedSql = `
      SELECT * FROM (${foodSql} UNION ALL ${suppSql}) AS combined_doses
      ORDER BY entry_date ASC, COALESCE(entry_time, meal_default_time, '12:00') ASC
    `;

    const result = await client.query(combinedSql, [
      userId,
      startDate,
      endDate,
    ]);
    return result.rows.map(
      (r: {
        source: 'food' | 'supplement';
        entry_date: string;
        entry_time: string | null;
        meal_default_time: string | null;
        taken_at: Date | string | null;
        amount: string | number;
        name: string;
      }) => ({
        source: r.source,
        entry_date:
          typeof r.entry_date === 'string' && r.entry_date.includes('T')
            ? r.entry_date.split('T')[0]
            : String(r.entry_date),
        entry_time: r.entry_time ? String(r.entry_time).slice(0, 5) : null,
        meal_default_time: r.meal_default_time
          ? String(r.meal_default_time).slice(0, 5)
          : null,
        taken_at: r.taken_at,
        amount: Number(r.amount) || 0,
        name: r.name,
      })
    );
  } finally {
    client.release();
  }
}

/**
 * The day's standalone synced caffeine (see standaloneCaffeineSql), scaled like
 * the dose query. The diary reads leave these rows out, so the daily summary
 * asks here.
 */
async function getStandaloneCaffeineMg(
  userId: string,
  date: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT SUM(fe.caffeine_mg * fe.quantity / NULLIF(fe.serving_size, 0))::numeric AS caffeine_mg
       FROM food_entries fe
       WHERE fe.user_id = $1
         AND fe.entry_date = $2
         AND ${standaloneCaffeineSql('fe')}`,
      [userId, date]
    );
    return Number(result.rows[0]?.caffeine_mg) || 0;
  } finally {
    client.release();
  }
}

export { getFoodDataProviderById };
export { getRecentFoods };
export { getTopFoods };
export { getFavoriteFoods, addFoodFavorite, removeFoodFavorite };
export { getDailyNutritionSummary, getDailyNutritionSummariesByDates };
export { getDailySupplementTotals };
export { getFoodsNeedingReview };
export { updateFoodEntriesSnapshot };
export { clearUserIgnoredUpdate };
export { getFoodDerivedWaterMlForDate };
export { getFoodDerivedWaterMlByDateRange };
export { getNutrientDosesForWindow };
export { getStandaloneCaffeineMg };
export default {
  getFoodDataProviderById,
  getRecentFoods,
  getTopFoods,
  getFavoriteFoods,
  addFoodFavorite,
  removeFoodFavorite,
  getDailyNutritionSummary,
  getDailySupplementTotals,
  getDailyNutritionSummariesByDates,
  getFoodsNeedingReview,
  updateFoodEntriesSnapshot,
  clearUserIgnoredUpdate,
  getFoodDerivedWaterMlForDate,
  getFoodDerivedWaterMlByDateRange,
  getNutrientDosesForWindow,
  getStandaloneCaffeineMg,
};
