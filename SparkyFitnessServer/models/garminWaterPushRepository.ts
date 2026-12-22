import { USER_ORIGINATED_SOURCES } from '@workspace/shared';
import { getClient, getSystemClient } from '../db/poolManager.js';
import { lockWaterAggregates } from './measurementRepository.js';

/** A day whose water logged here differs from what Garmin has been sent. */
export interface WaterDayToPush {
  entry_date: string;
  /** Water logged in SparkyFitness itself that day, in ml. */
  water_ml: number;
  /** What this app has added to Garmin's total for the day so far, in ml. */
  sent_ml: number;
}

/** Smaller differences are rounding, not a drink. */
const MIN_CHANGE_ML = 1;

export async function getPushSetting(userId: string): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT garmin_push_water FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    const row = result.rows[0] as { garmin_push_water: boolean } | undefined;
    return row?.garmin_push_water ?? false;
  } finally {
    client.release();
  }
}

/**
 * Forgets what was sent, for when the Garmin account is unlinked or replaced:
 * the next account is a different Garmin total that has received nothing.
 */
export async function clearPushes(userId: string): Promise<void> {
  const client = await getClient(userId);
  try {
    await client.query('DELETE FROM garmin_water_pushes WHERE user_id = $1', [
      userId,
    ]);
  } finally {
    client.release();
  }
}

export async function setPushSetting(
  userId: string,
  enabled: boolean
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `INSERT INTO user_preferences (
         user_id, garmin_push_water, created_at, updated_at
       ) VALUES ($1, $2, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET
         garmin_push_water = EXCLUDED.garmin_push_water,
         updated_at = now()
       RETURNING garmin_push_water`,
      [userId, enabled]
    );
    return (result.rows[0] as { garmin_push_water: boolean }).garmin_push_water;
  } finally {
    client.release();
  }
}

/**
 * The days in a range whose water logged in SparkyFitness (the
 * user-originated sources only, never a synced provider, so nothing that
 * came from Garmin or another app is ever sent) differs from what Garmin has
 * been sent, oldest first. A day whose drinks were all deleted comes back
 * with water_ml 0, so the push can take them off Garmin too.
 */
export async function getWaterDaysToPush(
  userId: string,
  start: string,
  end: string
): Promise<WaterDayToPush[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `WITH ours AS (
         SELECT entry_date, SUM(water_ml) AS total
         FROM water_intake
         WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
           AND lower(source) = ANY($4::text[])
         GROUP BY entry_date
       ),
       sent AS (
         SELECT entry_date, water_ml
         FROM garmin_water_pushes
         WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
       )
       SELECT to_char(COALESCE(o.entry_date, s.entry_date), 'YYYY-MM-DD') AS entry_date,
              COALESCE(o.total, 0)::float8 AS water_ml,
              COALESCE(s.water_ml, 0)::float8 AS sent_ml
       FROM ours o
       FULL JOIN sent s ON s.entry_date = o.entry_date
       WHERE abs(COALESCE(o.total, 0) - COALESCE(s.water_ml, 0)) >= $5
       ORDER BY 1`,
      [userId, start, end, [...USER_ORIGINATED_SOURCES], MIN_CHANGE_ML]
    );
    return result.rows as WaterDayToPush[];
  } finally {
    client.release();
  }
}

/** Records what Garmin now holds from this app, after it took the change. */
export async function upsertPushes(
  userId: string,
  rows: { entry_date: string; water_ml: number }[]
): Promise<void> {
  if (rows.length === 0) return;
  const client = await getClient(userId);
  try {
    await client.query(
      `INSERT INTO garmin_water_pushes (user_id, entry_date, water_ml, pushed_at)
       SELECT $1, r.entry_date, r.water_ml, now()
       FROM jsonb_to_recordset($2::jsonb) AS r(entry_date date, water_ml numeric)
       ON CONFLICT (user_id, entry_date) DO UPDATE SET
         water_ml = EXCLUDED.water_ml,
         pushed_at = EXCLUDED.pushed_at`,
      [userId, JSON.stringify(rows)]
    );
  } finally {
    client.release();
  }
}

/** What this app has added to Garmin's total, by day, for the days given. */
export async function getSentWaterByDays(
  userId: string,
  days: string[]
): Promise<Map<string, number>> {
  const sent = new Map<string, number>();
  if (days.length === 0) return sent;
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
              water_ml::float8 AS water_ml
       FROM garmin_water_pushes
       WHERE user_id = $1 AND entry_date = ANY($2::date[])`,
      [userId, days]
    );
    for (const row of result.rows as {
      entry_date: string;
      water_ml: number;
    }[]) {
      sent.set(row.entry_date, Number(row.water_ml));
    }
    return sent;
  } finally {
    client.release();
  }
}

/**
 * Removes the stored Garmin water of days where Garmin holds nothing beyond
 * what this app sent, so a drink logged here is not counted twice.
 */
export async function deleteGarminWaterForDays(
  userId: string,
  days: string[]
): Promise<void> {
  if (days.length === 0) return;
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    await lockWaterAggregates(
      client,
      userId,
      days.map((entryDate) => ({ entryDate, source: 'garmin' }))
    );
    await client.query(
      `DELETE FROM water_intake_entries
       WHERE user_id = $1 AND source = 'garmin' AND entry_date = ANY($2::date[])`,
      [userId, days]
    );
    await client.query(
      `DELETE FROM water_intake
       WHERE user_id = $1 AND source = 'garmin' AND entry_date = ANY($2::date[])`,
      [userId, days]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function getPushSummary(
  userId: string
): Promise<{ days: number; since: string | null }> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COUNT(*)::int AS days,
              to_char(MIN(entry_date), 'YYYY-MM-DD') AS since
       FROM garmin_water_pushes WHERE user_id = $1`,
      [userId]
    );
    return result.rows[0] as { days: number; since: string | null };
  } finally {
    client.release();
  }
}

/** Users who opted in and have an active Garmin provider (scheduler only). */
export async function getUsersWithPushEnabled(): Promise<
  { user_id: string; provider_id: string }[]
> {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (p.user_id) p.user_id, p.id AS provider_id
       FROM user_preferences up
       JOIN external_data_providers p
         ON p.user_id = up.user_id AND p.provider_type = 'garmin' AND p.is_active
       WHERE up.garmin_push_water
       ORDER BY p.user_id, p.created_at DESC`
    );
    return result.rows as { user_id: string; provider_id: string }[];
  } finally {
    client.release();
  }
}
