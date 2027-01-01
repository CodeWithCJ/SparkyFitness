import {
  linkMatchesForEquipment,
  DEFAULT_EXERCISE_LOAD_CONVENTION,
  deriveExerciseModality,
  type HealthActivityType,
  isExerciseDistanceUnit,
  isExerciseLoadConvention,
  isExerciseModality,
  isHealthActivityType,
  isMovementType,
  type MovementType,
  normalizeBodyweightPercentage,
  resolveExerciseModality,
  type ExerciseDistanceUnit,
} from '@workspace/shared';
import { exerciseLockKey } from '../utils/exerciseLockKey.js';
import type { PoolClient } from 'pg';

import { getClient, getSystemClient } from '../db/poolManager.js';
import { withClient } from '../db/clientScope.js';
import { getDeletionImpactFamilyUsers } from './familyAccessRepository.js';
import { log } from '../config/logging.js';
import {
  clearCalorieLinksOfEntriesWithClient,
  lockCalorieLinkParticipantsWithClient,
} from '../services/exerciseCalorieLinkService.js';
import {
  buildSqlSearch,
  buildSqlRelevanceOrder,
} from '../utils/dbSearchHelper.js';
import {
  parseJsonArrayField,
  normalizeToStringArray,
} from '../utils/exerciseJsonFields.js';
import { emptyMuscleColumnSql } from '../utils/muscleColumnSql.js';

/** A value the exercise list queries pass to `pg`. */
type QueryParam = string | number | boolean | string[] | null | undefined;

/**
 * The exercise list equipment filter: an exercise matches when one of its
 * tags is one of `values`, or when the person linked it to a bar or
 * plate-loaded machine that counts as one of them (an exercise linked to a
 * safety squat bar is found under Barbell). Links are read for `userId` and
 * are owner-only under RLS, so someone acting for the account matches by tags
 * alone. Which bar kinds count comes from the shared
 * `linkMatchesForEquipment`, passed in as parameters.
 */
function equipmentFilterSql(
  values: readonly string[],
  userId: string | null | undefined,
  firstParam: number
): { clause: string; params: QueryParam[] } {
  const { barKinds, machine } = linkMatchesForEquipment(values);
  const kindsParam = firstParam + 1;
  const machineParam = kindsParam + 1;
  const userParam = machineParam + 1;
  return {
    clause: `(equipment::jsonb ?| $${firstParam}::text[]
      OR EXISTS (
        SELECT 1 FROM exercise_equipment_links l
        LEFT JOIN plate_bars b ON b.user_id = l.user_id AND b.id = l.bar_id
        LEFT JOIN gym_machines m ON m.id = l.gym_machine_id
        WHERE l.exercise_id = exercises.id
          AND l.user_id = $${userParam}::uuid
          AND (b.kind = ANY($${kindsParam}::text[])
               OR ($${machineParam}::boolean AND m.plate_loaded))
      ))`,
    params: [[...values], barKinds, machine, userId ?? null],
  };
}

// The AI search takes 20 names and looks up two spellings of each.
const MAX_EQUIPMENT_FILTER_VALUES = 40;

function normalizeEquipmentFilter(
  filter: string[] | null | undefined
): string[] {
  if (!Array.isArray(filter) || filter.length === 0) return [];
  // Equipment names are stored verbatim on custom exercises; keep the bound
  // values unchanged so filtering by the same name still matches them.
  return filter
    .slice(0, MAX_EQUIPMENT_FILTER_VALUES)
    .filter((value): value is string => typeof value === 'string')
    .filter((value) => value.length > 0);
}
/**
 * How a request's `health_activity_type` (#1750) is written. Omitted keeps the
 * stored value; null, '' or 'automatic' clears it back to Automatic; a known
 * key sets it. An unknown key is treated as omitted, like an unknown modality,
 * so an arbitrary client string cannot reach the CHECK constraint as a 500.
 */
function healthActivityTypeWrite(value: unknown): {
  provided: boolean;
  value: HealthActivityType | null;
} {
  if (value === undefined) return { provided: false, value: null };
  if (value === null || value === '' || value === 'automatic') {
    return { provided: true, value: null };
  }
  return isHealthActivityType(value)
    ? { provided: true, value }
    : { provided: false, value: null };
}
/** `movement_type`, written like `healthActivityTypeWrite`. */
function movementTypeWrite(value: unknown): {
  provided: boolean;
  value: MovementType | null;
} {
  if (value === null || value === '') return { provided: true, value: null };
  return isMovementType(value)
    ? { provided: true, value }
    : { provided: false, value: null };
}

/**
 * How a request's `distance_unit` (#4307) is written, like
 * `healthActivityTypeWrite`: omitted or unknown keeps the stored value; null
 * or '' clears it back to the account's unit.
 */
