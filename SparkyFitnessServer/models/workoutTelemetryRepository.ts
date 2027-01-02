import { getClient } from '../db/poolManager.js';
import { WATCH_SERIES_SOURCE } from '../constants/heartRateFillSources.js';
import { parseDetailData } from './activityDetailsRepository.js';
import { unfinishedPresetSessionSql } from '../utils/plannedEntrySql.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-f... Remove this comment to see the full error message
import format from 'pg-format';
/**
 * Minimal shape of a pg client, so the _WithClient variants below can join a
 * caller's open transaction (see fitImportService.persistFitEntry) instead of
 * each acquiring their own connection and committing independently.
 */
export interface TelemetryDbClient {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>;
}

import {
  ExerciseEntryLaps,
  ExerciseEntryLapsInitializer,
  ExerciseEntryGpsPoints,
  ExerciseEntryHrZones,
  ExerciseEntryHrZonesInitializer,
  GpsTrackPoint,
  MAX_WORKOUT_TRACK_POINTS,
  addDays,
  instantToDay,
  keepTrackPoints,
} from '@workspace/shared';

/** Raised when a repository write attempts to store more points than allowed. */
export class TrackPointBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrackPointBudgetError';
  }
}

/**
 * One flat trackpoint row as every current caller (garminActivityProcessor.ts,
 * fitImportService.ts, the backfill script) already builds it — same shape as the
 * pre-20260730000000 per-row table. bulkInsertExerciseEntryGpsPoints groups these
 * by exercise_entry_id and writes one JSONB row per workout; callers do not need
 * to change.
 */
export interface FlatGpsPointRow {
  user_id: string;
  exercise_entry_id: string;
  entry_date: string;
  timestamp: Date;
  latitude?: number | null;
  longitude?: number | null;
  altitude_meters?: number | null;
  speed_mps?: number | null;
  heart_rate_bpm?: number | null;
  respiration_rate_brpm?: number | null;
  cadence?: number | null;
  power_watts?: number | null;
  ground_contact_time_ms?: number | null;
  vertical_oscillation_mm?: number | null;
  stride_length_cm?: number | null;
  temperature_celsius?: number | null;
  distance_meters?: number | null;
  horizontal_accuracy_meters?: number | null;
  vertical_accuracy_meters?: number | null;
  course_degrees?: number | null;
}

const hasFiniteNumber = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v);

function flatRowToTrackPoint(pt: FlatGpsPointRow): GpsTrackPoint | null {
  const point: GpsTrackPoint = {
    t: pt.timestamp.toISOString(),
  };
  const hasLatInput = pt.latitude !== undefined && pt.latitude !== null;
  const hasLonInput = pt.longitude !== undefined && pt.longitude !== null;
  if (hasLatInput || hasLonInput) {
    if (
      !hasFiniteNumber(pt.latitude) ||
      !hasFiniteNumber(pt.longitude) ||
      pt.latitude < -90 ||
      pt.latitude > 90 ||
      pt.longitude < -180 ||
      pt.longitude > 180
    ) {
      return null;
    }
    point.lat = pt.latitude;
    point.lon = pt.longitude;
  }
  if (hasFiniteNumber(pt.altitude_meters)) point.alt = pt.altitude_meters;
  if (hasFiniteNumber(pt.speed_mps)) point.speed = pt.speed_mps;
  if (hasFiniteNumber(pt.heart_rate_bpm)) point.hr = pt.heart_rate_bpm;
  if (hasFiniteNumber(pt.respiration_rate_brpm))
    point.resp = pt.respiration_rate_brpm;
  if (hasFiniteNumber(pt.cadence)) point.cad = pt.cadence;
  if (hasFiniteNumber(pt.power_watts)) point.power = pt.power_watts;
  if (hasFiniteNumber(pt.ground_contact_time_ms))
    point.gct = pt.ground_contact_time_ms;
  if (hasFiniteNumber(pt.vertical_oscillation_mm))
    point.vo = pt.vertical_oscillation_mm;
  if (hasFiniteNumber(pt.stride_length_cm)) point.stride = pt.stride_length_cm;
  if (hasFiniteNumber(pt.temperature_celsius))
    point.temp = pt.temperature_celsius;
  if (hasFiniteNumber(pt.distance_meters)) point.dist = pt.distance_meters;
  if (hasFiniteNumber(pt.horizontal_accuracy_meters))
    point.hacc = pt.horizontal_accuracy_meters;
  if (hasFiniteNumber(pt.vertical_accuracy_meters))
    point.vacc = pt.vertical_accuracy_meters;
  if (hasFiniteNumber(pt.course_degrees)) point.course = pt.course_degrees;
  return point;
}

/**
 * Repository for workout lap splits, second-by-second GPS trackpoints, and
 * heart-rate time-in-zone splits.
 *
 * All writers are single multi-row `INSERT ... VALUES %L ON CONFLICT DO UPDATE`
 * statements rather than per-row loops: a one-hour GPS-tracked activity can carry
 * thousands of points, and one round-trip per row makes sync appear to hang.
 * The `ON CONFLICT` upsert (against the unique constraints added in
 * 20260731000000_complete_workout_telemetry.sql) is what makes re-syncing the same
 * activity idempotent instead of appending duplicate laps/points on every sync run.
 */

