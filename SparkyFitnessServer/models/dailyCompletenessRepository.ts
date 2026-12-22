import { getClient } from '../db/poolManager.js';
import type {
  CompletenessCategory,
  CompletenessStatus,
} from '@workspace/shared';
import { standaloneCaffeineSql } from '../utils/standaloneCaffeineSql.js';

export interface DailyCompletenessExplicitRow {
  entry_date: string;
  category: CompletenessCategory;
  status: CompletenessStatus;
}

export type DerivedEntryPresence = Record<CompletenessCategory, Set<string>>;

const EMPTY_PRESENCE = (): DerivedEntryPresence => ({
  food: new Set<string>(),
  drinks: new Set<string>(),
  medication: new Set<string>(),
  supplements: new Set<string>(),
});

interface DateRow {
  entry_date: string;
}

interface MedicationPresenceRow {
  entry_date: string;
  has_medication: boolean;
  has_supplements: boolean;
}

/**
 * Stored explicit completeness confirmations in the inclusive range.
 * Unconfirmed days have no row here; their state is derived from the diary.
 */
async function getExplicitStatuses(
  userId: string,
  authenticatedUserId: string | undefined,
  startDate: string,
  endDate: string
): Promise<DailyCompletenessExplicitRow[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT entry_date::text AS entry_date, category, status
         FROM daily_completeness_status
        WHERE user_id = $1
          AND entry_date BETWEEN $2::date AND $3::date`,
      [userId, startDate, endDate]
    );
    return result.rows as DailyCompletenessExplicitRow[];
  } finally {
    client.release();
  }
}

/**
 * Which days in the inclusive range have at least one entry for each
 * completeness category:
 *   - food: food_entries
 *   - drinks: water_intake_entries
 *   - medication: medication_entries with no supplement nutrient snapshot
 *   - supplements: medication_entries with a supplement nutrient snapshot
 *
 * Non-supplement medication entries leave `nutrients_snapshot` NULL (see
 * medicationEntryRepository.createEntry); supplement entries snapshot the
 * per-dose nutrient payload there.
 */
async function getDerivedEntryPresence(
  userId: string,
  authenticatedUserId: string | undefined,
  startDate: string,
  endDate: string
): Promise<DerivedEntryPresence> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const [foodResult, drinksResult, medicationResult] = [
      await client.query(
        `SELECT DISTINCT entry_date::text AS entry_date
           FROM food_entries
          WHERE user_id = $1
            AND entry_date BETWEEN $2::date AND $3::date
            AND NOT ${standaloneCaffeineSql('food_entries')}`,
        [userId, startDate, endDate]
      ),
      await client.query(
        `SELECT DISTINCT entry_date::text AS entry_date
           FROM water_intake_entries
          WHERE user_id = $1
            AND entry_date BETWEEN $2::date AND $3::date`,
        [userId, startDate, endDate]
      ),
      await client.query(
        `SELECT entry_date::text AS entry_date,
                BOOL_OR(nutrients_snapshot IS NULL) AS has_medication,
                BOOL_OR(nutrients_snapshot IS NOT NULL) AS has_supplements
           FROM medication_entries
          WHERE user_id = $1
            AND entry_date BETWEEN $2::date AND $3::date
          GROUP BY entry_date`,
        [userId, startDate, endDate]
      ),
    ];

    const presence = EMPTY_PRESENCE();
    for (const row of foodResult.rows as DateRow[]) {
      presence.food.add(row.entry_date);
    }
    for (const row of drinksResult.rows as DateRow[]) {
      presence.drinks.add(row.entry_date);
    }
    for (const row of medicationResult.rows as MedicationPresenceRow[]) {
      if (row.has_medication) presence.medication.add(row.entry_date);
      if (row.has_supplements) presence.supplements.add(row.entry_date);
    }
    return presence;
  } finally {
    client.release();
  }
}

async function upsertExplicitStatus(
  userId: string,
  authenticatedUserId: string | undefined,
  entryDate: string,
  category: CompletenessCategory,
  status: CompletenessStatus
): Promise<void> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    await client.query(
      `INSERT INTO daily_completeness_status
         (user_id, entry_date, category, status, updated_at)
       VALUES ($1, $2::date, $3, $4, NOW())
       ON CONFLICT (user_id, entry_date, category)
       DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()`,
      [userId, entryDate, category, status]
    );
  } finally {
    client.release();
  }
}

async function clearExplicitStatus(
  userId: string,
  authenticatedUserId: string | undefined,
  entryDate: string,
  category: CompletenessCategory
): Promise<boolean> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `DELETE FROM daily_completeness_status
        WHERE user_id = $1 AND entry_date = $2::date AND category = $3
        RETURNING id`,
      [userId, entryDate, category]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

export default {
  getExplicitStatuses,
  getDerivedEntryPresence,
  upsertExplicitStatus,
  clearExplicitStatus,
};

export {
  getExplicitStatuses,
  getDerivedEntryPresence,
  upsertExplicitStatus,
  clearExplicitStatus,
};
