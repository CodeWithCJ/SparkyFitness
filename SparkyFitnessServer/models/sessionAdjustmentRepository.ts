import type { PlannedEntryRowInput } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { parseJsonArrayField } from '../utils/exerciseJsonFields.js';
import {
  plannedEntryEditedSql,
  plannedSessionJsonSql,
} from '../utils/plannedEntrySql.js';

/** Reads behind the session adjustment suggestion. Nothing here writes. */

/** Plenty for 90 days of training; keeps one request bounded. */
const HISTORY_ROW_LIMIT = 1000;

export interface PlannedSessionContext {
  /** Null for an assignment that is a single exercise. */
  workout_preset_id: number | null;
  /** Assignments done in the same session, this one included. */
  session_assignments: number;
  /** Every saved workout the plan uses. */
  plan_preset_ids: number[];
}

export interface ExerciseFacts {
  id: string;
  category: string | null;
  modality: string | null;
  primary_muscles: string[];
  secondary_muscles: string[];
  equipment: string[];
}

export interface PerformedExerciseRow extends ExerciseFacts {
  name: string;
  edited: boolean;
  session: PlannedEntryRowInput['session'];
  source: string | null;
  sets: {
    set_type: string | null;
    reps: number | null;
    weight: number | null;
    duration: number | null;
    distance: number | null;
    rest_time: number | null;
    completed_at: string | null;
    started_at: string | null;
  }[];
}

type RawFacts<T extends ExerciseFacts> = Omit<
  T,
  'primary_muscles' | 'secondary_muscles' | 'equipment'
> & {
  primary_muscles: string | null;
  secondary_muscles: string | null;
  equipment: string | null;
};

function mapFacts<T extends ExerciseFacts>(row: RawFacts<T>): T {
  const names = (value: string | null, field: string) =>
    parseJsonArrayField(value, `adjustment ${row.id} ${field}`).filter(
      (item): item is string => typeof item === 'string'
    );
  return {
    ...row,
    primary_muscles: names(row.primary_muscles, 'primary_muscles'),
    secondary_muscles: names(row.secondary_muscles, 'secondary_muscles'),
    equipment: names(row.equipment, 'equipment'),
  } as T;
}

export async function getPlannedSessionContext(
  userId: string,
  authenticatedUserId: string,
  assignmentId: number
): Promise<PlannedSessionContext | null> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT a.workout_preset_id,
              (SELECT COUNT(*)::int
                 FROM workout_plan_template_assignments s
                WHERE s.template_id = a.template_id
                  AND CASE WHEN t.schedule_type = 'sequential'
                           THEN COALESCE(s.session_index, 1) = COALESCE(a.session_index, 1)
                           ELSE s.day_of_week IS NOT DISTINCT FROM a.day_of_week
                      END) AS session_assignments,
              ARRAY(SELECT DISTINCT p.workout_preset_id
                      FROM workout_plan_template_assignments p
                     WHERE p.template_id = a.template_id
                       AND p.workout_preset_id IS NOT NULL) AS plan_preset_ids
         FROM workout_plan_template_assignments a
         JOIN workout_plan_templates t ON t.id = a.template_id
        WHERE a.id = $1
          AND t.user_id = $2`,
      [assignmentId, userId]
    );
    return (result.rows[0] as PlannedSessionContext | undefined) ?? null;
  } finally {
    client.release();
  }
}

/** Saved workouts of the active plans that also use this one. */
export async function getActivePlanPresetIds(
  userId: string,
  authenticatedUserId: string,
  presetId: number,
  day: string
): Promise<number[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT DISTINCT p.workout_preset_id AS id
         FROM workout_plan_templates t
         JOIN workout_plan_template_assignments p ON p.template_id = t.id
        WHERE t.user_id = $1
          AND t.is_active = TRUE
          AND $3::date BETWEEN t.start_date AND COALESCE(t.end_date, '9999-12-31')
          AND p.workout_preset_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM workout_plan_template_assignments own
             WHERE own.template_id = t.id AND own.workout_preset_id = $2)`,
      [userId, presetId, day]
    );
    return (result.rows as { id: number }[]).map((row) => row.id);
  } finally {
    client.release();
  }
}

export async function getExerciseFacts(
  userId: string,
  authenticatedUserId: string,
  exerciseIds: string[]
): Promise<ExerciseFacts[]> {
  if (exerciseIds.length === 0) return [];
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT id, category, modality, primary_muscles, secondary_muscles, equipment
         FROM exercises
        WHERE id = ANY($1::uuid[])`,
      [exerciseIds]
    );
    return (result.rows as RawFacts<ExerciseFacts>[]).map((row) =>
      mapFacts<ExerciseFacts>(row)
    );
  } finally {
    client.release();
  }
}

/** Library exercises in the diary between two local days, newest first. */
export async function getPerformedExercises(
  userId: string,
  authenticatedUserId: string,
  startDay: string,
  endDay: string
): Promise<PerformedExerciseRow[]> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const result = await client.query(
      `SELECT x.id, x.name, x.category, x.modality, x.primary_muscles,
              x.secondary_muscles, x.equipment,
              ee.source,
              ${plannedEntryEditedSql('ee')} AS edited,
              CASE WHEN epe.id IS NULL THEN NULL
                   ELSE ${plannedSessionJsonSql('epe', 'ee')}
              END AS session,
              COALESCE((
                SELECT json_agg(json_build_object(
                         'set_type', s.set_type, 'reps', s.reps,
                         'weight', s.weight, 'duration', s.duration,
                         'distance', s.distance, 'rest_time', s.rest_time,
                         'completed_at', s.completed_at,
                         'started_at', s.started_at) ORDER BY s.set_number)
                  FROM exercise_entry_sets s
                 WHERE s.exercise_entry_id = ee.id), '[]'::json) AS sets
         FROM exercise_entries ee
         JOIN exercises x ON x.id = ee.exercise_id
         LEFT JOIN exercise_preset_entries epe
           ON epe.id = ee.exercise_preset_entry_id
        WHERE ee.user_id = $1
          AND ee.entry_date BETWEEN $2 AND $3
          AND x.is_quick_exercise = FALSE
        ORDER BY ee.entry_date DESC, ee.created_at DESC, ee.id
        LIMIT ${HISTORY_ROW_LIMIT}`,
      [userId, startDay, endDay]
    );
    return (result.rows as RawFacts<PerformedExerciseRow>[]).map((row) =>
      mapFacts<PerformedExerciseRow>(row)
    );
  } finally {
    client.release();
  }
}
