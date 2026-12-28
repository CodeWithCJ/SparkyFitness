import { getClient, getSystemClient } from '../db/poolManager.js';
import { lockImageSnapshotSource } from './diaryImageSnapshotLock.js';
import { sanitizeNotes } from '@workspace/shared';
import type { PoolClient } from 'pg';
import type {
  MealInput,
  MealFoodInput,
  MealPlanInput,
  FoodEntryInput,
  FoodEntrySnapshot,
} from '../types/nutrition.js';

/** A value bound into a parameterised query. */
type SqlParam = string | number | boolean | null | undefined;

/** An ingredient row read back from `meal_foods`, joined to its meal. */
interface MealFoodRow {
  id: string;
  meal_id: string;
  [column: string]: unknown;
}

/**
 * A meal row as read back from a query. Columns vary by call site, so the
 * index signature keeps arbitrary selected columns reachable without `any`.
 */
interface MealRow {
  id: string;
  foods?: unknown[];
  [column: string]: unknown;
}

import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
import {
  buildSqlSearch,
  buildSqlRelevanceOrder,
} from '../utils/dbSearchHelper.js';
import {
  localizeImages,
  savedCopiesPresent,
  toImageArray,
} from '../utils/imageLocalizer.js';
// --- Helpers ---
// Shared column list + joins for reading a meal's ingredient rows (meal_foods).
// A row is polymorphic (item_type 'food' | 'meal'): food rows carry the food
// nutrition snapshot (falling back to the live variant), meal rows carry the
// linked child meal's identity/serving metadata for the client to resolve. The
// default read retains that fallback; explicit snapshot reads preserve nulls.
const MEAL_SNAPSHOT_COLUMNS = [
  'serving_size',
  'serving_unit',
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
  'added_sugars',
  'glycemic_index',
  'custom_nutrients',
] as const;
// Nutrition sync must retain unknown saved values instead of borrowing later
// library corrections. Ordinary meal views keep their existing fallback.
// Unknown added sugars are common, so their live fallback is taken only when
// the variant still has the snapshot's serving; otherwise the pair would mix bases.
const SAME_SERVING_FALLBACK_COLUMNS: ReadonlySet<string> = new Set([
  'added_sugars',
]);
function liveFallback(column: string): string {
  if (!SAME_SERVING_FALLBACK_COLUMNS.has(column)) return `fv.${column}`;
  // Compare the serving the row reports (snapshot, else live) with the variant's.
  return `CASE WHEN COALESCE(mf.serving_size, fv.serving_size) = fv.serving_size AND COALESCE(mf.serving_unit, fv.serving_unit) IS NOT DISTINCT FROM fv.serving_unit THEN fv.${column} END`;
}
function mealFoodsSelect(snapshotOnly: boolean): string {
  const nutrition = MEAL_SNAPSHOT_COLUMNS.map(
    (column) =>
      `${snapshotOnly ? `mf.${column}` : `COALESCE(mf.${column}, ${liveFallback(column)})`} AS ${column}`
  ).join(',\n         ');
  return `
  SELECT mf.id, mf.meal_id, mf.food_id, mf.child_meal_id, mf.item_type,
         mf.variant_id, mf.quantity, mf.unit,
         f.name AS food_name, f.brand,
         cm.name AS child_meal_name,
         cm.serving_size AS child_meal_serving_size,
         cm.serving_unit AS child_meal_serving_unit,
         cm.total_servings AS child_meal_total_servings,
         ${nutrition}
  FROM meal_foods mf
  LEFT JOIN foods f ON mf.food_id = f.id
  LEFT JOIN food_variants fv ON mf.variant_id = fv.id
  LEFT JOIN meals cm ON mf.child_meal_id = cm.id`;
}
const MEAL_FOODS_SELECT = mealFoodsSelect(false);
const MEAL_FOODS_SNAPSHOT_SELECT = mealFoodsSelect(true);

