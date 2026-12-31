import type { PoolClient } from 'pg';
import type { TrimWindow } from '@workspace/shared';
import {
  TRIMMED_ENTRY_COLUMNS,
  type ActivityParts,
  type EntryValues,
  type StoredLap,
  type StoredSet,
  type StoredZone,
} from '../services/activityTrimCompute.js';
import {
  _bulkInsertExerciseEntryLapsWithClient,
  _deleteExerciseEntryLapsWithClient,
  _replaceExerciseEntryHrZonesWithClient,
  type TelemetryDbClient,
} from './workoutTelemetryRepository.js';

/** What the last write left behind, to tell a sync's rewrite from our own. */
export interface AppliedState {
  entry: EntryValues;
  track: string;
  laps: StoredLap[];
  zones: StoredZone[];
  sets: StoredSet[];
}

export interface ActivityEditRow {
  id: string;
  exercise_entry_id: string | null;
  source: string | null;
  source_id: string | null;
  keep_from: Date;
  keep_to: Date;
  original: ActivityParts;
  applied: AppliedState;
}

export interface LockedEntry {
  id: string;
  entry_date: string;
  source: string | null;
  source_id: string | null;
  exercise_name: string | null;
  manual_fields: string[];
  calorie_link_id: string | null;
}

const EDIT_COLUMNS =
  'id, exercise_entry_id, source, source_id, keep_from, keep_to, original, applied';

export async function getEditByEntry(
  client: PoolClient,
  entryId: string
): Promise<ActivityEditRow | null> {
  const { rows } = await client.query<ActivityEditRow>(
    `SELECT ${EDIT_COLUMNS} FROM exercise_entry_edits
     WHERE exercise_entry_id = $1 AND kind = 'trim'`,
    [entryId]
  );
  return rows[0] ?? null;
}

export async function getEditById(
  client: PoolClient,
  editId: string
): Promise<ActivityEditRow | null> {
  const { rows } = await client.query<ActivityEditRow>(`SELECT ${EDIT_COLUMNS} FROM exercise_entry_edits
     WHERE id = $1 AND kind = 'trim'`,
    [editId]
  );
  return rows[0] ?? null;
}

export async function deleteEditsForEntry(
  client: PoolClient,
  entryId: string
): Promise<void> {
  await client.query(
    'DELETE FROM exercise_entry_edits WHERE exercise_entry_id = $1',
    [entryId]
  );
}

export async function getEditsForUser(
  client: PoolClient,
  userId: string
): Promise<ActivityEditRow[]> {
  const { rows } = await client.query<ActivityEditRow>(
    `SELECT ${EDIT_COLUMNS} FROM exercise_entry_edits
     WHERE user_id = $1 AND kind = 'trim'
     ORDER BY created_at`,
    [userId]
  );
  return rows;
}

/** The entry, locked the way every other telemetry writer locks it. */
export async function lockEntry(
  client: PoolClient,
  userId: string,
  entryId: string
): Promise<LockedEntry | null> {
  const { rows } = await client.query<LockedEntry>(
    `SELECT id, to_char(entry_date, 'YYYY-MM-DD') AS entry_date, source,
            source_id, exercise_name,
            COALESCE(manual_fields, '{}') AS manual_fields, calorie_link_id
     FROM exercise_entries
     WHERE id = $1 AND user_id = $2
     FOR NO KEY UPDATE`,
    [entryId, userId]
  );
  return rows[0] ?? null;
}

