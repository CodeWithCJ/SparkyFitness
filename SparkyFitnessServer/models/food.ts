import type { PoolClient } from 'pg';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { lockImageSnapshotSource } from './diaryImageSnapshotLock.js';
import { log } from '../config/logging.js';
import {
  assertCustomNutrientAmounts,
  normalizeBarcode,
} from '../utils/foodUtils.js';
import { trackBackgroundWork } from '../utils/shutdownHooks.js';
import {
  buildSqlSearch,
  buildSqlRelevanceOrder,
} from '../utils/dbSearchHelper.js';
import { isValidProviderType } from '../constants/foodProviders.js';
import {
  isDownloadableImage,
  localizeImages,
  toImageArray,
  resolveImageInput,
  savedCopiesPresent,
} from '../utils/imageLocalizer.js';
import {
  FOOD_IMPORT_MAX_IMAGES,
  FOOD_IMPORT_MAX_IMAGES_PER_FOOD,
  FOOD_IMPORT_MAX_ROWS,
  FOOD_IMPORT_MAX_TOTAL_VARIANTS,
  FOOD_IMPORT_MAX_VARIANTS_PER_FOOD,
  FOOD_VARIANT_NUTRIENT_FIELDS,
  NUTRI_SCORE_CATEGORIES,
  NUTRI_SCORE_GRADES,
  sanitizeNotes,
} from '@workspace/shared';
import { ValidationError } from '../utils/errors.js';
import {
  clearProviderGrade,
  gradedInputsSnapshot,
  GRADED_NUTRIENTS_CHANGED_SQL,
  gradedBeforeFromSql,
  lockServingsThenFood,
  PREFERRED_DEFAULT_VARIANT_JOIN_SQL,
} from './providerGradeInvalidation.js';
import type {
  NutrientValue,
  NutrientFields,
  FoodVariantInput,
} from '../types/nutrition.js';

/** A value bound into a parameterised query. */
type SqlParam = string | number | boolean | null | undefined;

/** An update may change any subset of a food's fields. */
export type FoodUpdate = Partial<FoodInput>;

/** Booleans arrive from CSV/provider payloads as strings or 0/1 too. */
type BooleanLike = boolean | string | number | null | undefined;

/**
 * The food fields this repository reads when creating or updating a row.
 *
 * Values arrive from user input, CSV import, and provider adapters, so numeric
 * and boolean fields are accepted in their raw form and passed through the
 * `sanitize*` helpers below.
 */
export interface FoodInput extends NutrientFields {
  id?: string;
  /** Replay key from the mobile offline queue (see `idx_foods_user_client_id`). */
  client_id?: string | null;
  name: string;
  user_id: string;
  brand?: string | null;
  barcode?: string | null;
  provider_external_id?: string | null;
  provider_type?: string | null;
  is_custom?: boolean | string | null;
  shared_with_public?: boolean | string | null;
  provider_verified?: boolean | string | null;
  is_quick_food?: boolean | string | null;
  images?: string[] | null;
  image_url?: string | null;
  image_source_url?: string | null;
  /** Owner-authored markdown reference note. */
  notes?: string | null;
  serving_size?: NutrientValue;
  serving_unit?: string | null;
  source?: string | null;
  ai_confidence?: string | null;
  allergens?: string[] | null;
  traces?: string[] | null;
  abv_percent?: NutrientValue;
  /** Percent by weight; see the health score migration. */
  fruit_veg_legume_percent?: NutrientValue;
  /** Server-set from a verified Open Food Facts lookup only. */
  provider_nutriscore_grade?: string | null;
  nutri_score_category?: string | null;
}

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
    'abv_percent', fv.abv_percent,
    'added_sugars', fv.added_sugars,
    'is_default', fv.is_default,
    'glycemic_index', fv.glycemic_index,
    'custom_nutrients', fv.custom_nutrients,
    'user_id', f.user_id,
    'source', fv.source,
    'ai_confidence', fv.ai_confidence,
    'allergens', fv.allergens,
    'traces', fv.traces
  ) AS default_variant
