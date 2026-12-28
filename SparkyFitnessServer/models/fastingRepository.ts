import { getClient } from '../db/poolManager.js';
import {
  dayRangeToUtcRange,
  type FastingOutcomeFields,
} from '@workspace/shared';
import type { PoolClient } from 'pg';

const FASTING_LOG_CLIENT_ID_INDEX = 'idx_fasting_logs_user_client_id';

export interface FastingLogRow {
  id: string;
  user_id: string;
  start_time: Date | string;
  end_time: Date | string | null;
  target_end_time: Date | string | null;
  duration_minutes: number | null;
  fasting_type: string | null;
  status: string | null;
  client_id: string | null;
  outcome?: string | null;
  end_reason?: string | null;
  secondary_reasons?: string[] | null;
  difficulty?: number | null;
  notes?: string | null;
  created_at: Date | string | null;
  updated_at: Date | string | null;
}

const OUTCOME_COLUMNS = [
  'outcome',
  'end_reason',
  'secondary_reasons',
  'difficulty',
  'notes',
] as const;

/** `col = $n` assignments for the outcome fields the caller actually sent. */
function outcomeAssignments(
  fields: FastingOutcomeFields | undefined,
  firstParam: number
): { sets: string[]; values: unknown[] } {
  const sets: string[] = [];
  const values: unknown[] = [];
  if (!fields) return { sets, values };
  for (const column of OUTCOME_COLUMNS) {
    if (fields[column] === undefined) continue;
    sets.push(column + ' = $' + (firstParam + values.length));
    values.push(fields[column]);
  }
  return { sets, values };
}

async function createFastingLog(
  userId: string,
  startTime: string | Date,
  targetEndTime: string | Date | null,
  fastingType: string | null,
  clientId: string | null = null,
  dbClient?: PoolClient
): Promise<FastingLogRow> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `INSERT INTO fasting_logs (user_id, start_time, target_end_time, fasting_type, status, client_id)
       VALUES ($1, $2, $3, $4, 'ACTIVE', $5)
       RETURNING id, user_id, start_time, end_time, target_end_time, duration_minutes, fasting_type, status, client_id, created_at, updated_at`,
      [userId, startTime, targetEndTime, fastingType, clientId]
    );
    return result.rows[0] as FastingLogRow;
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}

