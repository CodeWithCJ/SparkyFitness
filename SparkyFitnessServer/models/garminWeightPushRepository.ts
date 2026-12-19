import { getClient, getSystemClient } from '../db/poolManager.js';

export interface WeighIn {
  entry_date: string;
  weight_kg: number;
  body_fat_percentage: number | null;
  /** What was last sent for the day, when something was. */
  previous_weight_kg?: number | null;
  previous_body_fat_percentage?: number | null;
}

export async function getPushSetting(userId: string): Promise<boolean> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'SELECT garmin_push_weight FROM user_preferences WHERE user_id = $1',
      [userId]
    );
    const row = result.rows[0] as { garmin_push_weight: boolean } | undefined;
    return row?.garmin_push_weight ?? false;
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
         user_id, garmin_push_weight, created_at, updated_at
       ) VALUES ($1, $2, now(), now())
       ON CONFLICT (user_id) DO UPDATE SET
         garmin_push_weight = EXCLUDED.garmin_push_weight,
         updated_at = now()
       RETURNING garmin_push_weight`,
      [userId, enabled]
    );
    return (result.rows[0] as { garmin_push_weight: boolean })
      .garmin_push_weight;
  } finally {
    client.release();
  }
}

/**
 * The weigh-ins in a day range that Garmin has not been sent yet or that
 * changed since they were sent, oldest first.
 */
export async function getWeighInsToPush(
  userId: string,
  start: string,
  end: string
): Promise<WeighIn[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT to_char(m.entry_date, 'YYYY-MM-DD') AS entry_date,
              m.weight::float8 AS weight_kg,
              m.body_fat_percentage::float8 AS body_fat_percentage,
              p.weight_kg::float8 AS previous_weight_kg,
              p.body_fat_percentage::float8 AS previous_body_fat_percentage
       FROM check_in_measurements m
       LEFT JOIN garmin_weight_pushes p
         ON p.user_id = m.user_id AND p.entry_date = m.entry_date
       WHERE m.user_id = $1 AND m.entry_date BETWEEN $2 AND $3
         AND m.weight IS NOT NULL AND m.weight > 0
         AND (p.user_id IS NULL
              OR p.weight_kg IS DISTINCT FROM m.weight
              OR p.body_fat_percentage IS DISTINCT FROM m.body_fat_percentage)
       ORDER BY m.entry_date`,
      [userId, start, end]
    );
    return result.rows as WeighIn[];
  } finally {
    client.release();
  }
}

/** Logs what Garmin now holds, after it accepted (or already had) the weigh-ins. */
export async function upsertPushes(
  userId: string,
  rows: WeighIn[]
): Promise<void> {
  if (rows.length === 0) return;
  const client = await getClient(userId);
  try {
    await client.query(
      `INSERT INTO garmin_weight_pushes
         (user_id, entry_date, weight_kg, body_fat_percentage, pushed_at)
       SELECT $1, r.entry_date, r.weight_kg, r.body_fat_percentage, now()
       FROM jsonb_to_recordset($2::jsonb) AS r(
         entry_date date, weight_kg numeric, body_fat_percentage numeric)
       ON CONFLICT (user_id, entry_date) DO UPDATE SET
         weight_kg = EXCLUDED.weight_kg,
         body_fat_percentage = EXCLUDED.body_fat_percentage,
         pushed_at = EXCLUDED.pushed_at`,
      [userId, JSON.stringify(rows)]
    );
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
       FROM garmin_weight_pushes WHERE user_id = $1`,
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
       WHERE up.garmin_push_weight
       ORDER BY p.user_id, p.created_at DESC`
    );
    return result.rows as { user_id: string; provider_id: string }[];
  } finally {
    client.release();
  }
}