`;

function sanitizeGlycemicIndex(gi: string | null | undefined) {
  const allowedGICategories = [
    'None',
    'Very Low',
    'Low',
    'Medium',
    'High',
    'Very High',
  ];
  if (
    gi === '0' ||
    gi === '0.0' ||
    gi === null ||
    gi === undefined ||
    gi === '' ||
    !allowedGICategories.includes(gi)
  ) {
    return null;
  }
  return gi;
}
function parseNumeric(value: NutrientValue) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    value === 'NULL'
  ) {
    return null;
  }
  // Strip quotes if they exist (common in CSV issues)
  let sanitizedValue = value;
  if (typeof value === 'string') {
    sanitizedValue = value.replace(/^["']|["']$/g, '');
  }
  const num = parseFloat(String(sanitizedValue));
  return isNaN(num) ? null : num;
}
/**
 * For nutrients, serving sizes and quantities. parseFloat('1e999') is
 * Infinity, and an infinite or negative value on a shared food or meal flows
 * into every diary that logs it; the database CHECKs would answer a 500.
 */
function sanitizeNumeric(value: NutrientValue, field = 'Nutrient values') {
  const num = parseNumeric(value);
  if (num !== null && !(Number.isFinite(num) && num >= 0)) {
    throw new ValidationError(`${field} must be finite and non-negative.`);
  }
  return num;
}
const NUTRIENT_INPUT_FIELDS = [
  ...FOOD_VARIANT_NUTRIENT_FIELDS,
  'water_ml',
  'abv_percent',
  'serving_size',
] as const;
/** Sanitizes, in place, every nutrient a payload carries; absent keys stay absent. */
function sanitizeNutrientFields(data: Record<string, NutrientValue>) {
  for (const field of NUTRIENT_INPUT_FIELDS) {
    if (data[field] !== undefined) {
      data[field] = sanitizeNumeric(data[field], field);
    }
  }
  assertCustomNutrientAmounts(data.custom_nutrients);
}
const HEALTH_SCORE_INPUT_KEYS = [
  'fruit_veg_legume_percent',
  'provider_nutriscore_grade',
  'nutri_score_category',
] as const;

/** Rejects out-of-range values with a 400 instead of a CHECK-constraint 500. */
function sanitizeFruitVegLegumePercent(value: NutrientValue) {
  const percent = parseNumeric(value);
  if (percent !== null && (percent < 0 || percent > 100)) {
    throw new ValidationError(
      'fruit_veg_legume_percent must be between 0 and 100.'
    );
  }
  return percent;
}

function sanitizeHealthScoreInputs(foodData: FoodUpdate) {
  const fvlPercent = sanitizeFruitVegLegumePercent(
    foodData.fruit_veg_legume_percent
  );
  const category = foodData.nutri_score_category || null;
  if (
    category !== null &&
    !NUTRI_SCORE_CATEGORIES.some((known) => known === category)
  ) {
    throw new ValidationError(
      `nutri_score_category must be one of: ${NUTRI_SCORE_CATEGORIES.join(', ')}.`
    );
  }
  const grade = foodData.provider_nutriscore_grade?.toLowerCase();
  return {
    fruit_veg_legume_percent: fvlPercent,
    provider_nutriscore_grade:
      NUTRI_SCORE_GRADES.find((g) => g === grade) ?? null,
    nutri_score_category: category,
  };
}
function sanitizeBoolean(value: BooleanLike) {
  if (
    value === true ||
    value === 'TRUE' ||
    value === 't' ||
    value === '1' ||
    value === 1
  ) {
    return true;
  }
  if (
    value === false ||
    value === 'FALSE' ||
    value === 'f' ||
    value === '0' ||
    value === 0
  ) {
    return false;
  }
  return null;
}
async function searchFoods(
  name: string | null | undefined,
  userId: string | null | undefined,
  exactMatch: boolean,
  broadMatch: boolean,
  checkCustom: boolean,
  limit = 10
) {
  const client = await getClient(userId); // User-specific operation
  try {
    let query = `
      SELECT
        f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
        f.fruit_veg_legume_percent, f.provider_nutriscore_grade, f.nutri_score_category,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE f.is_quick_food = FALSE`;
    const queryParams: SqlParam[] = [];
    let paramIndex = 1;
    let orderByClause = '';
    if (exactMatch) {
      query += ` AND CONCAT(f.brand, ' ', f.name) ILIKE $${paramIndex++}`;
      queryParams.push(name);
    } else if (broadMatch) {
      const {
        whereClauses,
        queryParams: searchParams,
        nextParamIndex,
      } = buildSqlSearch("CONCAT(f.brand, ' ', f.name)", name, 1);
      if (whereClauses.length > 0) {
        query += ` AND ${whereClauses.join(' AND ')}`;
        queryParams.push(...searchParams);
        paramIndex = nextParamIndex;

        const relevance = buildSqlRelevanceOrder(
          'f.name',
          "CONCAT(f.brand, ' ', f.name)",
          name as string,
          paramIndex
        );
        queryParams.push(...relevance.queryParams);
        paramIndex = relevance.nextParamIndex;
        orderByClause = ` ORDER BY ${relevance.orderClause}, f.name ASC`;
      }
    } else if (checkCustom) {
      query += ` AND f.name = $${paramIndex++}`;
      queryParams.push(name);
    } else {
      throw new Error('Invalid search parameters.');
    }
    if (orderByClause) {
      query += orderByClause;
    }
    query += ` LIMIT $${paramIndex++}`;
    queryParams.push(limit);
    const result = await client.query(query, queryParams);
    return result.rows;
  } finally {
    client.release();
  }
}
/**
 * Inserts a food and its default variant on a caller-supplied client, WITHOUT
 * opening a transaction and WITHOUT localizing images.
 *
 * Split out of `createFood` so a caller that is already inside a transaction
 * can create a food and then reference it in the same transaction. Going
 * through `createFood` there would not work: it acquires its own client, so the
 * new food would be invisible to the outer transaction's queries, and its
 * COMMIT would defeat the outer rollback.
 *
 * The caller owns BEGIN/COMMIT/ROLLBACK and the client's lifetime.
 *
 * Deliberately does no image localization — that is network I/O and belongs
 * after COMMIT (see `createFood`). Callers that create foods with remote image
 * URLs must use `createFood`, not this.
 */
async function createFoodWithClient(client: PoolClient, foodData: FoodInput) {
  const healthScoreInputs = sanitizeHealthScoreInputs(foodData);
  // 1. Create the food entry
  const foodResult = await client.query(
    `INSERT INTO foods (
        name, is_custom, user_id, brand, barcode, provider_external_id, shared_with_public, provider_type, provider_verified, is_quick_food, images, notes, client_id,
        fruit_veg_legume_percent, provider_nutriscore_grade, nutri_score_category, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, now(), now()) RETURNING id, name, brand, is_custom, user_id, shared_with_public, is_quick_food, provider_external_id, provider_type, provider_verified, images, notes,
        fruit_veg_legume_percent, provider_nutriscore_grade, nutri_score_category`,
    [
      foodData.name,
      sanitizeBoolean(foodData.is_custom) ?? true,
      foodData.user_id,
      foodData.brand,
      foodData.barcode ? normalizeBarcode(foodData.barcode) : foodData.barcode,
      foodData.provider_external_id,
      sanitizeBoolean(foodData.shared_with_public) ?? false,
      foodData.provider_type,
      sanitizeBoolean(foodData.provider_verified) ?? false,
      sanitizeBoolean(foodData.is_quick_food) ?? false,
      JSON.stringify(resolveImageInput(foodData)),
      sanitizeNotes(foodData.notes) ?? null,
      foodData.client_id ?? null,
      healthScoreInputs.fruit_veg_legume_percent,
      healthScoreInputs.provider_nutriscore_grade,
      healthScoreInputs.nutri_score_category,
    ]
  );
  const newFood = foodResult.rows[0];
  // 2. Create the primary food variant and mark it as default
  const variantResult = await client.query(
    `INSERT INTO food_variants (
        food_id, serving_size, serving_unit, calories, protein, carbs, fat,
        saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
        cholesterol, sodium, potassium, dietary_fiber, sugars,
        vitamin_a, vitamin_c, calcium, iron, caffeine_mg, water_ml, alcohol_g, abv_percent, is_default, glycemic_index, custom_nutrients,
        source, ai_confidence, allergens, traces, added_sugars, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, TRUE, $25, $26, $27, $28, $29, $30, $31, now(), now()) RETURNING id`,
    [
      newFood.id,
      sanitizeNumeric(foodData.serving_size),
      foodData.serving_unit,
      sanitizeNumeric(foodData.calories),
      sanitizeNumeric(foodData.protein),
      sanitizeNumeric(foodData.carbs),
      sanitizeNumeric(foodData.fat),
      sanitizeNumeric(foodData.saturated_fat),
      sanitizeNumeric(foodData.polyunsaturated_fat),
      sanitizeNumeric(foodData.monounsaturated_fat),
      sanitizeNumeric(foodData.trans_fat),
      sanitizeNumeric(foodData.cholesterol),
      sanitizeNumeric(foodData.sodium),
      sanitizeNumeric(foodData.potassium),
      sanitizeNumeric(foodData.dietary_fiber),
      sanitizeNumeric(foodData.sugars),
      sanitizeNumeric(foodData.vitamin_a),
      sanitizeNumeric(foodData.vitamin_c),
      sanitizeNumeric(foodData.calcium),
      sanitizeNumeric(foodData.iron),
      sanitizeNumeric(foodData.caffeine_mg),
      sanitizeNumeric(foodData.water_ml),
      sanitizeNumeric(foodData.alcohol_g),
      sanitizeNumeric(foodData.abv_percent),
      sanitizeGlycemicIndex(foodData.glycemic_index),
      foodData.custom_nutrients ?? {},
      foodData.source ?? 'manual',
      foodData.ai_confidence ?? null,
      foodData.allergens ?? null,
      foodData.traces ?? null,
      sanitizeNumeric(foodData.added_sugars),
    ]
  );
  const newVariantId = variantResult.rows[0].id;

  // Return the new food with its default variant details
  return {
    ...newFood,
    default_variant: buildDefaultVariantEcho(newVariantId, newFood, foodData),
  };
}

function buildDefaultVariantEcho(
  newVariantId: string,
  newFood: { user_id: string },
  foodData: FoodInput
) {
  return {
    id: newVariantId,
    serving_size: foodData.serving_size,
    serving_unit: foodData.serving_unit,
    calories: foodData.calories,
    protein: foodData.protein,
    carbs: foodData.carbs,
    fat: foodData.fat,
    saturated_fat: foodData.saturated_fat,
    polyunsaturated_fat: foodData.polyunsaturated_fat,
    monounsaturated_fat: foodData.monounsaturated_fat,
    trans_fat: foodData.trans_fat,
    cholesterol: foodData.cholesterol,
    sodium: foodData.sodium,
    potassium: foodData.potassium,
    dietary_fiber: foodData.dietary_fiber,
    sugars: foodData.sugars,
    vitamin_a: foodData.vitamin_a,
    vitamin_c: foodData.vitamin_c,
    calcium: foodData.calcium,
    iron: foodData.iron,
    caffeine_mg: foodData.caffeine_mg,
    water_ml: foodData.water_ml,
    alcohol_g: foodData.alcohol_g,
    abv_percent: foodData.abv_percent,
    added_sugars: foodData.added_sugars,
    is_default: true,
    user_id: newFood.user_id,
    source: foodData.source ?? 'manual',
    ai_confidence: foodData.ai_confidence ?? null,
    custom_nutrients: foodData.custom_nutrients ?? {},
    allergens: foodData.allergens ?? null,
    traces: foodData.traces ?? null,
  };
}

/**
 * Stores a food's local copy of its pictures and moves the diary entries that
 * still hold the pre-download value to it, in one transaction under the
 * food's exclusive picture lock, so a diary write already reading the pictures
 * is waited for and a later one reads the copy (models/diaryImageSnapshotLock.ts).
 * Guarded both ways: a food edited meanwhile keeps its newer value, and only
 * entries holding exactly the pre-download value move (a photo set on an entry
 * stays), even when the food itself was edited. The entry update is best
 * effort: its failure is logged and the food's own update kept, and those
 * entries keep the route path, which still loads for anyone who can use the
 * provider. Only the saving person's own diary entries move.
 */
async function writeLocalizedFoodImages(
  client: PoolClient,
  foodId: string,
  originalImages: unknown,
  localizedImages: string[],
  userId: string
): Promise<void> {
  const original = JSON.stringify(toImageArray(originalImages));
  const localized = JSON.stringify(localizedImages);
  await client.query('BEGIN');
  try {
    await lockImageSnapshotSource(client, 'food', foodId);
    // Removing a dropped picture can delete this very file (same bytes, same
    // name) between the download and this lock; then write nothing and keep
    // the original value, which still loads (middleware/imageUpload.ts).
    if (!(await savedCopiesPresent(originalImages, localizedImages))) {
      log(
        'warn',
        `[food] A saved picture of ${foodId} was removed before it was stored; keeping the original value`
      );
      await client.query('ROLLBACK');
      return;
    }
    const foodWrite = await client.query(
      'UPDATE foods SET images = $1::jsonb WHERE id = $2 AND images = $3::jsonb',
      [localized, foodId, original]
    );
    if (foodWrite.rowCount === 0) {
      log(
        'debug',
        `[food] Images for ${foodId} changed before localization finished; keeping the newer value`
      );
    }
    await client.query('SAVEPOINT refresh_diary_images');
    try {
      const entryWrite = await client.query(
        'UPDATE food_entries SET images = $1::jsonb WHERE food_id = $2 AND images = $3::jsonb AND user_id = $4',
        [localized, foodId, original, userId]
      );
      log(
        'debug',
        `[food] Refreshed images of ${entryWrite.rowCount ?? 0} diary entries for ${foodId}`
      );
    } catch (refreshError) {
      await client.query('ROLLBACK TO SAVEPOINT refresh_diary_images');
      log(
        'warn',
        `[food] Could not refresh diary entry images for ${foodId}:`,
        refreshError
      );
    }
    await client.query('COMMIT');
  } catch (writeError) {
    await client.query('ROLLBACK').catch(() => {});
    throw writeError;
  }
}

/**
 * Downloads a food's provider-hosted images to local storage and writes the
 * localized paths back, after the row is already committed and the caller
 * has returned its response.
 *
 * A slow or unreachable provider CDN must never hold up the create/update
 * response (#3532): the food is durable as soon as it's committed, so image
 * mirroring is a best-effort follow-up, not something the client should wait
 * on. Failures are logged and leave the remote URL in place.
 *
 * The download has no overall deadline, so a pooled connection is acquired
 * only for the brief write-back afterward, not held for the whole download.
 */
async function localizeFoodImagesInBackground(
  foodId: string,
  images: unknown,
  userId: string
): Promise<void> {
  try {
    const localizedImages = await localizeImages(images, foodId, 'foods', {
      userId,
    });
    if (!localizedImages) {
      return;
    }
    const client = await getClient(userId);
    try {
      await writeLocalizedFoodImages(
        client,
        foodId,
        images,
        localizedImages,
        userId
      );
    } finally {
      client.release();
    }
  } catch (imageError) {
    const message =
      imageError instanceof Error ? imageError.message : String(imageError);
    log('warn', `[food] Image localization failed for ${foodId}: ${message}`);
  }
}

async function createFood(foodData: FoodInput) {
  const client = await getClient(foodData.user_id); // User-specific operation
  try {
    await client.query('BEGIN'); // Start transaction
    const created = await createFoodWithClient(client, foodData);
    await client.query('COMMIT'); // Commit transaction

    // Localize provider-hosted images in the background, after responding.
    // Every food-creation path funnels through here, so provider imports
    // still get local copies without each caller opting in.
    trackBackgroundWork(
      localizeFoodImagesInBackground(
        created.id,
        created.images,
        foodData.user_id
      )
    );

    return created;
  } catch (error) {
    await client.query('ROLLBACK'); // Rollback transaction on error
    throw error;
  } finally {
    client.release();
  }
}
export interface FoodMatchCandidateRow {
  query_key: string;
  food_id: string;
  food_name: string;
  brand: string | null;
  user_id: string | null;
  variant_id: string;
  serving_size: number | string;
  serving_unit: string;
  calories: number | string | null;
  protein: number | string | null;
  carbs: number | string | null;
  fat: number | string | null;
  dietary_fiber: number | string | null;
  sugars: number | string | null;
  saturated_fat: number | string | null;
  polyunsaturated_fat: number | string | null;
  monounsaturated_fat: number | string | null;
  trans_fat: number | string | null;
  cholesterol: number | string | null;
  sodium: number | string | null;
  potassium: number | string | null;
  calcium: number | string | null;
  iron: number | string | null;
  vitamin_a: number | string | null;
  vitamin_c: number | string | null;
  caffeine_mg: number | string | null;
  water_ml: number | string | null;
  alcohol_g: number | string | null;
  added_sugars: number | string | null;
  abv_percent: number | string | null;
  last_used: string | null;
}

/**
 * Retrieves food-match candidates for MANY ingredient names in one query.
 *
 * Two deliberate choices:
 *
 * 1. **ILIKE, not trigram.** `pg_trgm` is not installed and adding an extension
 *    is a migration plus an ops burden on self-hosters. SQL does cheap
 *    candidate *retrieval*; the ranking happens in TypeScript
 *    (`scoreFoodMatch` in `@workspace/shared`), so it is unit-testable with no
 *    database and can be tuned without touching a query.
 * 2. **One round trip.** `unnest` + `LATERAL` fans every term out inside
 *    Postgres. Calling `searchFoods` per ingredient would acquire and release a
 *    client each time — six ingredients, six connections from a pool of ten.
 *
 * `is_quick_food = FALSE` mirrors every other food-discovery query: a quick add
 * is a deliberate "log this once, do not keep it", so it must not be offered as
 * a match. Photo-estimate ingredients are NOT quick foods — they are normal
 * foods precisely so a later photo can match and reuse them.
 */
async function findFoodMatchCandidates(
  userId: string,
  queries: { key: string; term: string }[],
  opts: { includePublic?: boolean; limitPerTerm?: number } = {}
): Promise<Map<string, FoodMatchCandidateRow[]>> {
  const grouped = new Map<string, FoodMatchCandidateRow[]>();
  const usable = queries.filter((q) => q.term && q.term.trim().length > 0);
  if (usable.length === 0) return grouped;

  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH q AS (
         SELECT * FROM unnest($2::text[], $3::text[]) AS t(key, term)
       )
       SELECT q.key AS query_key, c.*
       FROM q
       CROSS JOIN LATERAL (
         SELECT f.id AS food_id, f.name AS food_name, f.brand, f.user_id,
                fv.id AS variant_id, fv.serving_size, fv.serving_unit,
                fv.calories, fv.protein, fv.carbs, fv.fat,
                fv.dietary_fiber, fv.sugars,
                -- Selected so applying a match carries the food's real
                -- micronutrients. Omitting them would scale to 0 and blank
                -- values the matched food actually records.
                fv.saturated_fat, fv.polyunsaturated_fat,
                fv.monounsaturated_fat, fv.trans_fat, fv.cholesterol,
                fv.sodium, fv.potassium, fv.calcium, fv.iron,
                fv.vitamin_a, fv.vitamin_c,
                fv.caffeine_mg, fv.water_ml, fv.alcohol_g, fv.abv_percent,
                fv.added_sugars,
                (SELECT MAX(fe.entry_date) FROM food_entries fe
                  WHERE fe.food_id = f.id AND fe.user_id = $1) AS last_used
         FROM foods f
         JOIN food_variants fv ON fv.food_id = f.id AND fv.is_default = TRUE
         WHERE f.is_quick_food = FALSE
           AND (f.user_id = $1 OR ($4 AND f.shared_with_public = TRUE))
           AND (LOWER(f.name) = LOWER(q.term) OR f.name ILIKE '%' || q.term || '%')
         ORDER BY (LOWER(f.name) = LOWER(q.term)) DESC,
                  (f.user_id = $1) DESC,
                  last_used DESC NULLS LAST
         LIMIT $5
       ) c`,
      [
        userId,
        usable.map((q) => q.key),
        usable.map((q) => q.term),
        opts.includePublic ?? false,
        opts.limitPerTerm ?? 5,
      ]
    );
    for (const row of result.rows as FoodMatchCandidateRow[]) {
      const list = grouped.get(row.query_key);
      if (list) list.push(row);
      else grouped.set(row.query_key, [row]);
    }
    return grouped;
  } finally {
    client.release();
  }
}
async function findFoodByBarcode(
  barcode: string,
  userId: string,
  { includeFamily = true }: { includeFamily?: boolean } = {}
) {
  barcode = normalizeBarcode(barcode);
  const client = await getClient(userId);
  try {
    const familyClause = includeFamily
      ? `OR f.user_id IN (
            SELECT fa.owner_user_id
            FROM family_access fa
            WHERE fa.family_user_id = $2
              AND fa.is_active = TRUE
              AND (fa.access_end_date IS NULL OR fa.access_end_date > NOW())
              AND (
                (fa.access_permissions->>'can_view_food_library')::boolean = TRUE
                OR (fa.access_permissions->>'food_list')::boolean = TRUE
                OR (fa.access_permissions->>'can_manage_diary')::boolean = TRUE
              )
          )`
      : '';
    const result = await client.query(
      `SELECT
        f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
        f.fruit_veg_legume_percent, f.provider_nutriscore_grade, f.nutri_score_category,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE f.barcode = $1
        AND f.is_quick_food = FALSE
        AND (
          f.user_id = $2
          ${familyClause}
        )
      ORDER BY (f.user_id = $2) DESC, f.is_custom DESC NULLS LAST, f.updated_at DESC NULLS LAST, f.id ASC
      LIMIT 1`,
      [barcode, userId]
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}
/** The food an earlier request with this key already created, if any. */
async function findFoodByClientId(userId: string, clientId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE f.user_id = $1 AND f.client_id = $2`,
      [userId, clientId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}
async function selectFoodById(client: PoolClient, foodId: string) {
  const result = await client.query(
    `SELECT
      f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
      f.fruit_veg_legume_percent, f.provider_nutriscore_grade, f.nutri_score_category,
      ${DEFAULT_VARIANT_JSON_SQL}
    FROM foods f
    ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
    WHERE f.id = $1`,
    [foodId]
  );
  return result.rows[0];
}
async function getFoodById(foodId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    return await selectFoodById(client, foodId);
  } finally {
    client.release();
  }
}
async function getFoodOwnerId(foodId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const foodResult = await client.query(
      'SELECT user_id FROM foods WHERE id = $1',
      [foodId]
    );
    const ownerId = foodResult.rows[0]?.user_id;
    log('info', `getFoodOwnerId: Food ID ${foodId} owner: ${ownerId}`);
    return ownerId;
  } finally {
    client.release();
  }
}
async function updateFood(id: string, userId: string, foodData: FoodUpdate) {
  const client = await getClient(userId); // User-specific operation
  try {
    // Distinguish "barcode key omitted" (leave unchanged) from "barcode set
    // to null" (clear). COALESCE collapses the two and can't express clears.
    const barcodeKeyPresent = Object.prototype.hasOwnProperty.call(
      foodData,
      'barcode'
    );
    const barcodeValue = barcodeKeyPresent
      ? foodData.barcode
        ? normalizeBarcode(foodData.barcode)
        : null
      : null;
    // Same distinction as barcode: a user clearing their note sends
    // `notes: null`, which COALESCE would silently ignore.
    const notesKeyPresent = Object.prototype.hasOwnProperty.call(
      foodData,
      'notes'
    );
    const notesValue = notesKeyPresent
      ? (sanitizeNotes(foodData.notes) ?? null)
      : null;
    // Same again: clearing a health score input back to "unknown" sends null.
    const healthScoreInputs = sanitizeHealthScoreInputs(foodData);
    const [fvlPresent, gradePresent, categoryPresent] =
      HEALTH_SCORE_INPUT_KEYS.map((key) =>
        Object.prototype.hasOwnProperty.call(foodData, key)
      );
    const result = await client.query(
      `UPDATE foods SET
        name = COALESCE($1, name),
        is_custom = COALESCE($2, is_custom),
        brand = COALESCE($3, brand),
        barcode = CASE WHEN $4::boolean THEN $5 ELSE barcode END,
        provider_external_id = COALESCE($6, provider_external_id),
        shared_with_public = COALESCE($7, shared_with_public),
        provider_type = COALESCE($8, provider_type),
        provider_verified = COALESCE($9, provider_verified),
        is_quick_food = COALESCE($10, is_quick_food),
        images = COALESCE($11::jsonb, images),
        notes = CASE WHEN $12::boolean THEN $13 ELSE notes END,
        fruit_veg_legume_percent = CASE WHEN $15::boolean THEN $16 ELSE fruit_veg_legume_percent END,
        provider_nutriscore_grade = CASE
          WHEN $17::boolean THEN $18
          -- The provider scored its own category and fruit/veg share; a
          -- different one here makes the stored grade stale.
          WHEN ($15::boolean AND $16 IS DISTINCT FROM fruit_veg_legume_percent)
            OR ($19::boolean AND $20 IS DISTINCT FROM nutri_score_category) THEN NULL
          ELSE provider_nutriscore_grade END,
        nutri_score_category = CASE WHEN $19::boolean THEN $20 ELSE nutri_score_category END,
        updated_at = now()
      WHERE id = $14
      RETURNING *`,
      [
        foodData.name,
        foodData.is_custom,
        foodData.brand,
        barcodeKeyPresent,
        barcodeValue,
        foodData.provider_external_id,
        foodData.shared_with_public,
        foodData.provider_type,
        foodData.provider_verified,
        foodData.is_quick_food,
        // undefined => key omitted => leave images untouched
        foodData.images === undefined
          ? null
          : JSON.stringify(toImageArray(foodData.images)),
        notesKeyPresent,
        notesValue,
        id,
        fvlPresent,
        healthScoreInputs.fruit_veg_legume_percent,
        gradePresent,
        healthScoreInputs.provider_nutriscore_grade,
        categoryPresent,
        healthScoreInputs.nutri_score_category,
      ]
    );
    const updated = result.rows[0];

    // Mirror createFood: a caller that sets a provider-hosted URL here (e.g.
    // backfilling the photo onto an already-imported food) gets a local copy
    // too, rather than leaving the row permanently hotlinked. Runs in the
    // background, after responding (#3532).
    if (updated && foodData.images !== undefined) {
      trackBackgroundWork(
        localizeFoodImagesInBackground(updated.id, updated.images, userId)
      );
    }
    return updated;
  } finally {
    client.release();
  }
}
async function deleteFood(id: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM foods WHERE id = $1 RETURNING id',
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
/**
 * Appends a data-source (provider_type) filter to a WHERE clause list.
 *
 * `manual` matches foods without any data source (provider_type IS NULL),
 * a valid provider type matches foods imported from that source, and
 * `'all'` / empty / unknown values apply no filtering.
 */
function appendProviderTypeClause(
  whereClauses: string[],
  params: SqlParam[],
  providerType: string | null | undefined,
  tablePrefix: 'f.' | ''
): void {
  if (!providerType || providerType === 'all') {
    return;
  }
  if (providerType === 'manual') {
    whereClauses.push(`${tablePrefix}provider_type IS NULL`);
    return;
  }
  if (isValidProviderType(providerType)) {
    whereClauses.push(`${tablePrefix}provider_type = $${params.length + 1}`);
    params.push(providerType);
  }
}

async function getFoodsWithPagination(
  searchTerm: string | null | undefined,
  foodFilter: string | null | undefined,
  authenticatedUserId: string | null | undefined,
  limit: number,
  offset: number,
  sortBy: string | null | undefined,
  providerType?: string
) {
  const client = await getClient(authenticatedUserId); // User-specific operation
  try {
    const whereClauses = ['f.is_quick_food = FALSE'];
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch("CONCAT(f.brand, ' ', f.name)", searchTerm, 1);
    whereClauses.push(...searchClauses);
    const queryParams: SqlParam[] = [...searchParams];
    let paramIndex = nextParamIndex;

    // Handle ownership/source filtering
    if (foodFilter === 'mine') {
      whereClauses.push(`f.user_id = $${paramIndex}`);
      queryParams.push(authenticatedUserId);
      paramIndex++;
    } else if (foodFilter === 'family') {
      whereClauses.push(
        `f.user_id IS NOT NULL AND f.user_id != $${paramIndex} AND f.shared_with_public = FALSE`
      );
      queryParams.push(authenticatedUserId);
      paramIndex++;
    } else if (foodFilter === 'public') {
      whereClauses.push('f.shared_with_public = TRUE');
    } else if (foodFilter === 'system') {
      whereClauses.push('f.user_id IS NULL');
    }

    // Handle data-source filtering
    appendProviderTypeClause(whereClauses, queryParams, providerType, 'f.');
    // The helper may have appended a bind parameter; re-sync the index so
    // later LIMIT/OFFSET/exact-match placeholders don't collide with it.
    paramIndex = queryParams.length + 1;

    let query = `
      SELECT
        f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
        f.fruit_veg_legume_percent, f.provider_nutriscore_grade, f.nutri_score_category,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      WHERE ${whereClauses.join(' AND ')}
    `;
    let orderByClause = 'f.name ASC, f.id ASC';
    if (sortBy) {
      const [sortField, sortOrder] = sortBy.split(':');
      const nutritionSortFields = ['calories', 'protein', 'carbs', 'fat'];
      const allowedSortFields = ['name', ...nutritionSortFields];
      const allowedSortOrders = ['asc', 'desc'];
      if (
        allowedSortFields.includes(sortField) &&
        allowedSortOrders.includes(sortOrder)
      ) {
        if (nutritionSortFields.includes(sortField)) {
          orderByClause = `fv.${sortField} ${sortOrder.toUpperCase()} NULLS LAST, f.name ASC, f.id ASC`;
        } else {
          orderByClause = `f.${sortField} ${sortOrder.toUpperCase()}, f.id ASC`;
        }
      } else {
        log(
          'warn',
          `Invalid sortBy parameter received: ${sortBy}. Using default sort.`
        );
      }
    }
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (searchTerm) {
      const relevance = buildSqlRelevanceOrder(
        'f.name',
        "CONCAT(f.brand, ' ', f.name)",
        searchTerm,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderByClause = `${relevance.orderClause}, ${orderByClause}`;
    }
    query += ` ORDER BY ${orderByClause}`;
    query += ` LIMIT $${selectParamIndex} OFFSET $${selectParamIndex + 1}`;
    selectQueryParams.push(limit, offset);
    const foodsResult = await client.query(query, selectQueryParams);
    return foodsResult.rows;
  } finally {
    client.release();
  }
}

async function countFoods(
  searchTerm: string | null | undefined,
  foodFilter: string | null | undefined,
  authenticatedUserId: string | null | undefined,
  providerType?: string
) {
  const client = await getClient(authenticatedUserId); // User-specific operation
  try {
    const whereClauses = ['is_quick_food = FALSE'];
    const { whereClauses: searchClauses, queryParams: searchParams } =
      buildSqlSearch("CONCAT(brand, ' ', name)", searchTerm, 1);
    whereClauses.push(...searchClauses);
    const countQueryParams: SqlParam[] = [...searchParams];
    let paramIndex = countQueryParams.length + 1;

    // Handle ownership/source filtering
    if (foodFilter === 'mine') {
      whereClauses.push(`user_id = $${paramIndex}`);
      countQueryParams.push(authenticatedUserId);
      paramIndex++;
    } else if (foodFilter === 'family') {
      whereClauses.push(
        `user_id IS NOT NULL AND user_id != $${paramIndex} AND shared_with_public = FALSE`
      );
      countQueryParams.push(authenticatedUserId);
      paramIndex++;
    } else if (foodFilter === 'public') {
      whereClauses.push('shared_with_public = TRUE');
    } else if (foodFilter === 'system') {
      whereClauses.push('user_id IS NULL');
    }

    // Handle data-source filtering
    appendProviderTypeClause(whereClauses, countQueryParams, providerType, '');

    const countQuery = `
      SELECT COUNT(*)
      FROM foods
      WHERE ${whereClauses.join(' AND ')}
    `;
    const countResult = await client.query(countQuery, countQueryParams);
    return parseInt(countResult.rows[0].count, 10);
  } finally {
    client.release();
  }
}

export type FoodUsageSort =
  'auto' | 'relevance' | 'most_used' | 'recent' | 'name';

export interface FoodUsageSearchOptions {
  searchTerm?: string | null;
  // Match the food name exactly (ignoring case) instead of by words.
  exactName?: boolean;
  // First and last day (YYYY-MM-DD, inclusive) of the usage window, taken
  // from the profile's own "today" by the caller.
  sinceDate: string;
  untilDate: string;
  sort: FoodUsageSort;
  usedOnly: boolean;
  limit: number;
  offset: number;
}

// One food from searchFoodsWithUsage: the catalog columns, the default
// serving as JSON (its fields are null when the food has none) and usage.
export interface FoodUsageRow {
  id: string;
  name: string;
  brand: string | null;
  barcode: string | null;
  is_custom: boolean;
  user_id: string | null;
  shared_with_public: boolean;
  provider_external_id: string | null;
  provider_type: string | null;
  provider_verified: boolean;
  images: unknown;
  notes: string | null;
  // Inputs of the health score.
  fruit_veg_legume_percent: number | string | null;
  provider_nutriscore_grade: string | null;
  nutri_score_category: string | null;
  times_used: number;
  last_used: string | null;
  default_variant: ({ id: string | null } & Record<string, unknown>) | null;
}

export interface FoodUsageSearchResult {
  rows: FoodUsageRow[];
  totalCount: number;
  // How many of the matching foods were logged in the window.
  usedCount: number;
}

// The profile's own diary entries per food in the window. $1 = user id,
// $2/$3 = first/last day.
const FOOD_USAGE_SUBQUERY_SQL = `
  SELECT fe.food_id, COUNT(*)::int AS times_used, MAX(fe.entry_date) AS last_used
  FROM food_entries fe
  WHERE fe.user_id = $1
    AND fe.entry_date BETWEEN $2::date AND $3::date
    AND fe.food_id IS NOT NULL
  GROUP BY fe.food_id
`;

/**
 * Food search with the profile's own usage attached: times_used and
 * last_used over the window, 0/null for foods not logged in it. Opt-in for
 * the AI tools; the app's food list keeps getFoodsWithPagination.
 *
 * Sort `auto` puts close name matches (exact, prefix, whole word) first and,
 * among those, the ones logged in the window, most used first; then the
 * remaining matches. Without a search term it is usage first.
 */
async function searchFoodsWithUsage(
  userId: string,
  options: FoodUsageSearchOptions
): Promise<FoodUsageSearchResult> {
  const { sinceDate, untilDate, sort, usedOnly, limit, offset } = options;
  const searchTerm = options.searchTerm?.trim() || null;
  const client = await getClient(userId); // User-specific operation
  try {
    const params: SqlParam[] = [userId, sinceDate, untilDate];
    const whereClauses = ['f.is_quick_food = FALSE'];
    if (options.exactName) {
      // A blank exact name matches nothing, not every food.
      if (searchTerm) {
        params.push(searchTerm);
        whereClauses.push(`LOWER(f.name) = LOWER($${params.length}::text)`);
      } else {
        // Not even a food saved with an empty name.
        whereClauses.push('FALSE');
      }
    } else {
      const search = buildSqlSearch(
        "CONCAT(f.brand, ' ', f.name)",
        searchTerm,
        params.length + 1
      );
      whereClauses.push(...search.whereClauses);
      params.push(...search.queryParams);
    }
    const usageJoin = `${usedOnly ? 'JOIN' : 'LEFT JOIN'} (${FOOD_USAGE_SUBQUERY_SQL}) u ON u.food_id = f.id`;
    const whereSql = `WHERE ${whereClauses.join(' AND ')}`;

    const countResult = await client.query(
      `SELECT COUNT(*)::int AS total, COUNT(u.food_id)::int AS used
       FROM foods f ${usageJoin} ${whereSql}`,
      params
    );

    const selectParams = [...params];
    let tier: string | null = null;
    // Bind the relevance terms only when the ORDER BY uses them: Postgres
    // rejects a statement with parameters it cannot type.
    if (searchTerm && sort !== 'name') {
      const relevance = buildSqlRelevanceOrder(
        'f.name',
        "CONCAT(f.brand, ' ', f.name)",
        searchTerm,
        selectParams.length + 1
      );
      selectParams.push(...relevance.queryParams);
      tier = relevance.orderClause;
    }
    const byUsage = 'u.times_used DESC NULLS LAST, u.last_used DESC NULLS LAST';
    const byRecent =
      'u.last_used DESC NULLS LAST, u.times_used DESC NULLS LAST';
    const tail = [tier, 'f.name ASC', 'f.id ASC'].filter(Boolean).join(', ');
    let orderBy: string;
    switch (sort) {
      case 'name':
        orderBy = 'f.name ASC, f.id ASC';
        break;
      case 'relevance':
        orderBy = tail;
        break;
      case 'most_used':
        orderBy = `${byUsage}, ${tail}`;
        break;
      case 'recent':
        orderBy = `${byRecent}, ${tail}`;
        break;
      case 'auto':
      default:
        orderBy = tier
          ? `(${tier} > 2), (u.food_id IS NULL), ${byUsage}, ${tail}`
          : `(u.food_id IS NULL), ${byUsage}, ${tail}`;
    }
    selectParams.push(limit, offset);
    const rowsResult = await client.query(
      `SELECT
        f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes,
        f.fruit_veg_legume_percent, f.provider_nutriscore_grade, f.nutri_score_category,
        COALESCE(u.times_used, 0) AS times_used,
        u.last_used,
        ${DEFAULT_VARIANT_JSON_SQL}
      FROM foods f
      ${usageJoin}
      ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
      ${whereSql}
      ORDER BY ${orderBy}
      LIMIT $${selectParams.length - 1} OFFSET $${selectParams.length}`,
      selectParams
    );
    return {
      rows: rowsResult.rows,
      totalCount: countResult.rows[0].total,
      usedCount: countResult.rows[0].used,
    };
  } finally {
    client.release();
  }
}

async function getFoodDeletionImpact(
  foodId: string,
  authenticatedUserId: string
) {
  const client = await getClient(authenticatedUserId);
  const systemClient = await getSystemClient();

  try {
    const [publicFoodResult, foodOwnerResult] = await Promise.all([
      systemClient.query('SELECT shared_with_public FROM foods WHERE id = $1', [
        foodId,
      ]),
      systemClient.query('SELECT user_id FROM foods WHERE id = $1', [foodId]),
    ]);

    const isPubliclyShared =
      publicFoodResult.rows[0]?.shared_with_public || false;
    const foodOwnerId = foodOwnerResult.rows[0]?.user_id;

    // Fetch actual food entry rows for the current user (RLS-scoped)
    const currentUserEntriesResult = await client.query(
      `SELECT id, entry_date, meal_type_id 
       FROM food_entries
       WHERE food_id = $1 AND user_id = $2
       ORDER BY entry_date DESC
       LIMIT 50`,
      [foodId, authenticatedUserId]
    );

    // Fetch actual food entry rows for other users (bypass RLS)
    const otherUserEntriesResult = await systemClient.query(
      `SELECT id, entry_date, meal_type_id
       FROM food_entries
       WHERE food_id = $1 AND user_id != $2
       ORDER BY entry_date DESC
       LIMIT 50`,
      [foodId, authenticatedUserId]
    );

    const currentUserFoodEntries = currentUserEntriesResult.rows.map(
      (row: { id: string; entry_date: string; meal_type_id: string }) => ({
        id: row.id,
        entry_date: row.entry_date,
        meal_type_id: row.meal_type_id,
        isCurrentUser: true,
      })
    );

    // Other users' diary rows are counted for the impact warning but never
    // returned — their entry ids/dates belong to those users, not the caller.
    const otherUserFoodEntriesCount = otherUserEntriesResult.rows.length;

    // Structural reference counts (meals, plans, templates)
    const [
      currentUserMealFoodsResult,
      currentUserMealPlansResult,
      currentUserTemplatesResult,
      otherUserMealFoodsResult,
      otherUserMealPlansResult,
      otherUserTemplatesResult,
      otherUserActionTagsResult,
      otherUserFavoritesResult,
      otherUserRecipeMappingsResult,
      otherUserWaterContainersResult,
      otherUserShoppingListResult,
    ] = await Promise.all([
      client.query(
        'SELECT COUNT(*) FROM meal_foods mf JOIN meals m ON mf.meal_id = m.id WHERE mf.food_id = $1 AND m.user_id = $2',
        [foodId, authenticatedUserId]
      ),
      client.query(
        'SELECT COUNT(*) FROM meal_plans mp WHERE mp.food_id = $1 AND mp.user_id = $2',
        [foodId, authenticatedUserId]
      ),
      client.query(
        'SELECT COUNT(*) FROM meal_plan_template_assignments mpta JOIN meal_plan_templates mpt ON mpta.template_id = mpt.id WHERE mpta.food_id = $1 AND mpt.user_id = $2',
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        'SELECT COUNT(*) FROM meal_foods mf JOIN meals m ON mf.meal_id = m.id WHERE mf.food_id = $1 AND m.user_id != $2',
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        'SELECT COUNT(*) FROM meal_plans mp WHERE mp.food_id = $1 AND mp.user_id != $2',
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        'SELECT COUNT(*) FROM meal_plan_template_assignments mpta JOIN meal_plan_templates mpt ON mpta.template_id = mpt.id WHERE mpta.food_id = $1 AND mpt.user_id != $2',
        [foodId, authenticatedUserId]
      ),
      // An action tag stores the food id in JSON, with no foreign key, so a
      // delete would leave another account's tag pointing at nothing.
      systemClient.query(
        `SELECT COUNT(*) FROM action_tags
         WHERE action->>'type' = 'food' AND lower(action->>'food_id') = lower($1)
           AND user_id != $2`,
        [foodId, authenticatedUserId]
      ),
      // These three also point at the library row from other accounts: favorites
      // and recipe mappings cascade away with it, water containers lose their
      // linked food. Not shown as separate counts, but they must make the food
      // "used by others" so deleteFood hides it instead.
      systemClient.query(
        'SELECT COUNT(*) FROM food_favorites WHERE food_id = $1 AND user_id != $2',
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        'SELECT COUNT(*) FROM recipe_food_mappings WHERE food_id = $1 AND user_id != $2',
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        `SELECT COUNT(*) FROM user_water_containers
         WHERE (linked_food_id = $1
                OR linked_variant_id IN (SELECT id FROM food_variants WHERE food_id = $1))
           AND user_id != $2`,
        [foodId, authenticatedUserId]
      ),
      systemClient.query(
        'SELECT COUNT(*) FROM shopping_list_items WHERE food_id = $1 AND user_id != $2',
        [foodId, authenticatedUserId]
      ),
    ]);

    const mealFoodsCount =
      parseInt(currentUserMealFoodsResult.rows[0].count, 10) +
      parseInt(otherUserMealFoodsResult.rows[0].count, 10);
    const mealPlansCount =
      parseInt(currentUserMealPlansResult.rows[0].count, 10) +
      parseInt(otherUserMealPlansResult.rows[0].count, 10);
    const mealPlanTemplateAssignmentsCount =
      parseInt(currentUserTemplatesResult.rows[0].count, 10) +
      parseInt(otherUserTemplatesResult.rows[0].count, 10);

    const foodEntriesCount =
      currentUserFoodEntries.length + otherUserFoodEntriesCount;
    const currentUserReferences =
      currentUserFoodEntries.length +
      parseInt(currentUserMealFoodsResult.rows[0].count, 10) +
      parseInt(currentUserMealPlansResult.rows[0].count, 10) +
      parseInt(currentUserTemplatesResult.rows[0].count, 10);
    const otherUserReferences =
      otherUserFoodEntriesCount +
      parseInt(otherUserMealFoodsResult.rows[0].count, 10) +
      parseInt(otherUserMealPlansResult.rows[0].count, 10) +
      parseInt(otherUserTemplatesResult.rows[0].count, 10) +
      parseInt(otherUserActionTagsResult.rows[0].count, 10) +
      parseInt(otherUserFavoritesResult.rows[0].count, 10) +
      parseInt(otherUserRecipeMappingsResult.rows[0].count, 10) +
      parseInt(otherUserWaterContainersResult.rows[0].count, 10) +
      parseInt(otherUserShoppingListResult.rows[0].count, 10);

    let familySharedUsers: string[] = [];
    if (foodOwnerId === authenticatedUserId) {
      const familyAccessResult = await client.query(
        `SELECT fa.family_user_id
         FROM family_access fa
         WHERE fa.owner_user_id = $1
           AND fa.is_active = TRUE
           AND (fa.access_end_date IS NULL OR fa.access_end_date > NOW())
           AND (fa.access_permissions->>'diary')::boolean = TRUE`,
        [authenticatedUserId]
      );
      familySharedUsers = familyAccessResult.rows.map(
        (row: { family_user_id: string }) => row.family_user_id
      );
    }

    return {
      foodEntries: currentUserFoodEntries,
      foodEntriesCount,
      mealFoodsCount,
      mealPlansCount,
      mealPlanTemplateAssignmentsCount,
      totalReferences: currentUserReferences + otherUserReferences,
      currentUserReferences,
      otherUserReferences,
      isPubliclyShared,
      familySharedUsers,
    };
  } finally {
    client.release();
    systemClient.release();
  }
}
/**
 * Deletes only the current user's diary entries for a food. Backs the
 * `delete_with_history` mode alone -- a plain delete leaves the diary intact.
 *
 * Scoped to `user_id` on purpose: under family sharing another user may have
 * logged the same food, and their history is never ours to remove.
 */
async function deleteFoodEntriesForUser(
  foodId: string,
  userId: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'DELETE FROM food_entries WHERE food_id = $1 AND user_id = $2',
      [foodId, userId]
    );
    log(
      'info',
      `Deleted ${result.rowCount} food entries for food ${foodId} by user ${userId}`
    );
    return result.rowCount ?? 0;
  } finally {
    client.release();
  }
}
/**
 * Removes a food from the library along with the *composition* rows that point
 * at it (meals, meal plans, meal plan templates, variants).
 *
 * Deliberately does NOT touch food_entries. Since
 * 20260912150000_preserve_data_on_user_and_library_deletes.sql the entry's
 * food_id is ON DELETE SET NULL, and an entry carries its own snapshot
 * (food_name, brand_name, serving size, full nutrition), so diary history
 * survives the library row. Deleting entries here would pre-empt that rule and
 * destroy history -- including other users' history.
 */
async function deleteFoodAndDependencies(
  foodId: string,
  userId: string,
  today?: string,
  options: { deleteHistory?: boolean } = {}
): Promise<{ success: boolean; deletedEntries: number }> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');

    let deletedEntries = 0;

    if (options.deleteHistory) {
      // Delete all diary entries for this user referencing this food
      const entryMealsResult = await client.query(
        `
        SELECT DISTINCT food_entry_meal_id
        FROM food_entries
        WHERE food_id = $1 
          AND user_id = $2 
          AND food_entry_meal_id IS NOT NULL
      `,
        [foodId, userId]
      );
      const entryMealIds = entryMealsResult.rows.map(
        (r: { food_entry_meal_id: string }) => r.food_entry_meal_id
      );

      const entriesResult = await client.query(
        'DELETE FROM food_entries WHERE food_id = $1 AND user_id = $2',
        [foodId, userId]
      );
      deletedEntries = entriesResult.rowCount ?? 0;

      if (entryMealIds.length > 0) {
        await client.query(
          `
          DELETE FROM food_entry_meals fem
          WHERE fem.id = ANY($1::uuid[])
            AND NOT EXISTS (
              SELECT 1 FROM food_entries fe WHERE fe.food_entry_meal_id = fem.id
            )
        `,
          [entryMealIds]
        );
      }
      log(
        'info',
        `Deleted ${deletedEntries} food entries for food ${foodId} by user ${userId}`
      );
    } else if (today) {
      // 0. Delete future food entries generated from meal plan templates for this food
      const entryMealsResult = await client.query(
        `
        SELECT DISTINCT food_entry_meal_id
        FROM food_entries
        WHERE food_id = $1 
          AND user_id = $2 
          AND entry_date >= $3 
          AND meal_plan_template_id IS NOT NULL 
          AND food_entry_meal_id IS NOT NULL
      `,
        [foodId, userId, today]
      );
      const entryMealIds = entryMealsResult.rows.map(
        (r: { food_entry_meal_id: string }) => r.food_entry_meal_id
      );

      await client.query(
        `
        DELETE FROM food_entries
        WHERE food_id = $1
          AND user_id = $2
          AND entry_date >= $3
          AND meal_plan_template_id IS NOT NULL
      `,
        [foodId, userId, today]
      );

      if (entryMealIds.length > 0) {
        await client.query(
          `
          DELETE FROM food_entry_meals fem
          WHERE fem.id = ANY($1::uuid[])
            AND NOT EXISTS (
              SELECT 1 FROM food_entries fe WHERE fe.food_entry_meal_id = fem.id
            )
        `,
          [entryMealIds]
        );
      }
      log(
        'info',
        `Deleted future planned food entries for food ${foodId} starting from ${today}`
      );
    }

    // 1. Delete meal_foods referencing this food for meals owned by the current user
    await client.query(
      `
      DELETE FROM meal_foods mf
      USING meals m
      WHERE mf.meal_id = m.id
        AND mf.food_id = $1
        AND m.user_id = $2
    `,
      [foodId, userId]
    );
    log(
      'info',
      `Deleted meal foods for food ${foodId} in meals by user ${userId}`
    );
    // 2. Delete meal_plans referencing this food for the current user
    await client.query(
      'DELETE FROM meal_plans WHERE food_id = $1 AND user_id = $2',
      [foodId, userId]
    );
    log('info', `Deleted meal plans for food ${foodId} by user ${userId}`);
    // 3. Delete meal_plan_template_assignments referencing this food for templates owned by the current user
    await client.query(
      `
      DELETE FROM meal_plan_template_assignments mpta
      USING meal_plan_templates mpt
      WHERE mpta.template_id = mpt.id
        AND mpta.food_id = $1
        AND mpt.user_id = $2
    `,
      [foodId, userId]
    );
    log(
      'info',
      `Deleted meal plan template assignments for food ${foodId} in templates by user ${userId}`
    );
    // 4. Delete food variants associated with this food
    await client.query('DELETE FROM food_variants WHERE food_id = $1', [
      foodId,
    ]);
    log('info', `Deleted food variants for food ${foodId}`);
    // 5. Finally, delete the food itself
    const result = await client.query(
      'DELETE FROM foods WHERE id = $1 AND user_id = $2 RETURNING id',
      [foodId, userId]
    );
    log('info', `Deleted food ${foodId} by user ${userId}`);
    await client.query('COMMIT');
    return { success: (result.rowCount ?? 0) > 0, deletedEntries };
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error deleting food and dependencies for food ${foodId} by user ${userId}:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
// CSV/bulk import values arrive loosely typed (numbers may still be strings),
// so nutrient fields accept the raw shapes the sanitize* helpers normalize.
type NumericInput = number | string | null | undefined;
type BooleanInput = boolean | string | null | undefined;

interface BulkImportFoodData {
  name: string;
  brand?: string | null;
  is_custom?: BooleanInput;
  user_id?: string;
  shared_with_public?: BooleanInput;
  is_quick_food?: BooleanInput;
  barcode?: string | null;
  provider_external_id?: string | null;
  provider_type?: string | null;
  provider_verified?: BooleanInput;
  images?: string[] | null;
  serving_size?: NumericInput;
  serving_unit?: string | null;
  is_default?: BooleanInput;
  calories?: NumericInput;
  protein?: NumericInput;
  carbs?: NumericInput;
  fat?: NumericInput;
  saturated_fat?: NumericInput;
  polyunsaturated_fat?: NumericInput;
  monounsaturated_fat?: NumericInput;
  trans_fat?: NumericInput;
  cholesterol?: NumericInput;
  sodium?: NumericInput;
  potassium?: NumericInput;
  dietary_fiber?: NumericInput;
  sugars?: NumericInput;
  vitamin_a?: NumericInput;
  vitamin_c?: NumericInput;
  calcium?: NumericInput;
  iron?: NumericInput;
  caffeine_mg?: NumericInput;
  water_ml?: NumericInput;
  alcohol_g?: NumericInput;
  abv_percent?: NumericInput;
  added_sugars?: NumericInput;
  /** Food-level; see the health score migration. */
  fruit_veg_legume_percent?: NumericInput;
  nutri_score_category?: string | null;
  glycemic_index?: string | null;
  custom_nutrients?: Record<string, unknown> | null;
  source?: string | null;
  ai_confidence?: number | null;
  allergens?: string[] | null;
  traces?: string[] | null;
}

interface GroupedImportFood {
  name: string;
  brand?: string | null;
  is_custom: boolean;
  user_id: string;
  shared_with_public: BooleanInput;
  is_quick_food: BooleanInput;
  barcode?: string | null;
  provider_external_id?: string | null;
  provider_type?: string | null;
  provider_verified?: BooleanInput;
  images?: string[] | null;
  fruit_veg_legume_percent: number | null;
  nutri_score_category: string | null;
  variants: BulkImportFoodData[];
}

interface DuplicateFoodRow {
  id: string;
  name: string;
  brand: string | null;
}

async function createFoodsInBulk(
  userId: string,
  foodDataArray: BulkImportFoodData[],
  overwrite = false
) {
  if (!Array.isArray(foodDataArray)) {
    throw new ValidationError('Food data must be an array.');
  }
  if (foodDataArray.length > FOOD_IMPORT_MAX_ROWS) {
    throw new ValidationError(
      `Too many foods in one request (maximum ${FOOD_IMPORT_MAX_ROWS}).`
    );
  }
  class DuplicateFoodError extends Error {
    duplicates: DuplicateFoodRow[];
    constructor(message: string, duplicates: DuplicateFoodRow[]) {
      super(message);
      this.name = 'DuplicateFoodError';
      this.duplicates = duplicates;
    }
  }
  // 1. --- Grouping incoming Variants by Food (name + brand)
  // brand is nullable; normalize null/undefined/'' to '' so blank-brand foods
  // group together and match the COALESCE(brand, '') lookup below.
  const brandKey = (brand: string | null | undefined) => brand || '';
  const groupedFoods = foodDataArray.reduce(
    (acc: Record<string, GroupedImportFood>, variant: BulkImportFoodData) => {
      const key = `${variant.name}|${brandKey(variant.brand)}`;
      if (!acc[key]) {
        acc[key] = {
          name: variant.name,
          brand: variant.brand || null,
          is_custom: true,
          user_id: userId,
          shared_with_public: variant.shared_with_public || false,
          is_quick_food: variant.is_quick_food || false,
          barcode: variant.barcode || null,
          provider_external_id: variant.provider_external_id || null,
          provider_type: variant.provider_type || null,
          provider_verified: variant.provider_verified,
          images: resolveImageInput(variant),
          fruit_veg_legume_percent: null,
          nutri_score_category: null,
          variants: [],
        };
      }
      // Composition fields belong to the food, but the CSV repeats them per
      // variant row: the first row that states a value wins.
      const healthScoreInputs = sanitizeHealthScoreInputs({
        fruit_veg_legume_percent: variant.fruit_veg_legume_percent,
        nutri_score_category: variant.nutri_score_category,
      });
      acc[key].fruit_veg_legume_percent ??=
        healthScoreInputs.fruit_veg_legume_percent;
      acc[key].nutri_score_category ??= healthScoreInputs.nutri_score_category;
      if (sanitizeBoolean(variant.provider_verified) === true) {
        acc[key].provider_verified = true;
      }
      acc[key].variants.push(variant);
      return acc;
    },
    {}
  );
  const foodsToCreate = Object.values(groupedFoods);
  if (foodsToCreate.length === 0) {
    return {
      message: 'No food data provided to import.',
      createdFoods: 0,
      updatedFoods: 0,
      createdVariants: 0,
    };
  }
  if (foodsToCreate.length > FOOD_IMPORT_MAX_ROWS) {
    throw new ValidationError(
      `Too many foods in one request (maximum ${FOOD_IMPORT_MAX_ROWS}).`
    );
  }
  let totalVariantCount = 0;
  let totalImageCount = 0;
  for (const food of foodsToCreate) {
    if (food.variants.length > FOOD_IMPORT_MAX_VARIANTS_PER_FOOD) {
      throw new ValidationError(
        `Food "${food.name}" has too many variants (maximum ${FOOD_IMPORT_MAX_VARIANTS_PER_FOOD}).`
      );
    }
    totalVariantCount += food.variants.length;
    const imageCount = (food.images ?? []).filter(isDownloadableImage).length;
    if (imageCount > FOOD_IMPORT_MAX_IMAGES_PER_FOOD) {
      throw new ValidationError(
        `Food "${food.name}" lists too many images (maximum ${FOOD_IMPORT_MAX_IMAGES_PER_FOOD}).`
      );
    }
    totalImageCount += imageCount;
  }
  if (totalVariantCount > FOOD_IMPORT_MAX_TOTAL_VARIANTS) {
    throw new ValidationError(
      `Too many food variants in one request (maximum ${FOOD_IMPORT_MAX_TOTAL_VARIANTS}).`
    );
  }
  if (totalImageCount > FOOD_IMPORT_MAX_IMAGES) {
    throw new ValidationError(
      `Too many remote images in one request (maximum ${FOOD_IMPORT_MAX_IMAGES}).`
    );
  }
  // 2. Pre-flight Duplicate Check before starting the db transaction
  const potentialDuplicates = foodsToCreate.map((food) => [
    userId,
    food.name,
    brandKey(food.brand),
  ]);
  const flatValues = potentialDuplicates.flat();
  let placeholderIndex = 1;
  const placeholderString = potentialDuplicates
    .map(
      () =>
        `($${placeholderIndex++}::uuid, $${placeholderIndex++}, $${placeholderIndex++})`
    )
    .join(', ');
  const duplicateCheckQuery = `
    SELECT id, name, brand FROM foods
    WHERE (user_id, name, COALESCE(brand, '')) IN (VALUES ${placeholderString})
  `;
  const clientForDuplicateCheck = await getClient(userId);
  let existingFoods: DuplicateFoodRow[];
  try {
    const { rows } = await clientForDuplicateCheck.query(
      // User-specific check for duplicates
      duplicateCheckQuery,
      flatValues
    );
    existingFoods = rows as DuplicateFoodRow[];
  } finally {
    clientForDuplicateCheck.release();
  }
  // Map existing (name|brand) -> food id so we can overwrite in place when requested.
  const existingFoodIdByKey = new Map<string, string>(
    existingFoods.map((f) => [`${f.name}|${brandKey(f.brand)}`, f.id])
  );
  if (!overwrite && existingFoods.length > 0) {
    // Duplicates found and the user did not opt into overwriting: abort.
    throw new DuplicateFoodError(
      'The import was terminated because duplicate entries were found in your food list.',
      existingFoods
    );
  }
  // 3. Database Transaction starts here for Bulk Insert
  const txClient = await getClient(userId); // User-specific operation
  let client: PoolClient | null = txClient;
  try {
    await txClient.query('BEGIN');
    let totalFoodsCreated = 0;
    let totalFoodsUpdated = 0;
    let totalVariantsCreated = 0;
    // Downloads are deferred until after COMMIT so network latency never holds
    // the bulk transaction open.
    const pendingImageLocalization: { foodId: string; images: unknown }[] = [];
    const pendingVariantInserts: {
      foodId: string;
      variant: BulkImportFoodData;
      isDefault: boolean;
    }[] = [];
    const pendingVariantIndexByKey = new Map<string, number>();
    const OVERWRITE_NUTRIENT_FIELDS: (keyof BulkImportFoodData)[] = [
      'calories',
      'protein',
      'carbs',
      'fat',
      'saturated_fat',
      'polyunsaturated_fat',
      'monounsaturated_fat',
      'trans_fat',
      'cholesterol',
      'sodium',
      'potassium',
      'dietary_fiber',
      'sugars',
      'vitamin_a',
      'vitamin_c',
      'calcium',
      'iron',
      'caffeine_mg',
      'water_ml',
      'alcohol_g',
      'abv_percent',
    ];
    const mergePendingVariant = (
      target: BulkImportFoodData,
      incoming: BulkImportFoodData
    ): BulkImportFoodData => {
      const merged: BulkImportFoodData = { ...target };
      for (const field of OVERWRITE_NUTRIENT_FIELDS) {
        if (sanitizeNumeric(incoming[field] as NumericInput) !== null) {
          (merged as unknown as Record<string, unknown>)[field] =
            incoming[field];
        }
      }
      if (sanitizeGlycemicIndex(incoming.glycemic_index) !== null) {
        merged.glycemic_index = incoming.glycemic_index;
      }
      if (
        incoming.custom_nutrients !== undefined &&
        incoming.custom_nutrients !== null
      ) {
        merged.custom_nutrients = incoming.custom_nutrients;
      }
      if (sanitizeNumeric(incoming.added_sugars) !== null) {
        merged.added_sugars = incoming.added_sugars;
      }
      return merged;
    };
    const queuePendingVariant = ({
      foodId,
      variant,
      isDefault,
    }: {
      foodId: string;
      variant: BulkImportFoodData;
      isDefault: boolean;
    }) => {
      const key = `${foodId}|${sanitizeNumeric(variant.serving_size) ?? ''}|${variant.serving_unit ?? ''}`;
      const existingIndex = pendingVariantIndexByKey.get(key);
      if (existingIndex !== undefined) {
        const existing = pendingVariantInserts[existingIndex]!;
        existing.variant = mergePendingVariant(existing.variant, variant);
        existing.isDefault = existing.isDefault || isDefault;
        return;
      }
      pendingVariantIndexByKey.set(key, pendingVariantInserts.length);
      pendingVariantInserts.push({ foodId, variant, isDefault });
    };
    const existingFoodsToUpdate = foodsToCreate.filter((food) =>
      existingFoodIdByKey.has(`${food.name}|${brandKey(food.brand)}`)
    );
    const newFoods = foodsToCreate.filter(
      (food) => !existingFoodIdByKey.has(`${food.name}|${brandKey(food.brand)}`)
    );

    // Overwrite path: update existing foods in place, preserving lock order.
    for (const food of existingFoodsToUpdate) {
      const existingFoodId = existingFoodIdByKey.get(
        `${food.name}|${brandKey(food.brand)}`
      )!;
      await lockServingsThenFood(txClient, existingFoodId);
      const gradedBefore = await gradedInputsSnapshot(txClient, existingFoodId);
      await txClient.query(
        `UPDATE foods SET
           is_custom = $2,
           shared_with_public = $3,
           is_quick_food = $4,
           provider_verified = CASE WHEN $5 THEN TRUE ELSE provider_verified END,
           -- A missing or blank column arrives as null and keeps the stored
           -- value, like the variant nutrients below.
           fruit_veg_legume_percent = COALESCE($6, fruit_veg_legume_percent),
           nutri_score_category = COALESCE($7, nutri_score_category),
           updated_at = now()
         WHERE id = $1`,
        [
          existingFoodId,
          sanitizeBoolean(food.is_custom) ?? true,
          sanitizeBoolean(food.shared_with_public) ?? false,
          sanitizeBoolean(food.is_quick_food) ?? false,
          sanitizeBoolean(food.provider_verified) ?? false,
          food.fruit_veg_legume_percent,
          food.nutri_score_category,
        ]
      );
      totalFoodsUpdated++;
      const lastDefaultVariantIndex = food.variants.reduce(
        (last, variant, index) =>
          (sanitizeBoolean(variant.is_default) ?? true) ? index : last,
        -1
      );
      if (lastDefaultVariantIndex >= 0) {
        // Keep a single default variant per food.
        await txClient.query(
          'UPDATE food_variants SET is_default = FALSE WHERE food_id = $1',
          [existingFoodId]
        );
      }
      for (const [variantIndex, variant] of food.variants.entries()) {
        assertCustomNutrientAmounts(variant.custom_nutrients);
        const variantIsDefault = variantIndex === lastDefaultVariantIndex;
        // When overwriting, reuse a variant with the same serving so existing
        // diary entries (which reference the variant id) keep their nutrition.
        const existingVariant = (
          await txClient.query(
            `SELECT id FROM food_variants
             WHERE food_id = $1 AND serving_size = $2 AND serving_unit = $3
             LIMIT 1`,
            [
              existingFoodId,
              sanitizeNumeric(variant.serving_size),
              variant.serving_unit,
            ]
          )
        ).rows[0];
        if (existingVariant) {
          await txClient.query(
            // COALESCE, not bare assignment: a nutrient the CSV never carried
            // arrives here as undefined (the importer omits unmapped columns
            // rather than asserting zero for them), and sanitizeNumeric turns
            // that into a null parameter. Assigning it directly would wipe the
            // stored value on an overwrite import, replacing a real number with
            // NULL for every column the file happened not to include. A mapped
            // but blank cell parses to 0 on the way in, which is not null and
            // so still overwrites -- clearing a value on purpose keeps working.
            `UPDATE food_variants SET
                is_default = $2,
                calories = COALESCE($3, calories),
                protein = COALESCE($4, protein),
                carbs = COALESCE($5, carbs),
                fat = COALESCE($6, fat),
                saturated_fat = COALESCE($7, saturated_fat),
                polyunsaturated_fat = COALESCE($8, polyunsaturated_fat),
                monounsaturated_fat = COALESCE($9, monounsaturated_fat),
                trans_fat = COALESCE($10, trans_fat),
                cholesterol = COALESCE($11, cholesterol),
                sodium = COALESCE($12, sodium),
                potassium = COALESCE($13, potassium),
                dietary_fiber = COALESCE($14, dietary_fiber),
                sugars = COALESCE($15, sugars),
                vitamin_a = COALESCE($16, vitamin_a),
                vitamin_c = COALESCE($17, vitamin_c),
                calcium = COALESCE($18, calcium),
                iron = COALESCE($19, iron),
                glycemic_index = COALESCE($20, glycemic_index),
                custom_nutrients = COALESCE($21, custom_nutrients),
                caffeine_mg = COALESCE($22, caffeine_mg),
                water_ml = COALESCE($23, water_ml),
                alcohol_g = COALESCE($24, alcohol_g),
                abv_percent = COALESCE($25, abv_percent),
                added_sugars = COALESCE($26, added_sugars),
                updated_at = now()
              WHERE id = $1`,
            [
              existingVariant.id,
              variantIsDefault,
              sanitizeNumeric(variant.calories),
              sanitizeNumeric(variant.protein),
              sanitizeNumeric(variant.carbs),
              sanitizeNumeric(variant.fat),
              sanitizeNumeric(variant.saturated_fat),
              sanitizeNumeric(variant.polyunsaturated_fat),
              sanitizeNumeric(variant.monounsaturated_fat),
              sanitizeNumeric(variant.trans_fat),
              sanitizeNumeric(variant.cholesterol),
              sanitizeNumeric(variant.sodium),
              sanitizeNumeric(variant.potassium),
              sanitizeNumeric(variant.dietary_fiber),
              sanitizeNumeric(variant.sugars),
              sanitizeNumeric(variant.vitamin_a),
              sanitizeNumeric(variant.vitamin_c),
              sanitizeNumeric(variant.calcium),
              sanitizeNumeric(variant.iron),
              sanitizeGlycemicIndex(variant.glycemic_index),
              // null (not {}) so the COALESCE above keeps the stored map when
              // the import carried no custom nutrients at all.
              variant.custom_nutrients ?? null,
              sanitizeNumeric(variant.caffeine_mg),
              sanitizeNumeric(variant.water_ml),
              sanitizeNumeric(variant.alcohol_g),
              sanitizeNumeric(variant.abv_percent),
              sanitizeNumeric(variant.added_sugars),
            ]
          );
          totalVariantsCreated++;
        } else {
          queuePendingVariant({
            foodId: existingFoodId,
            variant,
            isDefault: variantIsDefault,
          });
          totalVariantsCreated++;
        }
      }
      // An overwrite that left every scoring input as it was keeps the grade.
      if (
        gradedBefore !== null &&
        (await gradedInputsSnapshot(txClient, existingFoodId)) !== gradedBefore
      ) {
        await clearProviderGrade(txClient, existingFoodId);
      }
    }

    // New foods: batch insert in chunks, then batch insert their variants.
    const FOOD_INSERT_BATCH_SIZE = 100;
    for (let i = 0; i < newFoods.length; i += FOOD_INSERT_BATCH_SIZE) {
      const batch = newFoods.slice(i, i + FOOD_INSERT_BATCH_SIZE);
      const values: unknown[] = [];
      let paramIndex = 1;
      const rows = batch.map((food) => {
        const placeholders = Array.from(
          { length: 13 },
          () => `$${paramIndex++}`
        );
        placeholders[10] = `${placeholders[10]}::jsonb`;
        values.push(
          food.name,
          food.brand,
          sanitizeBoolean(food.is_custom) ?? true,
          food.user_id,
          sanitizeBoolean(food.shared_with_public) ?? false,
          sanitizeBoolean(food.is_quick_food) ?? false,
          (food.barcode && normalizeBarcode(food.barcode)) || null,
          food.provider_external_id || null,
          food.provider_type || null,
          sanitizeBoolean(food.provider_verified) ?? false,
          JSON.stringify(resolveImageInput(food)),
          food.fruit_veg_legume_percent,
          food.nutri_score_category
        );
        return `(${placeholders.join(', ')}, now(), now())`;
      });
      const result = await txClient.query(
        `INSERT INTO foods (name, brand, is_custom, user_id, shared_with_public, is_quick_food,barcode,provider_external_id,provider_type,provider_verified, images,
           fruit_veg_legume_percent, nutri_score_category, created_at, updated_at)
         VALUES ${rows.join(', ')}
         RETURNING id, name, brand`,
        values
      );
      const insertedRows = result.rows as {
        id: string;
        name?: string;
        brand?: string | null;
      }[];
      if (insertedRows.length !== batch.length) {
        throw new Error('Bulk food insert did not return every created food.');
      }
      const hasNames = insertedRows.every(
        (row) => typeof row.name === 'string'
      );
      batch.forEach((food, index) => {
        const row = hasNames
          ? insertedRows.find(
              (candidate) =>
                candidate.name === food.name &&
                brandKey(candidate.brand) === brandKey(food.brand)
            )
          : insertedRows[index];
        if (!row?.id) {
          throw new Error('Bulk food insert did not return an id.');
        }
        const foodId = row.id;
        pendingImageLocalization.push({ foodId, images: food.images });
        totalFoodsCreated++;
        const lastDefaultIndex = food.variants.reduce(
          (last, variant, variantIndex) =>
            (sanitizeBoolean(variant.is_default) ?? true) ? variantIndex : last,
          -1
        );
        food.variants.forEach((variant, variantIndex) => {
          assertCustomNutrientAmounts(variant.custom_nutrients);
          queuePendingVariant({
            foodId,
            variant,
            isDefault: variantIndex === lastDefaultIndex,
          });
          totalVariantsCreated++;
        });
      });
    }

    // Batch insert new variants in chunks.
    const VARIANT_INSERT_BATCH_SIZE = 200;
    for (
      let i = 0;
      i < pendingVariantInserts.length;
      i += VARIANT_INSERT_BATCH_SIZE
    ) {
      const batch = pendingVariantInserts.slice(
        i,
        i + VARIANT_INSERT_BATCH_SIZE
      );
      const values: unknown[] = [];
      let paramIndex = 1;
      const rows = batch.map(({ foodId, variant, isDefault }) => {
        const placeholders = Array.from(
          { length: 32 },
          () => `$${paramIndex++}`
        );
        values.push(
          foodId,
          sanitizeNumeric(variant.serving_size),
          variant.serving_unit,
          isDefault,
          sanitizeNumeric(variant.calories),
          sanitizeNumeric(variant.protein),
          sanitizeNumeric(variant.carbs),
          sanitizeNumeric(variant.fat),
          sanitizeNumeric(variant.saturated_fat),
          sanitizeNumeric(variant.polyunsaturated_fat),
          sanitizeNumeric(variant.monounsaturated_fat),
          sanitizeNumeric(variant.trans_fat),
          sanitizeNumeric(variant.cholesterol),
          sanitizeNumeric(variant.sodium),
          sanitizeNumeric(variant.potassium),
          sanitizeNumeric(variant.dietary_fiber),
          sanitizeNumeric(variant.sugars),
          sanitizeNumeric(variant.vitamin_a),
          sanitizeNumeric(variant.vitamin_c),
          sanitizeNumeric(variant.calcium),
          sanitizeNumeric(variant.iron),
          sanitizeGlycemicIndex(variant.glycemic_index),
          variant.custom_nutrients ?? {},
          variant.source ?? 'manual',
          variant.ai_confidence ?? null,
          variant.allergens ?? null,
          variant.traces ?? null,
          sanitizeNumeric(variant.caffeine_mg),
          sanitizeNumeric(variant.water_ml),
          sanitizeNumeric(variant.alcohol_g),
          sanitizeNumeric(variant.abv_percent),
          sanitizeNumeric(variant.added_sugars)
        );
        return `(${placeholders.join(', ')}, now(), now())`;
      });
      await txClient.query(
        `INSERT INTO food_variants (
          food_id, serving_size, serving_unit, is_default, calories, protein, carbs, fat,
          saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
          cholesterol, sodium, potassium, dietary_fiber, sugars,
          vitamin_a, vitamin_c, calcium, iron, glycemic_index, custom_nutrients,
          source, ai_confidence, allergens, traces, caffeine_mg, water_ml, alcohol_g, abv_percent, added_sugars, created_at, updated_at
        ) VALUES ${rows.join(', ')}`,
        values
      );
    }
    await txClient.query('COMMIT');
    txClient.release();
    client = null;

    // Pull provider-hosted images local, in small batches so a large import
    // doesn't open hundreds of simultaneous outbound connections. The
    // transaction client is already released, so network latency never holds
    // a pooled connection open.
    const IMAGE_BATCH_SIZE = 4;
    const IMAGE_PHASE_DEADLINE_MS = 30_000;
    const IMAGE_PHASE_MAX_BYTES = 50 * 1024 * 1024;
    const deadlineAt = Date.now() + IMAGE_PHASE_DEADLINE_MS;
    const imageBudget = { remainingBytes: IMAGE_PHASE_MAX_BYTES };
    const localizedUpdates: {
      foodId: string;
      originalImages: unknown;
      images: string[];
    }[] = [];
    for (
      let i = 0;
      i < pendingImageLocalization.length;
      i += IMAGE_BATCH_SIZE
    ) {
      if (Date.now() >= deadlineAt || imageBudget.remainingBytes <= 0) {
        log(
          'warn',
          '[food] Bulk image localization stopped early: image phase budget reached.'
        );
        break;
      }
      const batch = pendingImageLocalization.slice(i, i + IMAGE_BATCH_SIZE);
      await Promise.all(
        batch.map(async ({ foodId, images }) => {
          try {
            const localized = await localizeImages(images, foodId, 'foods', {
              userId,
              deadlineAt,
              budget: imageBudget,
            });
            if (localized) {
              localizedUpdates.push({
                foodId,
                originalImages: images,
                images: localized,
              });
            }
          } catch (imageError) {
            const message =
              imageError instanceof Error
                ? imageError.message
                : String(imageError);
            log(
              'warn',
              `[food] Bulk image localization failed for ${foodId}: ${message}`
            );
          }
        })
      );
    }
    if (localizedUpdates.length > 0) {
      let imageClient: PoolClient | null = null;
      try {
        const writeClient = await getClient(userId);
        imageClient = writeClient;
        for (const { foodId, originalImages, images } of localizedUpdates) {
          try {
            // Same write as a single save: under the food's picture lock, and
            // diary entries logged since the import move to the copy too.
            await writeLocalizedFoodImages(
              writeClient,
              foodId,
              originalImages,
              images,
              userId
            );
          } catch (writeError) {
            const message =
              writeError instanceof Error
                ? writeError.message
                : String(writeError);
            log(
              'warn',
              `[food] Bulk image write-back failed for ${foodId}: ${message}`
            );
          }
        }
      } catch (clientError) {
        const message =
          clientError instanceof Error
            ? clientError.message
            : String(clientError);
        log('warn', `[food] Bulk image write-back skipped: ${message}`);
      } finally {
        imageClient?.release();
      }
    }

    return {
      message: 'Food data imported successfully.',
      createdFoods: totalFoodsCreated,
      updatedFoods: totalFoodsUpdated,
      createdVariants: totalVariantsCreated,
    };
  } catch (error) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    console.error('Error during bulk food import:', error);
    throw error;
  } finally {
    if (client) client.release();
  }
}
async function getFoodsNeedingReview(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (fe.food_id)
          fe.food_id,
          f.name AS food_name,
          fv.serving_size,
          fv.serving_unit,
          fv.calories,
          f.updated_at AS food_updated_at,
          fe.created_at AS entry_created_at,
          f.user_id AS food_owner_id
       FROM food_entries fe
       JOIN foods f ON fe.food_id = f.id
       JOIN food_variants fv ON fe.variant_id = fv.id
       WHERE fe.user_id = $1
         AND f.updated_at > fe.created_at -- Food has been updated since the entry was created
         AND NOT EXISTS (
             SELECT 1 FROM user_ignored_updates uiu
             WHERE uiu.user_id = $1
               AND uiu.variant_id = fe.variant_id
               AND uiu.ignored_at_timestamp = f.updated_at
         )
       ORDER BY fe.food_id, fe.created_at DESC`,
      [userId]
    );
    return result.rows;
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
// Name-only match for the diary CSV importer's food resolution. Restricted to
// the caller-selected scopes (own always included; family/public opt-in) on
// top of RLS visibility, so an unticked scope is never matched even if RLS
// would otherwise allow reading it. Precedence own > family > public, with
// most-recently-logged (then newest-created) breaking ties within a tier —
// picks the food a "Chicken Breast" import most likely meant among several
// same-named foods now that brand is not part of the match key.
async function findVisibleFoodByName(
  userId: string,
  foodName: string,
  scope: { family?: boolean; public?: boolean } = {}
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT f.id, f.name, f.brand, f.user_id, f.shared_with_public,
              fv.id AS default_variant_id, fv.serving_size, fv.serving_unit,
              ${DEFAULT_VARIANT_JSON_SQL}
       FROM foods f
       ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
       WHERE LOWER(f.name) = LOWER($2)
         AND f.is_quick_food = FALSE
         AND (
           f.user_id = $1
           OR ($3 AND f.user_id IS NOT NULL AND f.user_id != $1 AND f.shared_with_public = FALSE)
           OR ($4 AND f.shared_with_public = TRUE)
         )
       ORDER BY
         CASE
           WHEN f.user_id = $1 THEN 0
           WHEN f.shared_with_public = FALSE THEN 1
           ELSE 2
         END ASC,
         (SELECT MAX(fe.entry_date) FROM food_entries fe WHERE fe.food_id = f.id) DESC NULLS LAST,
         f.created_at DESC
       LIMIT 1`,
      [userId, foodName, !!scope.family, !!scope.public]
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}

async function findFoodByProviderExternalId(
  userId: string,
  providerExternalId: string,
  providerType: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      // Deliberately NOT filtered by is_quick_food, unlike the discovery
      // queries: this is a dedup lookup, and skipping a hidden row would insert
      // a duplicate alongside it. The caller is responsible for un-hiding what
      // it reuses -- see refreshExistingExternalFoodMetadata. is_quick_food is
      // selected so it can make that decision.
      `SELECT f.id, f.name, f.brand, f.barcode, f.is_custom, f.user_id, f.shared_with_public, f.provider_external_id, f.provider_type, f.provider_verified, f.images, f.notes, f.is_quick_food,
              fv.id AS default_variant_id, fv.serving_size, fv.serving_unit,
              ${DEFAULT_VARIANT_JSON_SQL}
       FROM foods f
       ${PREFERRED_DEFAULT_VARIANT_JOIN_SQL}
       WHERE f.provider_external_id = $1
         AND f.provider_type = $2
         AND f.user_id = $3
       LIMIT 1`,
      [providerExternalId, providerType, userId]
    );
    return result.rows[0] || null;
  } finally {
    client.release();
  }
}

async function updateFoodVariantNutrition(
  variantId: string,
  userId: string,
  nutritionData: FoodVariantInput
) {
  assertCustomNutrientAmounts(nutritionData.custom_nutrients);
  const client = await getClient(userId);
  try {
    // One transaction with the grade clear, as in updateFoodVariant.
    await client.query('BEGIN');
    // custom_nutrients is optional and COALESCE-guarded so existing callers
    // (e.g. health-data ingest) that omit it keep the stored value untouched.
    // added_sugars follows the same rule by key presence, so an explicit null
    // still clears it but a sync that never sends it (Garmin, CSV) does not.
    const result = await client.query(
      `UPDATE food_variants SET
        serving_size = $2,
        serving_unit = $3,
        calories = $4,
        protein = $5,
        carbs = $6,
        fat = $7,
        saturated_fat = $8,
        polyunsaturated_fat = $9,
        monounsaturated_fat = $10,
        trans_fat = $11,
        cholesterol = $12,
        sodium = $13,
        potassium = $14,
        dietary_fiber = $15,
        sugars = $16,
        vitamin_a = $17,
        vitamin_c = $18,
        calcium = $19,
        iron = $20,
        custom_nutrients = COALESCE($21::jsonb, custom_nutrients),
        caffeine_mg = $22,
        water_ml = $23,
        alcohol_g = $24,
        added_sugars = CASE WHEN $26::boolean THEN $25::numeric ELSE added_sugars END,
        updated_at = now()
      FROM ${gradedBeforeFromSql('$1')}
      WHERE food_variants.id = $1
      RETURNING food_variants.food_id, ${GRADED_NUTRIENTS_CHANGED_SQL}`,
      [
        variantId,
        sanitizeNumeric(nutritionData.serving_size),
        nutritionData.serving_unit,
        sanitizeNumeric(nutritionData.calories),
        sanitizeNumeric(nutritionData.protein),
        sanitizeNumeric(nutritionData.carbs),
        sanitizeNumeric(nutritionData.fat),
        sanitizeNumeric(nutritionData.saturated_fat),
        sanitizeNumeric(nutritionData.polyunsaturated_fat),
        sanitizeNumeric(nutritionData.monounsaturated_fat),
        sanitizeNumeric(nutritionData.trans_fat),
        sanitizeNumeric(nutritionData.cholesterol),
        sanitizeNumeric(nutritionData.sodium),
        sanitizeNumeric(nutritionData.potassium),
        sanitizeNumeric(nutritionData.dietary_fiber),
        sanitizeNumeric(nutritionData.sugars),
        sanitizeNumeric(nutritionData.vitamin_a),
        sanitizeNumeric(nutritionData.vitamin_c),
        sanitizeNumeric(nutritionData.calcium),
        sanitizeNumeric(nutritionData.iron),
        nutritionData.custom_nutrients
          ? JSON.stringify(nutritionData.custom_nutrients)
          : null,
        sanitizeNumeric(nutritionData.caffeine_mg),
        sanitizeNumeric(nutritionData.water_ml),
        sanitizeNumeric(nutritionData.alcohol_g),
        sanitizeNumeric(nutritionData.added_sugars),
        nutritionData.added_sugars !== undefined,
      ]
    );
    const updated = result.rows[0];
    if (updated?.graded_nutrients_changed) {
      await clearProviderGrade(client, updated.food_id);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Gap-fills composition values a provider re-import now supplies onto a food
 * imported before it had them. Never overwrites a stored value.
 */
async function backfillMissingComposition(
  foodId: string,
  userId: string,
  composition: Pick<
    FoodInput,
    | 'fruit_veg_legume_percent'
    | 'added_sugars'
    | 'serving_size'
    | 'serving_unit'
  >
) {
  const fruitVegLegumePercent = sanitizeFruitVegLegumePercent(
    composition.fruit_veg_legume_percent
  );
  const servingSize = Number(composition.serving_size);
  const servingUnit = composition.serving_unit?.trim();
  // Added sugars are per serving, so they can only be moved onto the stored
  // serving when both servings share a unit.
  const addedSugars =
    servingSize > 0 && servingUnit
      ? sanitizeNumeric(composition.added_sugars)
      : null;
  if (fruitVegLegumePercent === null && addedSugars === null) {
    return false;
  }
  let changed = false;
  const client = await getClient(userId);
  try {
    if (fruitVegLegumePercent !== null) {
      const result = await client.query(
        // The stored grade was scored without this share.
        `UPDATE foods SET fruit_veg_legume_percent = $2,
           provider_nutriscore_grade = NULL, updated_at = now()
         WHERE id = $1 AND fruit_veg_legume_percent IS NULL`,
        [foodId, fruitVegLegumePercent]
      );
      changed = (result.rowCount ?? 0) > 0;
    }
    if (addedSugars !== null) {
      const result = await client.query(
        `UPDATE food_variants
         SET added_sugars = $2::numeric * serving_size / $3::numeric, updated_at = now()
         WHERE food_id = $1 AND is_default = TRUE AND added_sugars IS NULL
           AND lower(serving_unit) = lower($4)`,
        [foodId, addedSugars, servingSize, servingUnit]
      );
      changed = changed || (result.rowCount ?? 0) > 0;
    }
  } finally {
    client.release();
  }
  return changed;
}

/**
 * The food and its graded-inputs snapshot from one database snapshot, so the
 * food checked against a provider is the one the snapshot describes.
 */
async function getFoodWithGradedInputs(foodId: string, userId: string) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const food = await selectFoodById(client, foodId);
    const inputs = await gradedInputsSnapshot(client, foodId);
    await client.query('COMMIT');
    return { food, inputs };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Stores a provider grade checked against `expectedInputs`, unless an edit
 * landed while the provider was being asked. Returns whether it was stored.
 */
async function restoreProviderGrade(
  foodId: string,
  userId: string,
  grade: string,
  expectedInputs: string
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Only the food row: a serving edit locks its servings and then this row
    // (clearProviderGrade), so it either commits before the snapshot below or
    // waits here and then clears the grade written now. Locking the servings
    // too would deadlock against an edit that switches the default.
    const locked = await client.query(
      'SELECT provider_nutriscore_grade FROM foods WHERE id = $1 FOR UPDATE',
      [foodId]
    );
    const unchanged =
      locked.rows[0] &&
      locked.rows[0].provider_nutriscore_grade === null &&
      (await gradedInputsSnapshot(client, foodId)) === expectedInputs;
    if (unchanged) {
      await client.query(
        'UPDATE foods SET provider_nutriscore_grade = $2, updated_at = now() WHERE id = $1',
        [foodId, grade]
      );
    }
    await client.query('COMMIT');
    return Boolean(unchanged);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export { backfillMissingComposition };
export { sanitizeGlycemicIndex };
export { parseNumeric };
export { sanitizeNumeric };
export { localizeFoodImagesInBackground };
export { sanitizeNutrientFields };
export { sanitizeBoolean };
export { searchFoods };
export { createFood };
export { findFoodByBarcode };
export { findVisibleFoodByName };
export { findFoodByProviderExternalId };
export { updateFoodVariantNutrition };
export { getFoodById };
export { findFoodByClientId };
export { getFoodOwnerId };
export { updateFood };
export { deleteFood };
export { getFoodsWithPagination };
export { countFoods };
export { searchFoodsWithUsage };
export { getFoodDeletionImpact };
export { createFoodsInBulk };
export { createFoodWithClient };
export { findFoodMatchCandidates };
export type { BulkImportFoodData };
export { getFoodsNeedingReview };
export { clearUserIgnoredUpdate };
export { deleteFoodAndDependencies };
export { deleteFoodEntriesForUser };
export default {
  createFoodWithClient,
  findFoodMatchCandidates,
  localizeFoodImagesInBackground,
  sanitizeGlycemicIndex,
  sanitizeNumeric,
  sanitizeBoolean,
  searchFoods,
  createFood,
  findFoodByBarcode,
  findVisibleFoodByName,
  findFoodByProviderExternalId,
  updateFoodVariantNutrition,
  backfillMissingComposition,
  getFoodWithGradedInputs,
  restoreProviderGrade,
  getFoodById,
  findFoodByClientId,
  getFoodOwnerId,
  updateFood,
  deleteFood,
  getFoodsWithPagination,
  countFoods,
  searchFoodsWithUsage,
  getFoodDeletionImpact,
  createFoodsInBulk,
  getFoodsNeedingReview,
  clearUserIgnoredUpdate,
  deleteFoodAndDependencies,
  deleteFoodEntriesForUser,
};