async function findFastingLogByClientId(
  userId: string,
  clientId: string,
  dbClient?: PoolClient
): Promise<FastingLogRow | null> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT id, user_id, start_time, end_time, target_end_time, duration_minutes, fasting_type, status, client_id, created_at, updated_at
       FROM fasting_logs
       WHERE user_id = $1 AND client_id = $2
       LIMIT 1`,
      [userId, clientId]
    );
    return (result.rows[0] as FastingLogRow | undefined) ?? null;
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}

async function createCompletedFast(
  userId: string,
  startTime: string | Date,
  endTime: string | Date,
  targetEndTime: string | Date | null,
  durationMinutes: number,
  fastingType: string,
  dbClient?: PoolClient,
  outcome?: FastingOutcomeFields
): Promise<Record<string, unknown> | null> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `INSERT INTO fasting_logs (user_id, start_time, end_time, target_end_time, duration_minutes, fasting_type, status,
                                 outcome, end_reason, secondary_reasons, difficulty, notes)
       SELECT $1, $2::timestamptz, $3::timestamptz, $4::timestamptz, $5, $6, 'COMPLETED',
              $7, $8, $9::text[], $10::smallint, $11
       WHERE NOT EXISTS (
         SELECT 1 FROM fasting_logs
         WHERE user_id = $1
           AND start_time >= ($2::timestamptz - interval '60 minutes')
           AND start_time <= ($2::timestamptz + interval '60 minutes')
       )
       RETURNING id, user_id, start_time, end_time, target_end_time, duration_minutes, fasting_type, status,
                 outcome, end_reason, secondary_reasons, difficulty, notes, created_at, updated_at`,
      [
        userId,
        startTime,
        endTime,
        targetEndTime,
        durationMinutes,
        fastingType,
        outcome?.outcome ?? null,
        outcome?.end_reason ?? null,
        outcome?.secondary_reasons ?? null,
        outcome?.difficulty ?? null,
        outcome?.notes ?? null,
      ]
    );
    return (result.rows[0] as Record<string, unknown>) ?? null;
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}

/**
 * Adds a fast that already happened (#2502). Refuses, by returning null, when it
 * overlaps another fast (an active one counts as running on without end), so
 * history never double-counts the same hours.
 */
async function createManualFast(
  userId: string,
  fast: {
    startTime: string;
    endTime: string;
    targetEndTime: string | null;
    durationMinutes: number;
    fastingType: string;
  },
  outcome?: FastingOutcomeFields
): Promise<FastingLogRow | null> {
  const client = await getClient(userId);
  try {
    // The overlap check and the insert are one step under the same per-person
    // lock auto-calculation takes, so two writers cannot both pass the check.
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `sync_auto_fasts:${userId}`,
    ]);
    const result = await client.query(
      `INSERT INTO fasting_logs (user_id, start_time, end_time, target_end_time, duration_minutes, fasting_type, status,
                                 outcome, end_reason, secondary_reasons, difficulty, notes)
       SELECT $1, $2::timestamptz, $3::timestamptz, $4::timestamptz, $5, $6, 'COMPLETED',
              $7, $8, $9::text[], $10::smallint, $11
       WHERE NOT EXISTS (
         SELECT 1 FROM fasting_logs
         WHERE user_id = $1
           AND status <> 'CANCELLED'
           AND start_time < $3::timestamptz
           AND COALESCE(end_time, 'infinity'::timestamptz) > $2::timestamptz
       )
       RETURNING *`,
      [
        userId,
        fast.startTime,
        fast.endTime,
        fast.targetEndTime,
        fast.durationMinutes,
        fast.fastingType,
        outcome?.outcome ?? null,
        outcome?.end_reason ?? null,
        outcome?.secondary_reasons ?? null,
        outcome?.difficulty ?? null,
        outcome?.notes ?? null,
      ]
    );
    await client.query('COMMIT');
    return (result.rows[0] as FastingLogRow | undefined) ?? null;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Whether a fast that was not cancelled shares any time with [start, end). An
 * active one counts as running on without end. Periods that only touch do not.
 * `exceptId` leaves out the fast being edited.
 */
async function hasOverlappingFast(
  userId: string,
  startTime: string | Date,
  endTime: string | Date,
  dbClient?: PoolClient,
  exceptId: string | null = null
): Promise<boolean> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT 1 FROM fasting_logs
       WHERE user_id = $1
         AND status <> 'CANCELLED'
         AND start_time < $3::timestamptz
         AND COALESCE(end_time, 'infinity'::timestamptz) > $2::timestamptz
         AND ($4::uuid IS NULL OR id <> $4::uuid)
       LIMIT 1`,
      [userId, startTime, endTime, exceptId]
    );
    return result.rows.length > 0;
  } finally {
    if (!dbClient) client.release();
  }
}

/**
 * The completed fast that ran past `instant` and ended last, if any. One dated
 * to start after `startedBy` covers none of the time up to then.
 */
async function findCompletedFastEndingAfter(
  userId: string,
  instant: string | Date,
  startedBy: string | Date,
  dbClient?: PoolClient
): Promise<{
  id: string;
  status: string;
  start_time: string;
  end_time: string | null;
} | null> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT id, status, start_time, end_time FROM fasting_logs
       WHERE user_id = $1
         AND status = 'COMPLETED'
         AND end_time > $2::timestamptz
         AND start_time <= $3::timestamptz
       ORDER BY end_time DESC
       LIMIT 1`,
      [userId, instant, startedBy]
    );
    return (
      (result.rows[0] as {
        id: string;
        status: string;
        start_time: string;
        end_time: string | null;
      }) || null
    );
  } finally {
    if (!dbClient) client.release();
  }
}

async function findFastNearStartTime(
  userId: string,
  startTime: string | Date,
  toleranceMinutes = 60,
  dbClient?: PoolClient,
  cancelledLast = false
): Promise<{
  id: string;
  status: string;
  start_time: string;
  end_time: string | null;
} | null> {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT id, status, start_time, end_time FROM fasting_logs
       WHERE user_id = $1
         AND start_time >= ($2::timestamptz - ($3 || ' minutes')::interval)
         AND start_time <= ($2::timestamptz + ($3 || ' minutes')::interval)
       ORDER BY ($4::boolean AND status = 'CANCELLED'),
         ABS(EXTRACT(EPOCH FROM (start_time - $2::timestamptz))) ASC
       LIMIT 1`,
      [userId, startTime, toleranceMinutes, cancelledLast]
    );
    return (
      (result.rows[0] as {
        id: string;
        status: string;
        start_time: string;
        end_time: string | null;
      }) || null
    );
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}

