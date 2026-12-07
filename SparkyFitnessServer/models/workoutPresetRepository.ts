import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-format'
import format from 'pg-format';
import type { PoolClient } from 'pg';
import {
  hasOverlappingWorkoutVideoTimings,
  type WorkoutPresetCreateRequest,
  type WorkoutPresetExerciseRequest,
  type WorkoutPresetSetRequest,
  type WorkoutPresetUpdateRequest,
  type WorkoutVideoTiming,
} from '@workspace/shared';
import { ValidationError } from '../utils/errors.js';
import { assertSetWeightSign } from '../utils/setWeightSign.js';
import {
  buildSqlSearch,
  buildSqlRelevanceOrder,
} from '../utils/dbSearchHelper.js';
import { parseJsonArrayField } from '../utils/exerciseJsonFields.js';

/** exercises.equipment is JSON text. Warm-up rounding needs a string array. */
function parsePresetExerciseEquipment<
  T extends { exercises?: { equipment?: unknown }[] },
>(row: T | undefined): T | undefined {
  if (!row?.exercises) return row;
  for (const exercise of row.exercises) {
    exercise.equipment = parseJsonArrayField(
      typeof exercise.equipment === 'string' ? exercise.equipment : null
    ).filter((item: unknown): item is string => typeof item === 'string');
  }
  return row;
}

async function assertPresetExerciseSetWeights(
  client: PoolClient,
  exerciseId: string,
  sets: readonly { weight?: number | string | null }[] | null | undefined
) {
  const result = await client.query(
    'SELECT modality FROM exercises WHERE id = $1',
    [exerciseId]
  );
  assertSetWeightSign(sets, result.rows[0]?.modality ?? null);
}

async function insertPresetExercises(
  client: PoolClient,
  presetId: number | string,
  exercises: readonly WorkoutPresetExerciseRequest[]
) {
  for (const exercise of exercises) {
    const exerciseResult = await client.query<{ id: number }>(
      `INSERT INTO workout_preset_exercises (
      workout_preset_id,
      exercise_id,
      image_url,
      sort_order,
      superset_group,
      progression_mode,
      rep_goal,
      increment_type,
      increment_value,
      equipment_brand,
      ramp_increment,
      video_start_seconds,
      video_end_seconds,
      failures_allowed,
      deload_percent,
      amrap_bonus_reps,
      amrap_bonus_multiplier
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id`,
      [
        presetId,
        exercise.exercise_id,
        exercise.image_url,
        exercise.sort_order || 0,
        exercise.superset_group ?? null,
        exercise.progression_mode ?? 'rep_goal',
        exercise.rep_goal ?? null,
        exercise.increment_type ?? 'weight',
        exercise.increment_value ?? 5.0,
        exercise.equipment_brand ?? null,
        exercise.ramp_increment ?? null,
        exercise.video_start_seconds ?? null,
        exercise.video_end_seconds ?? null,
        exercise.failures_allowed ?? null,
        exercise.deload_percent ?? null,
        exercise.amrap_bonus_reps ?? null,
        exercise.amrap_bonus_multiplier ?? null,
      ]
    );
    const newExerciseId = exerciseResult.rows[0].id;
    if (exercise.sets && exercise.sets.length > 0) {
      await assertPresetExerciseSetWeights(
        client,
        exercise.exercise_id,
        exercise.sets
      );
      const setsValues = exercise.sets.map((set) => [
        newExerciseId,
        set.set_number,
        set.set_type,
        set.reps,
        set.weight,
        set.duration,
        set.distance,
        set.rest_time,
        set.notes,
      ]);
      const setsQuery = format(
        'INSERT INTO workout_preset_exercise_sets (workout_preset_exercise_id, set_number, set_type, reps, weight, duration, distance, rest_time, notes) VALUES %L',
        setsValues
      );
      await client.query(setsQuery);
    }
  }
}

type CreateWorkoutPresetData = Omit<
  WorkoutPresetCreateRequest,
  'exercises' | 'workout_format'
