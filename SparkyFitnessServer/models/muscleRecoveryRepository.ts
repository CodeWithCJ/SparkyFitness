import type { PlannedEntryRowInput } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  effectiveLinkSql,
  supersededSetsSql,
} from '../utils/exerciseLoadSql.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';
import { SPORT_DETAIL_LATERAL_SQL } from './activityDetailsRepository.js';
import { ENTRY_DURATION_SQL } from './reportRepository.js';

type Numeric = string | number;

export interface MuscleRecoveryRow {
  entry_date: string;
  entry_time: string | null;
  record_timezone: string | null;
  exercise_name: string | null;
  category: string | null;
  notes: string | null;
  source: string | null;
  exercise_source_id: string | null;
  provider_name: string | null;
  detail_data: unknown;
  exercise_primary_muscles: string | null;
  exercise_secondary_muscles: string | null;
  duration_minutes: Numeric;
  avg_heart_rate: Numeric | null;
  zone_seconds: { zoneIndex: number; seconds: number }[] | null;
  calorie_link_id: string | null;
  calorie_link_role: string | null;
  sets: {
    set_type: string | null;
    reps: number | null;
    duration: number | null;
    rpe: number | null;
    rir: number | null;
    completed_at: string | null;
    started_at: string | null;
  }[];
  /** What the shared `isPlannedEntryRow` reads. */
  edited: boolean;
  session: PlannedEntryRowInput['session'];
}

/**
 * Every diary exercise between two local days with what the shared muscle
 * recovery rules read: its muscles, sets and times, the names the sport
 * detection uses, and the heart rate behind a run's load. Synced calorie
 * summaries are not workouts. RLS decides what a delegate can see.
 */
export async function getMuscleRecoveryRows(
  userId: string,
  authenticatedUserId: string,
  startDay: string,
  endDay: string
): Promise<MuscleRecoveryRow[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT TO_CHAR(ee.entry_date, 'YYYY-MM-DD') AS entry_date,
              ee.entry_time,
              ee.record_timezone,
              ee.exercise_name,
              COALESCE(ee.category, x.category) AS category,
              ee.notes,
              ee.source,
              x.source_id AS exercise_source_id,
              d.provider_name,
              d.detail_data,
              ee.primary_muscles AS exercise_primary_muscles,
              ee.secondary_muscles AS exercise_secondary_muscles,
              ${ENTRY_DURATION_SQL} AS duration_minutes,
              ee.avg_heart_rate,
              (SELECT json_agg(json_build_object(
                        'zoneIndex', z.zone_index, 'seconds', z.seconds_in_zone))
                 FROM exercise_entry_hr_zones z
                WHERE z.exercise_entry_id = ee.id
                  AND z.seconds_in_zone > 0) AS zone_seconds,
              ${effectiveLinkSql('ee')} AS calorie_link_id,
              ee.calorie_link_role,
              COALESCE((
                SELECT json_agg(json_build_object(
                         'set_type', s.set_type, 'reps', s.reps,
                         'duration', s.duration, 'rpe', s.rpe, 'rir', s.rir,
                         'completed_at', s.completed_at,
                         'started_at', s.started_at) ORDER BY s.set_number)
                  FROM exercise_entry_sets s
                 WHERE s.exercise_entry_id = ee.id
                   -- Sets the other side of a link already provides.
                   AND NOT ${supersededSetsSql('ee')}), '[]'::json) AS sets,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${plannedSessionJsonSql('epe', 'ee')}
              END AS session
         FROM exercise_entries ee
         LEFT JOIN exercises x ON x.id = ee.exercise_id
         LEFT JOIN exercise_preset_entries epe
           ON epe.id = ee.exercise_preset_entry_id
         LEFT JOIN LATERAL (${SPORT_DETAIL_LATERAL_SQL}) d ON TRUE
        WHERE ee.user_id = $1
          AND ee.entry_date BETWEEN $2 AND $3
          AND ee.exercise_name IS DISTINCT FROM 'Active Calories'
        ORDER BY ee.entry_date, ee.created_at, ee.id`,
      [userId, startDay, endDay]
    );
    return result.rows as MuscleRecoveryRow[];
  } finally {
    client.release();
  }
}
