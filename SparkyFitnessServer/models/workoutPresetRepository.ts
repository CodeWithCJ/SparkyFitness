import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
// @ts-expect-error TS(7016): Could not find a declaration file for module 'pg-format'
import format from 'pg-format';
import type { PoolClient } from 'pg';
import { acquireWorkoutPresetTransactionLock } from '../utils/workoutPresetLocks.js';
import {
  EXERCISE_ENTRY_MAX_SETS,
  EXERCISE_SESSION_MAX_EXERCISES,
  WORKOUT_PRESET_MAX_TOTAL_SETS,
  parseMachineWeightStack,
  type WorkoutPresetCreateRequest,
  type WorkoutPresetSetRequest,
} from '@workspace/shared';
import { assertSetWeightSign } from '../utils/setWeightSign.js';
import { ValidationError } from '../utils/errors.js';
import {
  buildSqlSearch,
  buildSqlRelevanceOrder,
} from '../utils/dbSearchHelper.js';
import { parseJsonArrayField } from '../utils/exerciseJsonFields.js';

/**
 * exercises.equipment is JSON text. Warm-up rounding needs a string array.
 * The linked machine's weight stack (#3990) is read back through the shared
 * schema, as the machine reads do, so a stored value that no longer parses
 * reaches the apps as no stack instead of an unchecked object.
 */
function parsePresetExerciseEquipment<
  T extends {
    exercises?: {
      equipment?: unknown;
      machine?: { weight_stack?: unknown } | null;
    }[];
  },
>(row: T | undefined): T | undefined {
  if (!row?.exercises) return row;
  for (const exercise of row.exercises) {
    exercise.equipment = parseJsonArrayField(
      typeof exercise.equipment === 'string' ? exercise.equipment : null
    ).filter((item: unknown): item is string => typeof item === 'string');
    if (exercise.machine) {
      exercise.machine.weight_stack = parseMachineWeightStack(
        exercise.machine.weight_stack
      );
    }
  }
  return row;
}

