import type { DatabaseClient, TransactionClient } from '../db/clientScope.js';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { holdImageSnapshotSource } from './diaryImageSnapshotLock.js';
import { toImageArray } from '../utils/imageLocalizer.js';
import { log } from '../config/logging.js';
import { sanitizeNotes } from '@workspace/shared';

/**
 * Fields accepted when creating or updating a logged meal.
 *
 * `meal_type` is the human name (e.g. "Breakfast") and is resolved to a
 * `meal_type_id` when the id is not supplied directly.
 */
interface FoodEntryMealInput {
  user_id: string;
  meal_template_id?: string | null;
  meal_type_id?: string | null;
  meal_type?: string | null;
  entry_date: string;
  entry_time?: string | null;
  name: string;
  description?: string | null;
  /** Per-occurrence markdown note. Never derived from the meal template. */
  notes?: string | null;
  quantity?: number | null;
  unit?: string | null;
  legacy_serving_unit_math?: boolean;
  entry_total_servings?: number | null;
  /** Replay key from the mobile offline queue; see `client_id` on the table. */
  client_id?: string | null;
}

/** The logged meal an earlier request with this key already stored, if any. */
async function findFoodEntryMealByClientId(userId: string, clientId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT * FROM food_entry_meals WHERE user_id = $1 AND client_id = $2',
      [userId, clientId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

/** The subset of fields an update may change. */
type FoodEntryMealUpdate = Partial<FoodEntryMealInput>;

/**
 * Resolves a meal type name to its id on a caller-supplied client.
 *
 * Split out so a transactional caller can resolve the id before deciding
 * whether to create anything, and so the resolution rule lives in one place.
 */
async function resolveMealTypeIdWithClient(
  client: DatabaseClient,
  mealTypeId: string | null | undefined,
  mealTypeName: string | null | undefined
): Promise<string | null | undefined> {
  if (mealTypeId) {
    // A supplied id still has to exist. It arrives from a client and is only
    // checked for uuid shape by the schema, so an unknown-but-well-formed id
    // would otherwise reach the insert and fail on the foreign key instead of
    // surfacing as INVALID_MEAL_TYPE.
    const idRes = await client.query(
      'SELECT id FROM meal_types WHERE id = $1',
      [mealTypeId]
    );
    if (idRes.rows.length === 0) {
      throw new Error(`Invalid meal type: ${mealTypeId}`);
    }
    return mealTypeId;
  }
  if (!mealTypeName) return mealTypeId;
  const typeRes = await client.query(
    'SELECT id FROM meal_types WHERE LOWER(name) = LOWER($1)',
    [mealTypeName]
  );
  if (typeRes.rows.length === 0) {
    throw new Error(`Invalid meal type: ${mealTypeName}`);
  }
  return typeRes.rows[0].id;
}

/**
 * Inserts the parent `food_entry_meals` row on a caller-supplied client.
 *
 * Split out of `createFoodEntryMeal` so a caller already inside a transaction
 * can create the parent and its component `food_entries` atomically. The caller
 * owns BEGIN/COMMIT/ROLLBACK and the client's lifetime.
 */
async function createFoodEntryMealWithClient(
  client: TransactionClient,
  foodEntryMealData: FoodEntryMealInput,
  createdByUserId: string,
  previousOccurrenceId: string | null = null
) {
  const mealTypeId = await resolveMealTypeIdWithClient(
    client,
    foodEntryMealData.meal_type_id,
    foodEntryMealData.meal_type
  );
  return insertResolvedMealWithClient(
    client,
    { ...foodEntryMealData, meal_type_id: mealTypeId },
    createdByUserId,
    previousOccurrenceId
  );
}

// The batch has already checked every destination ID against this diary's
// meal types on this transaction. Avoid looking up the same ID per group per day.
async function insertResolvedMealWithClient(
  client: TransactionClient,
  foodEntryMealData: FoodEntryMealInput & {
    meal_type_id: string | null | undefined;
  },
  createdByUserId: string,
  previousOccurrenceId: string | null
) {
  // Snapshot the template's photo onto the logged meal, mirroring how the
  // nutrition of its components is snapshotted: editing the template later
  // must not rewrite what past entries show. Ad-hoc logged meals have no
  // template and simply keep an empty array. Held until the caller commits, so
  // a picture the server is saving for the template either lands before the
  // read below or moves this row once it commits (diaryImageSnapshotLock.ts).
  if (foodEntryMealData.meal_template_id) {
    if (client.getTransactionStatus() !== 'T') {
      throw new Error('Meal image snapshots require an active transaction');
    }
    await holdImageSnapshotSource(
      client,
      'meal',
      foodEntryMealData.meal_template_id
    );
  }
  // CURRENT_TIMESTAMP is fixed at BEGIN. Keep groups in insertion order by
  // advancing each subsequent group by a microsecond within the same batch.
  const result = await client.query(
    `WITH stamp AS (
       SELECT GREATEST(CURRENT_TIMESTAMP, (
         SELECT created_at + INTERVAL '1 microsecond'
         FROM food_entry_meals WHERE id = $16 AND user_id = $1
       )) AS ts
     )
     INSERT INTO food_entry_meals (
                user_id, meal_template_id, meal_type_id, entry_date, entry_time, name, description, notes,
                quantity, unit, legacy_serving_unit_math,
                created_by_user_id, updated_by_user_id, images,
                entry_total_servings, client_id, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
              COALESCE(
                (SELECT m.images FROM meals m WHERE m.id = $2),
                '[]'::jsonb
              ),
              $14, $15,
              (SELECT ts FROM stamp), (SELECT ts FROM stamp)
            )
            RETURNING *`,
    [
      foodEntryMealData.user_id,
      foodEntryMealData.meal_template_id,
      foodEntryMealData.meal_type_id,
      foodEntryMealData.entry_date,
      foodEntryMealData.entry_time ?? null,
      foodEntryMealData.name,
      foodEntryMealData.description,
      sanitizeNotes(foodEntryMealData.notes) ?? null,
      foodEntryMealData.quantity,
      foodEntryMealData.unit,
      foodEntryMealData.legacy_serving_unit_math ?? false,
      createdByUserId,
      createdByUserId,
      foodEntryMealData.entry_total_servings ?? null,
      foodEntryMealData.client_id ?? null,
      previousOccurrenceId,
    ]
  );
  return result.rows[0];
}

async function createFoodEntryMeal(
  foodEntryMealData: FoodEntryMealInput,
  createdByUserId: string
) {
  log(
    'info',
    `createFoodEntryMeal in foodEntryMealRepository: foodEntryMealData: ${JSON.stringify(foodEntryMealData)}, createdByUserId: ${createdByUserId}`
  );
  const client = await getClient(foodEntryMealData.user_id, createdByUserId);
  try {
    // One transaction, so the picture lock taken inside is held until the row
    // is committed.
    await client.query('BEGIN');
    const created = await createFoodEntryMealWithClient(
      client,
      foodEntryMealData,
      createdByUserId
    );
    await client.query('COMMIT');
    return created;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    log('error', 'Error creating food entry meal in repository:', error);
    throw error;
  } finally {
    client.release();
  }
}
async function updateFoodEntryMeal(
  foodEntryMealId: string,
  foodEntryMealData: FoodEntryMealUpdate,
  userId: string,
  updatedByUserId: string,
  providedClient?: PoolClient
) {
  log(
    'info',
    `updateFoodEntryMeal in foodEntryMealRepository: foodEntryMealId: ${foodEntryMealId}, foodEntryMealData: ${JSON.stringify(foodEntryMealData)}, updatedByUserId: ${updatedByUserId}`
  );
  const client = providedClient ?? (await getClient(userId, updatedByUserId));
  log(
    'info',
    `[DEBUG] Repo update params: quantity=${foodEntryMealData.quantity}, unit=${foodEntryMealData.unit}`
  ); // DEBUG LOG
  try {
    let mealTypeId = foodEntryMealData.meal_type_id;
    if (!mealTypeId && foodEntryMealData.meal_type) {
      const typeRes = await client.query(
        'SELECT id FROM meal_types WHERE LOWER(name) = LOWER($1)',
        [foodEntryMealData.meal_type]
      );
      if (typeRes.rows.length > 0) mealTypeId = typeRes.rows[0].id;
    }
    const result = await client.query(
      `UPDATE food_entry_meals SET
                -- Key-presence flag, like entry_time and notes below: an
                -- omitted key preserves the existing link, an explicit null
                -- clears it. A bare assignment silently unlinked the entry
                -- from its template on any partial update, after which the
                -- portion resolver finds neither template nor snapshot and
                -- writes the components at whole-dish scale.
                meal_template_id = CASE WHEN $16::boolean THEN $1::uuid ELSE meal_template_id END,
                meal_type_id = COALESCE($2, meal_type_id),
                entry_date = COALESCE($3, entry_date),
                name = COALESCE($4, name),
                description = COALESCE($5, description),
                quantity = COALESCE($6, quantity),
                unit = COALESCE($7, unit),
                -- COALESCE cannot clear a value; $10 flags whether entry_time
                -- was provided so an explicit null clears it.
                entry_time = CASE WHEN $10::boolean THEN $11::time ELSE entry_time END,
                -- Same key-presence flag for notes, so a user can delete one.
                notes = CASE WHEN $12::boolean THEN $13 ELSE notes END,
                entry_total_servings = CASE WHEN $14::boolean THEN $15::numeric ELSE entry_total_servings END,
                updated_at = CURRENT_TIMESTAMP,
                updated_by_user_id = $8
            WHERE id = $9 AND user_id = $17
            RETURNING *`,
      [
        foodEntryMealData.meal_template_id ?? null,
        mealTypeId,
        foodEntryMealData.entry_date,
        foodEntryMealData.name,
        foodEntryMealData.description,
        foodEntryMealData.quantity,
        foodEntryMealData.unit,
        updatedByUserId,
        foodEntryMealId,
        foodEntryMealData.entry_time !== undefined,
        foodEntryMealData.entry_time ?? null,
        foodEntryMealData.notes !== undefined,
        sanitizeNotes(foodEntryMealData.notes) ?? null,
        foodEntryMealData.entry_total_servings !== undefined,
        foodEntryMealData.entry_total_servings ?? null,
        foodEntryMealData.meal_template_id !== undefined,
        userId,
      ]
    );
    if (result.rows.length === 0) {
      throw new Error('Food entry meal not found or not authorized to update.');
    }
    return result.rows[0];
  } catch (error) {
    log(
      'error',
      `Error updating food entry meal ${foodEntryMealId} in repository:`,
      error
    );
    throw error;
  } finally {
    if (!providedClient) client.release();
  }
}
async function getFoodEntryMealById(
  foodEntryMealId: string,
  userId: string,
  providedClient?: PoolClient
) {
  log(
    'info',
    `getFoodEntryMealById in foodEntryMealRepository: foodEntryMealId: ${foodEntryMealId}, userId: ${userId}`
  );
  const client = providedClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT
            fem.id,
            fem.user_id,
            fem.meal_template_id,
            mt.name as meal_type,
            fem.meal_type_id,
            fem.entry_date,
            fem.entry_time,
            fem.name,
            fem.description,
            fem.notes,
            fem.quantity,
            fem.unit,
            fem.legacy_serving_unit_math,
            fem.entry_total_servings,
            fem.created_at,
            fem.updated_at,
            fem.created_by_user_id,
            fem.updated_by_user_id,
            -- Per-entry override photo, plus the meal template's own images so
            -- the diary can fall back when this entry has no override.
            fem.images,
            m.images AS meal_images,
            -- The template's own note, so the diary can show it beside this
            -- entry's note rather than copying it into every occurrence.
            m.notes AS meal_notes
            FROM food_entry_meals fem
            LEFT JOIN meal_types mt ON fem.meal_type_id = mt.id
            LEFT JOIN meals m ON fem.meal_template_id = m.id
            WHERE fem.id = $1`,
      [foodEntryMealId]
    );
    return result.rows[0];
  } catch (error) {
    log(
      'error',
      `Error getting food entry meal ${foodEntryMealId} in repository:`,
      error
    );
    throw error;
  } finally {
    if (!providedClient) client.release();
  }
}
async function getFoodEntryMealsByDate(
  userId: string,
  selectedDate: string,
  providedClient?: PoolClient
) {
  log(
    'debug',
    `getFoodEntryMealsByDate in foodEntryMealRepository: userId: ${userId}, selectedDate: ${selectedDate}`
  );
  const client = providedClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT
            fem.id,
            fem.user_id,
            fem.meal_template_id,
            mt.name as meal_type,
            fem.meal_type_id,
            fem.entry_date,
            fem.entry_time,
            fem.name,
            fem.description,
            fem.notes,
            fem.quantity,
            fem.unit,
            fem.legacy_serving_unit_math,
            fem.entry_total_servings,
            fem.created_at,
            fem.updated_at,
            fem.created_by_user_id,
            fem.updated_by_user_id,
            -- Per-entry override photo, plus the meal template's own images so
            -- the diary can fall back when this entry has no override.
            fem.images,
            m.images AS meal_images,
            -- The template's own note, so the diary can show it beside this
            -- entry's note rather than copying it into every occurrence.
            m.notes AS meal_notes
            FROM food_entry_meals fem
            LEFT JOIN meal_types mt ON fem.meal_type_id = mt.id
            LEFT JOIN meals m ON fem.meal_template_id = m.id
            WHERE fem.user_id = $1 AND fem.entry_date = $2
            ORDER BY mt.sort_order ASC, fem.entry_time ASC NULLS LAST, fem.created_at ASC`,
      [userId, selectedDate]
    );
    return result.rows;
  } catch (error) {
    log(
      'error',
      `Error getting food entry meals by date for user ${userId} on ${selectedDate} in repository:`,
      error
    );
    throw error;
  } finally {
    if (!providedClient) client.release();
  }
}
// Flat meal-container rows for a date range. Backs the chatbot
// sparky_get_food_diary tool (per-date reads use getFoodEntryMealsByDate).
async function getFoodEntryMealsByDateRange(
  userId: string,
  startDate: string,
  endDate: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT fem.*, mt.name AS meal_type
       FROM food_entry_meals fem
       LEFT JOIN meal_types mt ON fem.meal_type_id = mt.id
       WHERE fem.user_id = $1 AND fem.entry_date BETWEEN $2 AND $3
       ORDER BY fem.entry_date ASC, fem.created_at ASC`,
      [userId, startDate, endDate]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
async function deleteFoodEntryMeal(foodEntryMealId: string, userId: string) {
  log(
    'info',
    `deleteFoodEntryMeal in foodEntryMealRepository: foodEntryMealId: ${foodEntryMealId}, userId: ${userId}`
  );
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `DELETE FROM food_entry_meals
      WHERE id = $1 AND user_id = $2
      RETURNING id`,
      [foodEntryMealId, userId]
    );
    return result.rowCount > 0;
  } catch (error) {
    log(
      'error',
      `Error deleting food entry meal ${foodEntryMealId} in repository:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
// Result of a metadata-only meal-type move.
export interface MealEntryMoveResult {
  id: string;
  meal_type_id: string;
}

// Metadata-only move of a meal container (and its component food_entries) to
// another meal type, in one transaction. Unlike updateFoodEntryMeal, this
// does NOT delete and rebuild the components, so historical nutrition
// snapshots and quantities are preserved untouched.
async function moveFoodEntryMealToMealType(
  foodEntryMealId: string,
  mealTypeId: string,
  userId: string,
  updatedByUserId: string
): Promise<MealEntryMoveResult> {
  log(
    'info',
    `moveFoodEntryMealToMealType in foodEntryMealRepository: foodEntryMealId: ${foodEntryMealId}, mealTypeId: ${mealTypeId}, userId: ${userId}`
  );
  const client = await getClient(userId, updatedByUserId);
  try {
    await client.query('BEGIN');
    const parent = await client.query(
      `UPDATE food_entry_meals
       SET meal_type_id = $1,
           updated_by_user_id = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND user_id = $4
       RETURNING id, meal_type_id`,
      [mealTypeId, updatedByUserId, foodEntryMealId, userId]
    );
    if (parent.rows.length === 0) {
      throw new Error('Food entry meal not found or not authorized to update.');
    }
    await client.query(
      `UPDATE food_entries
       SET meal_type_id = $1,
           updated_by_user_id = $2
       WHERE food_entry_meal_id = $3 AND user_id = $4`,
      [mealTypeId, updatedByUserId, foodEntryMealId, userId]
    );
    await client.query('COMMIT');
    return parent.rows[0] as MealEntryMoveResult;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error moving food entry meal ${foodEntryMealId} to meal type ${mealTypeId} in repository:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Sets the time of day of a logged meal and of its component entries in one
 * transaction. Metadata only: components are not rebuilt, so their nutrition
 * snapshots stay as they were logged.
 */
async function setFoodEntryMealTime(
  foodEntryMealId: string,
  entryTime: string,
  userId: string,
  updatedByUserId: string
): Promise<MealEntryMoveResult> {
  const client = await getClient(userId, updatedByUserId);
  try {
    await client.query('BEGIN');
    const parent = await client.query(
      `UPDATE food_entry_meals
       SET entry_time = $1::time,
           updated_by_user_id = $2,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $3 AND user_id = $4
       RETURNING id, meal_type_id`,
      [entryTime, updatedByUserId, foodEntryMealId, userId]
    );
    if (parent.rows.length === 0) {
      throw new Error('Food entry meal not found or not authorized to update.');
    }
    await client.query(
      `UPDATE food_entries
       SET entry_time = $1::time,
           updated_by_user_id = $2
       WHERE food_entry_meal_id = $3 AND user_id = $4`,
      [entryTime, updatedByUserId, foodEntryMealId, userId]
    );
    await client.query('COMMIT');
    return parent.rows[0] as MealEntryMoveResult;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error setting entry time for food entry meal ${foodEntryMealId} in repository:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Changes a logged meal's meal type and/or time of day, on the parent and its
 * components, in one transaction, so a failure leaves neither changed.
 * Metadata only: components are not rebuilt.
 */
async function updateFoodEntryMealMetadata(
  foodEntryMealId: string,
  changes: { mealTypeId?: string; entryTime?: string },
  userId: string,
  updatedByUserId: string
): Promise<MealEntryMoveResult> {
  const client = await getClient(userId, updatedByUserId);
  try {
    await client.query('BEGIN');
    const values = [
      changes.mealTypeId ?? null,
      changes.entryTime ?? null,
      updatedByUserId,
      foodEntryMealId,
      userId,
    ];
    const parent = await client.query(
      `UPDATE food_entry_meals
       SET meal_type_id = COALESCE($1::uuid, meal_type_id),
           entry_time = COALESCE($2::time, entry_time),
           updated_by_user_id = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $4 AND user_id = $5
       RETURNING id, meal_type_id`,
      values
    );
    if (parent.rows.length === 0) {
      throw new Error('Food entry meal not found or not authorized to update.');
    }
    await client.query(
      `UPDATE food_entries
       SET meal_type_id = COALESCE($1::uuid, meal_type_id),
           entry_time = COALESCE($2::time, entry_time),
           updated_by_user_id = $3
       WHERE food_entry_meal_id = $4 AND user_id = $5`,
      values
    );
    await client.query('COMMIT');
    return parent.rows[0] as MealEntryMoveResult;
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error updating metadata of food entry meal ${foodEntryMealId} in repository:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Replaces a logged meal's per-entry override photos.
 *
 * Scoped by user_id so a caller cannot retarget another user's entry. Passing
 * an empty array clears the override, restoring the meal template's images as
 * the fallback; the template itself is never modified.
 */
async function setFoodEntryMealImages(
  foodEntryMealId: string,
  userId: string,
  images: string[]
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `UPDATE food_entry_meals
         SET images = $3::jsonb, updated_at = now()
       WHERE id = $1 AND user_id = $2
       RETURNING id, images`,
      [foodEntryMealId, userId, JSON.stringify(toImageArray(images))]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

export { setFoodEntryMealImages };
export { createFoodEntryMeal };
export { findFoodEntryMealByClientId };
export { updateFoodEntryMeal };
export { getFoodEntryMealById };
export { getFoodEntryMealsByDate };
export { getFoodEntryMealsByDateRange };
export { deleteFoodEntryMeal };
export {
  moveFoodEntryMealToMealType,
  setFoodEntryMealTime,
  updateFoodEntryMealMetadata,
};
export default {
  setFoodEntryMealImages,
  createFoodEntryMeal,
  createFoodEntryMealWithClient,
  insertResolvedMealWithClient,
  findFoodEntryMealByClientId,
  updateFoodEntryMeal,
  getFoodEntryMealById,
  getFoodEntryMealsByDate,
  getFoodEntryMealsByDateRange,
  deleteFoodEntryMeal,
  moveFoodEntryMealToMealType,
  setFoodEntryMealTime,
  updateFoodEntryMealMetadata,
};

export { createFoodEntryMealWithClient, resolveMealTypeIdWithClient };