function distanceUnitWrite(value: unknown): {
  provided: boolean;
  value: ExerciseDistanceUnit | null;
} {
  if (value === null || value === '') return { provided: true, value: null };
  return isExerciseDistanceUnit(value)
    ? { provided: true, value }
    : { provided: false, value: null };
}
async function getExerciseById(
  id: string,
  userId: string,
  existingClient?: PoolClient
) {
  const client: PoolClient = existingClient ?? (await getClient(userId));
  try {
    const result = await client.query(
      `SELECT id, source, source_id, name, force, level, mechanic, equipment,
              primary_muscles, secondary_muscles, instructions, category, images,
              calories_per_hour, description, user_id, is_custom, shared_with_public,
              modality, health_activity_type, movement_type, load_convention, distance_unit, created_at, updated_at
       FROM exercises WHERE id = $1`,
      [id]
    );
    const exercise = result.rows[0];
    if (exercise && exercise.images) {
      try {
        exercise.images = JSON.parse(exercise.images);
      } catch (e) {
        log('error', `Error parsing images for exercise ${exercise.id}:`, e);
        exercise.images = []; // Default to empty array on parse error
      }
    }
    return exercise;
  } finally {
    if (!existingClient) client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseOwnerId(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const exerciseResult = await client.query(
      'SELECT user_id FROM exercises WHERE id = $1',
      [id]
    );
    return exerciseResult.rows[0]?.user_id;
  } finally {
    client.release();
  }
}
/** Reuses the user's own active-calorie exercise, independently of library sharing. */
async function getOrCreateActiveCaloriesExercise(
  userId: string,
  source = 'Health Data'
) {
  const exerciseName = 'Active Calories';
  const findSql =
    'SELECT id FROM exercises WHERE name = $1 AND user_id = $2 ORDER BY created_at, id LIMIT 1';
  const client = await getClient(userId);
  let exercise;
  try {
    const result = await client.query(findSql, [exerciseName, userId]);
    exercise = result.rows[0];
  } catch (error) {
    log('error', 'Error fetching active calories exercise:', error);
    throw new Error(
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      `Failed to retrieve active calories exercise: ${error.message}`,
      { cause: error }
    );
  } finally {
    client.release();
  }
  if (!exercise) {
    const insertClient = await getClient(userId);
    try {
      await insertClient.query('BEGIN');
      // Two first imports for one user (two devices, or a retry served by
      // another instance) would otherwise both miss and both insert. There is
      // no unique key to conflict on: exercise names are not unique per user,
      // and the source differs between importers.
      await insertClient.query(
        "SELECT pg_advisory_xact_lock(hashtext('active-calories-exercise:' || $1))",
        [userId]
      );
      const existing = await insertClient.query(findSql, [
        exerciseName,
        userId,
      ]);
      exercise = existing.rows[0];
      if (!exercise) {
        log(
          'info',
          `Creating default exercise: ${exerciseName} for user ${userId}`
        );
        const result = await insertClient.query(
          `INSERT INTO exercises (user_id, name, category, calories_per_hour, description, is_custom, shared_with_public, source, modality)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [
            userId,
            exerciseName,
            'Cardio',
            600,
            'Automatically logged active calories from a health tracking shortcut.',
            true,
            false,
            source,
            deriveExerciseModality('Cardio'),
          ]
        );
        exercise = result.rows[0];
      }
      await insertClient.query('COMMIT');
    } catch (createError) {
      await insertClient.query('ROLLBACK').catch(() => {});
      log('error', 'Error creating active calories exercise:', createError);
      throw new Error(
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        `Failed to create active calories exercise: ${createError.message}`,
        { cause: createError }
      );
    } finally {
      insertClient.release();
    }
  }
  return exercise.id;
}
async function getExercisesWithPagination(
  targetUserId: string | null | undefined,
  searchTerm: string | null | undefined,
  categoryFilter: string | null | undefined,
  ownershipFilter: string | null | undefined,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined,
  limit: number,
  offset: number
) {
  const client = await getClient(targetUserId);
  try {
    const whereClauses = ['is_quick_exercise = FALSE'];
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('name', searchTerm, 1);
    whereClauses.push(...searchClauses);
    const queryParams: QueryParam[] = [...searchParams];
    let paramIndex = nextParamIndex;

    if (categoryFilter && categoryFilter !== 'all') {
      whereClauses.push(
        `LOWER(BTRIM(category)) = LOWER(BTRIM($${paramIndex}))`
      );
      queryParams.push(categoryFilter);
      paramIndex++;
    }
    // Handle ownership/source filtering
    if (ownershipFilter === 'mine') {
      whereClauses.push(`user_id = $${paramIndex}`);
      queryParams.push(targetUserId);
      paramIndex++;
    } else if (ownershipFilter === 'family') {
      whereClauses.push(
        `user_id IS NOT NULL AND user_id != $${paramIndex} AND shared_with_public = FALSE`
      );
      queryParams.push(targetUserId);
      paramIndex++;
    } else if (ownershipFilter === 'public') {
      whereClauses.push('shared_with_public = TRUE');
    } else if (ownershipFilter === 'system') {
      whereClauses.push('user_id IS NULL');
    }
    const normalizedEquipment = normalizeEquipmentFilter(equipmentFilter);
    if (normalizedEquipment.length > 0) {
      const equipment = equipmentFilterSql(
        normalizedEquipment,
        targetUserId,
        paramIndex
      );
      whereClauses.push(equipment.clause);
      queryParams.push(...equipment.params);
      paramIndex += equipment.params.length;
    }
    if (muscleGroupFilter && muscleGroupFilter.length > 0) {
      whereClauses.push(
        `(primary_muscles::jsonb ?| ARRAY[${muscleGroupFilter.map((_, i) => `$${paramIndex + i}`).join(',')}] OR secondary_muscles::jsonb ?| ARRAY[${muscleGroupFilter.map((_, i) => `$${paramIndex + i}`).join(',')}])`
      );
      queryParams.push(...muscleGroupFilter);
      paramIndex += muscleGroupFilter.length;
    }
    let orderClause = 'name ASC';
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (searchTerm) {
      const relevance = buildSqlRelevanceOrder(
        'name',
        'name',
        searchTerm,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderClause = `${relevance.orderClause}, name ASC`;
    }
    const query = `
      SELECT id, source, source_id, name, force, level, mechanic, equipment,
             primary_muscles, secondary_muscles, instructions, category, images,
             calories_per_hour, description, user_id, is_custom, shared_with_public,
             modality, health_activity_type, movement_type, load_convention, distance_unit, created_at, updated_at
      FROM exercises
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY ${orderClause}
      LIMIT $${selectParamIndex} OFFSET $${selectParamIndex + 1}
    `;
    selectQueryParams.push(limit, offset);
    const result = await client.query(query, selectQueryParams);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return result.rows.map((row: any) => {
      if (row.images) {
        try {
          row.images = JSON.parse(row.images);
        } catch (e) {
          log('error', `Error parsing images for exercise ${row.id}:`, e);
          row.images = [];
        }
      }
      return row;
    });
  } finally {
    client.release();
  }
}
async function countExercises(
  targetUserId: string | null | undefined,
  searchTerm: string | null | undefined,
  categoryFilter: string | null | undefined,
  ownershipFilter: string | null | undefined,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined
) {
  const client = await getClient(targetUserId);
  try {
    const whereClauses = ['is_quick_exercise = FALSE'];
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('name', searchTerm, 1);
    whereClauses.push(...searchClauses);
    const queryParams: QueryParam[] = [...searchParams];
    let paramIndex = nextParamIndex;
    if (categoryFilter && categoryFilter !== 'all') {
      whereClauses.push(
        `LOWER(BTRIM(category)) = LOWER(BTRIM($${paramIndex}))`
      );
      queryParams.push(categoryFilter);
      paramIndex++;
    }
    // Handle ownership/source filtering
    if (ownershipFilter === 'mine') {
      whereClauses.push(`user_id = $${paramIndex}`);
      queryParams.push(targetUserId);
      paramIndex++;
    } else if (ownershipFilter === 'family') {
      whereClauses.push(
        `user_id IS NOT NULL AND user_id != $${paramIndex} AND shared_with_public = FALSE`
      );
      queryParams.push(targetUserId);
      paramIndex++;
    } else if (ownershipFilter === 'public') {
      whereClauses.push('shared_with_public = TRUE');
    } else if (ownershipFilter === 'system') {
      whereClauses.push('user_id IS NULL');
    }
    const normalizedEquipment = normalizeEquipmentFilter(equipmentFilter);
    if (normalizedEquipment.length > 0) {
      const equipment = equipmentFilterSql(
        normalizedEquipment,
        targetUserId,
        paramIndex
      );
      whereClauses.push(equipment.clause);
      queryParams.push(...equipment.params);
      paramIndex += equipment.params.length;
    }
    if (muscleGroupFilter && muscleGroupFilter.length > 0) {
      whereClauses.push(
        `(primary_muscles::jsonb ?| ARRAY[${muscleGroupFilter.map((_, i) => `$${paramIndex + i}`).join(',')}] OR secondary_muscles::jsonb ?| ARRAY[${muscleGroupFilter.map((_, i) => `$${paramIndex + i}`).join(',')}])`
      );
      queryParams.push(...muscleGroupFilter);
      paramIndex += muscleGroupFilter.length;
    }
    const countQuery = `
      SELECT COUNT(*)
      FROM exercises
      WHERE ${whereClauses.join(' AND ')}
    `;
    const result = await client.query(countQuery, queryParams);
    return parseInt(result.rows[0].count, 10);
  } finally {
    client.release();
  }
}
async function getDistinctEquipment() {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      "SELECT equipment FROM exercises WHERE equipment IS NOT NULL AND equipment <> '[]' AND equipment <> ''"
    );
    const equipmentSet = new Set();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    result.rows.forEach((row: any) => {
      try {
        const equipmentList = JSON.parse(row.equipment);
        if (Array.isArray(equipmentList)) {
          equipmentList.forEach((item) => equipmentSet.add(item));
        }
      } catch {
        // Fallback for non-JSON string
        const equipment = row.equipment.replace(/[[\]'"`]/g, '');
        const equipmentList = equipment
          .split(',')
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((item: any) => item.trim())
          .filter(Boolean);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        equipmentList.forEach((item: any) => equipmentSet.add(item));
      }
    });
    return Array.from(equipmentSet).sort();
  } catch (error) {
    log('error', 'Error fetching distinct equipment:', error);
    return [];
  } finally {
    client.release();
  }
}
async function getDistinctMuscleGroups() {
  const client = await getSystemClient();
  try {
    const result = await client.query(
      "SELECT primary_muscles, secondary_muscles FROM exercises WHERE (primary_muscles IS NOT NULL AND primary_muscles <> '[]' AND primary_muscles <> '') OR (secondary_muscles IS NOT NULL AND secondary_muscles <> '[]' AND secondary_muscles <> '')"
    );
    const muscleGroupSet = new Set();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    result.rows.forEach((row: any) => {
      ['primary_muscles', 'secondary_muscles'].forEach((field) => {
        if (row[field]) {
          try {
            const muscleList = JSON.parse(row[field]);
            if (Array.isArray(muscleList)) {
              muscleList.forEach((item) => muscleGroupSet.add(item));
            }
          } catch {
            // Fallback for non-JSON string
            const muscles = row[field].replace(/[[\]'"`]/g, '');
            const muscleList = muscles
              .split(',')
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              .map((item: any) => item.trim())
              .filter(Boolean);
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            muscleList.forEach((item: any) => muscleGroupSet.add(item));
          }
        }
      });
    });
    return Array.from(muscleGroupSet).sort();
  } catch (error) {
    log('error', 'Error fetching distinct muscle groups:', error);
    return [];
  } finally {
    client.release();
  }
}
async function searchExercises(
  name: string | null | undefined,
  userId: string | null | undefined,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined
) {
  const client = await getClient(userId);
  try {
    const whereClauses = ['is_quick_exercise = FALSE'];
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('name', name, 1);
    whereClauses.push(...searchClauses);
    const queryParams: QueryParam[] = [...searchParams];
    let paramIndex = nextParamIndex;
    const normalizedEquipment = normalizeEquipmentFilter(equipmentFilter);
    if (normalizedEquipment.length > 0) {
      const equipment = equipmentFilterSql(
        normalizedEquipment,
        userId,
        paramIndex
      );
      whereClauses.push(equipment.clause);
      queryParams.push(...equipment.params);
      paramIndex += equipment.params.length;
    }
    if (muscleGroupFilter && muscleGroupFilter.length > 0) {
      const primaryMusclesPlaceholders = muscleGroupFilter
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((_: any, i: any) => `$${paramIndex + i}`)
        .join(',');
      const secondaryMusclesPlaceholders = muscleGroupFilter

        .map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (_: any, i: any) => `$${paramIndex + muscleGroupFilter.length + i}`
        )
        .join(',');
      whereClauses.push(
        `(primary_muscles::jsonb ?| ARRAY[${primaryMusclesPlaceholders}] OR secondary_muscles::jsonb ?| ARRAY[${secondaryMusclesPlaceholders}])`
      );
      queryParams.push(...muscleGroupFilter);
      queryParams.push(...muscleGroupFilter); // Push twice for primary and secondary muscles
      paramIndex += muscleGroupFilter.length * 2;
    }
    let orderClause = 'name ASC';
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (name) {
      const relevance = buildSqlRelevanceOrder(
        'name',
        'name',
        name,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderClause = `${relevance.orderClause}, name ASC`;
    }
    const finalQuery = `
      SELECT id, source, source_id, name, force, level, mechanic, equipment,
              primary_muscles, secondary_muscles, instructions, category, images,
              calories_per_hour, description, user_id, is_custom, shared_with_public,
              modality, health_activity_type, movement_type, load_convention, distance_unit
       FROM exercises
       WHERE ${whereClauses.join(' AND ')}
       ORDER BY ${orderClause}
       LIMIT 50`;
    const result = await client.query(finalQuery, selectQueryParams);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return result.rows.map((row: any) => {
      row.equipment = parseJsonArrayField(
        row.equipment,
        `equipment for exercise ${row.id}`
      );
      row.primary_muscles = parseJsonArrayField(
        row.primary_muscles,
        `primary_muscles for exercise ${row.id}`
      );
      row.secondary_muscles = parseJsonArrayField(
        row.secondary_muscles,
        `secondary_muscles for exercise ${row.id}`
      );
      row.instructions = parseJsonArrayField(
        row.instructions,
        `instructions for exercise ${row.id}`
      );
      row.images = parseJsonArrayField(
        row.images,
        `images for exercise ${row.id}`
      );
      return row;
    });
  } finally {
    client.release();
  }
}
async function searchExercisesPaginated(
  name: string | null | undefined,
  userId: string | null | undefined,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined,
  limit: number,
  offset: number
) {
  const client = await getClient(userId);
  try {
    const whereClauses = ['is_quick_exercise = FALSE'];
    const {
      whereClauses: searchClauses,
      queryParams: searchParams,
      nextParamIndex,
    } = buildSqlSearch('name', name, 1);
    whereClauses.push(...searchClauses);
    const queryParams: QueryParam[] = [...searchParams];
    let paramIndex = nextParamIndex;
    const normalizedEquipment = normalizeEquipmentFilter(equipmentFilter);
    if (normalizedEquipment.length > 0) {
      const equipment = equipmentFilterSql(
        normalizedEquipment,
        userId,
        paramIndex
      );
      whereClauses.push(equipment.clause);
      queryParams.push(...equipment.params);
      paramIndex += equipment.params.length;
    }
    if (muscleGroupFilter && muscleGroupFilter.length > 0) {
      const primaryMusclesPlaceholders = muscleGroupFilter
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((_: any, i: any) => `$${paramIndex + i}`)
        .join(',');
      const secondaryMusclesPlaceholders = muscleGroupFilter
        .map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (_: any, i: any) => `$${paramIndex + muscleGroupFilter.length + i}`
        )
        .join(',');
      whereClauses.push(
        `(primary_muscles::jsonb ?| ARRAY[${primaryMusclesPlaceholders}] OR secondary_muscles::jsonb ?| ARRAY[${secondaryMusclesPlaceholders}])`
      );
      queryParams.push(...muscleGroupFilter);
      queryParams.push(...muscleGroupFilter);
      paramIndex += muscleGroupFilter.length * 2;
    }
    const whereSql = whereClauses.join(' AND ');
    const countResult = await client.query(
      `SELECT COUNT(*)::int AS count FROM exercises WHERE ${whereSql}`,
      queryParams
    );
    const totalCount = countResult.rows[0]?.count ?? 0;
    let orderClause = 'name ASC';
    const selectQueryParams = [...queryParams];
    let selectParamIndex = paramIndex;
    if (name) {
      const relevance = buildSqlRelevanceOrder(
        'name',
        'name',
        name,
        selectParamIndex
      );
      selectQueryParams.push(...relevance.queryParams);
      selectParamIndex = relevance.nextParamIndex;
      orderClause = `${relevance.orderClause}, name ASC`;
    }
    const limitParamIndex = selectParamIndex;
    const offsetParamIndex = selectParamIndex + 1;
    const finalQuery = `
      SELECT id, source, source_id, name, force, level, mechanic, equipment,
              primary_muscles, secondary_muscles, instructions, category, images,
              calories_per_hour, description, user_id, is_custom, shared_with_public,
              modality, health_activity_type, movement_type, load_convention, distance_unit
       FROM exercises
       WHERE ${whereSql}
       ORDER BY ${orderClause}
       LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}`;
    const result = await client.query(finalQuery, [
      ...selectQueryParams,
      limit,
      offset,
    ]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const exercises = result.rows.map((row: any) => {
      row.equipment = parseJsonArrayField(
        row.equipment,
        `equipment for exercise ${row.id}`
      );
      row.primary_muscles = parseJsonArrayField(
        row.primary_muscles,
        `primary_muscles for exercise ${row.id}`
      );
      row.secondary_muscles = parseJsonArrayField(
        row.secondary_muscles,
        `secondary_muscles for exercise ${row.id}`
      );
      row.instructions = parseJsonArrayField(
        row.instructions,
        `instructions for exercise ${row.id}`
      );
      row.images = parseJsonArrayField(
        row.images,
        `images for exercise ${row.id}`
      );
      return row;
    });
    return { exercises, totalCount };
  } finally {
    client.release();
  }
}
/**
 * What createExercise and updateExercise read from their callers (routes,
 * CSV and provider imports, AI tools). The JSON-array columns accept a
 * string or an array; both writers normalise them right before encoding.
 */
interface ExerciseWriteData {
  // Strava's processor still annotates its (uuid) user id as a number.
  user_id?: string | number | null;
  source?: string | null;
  id?: string;
  source_id?: string | number | null;
  name?: string;
  force?: string | null;
  level?: string | null;
  mechanic?: string | null;
  equipment?: unknown;
  primary_muscles?: unknown;
  secondary_muscles?: unknown;
  instructions?: unknown;
  images?: unknown;
  category?: string | null;
  calories_per_hour?: number | null;
  description?: string | null;
  is_custom?: boolean | null;
  shared_with_public?: boolean | null;
  is_quick_exercise?: unknown;
  modality?: string | null;
  health_activity_type?: unknown;
  /** One of `MOVEMENT_TYPES`; null or '' is Automatic. */
  movement_type?: unknown;
  /** Validated with `isExerciseLoadConvention`; anything else keeps the default. */
  load_convention?: unknown;
  /** Percentage of body weight moved for bodyweight_reps exercises (default 100). */
  bodyweight_percentage?: unknown;
  /** Own distance unit (km, miles, m); null follows the account. */
  distance_unit?: unknown;
}

async function createExercise(
  exerciseData: ExerciseWriteData,
  existingClient?: PoolClient
) {
  const client: PoolClient =
    existingClient ?? (await getClient(exerciseData.user_id));
  try {
    log(
      'debug',
      `[exerciseRepository] createExercise - incoming exerciseData: ${JSON.stringify(exerciseData)}`
    );
    const result = await client.query(
      `INSERT INTO exercises (
        source, source_id, name, force, level, mechanic, equipment,
        primary_muscles, secondary_muscles, instructions, category, images,
        calories_per_hour, description, is_custom, user_id, shared_with_public,
        modality, health_activity_type, load_convention, bodyweight_percentage, distance_unit, movement_type, created_at, updated_at
      )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, now(), now())
       RETURNING *`,
      [
        exerciseData.source,
        exerciseData.source_id,
        exerciseData.name,
        exerciseData.force,
        exerciseData.level,
        exerciseData.mechanic,
        // normalizeToStringArray is applied here, right before encoding,
        // so every write path (route JSON body, CSV import, external
        // provider import) lands on the same JSON-array-of-strings shape
        // regardless of whether the caller already normalized it.
        exerciseData.equipment
          ? JSON.stringify(normalizeToStringArray(exerciseData.equipment))
          : null,
        exerciseData.primary_muscles
          ? JSON.stringify(normalizeToStringArray(exerciseData.primary_muscles))
          : null,
        exerciseData.secondary_muscles
          ? JSON.stringify(
              normalizeToStringArray(exerciseData.secondary_muscles)
            )
          : null,
        exerciseData.instructions
          ? JSON.stringify(normalizeToStringArray(exerciseData.instructions))
          : null,
        exerciseData.category,
        exerciseData.images
          ? JSON.stringify(normalizeToStringArray(exerciseData.images))
          : null,
        exerciseData.calories_per_hour || 0, // Ensure calories_per_hour is a number, default to 0
        exerciseData.description,
        exerciseData.is_custom,
        exerciseData.user_id,
        exerciseData.shared_with_public,
        // Sanitized here rather than at the route so an arbitrary client string
        // cannot reach the CHECK constraint as a 500.
        resolveExerciseModality(
          exerciseData.modality,
          exerciseData.category,
          normalizeToStringArray(exerciseData.equipment)
        ),
        healthActivityTypeWrite(exerciseData.health_activity_type).value,
        // An omitted or unrecognized value keeps today's behaviour (total).
        isExerciseLoadConvention(exerciseData.load_convention)
          ? exerciseData.load_convention
          : DEFAULT_EXERCISE_LOAD_CONVENTION,
        normalizeBodyweightPercentage(
          exerciseData.bodyweight_percentage as
            string | number | null | undefined
        ),
        distanceUnitWrite(exerciseData.distance_unit).value,
        movementTypeWrite(exerciseData.movement_type).value,
      ]
    );
    return result.rows[0];
  } finally {
    if (!existingClient) client.release();
  }
}

interface FilledMuscles {
  primary_muscles: unknown;
  secondary_muscles: unknown;
}

/**
 * Give an owned exercise muscles only while its primary muscles are still
 * empty, filling secondary muscles only if those are empty too. Emptiness is
 * tested in the same statement as the write, so a muscle edit saved after
 * the caller read the row, or an earlier fill in the same sync, is never
 * overwritten. Returns the stored primary and secondary muscles when the row
 * was changed, or null if no write was made.
 */
async function fillEmptyMuscles(
  userId: string,
  exerciseId: string,
  primary: readonly string[],
  secondary: readonly string[]
): Promise<FilledMuscles | null> {
  if (primary.length === 0) return null;
  const client: PoolClient = await getClient(userId);
  try {
    const result = await client.query<FilledMuscles>(
      `UPDATE exercises SET
         primary_muscles = $1,
         secondary_muscles = CASE WHEN ${emptyMuscleColumnSql('secondary_muscles')}
           THEN $2 ELSE secondary_muscles END,
         updated_at = NOW()
       WHERE id = $3 AND user_id = $4
         AND ${emptyMuscleColumnSql('primary_muscles')}
       RETURNING primary_muscles, secondary_muscles`,
      [JSON.stringify(primary), JSON.stringify(secondary), exerciseId, userId]
    );
    return result.rows[0] ?? null;
  } finally {
    client.release();
  }
}

async function updateExercise(
  id: string,
  userId: string,
  updateData: ExerciseWriteData
) {
  const client = await getClient(userId);
  const healthActivityTypeUpdate = healthActivityTypeWrite(
    updateData.health_activity_type
  );
  const distanceUnitUpdate = distanceUnitWrite(updateData.distance_unit);
  const movementTypeUpdate = movementTypeWrite(updateData.movement_type);
  const loadConvention = isExerciseLoadConvention(updateData.load_convention)
    ? updateData.load_convention
    : null;
  const rawPct = updateData.bodyweight_percentage;
  const bodyweightPercentage =
    rawPct !== undefined &&
    rawPct !== null &&
    Number.isFinite(Number(rawPct)) &&
    Number(rawPct) > 0 &&
    Number(rawPct) <= 200
      ? normalizeBodyweightPercentage(rawPct as number)
      : null;
  const needsEntrySync = Boolean(
    loadConvention || bodyweightPercentage !== null
  );
  try {
    // The exercise and its entries' copy of the setting change together.
    if (needsEntrySync) {
      await client.query('BEGIN');
      // Exclusive against the shared lock entry creation takes, so an entry
      // being logged for this exercise either sees the new setting or is
      // updated with the rest of them. A lock on a key, not on the row: a
      // person logging a shared exercise can read it but not update it.
      await client.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
        [exerciseLockKey(id)]
      );
    }
    const result = await client.query(
      `UPDATE exercises SET
        name = COALESCE($1, name),
        category = COALESCE($2, category),
        calories_per_hour = COALESCE($3, calories_per_hour),
        description = COALESCE($4, description),
        is_custom = COALESCE($5, is_custom),
        shared_with_public = COALESCE($6, shared_with_public),
        force = COALESCE($7, force),
        level = COALESCE($8, level),
        mechanic = COALESCE($9, mechanic),
        equipment = COALESCE($10, equipment),
        primary_muscles = COALESCE($11, primary_muscles),
        secondary_muscles = COALESCE($12, secondary_muscles),
        instructions = COALESCE($13, instructions),
        images = COALESCE($14, images),
        is_quick_exercise = COALESCE($15, is_quick_exercise),
        modality = COALESCE($16, modality),
        source_id = COALESCE($17, source_id),
        health_activity_type = CASE WHEN $18::boolean THEN $19::text ELSE health_activity_type END,
        load_convention = COALESCE($20, load_convention),
        bodyweight_percentage = COALESCE($21, bodyweight_percentage),
        distance_unit = CASE WHEN $22::boolean THEN $23::text ELSE distance_unit END,
        movement_type = CASE WHEN $24::boolean THEN $25::text ELSE movement_type END,
        updated_at = now()
      WHERE id = $26
      RETURNING *`,
      [
        updateData.name,
        updateData.category,
        updateData.calories_per_hour,
        updateData.description,
        updateData.is_custom,
        updateData.shared_with_public,
        updateData.force,
        updateData.level,
        updateData.mechanic,
        // See createExercise: normalize right before encoding so this
        // chokepoint holds the invariant regardless of caller.
        updateData.equipment
          ? JSON.stringify(normalizeToStringArray(updateData.equipment))
          : null,
        updateData.primary_muscles
          ? JSON.stringify(normalizeToStringArray(updateData.primary_muscles))
          : null,
        updateData.secondary_muscles
          ? JSON.stringify(normalizeToStringArray(updateData.secondary_muscles))
          : null,
        updateData.instructions
          ? JSON.stringify(normalizeToStringArray(updateData.instructions))
          : null,
        updateData.images
          ? JSON.stringify(normalizeToStringArray(updateData.images))
          : null,
        typeof updateData.is_quick_exercise === 'boolean'
          ? updateData.is_quick_exercise
          : null,
        // Modality is authoritative once set: an omitted or unrecognized value
        // preserves it, and editing `category` alone never re-derives it.
        isExerciseModality(updateData.modality) ? updateData.modality : null,
        typeof updateData.source_id === 'string' ? updateData.source_id : null,
        healthActivityTypeUpdate.provided,
        healthActivityTypeUpdate.value,
        // Like modality, an omitted or unrecognized value preserves the stored one.
        loadConvention,
        bodyweightPercentage,
        distanceUnitUpdate.provided,
        distanceUnitUpdate.value,
        movementTypeUpdate.provided,
        movementTypeUpdate.value,
        id,
      ]
    );
    // The entries carry a copy of the setting, so the history the person has
    // logged for this exercise follows it. Only the editing person's own
    // entries: a delegate with diary access may hold entries of someone else's
    // for the same shared exercise, and those keep their own setting.
    if (loadConvention && result.rows[0]) {
      await client.query(
        'UPDATE exercise_entries SET load_convention = $1 WHERE exercise_id = $2 AND user_id = $3 AND load_convention <> $1',
        [loadConvention, id, userId]
      );
    }
    if (bodyweightPercentage !== null && result.rows[0]) {
      await client.query(
        'UPDATE exercise_entries SET bodyweight_percentage = $1 WHERE exercise_id = $2 AND user_id = $3 AND bodyweight_percentage IS DISTINCT FROM $1',
        [bodyweightPercentage, id, userId]
      );
    }
    if (needsEntrySync) await client.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    if (needsEntrySync) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function deleteExercise(id: any, userId: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      'DELETE FROM exercises WHERE id = $1 RETURNING id',
      [id]
    );
    return result.rowCount > 0;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getRecentExercises(userId: any, limit: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        e.id, e.source, e.source_id, e.name, e.force, e.level, e.mechanic, e.equipment,
        e.primary_muscles, e.secondary_muscles, e.instructions, e.category, e.images,
        e.calories_per_hour, e.description, e.user_id, e.is_custom, e.shared_with_public,
        e.modality, e.health_activity_type, e.movement_type, e.load_convention, e.distance_unit, e.created_at, e.updated_at
      FROM exercise_entries ee
      JOIN exercises e ON ee.exercise_id = e.id
      WHERE ee.user_id = $1
        AND e.is_quick_exercise = FALSE
      GROUP BY e.id, e.source, e.source_id, e.name, e.force, e.level, e.mechanic, e.equipment,
               e.primary_muscles, e.secondary_muscles, e.instructions, e.category, e.images,
               e.calories_per_hour, e.description, e.user_id, e.is_custom, e.shared_with_public,
               e.modality, e.health_activity_type, e.movement_type, e.load_convention, e.distance_unit, e.created_at, e.updated_at
      ORDER BY MAX(ee.entry_date) DESC, MAX(ee.created_at) DESC
      LIMIT $2`,
      [userId, limit]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return result.rows.map((row: any) => {
      row.equipment = parseJsonArrayField(
        row.equipment,
        `equipment for exercise ${row.id}`
      );
      row.primary_muscles = parseJsonArrayField(
        row.primary_muscles,
        `primary_muscles for exercise ${row.id}`
      );
      row.secondary_muscles = parseJsonArrayField(
        row.secondary_muscles,
        `secondary_muscles for exercise ${row.id}`
      );
      row.instructions = parseJsonArrayField(
        row.instructions,
        `instructions for exercise ${row.id}`
      );
      row.images = parseJsonArrayField(
        row.images,
        `images for exercise ${row.id}`
      );
      return row;
    });
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getTopExercises(userId: any, limit: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT
        e.id, e.source, e.source_id, e.name, e.force, e.level, e.mechanic, e.equipment,
        e.primary_muscles, e.secondary_muscles, e.instructions, e.category, e.images,
        e.calories_per_hour, e.description, e.user_id, e.is_custom, e.shared_with_public,
        e.modality, e.health_activity_type, e.movement_type, e.load_convention, e.distance_unit, e.created_at, e.updated_at,
        COUNT(ee.exercise_id) AS usage_count
      FROM exercise_entries ee
      JOIN exercises e ON ee.exercise_id = e.id
      WHERE ee.user_id = $1
        AND e.is_quick_exercise = FALSE
      GROUP BY e.id, e.source, e.source_id, e.name, e.force, e.level, e.mechanic, e.equipment,
               e.primary_muscles, e.secondary_muscles, e.instructions, e.category, e.images,
               e.calories_per_hour, e.description, e.user_id, e.is_custom, e.shared_with_public,
               e.modality, e.health_activity_type, e.movement_type, e.load_convention, e.distance_unit, e.created_at, e.updated_at
      ORDER BY usage_count DESC
      LIMIT $2`,
      [userId, limit]
    );
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return result.rows.map((row: any) => {
      row.equipment = parseJsonArrayField(
        row.equipment,
        `equipment for exercise ${row.id}`
      );
      row.primary_muscles = parseJsonArrayField(
        row.primary_muscles,
        `primary_muscles for exercise ${row.id}`
      );
      row.secondary_muscles = parseJsonArrayField(
        row.secondary_muscles,
        `secondary_muscles for exercise ${row.id}`
      );
      row.instructions = parseJsonArrayField(
        row.instructions,
        `instructions for exercise ${row.id}`
      );
      row.images = parseJsonArrayField(
        row.images,
        `images for exercise ${row.id}`
      );
      return row;
    });
  } finally {
    client.release();
  }
}
async function getExerciseBySourceAndSourceId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  source: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sourceId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any
) {
  // The user's own client: the row is theirs, and a system client would read
  // it with row-level security switched off for no reason.
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, source, source_id, name, force, level, mechanic, equipment,
              primary_muscles, secondary_muscles, instructions, category, images,
              calories_per_hour, description, user_id, is_custom, shared_with_public,
              modality, load_convention, distance_unit, created_at, updated_at
       FROM exercises WHERE source = $1 AND source_id = $2 AND user_id = $3`,
      [source, sourceId, userId]
    );
    const exercise = result.rows[0];
    if (exercise && exercise.images) {
      try {
        exercise.images = JSON.parse(exercise.images);
      } catch (e) {
        log('error', `Error parsing images for exercise ${exercise.id}:`, e);
        exercise.images = []; // Default to empty array on parse error
      }
    }
    return exercise;
  } finally {
    client.release();
  }
}

interface ExerciseReferences {
  guides?: string | number;
  entries: string;
  plans: string;
  presets: string;
}

async function otherExerciseReferences(exerciseId: string, userId: string) {
  const system: PoolClient = await getSystemClient();
  try {
    const {
      rows: [counts],
    } = await system.query<ExerciseReferences>(
      `SELECT
         (SELECT count(*) FROM exercise_entries WHERE exercise_id = $1 AND user_id != $2) AS entries,
         (SELECT count(*) FROM workout_plan_template_assignments a
            JOIN workout_plan_templates t ON a.template_id = t.id
            WHERE a.exercise_id = $1 AND t.user_id != $2) AS plans,
         (SELECT count(*) FROM workout_preset_exercises e
            JOIN workout_presets p ON e.workout_preset_id = p.id
            WHERE e.exercise_id = $1 AND p.user_id != $2) AS presets,
         (SELECT count(*) FROM exercise_movement_guides WHERE exercise_id = $1 AND user_id != $2) AS guides`,
      [exerciseId, userId]
    );
    return counts;
  } finally {
    system.release();
  }
}

async function getExerciseDeletionImpact(
  exerciseId: string,
  authenticatedUserId: string
) {
  const { own, isPubliclyShared, familySharedUsers } = await withClient(
    { targetUserId: authenticatedUserId },
    async (client) => {
      const {
        rows: [exercise],
      } = await client.query<{
        user_id: string | null;
        shared_with_public: boolean;
      }>('SELECT user_id, shared_with_public FROM exercises WHERE id = $1', [
        exerciseId,
      ]);
      const {
        rows: [own],
      } = await client.query<ExerciseReferences>(
        `SELECT
           (SELECT count(*) FROM exercise_entries WHERE exercise_id = $1 AND user_id = $2) AS entries,
           (SELECT count(*) FROM workout_plan_template_assignments a
              JOIN workout_plan_templates t ON a.template_id = t.id
              WHERE a.exercise_id = $1 AND t.user_id = $2) AS plans,
           (SELECT count(*) FROM workout_preset_exercises e
              JOIN workout_presets p ON e.workout_preset_id = p.id
              WHERE e.exercise_id = $1 AND p.user_id = $2) AS presets`,
        [exerciseId, authenticatedUserId]
      );
      return {
        own,
        isPubliclyShared: exercise?.shared_with_public ?? false,
        familySharedUsers: await getDeletionImpactFamilyUsers(
          client,
          authenticatedUserId,
          exercise?.user_id
        ),
      };
    }
  );
  // Deletion uses this count to decide whether to hide the item. Read it
  // last so it includes references committed while waiting for the app pool.
  const other = await otherExerciseReferences(exerciseId, authenticatedUserId);
  const references = (counts: ExerciseReferences) =>
    Number(counts.entries) + Number(counts.plans) + Number(counts.presets);
  const currentUserReferences = references(own);
  // Someone else's saved movement guide keeps the exercise too.
  const otherUserReferences = references(other) + Number(other.guides ?? 0);
  return {
    exerciseEntriesCount: Number(own.entries) + Number(other.entries),
    workoutPlansCount: Number(own.plans) + Number(other.plans),
    workoutPresetsCount: Number(own.presets) + Number(other.presets),
    totalReferences: currentUserReferences + otherUserReferences,
    currentUserReferences,
    otherUserReferences,
    isPubliclyShared,
    familySharedUsers,
  };
}
/**
 * Deletes only the current user's diary entries for an exercise. Backs the
 * `delete_with_history` mode alone -- a plain delete leaves the diary intact.
 *
 * Scoped to `user_id` on purpose: under family sharing another user may have
 * logged the same exercise, and their history is never ours to remove. The
 * exercise_entry child tables (sets, activity details, gps points, laps, hr
 * zones) all cascade from exercise_entries, so they go with it.
 */
async function deleteExerciseEntriesForUser(
  exerciseId: string,
  userId: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    const presetEntriesResult = await client.query(
      `
      SELECT DISTINCT exercise_preset_entry_id
      FROM exercise_entries
      WHERE exercise_id = $1
        AND user_id = $2
        AND exercise_preset_entry_id IS NOT NULL
    `,
      [exerciseId, userId]
    );
    const presetEntryIds = presetEntriesResult.rows
      .map(
        (r: { exercise_preset_entry_id: number | string }) =>
          r.exercise_preset_entry_id
      )
      .filter(Boolean);

    const result = await client.query(
      'DELETE FROM exercise_entries WHERE exercise_id = $1 AND user_id = $2',
      [exerciseId, userId]
    );

    if (presetEntryIds.length > 0) {
      await client.query(
        `
        DELETE FROM exercise_preset_entries
        WHERE id = ANY($1::int[])
          AND user_id = $2
          AND NOT EXISTS (
            SELECT 1 FROM exercise_entries WHERE exercise_preset_entry_id = exercise_preset_entries.id
          )
      `,
        [presetEntryIds, userId]
      );
    }

    log(
      'info',
      `Deleted ${result.rowCount} exercise entries for exercise ${exerciseId} by user ${userId}`
    );
    return result.rowCount ?? 0;
  } finally {
    client.release();
  }
}
/**
 * Removes an exercise from the library along with the *template* rows that
 * point at it (workout plans and presets).
 *
 * Deliberately does NOT touch exercise_entries. Since
 * 20260912150000_preserve_data_on_user_and_library_deletes.sql the entry's
 * exercise_id is ON DELETE SET NULL, and an entry carries its own snapshot
 * (name, category, muscles, equipment, instructions, images), so diary history
 * survives the library row and stays readable. Deleting entries here would
 * pre-empt that rule and destroy history -- including other users' history.
 */
async function deleteExerciseAndDependencies(
  exerciseId: string,
  userId: string,
  today?: string,
  options: { deleteHistory?: boolean } = {}
): Promise<{ success: boolean; deletedEntries: number }> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');

    let deletedEntries = 0;

    if (options.deleteHistory) {
      // Delete all diary entries for this user referencing this exercise
      const presetEntriesResult = await client.query(
        `
        SELECT DISTINCT exercise_preset_entry_id
        FROM exercise_entries
        WHERE exercise_id = $1
          AND user_id = $2
          AND exercise_preset_entry_id IS NOT NULL
      `,
        [exerciseId, userId]
      );
      const presetEntryIds = presetEntriesResult.rows
        .map(
          (r: { exercise_preset_entry_id: string }) =>
            r.exercise_preset_entry_id
        )
        .filter(Boolean);

      const entriesToDeleteResult = await client.query(
        'SELECT id FROM exercise_entries WHERE exercise_id = $1 AND user_id = $2',
        [exerciseId, userId]
      );
      const entryIds = entriesToDeleteResult.rows.map(
        (row: { id: string }) => row.id
      );
      await lockCalorieLinkParticipantsWithClient(client, userId, entryIds);
      await clearCalorieLinksOfEntriesWithClient(client, userId, entryIds);
      // The saved originals of trimmed activities go with them.
      await client.query(
        'DELETE FROM exercise_entry_edits WHERE exercise_entry_id = ANY($1::uuid[]) AND user_id = $2',
        [entryIds, userId]
      );

      const entriesResult = await client.query(
        'DELETE FROM exercise_entries WHERE exercise_id = $1 AND user_id = $2',
        [exerciseId, userId]
      );
      deletedEntries = entriesResult.rowCount ?? 0;

      if (presetEntryIds.length > 0) {
        await client.query(
          `
          DELETE FROM exercise_preset_entries
          WHERE id = ANY($1::uuid[])
            AND user_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM exercise_entries WHERE exercise_preset_entry_id = exercise_preset_entries.id
            )
        `,
          [presetEntryIds, userId]
        );
      }
      log(
        'info',
        `Deleted ${deletedEntries} exercise entries for exercise ${exerciseId} by user ${userId}`
      );
    } else if (today) {
      // 0. Delete future exercise entries generated from workout plans for this exercise
      const presetEntriesResult = await client.query(
        `
        SELECT DISTINCT exercise_preset_entry_id
        FROM exercise_entries
        WHERE exercise_id = $1
          AND user_id = $2
          AND entry_date >= $3
          AND workout_plan_assignment_id IS NOT NULL
          AND exercise_preset_entry_id IS NOT NULL
      `,
        [exerciseId, userId, today]
      );
      const presetEntryIds = presetEntriesResult.rows
        .map(
          (r: { exercise_preset_entry_id: string }) =>
            r.exercise_preset_entry_id
        )
        .filter(Boolean);

      // A planned workout can be linked to a synced one; release that first.
      const linkedResult = await client.query(
        `
        SELECT id FROM exercise_entries
        WHERE exercise_id = $1
          AND user_id = $2
          AND entry_date >= $3
          AND workout_plan_assignment_id IS NOT NULL
          AND calorie_link_id IS NOT NULL
      `,
        [exerciseId, userId, today]
      );
      const linkedIds = linkedResult.rows.map((row: { id: string }) => row.id);
      if (linkedIds.length > 0) {
        await lockCalorieLinkParticipantsWithClient(client, userId, linkedIds);
        await clearCalorieLinksOfEntriesWithClient(client, userId, linkedIds);
      }

      await client.query(
        `
        DELETE FROM exercise_entries
        WHERE exercise_id = $1
          AND user_id = $2
          AND entry_date >= $3
          AND workout_plan_assignment_id IS NOT NULL
      `,
        [exerciseId, userId, today]
      );

      if (presetEntryIds.length > 0) {
        await client.query(
          `
          DELETE FROM exercise_preset_entries
          WHERE id = ANY($1::uuid[])
            AND user_id = $2
            AND NOT EXISTS (
              SELECT 1 FROM exercise_entries WHERE exercise_preset_entry_id = exercise_preset_entries.id
            )
        `,
          [presetEntryIds, userId]
        );
      }
    }

    await client.query(
      `
      DELETE FROM workout_plan_template_assignments wpta
      USING workout_plan_templates wpt
      WHERE wpta.template_id = wpt.id
        AND wpta.exercise_id = $1
        AND wpt.user_id = $2
    `,
      [exerciseId, userId]
    );
    log(
      'info',
      `Deleted workout plan exercises for exercise ${exerciseId} in plans by user ${userId}`
    );
    await client.query(
      `
      DELETE FROM workout_preset_exercises wpe
      USING workout_presets wp
      WHERE wpe.workout_preset_id = wp.id
        AND wpe.exercise_id = $1
        AND wp.user_id = $2
    `,
      [exerciseId, userId]
    );
    log(
      'info',
      `Deleted workout preset exercises for exercise ${exerciseId} in presets by user ${userId}`
    );
    const result = await client.query(
      'DELETE FROM exercises WHERE id = $1 AND user_id = $2 RETURNING id',
      [exerciseId, userId]
    );
    log('info', `Deleted exercise ${exerciseId} by user ${userId}`);
    await client.query('COMMIT');
    return { success: (result.rowCount ?? 0) > 0, deletedEntries };
  } catch (error) {
    await client.query('ROLLBACK');
    log(
      'error',
      `Error deleting exercise and dependencies for exercise ${exerciseId} by user ${userId}:`,
      error
    );
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findExerciseByNameAndUserId(name: any, userId: any) {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, source, source_id, name, force, level, mechanic, equipment,
              primary_muscles, secondary_muscles, instructions, category, images,
              calories_per_hour, description, user_id, is_custom, shared_with_public,
              modality, load_convention, distance_unit, created_at, updated_at
       FROM exercises WHERE name = $1 AND (user_id = $2 OR shared_with_public = TRUE)`,
      [name, userId]
    );
    const exercise = result.rows[0];
    if (exercise && exercise.images) {
      try {
        exercise.images = JSON.parse(exercise.images);
      } catch (e) {
        log('error', `Error parsing images for exercise ${exercise.id}:`, e);
        exercise.images = []; // Default to empty array on parse error
      }
    }
    return exercise;
  } finally {
    client.release();
  }
}
export { getExerciseById };
export { getExerciseOwnerId };
export { getOrCreateActiveCaloriesExercise };
export { getExercisesWithPagination };
export { countExercises };
export { getDistinctEquipment };
export { getDistinctMuscleGroups };
export { searchExercises };
export { searchExercisesPaginated };
export { createExercise };
async function restoreExerciseModalityIfBodyweight(
  id: string,
  userId: string,
  previousModality: string | null | undefined
): Promise<boolean> {
  if (!previousModality) return false;
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `UPDATE exercises
       SET modality = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3 AND modality = 'bodyweight_reps'`,
      [previousModality, id, userId]
    );
    return (result.rowCount ?? 0) > 0;
  } finally {
    client.release();
  }
}

export { updateExercise };
export { restoreExerciseModalityIfBodyweight };
export { deleteExercise };
export { getRecentExercises };
export { getTopExercises };
export { getExerciseBySourceAndSourceId };
export { getExerciseDeletionImpact };
export { deleteExerciseAndDependencies };
export { deleteExerciseEntriesForUser };
export { findExerciseByNameAndUserId };
export { fillEmptyMuscles, type FilledMuscles };
export default {
  getExerciseById,
  getExerciseOwnerId,
  getOrCreateActiveCaloriesExercise,
  getExercisesWithPagination,
  countExercises,
  getDistinctEquipment,
  getDistinctMuscleGroups,
  searchExercises,
  searchExercisesPaginated,
  createExercise,
  updateExercise,
  restoreExerciseModalityIfBodyweight,
  fillEmptyMuscles,
  deleteExercise,
  getRecentExercises,
  getTopExercises,
  getExerciseBySourceAndSourceId,
  getExerciseDeletionImpact,
  deleteExerciseAndDependencies,
  deleteExerciseEntriesForUser,
  findExerciseByNameAndUserId,
};
