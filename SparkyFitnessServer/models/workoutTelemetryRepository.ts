import { getClient } from '../db/poolManager.js';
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
  filterGpsTrackOutliers,
} from '@workspace/shared';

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
  latitude: number;
  longitude: number;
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

const has = <T>(v: T | null | undefined): v is T =>
  v !== null && v !== undefined;

function flatRowToTrackPoint(pt: FlatGpsPointRow): GpsTrackPoint {
  const point: GpsTrackPoint = {
    t: pt.timestamp.toISOString(),
    lat: pt.latitude,
    lon: pt.longitude,
  };
  if (has(pt.altitude_meters)) point.alt = pt.altitude_meters;
  if (has(pt.speed_mps)) point.speed = pt.speed_mps;
  if (has(pt.heart_rate_bpm)) point.hr = pt.heart_rate_bpm;
  if (has(pt.respiration_rate_brpm)) point.resp = pt.respiration_rate_brpm;
  if (has(pt.cadence)) point.cad = pt.cadence;
  if (has(pt.power_watts)) point.power = pt.power_watts;
  if (has(pt.ground_contact_time_ms)) point.gct = pt.ground_contact_time_ms;
  if (has(pt.vertical_oscillation_mm)) point.vo = pt.vertical_oscillation_mm;
  if (has(pt.stride_length_cm)) point.stride = pt.stride_length_cm;
  if (has(pt.temperature_celsius)) point.temp = pt.temperature_celsius;
  if (has(pt.distance_meters)) point.dist = pt.distance_meters;
  if (has(pt.horizontal_accuracy_meters))
    point.hacc = pt.horizontal_accuracy_meters;
  if (has(pt.vertical_accuracy_meters))
    point.vacc = pt.vertical_accuracy_meters;
  if (has(pt.course_degrees)) point.course = pt.course_degrees;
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
    ]);
    const query = format(
      `INSERT INTO exercise_entry_laps
        (user_id, exercise_entry_id, entry_date, lap_index, start_time, end_time, duration_seconds, distance_meters, calories, avg_heart_rate, max_heart_rate, avg_respiration_brpm, max_respiration_brpm, avg_speed_mps, max_speed_mps, avg_cadence, avg_power_watts, elevation_gain_meters, elevation_loss_meters, moving_time_seconds, avg_moving_speed_mps)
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
         avg_moving_speed_mps = EXCLUDED.avg_moving_speed_mps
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

// 2. Workout GPS Points — one row per exercise_entry_id (per workout), holding
// the whole track as a JSONB array. A 45-minute run at 1Hz is ~2,700 rows under
// the old per-point design; this is 1. See
// PLAN/telemetry_redesign_phase_1_database.md for the full rationale.
export async function bulkInsertExerciseEntryGpsPoints(
  userId: string,
  actingUserId: string,
  points: FlatGpsPointRow[]
): Promise<ExerciseEntryGpsPoints[]> {
  if (!points || points.length === 0) return [];
  const client = await getClient(userId, actingUserId);
  try {
    return await _bulkInsertExerciseEntryGpsPointsWithClient(
      client as unknown as TelemetryDbClient,
      userId,
      points
    );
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
  points: FlatGpsPointRow[]
): Promise<ExerciseEntryGpsPoints[]> {
  if (!points || points.length === 0) return [];

  const byEntry = new Map<
    string,
    { entry_date: string; points: GpsTrackPoint[] }
  >();
  for (const pt of points) {
    const group = byEntry.get(pt.exercise_entry_id);
    const trackPoint = flatRowToTrackPoint(pt);
    if (group) {
      group.points.push(trackPoint);
    } else {
      byEntry.set(pt.exercise_entry_id, {
        entry_date: pt.entry_date,
        points: [trackPoint],
      });
    }
  }
  for (const group of byEntry.values()) {
    group.points.sort((a, b) => a.t.localeCompare(b.t));
    group.points = filterGpsTrackOutliers(group.points);
  }

  {
    const rows: ExerciseEntryGpsPoints[] = [];
    for (const [exerciseEntryId, group] of byEntry) {
      const res = (await client.query(
        `INSERT INTO exercise_entry_gps_points
          (user_id, exercise_entry_id, entry_date, points)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (exercise_entry_id) DO UPDATE SET
           entry_date = EXCLUDED.entry_date,
           points = EXCLUDED.points
         RETURNING *`,
        [
          userId,
          exerciseEntryId,
          group.entry_date,
          JSON.stringify(group.points),
        ]
      )) as { rows: ExerciseEntryGpsPoints[] };
      if (res.rows[0]) rows.push(res.rows[0]);
    }
    return rows;
  }
}

export async function getGpsPointsForExerciseEntry(
  exerciseEntryId: string,
  actingUserId: string
): Promise<ExerciseEntryGpsPoints | null> {
  const client = await getClient(actingUserId);
  try {
    const res = (await client.query(
      'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
      [exerciseEntryId]
    )) as { rows: ExerciseEntryGpsPoints[] };
    const row = res.rows[0];
    if (!row) return null;
    return {
      ...row,
      points: filterGpsTrackOutliers(row.points || []),
    };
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

/** A workout logged in SparkyFitness that has no heart rate yet. */
export interface WorkoutEntryWithoutHeartRate {
  id: string;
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
      `SELECT id,
              to_char(entry_date, 'YYYY-MM-DD') AS entry_date,
              entry_time::text AS entry_time,
              record_timezone,
              duration_minutes::float8 AS duration_minutes
       FROM exercise_entries
       WHERE user_id = $1
         AND entry_date BETWEEN $2::date AND $3::date
         AND entry_time IS NOT NULL
         AND duration_minutes > 0
         AND avg_heart_rate IS NULL
         AND lower(coalesce(source, '')) IN ('', 'manual', 'sparky')
       ORDER BY entry_date, entry_time`,
      [userId, startDate, endDate]
    )) as { rows: WorkoutEntryWithoutHeartRate[] };
    return res.rows;
  } finally {
    client.release();
  }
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
