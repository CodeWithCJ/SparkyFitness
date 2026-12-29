import { withClient } from '../db/clientScope.js';

/** A diary entry near an imported workout, with every hint of when it started. */
export interface NearbyWorkoutRow {
  id: string;
  exercise_name: string | null;
  preset_name: string | null;
  exercise_preset_entry_id: string | null;
  entry_date: string;
  entry_time: string | null;
  record_timezone: string | null;
  duration_minutes: number;
  elapsed_time_seconds: number | null;
  source: string | null;
  lap_start: Date | null;
  track_start: string | null;
}

/** Whether this very file was imported before, so importing it again updates it. */
export async function hasImportedWorkout(
  userId: string,
  actingUserId: string,
  source: string,
  sourceId: string
): Promise<boolean> {
  return withClient(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      // A strength session is stored as one row per exercise, `<id>_0` onwards.
      const result = await client.query(
        `SELECT 1 FROM exercise_entries
       WHERE user_id = $1 AND source = $2
         AND (source_id = $3 OR source_id = $4)
       LIMIT 1`,
        [userId, source, sourceId, `${sourceId}_0`]
      );
      return result.rows.length > 0;
    }
  );
}

export async function getWorkoutsBetween(
  userId: string,
  actingUserId: string,
  startDay: string,
  endDay: string
): Promise<NearbyWorkoutRow[]> {
  return withClient(
    { targetUserId: userId, actorUserId: actingUserId },
    async (client) => {
      const result = await client.query<NearbyWorkoutRow>(
        `SELECT ee.id,
              ee.exercise_name,
              pe.name AS preset_name,
              ee.exercise_preset_entry_id,
              to_char(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
              ee.entry_time::text AS entry_time,
              ee.record_timezone,
              ee.duration_minutes::float8 AS duration_minutes,
              ee.elapsed_time_seconds::float8 AS elapsed_time_seconds,
              ee.source,
              (SELECT MIN(l.start_time) FROM exercise_entry_laps l
                WHERE l.exercise_entry_id = ee.id) AS lap_start,
              (SELECT g.points -> 0 ->> 't' FROM exercise_entry_gps_points g
                WHERE g.exercise_entry_id = ee.id) AS track_start
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries pe ON pe.id = ee.exercise_preset_entry_id
       WHERE ee.user_id = $1
         AND ee.entry_date BETWEEN $2::date AND $3::date
         AND ee.exercise_name IS DISTINCT FROM 'Active Calories'
       ORDER BY ee.entry_date, ee.sort_order NULLS LAST, ee.created_at`,
        [userId, startDay, endDay]
      );
      return result.rows;
    }
  );
}
