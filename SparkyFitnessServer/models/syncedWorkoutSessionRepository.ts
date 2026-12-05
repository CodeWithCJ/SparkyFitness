/**
 * Workout sessions written by a provider sync (exercise_preset_entries rows
 * with the provider's source), kept across re-syncs by the provider's own id
 * in `source_id`.
 *
 * A session must survive a re-sync, not be deleted and recreated:
 * exercise_entries.exercise_preset_entry_id cascades on delete, so dropping a
 * session would take its entries (and anything the person changed on them,
 * such as their own note, #3467) with it, and the in-place entry update in
 * _createExerciseEntryWithClient would never get a chance to run. Liftosaur
 * and Garmin use this; Hevy keeps its own (integrations/hevy).
 */
import type { PoolClient } from 'pg';

export interface SyncedSessionInput {
  /** The provider's id for the workout. */
  source_id: string;
  workout_preset_id: number;
  name: string;
  description: string;
  entry_date: string;
  notes: string;
}

export interface UpsertSyncedSessionOptions {
  /**
   * Adopt a session stored before this provider kept session ids: one with no
   * `source_id` whose entries' source_ids start with this prefix (Garmin
   * stores a session's entries as `<activityId>_<n>`). It then takes the id,
   * so its name and notes survive instead of a new session replacing it.
   */
  legacyEntrySourceIdPrefix?: string;
}

/** Escapes LIKE wildcards so a provider id is matched literally. */
const likePrefix = (prefix: string) =>
  `${prefix.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/**
 * Return the id of the session for this provider workout, creating it when it
 * does not exist yet. An existing session only takes the provider-owned
 * fields (date and preset); its name, description and notes stay as they are,
 * so edits made in SparkyFitness survive.
 */
export async function upsertSyncedSessionWithClient(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  source: string,
  session: SyncedSessionInput,
  options: UpsertSyncedSessionOptions = {}
): Promise<string> {
  const existing = await client.query<{ id: string }>(
    `SELECT id FROM exercise_preset_entries
     WHERE user_id = $1 AND source = $2 AND source_id = $3
     ORDER BY created_at, id
     LIMIT 1 FOR UPDATE`,
    [userId, source, session.source_id]
  );
  let existingId = existing.rows[0]?.id;
  if (!existingId && options.legacyEntrySourceIdPrefix !== undefined) {
    const legacy = await client.query<{ id: string }>(
      `SELECT pe.id FROM exercise_preset_entries pe
       WHERE pe.user_id = $1 AND pe.source = $2 AND pe.source_id IS NULL
         AND EXISTS (
           SELECT 1 FROM exercise_entries ee
           WHERE ee.exercise_preset_entry_id = pe.id
             AND ee.user_id = $1
             AND ee.source_id LIKE $3
         )
       ORDER BY pe.created_at, pe.id
       LIMIT 1 FOR UPDATE`,
      [userId, source, likePrefix(options.legacyEntrySourceIdPrefix)]
    );
    existingId = legacy.rows[0]?.id;
    if (existingId) {
      await client.query(
        `UPDATE exercise_preset_entries SET source_id = $3
         WHERE id = $1 AND user_id = $2`,
        [existingId, userId, session.source_id]
      );
    }
  }
  if (existingId) {
    await client.query(
      `UPDATE exercise_preset_entries
       SET workout_preset_id = $3, entry_date = $4, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [existingId, userId, session.workout_preset_id, session.entry_date]
    );
    return existingId;
  }

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO exercise_preset_entries
     (user_id, workout_preset_id, name, description, entry_date,
      created_by_user_id, notes, source, source_id, workout_format)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             COALESCE((SELECT workout_format FROM workout_presets WHERE id = $2), 'standard'))
     RETURNING id`,
    [
      userId,
      session.workout_preset_id,
      session.name,
      session.description,
      session.entry_date,
      actingUserId,
      session.notes,
      source,
      session.source_id,
    ]
  );
  return inserted.rows[0]!.id;
}

/**
 * Move an entry that was updated in place under the session it was just
 * synced into. An entry can still hang under an older session (one from before
 * session ids, which the cleanup deletes); a session delete cascades to its
 * entries, so the entry has to be moved first.
 */
export async function moveEntryToSessionWithClient(
  client: PoolClient,
  userId: string,
  entryId: string,
  sessionId: string
): Promise<void> {
  await client.query(
    `UPDATE exercise_entries
     SET exercise_preset_entry_id = $3, updated_at = NOW()
     WHERE id = $1 AND user_id = $2
       AND exercise_preset_entry_id IS DISTINCT FROM $3`,
    [entryId, userId, sessionId]
  );
}
