import {
  recoveryV4MorningSnapshotsSchema,
  type RecoveryV4MorningSnapshot,
} from '@workspace/shared';
import {
  withClient,
  withTransaction,
  type TransactionClient,
} from '../db/clientScope.js';
import { MAX_SLEEP_STAGES_PER_ENTRY } from '../utils/sleepStageLimits.js';

/** Serialize snapshot insertion with an explicit provider-data purge. */
export async function lockRecoveryV4Snapshots(
  client: TransactionClient,
  userId: string
) {
  if (client.getTransactionStatus() !== 'T') {
    throw new Error('Recovery snapshot locks require an active transaction');
  }
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    `recovery-v4-snapshots:${userId}`,
  ]);
}

/**
 * Older server builds replace the public policy set during startup. Fail
 * closed instead of treating inaccessible snapshots as an empty result.
 */
export async function assertRecoveryV4SnapshotPolicies(
  client: TransactionClient
): Promise<void> {
  // Keep the table lock until the caller finishes reading or purging.
  await client.query(
    'LOCK TABLE public.recovery_v4_morning_snapshots IN ACCESS SHARE MODE'
  );
  const { rows } = await client.query<{ ready: boolean }>(
    `SELECT c.relrowsecurity AND (
       SELECT COUNT(*) = 3
       FROM pg_catalog.pg_policy p
       WHERE p.polrelid = c.oid
         AND (p.polname, p.polcmd) IN (
           ('owner_select_policy', 'r'),
           ('owner_insert_policy', 'a'),
           ('owner_delete_policy', 'd')
         )
     ) AS ready
     FROM pg_catalog.pg_class c
     WHERE c.oid = 'public.recovery_v4_morning_snapshots'::regclass`
  );
  if (!rows[0]?.ready) {
    throw new Error('Morning Recovery database policies are not installed');
  }
}

export type FixedRecoveryV4Point = RecoveryV4MorningSnapshot['snapshot'];

export async function getRecoveryV4Mornings(
  userId: string,
  first: string,
  last: string
): Promise<RecoveryV4MorningSnapshot[]> {
  return withTransaction({ targetUserId: userId }, async (client) => {
    await assertRecoveryV4SnapshotPolicies(client);
    const { rows } = await client.query(
      `SELECT user_id, wake_date, snapshot, finalized_at, sleep_entry_ids, sleep_start, sleep_end
       FROM recovery_v4_morning_snapshots
       WHERE user_id = $1 AND wake_date BETWEEN $2::date AND $3::date`,
      [userId, first, last]
    );
    return rows.map((row) => recoveryV4MorningSnapshotsSchema.parse(row));
  });
}

// Compare the values read by the recovery night query. An identical write
// or sleep-score refresh can replace a PostgreSQL tuple without changing
// recovery. Use the same date-scoped, canonical expression on both reads.
// An oversized legacy entry produces no revision, so the insert comparison
// fails even if the entry exceeded the budget after the initial read.
const sleepRevision = `(
  SELECT CASE WHEN bool_or(stage.overflowed) THEN NULL ELSE
    encode(sha256(convert_to(COALESCE(jsonb_agg(
      jsonb_build_array(
        n.id, n.source, n.bedtime, n.wake_time,
        COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds),
        n.avg_overnight_hrv, n.resting_heart_rate,
        n.average_respiration_value, n.average_spo2_value,
        GREATEST(n.created_at, n.updated_at), stage.revision
      )
      ORDER BY n.id
    )::text, '[]'), 'UTF8')), 'hex')
  END
  FROM sleep_entries n
  CROSS JOIN LATERAL (
    SELECT COUNT(*) > ${MAX_SLEEP_STAGES_PER_ENTRY} AS overflowed,
           jsonb_agg(
             jsonb_build_array(s.id, s.stage_type, s.start_time, s.end_time,
                               GREATEST(s.created_at, s.updated_at))
             ORDER BY s.id
           ) AS revision
    FROM (
      SELECT id, stage_type, start_time, end_time, created_at, updated_at
      FROM sleep_entry_stages
      WHERE user_id = $1 AND entry_id = n.id
      LIMIT ${MAX_SLEEP_STAGES_PER_ENTRY + 1}
    ) s
  ) stage
  WHERE n.user_id = $1 AND n.entry_date = $2::date
)`;

export async function getRecoveryV4SleepRevision(userId: string, date: string) {
  return withClient({ targetUserId: userId }, async (client) => {
    const { rows } = await client.query<{ revision: string | null }>(
      `SELECT ${sleepRevision} AS revision`,
      [userId, date]
    );
    return rows[0]!.revision;
  });
}

export async function saveRecoveryV4Morning(
  userId: string,
  point: FixedRecoveryV4Point,
  revision: string,
  timeZone: string,
  provenance?: { entryIds: string[]; start: Date; end: Date }
): Promise<boolean> {
  return withTransaction({ targetUserId: userId }, async (client) => {
    await lockRecoveryV4Snapshots(client, userId);
    // Defer saving if a sleep change committed before the insert statement.
    // The conflict target makes concurrent finalizers converge on one record.
    const { rowCount } = await client.query(
      `INSERT INTO recovery_v4_morning_snapshots
         (user_id, wake_date, snapshot, finalized_at, sleep_entry_ids, sleep_start, sleep_end)
       SELECT $1, $2::date, $3::jsonb, statement_timestamp(),
              $6::uuid[], $7::timestamptz, $8::timestamptz
       WHERE $2::date = (statement_timestamp() AT TIME ZONE $5::text)::date
         AND $4::text = ${sleepRevision}
       ON CONFLICT (user_id, wake_date) DO NOTHING`,
      [
        userId,
        point.date,
        JSON.stringify(point),
        revision,
        timeZone,
        provenance?.entryIds ?? [],
        provenance?.start ?? null,
        provenance?.end ?? null,
      ]
    );
    return rowCount === 1;
  });
}
