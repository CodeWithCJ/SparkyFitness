import { getClient, signedInUserIdOr } from '../db/poolManager.js';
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
         AND NOT is_archived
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
  value: string,
  options: { requireRoutine?: boolean } = {}
) {
  const actingUserId = signedInUserIdOr(userId);
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Only a yes/no category is a habit, and the routine tick needs it to
    // still be a routine. FOR SHARE keeps a concurrent category edit (retype
    // or untick routine) from landing between this check and the write.
    const habitCheck = await client.query(
      `SELECT id FROM custom_categories
       WHERE id = $1
         AND user_id = $2
         AND NOT is_archived
         AND data_type = 'boolean'
         AND name <> ALL($3::text[])
         AND ($4::boolean = false OR is_routine = true)
       LIMIT 1
       FOR SHARE`,
      [
        habitId,
        userId,
        OWNER_ONLY_CUSTOM_CATEGORY_NAMES,
        options.requireRoutine === true,
      ]
    );
    if (habitCheck.rows.length === 0) {
      throw new Error(
        options.requireRoutine
          ? 'Routine not found.'
          : 'Habit category not found or not authorized.'
      );
    }
    // Same lock as the other custom measurement writers, so a concurrent log
    // for this day finds the row this one inserts instead of adding another.
    await lockCustomMeasurementDaysWithClient(
      client,
      userId,
      [habitId],
      [entryDate]
    );
    // A category whose frequency allows several entries a day can hold more
    // than one row for the date; the day's answer applies to all of them, or
    // a leftover 'true' row would keep an unticked routine ticked.
    const updated = await client.query(
      `UPDATE custom_measurements SET value = $1, updated_at = NOW(), updated_by_user_id = $5
       WHERE user_id = $2 AND category_id = $3 AND entry_date = $4`,
      [value, userId, habitId, entryDate, actingUserId]
    );

    if ((updated.rowCount ?? 0) === 0) {
      await client.query(
        `INSERT INTO custom_measurements (user_id, category_id, value, entry_date, created_at, updated_at, created_by_user_id, updated_by_user_id)
         VALUES ($1, $2, $3, $4, NOW(), NOW(), $5, $5)`,
        [userId, habitId, value, entryDate, actingUserId]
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
         AND NOT is_archived
         AND data_type = 'boolean'
         AND name <> ALL($2::text[])
       ORDER BY COALESCE(NULLIF(TRIM(routine_group), ''), '') ASC, name ASC`,
      [userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    const categories = categoriesResult.rows as RoutineCategoryRow[];
    if (categories.length === 0) return [];

    const categoryIds = categories.map((category) => category.id);
    // No lower bound: a streak must not be capped at a year. Boolean habits
    // store at most one row per category and day, so true rows are cheap. The
    // day's own rows also come back when false, to tell a No from no answer.
    const measurementsResult = await client.query(
      `SELECT category_id, entry_date::TEXT AS entry_date, value
       FROM custom_measurements
       WHERE user_id = $1
         AND category_id = ANY($2::uuid[])
         AND (value::text = 'true' OR entry_date = $3)
         AND entry_date <= $3`,
      [userId, categoryIds, date]
    );
    const doneDatesByCategory = new Map<string, Set<string>>();
    const answeredNo = new Set<string>();
    for (const row of measurementsResult.rows as RoutineMeasurementRow[]) {
      if (String(row.value) !== 'true') {
        if (row.entry_date === date) answeredNo.add(row.category_id);
        continue;
      }
      let dates = doneDatesByCategory.get(row.category_id);
      if (!dates) {
        dates = new Set<string>();
        doneDatesByCategory.set(row.category_id, dates);
      }
      dates.add(row.entry_date);
    }

    return categories.map((category) =>
      routineItemFrom(
        category,
        doneDatesByCategory.get(category.id) ?? new Set<string>(),
        date,
        answeredNo.has(category.id)
      )
    );
  } finally {
    client.release();
  }
}

function routineItemFrom(
  category: RoutineCategoryRow,
  doneDates: ReadonlySet<string>,
  date: string,
  answeredNo: boolean
): RoutineItem {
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
    done: doneDates.has(date) ? true : answeredNo ? false : null,
    streak: routineStreak(doneDates, category, date),
  };
}

/** One routine with its due, done and streak state for a calendar day. */
async function getRoutineForDay(
  userId: string,
  routineId: string,
  date: string
): Promise<RoutineItem | null> {
  const client = await getClient(userId);
  try {
    const categoryResult = await client.query(
      `SELECT id, name, display_name, is_routine, routine_group, notes,
              schedule_type, schedule_days_of_week, schedule_interval_days,
              schedule_start_date::TEXT AS schedule_start_date, reminder_times
       FROM custom_categories
       WHERE id = $1
         AND user_id = $2
         AND is_routine = true
         AND NOT is_archived
         AND data_type = 'boolean'
         AND name <> ALL($3::text[])`,
      [routineId, userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    const category = categoryResult.rows[0] as RoutineCategoryRow | undefined;
    if (!category) return null;
    const measurementsResult = await client.query(
      `SELECT entry_date::TEXT AS entry_date, value
       FROM custom_measurements
       WHERE user_id = $1
         AND category_id = $2
         AND (value::text = 'true' OR entry_date = $3)
         AND entry_date <= $3`,
      [userId, routineId, date]
    );
    const rows = measurementsResult.rows as Array<{
      entry_date: string;
      value: string | boolean | null;
    }>;
    const doneDates = new Set<string>(
      rows
        .filter((row) => String(row.value) === 'true')
        .map((row) => row.entry_date)
    );
    return routineItemFrom(
      category,
      doneDates,
      date,
      !doneDates.has(date) && rows.some((row) => row.entry_date === date)
    );
  } finally {
    client.release();
  }
}

/** A routine with its schedule, and the day it was first answered (null: never). */
export interface RoutineAnswerCategory extends RoutineCategoryRow {
  first_answer_date: string | null;
}

/** Every routine, and every answer (yes or no) to any of them in from..to. */
async function getRoutineAnswers(
  userId: string,
  from: string,
  to: string
): Promise<{
  routines: RoutineAnswerCategory[];
  answers: RoutineMeasurementRow[];
}> {
  const client = await getClient(userId);
  try {
    const categoriesResult = await client.query(
      `SELECT c.id, c.name, c.display_name, c.is_routine, c.routine_group,
              c.notes, c.schedule_type, c.schedule_days_of_week,
              c.schedule_interval_days,
              c.schedule_start_date::TEXT AS schedule_start_date,
              c.reminder_times,
              (SELECT MIN(m.entry_date)::TEXT FROM custom_measurements m
                WHERE m.user_id = $1 AND m.category_id = c.id)
                AS first_answer_date
       FROM custom_categories c
       WHERE c.user_id = $1
         AND c.is_routine = true
         AND NOT c.is_archived
         AND c.data_type = 'boolean'
         AND c.name <> ALL($2::text[])
       ORDER BY c.name ASC`,
      [userId, OWNER_ONLY_CUSTOM_CATEGORY_NAMES]
    );
    const routines = categoriesResult.rows as RoutineAnswerCategory[];
    if (routines.length === 0) return { routines, answers: [] };
    const answersResult = await client.query(
      `SELECT category_id, entry_date::TEXT AS entry_date, value
       FROM custom_measurements
       WHERE user_id = $1
         AND category_id = ANY($2::uuid[])
         AND entry_date BETWEEN $3 AND $4`,
      [userId, routines.map((routine) => routine.id), from, to]
    );
    return {
      routines,
      answers: answersResult.rows as RoutineMeasurementRow[],
    };
  } finally {
    client.release();
  }
}

export {
  getRoutineAnswers,
  listHabits,
  upsertHabitLog,
  getHabitHistory,
  getRoutinesForDay,
  getRoutineForDay,
};
export default {
  getRoutineAnswers,
  listHabits,
  upsertHabitLog,
  getHabitHistory,
  getRoutinesForDay,
  getRoutineForDay,
};