function assertPresetExerciseBounds(exercises: unknown): void {
  if (!Array.isArray(exercises)) {
    throw new ValidationError('exercises must be an array.');
  }
  if (exercises.length > EXERCISE_SESSION_MAX_EXERCISES) {
    throw new ValidationError(
      `exercises must contain at most ${EXERCISE_SESSION_MAX_EXERCISES} items.`
    );
  }
  let totalSets = 0;
  exercises.forEach((exercise: unknown, index: number) => {
    if (!exercise || typeof exercise !== 'object') return;
    const sets = (exercise as { sets?: unknown }).sets;
    if (
      sets !== undefined &&
      (!Array.isArray(sets) || sets.length > EXERCISE_ENTRY_MAX_SETS)
    ) {
      throw new ValidationError(
        `Exercise ${index + 1}: sets must be an array of at most ${EXERCISE_ENTRY_MAX_SETS} items.`
      );
    }
    totalSets += Array.isArray(sets) ? sets.length : 0;
  });
  if (totalSets > WORKOUT_PRESET_MAX_TOTAL_SETS) {
    throw new ValidationError(
      `Workout preset may contain at most ${WORKOUT_PRESET_MAX_TOTAL_SETS} sets in all.`
    );
  }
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

/**
 * A preset exercise may only link a machine of the preset's owner. RLS checks
 * this too; checking first turns a foreign or deleted machine into a 400.
 */
async function assertMachinesBelongToUser(
  client: PoolClient,
  ownerId: string,
  machineIds: readonly (string | null | undefined)[]
) {
  // UUIDs compare case-insensitively in PostgreSQL; dedupe them the same way.
  const wanted = [
    ...new Set(
      machineIds
        .filter((id): id is string => Boolean(id))
        .map((id) => id.toLowerCase())
    ),
  ];
  if (wanted.length === 0) return;
  const result = await client.query<{ id: string }>(
    'SELECT id FROM gym_machines WHERE id = ANY($1::uuid[]) AND user_id = $2',
    [wanted, ownerId]
  );
  if (result.rows.length !== wanted.length) {
    throw new ValidationError('Machine not found.');
  }
}

/**
 * The machine each exercise of a preset save ends up with (#3990). The save
 * replaces every exercise row, and apps from before machines existed leave
 * machine_id out, so an omitted machine_id keeps the link the same exercise
 * had before: the n-th occurrence of an exercise takes the n-th earlier link
 * of that exercise. null clears the link.
 */
async function resolveUpdatedMachineIds(
  client: PoolClient,
  presetId: number | string,
  ownerId: string,
  exercises: readonly {
    exercise_id: string;
    machine_id?: string | null;
  }[]
): Promise<(string | null)[]> {
  const previous = await client.query<{
    exercise_id: string;
    machine_id: string | null;
  }>(
    `SELECT exercise_id, machine_id
     FROM workout_preset_exercises
     WHERE workout_preset_id = $1
     ORDER BY sort_order ASC, id ASC`,
    [presetId]
  );
  const earlier = new Map<string, (string | null)[]>();
  for (const row of previous.rows) {
    const key = String(row.exercise_id).toLowerCase();
    const list = earlier.get(key) ?? [];
    list.push(row.machine_id ? String(row.machine_id) : null);
    earlier.set(key, list);
  }
  const resolved = exercises.map((exercise) => {
    const key = String(exercise.exercise_id).toLowerCase();
    const kept = earlier.get(key)?.shift() ?? null;
    return exercise.machine_id === undefined ? kept : exercise.machine_id;
  });
  await assertMachinesBelongToUser(
    client,
    ownerId,
    exercises.map((exercise, index) =>
      exercise.machine_id === undefined ? null : resolved[index]
    )
  );
  return resolved;
}

interface StoredSetTargets {
  pace: number | null;
  rpe: number | null;
}

/**
 * The pace and RPE targets the sets of each exercise had before a preset save,
 * one map per incoming exercise, by set number. The save replaces every set,
 * and apps from before the targets existed leave them out, so an omitted
 * target keeps the one the same set had: the n-th occurrence of an exercise
 * takes the n-th earlier exercise's sets. null clears it.
 */
async function loadStoredSetTargets(
  client: PoolClient,
  presetId: number | string,
  exercises: readonly { exercise_id: string }[]
): Promise<Map<number, StoredSetTargets>[]> {
  const previous = await client.query<{
    preset_exercise_id: string;
    exercise_id: string;
    set_number: number;
    target_pace: string | number | null;
    target_rpe: string | number | null;
  }>(
    `SELECT pe.id AS preset_exercise_id, pe.exercise_id, ps.set_number,
            ps.target_pace, ps.target_rpe
     FROM workout_preset_exercises pe
     JOIN workout_preset_exercise_sets ps
       ON ps.workout_preset_exercise_id = pe.id
     WHERE pe.workout_preset_id = $1
     ORDER BY pe.sort_order ASC, pe.id ASC`,
    [presetId]
  );
  const byExercise = new Map<string, Map<number, StoredSetTargets>>();
  const earlier = new Map<string, Map<number, StoredSetTargets>[]>();
  for (const row of previous.rows) {
    const id = String(row.preset_exercise_id);
    let sets = byExercise.get(id);
    if (!sets) {
      sets = new Map();
      byExercise.set(id, sets);
      const key = String(row.exercise_id).toLowerCase();
      earlier.set(key, [...(earlier.get(key) ?? []), sets]);
    }
    sets.set(row.set_number, {
      pace: row.target_pace === null ? null : Number(row.target_pace),
      rpe: row.target_rpe === null ? null : Number(row.target_rpe),
    });
  }
  return exercises.map(
    (exercise) =>
      earlier.get(String(exercise.exercise_id).toLowerCase())?.shift() ??
      new Map()
  );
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
  if (presetData.exercises !== undefined) {
    assertPresetExerciseBounds(presetData.exercises);
  }
  const client: PoolClient =
    existingClient ?? (await getClient(presetData.user_id));
  try {
    await client.query(
      existingClient ? 'SAVEPOINT create_workout_preset' : 'BEGIN'
    );
    const presetResult = await client.query<{ id: number }>(
      `INSERT INTO workout_presets (user_id, name, description, is_public, workout_format, time_cap_seconds)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, user_id, name, description, is_public, workout_format, time_cap_seconds`,
      [
        presetData.user_id,
        presetData.name,
        presetData.description,
        presetData.is_public,
        presetData.workout_format || 'standard',
        presetData.time_cap_seconds ?? null,
      ]
    );
    const newPreset = { ...presetResult.rows[0]!, isNew: true };
    await assertMachinesBelongToUser(
      client,
      presetData.user_id,
      (presetData.exercises ?? []).map((exercise) => exercise.machine_id)
    );
    if (presetData.exercises && presetData.exercises.length > 0) {
      for (const exercise of presetData.exercises) {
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
            failures_allowed,
            deload_percent,
            amrap_bonus_reps,
            amrap_bonus_multiplier,
            machine_id,
            rep_range_min,
            rep_step
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
          [
            newPreset.id,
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
            exercise.failures_allowed ?? null,
            exercise.deload_percent ?? null,
            exercise.amrap_bonus_reps ?? null,
            exercise.amrap_bonus_multiplier ?? null,
            exercise.machine_id ?? null,
            exercise.rep_range_min ?? null,
            exercise.rep_step ?? null,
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
            set.target_pace ?? null,
            set.target_rpe ?? null,
            set.rest_time,
            set.notes,
          ]);
          const setsQuery = format(
            'INSERT INTO workout_preset_exercise_sets (workout_preset_exercise_id, set_number, set_type, reps, weight, duration, distance, target_pace, target_rpe, rest_time, notes) VALUES %L',
            setsValues
          );
          await client.query(setsQuery);
        }
      }
    }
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
        wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.created_at, wp.updated_at,
        COALESCE(
          (SELECT json_agg(ex_data)
           FROM (
             SELECT
               wpe.id,
               wpe.exercise_id,
               wpe.image_url,
               wpe.sort_order,
               wpe.superset_group,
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
               wpe.rep_range_min,
               wpe.rep_step,
               -- Machine columns go through gym_machines' RLS, so a reader who
               -- can't see the machine (someone else's public preset) gets nulls.
               (SELECT gm.id FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine_id,
               (SELECT json_build_object('id', gm.id, 'kind', gm.kind, 'name', gm.name, 'label', gm.label, 'brand', gm.brand, 'notes', gm.notes, 'image_url', gm.image_url, 'plate_loaded', gm.plate_loaded, 'base_weight_kg', gm.base_weight_kg, 'weight_horns', gm.weight_horns, 'weight_stack', gm.weight_stack)
                  FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine,
               e.name as exercise_name,
               e.category as category,
               e.modality as modality,
               e.load_convention as load_convention,
               e.distance_unit as distance_unit,
               e.equipment as equipment,
               COALESCE(
                 (SELECT json_agg(set_data ORDER BY set_data.set_number)
                  FROM (
                    SELECT
                      wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.target_pace, wpes.target_rpe, wpes.rest_time, wpes.notes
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
         wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.created_at, wp.updated_at,
         COALESCE(
           (SELECT json_agg(ex_data)
            FROM (
              SELECT
                wpe.id,
                wpe.exercise_id,
                wpe.image_url,
                wpe.superset_group,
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
                wpe.rep_range_min,
                wpe.rep_step,
                -- Machine columns go through gym_machines' RLS, so a reader who
                -- can't see the machine (someone else's public preset) gets nulls.
                (SELECT gm.id FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine_id,
                (SELECT json_build_object('id', gm.id, 'kind', gm.kind, 'name', gm.name, 'label', gm.label, 'brand', gm.brand, 'notes', gm.notes, 'image_url', gm.image_url, 'plate_loaded', gm.plate_loaded, 'base_weight_kg', gm.base_weight_kg, 'weight_horns', gm.weight_horns, 'weight_stack', gm.weight_stack)
                   FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine,
                e.name as exercise_name,
                e.category as category,
                e.modality as modality,
                e.load_convention as load_convention,
                e.distance_unit as distance_unit,
                e.equipment as equipment,
                COALESCE(
                  (SELECT json_agg(set_data ORDER BY set_data.set_number)
                   FROM (
                     SELECT
                       wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.target_pace, wpes.target_rpe, wpes.rest_time, wpes.notes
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
         wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds, wp.created_at, wp.updated_at,
         COALESCE(
           (SELECT json_agg(ex_data)
            FROM (
              SELECT
                wpe.id,
                wpe.exercise_id,
                wpe.image_url,
                wpe.superset_group,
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
                wpe.rep_range_min,
                wpe.rep_step,
                -- Machine columns go through gym_machines' RLS, so a reader who
                -- can't see the machine (someone else's public preset) gets nulls.
                (SELECT gm.id FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine_id,
                (SELECT json_build_object('id', gm.id, 'kind', gm.kind, 'name', gm.name, 'label', gm.label, 'brand', gm.brand, 'notes', gm.notes, 'image_url', gm.image_url, 'plate_loaded', gm.plate_loaded, 'base_weight_kg', gm.base_weight_kg, 'weight_horns', gm.weight_horns, 'weight_stack', gm.weight_stack)
                   FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine,
                e.name as exercise_name,
                e.category as category,
                e.modality as modality,
                e.load_convention as load_convention,
                e.distance_unit as distance_unit,
                e.equipment as equipment,
                COALESCE(
                  (SELECT json_agg(set_data ORDER BY set_data.set_number)
                   FROM (
                     SELECT
                       wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.target_pace, wpes.target_rpe, wpes.rest_time, wpes.notes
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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  if (updateData.exercises !== undefined) {
    assertPresetExerciseBounds(updateData.exercises);
  }
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    // Serialize full-preset saves with prefill expansion, which holds this
    // lock while it recounts and reads a preset for one assignment-day. Fail
    // fast instead of pinning this connection for the whole generation run.
    await acquireWorkoutPresetTransactionLock(client, presetId);
    const result = await client.query(
      `UPDATE workout_presets SET
        name = COALESCE($1, name),
        description = COALESCE($2, description),
        is_public = COALESCE($3, is_public),
        workout_format = COALESCE($4, workout_format),
        time_cap_seconds = CASE WHEN $5::boolean THEN $6::integer ELSE time_cap_seconds END,
        updated_at = now()
       WHERE id = $7
       RETURNING id`,
      [
        updateData.name,
        updateData.description,
        updateData.is_public,
        updateData.workout_format,
        updateData.time_cap_seconds !== undefined,
        updateData.time_cap_seconds ?? null,
        presetId,
      ]
    );
    if (result.rows.length > 0 && updateData.exercises !== undefined) {
      const machineIds = await resolveUpdatedMachineIds(
        client,
        presetId,
        userId,
        updateData.exercises
      );
      const storedTargets = await loadStoredSetTargets(
        client,
        presetId,
        updateData.exercises
      );
      // Delete old exercises and sets (cascade will handle sets)
      await client.query(
        'DELETE FROM workout_preset_exercises WHERE workout_preset_id = $1',
        [presetId]
      );
      // Insert new exercises and sets
      if (updateData.exercises.length > 0) {
        for (const [index, exercise] of updateData.exercises.entries()) {
          const exerciseResult = await client.query(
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
              failures_allowed,
              deload_percent,
              amrap_bonus_reps,
              amrap_bonus_multiplier,
              machine_id,
              rep_range_min,
              rep_step
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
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
              exercise.failures_allowed ?? null,
              exercise.deload_percent ?? null,
              exercise.amrap_bonus_reps ?? null,
              exercise.amrap_bonus_multiplier ?? null,
              machineIds[index] ?? null,
              exercise.rep_range_min ?? null,
              exercise.rep_step ?? null,
            ]
          );
          const newExerciseId = exerciseResult.rows[0].id;
          if (exercise.sets && exercise.sets.length > 0) {
            await assertPresetExerciseSetWeights(
              client,
              exercise.exercise_id,
              exercise.sets
            );
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const setsValues = exercise.sets.map((set: any) => {
              // An omitted target is kept only when the sets are the ones that
              // were stored. After sets were added or removed, set numbers no
              // longer say which stored set is which, so none is carried over.
              const keepTargets =
                storedTargets[index]?.size === exercise.sets.length;
              const kept = keepTargets
                ? storedTargets[index]?.get(set.set_number)
                : undefined;
              return [
                newExerciseId,
                set.set_number,
                set.set_type,
                set.reps,
                set.weight,
                set.duration,
                set.distance,
                set.target_pace === undefined
                  ? (kept?.pace ?? null)
                  : set.target_pace,
                set.target_rpe === undefined
                  ? (kept?.rpe ?? null)
                  : set.target_rpe,
                set.rest_time,
                set.notes,
              ];
            });
            const setsQuery = format(
              'INSERT INTO workout_preset_exercise_sets (workout_preset_exercise_id, set_number, set_type, reps, weight, duration, distance, target_pace, target_rpe, rest_time, notes) VALUES %L',
              setsValues
            );
            await client.query(setsQuery);
          }
        }
      }
    }
    await client.query('COMMIT');
    // Refetch the updated preset to get the full nested structure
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
    // Serialize deletion with prefill expansion so a preset cannot disappear
    // between its set-budget snapshot and the generated session writes.
    await acquireWorkoutPresetTransactionLock(client, presetId);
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

async function getAccessibleWorkoutPresetIds(
  presetIds: ReadonlyArray<number | string>,
  userId: string
): Promise<string[]> {
  const ids = [...new Set(presetIds.map((id) => String(id)))];
  if (ids.length === 0) return [];
  const client = await getClient(userId); // RLS scopes visibility to the caller
  try {
    const result = await client.query(
      'SELECT id FROM workout_presets WHERE id = ANY($1::int[])',
      [ids]
    );
    return result.rows.map((row: { id: number | string }) => String(row.id));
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
  if (sets.length > EXERCISE_ENTRY_MAX_SETS) {
    throw new ValidationError(
      `sets must contain at most ${EXERCISE_ENTRY_MAX_SETS} items.`
    );
  }
  const client: PoolClient = existingClient ?? (await getClient(userId));
  try {
    await client.query(
      existingClient ? 'SAVEPOINT add_preset_exercise' : 'BEGIN'
    );
    // Serialize concurrent additions to the same preset so the exercise and
    // total-set limits cannot be exceeded by racing transactions.
    await acquireWorkoutPresetTransactionLock(client, workoutPresetId);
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
      const exerciseCountResult = await client.query<{ count: string }>(
        'SELECT COUNT(*) FROM workout_preset_exercises WHERE workout_preset_id = $1',
        [workoutPresetId]
      );
      if (
        parseInt(exerciseCountResult.rows[0]?.count ?? '0', 10) >=
        EXERCISE_SESSION_MAX_EXERCISES
      ) {
        throw new ValidationError(
          `exercises must contain at most ${EXERCISE_SESSION_MAX_EXERCISES} items.`
        );
      }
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
      const totalSetsResult = await client.query<{ count: string }>(
        `SELECT COUNT(*)
         FROM workout_preset_exercise_sets wpes
         JOIN workout_preset_exercises wpe
           ON wpe.id = wpes.workout_preset_exercise_id
         WHERE wpe.workout_preset_id = $1`,
        [workoutPresetId]
      );
      if (
        parseInt(totalSetsResult.rows[0]?.count ?? '0', 10) + sets.length >
        WORKOUT_PRESET_MAX_TOTAL_SETS
      ) {
        throw new ValidationError(
          `Workout preset may contain at most ${WORKOUT_PRESET_MAX_TOTAL_SETS} sets in all.`
        );
      }
      await assertPresetExerciseSetWeights(client, exerciseId, sets);
      const setsValues = sets.map((set) => [
        exercisePresetId,
        set.set_number,
        set.set_type,
        set.reps,
        set.weight,
        set.duration,
        set.distance,
        set.target_pace ?? null,
        set.target_rpe ?? null,
        set.rest_time,
        set.notes,
      ]);
      const setsQuery = format(
        'INSERT INTO workout_preset_exercise_sets (workout_preset_exercise_id, set_number, set_type, reps, weight, duration, distance, target_pace, target_rpe, rest_time, notes) VALUES %L',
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
        wp.id, wp.user_id, wp.name, wp.description, wp.is_public, wp.workout_format, wp.time_cap_seconds,
        COALESCE(
          (SELECT json_agg(ex_data)
           FROM (
             SELECT
               wpe.id,
               wpe.exercise_id,
               wpe.image_url,
               wpe.superset_group,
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
               wpe.rep_range_min,
               wpe.rep_step,
               -- Machine columns go through gym_machines' RLS, so a reader who
               -- can't see the machine (someone else's public preset) gets nulls.
               (SELECT gm.id FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine_id,
               (SELECT json_build_object('id', gm.id, 'kind', gm.kind, 'name', gm.name, 'label', gm.label, 'brand', gm.brand, 'notes', gm.notes, 'image_url', gm.image_url, 'plate_loaded', gm.plate_loaded, 'base_weight_kg', gm.base_weight_kg, 'weight_horns', gm.weight_horns, 'weight_stack', gm.weight_stack)
                  FROM gym_machines gm WHERE gm.id = wpe.machine_id) AS machine,
               e.name as exercise_name,
               e.category as category,
               e.modality as modality,
               e.load_convention as load_convention,
               e.distance_unit as distance_unit,
               e.equipment as equipment,
               COALESCE(
                 (SELECT json_agg(set_data ORDER BY set_data.set_number)
                  FROM (
                    SELECT
                      wpes.id, wpes.set_number, wpes.set_type, wpes.reps, wpes.weight, wpes.duration, wpes.distance, wpes.target_pace, wpes.target_rpe, wpes.rest_time, wpes.notes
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
export { getAccessibleWorkoutPresetIds };
export { searchWorkoutPresets };
export { getWorkoutPresetByName };
export { addExerciseToWorkoutPreset };
/**
 * The person's own presets as the source ids of their exercises, oldest first.
 * An exercise from another source reads as null.
 */
async function getOwnPresetSourceIds(
  userId: string,
  source: string
): Promise<{ id: number; sourceIds: (string | null)[] }[]> {
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT wp.id,
              array_agg(CASE WHEN e.source = $2 THEN e.source_id END) AS "sourceIds"
         FROM workout_presets wp
         JOIN workout_preset_exercises wpe ON wpe.workout_preset_id = wp.id
         LEFT JOIN exercises e ON e.id = wpe.exercise_id
        WHERE wp.user_id = $1
        GROUP BY wp.id
        ORDER BY wp.id`,
      [userId, source]
    );
    return result.rows;
  } finally {
    client.release();
  }
}

export default {
  getOwnPresetSourceIds,
  createWorkoutPreset,
  getWorkoutPresets,
  getWorkoutPresetById,
  updateWorkoutPreset,
  deleteWorkoutPreset,
  getWorkoutPresetOwnerId,
  getAccessibleWorkoutPresetIds,
  searchWorkoutPresets,
  getWorkoutPresetByName,
  addExerciseToWorkoutPreset,
};