// Attach the ordered ingredient list (foods and linked meals) to each meal in
// a single round-trip. Used by every meal read path.
async function attachFoodsToMeals(
  client: PoolClient,
  meals: MealRow[],
  snapshotOnly = false
) {
  if (meals.length === 0) return meals;
  const mealIds = meals.map((m: MealRow) => m.id);
  const mealFoodsResult = await client.query(
    `${snapshotOnly ? MEAL_FOODS_SNAPSHOT_SELECT : MEAL_FOODS_SELECT} WHERE mf.meal_id = ANY($1::uuid[])`,
    [mealIds]
  );
  // Group the ingredient rows by their meal so each meal gets its own list.
  const foodsByMealId: Record<string, MealFoodRow[]> = {};
  for (const food of mealFoodsResult.rows as MealFoodRow[]) {
    const bucket = (foodsByMealId[food.meal_id] ??= []);
    bucket.push(food);
  }
  for (const meal of meals) {
    meal.foods = foodsByMealId[meal.id] ?? [];
  }
  return meals;
}
// Normalizes an ingredient (a food or a linked child meal) into the ordered
// meal_foods INSERT value tuple. item_type is derived from which reference is
// present; meal rows null out food_id/variant_id but may still carry an
// aggregated nutrition snapshot for the linked meal.
function buildMealFoodValues(mealId: string) {
  return (item: MealFoodInput) => {
    const isChildMeal =
      item.item_type === 'meal' || (!!item.child_meal_id && !item.food_id);
    return [
      mealId,
      isChildMeal ? null : item.food_id,
      isChildMeal ? item.child_meal_id : null,
      isChildMeal ? 'meal' : 'food',
      isChildMeal ? null : (item.variant_id ?? null),
      item.quantity,
      item.unit,
      item.serving_size ?? null,
      item.serving_unit ?? null,
      item.calories ?? null,
      item.protein ?? null,
      item.carbs ?? null,
      item.fat ?? null,
      item.saturated_fat ?? null,
      item.polyunsaturated_fat ?? null,
      item.monounsaturated_fat ?? null,
      item.trans_fat ?? null,
      item.cholesterol ?? null,
      item.sodium ?? null,
      item.potassium ?? null,
      item.dietary_fiber ?? null,
      item.sugars ?? null,
      item.vitamin_a ?? null,
      item.vitamin_c ?? null,
      item.calcium ?? null,
      item.iron ?? null,
      item.glycemic_index ?? null,
      item.custom_nutrients ?? null,
      item.caffeine_mg ?? null,
      item.water_ml ?? null,
      item.alcohol_g ?? null,
      item.added_sugars ?? null,
    ];
  };
}
// --- Meal Template CRUD Operations ---
/**
 * Downloads a saved meal's externally-hosted images (and pictures served
 * through a recipe provider) into uploads and writes the local paths back.
 * Run after the meal is committed and no pooled connection is held, so network
 * latency never blocks the database. Failures keep the original values.
 *
 * @returns the images the meal holds afterwards.
 */
async function localizeMealImages(
  mealId: string,
  userId: string | undefined,
  images: unknown
): Promise<unknown> {
  try {
    const localizedImages = await localizeImages(images, mealId, 'meals', {
      userId,
    });
    if (!localizedImages) return images;
    const updateClient = await getClient(userId);
    try {
      await updateClient.query('BEGIN');
      // Waits for meals being logged from this template and holds new ones
      // back until COMMIT, so none keeps the pre-download value
      // (models/diaryImageSnapshotLock.ts).
      await lockImageSnapshotSource(updateClient, 'meal', mealId);
      // See writeLocalizedFoodImages: a copy removed by cleanup in between is
      // never handed out.
      if (!(await savedCopiesPresent(images, localizedImages))) {
        log(
          'warn',
          `[meal] A saved picture of ${mealId} was removed before it was stored; keeping the original value`
        );
        await updateClient.query('ROLLBACK');
        return images;
      }
      const write = await updateClient.query(
        'UPDATE meals SET images = $1::jsonb WHERE id = $2 AND images = $3::jsonb',
        [
          JSON.stringify(localizedImages),
          mealId,
          JSON.stringify(toImageArray(images)),
        ]
      );
      const mealUpdated = (write.rowCount ?? 0) > 0;
      if (!mealUpdated) {
        log(
          'debug',
          `[meal] Images for ${mealId} changed before localization finished; keeping the newer value`
        );
      }
      // Meals logged from the template copied the pre-download value into
      // food_entry_meals; move the ones still holding it to the local copy of
      // the same picture, even when the meal was edited meanwhile (see
      // food.ts). Best effort: a failure here keeps the meal's own update and
      // leaves those rows on the route path, which still loads for anyone who
      // can use the provider.
      await updateClient.query('SAVEPOINT refresh_logged_meal_images');
      try {
        const logged = await updateClient.query(
          'UPDATE food_entry_meals SET images = $1::jsonb WHERE meal_template_id = $2 AND images = $3::jsonb',
          [
            JSON.stringify(localizedImages),
            mealId,
            JSON.stringify(toImageArray(images)),
          ]
        );
        log(
          'debug',
          `[meal] Refreshed images of ${logged.rowCount ?? 0} logged meals for ${mealId}`
        );
      } catch (refreshError) {
        await updateClient.query(
          'ROLLBACK TO SAVEPOINT refresh_logged_meal_images'
        );
        log(
          'warn',
          `[meal] Could not refresh logged meal images for ${mealId}:`,
          refreshError
        );
      }
      await updateClient.query('COMMIT');
      return mealUpdated ? localizedImages : images;
    } catch (writeError) {
      await updateClient.query('ROLLBACK').catch(() => {});
      throw writeError;
    } finally {
      updateClient.release();
    }
  } catch (imageError) {
    // The meal is already committed; keep it and leave the original values.
    log('warn', 'Error localizing meal images:', imageError);
    return images;
  }
}