/** The entry a sync added again in place of the one a rule was made on. */
export async function findReplacementEntryId(
  client: PoolClient,
  userId: string,
  source: string,
  sourceId: string
): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT id FROM exercise_entries
     WHERE user_id = $1 AND source = $2 AND source_id = $3`,
    [userId, source, sourceId]
  );
  return rows.length === 1 ? rows[0]!.id : null;
}

export async function readParts(
  client: PoolClient,
  entryId: string
): Promise<ActivityParts> {
  const entry = await client.query<{ entry: Record<string, unknown> }>(
    'SELECT to_jsonb(e) AS entry FROM exercise_entries e WHERE id = $1',
    [entryId]
  );
  const row = entry.rows[0]?.entry ?? {};
  const track = await client.query<{ points: ActivityParts['points'] }>(
    'SELECT points FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
    [entryId]
  );
  const laps = await client.query<{ lap: StoredLap }>(
    `SELECT to_jsonb(l) - 'id' - 'created_at' - 'updated_at' - 'user_id'
              - 'exercise_entry_id' AS lap
     FROM exercise_entry_laps l
     WHERE exercise_entry_id = $1 ORDER BY lap_index`,
    [entryId]
  );
  const zones = await client.query<{ zone: StoredZone }>(
    `SELECT jsonb_build_object(
              'entry_date', entry_date, 'zone_index', zone_index,
              'zone_lower_bpm', zone_lower_bpm, 'zone_upper_bpm', zone_upper_bpm,
              'seconds_in_zone', seconds_in_zone, 'zone_method', zone_method
            ) AS zone
     FROM exercise_entry_hr_zones
     WHERE exercise_entry_id = $1 ORDER BY zone_index`,
    [entryId]
  );
  const sets = await client.query<{ set: StoredSet }>(
    `SELECT jsonb_build_object(
              'id', id, 'duration', duration, 'distance', distance) AS set
     FROM exercise_entry_sets
     WHERE exercise_entry_id = $1 ORDER BY set_number, id`,
    [entryId]
  );
  return {
    entry: Object.fromEntries(
      TRIMMED_ENTRY_COLUMNS.map((column) => [column, row[column] ?? null])
    ) as EntryValues,
    points: track.rows[0]?.points ?? [],
    laps: laps.rows.map((r) => r.lap),
    zones: zones.rows.map((r) => r.zone),
    sets: sets.rows.map((r) => r.set),
  };
}

export async function writeParts(
  client: PoolClient,
  userId: string,
  entry: LockedEntry,
  parts: ActivityParts
): Promise<void> {
  const telemetry = client as unknown as TelemetryDbClient;
  // Column names come from the fixed list above, never from a request.
  const columns = TRIMMED_ENTRY_COLUMNS;
  await client.query(
    `UPDATE exercise_entries
     SET ${columns.map((column, i) => `${column} = $${i + 3}`).join(', ')},
         updated_at = NOW()
     WHERE id = $1 AND user_id = $2`,
    [entry.id, userId, ...columns.map((column) => parts.entry[column] ?? null)]
  );
  await client.query(
    `INSERT INTO exercise_entry_gps_points
       (user_id, exercise_entry_id, entry_date, points)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (exercise_entry_id) DO UPDATE SET
       points = EXCLUDED.points, updated_at = NOW()`,
    [userId, entry.id, entry.entry_date, JSON.stringify(parts.points)]
  );
  await _deleteExerciseEntryLapsWithClient(telemetry, userId, [entry.id]);
  await _bulkInsertExerciseEntryLapsWithClient(
    telemetry,
    userId,
    parts.laps.map((lap) => ({
      ...(lap as unknown as Parameters<
        typeof _bulkInsertExerciseEntryLapsWithClient
      >[2][number]),
      user_id: userId,
      exercise_entry_id: entry.id,
      entry_date: entry.entry_date,
    }))
  );
  await _replaceExerciseEntryHrZonesWithClient(
    telemetry,
    userId,
    entry.id,
    parts.zones.map((zone) => ({
      ...zone,
      user_id: userId,
      exercise_entry_id: entry.id,
      entry_date: entry.entry_date,
    }))
  );
  // A sync that adds the entry again gives its sets new ids, so by position.
  const current = await client.query<{ id: string }>(
    `SELECT id FROM exercise_entry_sets
     WHERE exercise_entry_id = $1 ORDER BY set_number, id`,
    [entry.id]
  );
  for (const [index, row] of current.rows.entries()) {
    const set = parts.sets[index];
    if (!set) continue;
    await client.query(
      'UPDATE exercise_entry_sets SET duration = $2, distance = $3 WHERE id = $1',
      [row.id, set.duration, set.distance]
    );
  }
}

export async function saveEdit(
  client: PoolClient,
  userId: string,
  actingUserId: string,
  entry: LockedEntry,
  existing: ActivityEditRow | null,
  window: TrimWindow,
  original: ActivityParts,
  applied: AppliedState
): Promise<void> {
  const values = [
    entry.id,
    window.keep_from,
    window.keep_to,
    JSON.stringify(original),
    JSON.stringify(applied),
  ];
  if (existing) {
    await client.query(
      `UPDATE exercise_entry_edits
       SET exercise_entry_id = $1, keep_from = $2, keep_to = $3,
           original = $4, applied = $5, updated_at = NOW()
       WHERE id = $6`,
      [...values, existing.id]
    );
    return;
  }
  await client.query(
    `INSERT INTO exercise_entry_edits
       (exercise_entry_id, keep_from, keep_to, original, applied, user_id,
        source, source_id, kind, created_by_user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'trim', $9)`,
    [...values, userId, entry.source, entry.source_id, actingUserId]
  );
}

export async function deleteEdit(
  client: PoolClient,
  editId: string
): Promise<void> {
  await client.query('DELETE FROM exercise_entry_edits WHERE id = $1', [
    editId,
  ]);
}
