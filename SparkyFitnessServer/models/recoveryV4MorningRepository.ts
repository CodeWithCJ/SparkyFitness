import {
  recoveryV4MorningSnapshotsSchema,
  type RecoveryV4MorningSnapshot,
} from '@workspace/shared';
import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';

/** Serialize snapshot insertion with an explicit provider-data purge. */
export async function lockRecoveryV4Snapshots(
  client: PoolClient,
  userId: string
) {
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `recovery-v4-snapshots:${userId}`,
  ]);
}

export type FixedRecoveryV4Point = RecoveryV4MorningSnapshot['snapshot'];

export async function getRecoveryV4Mornings(
  userId: string,
  first: string,
  last: string
): Promise<RecoveryV4MorningSnapshot[]> {
  const client: PoolClient = await getClient(userId);
  try {
    const { rows } = await client.query(
      `SELECT user_id, wake_date, snapshot, finalized_at
       FROM recovery_v4_morning_snapshots
       WHERE user_id = $1 AND wake_date BETWEEN $2::date AND $3::date`,
      [userId, first, last]
    );
    return rows.map((row) => recoveryV4MorningSnapshotsSchema.parse(row));
  } finally {
    client.release();
  }
}

// Compare the values read by the recovery night query. An identical write
// or sleep-score refresh can replace a PostgreSQL tuple without changing
// recovery. Use the same date-scoped, canonical expression on both reads.
const sleepRevision = `(
  SELECT encode(sha256(convert_to(COALESCE(jsonb_agg(
    jsonb_build_array(
      n.id, n.source, n.bedtime, n.wake_time,
      COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds),
      n.avg_overnight_hrv, n.resting_heart_rate,
      n.average_respiration_value, n.average_spo2_value,
      GREATEST(n.created_at, n.updated_at), (
      SELECT jsonb_agg(
        jsonb_build_array(s.id, s.stage_type, s.start_time, s.end_time,
                          GREATEST(s.created_at, s.updated_at))
        ORDER BY s.id
      )
      FROM sleep_entry_stages s WHERE s.user_id = $1 AND s.entry_id = n.id
    ))
    ORDER BY n.id
  )::text, '[]'), 'UTF8')), 'hex')
  FROM sleep_entries n
  WHERE n.user_id = $1 AND n.entry_date = $2::date
)`;

export async function getRecoveryV4SleepRevision(userId: string, date: string) {
  const client: PoolClient = await getClient(userId);
  try {
    const { rows } = await client.query<{ revision: string }>(
      `SELECT ${sleepRevision} AS revision`,
      [userId, date]
    );
    return rows[0]!.revision;
  } finally {
    client.release();
  }
}

export async function saveRecoveryV4Morning(
  userId: string,
  point: FixedRecoveryV4Point,
  revision: string,
  timeZone: string
): Promise<boolean> {
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    await lockRecoveryV4Snapshots(client, userId);
    // Defer saving if a sleep change committed before the insert statement.
    // The conflict target makes concurrent finalizers converge on one record.
    const { rowCount } = await client.query(
      `INSERT INTO recovery_v4_morning_snapshots (user_id, wake_date, snapshot, finalized_at)
       SELECT $1, $2::date, $3::jsonb, statement_timestamp()
       WHERE $2::date = (statement_timestamp() AT TIME ZONE $5::text)::date
         AND $4::text = ${sleepRevision}
       ON CONFLICT (user_id, wake_date) DO NOTHING`,
      [userId, point.date, JSON.stringify(point), revision, timeZone]
    );
    await client.query('COMMIT');
    return rowCount === 1;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
