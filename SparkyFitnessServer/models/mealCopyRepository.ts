import type { PoolClient } from 'pg';
import type { MealCopyRequest } from '@workspace/shared';
import type { SourceMealContainer } from './foodEntry.js';
import type { FoodEntryInput } from '../types/nutrition.js';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

export type MealDestination = { targetDate: string; targetMealTypeId: string };
export type MealCopySource = FoodEntryInput & {
  id: string;
  food_id: string | null;
  variant_id: string | null;
  meal_type_id: string;
  source_meal?: SourceMealContainer | null;
};

export async function lockMealDestination(
  client: PoolClient,
  authenticatedUserId: string,
  { targetDate, targetMealTypeId }: MealDestination
) {
  // Serialize independent copies into this owner's destination slot.
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtextextended(
         -- Hash the stored calendar day so equivalent inputs like 20261002
         -- and 2026-10-02 acquire the same lock regardless of DateStyle.
         'meal-copy:' || $1::text || ':' || to_char($2::date, 'YYYY-MM-DD') || ':' || $3::text,
         0
       ))`,
    [authenticatedUserId, targetDate, targetMealTypeId]
  );
}

interface Receipt {
  matches: boolean;
  copied: number;
  skipped_empty: number;
}

export async function claimMealCopy(
  client: PoolClient,
  owner: string,
  id: string,
  hash: string
): Promise<Receipt | null> {
  const { rowCount } = await client.query(
    `INSERT INTO meal_copy_operations (user_id, client_id, request_hash)
     VALUES ($1, $2, $3) ON CONFLICT (user_id, client_id) DO NOTHING`,
    [owner, id, hash]
  );
  if (rowCount) return null;

  // The insert waits for a concurrent claimant. Use a separate statement so
  // READ COMMITTED sees the result that committed while we were waiting.
  const result = await client.query<Receipt>(
    `SELECT request_hash IS NOT DISTINCT FROM $3 AS matches, copied, skipped_empty
       FROM meal_copy_operations WHERE user_id = $1 AND client_id = $2`,
    [owner, id, hash]
  );
  if (!result.rows[0]) throw new Error('Meal copy receipt unavailable');
  return result.rows[0];
}

export async function finishMealCopy(
  client: PoolClient,
  owner: string,
  id: string,
  copied: number,
  skippedEmpty: number
) {
  const result = await client.query(
    `UPDATE meal_copy_operations SET copied = $3, skipped_empty = $4
     WHERE user_id = $1 AND client_id = $2`,
    [owner, id, copied, skippedEmpty]
  );
  if (result.rowCount !== 1)
    throw new Error('Unable to record meal copy result');
}

export async function readMealCopySource(
  client: PoolClient,
  owner: string,
  sourceDate: string,
  ids: string[] | undefined
) {
  // Read all ingredients and their group details in one snapshot, including
  // when the same meal is being copied to 31 different dates.
  const { rows } = await client.query<MealCopySource>(
    `SELECT e.*, to_jsonb(m) AS source_meal
       FROM food_entries e
       LEFT JOIN food_entry_meals m ON m.id = e.food_entry_meal_id AND m.user_id = e.user_id
      WHERE e.user_id = $1 AND e.entry_date = $2
        AND ($3::uuid[] IS NULL OR e.meal_type_id = ANY($3))
        AND NOT ${standaloneCaffeineSql('e')}
      ORDER BY e.created_at, e.id`,
    [owner, sourceDate, ids ?? null]
  );
  return rows;
}

export async function readSelectedMealCopySource(
  client: PoolClient,
  owner: string,
  {
    sourceDate,
    foodEntryIds,
    loggedMealIds,
  }: Extract<MealCopyRequest, { kind: 'entries' }>
) {
  // Fetch every component by group ID, even on other dates. Filtering by
  // ingredient date first would make a split meal look complete.
  const { rows } = await client.query<
    MealCopySource & { on_source_day: boolean }
  >(
    `SELECT e.*, to_jsonb(m) AS source_meal,
            e.entry_date = $2 AND (e.food_entry_meal_id IS NULL OR m.id IS NOT NULL) AS on_source_day
       FROM food_entries e
       LEFT JOIN food_entry_meals m ON m.id = e.food_entry_meal_id
            AND m.user_id = e.user_id AND m.entry_date = $2
      WHERE e.user_id = $1
        AND ((e.food_entry_meal_id IS NULL AND e.id = ANY($3::uuid[]))
             OR e.food_entry_meal_id = ANY($4::uuid[]))
      ORDER BY e.created_at, e.id`,
    [owner, sourceDate, foodEntryIds, loggedMealIds]
  );
  return rows;
}