> &
  Partial<Pick<WorkoutPresetCreateRequest, 'exercises' | 'workout_format'>> & {
    user_id: string;
  };

async function createWorkoutPreset(
  presetData: CreateWorkoutPresetData,
  existingClient?: PoolClient
) {
  const client: PoolClient =
    existingClient ?? (await getClient(presetData.user_id));
  try {
    await client.query(
      existingClient ? 'SAVEPOINT create_workout_preset' : 'BEGIN'
    );
    const presetResult = await client.query<{ id: number }>(
      `INSERT INTO workout_presets (user_id, name, description, is_public, workout_format, time_cap_seconds, video_url)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, user_id, name, description, is_public, workout_format, time_cap_seconds, video_url`,
      [
        presetData.user_id,
        presetData.name,
        presetData.description,
        presetData.is_public,
        presetData.workout_format || 'standard',
        presetData.time_cap_seconds ?? null,
        presetData.video_url ?? null,
      ]
    );
    const newPreset = { ...presetResult.rows[0]!, isNew: true };
    await insertPresetExercises(
      client,
      newPreset.id,
      presetData.exercises ?? []
    );
    // Reuse this connection for the nested read even outside a caller's transaction.
    const created = await getWorkoutPresetById(
      newPreset.id,
      presetData.user_id,
      client
    );
    await client.query(
      existingClient ? 'RELEASE SAVEPOINT create_workout_preset' : 'COMMIT'
    );
    return created;
  } catch (error) {
    await client.query(
      existingClient
        ? 'ROLLBACK TO SAVEPOINT create_workout_preset'
        : 'ROLLBACK'
    );
    if (existingClient)
      await client.query('RELEASE SAVEPOINT create_workout_preset');
    log('error', 'Error creating workout preset:', error);
    throw error;
  } finally {
    if (!existingClient) client.release();
  }
}

