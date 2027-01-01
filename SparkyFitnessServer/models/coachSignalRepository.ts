import type { PlannedEntryRowInput } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { plannedEntryEditedSql } from '../utils/plannedEntrySql.js';

const RECENT_EXERCISE_SESSIONS_LIMIT = 500;
const TOUCHED_SET_SENTINEL: NonNullable<PlannedEntryRowInput['sets']> = [
  { started_at: '1', completed_at: '1' },
];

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
  /** Name of the logged session the entry belongs to. */
  exercise_preset_entry_name?: string | null;
  distance?: number | null;
  created_at?: Date | string | null;
  first_set_at?: Date | string | null;
  session_finished_at?: Date | string | null;
  source?: string | null;
  edited?: boolean;
  sets?: PlannedEntryRowInput['sets'];
  session?: PlannedEntryRowInput['session'];
}

interface CompactSessionJson {
  source: string | null;
  finished_at: string | null;
  edited: boolean;
  has_plan_assignment: boolean;
  has_touched_set: boolean;
}

interface RawRecentExerciseRow extends Omit<
  RecentExerciseRow,
  'sets' | 'session'
> {
  has_touched_set?: boolean | null;
  session?: CompactSessionJson | null;
}

/**
 * Compact O(1) session status for `isPlannedEntryRow` and
 * `deriveWorkoutSessionStatus`: uses EXISTS instead of aggregating every set
 * of the session onto every diary row.
 */
function compactPlannedSessionJsonSql(
  presetAlias: string,
  ownerAlias: string
): string {
  return `json_build_object(
           'source', ${presetAlias}.source,
           'finished_at', ${presetAlias}.finished_at,
           'edited', COALESCE(${presetAlias}.updated_at > ${presetAlias}.created_at, false) OR EXISTS (
             SELECT 1 FROM exercise_entries pe_e
              WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
                AND pe_e.user_id = ${ownerAlias}.user_id
                AND pe_e.updated_at > pe_e.created_at),
           'has_plan_assignment', EXISTS (
             SELECT 1 FROM exercise_entries pe_e
              WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
                AND pe_e.user_id = ${ownerAlias}.user_id
                AND pe_e.workout_plan_assignment_id IS NOT NULL),
           'has_touched_set', EXISTS (
             SELECT 1 FROM exercise_entry_sets pe_s
              JOIN exercise_entries pe_e ON pe_e.id = pe_s.exercise_entry_id
             WHERE pe_e.exercise_preset_entry_id = ${presetAlias}.id
               AND pe_e.user_id = ${ownerAlias}.user_id
               AND (pe_s.started_at IS NOT NULL OR pe_s.completed_at IS NOT NULL)))`;
}

function toRecentExerciseRow(raw: RawRecentExerciseRow): RecentExerciseRow {
  const { has_touched_set, session, ...rest } = raw;
  return {
    ...rest,
    sets: has_touched_set ? TOUCHED_SET_SENTINEL : [],
    session: session
      ? {
          source: session.source,
          finished_at: session.finished_at,
          edited: session.edited,
          has_plan_assignment: session.has_plan_assignment,
          sets: session.has_touched_set ? TOUCHED_SET_SENTINEL : [],
        }
      : null,
  };
}

