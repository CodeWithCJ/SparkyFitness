/**
 * Liftosaur workout sessions (exercise_preset_entries rows with source
 * 'Liftosaur'), kept across re-syncs by their Liftosaur record id in
 * `source_id`.
 *
 * Sessions must survive a re-sync, not be deleted and recreated:
 * exercise_entries.exercise_preset_entry_id cascades on delete, so dropping a
 * session would take its entries (and anything the user added to them) with
 * it, and the in-place entry update in _createExerciseEntryWithClient would
 * never get a chance to run. The upsert and the entry move are shared with
 * Garmin in models/syncedWorkoutSessionRepository.ts.
 */
import type { PoolClient } from 'pg';
import { log } from '../../config/logging.js';
import {
  moveEntryToSessionWithClient,
  upsertSyncedSessionWithClient,
  type SyncedSessionInput,
} from '../../models/syncedWorkoutSessionRepository.js';

export const LIFTOSAUR_SESSION_SOURCE = 'Liftosaur';

/** `source_id` is the Liftosaur history record id. */
export type LiftosaurSessionInput = SyncedSessionInput;

/**
 * Return the id of the session for this Liftosaur record, creating it when it
 * does not exist yet. An existing session only takes the provider-owned
 * fields (date and preset); its name, description and notes stay as they are,
 * so edits made in SparkyFitness survive.
 */
export function upsertLiftosaurSessionWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  session: LiftosaurSessionInput
): Promise<string> {
  return upsertSyncedSessionWithClient(
    client,
    userId,
    actingUserId,
    LIFTOSAUR_SESSION_SOURCE,
    session
  );
}

/**
 * Delete Liftosaur sessions in a day range that are not being re-sent: the
 * workout was deleted in Liftosaur, or the session predates source ids.
 * Run it after the entries that are not being re-sent have been deleted (that
 * path clears their calorie links), since removing a session cascades to its
 * remaining entries.
 */
export async function deleteLiftosaurSessionsNotInWithClient(
  client: PoolClient,
  userId: string,
  startDate: string,
  endDate: string,
  keepSourceIds: string[]
): Promise<number> {
  const result = await client.query(
    `DELETE FROM exercise_preset_entries
     WHERE user_id = $1
       AND source = $2
       AND entry_date BETWEEN $3 AND $4
       AND (source_id IS NULL OR NOT (source_id = ANY($5::text[])))`,
    [userId, LIFTOSAUR_SESSION_SOURCE, startDate, endDate, keepSourceIds]
  );
  const deleted = result.rowCount ?? 0;
  if (deleted > 0) {
    log(
      'info',
      `[liftosaurSessionRepository] Deleted ${deleted} Liftosaur sessions no longer in Liftosaur for user ${userId} from ${startDate} to ${endDate}.`
    );
  }
  return deleted;
}

export { moveEntryToSessionWithClient };

/** What a stored Liftosaur entry says about its duration. */
export interface StoredEntryDuration {
  duration_minutes: number;
  /** Fields the user edited, which a re-sync keeps (see utils/manualFields.ts). */
  manual_fields: string[];
}

/**
 * Stored duration and edited fields of the Liftosaur entries with these
 * source ids, keyed by source id, so a re-sync can keep the workout duration
 * on the entry that held it before.
 */
export async function getStoredEntryDurationsWithClient(
  client: PoolClient,
  userId: string,
  sourceIds: string[]
): Promise<Map<string, StoredEntryDuration>> {
  if (sourceIds.length === 0) return new Map();
  const result = await client.query<
    StoredEntryDuration & { source_id: string }
  >(
    `SELECT source_id,
            COALESCE(duration_minutes, 0)::float8 AS duration_minutes,
            COALESCE(manual_fields, '{}') AS manual_fields
     FROM exercise_entries
     WHERE user_id = $1 AND source = $2 AND source_id = ANY($3::text[])`,
    [userId, LIFTOSAUR_SESSION_SOURCE, sourceIds]
  );
  return new Map(
    result.rows.map((row) => [
      row.source_id,
      {
        duration_minutes: Number(row.duration_minutes) || 0,
        manual_fields: row.manual_fields ?? [],
      },
    ])
  );
}