async function getWorkoutPresetByName(
  userId: string,
  name: string,
  existingClient?: PoolClient
) {
  const client: PoolClient = existingClient ?? (await getClient(userId));
  try {
    // Owner first, then family-shared via can_view_exercise_library. Do not
    // rely on RLS alone: has_library_access_with_public also allows every
    // is_public preset, so a name like "Push Day" would resolve to the oldest
    // public row in the database (and Garmin/Hevy/CSV find-or-create would
    // attach to it). Public presets are still readable by ID.
    const result = await client.query(
      `SELECT
        wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.video_url, wp.created_at, wp.updated_at,
        COALESCE(
          (SELECT json_agg(ex_data)
           FROM (
             SELECT
               wpe.id,
               wpe.exercise_id,
               wpe.image_url,
               wpe.sort_order,
               wpe.superset_group,
               wpe.video_start_seconds,
               wpe.video_end_seconds,
               wpe.progression_mode,
               wpe.rep_goal,
               wpe.increment_type,
               wpe.increment_value,
               wpe.equipment_brand,
               wpe.ramp_increment,
               wpe.failures_allowed,
               wpe.deload_percent,
               wpe.amrap_bonus_reps,
               wpe.amrap_bonus_multiplier,
               e.name as exercise_name,
               e.category as category,
               e.modality as modality,
               e.equipment as equipment,
               COALESCE(
                 (SELECT json_agg(set_data ORDER BY set_data.set_number)
                  FROM (
                    SELECT
                      wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.rest_time, wpes.notes
                    FROM workout_preset_exercise_sets wpes
                    WHERE wpes.workout_preset_exercise_id = wpe.id
                  ) AS set_data
                 ), '[]'::json
               ) AS sets
             FROM workout_preset_exercises wpe
             JOIN exercises e ON wpe.exercise_id = e.id
             WHERE wpe.workout_preset_id = wp.id
             ORDER BY wpe.sort_order ASC, wpe.id ASC
           ) AS ex_data
          ), '[]'::json
        ) AS exercises
      FROM workout_presets wp
      WHERE wp.name ILIKE $2
        AND (
          wp.user_id = $1
          OR public.has_family_access(wp.user_id, 'can_view_exercise_library')
        )
      GROUP BY wp.id
      ORDER BY (wp.user_id = $1) DESC, wp.id ASC
      LIMIT 1`,
      [userId, name]
    );
    return result.rows[0]
      ? { ...parsePresetExerciseEquipment(result.rows[0]), isNew: false }
      : null;
  } finally {
    if (!existingClient) client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWorkoutPresets(userId: any, page = 1, limit = 10) {
  const client = await getClient(userId); // User-specific operation
  try {
    const offset = (page - 1) * limit;
    // Ownership/sharing visibility is enforced by RLS (owner, public, or
    // family-shared via can_view_exercise_library). Do not re-filter here, or
    // family-shared presets get dropped before they reach the response.
    const totalResult = await client.query(
      'SELECT COUNT(*) FROM workout_presets'
    );
    const total = parseInt(totalResult.rows[0].count, 10);
    const result = await client.query(
      `SELECT
         wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.video_url, wp.created_at, wp.updated_at,
         COALESCE(
           (SELECT json_agg(ex_data)
            FROM (
              SELECT
                wpe.id,
                wpe.exercise_id,
                wpe.image_url,
                wpe.superset_group,
                wpe.video_start_seconds,
                wpe.video_end_seconds,
                wpe.progression_mode,
                wpe.rep_goal,
                wpe.increment_type,
                wpe.increment_value,
                wpe.equipment_brand,
                wpe.ramp_increment,
                wpe.failures_allowed,
                wpe.deload_percent,
                wpe.amrap_bonus_reps,
                wpe.amrap_bonus_multiplier,
                e.name as exercise_name,
                e.category as category,
                e.modality as modality,
                e.equipment as equipment,
                COALESCE(
                  (SELECT json_agg(set_data ORDER BY set_data.set_number)
                   FROM (
                     SELECT
                       wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.rest_time, wpes.notes
                     FROM workout_preset_exercise_sets wpes
                     WHERE wpes.workout_preset_exercise_id = wpe.id
                   ) AS set_data
                  ), '[]'::json
                ) AS sets
              FROM workout_preset_exercises wpe
              JOIN exercises e ON wpe.exercise_id = e.id
              WHERE wpe.workout_preset_id = wp.id
              ORDER BY wpe.sort_order ASC, wpe.id ASC
            ) AS ex_data
           ), '[]'::json
         ) AS exercises
       FROM workout_presets wp
       GROUP BY wp.id
       ORDER BY wp.name ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );
    return {
      presets: result.rows.map((row: any) => parsePresetExerciseEquipment(row)),
      total,
      page,
      limit,
    };
  } finally {
    client.release();
  }
}

async function getWorkoutPresetById(
  presetId: number | string,
  userId: string,
  existingClient?: PoolClient
) {
  const client: PoolClient = existingClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT
         wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.video_url, wp.created_at, wp.updated_at,
         COALESCE(
           (SELECT json_agg(ex_data)
            FROM (
              SELECT
                wpe.id,
                wpe.exercise_id,
                wpe.image_url,
                wpe.superset_group,
                wpe.video_start_seconds,
                wpe.video_end_seconds,
                wpe.progression_mode,
                wpe.rep_goal,
                wpe.increment_type,
                wpe.increment_value,
                wpe.equipment_brand,
                wpe.ramp_increment,
                wpe.failures_allowed,
                wpe.deload_percent,
                wpe.amrap_bonus_reps,
                wpe.amrap_bonus_multiplier,
                e.name as exercise_name,
                e.category as category,
                e.modality as modality,
                e.equipment as equipment,
                COALESCE(
                  (SELECT json_agg(set_data ORDER BY set_data.set_number)
                   FROM (
                     SELECT
                       wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.rest_time, wpes.notes
                     FROM workout_preset_exercise_sets wpes
                     WHERE wpes.workout_preset_exercise_id = wpe.id
                   ) AS set_data
                  ), '[]'::json
                ) AS sets
              FROM workout_preset_exercises wpe
              JOIN exercises e ON wpe.exercise_id = e.id
              WHERE wpe.workout_preset_id = wp.id
              ORDER BY wpe.sort_order ASC, wpe.id ASC
            ) AS ex_data
           ), '[]'::json
         ) AS exercises
       FROM workout_presets wp
       WHERE wp.id = $1
       GROUP BY wp.id`,
      [presetId]
    );
    return parsePresetExerciseEquipment(result.rows[0]);
  } finally {
    if (!existingClient) client.release();
  }
}

async function updateWorkoutPreset(
  presetId: number | string,
  userId: string,
  updateData: WorkoutPresetUpdateRequest
) {
  const client: PoolClient = await getClient(userId);
  try {
    await client.query('BEGIN');
    const result = await client.query<{ id: number; video_url: string | null }>(
      `UPDATE workout_presets SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        is_public = COALESCE($3, is_public),
        workout_format = COALESCE($4, workout_format),
        time_cap_seconds = CASE WHEN $5::boolean THEN $6::integer ELSE time_cap_seconds END,
        updated_at = now(),
        video_url = CASE WHEN $8::boolean THEN $9::text ELSE video_url END
       WHERE id = $7
       RETURNING id, video_url`,
      [
        updateData.name,
        updateData.description,
        updateData.is_public,
        updateData.workout_format,
        updateData.time_cap_seconds !== undefined,
        updateData.time_cap_seconds ?? null,
        presetId,
        updateData.video_url !== undefined,
        updateData.video_url ?? null,
      ]
    );
    if (
      result.rows.length > 0 &&
      updateData.video_url === null &&
      updateData.exercises === undefined
    ) {
      await client.query(
        `UPDATE workout_preset_exercises
         SET video_start_seconds = NULL, video_end_seconds = NULL
         WHERE workout_preset_id = $1 AND video_start_seconds IS NOT NULL`,
        [presetId]
      );
    }
    if (result.rows.length > 0 && updateData.exercises !== undefined) {
      let exercises =
        updateData.video_url === null
          ? updateData.exercises.map((exercise) => ({
              ...exercise,
              video_start_seconds: null,
              video_end_seconds: null,
            }))
          : updateData.exercises;
      if (
        result.rows[0]?.video_url &&
        exercises.some(
          (exercise) =>
            exercise.video_start_seconds === undefined &&
            exercise.video_end_seconds === undefined
        )
      ) {
        // Older editors replace the exercise list without sending video fields.
        // Match occurrences in preset order so repeated exercises keep their own timestamps.
        const timings = await client.query<
          WorkoutVideoTiming & { exercise_id: string }
        >(
          `SELECT exercise_id, video_start_seconds, video_end_seconds
           FROM workout_preset_exercises WHERE workout_preset_id = $1
           ORDER BY sort_order ASC, id ASC`,
          [presetId]
        );
        const byExercise = new Map<string, WorkoutVideoTiming[]>();
        for (const { exercise_id, ...timing } of timings.rows) {
          const occurrences = byExercise.get(exercise_id) ?? [];
          occurrences.push(timing);
          byExercise.set(exercise_id, occurrences);
        }
        const exercisesInPresetOrder = [...exercises.entries()].sort(
          ([leftIndex, left], [rightIndex, right]) =>
            (left.sort_order || 0) - (right.sort_order || 0) ||
            leftIndex - rightIndex
        );
        exercises = [...exercises];
        for (const [index, exercise] of exercisesInPresetOrder) {
          const timing = byExercise.get(exercise.exercise_id)?.shift();
          if (
            timing &&
            exercise.video_start_seconds === undefined &&
            exercise.video_end_seconds === undefined
          ) {
            exercises[index] = { ...exercise, ...timing };
          }
        }
        if (hasOverlappingWorkoutVideoTimings(exercises)) {
          throw new ValidationError(
            'Video exercise segments must not overlap.'
          );
        }
      }
      await client.query(
        'DELETE FROM workout_preset_exercises WHERE workout_preset_id = $1',
        [presetId]
      );
      await insertPresetExercises(client, presetId, exercises);
    }
    await client.query('COMMIT');
    return getWorkoutPresetById(presetId, userId);
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', `Error updating workout preset ${presetId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteWorkoutPreset(presetId: any, userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'DELETE FROM workout_presets WHERE id = $1 RETURNING id',
      [presetId]
    );
    await client.query('COMMIT');
    return result.rowCount > 0;
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', `Error deleting workout preset ${presetId}:`, error);
    throw error;
  } finally {
    client.release();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getWorkoutPresetOwnerId(userId: any, presetId: any) {
  const client = await getClient(userId); // User-specific operation (RLS will handle access)
  try {
    const result = await client.query(
      'SELECT user_id FROM workout_presets WHERE id = $1',
      [presetId]
    );
    return result.rows[0] ? result.rows[0].user_id : null;
  } finally {
    client.release();
  }
}

async function addExerciseToWorkoutPreset(
  userId: string,
  workoutPresetId: number | string,
  exerciseId: string,
  imageUrl: string | null | undefined,
  sets: readonly WorkoutPresetSetRequest[],
  sortOrder = 0,
  progressionMode = 'rep_goal',
  repGoal: number | null = null,
  incrementType: 'weight' | 'reps' = 'weight',
  incrementValue: number = 5.0,
  equipmentBrand: string | null = null,
  existingClient?: PoolClient
): Promise<number | string> {
  const client: PoolClient = existingClient ?? (await getClient(userId));
  try {
    await client.query(
      existingClient ? 'SAVEPOINT add_preset_exercise' : 'BEGIN'
    );
    const existingExerciseResult = await client.query<{ id: number }>(
      `SELECT id
       FROM workout_preset_exercises
       WHERE workout_preset_id = $1 AND exercise_id = $2
       ORDER BY id ASC
       LIMIT 1`,
      [workoutPresetId, exerciseId]
    );

    let exercisePresetId: number | string;
    if (existingExerciseResult.rows.length > 0) {
      exercisePresetId = existingExerciseResult.rows[0]!.id;
      // Check if it already has sets
      const setsCountResult = await client.query<{ count: string }>(
        'SELECT COUNT(*) FROM workout_preset_exercise_sets WHERE workout_preset_exercise_id = $1',
        [exercisePresetId]
      );
      if (parseInt(setsCountResult.rows[0].count, 10) > 0) {
        await client.query(
          existingClient ? 'RELEASE SAVEPOINT add_preset_exercise' : 'COMMIT'
        );
        return exercisePresetId;
      }
      // If no sets, proceed to add them below
    } else {
      const exerciseResult = await client.query<{ id: number }>(
        `INSERT INTO workout_preset_exercises (
          workout_preset_id,
          exercise_id,
          image_url,
          sort_order,
          progression_mode,
          rep_goal,
          increment_type,
          increment_value,
          equipment_brand
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [
          workoutPresetId,
          exerciseId,
          imageUrl,
          sortOrder,
          progressionMode,
          repGoal,
          incrementType,
          incrementValue,
          equipmentBrand,
        ]
      );
      exercisePresetId = exerciseResult.rows[0]!.id;
    }

    if (sets && sets.length > 0) {
      await assertPresetExerciseSetWeights(client, exerciseId, sets);
      const setsValues = sets.map((set) => [
        exercisePresetId,
        set.set_number,
        set.set_type,
        set.reps,
        set.weight,
        set.duration,
        set.distance,
        set.rest_time,
        set.notes,
      ]);
      const setsQuery = format(
        'INSERT INTO workout_preset_exercise_sets (workout_preset_exercise_id, set_number, set_type, reps, weight, duration, distance, rest_time, notes) VALUES %L',
        setsValues
      );
      await client.query(setsQuery);
    }
    await client.query(
      existingClient ? 'RELEASE SAVEPOINT add_preset_exercise' : 'COMMIT'
    );
    return exercisePresetId;
  } catch (error) {
    await client.query(
      existingClient ? 'ROLLBACK TO SAVEPOINT add_preset_exercise' : 'ROLLBACK'
    );
    if (existingClient)
      await client.query('RELEASE SAVEPOINT add_preset_exercise');
    log(
      'error',
      `Error adding exercise to workout preset ${workoutPresetId}:`,
      error
    );
    throw error;
  } finally {
    if (!existingClient) client.release();
  }
}

async function searchWorkoutPresets(
  searchTerm: string | null | undefined,
  userId: string | null | undefined,
  limit: number | null = null
) {
  const client = await getClient(userId); // User-specific operation
  try {
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('wp.name', searchTerm, 1);
    const whereClauses: string[] = [...searchClauses];
    const queryParams: any[] = [...searchParams];
    const paramIndex = nextParamIndex;

    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    let orderClause = 'wp.name ASC';
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (searchTerm) {
      const relevance = buildSqlRelevanceOrder(
        'wp.name',
        'wp.name',
        searchTerm,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderClause = `${relevance.orderClause}, wp.name ASC`;
    }

    let query = `
      SELECT
        wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.video_url,
        COALESCE(
          (SELECT json_agg(ex_data)
           FROM (
             SELECT
               wpe.id,
               wpe.exercise_id,
               wpe.image_url,
               wpe.superset_group,
               wpe.video_start_seconds,
               wpe.video_end_seconds,
               wpe.progression_mode,
               wpe.rep_goal,
               wpe.increment_type,
               wpe.increment_value,
               wpe.equipment_brand,
               wpe.ramp_increment,
               wpe.failures_allowed,
               wpe.deload_percent,
               wpe.amrap_bonus_reps,
               wpe.amrap_bonus_multiplier,
               e.name as exercise_name,
               e.category as category,
               e.modality as modality,
               e.equipment as equipment,
               COALESCE(
                 (SELECT json_agg(set_data ORDER BY set_data.set_number)
                  FROM (
                    SELECT
                      wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.rest_time, wpes.notes
                    FROM workout_preset_exercise_sets wpes
                    WHERE wpes.workout_preset_exercise_id = wpe.id
                  ) AS set_data
                 ), '[]'::json
               ) AS sets
             FROM workout_preset_exercises wpe
             JOIN exercises e ON wpe.exercise_id = e.id
             WHERE wpe.workout_preset_id = wp.id
             ORDER BY wpe.sort_order ASC, wpe.id ASC
           ) AS ex_data
          ), '[]'::json
        ) AS exercises
      FROM workout_presets wp
      ${whereSql}
      GROUP BY wp.id
      ORDER BY ${orderClause}`;

    // Visibility (owner/public/family-shared) is enforced by RLS
    if (limit !== null) {
      query += ` LIMIT $${selectParamIndex}`;
      selectQueryParams.push(limit);
    }
    const result = await client.query(query, selectQueryParams);
    return result.rows.map((row: any) => parsePresetExerciseEquipment(row));
  } finally {
    client.release();
  }
}

export { createWorkoutPreset };
export { getWorkoutPresets };
export { getWorkoutPresetById };
export { updateWorkoutPreset };
export { deleteWorkoutPreset };
export { getWorkoutPresetOwnerId };
export { searchWorkoutPresets };
export { getWorkoutPresetByName };
export { addExerciseToWorkoutPreset };
export default {
  createWorkoutPreset,
  getWorkoutPresets,
  getWorkoutPresetById,
  updateWorkoutPreset,
  deleteWorkoutPreset,
  getWorkoutPresetOwnerId,
  searchWorkoutPresets,
  getWorkoutPresetByName,
  addExerciseToWorkoutPreset,
};
