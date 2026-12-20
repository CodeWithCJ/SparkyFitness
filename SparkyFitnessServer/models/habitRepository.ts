import { getClient } from '../db/poolManager.js';
import { lockCustomMeasurementDaysWithClient } from './measurementRepository.js';
import {
  FEATURE_CUSTOM_CATEGORIES,
  isRoutineDueOn,
  routineStreak,
  type RoutineItem,
} from '@workspace/shared';

const OWNER_ONLY_CUSTOM_CATEGORY_NAMES = [
  ...(FEATURE_CUSTOM_CATEGORIES.cycle ?? []),
];

// Habits are custom_categories rows with data_type = 'boolean'; completions
// are custom_measurements rows with value 'true'/'false'. Used by the chatbot
// habit tools (ai/tools/habitTools.ts) and the routine tracker (#3463).

async function listHabits(userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, name, display_name, measurement_type, frequency, data_type,
              is_routine, routine_group
       FROM custom_categories
       WHERE user_id = $1
         AND data_type = 'boolean'
         AND name <> ALL($2::text[])
       ORDER BY name ASC`,
      [userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

async function upsertHabitLog(
  userId: string,
  habitId: string,
  entryDate: string,
  value: string
) {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const habitCheck = await client.query(
      `SELECT id FROM custom_categories
       WHERE id = $1
         AND user_id = $2
         AND name <> ALL($3::text[])
       LIMIT 1`,
      [habitId, userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    if (habitCheck.rows.length === 0) {
      throw new Error('Habit category not found or not authorized.');
    }
    // Same lock as the other custom measurement writers, so a concurrent log
    // for this day finds the row this one inserts instead of adding another.
    await lockCustomMeasurementDaysWithClient(
      client,
      userId,
      [habitId],
      [entryDate]
    );
    // Check if an entry exists first to avoid ON CONFLICT errors if the
    // unique constraint is missing
    const existing = await client.query(
      'SELECT id FROM custom_measurements WHERE user_id = $1 AND category_id = $2 AND entry_date = $3 LIMIT 1',
      [userId, habitId, entryDate]
    );

    if (existing.rows.length > 0) {
      await client.query(
        'UPDATE custom_measurements SET value = $1, updated_at = NOW() WHERE id = $2',
        [value, existing.rows[0].id]
      );
    } else {
      await client.query(
        `INSERT INTO custom_measurements (user_id, category_id, value, entry_date, created_at, updated_at)
         VALUES ($1, $2, $3, $4, NOW(), NOW())`,
        [userId, habitId, value, entryDate]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function getHabitHistory(
  userId: string,
  habitId: string,
  startDate?: string,
  endDate?: string
) {
  const client = await getClient(userId);
  try {
    let query = `
      SELECT cm.id, cm.value, cm.entry_date, cm.created_at
      FROM custom_measurements cm
      JOIN custom_categories cc ON cc.id = cm.category_id
      WHERE cm.user_id = $1
        AND cm.category_id = $2
        AND cc.user_id = $1
        AND cc.name <> ALL($3::text[])
    `;
    const queryParams: unknown[] = [
      userId,
      habitId,
      OWNER_ONLY_CUSTOM_CATEGORY_NAMES,
    ];
    let paramIdx = 4;

    if (startDate) {
      query += ` AND cm.entry_date >= $${paramIdx}`;
      queryParams.push(startDate);
      paramIdx++;
    }
    if (endDate) {
      query += ` AND cm.entry_date <= $${paramIdx}`;
      queryParams.push(endDate);
      paramIdx++;
    }

    query += ' ORDER BY cm.entry_date ASC';

    const result = await client.query(query, queryParams);
    return result.rows;
  } finally {
    client.release();
  }
}

interface RoutineCategoryRow {
  id: string;
  name: string;
  display_name: string | null;
  is_routine: boolean;
  routine_group: string | null;
  notes: string | null;
  schedule_type: string | null;
  schedule_days_of_week: number[] | null;
  schedule_interval_days: number | null;
  schedule_start_date: string | null;
  reminder_times: string[] | null;
}

interface RoutineMeasurementRow {
  category_id: string;
  entry_date: string;
  value: string | boolean | null;
}

/**
 * Every routine of the user with its due state, that day's tick and its
 * current streak (from every true tick up to that day).
 */
async function getRoutinesForDay(
  userId: string,
  date: string
): Promise<RoutineItem[]> {
  const client = await getClient(userId);
  try {
    const categoriesResult = await client.query(
      `SELECT id, name, display_name, is_routine, routine_group, notes,
              schedule_type, schedule_days_of_week, schedule_interval_days,
              schedule_start_date::TEXT AS schedule_start_date, reminder_times
       FROM custom_categories
       WHERE user_id = $1
         AND is_routine = true
         AND data_type = 'boolean'
         AND name <> ALL($2::text[])
       ORDER BY COALESCE(NULLIF(TRIM(routine_group), ''), '') ASC, name ASC`,
      [userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    const categories = categoriesResult.rows as RoutineCategoryRow[];
    if (categories.length === 0) return [];

    const categoryIds = categories.map((category) => category.id);
    // No lower bound: a streak must not be capped at a year. Boolean habits
    // store at most one row per category and day, so true rows are cheap.
    const measurementsResult = await client.query(
      `SELECT category_id, entry_date::TEXT AS entry_date, value
       FROM custom_measurements
       WHERE user_id = $1
         AND category_id = ANY($2::uuid[])
         AND value::text = 'true'
         AND entry_date <= $3`,
      [userId, categoryIds, date]
    );
    const doneDatesByCategory = new Map<string, Set<string>>();
    const doneOnDate = new Map<string, boolean>();
    for (const row of measurementsResult.rows as RoutineMeasurementRow[]) {
      const isDone = row.value === true || String(row.value) === 'true';
      if (!isDone) continue;
      let dates = doneDatesByCategory.get(row.category_id);
      if (!dates) {
        dates = new Set<string>();
        doneDatesByCategory.set(row.category_id, dates);
      }
      dates.add(row.entry_date);
      if (row.entry_date === date) doneOnDate.set(row.category_id, true);
    }

    return categories.map((category) => {
      const doneDates =
        doneDatesByCategory.get(category.id) ?? new Set<string>();
      return {
        id: category.id,
        name: category.name,
        display_name: category.display_name,
        routine_group: category.routine_group,
        notes: category.notes,
        schedule_type: category.schedule_type,
        schedule_days_of_week: category.schedule_days_of_week,
        schedule_interval_days: category.schedule_interval_days,
        schedule_start_date: category.schedule_start_date,
        reminder_times: category.reminder_times,
        due: isRoutineDueOn(category, date),
        done: doneOnDate.get(category.id) ?? null,
        streak: routineStreak(doneDates, category, date),
      };
    });
  } finally {
    client.release();
  }
}

export { listHabits, upsertHabitLog, getHabitHistory, getRoutinesForDay };
export default {
  listHabits,
  upsertHabitLog,
  getHabitHistory,
  getRoutinesForDay,
};
