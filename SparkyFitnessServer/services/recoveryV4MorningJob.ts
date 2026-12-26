import type { PoolClient } from 'pg';
import { log } from '../config/logging.js';
import { getSystemClient, withFixedActor } from '../db/poolManager.js';
import { isShuttingDown } from '../utils/shutdownHooks.js';
import { finalizeNativeRecoveryV4 } from './recoveryV4Service.js';

interface Candidate {
  user_id: string;
  wake_date: string;
}

const BATCH_SIZE = 24;

// Each instance can win different scheduled ticks. A cursor prevents one
// instance from indefinitely retrying an incomplete batch. The snapshot
// insert, not the cursor, protects against concurrent ticks on other instances.
let after: Candidate | undefined;

async function listCandidates(): Promise<Candidate[]> {
  const client: PoolClient = await getSystemClient();
  try {
    const { rows } = await client.query<Candidate>(
      `SELECT DISTINCT n.user_id, n.entry_date AS wake_date
       FROM sleep_entries n
       WHERE n.entry_date BETWEEN (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date - 1
                              AND (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date + 1
         AND n.wake_time BETWEEN CURRENT_TIMESTAMP - INTERVAL '24 hours'
                             AND CURRENT_TIMESTAMP - INTERVAL '90 minutes'
         AND GREATEST(n.updated_at, n.created_at, n.wake_time)
               <= CURRENT_TIMESTAMP - INTERVAL '30 minutes'
         AND n.wake_time > n.bedtime
         AND n.wake_time - n.bedtime <= INTERVAL '24 hours'
         AND COALESCE(n.time_asleep_in_seconds, n.duration_in_seconds)
               BETWEEN 1 AND 86400
         AND n.avg_overnight_hrv > 0
         AND n.resting_heart_rate > 0
         AND ($1::uuid IS NULL OR (n.user_id, n.entry_date) > ($1::uuid, $2::date))
         AND NOT EXISTS (
           SELECT 1 FROM recovery_v4_morning_snapshots s
           WHERE s.user_id = n.user_id AND s.wake_date = n.entry_date
         )
       ORDER BY n.user_id, wake_date
       LIMIT $3`,
      [after?.user_id ?? null, after?.wake_date ?? null, BATCH_SIZE]
    );
    return rows;
  } finally {
    client.release();
  }
}

/**
 * Find potential mornings using IDs and dates only. The shared finalizer
 * checks the actual main night and the owner's current date under RLS.
 */
export async function runRecoveryV4MorningJob(): Promise<void> {
  if (isShuttingDown()) return;
  const candidates = await listCandidates();
  let errors = 0;
  let processed = 0;
  for (const candidate of candidates) {
    if (isShuttingDown()) break;
    try {
      await withFixedActor(candidate.user_id, () =>
        finalizeNativeRecoveryV4(candidate.user_id, candidate.wake_date)
      );
    } catch {
      errors += 1;
    }
    after = candidate;
    processed += 1;
  }
  if (processed === candidates.length && processed < BATCH_SIZE) {
    after = undefined;
  }
  if (errors)
    log(
      'warn',
      `[CRON] Recovery V4 morning finalization failed for ${errors} candidate(s).`
    );
}