async function endFast(
  id: string,
  userId: string,
  endTime: string | Date,
  durationMinutes: number,
  startTime?: string | Date | null,
  dbClient?: PoolClient,
  outcome?: FastingOutcomeFields
) {
  const client = dbClient ?? (await getClient(userId));
  try {
    // Build dynamic SET clause so we can optionally update start_time
    const setParts: string[] = [];
    const values: unknown[] = [];
    let idx = 1;
    setParts.push(`end_time = $${idx++}`);
    values.push(endTime);
    setParts.push(`duration_minutes = $${idx++}`);
    values.push(durationMinutes);
    // Note: mood_entry_id and weight_at_end removed from fasting_logs by design
    if (startTime !== undefined && startTime !== null) {
      setParts.push(`start_time = $${idx++}`);
      values.push(startTime);
    }
    const outcomeSet = outcomeAssignments(outcome, idx);
    setParts.push(...outcomeSet.sets);
    values.push(...outcomeSet.values);
    idx += outcomeSet.values.length;
    setParts.push("status = 'COMPLETED'");
    setParts.push('updated_at = NOW()');
    const whereIdPos = idx++;
    const whereUserPos = idx++;
    const query = `UPDATE fasting_logs SET ${setParts.join(', ')} WHERE id = $${whereIdPos} AND user_id = $${whereUserPos} AND status = 'ACTIVE' RETURNING *`;
    values.push(id, userId);
    const result = await client.query(query, values);
    return result.rows[0];
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFastingById(id: any, userId: any, dbClient?: PoolClient) {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      'SELECT * FROM fasting_logs WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    return result.rows[0];
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}
/** Reads a fast and keeps other writers off it until the transaction ends. */
async function lockFast(id: string, userId: string, client: PoolClient) {
  const result = await client.query(
    'SELECT * FROM fasting_logs WHERE id = $1 AND user_id = $2 FOR UPDATE',
    [id, userId]
  );
  return result.rows[0];
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getCurrentFast(userId: any, dbClient?: PoolClient) {
  const client = dbClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT * FROM fasting_logs
       WHERE user_id = $1 AND status = 'ACTIVE'
       ORDER BY start_time DESC
       LIMIT 1`,
      [userId]
    );
    return result.rows[0];
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFastingHistory(userId: any, limit = 50, offset = 0) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT fl.*
       FROM fasting_logs fl
       WHERE fl.user_id = $1
       ORDER BY fl.start_time DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
/** The columns a fast update may change; only the keys present are written. */
export interface FastUpdate extends FastingOutcomeFields {
  start_time?: Date | string;
  target_end_time?: Date | string | null;
  end_time?: Date | string | null;
  duration_minutes?: number | null;
  status?: string;
  fasting_type?: string | null;
}

async function updateFast(
  id: string,
  userId: string,
  updates: FastUpdate,
  dbClient?: PoolClient
) {
  const client = dbClient ?? (await getClient(userId));
  try {
    const {
      start_time,
      target_end_time,
      end_time,
      duration_minutes,
      status,
      fasting_type,
      outcome,
      end_reason,
      secondary_reasons,
      difficulty,
      notes,
    } = updates;
    //Build dynamic update query
    let query = 'UPDATE fasting_logs SET updated_at = NOW()';
    const values = [];
    let paramIndex = 1;
    if (start_time !== undefined) {
      query += `, start_time = $${paramIndex++}`;
      values.push(start_time);
    }
    if (target_end_time !== undefined) {
      query += `, target_end_time = $${paramIndex++}`;
      values.push(target_end_time);
    }
    if (end_time !== undefined) {
      query += `, end_time = $${paramIndex++}`;
      values.push(end_time);
    }
    if (duration_minutes !== undefined) {
      query += `, duration_minutes = $${paramIndex++}`;
      values.push(duration_minutes);
    }
    if (status !== undefined) {
      query += `, status = $${paramIndex++}`;
      values.push(status);
    }
    if (fasting_type !== undefined) {
      query += `, fasting_type = $${paramIndex++}`;
      values.push(fasting_type);
    }
    const outcomeSet = outcomeAssignments(
      { outcome, end_reason, secondary_reasons, difficulty, notes },
      paramIndex
    );
    for (const assignment of outcomeSet.sets) query += ', ' + assignment;
    values.push(...outcomeSet.values);
    paramIndex += outcomeSet.values.length;
    query += ` WHERE id = $${paramIndex++} AND user_id = $${paramIndex++} RETURNING *`;
    values.push(id, userId);
    const result = await client.query(query, values);
    return result.rows[0];
  } finally {
    if (!dbClient) {
      client.release();
    }
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getFastingStats(userId: any) {
  const client = await getClient(userId);
  try {
    // Example stats: Total completed fasts, total hours fasted, current streak (simplified)
    const result = await client.query(
      `
            SELECT
                COUNT(*) FILTER (WHERE status = 'COMPLETED') as total_completed_fasts,
                SUM(duration_minutes) FILTER (WHERE status = 'COMPLETED') as total_minutes_fasted,
                AVG(duration_minutes) FILTER (WHERE status = 'COMPLETED') as average_duration_minutes
            FROM fasting_logs
            WHERE user_id = $1
        `,
      [userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
// Get fasting logs within a date range (inclusive). Returns completed fasts only.
async function getFastingLogsByDateRange(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any,
  timezone = 'UTC'
) {
  const client = await getClient(userId);
  try {
    // Convert day-string range to UTC timestamp range in the user's timezone,
    // then use a standard overlap check instead of ::date casts.
    const { start, end } = dayRangeToUtcRange(startDate, endDate, timezone);
    const result = await client.query(
      `SELECT * FROM fasting_logs
             WHERE user_id = $1
               AND status = 'COMPLETED'
               AND start_time < $3 AND end_time >= $2
             ORDER BY start_time DESC`,
      [userId, start, end]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// Fasting logs whose window overlaps the given calendar day in the user's
// timezone, including active fasts with no end_time. Backs the chatbot
// check-in diary (ai/tools/checkinTools.ts).
async function getFastingLogsOverlappingDay(
  userId: string,
  date: string,
  timezone: string
) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, start_time, end_time, status, fasting_type
       FROM fasting_logs
       WHERE user_id = $1
         AND (start_time AT TIME ZONE $3)::date <= $2::date
         AND (end_time IS NULL OR (end_time AT TIME ZONE $3)::date >= $2::date)
       ORDER BY start_time ASC`,
      [userId, date, timezone]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteFastingLog(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'DELETE FROM fasting_logs WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, userId]
    );
    return result.rows[0];
  } finally {
    client.release();
  }
}
export { createFastingLog };
export { FASTING_LOG_CLIENT_ID_INDEX };
export { findFastingLogByClientId };
export { createCompletedFast };
async function withUserLock<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `sync_auto_fasts:${userId}`,
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export { createManualFast, withUserLock };
export { findFastNearStartTime, hasOverlappingFast };
export { endFast };
export { getFastingById, lockFast };
export { getCurrentFast };
export { getFastingHistory };
export { updateFast };
export { getFastingStats };
export { getFastingLogsByDateRange };
export { getFastingLogsOverlappingDay };
export { deleteFastingLog };
export default {
  FASTING_LOG_CLIENT_ID_INDEX,
  createFastingLog,
  findFastingLogByClientId,
  createCompletedFast,
  createManualFast,
  withUserLock,
  findFastNearStartTime,
  findCompletedFastEndingAfter,
  hasOverlappingFast,
  endFast,
  getFastingById,
  lockFast,
  getCurrentFast,
  getFastingHistory,
  updateFast,
  getFastingStats,
  getFastingLogsByDateRange,
  getFastingLogsOverlappingDay,
  deleteFastingLog,
};