async function createMeal(mealData: MealInput, transactionClient?: PoolClient) {
  const client = transactionClient ?? (await getClient(mealData.user_id)); // User-specific operation
  let committed = false;
  let released = false;
  try {
    if (!transactionClient) await client.query('BEGIN');
    const mealResult = await client.query(
      `INSERT INTO meals (user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13::text[], $14::jsonb, now(), now()) RETURNING id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at`,
      [
        mealData.user_id,
        mealData.name,
        mealData.description,
        mealData.is_public,
        mealData.serving_size,
        mealData.serving_unit,
        mealData.total_servings,
        JSON.stringify(toImageArray(mealData.images)),
        sanitizeNotes(mealData.notes) ?? null,
        mealData.prep_minutes ?? null,
        mealData.cook_minutes ?? null,
        mealData.source_url ?? null,
        mealData.tags ?? [],
        JSON.stringify(mealData.recipe_steps ?? []),
      ]
    );
    const newMeal = mealResult.rows[0];
    if (mealData.foods && mealData.foods.length > 0) {
      const mealFoodsValues = mealData.foods.map(
        buildMealFoodValues(newMeal.id)
      );
      const mealFoodsQuery = format(
        `INSERT INTO meal_foods (
           meal_id, food_id, child_meal_id, item_type, variant_id, quantity, unit,
           serving_size, serving_unit, calories, protein, carbs, fat,
           saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
           cholesterol, sodium, potassium, dietary_fiber, sugars,
           vitamin_a, vitamin_c, calcium, iron, glycemic_index,
           custom_nutrients, caffeine_mg, water_ml, alcohol_g, added_sugars
         ) VALUES %L RETURNING id`,
        mealFoodsValues
      );
      await client.query(mealFoodsQuery);
    }
    if (!transactionClient) {
      await client.query('COMMIT');
      committed = true;
      client.release();
      released = true;
    }
    if (transactionClient) return newMeal;

    // Pull any externally-hosted images local once the meal has an id. The
    // transaction client is already released, so network latency never holds
    // a pooled connection open.
    newMeal.images = await localizeMealImages(
      newMeal.id,
      mealData.user_id,
      newMeal.images
    );

    return newMeal;
  } catch (error) {
    if (!transactionClient && !committed && !released) {
      await client.query('ROLLBACK');
    }
    log('error', 'Error creating meal:', error);
    throw error;
  } finally {
    if (!transactionClient && !released) client.release();
  }
}
async function getMeals(userId: string, filter = 'all') {
  const client = await getClient(userId); // User-specific operation
  try {
    let query = `
      SELECT id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at
      FROM meals
      WHERE 1=1`; // Start with a true condition to easily append AND clauses
    const queryParams = [];
    if (filter === 'mine') {
      query += ' AND user_id = $1';
      queryParams.push(userId);
    }
    // For 'family' and 'public' filters, separate functions will be called in mealService
    query += ' ORDER BY name ASC';
    const result = await client.query(query, queryParams);
    // Await so attachFoodsToMeals' queries finish before finally releases the client.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function searchMeals(
  searchTerm: string | null | undefined,
  userId: string | null | undefined,
  limit: number | null = null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('name', searchTerm, 1);
    const whereClauses: string[] = [...searchClauses];
    const queryParams: SqlParam[] = [...searchParams];
    const paramIndex = nextParamIndex;

    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    let orderClause = 'name ASC';
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (searchTerm) {
      const relevance = buildSqlRelevanceOrder(
        'name',
        'name',
        searchTerm,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderClause = `${relevance.orderClause}, name ASC`;
    }

    let query = `
      SELECT id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps
      FROM meals
      ${whereSql}
      ORDER BY ${orderClause}`;

    if (limit !== null) {
      query += ` LIMIT $${selectParamIndex}`;
      selectQueryParams.push(limit);
    }
    const result = await client.query(query, selectQueryParams);
    // Await so attachFoodsToMeals' queries finish before finally releases the client.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function getMealById(
  mealId: string,
  userId: string,
  transactionClient?: PoolClient,
  options: { snapshotOnly?: boolean } = {}
) {
  const client = transactionClient ?? (await getClient(userId)); // User-specific operation (RLS will handle access)
  try {
    const mealResult = await client.query(
      `SELECT id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at
       FROM meals WHERE id = $1`,
      [mealId]
    );
    const meal = mealResult.rows[0];
    if (meal) {
      await attachFoodsToMeals(client, [meal], options.snapshotOnly);
    }
    return meal;
  } finally {
    if (!transactionClient) client.release();
  }
}
async function updateMeal(
  mealId: string,
  userId: string,
  updateData: MealInput
) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    const notesKeyPresent = Object.prototype.hasOwnProperty.call(
      updateData,
      'notes'
    );
    const notesValue = notesKeyPresent
      ? (sanitizeNotes(updateData.notes) ?? null)
      : null;
    const result = await client.query(
      `UPDATE meals SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        is_public = COALESCE($3, is_public),
        serving_size = COALESCE($4, serving_size),
        serving_unit = COALESCE($5, serving_unit),
        total_servings = COALESCE($6, total_servings),
        images = COALESCE($7::jsonb, images),
        notes = CASE WHEN $8::boolean THEN $9 ELSE notes END,
        prep_minutes = CASE WHEN $11::boolean THEN $12::integer ELSE prep_minutes END,
        cook_minutes = CASE WHEN $13::boolean THEN $14::integer ELSE cook_minutes END,
        source_url = CASE WHEN $15::boolean THEN $16::text ELSE source_url END,
        tags = COALESCE($17::text[], tags),
        recipe_steps = COALESCE($18::jsonb, recipe_steps),
        updated_at = now()
       WHERE id = $10
       RETURNING id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at`,
      [
        updateData.name,
        updateData.description,
        updateData.is_public,
        updateData.serving_size,
        updateData.serving_unit,
        updateData.total_servings,
        // undefined => key omitted => leave images untouched
        updateData.images === undefined
          ? null
          : JSON.stringify(toImageArray(updateData.images)),
        // COALESCE cannot express "clear to null", and a user deleting their
        // note must be able to. Key presence decides; see models/food.ts.
        notesKeyPresent,
        notesValue,
        mealId,
        // Recipe fields: an omitted key leaves the stored value, null clears a
        // time or the source, and an empty array clears tags or steps.
        updateData.prep_minutes !== undefined,
        updateData.prep_minutes ?? null,
        updateData.cook_minutes !== undefined,
        updateData.cook_minutes ?? null,
        updateData.source_url !== undefined,
        updateData.source_url ?? null,
        updateData.tags ?? null,
        updateData.recipe_steps === undefined
          ? null
          : JSON.stringify(updateData.recipe_steps),
      ]
    );
    const updatedMeal = result.rows[0];
    if (updatedMeal && updateData.foods !== undefined) {
      // Delete existing meal_foods for this meal
      await client.query('DELETE FROM meal_foods WHERE meal_id = $1', [mealId]);
      // Insert new meal_foods
      if (updateData.foods.length > 0) {
        const mealFoodsValues = updateData.foods.map(
          buildMealFoodValues(mealId)
        );
        const mealFoodsQuery = format(
          `INSERT INTO meal_foods (
             meal_id, food_id, child_meal_id, item_type, variant_id, quantity, unit,
             serving_size, serving_unit, calories, protein, carbs, fat,
             saturated_fat, polyunsaturated_fat, monounsaturated_fat, trans_fat,
             cholesterol, sodium, potassium, dietary_fiber, sugars,
             vitamin_a, vitamin_c, calcium, iron, glycemic_index,
             custom_nutrients, caffeine_mg, water_ml, alcohol_g, added_sugars
           ) VALUES %L RETURNING id`,
          mealFoodsValues
        );
        await client.query(mealFoodsQuery);
      }
    }
    await client.query('COMMIT');
    return updatedMeal;
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', `Error updating meal ${mealId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}
async function deleteMeal(mealId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    // meal_foods will be cascade deleted due to ON DELETE CASCADE on meal_id
    const result = await client.query(
      'DELETE FROM meals WHERE id = $1 RETURNING id',
      [mealId]
    );
    await client.query('COMMIT');
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', `Error deleting meal ${mealId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}
// --- Meal Plan CRUD Operations ---
async function createMealPlanEntry(planData: MealPlanInput) {
  const client = await getClient(planData.user_id); // User-specific operation
  try {
    let mealTypeId = planData.meal_type_id;
    if (!mealTypeId && planData.meal_type) {
      const typeRes = await client.query(
        'SELECT id FROM meal_types WHERE LOWER(name) = LOWER($1)',
        [planData.meal_type]
      );
      if (typeRes.rows.length > 0) mealTypeId = typeRes.rows[0].id;
      else throw new Error(`Invalid meal type: ${planData.meal_type}`);
    }
    const result = await client.query(
      `INSERT INTO meal_plans (user_id, meal_id, food_id, variant_id, quantity, unit, plan_date, meal_type_id, is_template, template_name, day_of_week, meal_plan_template_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now(), now()) RETURNING *`,
      [
        planData.user_id,
        planData.meal_id,
        planData.food_id,
        planData.variant_id,
        planData.quantity,
        planData.unit,
        planData.plan_date,
        mealTypeId,
        planData.is_template,
        planData.template_name,
        planData.day_of_week,
        planData.meal_plan_template_id,
      ]
    );
    return result.rows[0];
  } catch (error) {
    log('error', 'Error creating meal plan entry:', error);
    throw error;
  } finally {
    client.release();
  }
}
async function getMealPlanEntries(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT
        mp.id, 
        mp.user_id, 
        mp.meal_id, 
        mp.food_id, 
        mp.variant_id, 
        mp.quantity, 
        mp.unit,
        mp.logged_food_entry_id,
        mp.logged_food_entry_meal_id,
        mp.plan_date,  
        mt.name AS meal_type, 
        mp.meal_type_id,
        mp.is_template, 
        mp.template_name, 
        mp.day_of_week,
        m.name AS meal_name, 
        m.description AS meal_description,
        f.name AS food_name, 
        f.brand AS food_brand,
        fv.serving_size, 
        fv.serving_unit, 
        fv.calories, 
        fv.protein, 
        fv.carbs, 
        fv.fat
       FROM meal_plans mp
       LEFT JOIN meal_types mt ON mp.meal_type_id = mt.id
       LEFT JOIN meals m ON mp.meal_id = m.id
       LEFT JOIN foods f ON mp.food_id = f.id
       LEFT JOIN food_variants fv ON mp.variant_id = fv.id
       WHERE mp.plan_date BETWEEN $1 AND $2
       ORDER BY mp.plan_date, mt.sort_order ASC`,
      [startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function updateMealPlanEntry(
  planId: string,
  userId: string,
  updateData: MealPlanInput
) {
  const client = await getClient(userId); // User-specific operation
  try {
    let mealTypeId = updateData.meal_type_id;
    if (!mealTypeId && updateData.meal_type) {
      const typeRes = await client.query(
        'SELECT id FROM meal_types WHERE LOWER(name) = LOWER($1)',
        [updateData.meal_type]
      );
      if (typeRes.rows.length > 0) mealTypeId = typeRes.rows[0].id;
    }
    const result = await client.query(
      `UPDATE meal_plans SET
        meal_id = COALESCE($1, meal_id),
        food_id = COALESCE($2, food_id),
        variant_id = COALESCE($3, variant_id),
        quantity = COALESCE($4, quantity),
        unit = COALESCE($5, unit),
        plan_date = COALESCE($6, plan_date),
        meal_type_id = COALESCE($7, meal_type_id),
        is_template = COALESCE($8, is_template),
        template_name = COALESCE($9, template_name),
        day_of_week = COALESCE($10, day_of_week),
        meal_plan_template_id = COALESCE($11, meal_plan_template_id),
        updated_at = now()
       WHERE id = $12
       RETURNING *`,
      [
        updateData.meal_id,
        updateData.food_id,
        updateData.variant_id,
        updateData.quantity,
        updateData.unit,
        updateData.plan_date,
        mealTypeId,
        updateData.is_template,
        updateData.template_name,
        updateData.day_of_week,
        updateData.meal_plan_template_id,
        planId,
      ]
    );
    return result.rows[0];
  } catch (error) {
    log('error', `Error updating meal plan entry ${planId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}
async function deleteMealPlanEntry(planId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM meal_plans WHERE id = $1 RETURNING id',
      [planId]
    );
    return result.rowCount > 0;
  } catch (error) {
    log('error', `Error deleting meal plan entry ${planId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}
async function getMealPlanEntryById(planId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT
        mp.id, 
        mp.user_id, 
        mp.meal_id, 
        mp.food_id, 
        mp.variant_id, 
        mp.quantity, 
        mp.unit,
        mp.plan_date, 
        mp.is_template,
        mt.name AS meal_type, 
        mp.meal_type_id,
        m.name AS meal_name,
        f.name AS food_name
       FROM meal_plans mp
       LEFT JOIN meal_types mt ON mp.meal_type_id = mt.id
       LEFT JOIN meals m ON mp.meal_id = m.id
       LEFT JOIN foods f ON mp.food_id = f.id
       WHERE mp.id = $1`,
      [planId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// --- Helper for logging meal plan to food entries ---
async function createFoodEntryFromMealPlan(entryData: FoodEntryInput) {
  const client = await getClient(entryData.user_id); // User-specific operation
  try {
    let mealTypeId = entryData.meal_type_id;
    if (!mealTypeId && entryData.meal_type) {
      const typeRes = await client.query(
        'SELECT id FROM meal_types WHERE LOWER(name) = LOWER($1)',
        [entryData.meal_type]
      );
      if (typeRes.rows.length > 0) mealTypeId = typeRes.rows[0].id;
      else throw new Error(`Invalid meal type: ${entryData.meal_type}`);
    }
    const result = await client.query(
      `INSERT INTO food_entries (user_id, food_id, meal_type_id, quantity, unit, entry_date, variant_id, meal_plan_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now()) RETURNING *`,
      [
        entryData.user_id,
        entryData.food_id,
        mealTypeId,
        entryData.quantity,
        entryData.unit,
        entryData.entry_date,
        entryData.variant_id,
        entryData.meal_plan_id,
      ]
    );
    return result.rows[0];
  } catch (error) {
    log('error', 'Error creating food entry from meal plan:', error);
    throw error;
  } finally {
    client.release();
  }
}
async function deleteMealPlanEntriesByTemplateId(
  templateId: string,
  userId: string
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      'DELETE FROM meal_plans WHERE meal_plan_template_id = $1 RETURNING id',
      [templateId]
    );
    return result.rowCount;
  } catch (error) {
    log(
      'error',
      `Error deleting meal plan entries for template ${templateId}:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
async function getRecentMeals(userId: string, limit = 3) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `WITH recent_usage AS (
        SELECT
          fe.meal_id,
          fe.entry_date,
          fe.created_at
        FROM food_entries fe
        WHERE fe.user_id = $1
          AND fe.meal_id IS NOT NULL
        UNION ALL
        SELECT
          fem.meal_template_id AS meal_id,
          fem.entry_date,
          fem.created_at
        FROM food_entry_meals fem
        WHERE fem.user_id = $1
          AND fem.meal_template_id IS NOT NULL
      ),
      latest_usage AS (
        SELECT DISTINCT ON (meal_id)
          meal_id,
          entry_date AS last_used_date,
          created_at AS last_used_at
        FROM recent_usage
        ORDER BY meal_id, entry_date DESC, created_at DESC
      )
      SELECT
        m.id,
        m.user_id,
        m.name,
        m.description,
        m.is_public,
        m.serving_size,
        m.serving_unit,
        m.total_servings,
        m.images,
        m.notes,
        m.prep_minutes,
        m.cook_minutes,
        m.source_url,
        m.tags,
        m.recipe_steps,
        m.created_at,
        m.updated_at,
        lu.last_used_date
      FROM latest_usage lu
      JOIN meals m ON m.id = lu.meal_id
      ORDER BY lu.last_used_date DESC, lu.last_used_at DESC, m.name ASC
      LIMIT $2`,
      [userId, limit]
    );
    // await before returning: attachFoodsToMeals runs more queries on `client`,
    // and the finally below releases it. Returning the un-awaited promise would
    // release the client back to the pool before those queries finish.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function getTopMeals(userId: string, limit = 3) {
  const client = await getClient(userId); // User-specific operation
  try {
    // "Top meals" = the meals this user logs most often, ranked by how many
    // times they have been logged. Usage is counted over the same two sources
    // as getRecentMeals: meals logged directly (food_entries.meal_id) and meals
    // logged as a template (food_entry_meals.meal_template_id).
    //
    // Join meals first, then GROUP/LIMIT, so the LIMIT is applied to *active*
    // meals only. A frequently logged meal that was later deleted still leaves
    // its id in the usage history; limiting before the join would let those
    // dead ids take top slots and then get dropped by the inner join, returning
    // fewer than `limit` (or zero) results. (Matches getRecentMeals' ordering.)
    const result = await client.query(
      `WITH meal_usage AS (
        SELECT fe.meal_id AS meal_id
        FROM food_entries fe
        WHERE fe.user_id = $1
          AND fe.meal_id IS NOT NULL
        UNION ALL
        SELECT fem.meal_template_id AS meal_id
        FROM food_entry_meals fem
        WHERE fem.user_id = $1
          AND fem.meal_template_id IS NOT NULL
      )
      SELECT
        m.id,
        m.user_id,
        m.name,
        m.description,
        m.is_public,
        m.serving_size,
        m.serving_unit,
        m.total_servings,
        m.images,
        m.notes,
        m.prep_minutes,
        m.cook_minutes,
        m.source_url,
        m.tags,
        m.recipe_steps,
        m.created_at,
        m.updated_at,
        COUNT(*) AS usage_count
      FROM meal_usage mu
      JOIN meals m ON m.id = mu.meal_id
      GROUP BY m.id
      ORDER BY usage_count DESC, m.name ASC
      LIMIT $2`,
      [userId, limit]
    );
    // await before the finally releases the client: attachFoodsToMeals runs
    // more queries on this same client, so returning the promise unawaited would
    // release the client back to the pool before those queries finish.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function getMealOwnerId(mealId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM meals WHERE id = $1',
      [mealId]
    );
    return result.rows[0] ? result.rows[0].user_id : null;
  } finally {
    client.release();
  }
}
async function getMealsNeedingReview(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (fe.meal_id)
          fe.meal_id,
          m.name AS meal_name,
          m.updated_at AS meal_updated_at,
          fe.created_at AS entry_created_at,
          m.user_id AS meal_owner_id
       FROM food_entries fe
       JOIN meals m ON fe.meal_id = m.id
       WHERE fe.user_id = $1
         AND m.updated_at > fe.created_at -- Meal has been updated since the entry was created
         AND NOT EXISTS (
             SELECT 1 FROM user_ignored_updates uiu
             WHERE uiu.user_id = $1
               AND uiu.variant_id = fe.meal_id -- Using meal_id as variant_id for meals
               AND uiu.ignored_at_timestamp = m.updated_at
         )
       ORDER BY fe.meal_id, fe.created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function updateMealEntriesSnapshot(
  userId: string,
  mealId: string,
  newSnapshotData: FoodEntrySnapshot
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `UPDATE food_entries
       SET
          meal_name = $1
       WHERE user_id = $2 AND meal_id = $3
       RETURNING id`,
      [newSnapshotData.meal_name, userId, mealId]
    );
    return result.rowCount;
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
// Returns true when `ancestorMealId` transitively contains `descendantMealId`
// as a linked sub-meal (following meal_foods.child_meal_id edges). Used by the
// service to reject cycles before inserting a meal-as-ingredient link.
async function mealContainsMeal(
  ancestorMealId: string,
  descendantMealId: string,
  userId: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH RECURSIVE descendants AS (
         SELECT child_meal_id
         FROM meal_foods
         WHERE meal_id = $1 AND child_meal_id IS NOT NULL
         UNION
         SELECT mf.child_meal_id
         FROM meal_foods mf
         JOIN descendants d ON mf.meal_id = d.child_meal_id
         WHERE mf.child_meal_id IS NOT NULL
       )
       SELECT 1 FROM descendants WHERE child_meal_id = $2 LIMIT 1`,
      [ancestorMealId, descendantMealId]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// Returns the depth of the linked-sub-meal subtree rooted at `mealId` (0 when
// it links no other meals). Used to bound nesting depth before adding a link.
// The depth < 20 guard prevents runaway if a cycle somehow exists.
async function getMealSubtreeDepth(mealId: string, userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH RECURSIVE tree AS (
         SELECT child_meal_id, 1 AS depth
         FROM meal_foods
         WHERE meal_id = $1 AND child_meal_id IS NOT NULL
         UNION ALL
         SELECT mf.child_meal_id, t.depth + 1
         FROM meal_foods mf
         JOIN tree t ON mf.meal_id = t.child_meal_id
         WHERE mf.child_meal_id IS NOT NULL AND t.depth < 20
       )
       SELECT COALESCE(MAX(depth), 0)::int AS depth FROM tree`,
      [mealId]
    );
    return result.rows[0]?.depth ?? 0;
  } finally {
    client.release();
  }
}
// Returns the max height of the ancestors chain pointing to `mealId` (0 when
// it is not referenced by any other sub-meals). Used to bound nesting depth.
async function getMealAncestryHeight(mealId: string, userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH RECURSIVE tree AS (
         SELECT meal_id, 1 AS height
         FROM meal_foods
         WHERE child_meal_id = $1
         UNION ALL
         SELECT mf.meal_id, t.height + 1
         FROM meal_foods mf
         JOIN tree t ON mf.child_meal_id = t.meal_id
         WHERE t.height < 20
       )
       SELECT COALESCE(MAX(height), 0)::int AS height FROM tree`,
      [mealId]
    );
    return result.rows[0]?.height ?? 0;
  } finally {
    client.release();
  }
}
// Returns the parent meals that reference `mealId` as a linked sub-meal, so
// callers can warn about (or block) deleting a meal still used as a component.
async function getMealComponentUsage(mealId: string, userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT DISTINCT m.id, m.name, m.user_id
       FROM meal_foods mf
       JOIN meals m ON mf.meal_id = m.id
       WHERE mf.child_meal_id = $1`,
      [mealId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function getMealDeletionImpact(mealId: string, userId: string) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      `SELECT mpt.user_id
       FROM meal_plan_template_assignments mpta
       JOIN meal_plan_templates mpt ON mpta.template_id = mpt.id
       WHERE mpta.meal_id = $1
       UNION ALL
       SELECT m.user_id
       FROM meal_foods mf
       JOIN meals m ON mf.meal_id = m.id
       WHERE mf.child_meal_id = $1`,
      [mealId]
    );
    const usage = {
      usedByOtherUsers: false,
      usedByCurrentUser: false,
    };
    for (const row of result.rows) {
      if (row.user_id !== userId) {
        usage.usedByOtherUsers = true;
      } else {
        usage.usedByCurrentUser = true;
      }
    }
    if (!usage.usedByOtherUsers) {
      // Other accounts' planner lines are hidden from this client by RLS and
      // cascade away with the meal, so only a count crosses the boundary.
      const system = await getSystemClient();
      try {
        const {
          rows: [planned],
        } = await system.query(
          `SELECT count(*) AS lines FROM meal_plans
            WHERE meal_id = $1 AND user_id != $2`,
          [mealId, userId]
        );
        if (Number(planned?.lines) > 0) usage.usedByOtherUsers = true;
      } finally {
        system.release();
      }
    }
    return usage;
  } finally {
    client.release();
  }
}
async function deleteMealPlanEntriesByMealId(mealId: string, userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `DELETE FROM meal_plan_template_assignments
       WHERE meal_id = $1 AND template_id IN (SELECT id FROM meal_plan_templates WHERE user_id = $2)`,
      [mealId, userId]
    );
    return result.rowCount;
  } catch (error) {
    log('error', `Error deleting meal plan entries for meal ${mealId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}
async function getMealPlanOwnerId(mealPlanId: string) {
  const client = await getClient(mealPlanId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM meal_plans WHERE id = $1',
      [mealPlanId]
    );
    return result.rows[0] ? result.rows[0].user_id : null;
  } finally {
    client.release();
  }
}
async function getPublicMeals(userId: string) {
  const client = await getClient(userId); // User-specific operation for RLS
  try {
    const result =
      await client.query(`SELECT id, user_id, name, description, is_public, serving_size, serving_unit, total_servings, images, notes, prep_minutes, cook_minutes, source_url, tags, recipe_steps, created_at, updated_at
       FROM meals
       WHERE is_public = TRUE
       ORDER BY name ASC`);
    // Await so attachFoodsToMeals' queries finish before finally releases the client.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function getFamilyMeals(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    // This query assumes a mechanism for defining "family" meals,
    // e.g., meals shared by users in the same family group.
    // For now, let's assume it fetches meals shared with the user via family access.
    // This might need to be refined based on actual family sharing implementation.
    const result = await client.query(
      `SELECT m.id, m.user_id, m.name, m.description, m.is_public, m.serving_size, m.serving_unit, m.total_servings, m.images, m.notes, m.prep_minutes, m.cook_minutes, m.source_url, m.tags, m.recipe_steps, m.created_at, m.updated_at
       FROM meals m
       JOIN family_access fa ON m.user_id = fa.owner_user_id
       WHERE fa.family_user_id = $1 AND fa.is_active = TRUE
       ORDER BY m.name ASC`,
      [userId]
    );
    // Await so attachFoodsToMeals' queries finish before finally releases the client.
    return await attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function getFavoriteMeals(userId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT
        m.id,
        m.user_id,
        m.name,
        m.description,
        m.is_public,
        m.serving_size,
        m.serving_unit,
        m.total_servings,
        m.images,
        m.notes,
        m.prep_minutes,
        m.cook_minutes,
        m.source_url,
        m.tags,
        m.recipe_steps,
        m.created_at,
        m.updated_at,
        ff.created_at AS favorited_at
      FROM food_favorites ff
      JOIN meals m ON m.id = ff.meal_id
      WHERE ff.user_id = $1
        AND ff.meal_id IS NOT NULL
      ORDER BY ff.created_at DESC`,
      [userId]
    );
    return attachFoodsToMeals(client, result.rows);
  } finally {
    client.release();
  }
}
async function addMealFavorite(userId: string, mealId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `INSERT INTO food_favorites (user_id, meal_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, meal_id) DO NOTHING`,
      [userId, mealId]
    );
  } finally {
    client.release();
  }
}
async function removeMealFavorite(userId: string, mealId: string) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `DELETE FROM food_favorites
       WHERE user_id = $1 AND meal_id = $2`,
      [userId, mealId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}
export { createMeal, localizeMealImages };
export { getFavoriteMeals, addMealFavorite, removeMealFavorite };
export { getMeals };
export { getMealById };
export { updateMeal };
export { deleteMeal };
export { createMealPlanEntry };
export { getMealPlanEntries };
export { getMealPlanEntryById };
export { updateMealPlanEntry };
export { deleteMealPlanEntry };
export { deleteMealPlanEntriesByTemplateId };
export { createFoodEntryFromMealPlan };
export { getMealOwnerId };
export { getMealPlanOwnerId };
export { searchMeals };
export { getRecentMeals };
export { getTopMeals };
export { getPublicMeals };
export { getFamilyMeals };
export { getMealDeletionImpact };
export { deleteMealPlanEntriesByMealId };
export { getMealsNeedingReview };
export { updateMealEntriesSnapshot };
export { clearUserIgnoredUpdate };
export { mealContainsMeal };
export { getMealComponentUsage };
export { getMealSubtreeDepth };
export { getMealAncestryHeight };
export default {
  createMeal,
  localizeMealImages,
  getMeals,
  getMealById,
  updateMeal,
  deleteMeal,
  createMealPlanEntry,
  getMealPlanEntries,
  getMealPlanEntryById,
  updateMealPlanEntry,
  deleteMealPlanEntry,
  deleteMealPlanEntriesByTemplateId,
  createFoodEntryFromMealPlan,
  getMealOwnerId,
  getMealPlanOwnerId,
  searchMeals,
  getRecentMeals,
  getTopMeals,
  getPublicMeals,
  getFamilyMeals,
  getMealDeletionImpact,
  deleteMealPlanEntriesByMealId,
  getMealsNeedingReview,
  updateMealEntriesSnapshot,
  clearUserIgnoredUpdate,
  mealContainsMeal,
  getMealComponentUsage,
  getMealSubtreeDepth,
  getMealAncestryHeight,
  getFavoriteMeals,
  addMealFavorite,
  removeMealFavorite,
};