// 1. Workout Laps
export async function bulkInsertExerciseEntryLaps(
  userId: string,
  actingUserId: string,
  laps: ExerciseEntryLapsInitializer[]
): Promise<ExerciseEntryLaps[]> {
  if (!laps || laps.length === 0) return [];
  const client = await getClient(userId, actingUserId);
  try {
    return await _bulkInsertExerciseEntryLapsWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      laps
    );
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

export async function _bulkInsertExerciseEntryLapsWithClient(
  client: TelemetryDbClient,
  userId: string,
  laps: ExerciseEntryLapsInitializer[]
): Promise<ExerciseEntryLaps[]> {
  if (!laps || laps.length === 0) return [];
  {
    const values = laps.map((lap) => [
      userId,
      lap.exercise_entry_id,
      lap.entry_date,
      lap.lap_index,
      lap.start_time,
      lap.end_time,
      lap.duration_seconds,
      lap.distance_meters ?? null,
      lap.calories ?? null,
      lap.avg_heart_rate ?? null,
      lap.max_heart_rate ?? null,
      lap.avg_respiration_brpm ?? null,
      lap.max_respiration_brpm ?? null,
      lap.avg_speed_mps ?? null,
      lap.max_speed_mps ?? null,
      lap.avg_cadence ?? null,
      lap.avg_power_watts ?? null,
      lap.elevation_gain_meters ?? null,
      lap.elevation_loss_meters ?? null,
      lap.moving_time_seconds ?? null,
      lap.avg_moving_speed_mps ?? null,
      lap.lap_type ?? null,
    ]);
    const query = format(
      `INSERT INTO exercise_entry_laps
        (user_id, exercise_entry_id, entry_date, lap_index, start_time, end_time, duration_seconds, distance_meters, calories, avg_heart_rate, max_heart_rate, avg_respiration_brpm, max_respiration_brpm, avg_speed_mps, max_speed_mps, avg_cadence, avg_power_watts, elevation_gain_meters, elevation_loss_meters, moving_time_seconds, avg_moving_speed_mps, lap_type)
       VALUES %L
       ON CONFLICT (exercise_entry_id, lap_index) DO UPDATE SET
         entry_date = EXCLUDED.entry_date,
         start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time,
         duration_seconds = EXCLUDED.duration_seconds,
         distance_meters = EXCLUDED.distance_meters,
         calories = EXCLUDED.calories,
         avg_heart_rate = EXCLUDED.avg_heart_rate,
         max_heart_rate = EXCLUDED.max_heart_rate,
         avg_respiration_brpm = EXCLUDED.avg_respiration_brpm,
         max_respiration_brpm = EXCLUDED.max_respiration_brpm,
         avg_speed_mps = EXCLUDED.avg_speed_mps,
         max_speed_mps = EXCLUDED.max_speed_mps,
         avg_cadence = EXCLUDED.avg_cadence,
         avg_power_watts = EXCLUDED.avg_power_watts,
         elevation_gain_meters = EXCLUDED.elevation_gain_meters,
         elevation_loss_meters = EXCLUDED.elevation_loss_meters,
         moving_time_seconds = EXCLUDED.moving_time_seconds,
         avg_moving_speed_mps = EXCLUDED.avg_moving_speed_mps,
         lap_type = EXCLUDED.lap_type
       RETURNING *`,
      values
    );
    const res = (await client.query(query)) as { rows: ExerciseEntryLaps[] };
    return res.rows;
  }
}

/**
 * Drops the laps of these entries, inside a caller's transaction. A re-sent
 * workout keeps its entry now (#3467), and the lap upsert would leave laps
 * behind when the provider later reports fewer, or puts a lap on another
 * exercise of the session; a sync clears them before writing its laps.
 */
export async function _deleteExerciseEntryLapsWithClient(
  client: TelemetryDbClient,
  userId: string,
  exerciseEntryIds: string[]
): Promise<void> {
  if (exerciseEntryIds.length === 0) return;
  await client.query(
    `DELETE FROM exercise_entry_laps
     WHERE user_id = $1 AND exercise_entry_id = ANY($2::uuid[])`,
    [userId, exerciseEntryIds]
  );
}

export async function getLapsForExerciseEntry(
  exerciseEntryId: string,
  actingUserId: string
): Promise<ExerciseEntryLaps[]> {
  const client = await getClient(actingUserId);
  try {
    const res = (await client.query(
      `SELECT * FROM exercise_entry_laps
       WHERE exercise_entry_id = $1
       ORDER BY lap_index ASC`,
      [exerciseEntryId]
    )) as { rows: ExerciseEntryLaps[] };
    return res.rows;
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

function groupTrackPointsByEntry(
  points: FlatGpsPointRow[]
): Map<string, { entry_date: string; points: GpsTrackPoint[] }> {
  const byEntry = new Map<
    string,
    { entry_date: string; points: GpsTrackPoint[] }
  >();
  for (const pt of points) {
    const trackPoint = flatRowToTrackPoint(pt);
    if (!trackPoint) continue;
    const group = byEntry.get(pt.exercise_entry_id);
    if (group) {
      group.points.push(trackPoint);
    } else {
      byEntry.set(pt.exercise_entry_id, {
        entry_date: pt.entry_date,
        points: [trackPoint],
      });
    }
  }
  for (const [exerciseEntryId, group] of byEntry) {
    group.points.sort((a, b) => a.t.localeCompare(b.t));
    group.points = keepTrackPoints(group.points);
    if (group.points.length === 0) {
      byEntry.delete(exerciseEntryId);
    }
  }
  return byEntry;
}

async function _upsertGroupedExerciseEntryGpsPointsWithClient(
  client: TelemetryDbClient,
  userId: string,
  byEntry: ReadonlyMap<string, { entry_date: string; points: GpsTrackPoint[] }>,
  entryIds: readonly string[],
  maxPointsPerEntry?: number
): Promise<ExerciseEntryGpsPoints[]> {
  const rows: ExerciseEntryGpsPoints[] = [];
  for (const exerciseEntryId of entryIds) {
    const group = byEntry.get(exerciseEntryId);
    if (!group || group.points.length === 0) continue;
    if (
      maxPointsPerEntry !== undefined &&
      group.points.length > maxPointsPerEntry
    ) {
      throw new TrackPointBudgetError(
        `Workout track exceeds maximum point budget (${group.points.length} > ${maxPointsPerEntry}).`
      );
    }
    const res = (await client.query(
      `INSERT INTO exercise_entry_gps_points
        (user_id, exercise_entry_id, entry_date, points)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (exercise_entry_id) DO UPDATE SET
         entry_date = EXCLUDED.entry_date,
         points = EXCLUDED.points
       RETURNING *`,
      [userId, exerciseEntryId, group.entry_date, JSON.stringify(group.points)]
    )) as { rows: ExerciseEntryGpsPoints[] };
    if (res.rows[0]) rows.push(res.rows[0]);
  }
  return rows;
}

// 2. Workout GPS Points — one row per exercise_entry_id (per workout), holding
// the whole track as a JSONB array. A 45-minute run at 1Hz is ~2,700 rows under
// the old per-point design; this is 1. See
// PLAN/telemetry_redesign_phase_1_database.md for the full rationale.
export async function bulkInsertExerciseEntryGpsPoints(
  userId: string,
  actingUserId: string,
  points: FlatGpsPointRow[],
  maxPointsPerEntry?: number
): Promise<ExerciseEntryGpsPoints[]> {
  if (!points || points.length === 0) return [];
  const byEntry = groupTrackPointsByEntry(points);
  if (byEntry.size === 0) return [];

  const entryIds = [...byEntry.keys()].sort();
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    try {
      // Lock target parent exercise_entries rows in deterministic ascending id
      // order with FOR NO KEY UPDATE so concurrent GPS/lap/telemetry writers
      // serialize cleanly without conflicting with foreign-key FOR KEY SHARE
      // locks taken by standalone child-table inserts (e.g. Strava laps).
      const locked = (await client.query(
        'SELECT id FROM exercise_entries WHERE id = ANY($1::uuid[]) AND user_id = $2 ORDER BY id FOR NO KEY UPDATE',
        [entryIds, userId]
      )) as { rows: { id: string }[] };
      const lockedIds = new Set(locked.rows.map((row) => row.id.toLowerCase()));
      const survivingIds = entryIds.filter((id) =>
        lockedIds.has(id.toLowerCase())
      );
      if (survivingIds.length === 0) {
        await client.query('ROLLBACK');
        return [];
      }
      const rows = await _upsertGroupedExerciseEntryGpsPointsWithClient(
        client as unknown as TelemetryDbClient,
        userId,
        byEntry,
        survivingIds,
        maxPointsPerEntry
      );
      await client.query('COMMIT');
      return rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

export async function _deleteExerciseEntryGpsPointsWithClient(
  client: TelemetryDbClient,
  userId: string,
  exerciseEntryIds: string[]
): Promise<void> {
  if (exerciseEntryIds.length === 0) return;
  await client.query(
    `DELETE FROM exercise_entry_gps_points
     WHERE user_id = $1 AND exercise_entry_id = ANY($2::uuid[])`,
    [userId, exerciseEntryIds]
  );
}

export async function _bulkInsertExerciseEntryGpsPointsWithClient(
  client: TelemetryDbClient,
  userId: string,
  points: FlatGpsPointRow[],
  maxPointsPerEntry?: number
): Promise<ExerciseEntryGpsPoints[]> {
  if (!points || points.length === 0) return [];
  const byEntry = groupTrackPointsByEntry(points);
  if (byEntry.size === 0) return [];
  const entryIds = [...byEntry.keys()].sort();
  return _upsertGroupedExerciseEntryGpsPointsWithClient(
    client,
    userId,
    byEntry,
    entryIds,
    maxPointsPerEntry
  );
}

export interface AtomicWorkoutTrackAndLapsPlan {
  /** Flat GPS rows to upsert into `exercise_entry_gps_points`, or empty/omitted to leave the stored track untouched. */
  gpsRows?: FlatGpsPointRow[];
  /** Lap rows to upsert into `exercise_entry_laps`, or empty/omitted to leave stored laps untouched. */
  laps?: ExerciseEntryLapsInitializer[];
}

export interface AtomicWorkoutTrackAndLapsResult {
  gpsRows: ExerciseEntryGpsPoints[];
  laps: ExerciseEntryLaps[];
}

export async function _getGpsPointsForExerciseEntryWithClient(
  client: TelemetryDbClient,
  exerciseEntryId: string
): Promise<ExerciseEntryGpsPoints | null> {
  const res = (await client.query(
    'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
    [exerciseEntryId]
  )) as { rows: ExerciseEntryGpsPoints[] };
  const row = res.rows[0];
  if (!row) return null;
  return {
    ...row,
    points: keepTrackPoints(row.points || []),
  };
}

/**
 * Atomically locks the parent `exercise_entries` row (`FOR NO KEY UPDATE`),
 * optionally reads any existing `exercise_entry_gps_points` on the same
 * connection, runs `buildPlan` to compute track and/or lap writes against that
 * locked state, and upserts both tables inside one transaction.
 *
 * Keeps track merges and track-dependent lap derivation/writes under a single
 * row lock so concurrent syncs or route attaches cannot interleave between the
 * track write and the lap write, while allowing foreign-key `FOR KEY SHARE`
 * checks from standalone child-table inserts without deadlocking.
 */
export async function persistWorkoutTrackAndLapsAtomically(
  userId: string,
  actingUserId: string,
  exerciseEntryId: string,
  options: { readExistingTrack: boolean },
  buildPlan: (
    existingPoints: GpsTrackPoint[]
  ) => AtomicWorkoutTrackAndLapsPlan | Promise<AtomicWorkoutTrackAndLapsPlan>
): Promise<AtomicWorkoutTrackAndLapsResult> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    try {
      const locked = (await client.query(
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        [exerciseEntryId, userId]
      )) as { rows: { id: string }[] };
      if (locked.rows.length === 0) {
        await client.query('ROLLBACK');
        return { gpsRows: [], laps: [] };
      }

      const existingRow = options.readExistingTrack
        ? await _getGpsPointsForExerciseEntryWithClient(
            client as unknown as TelemetryDbClient,
            exerciseEntryId
          )
        : null;
      const existingPoints = existingRow ? existingRow.points : [];

      const maxPointsForEntry = Math.max(
        MAX_WORKOUT_TRACK_POINTS,
        existingPoints.length
      );
      const plan = await buildPlan(existingPoints);
      const gpsRows =
        plan.gpsRows && plan.gpsRows.length > 0
          ? await _bulkInsertExerciseEntryGpsPointsWithClient(
              client as unknown as TelemetryDbClient,
              userId,
              plan.gpsRows,
              maxPointsForEntry
            )
          : [];
      const laps =
        plan.laps && plan.laps.length > 0
          ? await _bulkInsertExerciseEntryLapsWithClient(
              client as unknown as TelemetryDbClient,
              userId,
              plan.laps
            )
          : [];

      await client.query('COMMIT');
      return { gpsRows, laps };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

export async function getGpsPointsForExerciseEntry(
  exerciseEntryId: string,
  actingUserId: string
): Promise<ExerciseEntryGpsPoints | null> {
  const client = await getClient(actingUserId);
  try {
    return await _getGpsPointsForExerciseEntryWithClient(
      client as unknown as TelemetryDbClient,
      exerciseEntryId
    );
  } finally {
    client.release();
  }
}

// 3. Heart Rate Zone splits (time-in-zone)
export async function bulkInsertExerciseEntryHrZones(
  userId: string,
  actingUserId: string,
  zones: ExerciseEntryHrZonesInitializer[]
): Promise<ExerciseEntryHrZones[]> {
  if (!zones || zones.length === 0) return [];
  const client = await getClient(userId, actingUserId);
  try {
    return await _bulkInsertExerciseEntryHrZonesWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      zones
    );
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

/**
 * Drops every zone row for an entry, then inserts `zones`.
 *
 * The watch-telemetry route re-posts the accumulated series on each flush.
 * Upsert-only left stale `zone_index` rows behind when a later series (no
 * DOB, higher observed max) shifted the floors and occupied fewer zones.
 */
export async function replaceExerciseEntryHrZones(
  userId: string,
  actingUserId: string,
  exerciseEntryId: string,
  zones: ExerciseEntryHrZonesInitializer[]
): Promise<ExerciseEntryHrZones[]> {
  const client = await getClient(userId, actingUserId);
  try {
    await client.query('BEGIN');
    try {
      const rows = await _replaceExerciseEntryHrZonesWithClient(
        client as unknown as TelemetryDbClient,
        userId,
        exerciseEntryId,
        zones
      );
      await client.query('COMMIT');
      return rows;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

/** Same replace as above, joining a caller's open transaction. */
export async function _replaceExerciseEntryHrZonesWithClient(
  client: TelemetryDbClient,
  userId: string,
  exerciseEntryId: string,
  zones: ExerciseEntryHrZonesInitializer[]
): Promise<ExerciseEntryHrZones[]> {
  await client.query(
    `DELETE FROM exercise_entry_hr_zones
     WHERE exercise_entry_id = $1 AND user_id = $2`,
    [exerciseEntryId, userId]
  );
  if (!zones || zones.length === 0) return [];
  return _bulkInsertExerciseEntryHrZonesWithClient(client, userId, zones);
}

export async function _bulkInsertExerciseEntryHrZonesWithClient(
  client: TelemetryDbClient,
  userId: string,
  zones: ExerciseEntryHrZonesInitializer[]
): Promise<ExerciseEntryHrZones[]> {
  if (!zones || zones.length === 0) return [];
  {
    const values = zones.map((zone) => [
      userId,
      zone.exercise_entry_id,
      zone.entry_date,
      zone.zone_index,
      zone.zone_lower_bpm ?? null,
      zone.zone_upper_bpm ?? null,
      zone.seconds_in_zone,
      zone.zone_method ?? null,
    ]);
    const query = format(
      `INSERT INTO exercise_entry_hr_zones
        (user_id, exercise_entry_id, entry_date, zone_index, zone_lower_bpm, zone_upper_bpm, seconds_in_zone, zone_method)
       VALUES %L
       ON CONFLICT (exercise_entry_id, zone_index) DO UPDATE SET
         entry_date = EXCLUDED.entry_date,
         zone_lower_bpm = EXCLUDED.zone_lower_bpm,
         zone_upper_bpm = EXCLUDED.zone_upper_bpm,
         seconds_in_zone = EXCLUDED.seconds_in_zone,
         zone_method = EXCLUDED.zone_method
       RETURNING *`,
      values
    );
    const res = (await client.query(query)) as { rows: ExerciseEntryHrZones[] };
    return res.rows;
  }
}

export async function getHrZonesForExerciseEntryWithClient(
  client: TelemetryDbClient,
  exerciseEntryId: string
): Promise<ExerciseEntryHrZones[]> {
  const res = (await client.query(
    `SELECT * FROM exercise_entry_hr_zones
     WHERE exercise_entry_id = $1
     ORDER BY zone_index ASC`,
    [exerciseEntryId]
  )) as { rows: ExerciseEntryHrZones[] };
  return res.rows;
}

export async function getHrZonesForExerciseEntry(
  exerciseEntryId: string,
  actingUserId: string
): Promise<ExerciseEntryHrZones[]> {
  const client = await getClient(actingUserId);
  try {
    return await getHrZonesForExerciseEntryWithClient(
      client as unknown as TelemetryDbClient,
      exerciseEntryId
    );
  } finally {
    if (client && typeof client.release === 'function') client.release();
  }
}

/**
 * A workout session imported from a lifting app, as the entry that will carry
 * its heart rate: the session's longest entry, which holds the workout's
 * duration, with the session's start and that duration.
 */
export interface ImportedSessionWithoutHeartRate {
  id: string;
  /** The session, or the entry's own id when it is in none. */
  workout_id: string;
  entry_date: string;
  /** Null only for a single entry timed by its raw record alone. */
  entry_time: string | null;
  record_timezone: string | null;
  /** The session's longest entry with a start time. */
  duration_minutes: number;
  /**
   * The workout's own timing from the raw record the import keeps beside its
   * entries, as stored text (Hevy's start and end, Liftosaur's start and
   * duration in seconds), all four from the same record of the session.
   * Unvalidated: the caller parses it and ignores what does not.
   */
  workout_start_time: string | null;
  workout_end_time: string | null;
  workout_date: string | null;
  workout_duration_seconds: string | null;
}

/**
 * Workout sessions imported from apps that record no heart rate of their own
 * (Liftosaur, Hevy) between two calendar days that carry a start time and a
 * duration, and of which no entry has heart rate yet. Their entries all start
 * when the workout starts. The span is the workout's own length from the raw
 * record kept beside the entries, else the session's longest entry, which
 * holds an untimed workout's duration (Liftosaur gives the others 0; a timed
 * Hevy exercise keeps its own on top, so summing them would overrun).
 * `entryId` limits it to the session that entry is in.
 */
export async function getImportedSessionsWithoutHeartRateWithClient(
  client: TelemetryDbClient,
  userId: string,
  startDate: string,
  endDate: string,
  sources: readonly string[],
  entryId: string | null = null
): Promise<ImportedSessionWithoutHeartRate[]> {
  const res = (await client.query(
    `SELECT id, session_id::text AS workout_id,
              entry_date, entry_time, record_timezone, duration_minutes,
              workout_start_time, workout_end_time, workout_date,
              workout_duration_seconds
       FROM (
         SELECT DISTINCT ON (exercise_preset_entry_id)
                id,
                exercise_preset_entry_id AS session_id,
                to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
                (MIN(entry_time) OVER session)::text AS entry_time,
                record_timezone,
                (MAX(duration_minutes) FILTER (WHERE entry_time IS NOT NULL)
                   OVER session)::float8 AS duration_minutes,
                -- The workout's own timing from the raw record the import
                -- keeps beside each entry, as text: a value that is not a
                -- time must not fail the query, so the caller parses it. All
                -- four come from one record of the session (raw_pick), so
                -- entries whose records disagree cannot mix their fields.
                FIRST_VALUE(raw_start_time) OVER raw_pick AS workout_start_time,
                FIRST_VALUE(raw_end_time) OVER raw_pick AS workout_end_time,
                FIRST_VALUE(raw_date) OVER raw_pick AS workout_date,
                FIRST_VALUE(raw_duration_seconds) OVER raw_pick
                  AS workout_duration_seconds
         FROM (
           SELECT e.*,
                  d.detail_data #>> '{workout,start_time}' AS raw_start_time,
                  d.detail_data #>> '{workout,end_time}' AS raw_end_time,
                  d.detail_data #>> '{workout,date}' AS raw_date,
                  d.detail_data #>> '{workout,durationSeconds}' AS raw_duration_seconds,
                  d.created_at AS raw_created_at,
                  d.id AS raw_id
           FROM exercise_entries e
           LEFT JOIN LATERAL (
             SELECT id, created_at, detail_data
             FROM exercise_entry_activity_details
             WHERE exercise_entry_id = e.id
               AND provider_name = e.source
               AND detail_type = 'full_activity_data'
             -- An edit can append a second raw row; prefer one that carries
             -- the workout's timing, then the oldest (the import's own).
             ORDER BY (detail_data #> '{workout,start_time}' IS NULL
                       AND detail_data #> '{workout,durationSeconds}' IS NULL),
                      created_at NULLS LAST, id
             LIMIT 1
           ) d ON TRUE
         ) exercise_entries
         WHERE user_id = $1
           AND entry_date BETWEEN $2::date AND $3::date
           AND source = ANY($4::text[])
           AND exercise_preset_entry_id IS NOT NULL
           AND ($5::uuid IS NULL OR exercise_preset_entry_id = (
             SELECT own.exercise_preset_entry_id FROM exercise_entries own
             WHERE own.id = $5::uuid
           ))
         WINDOW session AS (PARTITION BY exercise_preset_entry_id),
                -- The same preference across the session: a record that
                -- carries the workout's timing, then the oldest.
                raw_pick AS (
                  PARTITION BY exercise_preset_entry_id
                  ORDER BY (raw_start_time IS NULL
                            AND raw_duration_seconds IS NULL),
                           raw_created_at NULLS LAST, raw_id NULLS LAST
                )
         ORDER BY exercise_preset_entry_id, (exercise_entries.entry_time IS NULL),
                  exercise_entries.duration_minutes DESC NULLS LAST,
                  sort_order NULLS LAST, id
       ) sessions
       WHERE entry_time IS NOT NULL
         -- Every entry of the session counts, whatever its source (a CSV row
         -- can join a session by its preset) and also one whose start time
         -- was cleared, so a session that has heart rate is never filled a
         -- second time.
         AND NOT EXISTS (
           SELECT 1 FROM exercise_entries other
           WHERE other.user_id = $1
             AND other.exercise_preset_entry_id = sessions.session_id
             AND other.avg_heart_rate IS NOT NULL
         )
       ORDER BY entry_date, entry_time`,
    [userId, startDate, endDate, [...sources], entryId]
  )) as { rows: ImportedSessionWithoutHeartRate[] };
  return res.rows;
}

/** `getImportedSessionsWithoutHeartRateWithClient` on a connection of its own. */
export async function getImportedSessionsWithoutHeartRate(
  userId: string,
  startDate: string,
  endDate: string,
  sources: readonly string[]
): Promise<ImportedSessionWithoutHeartRate[]> {
  const client = await getClient(userId);
  try {
    return await getImportedSessionsWithoutHeartRateWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      startDate,
      endDate,
      sources
    );
  } finally {
    client.release();
  }
}

/**
 * The same for sources that import a workout as one entry outside any session
 * (Strava), whose tracker may have recorded no heart rate. The timing is the
 * activity's own `start_date` (an instant) and `elapsed_time` (seconds, pauses
 * included) from its raw record, so entries saved before the import stored a
 * start time are found too. A record stored as JSON text inside the JSONB is
 * returned whole and unwrapped here: PostgreSQL 15 has no cast that lets text
 * which is not JSON through without failing the query.
 * `entryId` limits it to that entry.
 */
export async function getImportedEntriesWithoutHeartRateWithClient(
  client: TelemetryDbClient,
  userId: string,
  startDate: string,
  endDate: string,
  sources: readonly string[],
  entryId: string | null = null
): Promise<ImportedSessionWithoutHeartRate[]> {
  const res = (await client.query(
    `SELECT e.id,
              e.id::text AS workout_id,
              to_char(e.entry_date, 'YYYY-MM-DD') AS entry_date,
              e.entry_time::text AS entry_time,
              e.record_timezone,
              COALESCE(e.duration_minutes, 0)::float8 AS duration_minutes,
              NULL::text AS workout_start_time,
              NULL::text AS workout_end_time,
              d.detail_data ->> 'start_date' AS workout_date,
              d.detail_data ->> 'elapsed_time' AS workout_duration_seconds,
              CASE WHEN jsonb_typeof(d.detail_data) = 'string'
                   THEN d.detail_data END AS encoded_detail
       FROM exercise_entries e
       LEFT JOIN LATERAL (
         SELECT detail_data
         FROM exercise_entry_activity_details
         WHERE exercise_entry_id = e.id
           AND provider_name = e.source
           AND detail_type = 'full_activity_data'
         ORDER BY (detail_data -> 'start_date' IS NULL),
                  (jsonb_typeof(detail_data) <> 'string'),
                  created_at NULLS LAST, id
         LIMIT 1
       ) d ON TRUE
       WHERE e.user_id = $1
         AND e.entry_date BETWEEN $2::date AND $3::date
         AND e.source = ANY($4::text[])
         AND e.exercise_preset_entry_id IS NULL
         AND ($5::uuid IS NULL OR e.id = $5::uuid)
         AND e.avg_heart_rate IS NULL
         AND (e.entry_time IS NOT NULL
              OR d.detail_data ->> 'start_date' IS NOT NULL
              OR jsonb_typeof(d.detail_data) = 'string')
       ORDER BY e.entry_date, e.entry_time, e.id`,
    [userId, startDate, endDate, [...sources], entryId]
  )) as {
    rows: (ImportedSessionWithoutHeartRate & { encoded_detail: unknown })[];
  };
  return res.rows
    .map(({ encoded_detail, ...entry }) =>
      encoded_detail === null
        ? entry
        : { ...entry, ...encodedTiming(encoded_detail) }
    )
    .filter(
      (entry) => entry.entry_time !== null || entry.workout_date !== null
    );
}

/** An activity's timing from its raw record, itself or as JSON text, as text. */
function encodedTiming(
  encoded: unknown
): Pick<
  ImportedSessionWithoutHeartRate,
  'workout_date' | 'workout_duration_seconds'
> {
  const { detail_data: stored } = parseDetailData({ detail_data: encoded });
  const record = (stored && typeof stored === 'object' ? stored : {}) as Record<
    string,
    unknown
  >;
  const text = (value: unknown) =>
    value === null || value === undefined ? null : String(value);
  return {
    workout_date: text(record.start_date),
    workout_duration_seconds: text(record.elapsed_time),
  };
}

/** The start and length an activity's stored raw record gives, NaN if none. */
async function storedActivityTiming(
  client: TelemetryDbClient,
  entryId: string,
  providerName: string
): Promise<{ startMs: number; seconds: number }> {
  const { rows } = (await client.query(
    `SELECT detail_data FROM exercise_entry_activity_details
     WHERE exercise_entry_id = $1
       AND provider_name = $2
       AND detail_type = 'full_activity_data'
     ORDER BY (detail_data -> 'start_date' IS NULL),
              (jsonb_typeof(detail_data) <> 'string'),
              created_at NULLS LAST, id
     LIMIT 1`,
    [entryId, providerName]
  )) as { rows: { detail_data: unknown }[] };
  const stored = rows[0] ? encodedTiming(rows[0].detail_data) : null;
  return {
    startMs: Date.parse(stored?.workout_date ?? ''),
    seconds: Number(stored?.workout_duration_seconds ?? NaN),
  };
}

/**
 * The days an entry's tagged readings can be stored under, given its day. The
 * span lasts up to a day, a reading can be stored up to two days from its UTC
 * day (see STORAGE_DAY_MARGIN in the fill), and `day` can be local, so a day
 * from UTC.
 */
function taggedReadingDays(day: string): [string, string] {
  return [addDays(day, -3), addDays(day, 4)];
}

/**
 * Runs `work` on the caller's transaction as the entry's owner. Readings need
 * check-in access, which someone syncing the owner's diary may not have: they
 * would see none of them, and could not free the ones a fill claimed. The fill
 * writes those as the owner too. A failure rolls the transaction back, and the
 * actor with it, so only success has to put it back.
 */
async function asOwner<T>(
  client: TelemetryDbClient,
  userId: string,
  work: () => Promise<T>
): Promise<T> {
  const { rows } = (await client.query(
    "SELECT current_setting('app.authenticated_user_id') AS actor"
  )) as { rows: { actor: string }[] };
  const setActor = (actor: string) =>
    client.query('SELECT public.set_app_context($1, $2)', [userId, actor]);
  await setActor(userId);
  const result = await work();
  await setActor(rows[0]!.actor);
  return result;
}

/**
 * Whether a watch uploaded its own series to this entry. That sets the same
 * observed time as a fill but is a measurement of the workout itself, so it
 * must not be undone as one. The route keeps the id's case as it was sent. Not
 * limited to days near the entry: its activity may have moved since.
 */
async function hasWatchSeries(
  client: TelemetryDbClient,
  userId: string,
  entryId: string
): Promise<boolean> {
  const { rows } = await asOwner(client, userId, () =>
    client.query(
      `SELECT 1 FROM health_metric_samples h
       WHERE h.user_id = $1
         AND h.metric = 'heart_rate'
         AND h.source_provider = $3
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(h.samples) s
           WHERE lower(s ->> 'ex') = $2::text
         )
       LIMIT 1`,
      [userId, entryId.toLowerCase(), WATCH_SERIES_SOURCE]
    )
  );
  return rows.length > 0;
}

/**
 * Drops the zones a fill stored for an entry and the tags on its readings,
 * which stay stored and can be picked again.
 */
async function dropFilledSeries(
  client: TelemetryDbClient,
  userId: string,
  entryId: string,
  day: string
): Promise<void> {
  await client.query(
    'DELETE FROM exercise_entry_hr_zones WHERE exercise_entry_id = $1 AND user_id = $2',
    [entryId, userId]
  );
  const tagged = [userId, ...taggedReadingDays(day), entryId.toLowerCase()];
  await asOwner(client, userId, async () => {
    // Locked oldest day first, the order the sample writer takes them in.
    await client.query(
      `SELECT id FROM health_metric_samples
     WHERE user_id = $1
       AND metric = 'heart_rate'
       AND entry_date BETWEEN $2::date AND $3::date
       AND samples @> jsonb_build_array(jsonb_build_object('ex', $4::text))
     ORDER BY entry_date, source_provider
     FOR UPDATE`,
      tagged
    );
    await client.query(
      `UPDATE health_metric_samples h
     SET samples = (
           SELECT jsonb_agg(
                    CASE WHEN s ->> 'ex' = $4::text THEN s - 'ex' ELSE s END
                    ORDER BY ord)
           FROM jsonb_array_elements(h.samples) WITH ORDINALITY AS t(s, ord)
         ),
         updated_at = NOW()
     WHERE user_id = $1
       AND metric = 'heart_rate'
       AND entry_date BETWEEN $2::date AND $3::date
       AND samples @> jsonb_build_array(jsonb_build_object('ex', $4::text))`,
      tagged
    );
  });
}

/**
 * Undoes a tracker's heart rate fill (services/importedWorkoutHeartRate.ts) of
 * an entry whose activity is about to be stored with another start or length:
 * the readings were picked for the old span, and an entry with an average is
 * never filled again. The readings stay stored, no longer tagged with the
 * entry, so the fill after the sync can pick again. Call it in the refresh's
 * transaction, once the entry's row is updated (and so locked) and before its
 * raw record is. Heart rate the source sent itself (no observed time), a watch
 * uploaded to the entry (labelled, or its own series) or a person entered is
 * kept, as is everything when either timing is unreadable.
 */
export async function releaseFilledHeartRateWithClient(
  client: TelemetryDbClient,
  userId: string,
  entryId: string,
  providerName: string,
  timing: { start_date?: unknown; elapsed_time?: unknown }
): Promise<boolean> {
  const old = await storedActivityTiming(client, entryId, providerName);
  const newStart = Date.parse(String(timing.start_date));
  const newSeconds = Number(timing.elapsed_time ?? NaN);
  if (
    ![old.startMs, old.seconds, newStart, newSeconds].every(Number.isFinite)
  ) {
    return false;
  }
  if (old.startMs === newStart && old.seconds === newSeconds) return false;

  if (await hasWatchSeries(client, userId, entryId)) return false;
  const { rows: cleared } = await client.query(
    `UPDATE exercise_entries
     SET avg_heart_rate = NULL,
         max_heart_rate = NULL,
         watch_telemetry_observed_at = NULL
     WHERE id = $1
       AND user_id = $2
       AND avg_heart_rate IS NOT NULL
       AND watch_telemetry_observed_at IS NOT NULL
       AND hr_source IS NULL
       AND NOT ('avg_heart_rate' = ANY(COALESCE(manual_fields, '{}')))
     RETURNING id`,
    [entryId, userId]
  );
  if (cleared.length === 0) return false;
  await dropFilledSeries(
    client,
    userId,
    entryId,
    instantToDay(old.startMs, 'UTC')
  );
  return true;
}

/**
 * Hands an entry's heart rate over to its source, once a refresh has written
 * the source's own average over a tracker's: the observed time is what tells
 * `releaseFilledHeartRateWithClient` the average came from the tracker. What
 * else a fill stored (max, zones, the tags on its readings) describes another
 * device's readings, so it goes too. A watch's own upload to the entry keeps
 * its zones, series and observed time, which still refuses an older snapshot
 * of it. An average a person entered was not replaced, so its entry is left
 * alone. Call it where the release is called; the source's own max is written
 * after it. Answers whether anything changed.
 */
export async function markHeartRateFromSourceWithClient(
  client: TelemetryDbClient,
  userId: string,
  entryId: string,
  providerName: string
): Promise<boolean> {
  // Most re-synced entries were never filled; skip the search for those.
  const { rows: measured } = await client.query(
    `SELECT 1 FROM exercise_entries
     WHERE id = $1 AND user_id = $2 AND watch_telemetry_observed_at IS NOT NULL`,
    [entryId, userId]
  );
  if (measured.length === 0) return false;
  if (await hasWatchSeries(client, userId, entryId)) return false;
  const { rows } = (await client.query(
    `UPDATE exercise_entries
     SET watch_telemetry_observed_at = NULL,
         hr_source = NULL,
         max_heart_rate = NULL
     WHERE id = $1
       AND user_id = $2
       AND watch_telemetry_observed_at IS NOT NULL
       AND NOT ('avg_heart_rate' = ANY(COALESCE(manual_fields, '{}')))
     RETURNING to_char(entry_date, 'YYYY-MM-DD') AS entry_date`,
    [entryId, userId]
  )) as { rows: { entry_date: string }[] };
  if (!rows[0]) return false;
  // The entry may just have moved to another day; its readings have not.
  const { startMs } = await storedActivityTiming(client, entryId, providerName);
  await dropFilledSeries(
    client,
    userId,
    entryId,
    Number.isFinite(startMs) ? instantToDay(startMs, 'UTC') : rows[0].entry_date
  );
  return true;
}

/** `getImportedEntriesWithoutHeartRateWithClient` on a connection of its own. */
export async function getImportedEntriesWithoutHeartRate(
  userId: string,
  startDate: string,
  endDate: string,
  sources: readonly string[]
): Promise<ImportedSessionWithoutHeartRate[]> {
  const client = await getClient(userId);
  try {
    return await getImportedEntriesWithoutHeartRateWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      startDate,
      endDate,
      sources
    );
  } finally {
    client.release();
  }
}

/**
 * Which of these exercise entry ids still exist for the user, in lowercase,
 * read through the caller's client (and so its RLS).
 */
export async function getExistingExerciseEntryIdsWithClient(
  client: TelemetryDbClient,
  userId: string,
  ids: readonly string[]
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const res = (await client.query(
    `SELECT id FROM exercise_entries
     WHERE user_id = $1 AND id = ANY($2::uuid[])`,
    [userId, [...new Set(ids.map((id) => id.toLowerCase()))]]
  )) as { rows: { id: string }[] };
  return new Set(res.rows.map((row) => row.id.toLowerCase()));
}

/** Which of these exercise entries came from these sources, in lowercase. */
export async function getEntryIdsFromSourcesWithClient(
  client: TelemetryDbClient,
  userId: string,
  ids: readonly string[],
  sources: readonly string[]
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const res = (await client.query(
    `SELECT id FROM exercise_entries
     WHERE user_id = $1 AND id = ANY($2::uuid[]) AND source = ANY($3::text[])`,
    [userId, ids, [...sources]]
  )) as { rows: { id: string }[] };
  return new Set(res.rows.map((row) => row.id.toLowerCase()));
}

/** Which of these exercise entry ids still exist for the user. */
export async function getExistingExerciseEntryIds(
  userId: string,
  ids: readonly string[]
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const client = await getClient(userId);
  try {
    return await getExistingExerciseEntryIdsWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      ids
    );
  } finally {
    client.release();
  }
}

/**
 * The workout each of these exercise entries belongs to: its session, or the
 * entry itself when it is in none. Entries that no longer exist are left out.
 */
export async function getExerciseEntryWorkoutIds(
  userId: string,
  ids: readonly string[]
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const client = await getClient(userId);
  try {
    const res = (await client.query(
      `SELECT id, COALESCE(exercise_preset_entry_id, id)::text AS workout_id
       FROM exercise_entries
       WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, ids]
    )) as { rows: { id: string; workout_id: string }[] };
    return new Map(res.rows.map((row) => [row.id, row.workout_id]));
  } finally {
    client.release();
  }
}

/** A workout logged in SparkyFitness that has no heart rate yet. */
export interface WorkoutEntryWithoutHeartRate {
  id: string;
  /** The session the entry is part of, or its own id when it is in none. */
  workout_id: string;
  entry_date: string;
  entry_time: string;
  record_timezone: string | null;
  duration_minutes: number;
}

/**
 * Workouts logged in SparkyFitness itself (the live tracker, the web player or
 * by hand) between two calendar days that carry a start time and a duration
 * but no heart rate, so a provider sync can fill it in from a tracker worn
 * during them. Synced entries are left out: their provider already sent its own.
 */
export async function getWorkoutEntriesWithoutHeartRate(
  userId: string,
  startDate: string,
  endDate: string
): Promise<WorkoutEntryWithoutHeartRate[]> {
  const client = await getClient(userId);
  try {
    const res = (await client.query(
      `SELECT ee.id,
              COALESCE(ee.exercise_preset_entry_id, ee.id)::text AS workout_id,
              to_char(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
              ee.entry_time::text AS entry_time,
              ee.record_timezone,
              ee.duration_minutes::float8 AS duration_minutes
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = ee.exercise_preset_entry_id
        AND epe.user_id = ee.user_id
       WHERE ee.user_id = $1
         AND ee.entry_date BETWEEN $2::date AND $3::date
         AND ee.entry_time IS NOT NULL
         AND ee.duration_minutes > 0
         AND ee.avg_heart_rate IS NULL
         AND lower(coalesce(ee.source, '')) IN ('', 'manual', 'sparky')
         AND (
           epe.id IS NULL
           OR NOT ${unfinishedPresetSessionSql('epe', 'ee.user_id')}
         )
       ORDER BY ee.entry_date, ee.entry_time`,
      [userId, startDate, endDate]
    )) as { rows: WorkoutEntryWithoutHeartRate[] };
    return res.rows;
  } finally {
    client.release();
  }
}

/**
 * A logged workout without heart rate, with one entry of the synced workout it
 * is linked to. The raw fields are text from the provider's stored record and
 * unvalidated: the caller parses them.
 */
export interface LinkedEntryWithoutHeartRate {
  id: string;
  source: string | null;
  synced_id: string;
  synced_source: string | null;
  synced_entry_date: string;
  synced_entry_time: string | null;
  synced_record_timezone: string | null;
  synced_duration_minutes: number | null;
  synced_elapsed_seconds: string | null;
  synced_raw_start: string | null;
  synced_raw_end: string | null;
}

/**
 * Linked workouts (`calorie_link_id`) that have no heart rate and are a single
 * exercise, one row per entry on the other side of the link. Links between two
 * synced workouts carry a role and are left out. The caller checks the sources.
 */
export async function getLinkedEntriesWithoutHeartRate(
  userId: string,
  actingUserId: string,
  scope: { entryId: string } | { startDate: string; endDate: string }
): Promise<LinkedEntryWithoutHeartRate[]> {
  const byEntry = 'entryId' in scope;
  const client = await getClient(actingUserId);
  try {
    const res = (await client.query(
      `SELECT e.id,
              e.source,
              s.id AS synced_id,
              s.source AS synced_source,
              to_char(s.entry_date, 'YYYY-MM-DD') AS synced_entry_date,
              s.entry_time::text AS synced_entry_time,
              s.record_timezone AS synced_record_timezone,
              s.duration_minutes::float8 AS synced_duration_minutes,
              COALESCE(s.elapsed_time_seconds::text,
                       d.detail_data ->> 'elapsed_time') AS synced_elapsed_seconds,
              -- Google Health keeps the times in exercise.interval, Strava in
              -- start_date.
              COALESCE(d.detail_data #>> '{exercise,interval,startTime}',
                       d.detail_data ->> 'startTime',
                       d.detail_data ->> 'start_date') AS synced_raw_start,
              COALESCE(d.detail_data #>> '{exercise,interval,endTime}',
                       d.detail_data ->> 'endTime') AS synced_raw_end
       FROM exercise_entries e
       JOIN exercise_entries s
         ON s.user_id = e.user_id
        AND s.calorie_link_id = e.calorie_link_id
        AND s.id <> e.id
       LEFT JOIN LATERAL (
         SELECT detail_data
         FROM exercise_entry_activity_details
         WHERE exercise_entry_id = s.id
           AND provider_name = s.source
           AND detail_type = 'full_activity_data'
           AND s.source IN ('Google Health', 'Strava')
         ORDER BY created_at NULLS LAST, id
         LIMIT 1
       ) d ON TRUE
       WHERE e.user_id = $1
         AND ${byEntry ? 'e.id = $2::uuid' : 'e.entry_date BETWEEN $2::date AND $3::date'}
         AND e.calorie_link_id IS NOT NULL
         AND e.calorie_link_role IS NULL
         AND e.avg_heart_rate IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM exercise_entries other
           WHERE other.user_id = e.user_id
             AND other.exercise_preset_entry_id = e.exercise_preset_entry_id
             AND other.id <> e.id
         )
       ORDER BY e.entry_date, e.id, s.id`,
      byEntry
        ? [userId, scope.entryId]
        : [userId, scope.startDate, scope.endDate]
    )) as { rows: LinkedEntryWithoutHeartRate[] };
    return res.rows;
  } finally {
    client.release();
  }
}

/**
 * The entries on the other side of this entry's link right now, read on the
 * caller's client so the answer holds under its locks. Empty when unlinked.
 */
export async function getLinkedEntryIdsWithClient(
  client: TelemetryDbClient,
  userId: string,
  entryId: string
): Promise<Set<string>> {
  const res = (await client.query(
    `SELECT s.id
     FROM exercise_entries e
     JOIN exercise_entries s
       ON s.user_id = e.user_id
      AND s.calorie_link_id = e.calorie_link_id
      AND s.id <> e.id
     WHERE e.user_id = $1 AND e.id = $2::uuid`,
    [userId, entryId]
  )) as { rows: { id: string }[] };
  return new Set(res.rows.map((row) => row.id));
}

// 4. Entry headers, for choosing which activity's telemetry to read.
export interface ExerciseEntryHeader {
  id: string;
  exercise_name: string | null;
  entry_date: string;
  entry_time: string | null;
  /** IANA zone `entry_time` is in; null when unknown. */
  record_timezone: string | null;
  source: string | null;
  duration_minutes: number | null;
}

export async function getExerciseEntryHeadersByDate(
  userId: string,
  entryDate: string
): Promise<ExerciseEntryHeader[]> {
  const client = await getClient(userId);
  try {
    const res = (await client.query(
      `SELECT id, exercise_name, entry_date, entry_time, record_timezone, source, duration_minutes
       FROM exercise_entries
       WHERE user_id = $1 AND entry_date = $2
       ORDER BY entry_time ASC NULLS LAST, created_at ASC`,
      [userId, entryDate]
    )) as { rows: ExerciseEntryHeader[] };
    return res.rows;
  } finally {
    client.release();
  }
}
