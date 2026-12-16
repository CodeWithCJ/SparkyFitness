import { getClient } from '../db/poolManager.js';
import { lockCustomMeasurementDaysWithClient } from './measurementRepository.js';
import { FEATURE_CUSTOM_CATEGORIES } from '@workspace/shared';

const OWNER_ONLY_CUSTOM_CATEGORY_NAMES = [
  ...(FEATURE_CUSTOM_CATEGORIES.cycle ?? []),
];

// Habits are custom_categories rows with data_type = 'boolean'; completions
// are custom_measurements rows with value 'true'/'false'. Used by the chatbot
// habit tools (ai/tools/habitTools.ts).

async function listHabits(userId: string) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, name, display_name, measurement_type, frequency, data_type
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
         AND data_type = 'boolean'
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
        AND cc.data_type = 'boolean'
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

export { listHabits, upsertHabitLog, getHabitHistory };
export default { listHabits, upsertHabitLog, getHabitHistory };
