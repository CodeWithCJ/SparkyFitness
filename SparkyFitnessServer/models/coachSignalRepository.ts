import type { PlannedEntryRowInput } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';

export interface RecentExerciseRow {
  id: string;
  exercise_name: string | null;
  category: string | null;
  notes: string | null;
  /** `YYYY-MM-DD` */
  entry_date: string;
  /** `HH:MM:SS` or null */
  entry_time: string | null;
  record_timezone: string | null;
  duration_minutes: number;
  avg_heart_rate: number | null;
  workout_effort: number | null;
  provider_name: string | null;
  detail_data: unknown;
  exercise_source_id: string | null;
  exercise_preset_entry_id?: string | null;
  distance?: number | null;
  created_at?: Date | string | null;
  first_set_at?: Date | string | null;
  session_finished_at?: Date | string | null;
  source?: string | null;
  edited?: boolean;
  sets?: PlannedEntryRowInput['sets'];
  session?: PlannedEntryRowInput['session'];
}

/** Exercise entries from `sinceDay` on, newest first, for the coach signals. */
async function getRecentExerciseSessions(
  userId: string,
  sinceDay: string
): Promise<RecentExerciseRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ee.id, ee.exercise_name, ee.category, ee.notes,
              ee.entry_date::text AS entry_date, ee.entry_time, ee.record_timezone,
              ee.duration_minutes, ee.avg_heart_rate, ee.workout_effort,
              ee.created_at, ee.source,
              epe.finished_at AS session_finished_at,
              sets.first_set_at, sets.sets,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${plannedSessionJsonSql('epe', 'ee')}
              END AS session,
              detail.provider_name, detail.detail_data,
              e.source_id AS exercise_source_id
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = ee.exercise_preset_entry_id AND epe.user_id = ee.user_id
       LEFT JOIN LATERAL (
         SELECT MIN(COALESCE(started_at, completed_at)) AS first_set_at,
                COALESCE(
                  json_agg(json_build_object(
                    'completed_at', completed_at,
                    'started_at', started_at
                  )),
                  '[]'::json
                ) AS sets
         FROM exercise_entry_sets
         WHERE exercise_entry_id = ee.id
       ) sets ON true
       LEFT JOIN LATERAL (
         SELECT provider_name, detail_data FROM exercise_entry_activity_details
         WHERE exercise_entry_id = ee.id LIMIT 1
       ) detail ON true
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ee.user_id = $1 AND ee.entry_date >= $2
       ORDER BY ee.entry_date DESC, ee.entry_time DESC NULLS LAST, ee.created_at DESC`,
      [userId, sinceDay]
    );
    return result.rows as RecentExerciseRow[];
  } finally {
    client.release();
  }
}

/** Workouts added or finished after `since` (a sync or a logged session), newest first. */
async function getEntriesCreatedSince(
  userId: string,
  since: Date
): Promise<RecentExerciseRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ee.id, ee.exercise_name, ee.category, ee.notes,
              ee.entry_date::text AS entry_date, ee.entry_time, ee.record_timezone,
              ee.duration_minutes, ee.avg_heart_rate, ee.workout_effort,
              ee.exercise_preset_entry_id, ee.distance, ee.created_at, ee.source,
              epe.finished_at AS session_finished_at,
              sets.first_set_at, sets.sets,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${plannedSessionJsonSql('epe', 'ee')}
              END AS session,
              detail.provider_name, detail.detail_data,
              e.source_id AS exercise_source_id
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = ee.exercise_preset_entry_id AND epe.user_id = ee.user_id
       LEFT JOIN LATERAL (
         SELECT MIN(COALESCE(started_at, completed_at)) AS first_set_at,
                COALESCE(
                  json_agg(json_build_object(
                    'completed_at', completed_at,
                    'started_at', started_at
                  )),
                  '[]'::json
                ) AS sets
         FROM exercise_entry_sets
         WHERE exercise_entry_id = ee.id
       ) sets ON true
       LEFT JOIN LATERAL (
         SELECT provider_name, detail_data FROM exercise_entry_activity_details
         WHERE exercise_entry_id = ee.id LIMIT 1
       ) detail ON true
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ee.user_id = $1 AND (ee.created_at > $2 OR epe.finished_at > $2)
       ORDER BY GREATEST(ee.created_at, COALESCE(epe.finished_at, ee.created_at)) DESC
       LIMIT 200`,
      [userId, since]
    );
    return result.rows as RecentExerciseRow[];
  } finally {
    client.release();
  }
}

export default { getRecentExerciseSessions, getEntriesCreatedSince };