/** Exercise entries from `sinceDay` (through optional `throughDay`), newest first, for the coach signals. */
async function getRecentExerciseSessions(
  userId: string,
  sinceDay: string,
  throughDay?: string
): Promise<RecentExerciseRow[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT ee.id, ee.exercise_name, ee.category, ee.notes,
              ee.entry_date::text AS entry_date, ee.entry_time, ee.record_timezone,
              ee.duration_minutes, ee.avg_heart_rate, ee.workout_effort,
              ee.created_at, ee.source,
              epe.finished_at AS session_finished_at,
              sets.first_set_at, sets.has_touched_set,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${compactPlannedSessionJsonSql('epe', 'ee')}
              END AS session,
              detail.provider_name, detail.detail_data,
              e.source_id AS exercise_source_id
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = ee.exercise_preset_entry_id AND epe.user_id = ee.user_id
       LEFT JOIN LATERAL (
         SELECT MIN(COALESCE(started_at, completed_at)) AS first_set_at,
                COALESCE(BOOL_OR(started_at IS NOT NULL OR completed_at IS NOT NULL), false) AS has_touched_set
         FROM exercise_entry_sets
         WHERE exercise_entry_id = ee.id
       ) sets ON true
       LEFT JOIN LATERAL (
         SELECT provider_name, detail_data FROM exercise_entry_activity_details
         WHERE exercise_entry_id = ee.id LIMIT 1
       ) detail ON true
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ee.user_id = $1
         AND ee.entry_date >= $2
         AND ($3::date IS NULL OR ee.entry_date <= $3::date)
       ORDER BY ee.entry_date DESC, ee.entry_time DESC NULLS LAST, ee.created_at DESC
       LIMIT $4`,
      [userId, sinceDay, throughDay ?? null, RECENT_EXERCISE_SESSIONS_LIMIT]
    );
    return (result.rows as RawRecentExerciseRow[]).map(toRecentExerciseRow);
  } finally {
    client.release();
  }
}

/** Workouts added, edited, or finished after `since`, newest first, excluding already-nudged sessions. */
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
              ee.exercise_preset_entry_id, epe.name AS exercise_preset_entry_name,
              ee.distance, ee.created_at, ee.source,
              epe.finished_at AS session_finished_at,
              sets.first_set_at, sets.has_touched_set,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${compactPlannedSessionJsonSql('epe', 'ee')}
              END AS session,
              detail.provider_name, detail.detail_data,
              e.source_id AS exercise_source_id
       FROM exercise_entries ee
       LEFT JOIN exercise_preset_entries epe
         ON epe.id = ee.exercise_preset_entry_id AND epe.user_id = ee.user_id
       LEFT JOIN LATERAL (
         SELECT MIN(COALESCE(started_at, completed_at)) AS first_set_at,
                MAX(COALESCE(updated_at, created_at)) AS last_set_updated_at,
                COALESCE(BOOL_OR(started_at IS NOT NULL OR completed_at IS NOT NULL), false) AS has_touched_set
         FROM exercise_entry_sets
         WHERE exercise_entry_id = ee.id
       ) sets ON true
       LEFT JOIN LATERAL (
         SELECT provider_name, detail_data FROM exercise_entry_activity_details
         WHERE exercise_entry_id = ee.id LIMIT 1
       ) detail ON true
       LEFT JOIN exercises e ON e.id = ee.exercise_id
       WHERE ee.user_id = $1
         AND ee.entry_date >= (($2::timestamptz AT TIME ZONE 'UTC') - INTERVAL '2 days')::date
         AND (
           ee.created_at > $2
           OR (
             ee.exercise_preset_entry_id IS NULL
             AND (ee.updated_at > $2 OR sets.last_set_updated_at > $2)
           )
           OR (
             epe.finished_at IS NOT NULL
             AND (
               epe.finished_at > $2
               OR (
                 epe.updated_at > $2
                 AND epe.finished_at >= $2::timestamptz - INTERVAL '48 hours'
               )
             )
           )
         )
         AND NOT EXISTS (
           SELECT 1 FROM coach_nudges cn
           WHERE cn.user_id = ee.user_id
             AND cn.exercise_entry_id = COALESCE(ee.exercise_preset_entry_id, ee.id)
         )
       ORDER BY GREATEST(
         ee.created_at,
         CASE
           WHEN ee.exercise_preset_entry_id IS NULL
             THEN GREATEST(
               COALESCE(ee.updated_at, ee.created_at),
               COALESCE(sets.last_set_updated_at, ee.created_at)
             )
           ELSE ee.created_at
         END,
         CASE
           WHEN epe.finished_at IS NOT NULL
             THEN GREATEST(
               epe.finished_at,
               COALESCE(epe.updated_at, ee.created_at)
             )
           ELSE ee.created_at
         END
       ) DESC NULLS LAST
       LIMIT 200`,
      [userId, since]
    );
    return (result.rows as RawRecentExerciseRow[]).map(toRecentExerciseRow);
  } finally {
    client.release();
  }
}

/** The day's step count, or null when none is recorded (a check-in row can
 * hold only a weight). */
async function getStepsForDay(
  userId: string,
  day: string
): Promise<number | null> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT steps FROM check_in_measurements
       WHERE user_id = $1 AND entry_date = $2`,
      [userId, day]
    );
    const steps = result.rows[0]?.steps ?? null;
    return steps === null ? null : Number(steps);
  } finally {
    client.release();
  }
}

/** Days from `fromDay` to `toDay` with at least one symptom logged. Cycle hub
 * entries are left out, as in the symptom report. */
async function countSymptomDays(
  userId: string,
  fromDay: string,
  toDay: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT COUNT(DISTINCT entry_date)::int AS days FROM symptom_entries
       WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
         AND source <> 'cycle'`,
      [userId, fromDay, toDay]
    );
    return result.rows[0].days;
  } finally {
    client.release();
  }
}

export default {
  getRecentExerciseSessions,
  getEntriesCreatedSince,
  getStepsForDay,
  countSymptomDays,
};
