import type { PoolClient } from 'pg';
import {
  captureSessionCalorieLinkWithClient,
  clearCalorieLinksForPresetEntryWithClient,
  restoreSessionCalorieLinkWithClient,
} from './exerciseCalorieLinkService.js';
import { getClient } from '../db/poolManager.js';
import exerciseRepository from '../models/exerciseRepository.js';
import exerciseDb from '../models/exercise.js';
import exerciseEntryDb, {
  type RecentSessionRow,
} from '../models/exerciseEntry.js';
import activityDetailsRepository from '../models/activityDetailsRepository.js';
import exercisePresetEntryRepository from '../models/exercisePresetEntryRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { v4 as uuidv4 } from 'uuid';
import { log } from '../config/logging.js';
import type { LibraryDeleteMode } from '../utils/libraryDeleteMode.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import { noteExerciseAdopted } from '../utils/exerciseImportOwnership.js';
import wgerService from '../integrations/wger/wgerService.js';
import nutritionixService from '../integrations/nutritionix/nutritionixService.js';
import { downloadImage } from '../utils/imageDownloader.js';
import calorieCalculationService, {
  type PreparedCalorieEstimator,
} from './CalorieCalculationService.js';
import {
  emitWebhookEvent,
  isUserInitiatedWebhookSource,
  resolveWebhookInterface,
} from './webhookService.js';
import fs from 'fs';
import { resolveExerciseIdToUuid } from '../utils/uuidUtils.js';
import { normalizeToStringArray } from '../utils/exerciseJsonFields.js';
import { resolveTemplateStartDay } from '../utils/timezoneLoader.js';
import { editedSyncFields, resolveEditedSets } from '../utils/manualFields.js';
import {
  deriveExerciseModality,
  canEditGroupedWorkout,
  setsDistanceKm,
  setsDurationMinutes,
  toNumber,
  parseCsv,
  DEFAULT_CSV_FORMAT,
  PROGRESSION_HISTORY_SESSIONS,
  plannedTargetsFromTemplate,
  resolveExerciseModality,
  type TemplateSetTargets,
  type ActivitySport,
  type CreateExerciseEntryRequest,
  type CreatePresetSessionRequest,
  type PresetSessionExerciseRequest,
  type PresetSessionResponse,
  type UpdateExerciseEntryRequest,
} from '@workspace/shared';
import {
  getGroupedExerciseSessionById,
  getGroupedExerciseSessionByIdWithClient,
  getActivitySportsByEntryId,
} from './exerciseEntryHistoryService.js';
import {
  forceMap,
  mechanicMap,
  createReverseMap,
  muscleNameMap,
  equipmentNameMap,
} from '../integrations/wger/wgerNameMapping.js';
import { ExternalProviderType } from '../types/externalProvider.js';
import { removeUnusedEntryImage } from './exerciseEntryImageService.js';
import { ValidationError } from '../utils/errors.js';
import {
  EXERCISE_ENTRY_MAX_ACTIVITY_DETAILS,
  EXERCISE_ENTRY_MAX_SETS,
  EXERCISE_IMPORT_MAX_IMAGES,
  EXERCISE_IMPORT_MAX_IMAGES_PER_ROW,
  EXERCISE_IMPORT_MAX_ROWS,
  EXERCISE_SESSION_MAX_EXERCISES,
  FORM_CHECK_DETAIL_TYPE,
  WORKOUT_SESSION_MAX_TOTAL_SETS,
  exerciseImportImageUrls,
  formCheckDetailDataSchema,
  type FormCheckDetailData,
} from '@workspace/shared';

function assertExerciseWriteBounds(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any,
  label = 'Exercise write'
): void {
  if (!data || typeof data !== 'object') return;
  const checkSets = (sets: unknown, where: string) => {
    if (sets === undefined || sets === null) return;
    if (!Array.isArray(sets) || sets.length > EXERCISE_ENTRY_MAX_SETS) {
      throw new ValidationError(
        `${where}: sets must be an array of at most ${EXERCISE_ENTRY_MAX_SETS} items.`
      );
    }
  };
  checkSets(data.sets, label);
  if (
    data.activity_details !== undefined &&
    (!Array.isArray(data.activity_details) ||
      data.activity_details.length > EXERCISE_ENTRY_MAX_ACTIVITY_DETAILS)
  ) {
    throw new ValidationError(
      `${label}: activity_details must be an array of at most ${EXERCISE_ENTRY_MAX_ACTIVITY_DETAILS} items.`
    );
  }
  if (data.exercises !== undefined) {
    if (
      !Array.isArray(data.exercises) ||
      data.exercises.length > EXERCISE_SESSION_MAX_EXERCISES
    ) {
      throw new ValidationError(
        `${label}: exercises must be an array of at most ${EXERCISE_SESSION_MAX_EXERCISES} items.`
      );
    }
    let totalSets = 0;
    data.exercises.forEach((exercise: unknown, index: number) => {
      if (exercise && typeof exercise === 'object') {
        const sets = (exercise as { sets?: unknown }).sets;
        checkSets(sets, `${label} exercise ${index + 1}`);
        if (Array.isArray(sets)) totalSets += sets.length;
      }
    });
    if (totalSets > WORKOUT_SESSION_MAX_TOTAL_SETS) {
      throw new ValidationError(
        `${label}: exercises may contain at most ${WORKOUT_SESSION_MAX_TOTAL_SETS} sets in total.`
      );
    }
  }
}

/**
 * Refuses an import whose rows list more images than one request may fetch,
 * before anything is saved or downloaded, so no row silently loses images.
 */
function assertImportImageLimits(rows: readonly { images?: unknown }[]): void {
  let total = 0;
  rows.forEach((row, index) => {
    const count = exerciseImportImageUrls(row.images).length;
    if (count > EXERCISE_IMPORT_MAX_IMAGES_PER_ROW) {
      throw new ValidationError(
        `Row ${index + 1} lists ${count} images (maximum ${EXERCISE_IMPORT_MAX_IMAGES_PER_ROW} per exercise).`
      );
    }
    total += count;
  });
  if (total > EXERCISE_IMPORT_MAX_IMAGES) {
    throw new ValidationError(
      `This import lists ${total} images (maximum ${EXERCISE_IMPORT_MAX_IMAGES} per import). Split it into smaller files.`
    );
  }
}

/**
 * A row of the exercise list and search queries in `models/exercise.ts`,
 * which returns them untyped; the JSON columns may arrive parsed or as text.
 * `tags` is set on every row these service functions return.
 */
interface ExerciseListRow {
  id: string;
  name: string;
  category?: string | null;
  force?: string | null;
  level?: string | null;
  mechanic?: string | null;
  equipment?: string[] | string | null;
  primary_muscles?: string[] | string | null;
  secondary_muscles?: string[] | string | null;
  instructions?: string[] | string | null;
  images?: string[] | string | null;
  calories_per_hour?: number | null;
  description?: string | null;
  user_id?: string | null;
  is_custom?: boolean | null;
  shared_with_public?: boolean | null;
  modality?: string | null;
  tags?: string[];
}

/**
 * An exercise list row with the tags saying why the signed-in person sees it:
 * `private` (their own), `public`, or `family` (shared through family access).
 */
function withOwnershipTags(
  exercise: ExerciseListRow,
  authenticatedUserId: string
): ExerciseListRow {
  const tags: string[] = [];
  const isOwner = exercise.user_id === authenticatedUserId;
  if (isOwner) tags.push('private');
  if (exercise.shared_with_public) tags.push('public');
  if (!isOwner && !exercise.shared_with_public) tags.push('family');
  return { ...exercise, tags };
}

async function getExercisesWithPagination(
  authenticatedUserId: string,
  targetUserId: string,
  searchTerm: string | undefined,
  categoryFilter: string | undefined,
  ownershipFilter: string | undefined,
  equipmentFilter: string[],
  muscleGroupFilter: string[],
  currentPage: string | undefined,
  itemsPerPage: string | undefined
) {
  try {
    const limit = Number.parseInt(itemsPerPage ?? '', 10) || 10;
    const offset = ((Number.parseInt(currentPage ?? '', 10) || 1) - 1) * limit;
    const [exercises, totalCount] = await Promise.all([
      exerciseDb.getExercisesWithPagination(
        targetUserId,
        searchTerm,
        categoryFilter,
        ownershipFilter,
        equipmentFilter,
        muscleGroupFilter,
        limit,
        offset
      ),
      exerciseDb.countExercises(
        targetUserId,
        searchTerm,
        categoryFilter,
        ownershipFilter,
        equipmentFilter,
        muscleGroupFilter
      ),
    ]);
    // The repository returns its rows untyped.
    const rows: ExerciseListRow[] = exercises;
    const taggedExercises = rows.map((exercise) =>
      withOwnershipTags(exercise, authenticatedUserId)
    );
    return { exercises: taggedExercises, totalCount };
  } catch (error) {
    log(
      'error',
      `Error fetching exercises with pagination for user ${authenticatedUserId} and target ${targetUserId}:`,
      error
    );
    throw error;
  }
}
async function searchExercises(
  authenticatedUserId: string,
  name: string | null | undefined,
  targetUserId: string,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined
) {
  try {
    const exercises = await exerciseDb.searchExercises(
      name,
      targetUserId,
      equipmentFilter,
      muscleGroupFilter
    );
    // The repository returns its rows untyped.
    const rows: ExerciseListRow[] = exercises;
    const taggedExercises = rows.map((exercise) =>
      withOwnershipTags(exercise, authenticatedUserId)
    );
    return taggedExercises;
  } catch (error) {
    log(
      'error',
      `Error searching exercises for user ${authenticatedUserId} with name "${name}":`,
      error
    );
    throw error;
  }
}
async function searchExercisesPaginated(
  authenticatedUserId: string,
  name: string | null | undefined,
  targetUserId: string,
  equipmentFilter: string[] | null | undefined,
  muscleGroupFilter: string[] | null | undefined,
  limit: number,
  offset: number
) {
  try {
    const { exercises, totalCount } = await exerciseDb.searchExercisesPaginated(
      name,
      targetUserId,
      equipmentFilter,
      muscleGroupFilter,
      limit,
      offset
    );
    // The repository returns its rows untyped.
    const rows: ExerciseListRow[] = exercises;
    const taggedExercises = rows.map((exercise) =>
      withOwnershipTags(exercise, authenticatedUserId)
    );
    return { exercises: taggedExercises, totalCount };
  } catch (error) {
    log(
      'error',
      `Error searching exercises (paginated) for user ${authenticatedUserId} with name "${name}":`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapSetStatsRow(row: any) {
  return {
    entryDate: row.entry_date,
    weight: row.weight,
    reps: row.reps,
    setNumber: row.set_number,
  };
}
// The DB holds cross-source set_type variants ('Warm-up', 'Warm-up Set', ...);
// mirror the fuzzy SQL warmup match so clients can compare against 'warmup'.
function normalizeSetType(setType: string | null): string | null {
  if (setType === null) {
    return null;
  }
  return setType
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .startsWith('warmup')
    ? 'warmup'
    : setType;
}
function mapRecentSessionRow(row: RecentSessionRow) {
  return {
    entryDate: row.entry_date,
    sets: (row.sets ?? []).map((s) => ({
      setNumber: s.set_number,
      setType: normalizeSetType(s.set_type),
      weight: s.weight,
      reps: s.reps,
      duration: s.duration,
      distance: s.distance,
    })),
  };
}
async function getExerciseStats(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  excludePresetEntryId: string | null = null,
  presetId: number | null = null
) {
  const [bestRow, lastRow, recentRows] = await Promise.all([
    // Best/last stay exercise-global across presets by design: a heavier lift
    // is a PR regardless of which preset it was performed under. Best alone
    // skips sets done inside interval/WOD sessions — it is also the live PR
    // baseline, so a metcon set must not raise the bar for strength work.
    // Last stays unfiltered: it records what was done most recently.
    exerciseEntryDb.getBestSetForExercise(
      userId,
      exerciseId,
      excludePresetEntryId
    ),
    exerciseEntryDb.getLastSetForExercise(
      userId,
      exerciseId,
      excludePresetEntryId
    ),
    // Recent sessions feed the live "Previous" placeholders; scoping to the
    // preset that started the workout (when supplied) means those placeholders
    // reflect this preset's own history instead of a different preset's.
    // Enough of them are returned for progression to count consecutive
    // failed sessions (#3834).
    exerciseEntryDb.getRecentSessionsForExercise(
      userId,
      exerciseId,
      excludePresetEntryId,
      PROGRESSION_HISTORY_SESSIONS,
      presetId
    ),
  ]);
  return {
    bestSet: bestRow ? mapSetStatsRow(bestRow) : null,
    lastSet: lastRow ? mapSetStatsRow(lastRow) : null,
    recentSessions: recentRows.map(mapRecentSessionRow),
  };
}

/** How many exercises of one batch are read from the database at a time. */
const EXERCISE_STATS_BATCH_CONCURRENCY = 5;

/**
 * Stats for many exercise and preset pairs in one call (offline preparation
 * on mobile). Each pair gets exactly what `getExerciseStats` returns for it;
 * a pair asked for twice is answered once. Results keep the request order.
 */
async function getExerciseStatsBatch(
  userId: string,
  items: ReadonlyArray<{ exerciseId: string; presetId?: number }>
) {
  const seen = new Set<string>();
  const unique = items.filter((item) => {
    const key = `${item.exerciseId}|${item.presetId ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const results: Array<{
    exerciseId: string;
    presetId: number | null;
    stats: Awaited<ReturnType<typeof getExerciseStats>>;
  }> = [];
  for (
    let start = 0;
    start < unique.length;
    start += EXERCISE_STATS_BATCH_CONCURRENCY
  ) {
    const chunk = unique.slice(start, start + EXERCISE_STATS_BATCH_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(async (item) => ({
        exerciseId: item.exerciseId,
        presetId: item.presetId ?? null,
        stats: await getExerciseStats(
          userId,
          item.exerciseId,
          null,
          item.presetId ?? null
        ),
      }))
    );
    results.push(...chunkResults);
  }
  return results;
}
async function getAvailableEquipment() {
  try {
    const equipment = await exerciseDb.getDistinctEquipment();
    return equipment;
  } catch (error) {
    log('error', 'Error fetching available equipment:', error);
    throw error;
  }
}
async function getAvailableMuscleGroups() {
  try {
    const muscleGroups = await exerciseDb.getDistinctMuscleGroups();
    return muscleGroups;
  } catch (error) {
    log('error', 'Error fetching available muscle groups:', error);
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createExercise(authenticatedUserId: any, exerciseData: any) {
  try {
    // Ensure the exercise is created for the authenticated user
    exerciseData.user_id = authenticatedUserId;
    // exerciseDb.createExercise (models/exercise.ts) is the single
    // persistence chokepoint for JSON-encoding equipment/muscles/
    // instructions/images — encoding images here too would double-encode it
    // into a JSON string containing a JSON string.
    const newExercise = await exerciseDb.createExercise(exerciseData);
    return newExercise;
  } catch (error) {
    log(
      'error',
      `Error creating exercise for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function prepareExerciseEntryForCreate(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryData: any
) {
  // A null exercise_id is a preserved entry: the library exercise it was logged
  // from has been deleted, and the entry now stands on the snapshot columns it
  // already carries. Re-saving one must not go looking for the missing library
  // row -- that lookup used to throw and made such a workout permanently
  // uneditable.
  const hasLibraryExercise =
    entryData.exercise_id !== null && entryData.exercise_id !== undefined;
  const resolvedExerciseId = hasLibraryExercise
    ? await resolveExerciseIdToUuid(entryData.exercise_id, authenticatedUserId)
    : null;
  const exercise = hasLibraryExercise
    ? await exerciseDb.getExerciseById(resolvedExerciseId, authenticatedUserId)
    : null;
  if (hasLibraryExercise && !exercise) {
    throw createServiceError(404, 'Exercise not found.');
  }
  const durationMinutes =
    typeof entryData.duration_minutes === 'number'
      ? entryData.duration_minutes
      : setsDurationMinutes(entryData.sets);
  let calculatedCaloriesBurned = entryData.calories_burned;
  if (
    exercise &&
    (calculatedCaloriesBurned === undefined ||
      calculatedCaloriesBurned === null)
  ) {
    const caloriesPerHour =
      await calorieCalculationService.estimateCaloriesBurnedPerHour(
        exercise,
        authenticatedUserId,
        entryData.sets
      );
    calculatedCaloriesBurned = (caloriesPerHour / 60) * durationMinutes;
  }
  return {
    ...entryData,
    user_id: authenticatedUserId,
    exercise_id: resolvedExerciseId,
    // Without a library row there is nothing to re-snapshot from, so leave the
    // snapshot fields absent and let the update path keep what the entry
    // already stores (see mergedData in models/exerciseEntry.ts). The same goes
    // for calories: undefined preserves the stored value rather than zeroing it.
    ...(exercise
      ? {
          // A caller may name this entry. An indoor walk is still the Walking
          // exercise, stored as "Indoor Walking".
          exercise_name: entryData.exercise_name || exercise.name,
          calories_per_hour: exercise.calories_per_hour,
          calories_burned: calculatedCaloriesBurned ?? 0,
        }
      : { calories_burned: calculatedCaloriesBurned ?? undefined }),
    duration_minutes: durationMinutes ?? 0,
    workout_plan_assignment_id: entryData.workout_plan_assignment_id || null,
    image_url: entryData.image_url || null,
    // Explicit client value wins; otherwise derive the total from per-set
    // distances (null when no set carries one).
    distance: entryData.distance ?? setsDistanceKm(entryData.sets),
    avg_heart_rate: entryData.avg_heart_rate ?? null,
  };
}
/**
 * Creates a diary exercise entry, with its sets and any activity details.
 *
 * @param authenticatedUserId - User the entry belongs to.
 * @param actingUserId - User performing the action (differs for caregivers).
 * @param entryData - Entry fields, sets and optional activity_details.
 * @param options - `skipDuplicateCheck` always inserts instead of merging into
 *   an existing entry for the same assignment and date; `entrySource` is the
 *   stored source (default 'Manual'; workout plans pass
 *   WORKOUT_PLAN_ENTRY_SOURCE).
 * @returns The created entry.
 */
async function createExerciseEntry(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryData: any,
  options: { skipDuplicateCheck?: boolean; entrySource?: string } = {}
) {
  try {
    assertExerciseWriteBounds(entryData, 'Exercise entry');
    if (entryData.activity_details && entryData.activity_details.length > 0) {
      for (const detail of entryData.activity_details) {
        assertValidFormCheckDetail(detail.detail_type, detail.detail_data);
      }
    }
    const { entrySource = 'Manual', ...createOptions } = options;
    const snapshotEntryData = await prepareExerciseEntryForCreate(
      authenticatedUserId,
      entryData
    );
    // Use exerciseEntry module to create the entry (handles sets and snapshot inserts)
    const newEntry = await exerciseEntryDb.createExerciseEntry(
      authenticatedUserId,
      snapshotEntryData,
      actingUserId,
      entrySource,
      null,
      createOptions
    );
    // If activity_details are provided, create them
    if (entryData.activity_details && entryData.activity_details.length > 0) {
      for (const detail of entryData.activity_details) {
        assertValidFormCheckDetail(detail.detail_type, detail.detail_data);
        await activityDetailsRepository.createActivityDetail(
          authenticatedUserId,
          {
            exercise_entry_id: newEntry.id,
            provider_name: detail.provider_name || 'Manual', // Default to Manual if not provided
            detail_type: detail.detail_type,
            detail_data: detail.detail_data,
            created_by_user_id: actingUserId,
            updated_by_user_id: actingUserId,
          }
        );
      }
    }
    if (isUserInitiatedWebhookSource(newEntry?.source ?? entryData?.source)) {
      emitWebhookEvent(
        authenticatedUserId,
        'exercise.logged',
        {
          id: newEntry?.id,
          entry_date: newEntry?.entry_date ?? entryData?.entry_date,
          exercise_name: newEntry?.exercise_name ?? entryData?.exercise_name,
          duration_minutes:
            newEntry?.duration_minutes ?? entryData?.duration_minutes,
          calories_burned:
            newEntry?.calories_burned ?? entryData?.calories_burned,
        },
        resolveWebhookInterface(newEntry?.source ?? entryData?.source)
      );
    }
    return newEntry;
  } catch (error) {
    log(
      'error',
      `Error creating exercise entry for user ${authenticatedUserId} by ${actingUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseEntryById(authenticatedUserId: any, id: any) {
  try {
    const entryOwnerId = await exerciseEntryDb.getExerciseEntryOwnerId(
      id,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Exercise entry not found.');
    }
    const entry = await exerciseEntryDb.getExerciseEntryById(
      id,
      authenticatedUserId
    );
    // Fetch activity details
    const activityDetails =
      await activityDetailsRepository.getActivityDetailsByEntryOrPresetId(
        authenticatedUserId,
        id
      );
    // The same reading of the sport as the VO2 max report, so the app shows
    // the "use in VO2 max estimate" switch for exactly the runs it counts.
    const client = await getClient(authenticatedUserId);
    let activitySport: ActivitySport | undefined;
    try {
      activitySport = (await getActivitySportsByEntryId(client, [id])).get(id);
    } finally {
      client.release();
    }
    return {
      ...entry,
      // Only true is stored (NULL counts), so answer the boolean the response
      // schema declares, as the diary and history lists do.
      exclude_from_vo2_estimate: entry?.exclude_from_vo2_estimate === true,
      activity_details: activityDetails,
      ...(activitySport ? { activity_sport: activitySport } : {}),
    };
  } catch (error) {
    log(
      'error',
      `Error fetching exercise entry ${id} by user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function updateExerciseEntry(
  authenticatedUserId: string,
  actingUserId: string,
  id: string,
  updateData: UpdateExerciseEntryRequest &
    Partial<Pick<PresetSessionExerciseRequest, 'sort_order' | 'superset_group'>>
) {
  try {
    assertExerciseWriteBounds(updateData, 'Exercise entry update');
    if (updateData.activity_details && updateData.activity_details.length > 0) {
      for (const detail of updateData.activity_details) {
        // Null data means "unchanged" only for a detail that already exists;
        // a new one must be rejected here, before the entry is written.
        if (
          !detail.id ||
          (detail.detail_data !== null &&
            detail.detail_data !== undefined &&
            detail.detail_data !== 'null')
        ) {
          assertValidFormCheckDetail(detail.detail_type, detail.detail_data);
        }
      }
    }
    const existingEntry = await exerciseEntryDb.getExerciseEntryById(
      id,
      authenticatedUserId
    );
    if (!existingEntry) {
      throw new Error('Exercise entry not found.');
    }
    // If calories_burned is not provided, calculate it using the calorieCalculationService
    // An edit that changes the sets usually omits exercise_id (the entry keeps
    // its library link), so fall back to the stored one or adding a set never
    // re-estimates. A partial update without sets keeps its stored calories.
    const estimateExerciseId =
      updateData.exercise_id ??
      (updateData.sets ? existingEntry.exercise_id : undefined);
    const estimateCalories =
      estimateExerciseId &&
      updateData.duration_minutes !== null &&
      updateData.duration_minutes !== undefined &&
      updateData.calories_burned === undefined;
    let estimateCaloriesFromSets: PreparedCalorieEstimator | undefined;
    if (estimateCalories) {
      const exercise = await exerciseDb.getExerciseById(
        estimateExerciseId,
        authenticatedUserId
      );
      if (exercise) {
        estimateCaloriesFromSets =
          await calorieCalculationService.prepareCalorieEstimator(
            exercise,
            authenticatedUserId
          );
      } else {
        log(
          'warn',
          `Exercise ${estimateExerciseId} not found. Cannot auto-calculate calories_burned.`
        );
      }
    }
    // The fields the request left out are filled in from the entry as the
    // model reads it under the entry's lock, not from the read above: a watch
    // upload or another edit committed in between would be overwritten with
    // the values read here.
    // The image the entry held under the lock, which a new or cleared image
    // replaces once the update has committed.
    let replacedImageUrl: unknown;
    const resolveUpdate = (existingEntry: Record<string, unknown>) => {
      const resolvedRequest = {
        ...updateData,
        sets: resolveEditedSets(updateData.sets, existingEntry.sets),
      };
      replacedImageUrl = existingEntry.image_url;
      let caloriesBurned = resolvedRequest.calories_burned;
      // The estimate is for the exercise read above; if another edit has
      // since moved the entry to a different one, keep the stored calories.
      if (
        estimateCalories &&
        (resolvedRequest.exercise_id !== undefined ||
          existingEntry.exercise_id === estimateExerciseId)
      ) {
        // An edit of the same exercise rates the sets by the volume counting
        // the entry holds under the lock, which another person's later change
        // to a shared exercise has not reached, whether the request leaves the
        // exercise out or repeats its id. A replaced exercise uses the
        // library's.
        const loggedConvention =
          (resolvedRequest.exercise_id === undefined ||
            resolvedRequest.exercise_id === existingEntry.exercise_id) &&
          typeof existingEntry.load_convention === 'string'
            ? existingEntry.load_convention
            : undefined;
        const caloriesPerHour = estimateCaloriesFromSets?.(
          resolvedRequest.sets,
          loggedConvention
        );
        // A watch-measured figure (active_calories) beats the formula, same
        // rule as the grouped-session edit path.
        caloriesBurned = resolveEditedCaloriesBurned(
          undefined,
          existingEntry,
          caloriesPerHour === undefined
            ? Number(existingEntry.calories_burned ?? 0)
            : (caloriesPerHour / 60) * Number(resolvedRequest.duration_minutes)
        );
      }
      return {
        updateData: {
          ...resolvedRequest,
          exercise_id: resolvedRequest.exercise_id ?? existingEntry.exercise_id,
          duration_minutes:
            resolvedRequest.duration_minutes ??
            existingEntry.duration_minutes ??
            0,
          calories_burned: caloriesBurned ?? existingEntry.calories_burned ?? 0,
          entry_date: resolvedRequest.entry_date ?? existingEntry.entry_date,
          notes: resolvedRequest.notes ?? existingEntry.notes,
          workout_plan_assignment_id:
            resolvedRequest.workout_plan_assignment_id ??
            existingEntry.workout_plan_assignment_id,
          image_url:
            resolvedRequest.image_url === undefined
              ? existingEntry.image_url
              : resolvedRequest.image_url,
          // Explicit value (including null-to-clear) wins; omitted derives the
          // total from per-set distances, else preserves the existing value.
          distance:
            resolvedRequest.distance !== undefined
              ? resolvedRequest.distance
              : (setsDistanceKm(resolvedRequest.sets) ??
                existingEntry.distance),
          avg_heart_rate:
            resolvedRequest.avg_heart_rate ?? existingEntry.avg_heart_rate,
          steps: resolvedRequest.steps ?? existingEntry.steps,
          sort_order: resolvedRequest.sort_order ?? existingEntry.sort_order,
          exercise_name:
            resolvedRequest.exercise_name ?? existingEntry.exercise_name,
          // Preserve when omitted; explicit null clears (leaving a superset).
          superset_group:
            resolvedRequest.superset_group === undefined
              ? (existingEntry.superset_group ?? null)
              : resolvedRequest.superset_group,
          // Preserve when omitted; explicit null clears the time of day.
          entry_time:
            resolvedRequest.entry_time === undefined
              ? (existingEntry.entry_time ?? null)
              : resolvedRequest.entry_time,
        },
        // A synced entry remembers which fields this edit changed, so the same
        // workout sent again by the provider does not overwrite them. Taken
        // from the request as sent, before the defaults and the calorie
        // estimate above fill in the rest.
        markManualFields: existingEntry.source_id
          ? editedSyncFields(resolvedRequest, existingEntry)
          : [],
      };
    };
    const updatedEntry = await exerciseEntryDb.updateExerciseEntry(
      id,
      authenticatedUserId,
      actingUserId,
      updateData,
      [],
      resolveUpdate
    );
    if (!updatedEntry) {
      throw new Error('Exercise entry not found or not authorized to update.');
    }
    if (
      (updateData.image_url || updateData.image_url === null) &&
      replacedImageUrl !== updateData.image_url
    ) {
      await removeUnusedEntryImage(replacedImageUrl);
    }
    // Handle activity details updates
    if (updateData.activity_details !== undefined) {
      const existingActivityDetails: {
        id: string;
        detail_type: string;
        detail_data: unknown;
      }[] = await activityDetailsRepository.getActivityDetailsByEntryOrPresetId(
        authenticatedUserId,
        id
      );
      const incomingActivityDetails = updateData.activity_details || [];
      const RAW_PROVIDER_TYPES = [
        'full_activity_data',
        'full_workout_data',
        'fit_file_data',
      ];

      // Identify details to delete
      for (const existingDetail of existingActivityDetails) {
        const found = incomingActivityDetails.find(
          (incomingDetail) => incomingDetail.id === existingDetail.id
        );
        if (!found) {
          // Do not delete raw provider dump rows during standard entry edit
          if (RAW_PROVIDER_TYPES.includes(existingDetail.detail_type)) {
            continue;
          }
          await activityDetailsRepository.deleteActivityDetail(
            authenticatedUserId,
            existingDetail.id
          );
        }
      }

      // Identify details to create or update
      for (const incomingDetail of incomingActivityDetails) {
        if (incomingDetail.id) {
          const isMaskedOrNull =
            incomingDetail.detail_data === null ||
            incomingDetail.detail_data === undefined ||
            incomingDetail.detail_data === 'null' ||
            RAW_PROVIDER_TYPES.includes(incomingDetail.detail_type ?? '');

          if (isMaskedOrNull) {
            const existing = existingActivityDetails.find(
              (e) => e.id === incomingDetail.id
            );
            if (
              existing &&
              existing.detail_data !== null &&
              existing.detail_data !== undefined &&
              existing.detail_data !== 'null'
            ) {
              incomingDetail.detail_data = existing.detail_data;
            }
          }

          // Preserve existing raw detail_data if incoming value is still null/masked
          if (
            incomingDetail.detail_data !== null &&
            incomingDetail.detail_data !== 'null'
          ) {
            assertValidFormCheckDetail(
              incomingDetail.detail_type,
              incomingDetail.detail_data
            );
            await activityDetailsRepository.updateActivityDetail(
              authenticatedUserId,
              incomingDetail.id,
              {
                ...incomingDetail,
                updated_by_user_id: actingUserId,
              }
            );
          }
        } else {
          assertValidFormCheckDetail(
            incomingDetail.detail_type,
            incomingDetail.detail_data
          );
          // Create new detail
          await activityDetailsRepository.createActivityDetail(
            authenticatedUserId,
            {
              ...incomingDetail,
              exercise_entry_id: id,
              created_by_user_id: actingUserId,
              updated_by_user_id: actingUserId,
            }
          );
        }
      }
    }
    return updatedEntry;
  } catch (error) {
    log(
      'error',
      `Error updating exercise entry ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function deleteExerciseEntry(authenticatedUserId: string, id: string) {
  try {
    const entryOwnerId = await exerciseEntryDb.getExerciseEntryOwnerId(
      id,
      authenticatedUserId
    );
    // RLS also shows entries of anyone who gave the actor access, so the entry
    // must belong to the account being worked in.
    if (entryOwnerId !== authenticatedUserId) {
      throw new Error('Exercise entry not found.');
    }
    const entry = await exerciseEntryDb.getExerciseEntryById(id, entryOwnerId);
    if (!entry) {
      throw new Error('Exercise entry not found.'); // Should not happen if entryOwnerId was found
    }
    const success = await exerciseEntryDb.deleteExerciseEntry(
      id,
      entryOwnerId,
      true
    );
    if (!success) {
      throw new Error('Exercise entry not found or not authorized to delete.');
    }
    await removeUnusedEntryImage(entry.image_url);
    return { message: 'Exercise entry deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting exercise entry ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExerciseById(authenticatedUserId: any, id: any) {
  try {
    const exerciseOwnerId = await exerciseDb.getExerciseOwnerId(
      id,
      authenticatedUserId
    );
    if (!exerciseOwnerId) {
      const publicExercise = await exerciseDb.getExerciseById(
        id,
        authenticatedUserId
      );
      if (publicExercise && !publicExercise.is_custom) {
        return publicExercise;
      }
      throw new Error('Exercise not found.');
    }
    const exercise = await exerciseDb.getExerciseById(id, authenticatedUserId);
    return exercise;
  } catch (error) {
    log(
      'error',
      `Error fetching exercise ${id} by user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function updateExercise(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  id: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  try {
    const exerciseOwnerId = await exerciseDb.getExerciseOwnerId(
      id,
      authenticatedUserId
    );
    if (!exerciseOwnerId) {
      throw new Error('Exercise not found.');
    }
    // exerciseDb.updateExercise (models/exercise.ts) is the single
    // persistence chokepoint for JSON-encoding equipment/muscles/
    // instructions/images — encoding images here too would double-encode it
    // into a JSON string containing a JSON string.
    const updatedExercise = await exerciseDb.updateExercise(
      id,
      authenticatedUserId,
      updateData
    );
    if (!updatedExercise) {
      throw new Error('Exercise not found or not authorized to update.');
    }
    return updatedExercise;
  } catch (error) {
    log(
      'error',
      `Error updating exercise ${id} by ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/**
 * Delete modes offered to the user. The server no longer infers intent from
 * reference counts -- the caller says what it wants and this function either
 * honours it or refuses.
 *
 * - `hide`: the exercise stops appearing in search. Nothing else changes, so
 *   every diary entry, preset and plan keeps working exactly as before.
 * - `delete`: the library row goes. Presets and plans lose it (they cascade),
 *   but diary entries survive on their own snapshot with a null exercise_id.
 * - `delete_with_history`: a `delete`, plus this user's own diary entries for
 *   the exercise.
 *
 * In every mode another user's diary is left alone.
 */
async function deleteExercise(
  authenticatedUserId: string,
  exerciseId: string,
  mode: LibraryDeleteMode = 'delete',
  currentClientDate?: string
) {
  log(
    'info',
    `deleteExercise: Attempting to ${mode} exercise ${exerciseId} by user ${authenticatedUserId}.`
  );
  try {
    const exerciseOwnerId = await exerciseDb.getExerciseOwnerId(
      exerciseId,
      authenticatedUserId
    );
    if (!exerciseOwnerId) {
      log(
        'warn',
        `deleteExercise: Exercise ${exerciseId} not found for user ${authenticatedUserId}.`
      );
      throw new Error('Exercise not found.');
    }
    // Hiding runs as the owner, so a public exercise must not be hidden or
    // deleted by anyone else.
    if (exerciseOwnerId !== authenticatedUserId) {
      log(
        'warn',
        `deleteExercise: User ${authenticatedUserId} forbidden from deleting exercise ${exerciseId} owned by ${exerciseOwnerId}.`
      );
      throw new Error(
        'Forbidden: You do not have permission to delete this exercise.'
      );
    }

    if (mode === 'hide') {
      await exerciseDb.updateExercise(exerciseId, exerciseOwnerId, {
        is_quick_exercise: true,
      });
      return {
        message:
          'Exercise hidden. It no longer appears in search; existing diary entries, presets and plans are unchanged.',
        status: 'hidden',
      };
    }

    const deletionImpact = await exerciseDb.getExerciseDeletionImpact(
      exerciseId,
      authenticatedUserId
    );
    log(
      'info',
      `deleteExercise: Deletion impact for exercise ${exerciseId}: ${JSON.stringify(deletionImpact)}`
    );

    // Presets and plans cascade from the library row for EVERY user, not just
    // this one (workout_preset_exercises / workout_plan_template_assignments are
    // both ON DELETE CASCADE). Diary entries would survive, but another user's
    // presets and plans would silently lose the exercise -- so when anyone else
    // still references it, hiding is the only honest option.
    if (deletionImpact.otherUserReferences > 0) {
      log(
        'info',
        `deleteExercise: Exercise ${exerciseId} is referenced by other users. Hiding instead of deleting.`
      );
      await exerciseDb.updateExercise(exerciseId, exerciseOwnerId, {
        is_quick_exercise: true,
      });
      return {
        message:
          'Exercise is used by other users, so it was hidden rather than deleted. Their history, presets and plans are unaffected.',
        status: 'hidden',
      };
    }

    const today = await resolveTemplateStartDay(
      authenticatedUserId,
      currentClientDate
    );
    const deleteResult = await exerciseDb.deleteExerciseAndDependencies(
      exerciseId,
      authenticatedUserId,
      today,
      { deleteHistory: mode === 'delete_with_history' }
    );
    if (!deleteResult.success) {
      throw new Error('Exercise not found or not authorized to delete.');
    }

    return mode === 'delete_with_history'
      ? {
          message: `Exercise deleted along with ${deleteResult.deletedEntries} of your diary entries.`,
          status: 'deleted_with_history',
          deletedEntries: deleteResult.deletedEntries,
        }
      : {
          message:
            'Exercise deleted. Your logged workouts are preserved in the diary.',
          status: 'deleted',
        };
  } catch (error) {
    log(
      'error',
      `Error deleting exercise ${exerciseId} by user ${authenticatedUserId} in exerciseService:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getOrCreateActiveCaloriesExercise(userId: any) {
  try {
    const exerciseId =
      await exerciseDb.getOrCreateActiveCaloriesExercise(userId);
    return exerciseId;
  } catch (error) {
    log(
      'error',
      `Error getting or creating active calories exercise for user ${userId}:`,
      error
    );
    throw error;
  }
}
interface FreeExerciseDBResult {
  totalCount: number;
  exercises: {
    id: string;
    name: string;
    category: string;
    description: string;
    force: string | null;
    level: string | null;
    mechanic: string | null;
    equipment: string | string[];
    primaryMuscles: string | string[];
    secondaryMuscles: string | string[];
    instructions: string | string[];
    images: string[];
  }[];
}

/**
 * wger descriptions are HTML (often a <ol>/<li> list). Normalize to the same
 * plain-text step array free-exercise-db exercises use.
 */
function wgerDescriptionToInstructions(rawDescription: string): string[] {
  return rawDescription
    .replace(/<li>/g, '\n- ')
    .replace(/<[^>]*>/g, '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

async function searchExternalExercises(
  authenticatedUserId: string,
  query: string,
  providerId: string,
  providerType: ExternalProviderType,
  equipmentFilter: string[],
  muscleGroupFilter: string[],
  language: string,
  page = 1,
  pageSize = 20
) {
  const { default: freeExerciseDBService } =
    await import('../integrations/freeexercisedb/FreeExerciseDBService.js');

  log(
    'info',
    `[exerciseService] searchExternalExercises called with: query='${query}', providerType='${providerType}', equipmentFilter='${equipmentFilter}', muscleGroupFilter='${muscleGroupFilter}', page=${page}, pageSize=${pageSize}`
  );

  const emptyResponse = {
    items: [],
    pagination: { page, pageSize, totalCount: 0, hasMore: false },
  };

  try {
    let items: unknown[] = [];
    let totalCount = 0;
    const offset = (page - 1) * pageSize;

    const hasFilters =
      equipmentFilter.length > 0 || muscleGroupFilter.length > 0;
    const hasQuery = query.trim().length > 0;

    if (!hasQuery && hasFilters && providerType === 'nutritionix') {
      log(
        'warn',
        `External search for provider ${providerType} received filters but no search query. Returning empty results.`
      );
      return emptyResponse;
    }

    if (providerType === 'wger') {
      const muscleIdMap = await wgerService.getWgerMuscleIdMap();
      const equipmentIdMap = await wgerService.getWgerEquipmentIdMap();

      const muscleIds = muscleGroupFilter.flatMap(
        (name) => muscleIdMap[name] ?? []
      );
      const equipmentIds = equipmentFilter.flatMap(
        (name) => equipmentIdMap[name] ?? []
      );

      const wgerResult = await wgerService.searchWgerExercises(
        query,
        muscleIds,
        equipmentIds,
        language ?? 'en',
        pageSize,
        offset
      );

      totalCount = wgerResult.totalCount;
      const reverseMuscleMap = createReverseMap(muscleNameMap);
      const reverseEquipmentMap = createReverseMap(equipmentNameMap);
      items = wgerResult.exercises.map((exercise) => {
        // `exercise.instructions` is the raw wger HTML description; normalize
        // it the same way the import path does so previews match imports.
        const instructions = wgerDescriptionToInstructions(
          exercise.instructions
        );
        return {
          id: exercise.id.toString(),
          name: exercise.name,
          category: exercise.category?.name ?? 'Uncategorized',
          modality: deriveExerciseModality(
            exercise.category?.name,
            exercise.equipment.map((e) => e.name),
            exercise.name
          ),
          calories_per_hour: 0,
          source: 'wger',
          description: instructions[0] ?? exercise.name,
          force: exercise.force,
          mechanic: exercise.mechanic,
          equipment: exercise.equipment.map(
            (e) =>
              reverseEquipmentMap[
                e.name.toLowerCase() as keyof typeof reverseEquipmentMap
              ] ?? e.name
          ),
          primary_muscles: exercise.muscles.map(
            (m) =>
              reverseMuscleMap[
                m.name.toLowerCase() as keyof typeof reverseMuscleMap
              ] ?? m.name
          ),
          secondary_muscles: exercise.muscles_secondary.map(
            (m) =>
              reverseMuscleMap[
                m.name.toLowerCase() as keyof typeof reverseMuscleMap
              ] ?? m.name
          ),
          instructions,
          images: exercise.images,
        };
      });
    } else if (providerType === 'nutritionix') {
      const nutritionixSearchResults =
        await nutritionixService.searchNutritionixExercises(
          authenticatedUserId,
          query,
          providerId
        );
      totalCount = nutritionixSearchResults.length;
      items = nutritionixSearchResults.slice(offset, offset + pageSize);
    } else if (providerType === 'free-exercise-db') {
      const freeExerciseDBResult = (await freeExerciseDBService.searchExercises(
        query,
        equipmentFilter as never[],
        muscleGroupFilter as never[],
        pageSize,
        offset
      )) as FreeExerciseDBResult;
      totalCount = freeExerciseDBResult.totalCount;
      items = freeExerciseDBResult.exercises.map((exercise) => ({
        id: exercise.id,
        name: exercise.name,
        category: exercise.category,
        modality: deriveExerciseModality(
          exercise.category,
          normalizeToStringArray(exercise.equipment),
          exercise.name
        ),
        calories_per_hour: 0,
        description: exercise.description,
        source: 'free-exercise-db',
        force: exercise.force,
        level: exercise.level,
        mechanic: exercise.mechanic,
        equipment: normalizeToStringArray(exercise.equipment),
        primary_muscles: normalizeToStringArray(exercise.primaryMuscles),
        secondary_muscles: normalizeToStringArray(exercise.secondaryMuscles),
        instructions: normalizeToStringArray(exercise.instructions),
        images: exercise.images.map((img: string) =>
          freeExerciseDBService.getExerciseImageUrl(img)
        ),
      }));
    } else {
      throw new Error(
        `Unsupported external exercise provider: ${providerType}`
      );
    }

    return {
      items,
      pagination: {
        page,
        pageSize,
        totalCount,
        hasMore: page * pageSize < totalCount,
      },
    };
  } catch (error) {
    log(
      'error',
      `Error searching external exercises with query "${query}" from provider "${providerType}":`,
      error
    );
    throw error;
  }
}

async function addExternalExerciseToUserExercises(
  authenticatedUserId: string,
  wgerExerciseId: string | number,
  language: string = 'en'
) {
  try {
    // Import is idempotent: re-adding an already-imported exercise returns the
    // user's existing copy instead of violating the (user_id, source, source_id)
    // unique index.
    const existingExercise = await exerciseDb.getExerciseBySourceAndSourceId(
      'wger',
      String(wgerExerciseId),
      authenticatedUserId
    );
    if (existingExercise) {
      return existingExercise;
    }
    const wgerExerciseDetails =
      await wgerService.getWgerExerciseDetails(wgerExerciseId);
    if (!wgerExerciseDetails) {
      throw new Error('Wger exercise not found.');
    }

    log(
      'info',
      `Raw wger exercise data for exercise ID ${wgerExerciseId}: ${JSON.stringify(wgerExerciseDetails, null, 2)}`
    );

    let caloriesPerHour = 0;

    // met and level are not in the wger /exerciseinfo schema, so we always fall back
    caloriesPerHour =
      await calorieCalculationService.estimateCaloriesBurnedPerHour(
        wgerExerciseDetails,
        authenticatedUserId,
        [{ reps: 10, weight: 0 }]
      );

    const { exerciseName, description: rawDescription } =
      wgerService.extractWgerText(wgerExerciseDetails.translations, language);

    const reverseMuscleMap = createReverseMap(muscleNameMap);
    const reverseEquipmentMap = createReverseMap(equipmentNameMap);

    const mappedForce = wgerExerciseDetails.force?.name
      ? (forceMap[
          wgerExerciseDetails.force.name.toLowerCase() as keyof typeof forceMap
        ] ?? null)
      : null;

    const mappedMechanic = wgerExerciseDetails.mechanic?.name
      ? (mechanicMap[
          wgerExerciseDetails.mechanic.name.toLowerCase() as keyof typeof mechanicMap
        ] ?? null)
      : null;

    const instructions = wgerDescriptionToInstructions(rawDescription);

    const exerciseData = {
      name: exerciseName,
      category: wgerExerciseDetails.category?.name ?? 'general',
      calories_per_hour: caloriesPerHour,
      description: instructions[0] ?? exerciseName,
      user_id: authenticatedUserId,
      is_custom: true,
      shared_with_public: false,
      // createExercise persists source_id (not source_external_id); the unique
      // index and the dedup lookup above both key on it. Store the id the
      // lookup queries by (the caller's id), not the fetched detail's id —
      // if the two ever diverge, dedup would miss and the insert would hit
      // the unique index.
      source_id: String(wgerExerciseId),
      source: 'wger',
      level: 'intermediate',
      force: mappedForce,
      mechanic: mappedMechanic,
      equipment: wgerExerciseDetails.equipment.map(
        (e) =>
          reverseEquipmentMap[
            e.name.toLowerCase() as keyof typeof reverseEquipmentMap
          ] ?? e.name
      ),
      primary_muscles: wgerExerciseDetails.muscles.map(
        (m) =>
          reverseMuscleMap[
            m.name.toLowerCase() as keyof typeof reverseMuscleMap
          ] ?? m.name
      ),
      secondary_muscles: wgerExerciseDetails.muscles_secondary.map(
        (m) =>
          reverseMuscleMap[
            m.name.toLowerCase() as keyof typeof reverseMuscleMap
          ] ?? m.name
      ),
      instructions,
      images: [] as string[],
    };

    if (wgerExerciseDetails.images.length > 0) {
      const exerciseFolderName = exerciseName.replace(/[^a-zA-Z0-9]/g, '_');
      const localImagePaths = await Promise.all(
        wgerExerciseDetails.images.map(async (img) => {
          try {
            if (img.image) {
              const fullPath = (await downloadImage(
                img.image,
                exerciseFolderName
              )) as string;
              return fullPath.replace('/uploads/exercises/', '');
            }
          } catch (imgError) {
            log(
              'error',
              `Failed to download image ${img.image} for exercise ${exerciseName}:`,
              imgError
            );
          }
          return null;
        })
      );
      exerciseData.images = localImagePaths.filter(
        (p): p is string => p !== null
      );
    }

    log(
      'info',
      `Mapped exercise data before insert: ${JSON.stringify(exerciseData, null, 2)}`
    );
    return await exerciseDb.createExercise(exerciseData);
  } catch (error) {
    log(
      'error',
      `Error adding external exercise ${wgerExerciseId} for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function addNutritionixExerciseToUserExercises(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  nutritionixExerciseData: any
) {
  try {
    const newExerciseId = uuidv4(); // Generate a new UUID for the local exercise
    const exerciseData = {
      id: newExerciseId,
      name: nutritionixExerciseData.name,
      category: nutritionixExerciseData.category || 'External',
      calories_per_hour: nutritionixExerciseData.calories_per_hour,
      description: nutritionixExerciseData.description,
      user_id: authenticatedUserId,
      is_custom: true, // Mark as custom as it's imported by the user
      shared_with_public: false, // Imported exercises are private by default
      source_external_id: nutritionixExerciseData.external_id.toString(), // Store original Nutritionix ID
      source: 'nutritionix',
    };
    const newExercise = await exerciseDb.createExercise(exerciseData);
    return newExercise;
  } catch (error) {
    log(
      'error',
      `Error adding Nutritionix exercise for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
/** The (user_id, source, source_id) index a concurrent import can lose on. */
const EXERCISE_SOURCE_UNIQUE_INDEX =
  'idx_exercises_user_source_source_id_unique';
async function addFreeExerciseDBExerciseToUserExercises(
  authenticatedUserId: string,
  freeExerciseDBId: string,
  // Called with the new exercise's id only when this call inserted it (not when
  // an existing copy was returned), so a caller can undo just its own inserts.
  onCreated?: (exerciseId: string) => void
) {
  const { default: freeExerciseDBService } =
    await import('../integrations/freeexercisedb/FreeExerciseDBService.js');
  try {
    // Import is idempotent: re-adding an already-imported exercise returns the
    // user's existing copy instead of violating the (user_id, source, source_id)
    // unique index.
    const existingExercise = await exerciseDb.getExerciseBySourceAndSourceId(
      'free-exercise-db',
      freeExerciseDBId,
      authenticatedUserId
    );
    if (existingExercise) {
      // A built-in program import may have inserted this row a moment ago and
      // still hold it in its rollback list: note that this request now counts
      // on it, so that rollback leaves it in place.
      noteExerciseAdopted(existingExercise.id);
      return existingExercise;
    }
    const exerciseDetails =
      await freeExerciseDBService.getExerciseById(freeExerciseDBId);
    if (!exerciseDetails) {
      throw new Error('Free-Exercise-DB exercise not found.');
    }
    // Persist the path downloadImage actually wrote, not the upstream one:
    // downloadImage appends a URL hash and a content hash (`0.jpg` ->
    // `0_ab12cd34_0123456789ab.jpg`), so storing the upstream `Name/0.jpg`
    // pointed every thumbnail at a file that does not exist. Strip the `/uploads/exercises/` prefix to match the
    // relative shape the wger importer stores.
    const localImagePaths = await Promise.all(
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      exerciseDetails.images.map(async (imagePath: string) => {
        const imageUrl = freeExerciseDBService.getExerciseImageUrl(imagePath); // This now correctly forms the external URL
        // Sanitized before it reaches downloadImage, which path.join()s the
        // value into the uploads dir without checking it: an upstream entry
        // whose first segment is `..` would otherwise escape
        // /uploads/exercises. The charset keeps `_` and `-` (unlike the wger
        // and CSV callers' [^a-zA-Z0-9]) so a real id such as `3_4_Sit-Up`
        // survives byte-for-byte — the /uploads/exercises/:exerciseId route
        // re-downloads a missing file by looking the id up upstream, and a
        // rewritten directory name would break that recovery.
        const exerciseIdFromPath = imagePath
          .split('/')[0]
          .replace(/[^a-zA-Z0-9_-]/g, '_');
        try {
          const fullPath = await downloadImage(imageUrl, exerciseIdFromPath);
          return fullPath.replace('/uploads/exercises/', '');
        } catch (imgError) {
          log(
            'error',
            `Failed to download image ${imageUrl} for free-exercise-db exercise ${freeExerciseDBId}:`,
            imgError
          );
          return null;
        }
      })
    );
    // Map free-exercise-db data to our generic Exercise model
    const instructions = normalizeToStringArray(
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      exerciseDetails.instructions
    );
    const exerciseData = {
      id: uuidv4(), // Generate a new UUID for the local exercise
      source: 'free-exercise-db',
      // Store the id the dedup lookup above queries by (the caller's id) so
      // the two can never diverge and miss dedup on re-import.
      source_id: String(freeExerciseDBId),
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      name: exerciseDetails.name,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      force: exerciseDetails.force,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      level: exerciseDetails.level,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      mechanic: exerciseDetails.mechanic,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      equipment: normalizeToStringArray(exerciseDetails.equipment),
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      primary_muscles: normalizeToStringArray(exerciseDetails.primaryMuscles),
      secondary_muscles: normalizeToStringArray(
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        exerciseDetails.secondaryMuscles
      ),
      instructions,
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      category: exerciseDetails.category,
      modality: deriveExerciseModality(
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        exerciseDetails.category,
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        normalizeToStringArray(exerciseDetails.equipment),
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        exerciseDetails.name
      ),
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      images: localImagePaths.filter((p): p is string => p !== null), // Local upload paths — createExercise handles JSON.stringify
      calories_per_hour:
        await calorieCalculationService.estimateCaloriesBurnedPerHour(
          exerciseDetails,
          authenticatedUserId
        ), // Calculate calories
      // Same normalized array the instructions field uses, not the raw
      // (possibly bare-string) value — indexing a bare string here would
      // silently take its first character instead of the first instruction.
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      description: instructions[0] ?? exerciseDetails.name,
      user_id: authenticatedUserId,
      is_custom: true, // Imported exercises are custom to the user
      shared_with_public: false, // Imported exercises are private by default
    };
    const newExercise = await exerciseDb.createExercise(exerciseData);
    onCreated?.(newExercise.id);
    return newExercise;
  } catch (error) {
    // Two imports of the same sheet at once both miss the lookup above and
    // race for the (user_id, source, source_id) unique index: the one that
    // loses reads back the row the winner wrote, so both callers get the same
    // exercise, exactly as two sequential imports would.
    if (isUniqueViolationOn(error, EXERCISE_SOURCE_UNIQUE_INDEX)) {
      const saved = await exerciseDb.getExerciseBySourceAndSourceId(
        'free-exercise-db',
        freeExerciseDBId,
        authenticatedUserId
      );
      if (saved) {
        // Same as the lookup above: the winner may be an import that could
        // still take this row back, and this request reports it as saved.
        noteExerciseAdopted(saved.id);
        return saved;
      }
    }
    log(
      'error',
      `Error adding Free-Exercise-DB exercise ${freeExerciseDBId} for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getSuggestedExercises(authenticatedUserId: any, limit: any) {
  try {
    const preferences =
      await preferenceRepository.getUserPreferences(authenticatedUserId);
    const displayLimit = preferences?.item_display_limit || limit;
    const recentExercises = await exerciseDb.getRecentExercises(
      authenticatedUserId,
      displayLimit
    );
    const topExercises = await exerciseDb.getTopExercises(
      authenticatedUserId,
      displayLimit
    );
    return { recentExercises, topExercises };
  } catch (error) {
    log(
      'error',
      `Error fetching suggested exercises for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getRecentExercises(authenticatedUserId: any, limit: any) {
  try {
    const preferences =
      await preferenceRepository.getUserPreferences(authenticatedUserId);
    const displayLimit = preferences?.item_display_limit || limit;
    const recentExercises = await exerciseDb.getRecentExercises(
      authenticatedUserId,
      displayLimit
    );
    const taggedExercises = await Promise.all(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recentExercises.map(async (exercise: any) => {
        const tags = [];
        const isOwner = exercise.user_id === authenticatedUserId;
        if (isOwner) {
          tags.push('private');
        }
        if (exercise.shared_with_public) {
          tags.push('public');
        }
        if (!isOwner && !exercise.shared_with_public) {
          tags.push('family');
        }
        return { ...exercise, tags };
      })
    );
    return taggedExercises;
  } catch (error) {
    log(
      'error',
      `Error fetching recent exercises for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getTopExercises(authenticatedUserId: any, limit: any) {
  try {
    const preferences =
      await preferenceRepository.getUserPreferences(authenticatedUserId);
    const displayLimit = preferences?.item_display_limit || limit;
    const topExercises = await exerciseDb.getTopExercises(
      authenticatedUserId,
      displayLimit
    );
    const taggedExercises = await Promise.all(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      topExercises.map(async (exercise: any) => {
        const tags = [];
        const isOwner = exercise.user_id === authenticatedUserId;
        if (isOwner) {
          tags.push('private');
        }
        if (exercise.shared_with_public) {
          tags.push('public');
        }
        if (!isOwner && !exercise.shared_with_public) {
          tags.push('family');
        }
        return { ...exercise, tags };
      })
    );
    return taggedExercises;
  } catch (error) {
    log(
      'error',
      `Error fetching top exercises for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getExerciseProgressData(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  startDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endDate: any
) {
  try {
    // getExerciseProgressData is implemented in the exerciseEntry module
    const progressData = await exerciseEntryDb.getExerciseProgressData(
      authenticatedUserId,
      exerciseId,
      startDate,
      endDate
    );
    return progressData;
  } catch (error) {
    log(
      'error',
      `Error fetching exercise progress data for user ${authenticatedUserId}, exercise ${exerciseId}:`,
      error
    );
    throw error;
  }
}

async function getExerciseHistory(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  limit: any
) {
  try {
    const resolvedExerciseId = await resolveExerciseIdToUuid(
      exerciseId,
      authenticatedUserId
    );
    // getExerciseHistory is implemented in the exerciseEntry module
    const history = await exerciseEntryDb.getExerciseHistory(
      authenticatedUserId,
      resolvedExerciseId,
      limit
    );
    return history;
  } catch (error) {
    log(
      'error',
      `Error fetching exercise history for user ${authenticatedUserId}, exercise ${exerciseId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function importExercisesFromCSV(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  filePath: any,
  options: { signal?: AbortSignal } = {}
) {
  let createdCount = 0;
  let updatedCount = 0;
  let failedCount = 0;
  const failedRows = [];
  const imageDeadlineAt = Date.now() + 120_000;
  try {
    const fileContent = fs.readFileSync(filePath, 'utf8');
    // parseCsv (shared, not a raw papa.parse call) so delimiter detection
    // failures and parse issues are logged and included in warnings/failedRows
    // naming the actual problem, instead of a blanket "CSV parsing failed".
    const {
      rows: data,
      resolvedDecimal,
      warnings,
      fatal,
    } = parseCsv(fileContent, DEFAULT_CSV_FORMAT, {
      numericColumns: ['calories_per_hour'],
    });
    if (fatal) {
      log('error', 'CSV parsing error:', fatal);
      throw new Error(fatal.message);
    }
    if (data.length > EXERCISE_IMPORT_MAX_ROWS) {
      throw new ValidationError(
        `Too many exercises in one file (maximum ${EXERCISE_IMPORT_MAX_ROWS}).`
      );
    }
    assertImportImageLimits(data);
    const warningRowIndices = new Set<number>();
    if (warnings.length > 0) {
      log('warn', 'CSV parsing warnings:', warnings);
      for (const w of warnings) {
        if (w.row !== undefined) {
          warningRowIndices.add(w.row);
        }
        failedRows.push({
          row: w.row !== undefined ? { row: w.row } : {},
          reason: w.message,
        });
        failedCount++;
      }
    }
    for (let i = 0; i < data.length; i++) {
      if (options.signal?.aborted) break;
      if (warningRowIndices.has(i)) continue;
      const row = data[i];
      try {
        const exerciseName = row.name ? row.name.trim() : null;
        if (!exerciseName) {
          failedCount++;
          failedRows.push({ row, reason: 'Exercise name is required.' });
          continue;
        }
        const primaryMuscles = row.primary_muscles
          ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
            row.primary_muscles.split(',').map((m: any) => m.trim())
          : [];
        if (primaryMuscles.length === 0) {
          failedCount++;
          failedRows.push({ row, reason: 'Primary muscles are required.' });
          continue;
        }
        const sourceId = exerciseName.toLowerCase().replace(/\s/g, '_');
        const exerciseData = {
          name: exerciseName,
          description: row.description || null,
          instructions: row.instructions
            ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
              row.instructions.split(',').map((i: any) => i.trim())
            : [],
          category: row.category || null,
          force: row.force || null,
          level: row.level || null,
          mechanic: row.mechanic || null,
          equipment: row.equipment
            ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
              row.equipment.split(',').map((e: any) => e.trim())
            : [],
          primary_muscles: primaryMuscles,
          secondary_muscles: row.secondary_muscles
            ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
              row.secondary_muscles.split(',').map((m: any) => m.trim())
            : [],
          // toNumber (not parseFloat) so a locale-comma decimal like "300,5"
          // parses to 300.5 instead of parseFloat's silent truncation at the
          // comma — the same #1960 bug already fixed client-side.
          calories_per_hour: row.calories_per_hour
            ? (toNumber(row.calories_per_hour, resolvedDecimal) ?? null)
            : null,
          user_id: authenticatedUserId,
          is_custom: true,
          shared_with_public: row.shared_with_public === 'true',
          source: 'CSV',
          source_id: sourceId,
        };
        // Handle images: download and store local paths
        if (row.images) {
          const imageUrls = exerciseImportImageUrls(row.images);
          const localImagePaths = [];
          const exerciseFolderName = exerciseName.replace(/[^a-zA-Z0-9]/g, '_');
          for (const imageUrl of imageUrls) {
            if (options.signal?.aborted || Date.now() >= imageDeadlineAt) break;
            try {
              const localPath = await downloadImage(
                imageUrl,
                exerciseFolderName,
                'exercises',
                { deadlineAt: imageDeadlineAt, signal: options.signal }
              );
              localImagePaths.push(localPath);
            } catch (imgError) {
              log(
                'error',
                `Failed to download image ${imageUrl} for exercise ${exerciseName}:`,
                imgError
              );
              // Continue without this image, but log the error
            }
          }
          // @ts-expect-error TS(2339): Property 'images' does not exist on type '{ name: ... Remove this comment to see the full error message
          exerciseData.images = localImagePaths;
        } else {
          // @ts-expect-error TS(2339): Property 'images' does not exist on type '{ name: ... Remove this comment to see the full error message
          exerciseData.images = [];
        }
        const existingExercise = await exerciseDb.searchExercises(
          exerciseName,
          authenticatedUserId,
          [],
          []
        );
        if (existingExercise && existingExercise.length > 0) {
          // Assuming the first match is the one to update
          await exerciseDb.updateExercise(
            existingExercise[0].id,
            authenticatedUserId,
            exerciseData
          );
          updatedCount++;
        } else {
          await exerciseDb.createExercise(exerciseData);
          createdCount++;
        }
      } catch (rowError) {
        failedCount++;
        // @ts-expect-error TS(2571): Object is of type 'unknown'.
        failedRows.push({ row, reason: rowError.message });
        log(
          'error',
          `Error processing CSV row for user ${authenticatedUserId}:`,
          rowError
        );
      }
    }
  } catch (error) {
    log(
      'error',
      `Error importing exercises from CSV for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  } finally {
    // Clean up the uploaded file
    if (filePath && fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }
  return {
    message: 'CSV import complete.',
    created: createdCount,
    updated: updatedCount,
    failed: failedCount,
    failedRows: failedRows,
  };
}

async function getExerciseDeletionImpact(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseId: any
) {
  log(
    'info',
    `getExerciseDeletionImpact: Checking deletion impact for exercise ${exerciseId} by user ${authenticatedUserId}`
  );
  try {
    const exerciseOwnerId = await exerciseDb.getExerciseOwnerId(
      exerciseId,
      authenticatedUserId
    );
    if (!exerciseOwnerId) {
      log(
        'warn',
        `getExerciseDeletionImpact: Exercise ${exerciseId} not found for user ${authenticatedUserId}.`
      );
      throw new Error('Exercise not found.');
    }
    // No need to check permission here, as exerciseRepository.getExerciseDeletionImpact handles it
    return await exerciseDb.getExerciseDeletionImpact(
      exerciseId,
      authenticatedUserId
    );
  } catch (error) {
    log(
      'error',
      `Error getting exercise deletion impact for exercise ${exerciseId} by user ${authenticatedUserId} in exerciseService:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createServiceError(status: any, message: any) {
  const error = new Error(message);
  // @ts-expect-error TS(2339): Property 'status' does not exist on type 'Error'.
  error.status = status;
  return error;
}
function deriveDurationMinutes(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exerciseData: any,
  { preserveLegacyPresetDurationFallback = false } = {}
) {
  if (typeof exerciseData.duration_minutes === 'number') {
    return exerciseData.duration_minutes;
  }
  return setsDurationMinutes(
    exerciseData.sets,
    preserveLegacyPresetDurationFallback ? { fallbackMinutes: 30 } : undefined
  );
}

async function createGroupedExerciseEntriesWithClient(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetEntryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryDate: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exercises: any,
  options = {}
) {
  const {
    // @ts-expect-error TS(2339): Property 'entrySource' does not exist on type '{}'... Remove this comment to see the full error message
    entrySource = 'manual',
    // @ts-expect-error TS(2339): Property 'workoutPlanAssignmentId' does not exist ... Remove this comment to see the full error message
    workoutPlanAssignmentId = null,
    // @ts-expect-error TS(2339): Property 'preserveLegacyPresetDurationFallback' do... Remove this comment to see the full error message
    preserveLegacyPresetDurationFallback = false,
  } = options;
  const createdEntries = [];
  for (const exercise of exercises || []) {
    const durationMinutes = deriveDurationMinutes(exercise, {
      preserveLegacyPresetDurationFallback,
    });

    const preparedEntry = await prepareExerciseEntryForCreate(userId, {
      // A client-minted entry uuid (create-in-reconcile for a mid-workout add)
      // is inserted as-is so the entry keeps its identity across saves. Only a
      // string id is forwarded: preset exercise definitions carry a numeric
      // `id`, and the delete-and-recreate path sends none — neither must reach
      // the uuid `exercise_entries.id` column.
      ...(typeof exercise.id === 'string' ? { id: exercise.id } : {}),
      exercise_id: exercise.exercise_id,
      entry_date: entryDate,
      notes: exercise.notes ?? null,
      sets: exercise.sets || [],
      duration_minutes: durationMinutes,
      // A client-provided value is a manual override; omitting it lets
      // prepareExerciseEntryForCreate recompute from duration and sets.
      ...(typeof exercise.calories_burned === 'number'
        ? { calories_burned: exercise.calories_burned }
        : {}),
      sort_order: exercise.sort_order ?? 0,
      superset_group: exercise.superset_group ?? null,
      workout_plan_assignment_id:
        exercise.workout_plan_assignment_id || workoutPlanAssignmentId || null,
      distance: exercise.distance,
      avg_heart_rate: exercise.avg_heart_rate,
      entry_time: exercise.entry_time ?? null,
    });
    const { entry: createdEntry } =
      await exerciseEntryDb._createExerciseEntryWithClient(
        client,
        userId,
        preparedEntry,
        actingUserId,
        entrySource,
        presetEntryId
      );
    createdEntries.push(createdEntry);
  }
  return createdEntries;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getGroupedWorkoutSessionById(userId: any, presetEntryId: any) {
  return getGroupedExerciseSessionById(userId, presetEntryId);
}

/**
 * Postgres unique-violation on the session's primary key: the client-minted
 * id is already taken, by this user (a repeated create) or by someone else.
 */
function isPresetEntryIdTaken(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const pgError = error as { code?: unknown; constraint?: unknown };
  return (
    pgError.code === '23505' &&
    pgError.constraint === 'exercise_preset_entries_pkey'
  );
}

/**
 * Creates a grouped workout session, or, when the request carries a
 * client-minted `id` that this user has already created, returns that stored
 * session untouched (`replayed: true`). A client that never heard the answer
 * to its first create can therefore send it again without making a second
 * workout. The stored copy may be older than the repeated request, so the
 * caller follows a replay with an ordinary update.
 */
async function createOrReplayGroupedWorkoutSession(
  userId: string,
  actingUserId: string,
  sessionData: CreatePresetSessionRequest
): Promise<{ session: PresetSessionResponse; replayed: boolean }> {
  assertExerciseWriteBounds(sessionData, 'Workout session');
  const clientSessionId = sessionData.id ?? null;
  if (clientSessionId !== null) {
    const existing = await getGroupedExerciseSessionById(
      userId,
      clientSessionId
    );
    if (existing) return { session: existing, replayed: true };
  }
  try {
    const session: PresetSessionResponse | null =
      await createGroupedWorkoutSession(userId, actingUserId, sessionData);
    if (!session) {
      throw createServiceError(500, 'Created workout session was not found.');
    }
    return { session, replayed: false };
  } catch (error) {
    if (clientSessionId === null || !isPresetEntryIdTaken(error)) throw error;
    // The id was taken between the lookup and the insert. If it is this
    // user's (two copies of the same create racing), hand back the stored
    // session. Otherwise it belongs to someone else, which row-level
    // security hides from the lookup: refuse without saying whose it is.
    const existing = await getGroupedExerciseSessionById(
      userId,
      clientSessionId
    );
    if (existing) return { session: existing, replayed: true };
    throw createServiceError(
      409,
      'A workout session with this id cannot be created.'
    );
  }
}

const AUTOSAVE_MUTATION_RECEIPT_PROVIDER = 'SparkyFitnessMobile';
const AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE =
  'autosave_mutation_receipt_raw_data';

function stampAutosaveMutationReceiptDetailData(
  providerName: string,
  detailType: string,
  detailData: unknown,
  committedRevisionRaw: unknown
): unknown {
  if (
    providerName !== AUTOSAVE_MUTATION_RECEIPT_PROVIDER ||
    detailType !== AUTOSAVE_MUTATION_RECEIPT_DETAIL_TYPE
  ) {
    return detailData;
  }
  let normalizedDetailData = detailData;
  if (typeof normalizedDetailData === 'string') {
    try {
      normalizedDetailData = JSON.parse(normalizedDetailData);
    } catch {
      throw createServiceError(
        400,
        'Invalid autosave mutation receipt detail_data: expected a JSON object.'
      );
    }
  }
  if (
    normalizedDetailData === null ||
    normalizedDetailData === undefined ||
    typeof normalizedDetailData !== 'object' ||
    Array.isArray(normalizedDetailData)
  ) {
    throw createServiceError(
      400,
      'Invalid autosave mutation receipt detail_data: expected a JSON object.'
    );
  }
  const sanitized: Record<string, unknown> = {
    ...(normalizedDetailData as Record<string, unknown>),
  };
  delete sanitized.committed_revision;
  const parsedRevision =
    committedRevisionRaw !== null && committedRevisionRaw !== undefined
      ? Number(committedRevisionRaw)
      : null;
  if (
    parsedRevision !== null &&
    Number.isInteger(parsedRevision) &&
    parsedRevision > 0
  ) {
    sanitized.committed_revision = parsedRevision;
  }
  return sanitized;
}

function assertValidFormCheckDetail(
  detailType: string | undefined,
  detailData: unknown
): FormCheckDetailData | null {
  if (detailType !== FORM_CHECK_DETAIL_TYPE) return null;
  let parsedInput = detailData;
  if (typeof parsedInput === 'string') {
    try {
      parsedInput = JSON.parse(parsedInput);
    } catch {
      throw new ValidationError(
        'Invalid form_check activity_details payload: malformed JSON.'
      );
    }
  }
  const parsed = formCheckDetailDataSchema.safeParse(parsedInput);
  if (!parsed.success) {
    throw new ValidationError(
      `Invalid form_check activity_details payload: ${parsed.error.issues[0]?.message ?? 'validation failed'}`
    );
  }
  return parsed.data;
}

interface GroupedSessionExerciseShape {
  id: string;
  sets?: { id?: number; set_number?: number }[];
}

function resolveFormCheckSetIds(
  data: FormCheckDetailData,
  groupedSession:
    { exercises?: GroupedSessionExerciseShape[] } | null | undefined,
  legacyEntryIdsBeforeRecreate?: string[] | null
): FormCheckDetailData {
  const sessionExercises = groupedSession?.exercises ?? [];
  const remap = new Map<string, string>();
  if (legacyEntryIdsBeforeRecreate) {
    legacyEntryIdsBeforeRecreate.forEach((oldId, index) => {
      const next = sessionExercises[index];
      if (typeof oldId === 'string' && typeof next?.id === 'string') {
        remap.set(oldId, next.id);
      }
    });
  }
  const entriesById = new Map<string, GroupedSessionExerciseShape>(
    sessionExercises.map((e) => [e.id, e])
  );

  const exercises = data.exercises
    .map((ex) => {
      const targetEntryId =
        remap.get(ex.exercise_entry_id) ?? ex.exercise_entry_id;
      const entry = entriesById.get(targetEntryId);
      if (!entry) return null;
      const entrySets = entry.sets ?? [];
      const sets = ex.sets
        .map((s) => {
          const matched =
            (s.set_id !== null && s.set_id !== undefined
              ? entrySets.find((es) => es.id === s.set_id)
              : undefined) ??
            // A missing stable id means that set was deleted; only a result
            // without one, or a recreated session, may match by number.
            (s.set_id === null ||
            s.set_id === undefined ||
            legacyEntryIdsBeforeRecreate
              ? entrySets.find((es) => es.set_number === s.set_number)
              : undefined);
          if (!matched) return null;
          return {
            ...s,
            set_id: typeof matched.id === 'number' ? matched.id : null,
            set_number: matched.set_number ?? s.set_number,
          };
        })
        .filter((s): s is NonNullable<typeof s> => s !== null);
      if (sets.length === 0) return null;
      return {
        ...ex,
        exercise_entry_id: targetEntryId,
        sets,
      };
    })
    .filter((ex): ex is NonNullable<typeof ex> => ex !== null);

  return { version: 1, exercises };
}

interface SessionActivityDetailInput {
  provider_name?: string;
  detail_type?: string;
  detail_data: unknown;
}

async function writeSessionActivityDetailsWithClient(
  client: PoolClient,
  params: {
    userId: string;
    actingUserId: string;
    presetEntryId: string;
    revision: unknown;
    activityDetails: SessionActivityDetailInput[];
    replaceExisting: boolean;
    legacyEntryIdsBeforeRecreate?: string[] | null;
  }
) {
  const {
    userId,
    actingUserId,
    presetEntryId,
    revision,
    activityDetails,
    replaceExisting,
    legacyEntryIdsBeforeRecreate,
  } = params;

  const validatedForms = activityDetails.map((detail) =>
    assertValidFormCheckDetail(
      detail.detail_type || 'wod_score',
      detail.detail_data
    )
  );

  const groupedSession = await getGroupedExerciseSessionByIdWithClient(
    client,
    userId,
    presetEntryId
  );

  if (replaceExisting) {
    const providersToReplace = new Set<string>();
    if (activityDetails.length > 0) {
      for (const detail of activityDetails) {
        const providerName = detail.provider_name || 'SparkyFitness';
        const detailType = detail.detail_type || 'wod_score';
        providersToReplace.add(`${providerName}::${detailType}`);
      }
    } else {
      providersToReplace.add('SparkyFitness::wod_score');
    }
    for (const item of providersToReplace) {
      const [providerName, detailType] = item.split('::');
      await activityDetailsRepository._deleteActivityDetailsByEntryIdAndProviderWithClient(
        client,
        userId,
        presetEntryId,
        providerName,
        detailType
      );
    }
  }

  for (let i = 0; i < activityDetails.length; i++) {
    const detail = activityDetails[i];
    const providerName = detail.provider_name || 'SparkyFitness';
    const detailType = detail.detail_type || 'wod_score';
    const parsedForm = validatedForms[i];
    const rawDetailData = parsedForm
      ? resolveFormCheckSetIds(
          parsedForm,
          groupedSession,
          legacyEntryIdsBeforeRecreate
        )
      : detail.detail_data;
    await activityDetailsRepository._createActivityDetailWithClient(client, {
      exercise_entry_id: null,
      exercise_preset_entry_id: presetEntryId,
      provider_name: providerName,
      detail_type: detailType,
      detail_data: stampAutosaveMutationReceiptDetailData(
        providerName,
        detailType,
        rawDetailData,
        revision
      ),
      created_by_user_id: actingUserId || userId,
      updated_by_user_id: actingUserId || userId,
    });
  }

  return await getGroupedExerciseSessionByIdWithClient(
    client,
    userId,
    presetEntryId
  );
}

/** Preset exercises with each cardio set's targets kept as its plan (#4344). */
function withPlannedTargets<
  T extends {
    modality?: string | null;
    category?: string | null;
    sets?: TemplateSetTargets[] | null;
  },
>(exercises: T[]) {
  return exercises.map((exercise) => {
    const modality = resolveExerciseModality(
      exercise.modality,
      exercise.category ?? null
    );
    return {
      ...exercise,
      sets: (exercise.sets ?? []).map((set) => ({
        ...set,
        planned: plannedTargetsFromTemplate(set, modality),
      })),
    };
  });
}

async function createGroupedWorkoutSession(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sessionData: any,
  /** Runs inside the create's transaction, so it commits or fails with it. */
  beforeCommit?: (
    client: PoolClient,
    session: PresetSessionResponse
  ) => Promise<void>
) {
  assertExerciseWriteBounds(sessionData, 'Workout session');
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const {
      workout_preset_id,
      entry_date,
      name,
      description,
      notes,
      location,
      source = 'manual',
      exercises,
      workoutPlanAssignmentId = null,
    } = sessionData;
    let presetEntry: any;
    let exerciseDefinitions: any;
    let childEntrySource = source;
    let preserveLegacyPresetDurationFallback = false;

    if (workout_preset_id !== undefined && workout_preset_id !== null) {
      const workoutPreset = await workoutPresetRepository.getWorkoutPresetById(
        workout_preset_id,
        userId
      );
      if (!workoutPreset) {
        throw createServiceError(404, 'Workout preset not found.');
      }
      presetEntry =
        await exercisePresetEntryRepository.createExercisePresetEntryWithClient(
          client,
          userId,
          {
            id: sessionData.id ?? null,
            workout_preset_id,
            name: name || workoutPreset.name,
            description:
              description !== undefined
                ? description
                : workoutPreset.description,
            entry_date,
            notes,
            location: location ?? null,
            source,
            finished_at: sessionData.finished_at ?? null,
          },
          actingUserId
        );

      // Client supplied its own exercise/set structure (e.g. a live
      // workout's Hevy-style placeholders) — use it verbatim. The entry is
      // still tagged to the preset (for recentSessions stats scoping), but
      // keeps its own source and stays nested-edit-able like any other
      // client-authored session, unlike a pure workout_preset_id start
      // (source 'Workout Preset', not in EDITABLE_SOURCES).
      exerciseDefinitions =
        exercises !== undefined
          ? exercises
          : withPlannedTargets(workoutPreset.exercises || []);
      assertExerciseWriteBounds(
        { exercises: exerciseDefinitions },
        'Workout session'
      );

      if (exercises === undefined) {
        childEntrySource = 'Workout Preset';
        preserveLegacyPresetDurationFallback = true;
      }
    } else {
      presetEntry =
        await exercisePresetEntryRepository.createExercisePresetEntryWithClient(
          client,
          userId,
          {
            id: sessionData.id ?? null,
            workout_preset_id: null,
            name,
            description: description ?? null,
            entry_date,
            notes: notes ?? null,
            location: location ?? null,
            source,
            finished_at: sessionData.finished_at ?? null,
          },
          actingUserId
        );
      exerciseDefinitions = exercises || [];
    }

    await createGroupedExerciseEntriesWithClient(
      client,
      userId,
      actingUserId,
      presetEntry.id,
      entry_date,
      exerciseDefinitions,
      {
        entrySource: childEntrySource,
        workoutPlanAssignmentId,
        preserveLegacyPresetDurationFallback,
      }
    );
    const groupedSession =
      sessionData.activity_details && sessionData.activity_details.length > 0
        ? await writeSessionActivityDetailsWithClient(client, {
            userId,
            actingUserId,
            presetEntryId: presetEntry.id,
            revision: presetEntry?.revision,
            activityDetails: sessionData.activity_details,
            replaceExisting: false,
          })
        : await getGroupedExerciseSessionByIdWithClient(
            client,
            userId,
            presetEntry.id
          );
    if (beforeCommit && groupedSession) {
      await beforeCommit(client, groupedSession);
    }
    await client.query('COMMIT');
    return groupedSession;
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', 'Error creating grouped workout session:', error);
    throw error;
  } finally {
    client.release();
  }
}
/**
 * Picks the calorie figure an edited exercise entry should keep.
 *
 * Precedence: a value the client sent is a deliberate override and wins. A
 * saved figure that already differs from `active_calories` is an earlier
 * override — later edits omit `calories_burned` unless the user changes it
 * again, and preferring the measurement would wipe it. Otherwise a device
 * measurement beats the duration-and-sets estimate. Only an entry with no
 * measurement re-derives.
 *
 * The measurement lives in `active_calories`, a telemetry column the entry
 * update preserves. The watch writes the same number to both columns, so
 * they diverge only after an explicit override. Postgres returns `numeric`
 * as a string, hence the parse.
 */
function resolveEditedCaloriesBurned(
  clientCalories: unknown,
  existingEntry:
    { active_calories?: unknown; calories_burned?: unknown } | null | undefined,
  recomputed: number
): number {
  if (typeof clientCalories === 'number') return clientCalories;
  const measured = parseMeasuredCalories(existingEntry?.active_calories);
  const saved = parseMeasuredCalories(existingEntry?.calories_burned);
  if (measured !== undefined && saved !== undefined && saved !== measured) {
    return saved;
  }
  return measured !== undefined ? measured : recomputed;
}

/** Finite nonnegative device measurement. `null`/`''` must not become 0. */
function parseMeasuredCalories(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

async function updateGroupedWorkoutSession(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  presetEntryId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateData: any
) {
  assertExerciseWriteBounds(updateData, 'Workout session update');
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    const existingSession = await getGroupedExerciseSessionByIdWithClient(
      client,
      userId,
      presetEntryId,
      // Child rows are about to be rewritten from this snapshot. Lock them
      // so a watch flush cannot commit newer HR or calories in between.
      updateData.exercises !== undefined
    );
    if (!existingSession) {
      throw createServiceError(404, 'Exercise preset entry not found.');
    }
    // #1995 phase 1 lifecycle: when the client presents the revision it last
    // saw, a mismatch means another device flushed edits in between. Refuse
    // with 409 instead of letting this snapshot silently overwrite them.
    if (
      updateData.revision !== undefined &&
      Number(existingSession.revision) !== Number(updateData.revision)
    ) {
      throw createServiceError(
        409,
        'This workout session was modified by another device or tab. Reload it before saving.'
      );
    }
    const updatedPresetEntry =
      await exercisePresetEntryRepository.updateExercisePresetEntryWithClient(
        client,
        presetEntryId,
        userId,
        {
          name: updateData.name,
          description: updateData.description,
          notes: updateData.notes,
          location: updateData.location,
          entry_date: updateData.entry_date,
          // Lifecycle transition (see migration 20261110120000): a timestamp
          // ends the session, null reopens a partial one, absent leaves it.
          finished_at: updateData.finished_at,
          // Pins the revision read above so the bump is atomic: if another
          // writer committed in between, the repository UPDATE misses and
          // returns null, which we refuse with 409 below instead of
          // silently overwriting the other device's edits.
          expected_revision: updateData.revision,
        }
      );
    if (updateData.revision !== undefined && !updatedPresetEntry) {
      throw createServiceError(
        409,
        'This workout session was modified by another device or tab. Reload it before saving.'
      );
    }
    const targetEntryDate = updateData.entry_date || existingSession.entry_date;
    if (targetEntryDate !== existingSession.entry_date) {
      // Moving the session ends its link. Cleared before the capture below, so
      // the edit does not put the moved entries back in it.
      await captureSessionCalorieLinkWithClient(client, userId, presetEntryId);
      await clearCalorieLinksForPresetEntryWithClient(
        client,
        userId,
        presetEntryId
      );
    }
    let legacyEntryIdsBeforeRecreate: string[] | null = null;
    if (updateData.exercises !== undefined) {
      if (!canEditGroupedWorkout(existingSession.source)) {
        throw createServiceError(
          409,
          'Nested exercise editing is only supported for manual, sparky, or workout plan sessions.'
        );
      }

      // A linked session stays linked while exercises are added or removed.
      const calorieLink = await captureSessionCalorieLinkWithClient(
        client,
        userId,
        presetEntryId
      );

      const incomingExercises = updateData.exercises;
      // Any stable entry UUID is enough to reconcile in place. New
      // occurrences omit id; mixed payloads used to 400 and force the
      // client to strip every id, which then reattached telemetry by
      // exercise_id. Keep ids that exist, create the ones that don't.
      const useReconcile = incomingExercises.some(
        (e: { id?: unknown }) => typeof e.id === 'string'
      );

      // Capture the workout plan assignment before any child rows are deleted:
      // the assignment id lives on exercise_entries, so once delete-and-recreate
      // removes them there is nothing left to recover it from. Returns null for
      // sessions that never came from a workout plan.
      const workoutPlanAssignmentId =
        await exerciseEntryDb.getWorkoutPlanAssignmentIdByPresetEntryIdWithClient(
          client,
          userId,
          presetEntryId
        );

      if (!useReconcile) {
        // No string ids means we cannot match replacements to prior rows.
        // Deleting would drop measured calories / HR / zones. Current
        // clients send ids (mixed is allowed); older all-id-absent payloads
        // are refused when the session already has watch telemetry.
        const hasWatchTelemetry = (existingSession.exercises || []).some(
          (ex: {
            avg_heart_rate?: unknown;
            max_heart_rate?: unknown;
            active_calories?: unknown;
          }) =>
            (ex?.avg_heart_rate !== null &&
              ex?.avg_heart_rate !== undefined &&
              ex?.avg_heart_rate !== '') ||
            (ex?.max_heart_rate !== null &&
              ex?.max_heart_rate !== undefined &&
              ex?.max_heart_rate !== '') ||
            parseMeasuredCalories(ex?.active_calories) !== undefined
        );
        if (hasWatchTelemetry) {
          throw createServiceError(
            409,
            'Exercise entry ids are required to edit a session with watch telemetry.'
          );
        }
        legacyEntryIdsBeforeRecreate = (existingSession.exercises || []).map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => e.id as string
        );
        await exerciseEntryDb.deleteExerciseEntriesByPresetEntryIdWithClient(
          client,
          userId,
          presetEntryId
        );

        await createGroupedExerciseEntriesWithClient(
          client,
          userId,
          actingUserId,
          presetEntryId,
          targetEntryDate,
          incomingExercises,
          {
            entrySource: existingSession.source,
            workoutPlanAssignmentId,
          }
        );
      } else {
        const existingExercises = existingSession.exercises || [];
        const existingById = new Map(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          existingExercises.map((e: any) => [e.id, e])
        );

        const incomingIdSet = new Set(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          incomingExercises.map((e: any) => e.id)
        );
        const toDelete = existingExercises.filter(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (e: any) => !incomingIdSet.has(e.id)
        );
        for (const e of toDelete) {
          await exerciseEntryDb._deleteExerciseEntryWithClient(
            client,
            userId,
            e.id
          );
        }

        for (const ex of incomingExercises) {
          // An incoming id the session doesn't already have is a client-added
          // exercise: a new app mints a uuid on add and sends it through the
          // reconcile path. Create the entry under this preset entry with that
          // client uuid, then skip the update/reconcile-sets path below — the
          // create already inserts its sets, so falling through would
          // double-insert them.
          if (typeof ex.id !== 'string' || !existingById.has(ex.id)) {
            await createGroupedExerciseEntriesWithClient(
              client,
              userId,
              actingUserId,
              presetEntryId,
              targetEntryDate,
              [ex],
              {
                entrySource: existingSession.source,
                workoutPlanAssignmentId,
              }
            );
            continue;
          }

          // Reuse prepareExerciseEntryForCreate so calories_burned is
          // recomputed from the new duration/sets the same way the legacy
          // delete-and-recreate path does — otherwise the helper would
          // preserve the stale value.
          const preparedEntry = await prepareExerciseEntryForCreate(userId, {
            exercise_id: ex.exercise_id,
            entry_date: targetEntryDate,
            notes: ex.notes ?? null,
            sets: ex.sets || [],
            duration_minutes: deriveDurationMinutes(ex),
            ...(typeof ex.calories_burned === 'number'
              ? { calories_burned: ex.calories_burned }
              : {}),
            sort_order: ex.sort_order ?? 0,
            superset_group: ex.superset_group ?? null,
            distance: ex.distance,
            avg_heart_rate: ex.avg_heart_rate,
          });

          await exerciseEntryDb._updateExerciseEntryWithClient(
            client,
            ex.id,
            userId,
            {
              exercise_id: preparedEntry.exercise_id,
              notes: preparedEntry.notes,
              sort_order: preparedEntry.sort_order ?? 0,
              superset_group: preparedEntry.superset_group ?? null,
              // The grouped request has no entry-level distance, so
              // preparedEntry.distance is the set-derived total; preserve the
              // existing value when no set carries a distance.
              distance:
                preparedEntry.distance ??
                existingById.get(ex.id)?.distance ??
                null,
              avg_heart_rate:
                existingById.get(ex.id)?.avg_heart_rate ??
                preparedEntry.avg_heart_rate,
              duration_minutes: preparedEntry.duration_minutes,
              calories_burned: resolveEditedCaloriesBurned(
                ex.calories_burned,
                existingById.get(ex.id),
                preparedEntry.calories_burned
              ),
              entry_date: targetEntryDate,
              // Preserve when omitted; explicit null clears the time of day.
              entry_time: ex.entry_time,
            },
            actingUserId,
            existingById.get(ex.id)?.source ?? existingSession.source
          );

          await exerciseEntryDb._reconcileExerciseEntrySetsWithClient(
            client,
            ex.id,
            ex.sets || []
          );
        }
      }
      if (calorieLink) {
        await restoreSessionCalorieLinkWithClient(
          client,
          userId,
          presetEntryId,
          calorieLink
        );
      }
    } else if (
      updateData.entry_date !== undefined &&
      updateData.entry_date !== existingSession.entry_date
    ) {
      await exerciseEntryDb.updateExerciseEntriesDateByPresetEntryIdWithClient(
        client,
        userId,
        presetEntryId,
        updateData.entry_date,
        actingUserId
      );
    }
    const groupedSession =
      updateData.activity_details !== undefined
        ? await writeSessionActivityDetailsWithClient(client, {
            userId,
            actingUserId,
            presetEntryId,
            revision: updatedPresetEntry?.revision,
            activityDetails: updateData.activity_details,
            replaceExisting: true,
            legacyEntryIdsBeforeRecreate,
          })
        : await getGroupedExerciseSessionByIdWithClient(
            client,
            userId,
            presetEntryId
          );
    await client.query('COMMIT');
    return groupedSession;
  } catch (error) {
    await client.query('ROLLBACK');
    log('error', 'Error updating grouped workout session:', error);
    throw error;
  } finally {
    client.release();
  }
}
async function logWorkoutPresetGrouped(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  userId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actingUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  workoutPresetId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  entryDate: any,
  options = {}
) {
  return createGroupedWorkoutSession(userId, actingUserId, {
    workout_preset_id: workoutPresetId,
    entry_date: entryDate,
    ...options,
  });
}
async function getActivityDetailsByExerciseEntryIdAndProvider(
  authenticatedUserId: string,
  entryId: string,
  providerName: unknown
) {
  try {
    let activityDetails: Awaited<
      ReturnType<
        typeof activityDetailsRepository.getActivityDetailsByEntryOrPresetId
      >
    > = [];
    // First, try to find an exercise entry with the given ID
    const exerciseEntry = await exerciseEntryDb.getExerciseEntryById(
      entryId,
      authenticatedUserId
    );
    let targetId = entryId; // Default to the provided entryId
    if (exerciseEntry) {
      // If it's an exercise entry and linked to a preset, use the preset ID
      if (exerciseEntry.exercise_preset_entry_id) {
        targetId = exerciseEntry.exercise_preset_entry_id;
        activityDetails =
          await activityDetailsRepository.getActivityDetailsByEntryOrPresetId(
            authenticatedUserId,
            null,
            targetId
          );
      } else {
        // If it's an exercise entry but not linked to a preset, use its own ID
        activityDetails =
          await activityDetailsRepository.getActivityDetailsByEntryOrPresetId(
            authenticatedUserId,
            targetId,
            null
          );
      }
    } else {
      // If not an exercise entry, try to find an exercise preset entry with the given ID
      const presetEntry =
        await exercisePresetEntryRepository.getExercisePresetEntryById(
          entryId,
          authenticatedUserId
        );
      if (presetEntry) {
        targetId = entryId; // The provided ID is already a preset entry ID
        activityDetails =
          await activityDetailsRepository.getActivityDetailsByEntryOrPresetId(
            authenticatedUserId,
            null,
            targetId
          );
      }
    }
    const normalize = (p: unknown) =>
      typeof p === 'string' ? p.trim().toLowerCase() : '';
    const req = normalize(providerName);
    const matchesProvider = (stored: unknown) => {
      const s = normalize(stored);
      if (s === req) return true;
      if (
        (s === 'garmin' || s === 'garmin_fit') &&
        (req === 'garmin' || req === 'garmin_fit')
      ) {
        return true;
      }
      return false;
    };

    // Find the full_activity_data and full_workout_data for the given provider
    const activityData = activityDetails.find(
      (detail) =>
        matchesProvider(detail.provider_name) &&
        detail.detail_type === 'full_activity_data'
    );
    const workoutData = activityDetails.find(
      (detail) =>
        matchesProvider(detail.provider_name) &&
        detail.detail_type === 'full_workout_data'
    );
    // Return a composite object containing both, if they exist
    if (activityData || workoutData) {
      return {
        activity: activityData ? activityData.detail_data : null,
        workout: workoutData ? workoutData.detail_data : null,
      };
    }
    return null;
  } catch (error) {
    log(
      'error',
      `Error fetching activity details for entry ${entryId} from provider ${providerName} by user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExercisesNeedingReview(authenticatedUserId: any) {
  try {
    const exercisesNeedingReview =
      await exerciseRepository.getExercisesNeedingReview(authenticatedUserId);
    return exercisesNeedingReview;
  } catch (error) {
    log(
      'error',
      `Error getting exercises needing review for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function updateExerciseEntriesSnapshot(
  authenticatedUserId: string,
  exerciseId: string
) {
  try {
    // Fetch the latest exercise details
    const exercise = await exerciseDb.getExerciseById(
      exerciseId,
      authenticatedUserId
    );
    if (!exercise) {
      throw new Error('Exercise not found.');
    }
    // Construct the new snapshot data
    const newSnapshotData = {
      exercise_name: exercise.name,
      calories_per_hour: exercise.calories_per_hour,
      modality: exercise.modality,
      health_activity_type: exercise.health_activity_type ?? null,
      load_convention: exercise.load_convention,
    };
    // Update all relevant exercise entries for the authenticated user
    await exerciseRepository.updateExerciseEntriesSnapshot(
      authenticatedUserId,
      exerciseId,
      newSnapshotData
    );
    // Clear any ignored updates for this exercise for this user
    await exerciseRepository.clearUserIgnoredUpdate(
      authenticatedUserId,
      exerciseId
    );
    return { message: 'Exercise entries updated successfully.' };
  } catch (error) {
    log(
      'error',
      `Error updating exercise entries snapshot for user ${authenticatedUserId}, exercise ${exerciseId}:`,
      error
    );
    throw error;
  }
}

async function importExercisesFromJson(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  authenticatedUserId: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exercisesArray: any,
  options: { signal?: AbortSignal } = {}
) {
  let createdCount = 0;
  let updatedCount = 0;
  let failedCount = 0;
  const failedRows = [];
  const duplicates = [];
  const imageDeadlineAt = Date.now() + 120_000;
  assertImportImageLimits(exercisesArray);
  for (const exerciseData of exercisesArray) {
    if (options.signal?.aborted) break;
    try {
      const exerciseName = exerciseData.name ? exerciseData.name.trim() : null;
      if (!exerciseName) {
        failedCount++;
        failedRows.push({
          row: exerciseData,
          reason: 'Exercise name is required.',
        });
        continue;
      }
      const primaryMuscles = exerciseData.primary_muscles
        ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
          exerciseData.primary_muscles.split(',').map((m: any) => m.trim())
        : [];
      if (primaryMuscles.length === 0) {
        failedCount++;
        failedRows.push({
          row: exerciseData,
          reason: 'Primary muscles are required.',
        });
        continue;
      }
      const sourceId = exerciseName.toLowerCase().replace(/\s/g, '_');
      const newExerciseData = {
        name: exerciseName,
        description: exerciseData.description || null,
        instructions: exerciseData.instructions
          ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
            exerciseData.instructions.split(',').map((i: any) => i.trim())
          : [],
        category: exerciseData.category || null,
        force: exerciseData.force || null,
        level: exerciseData.level || null,
        mechanic: exerciseData.mechanic || null,
        equipment: exerciseData.equipment
          ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
            exerciseData.equipment.split(',').map((e: any) => e.trim())
          : [],
        primary_muscles: primaryMuscles,
        secondary_muscles: exerciseData.secondary_muscles
          ? // eslint-disable-next-line @typescript-eslint/no-explicit-any
            exerciseData.secondary_muscles.split(',').map((m: any) => m.trim())
          : [],
        // toNumber (not parseFloat) so a locale-comma decimal parses
        // correctly instead of silently truncating — same fix as the CSV
        // import path above.
        calories_per_hour:
          exerciseData.calories_per_hour !== undefined &&
          exerciseData.calories_per_hour !== null &&
          exerciseData.calories_per_hour !== ''
            ? (toNumber(String(exerciseData.calories_per_hour)) ?? null)
            : null,
        user_id: authenticatedUserId,
        is_custom: exerciseData.is_custom === true,
        shared_with_public: exerciseData.shared_with_public === true,
        source: 'CSV_Import', // Indicate that it came from a CSV import via the UI
        source_id: sourceId,
      };
      // Handle images: download and store local paths
      if (exerciseData.images) {
        const imageUrls = exerciseImportImageUrls(exerciseData.images);
        const localImagePaths = [];
        const exerciseFolderName = exerciseName.replace(/[^a-zA-Z0-9]/g, '_');
        for (const imageUrl of imageUrls) {
          if (options.signal?.aborted || Date.now() >= imageDeadlineAt) break;
          try {
            const localPath = await downloadImage(
              imageUrl,
              exerciseFolderName,
              'exercises',
              { deadlineAt: imageDeadlineAt, signal: options.signal }
            );
            localImagePaths.push(localPath);
          } catch (imgError) {
            log(
              'error',
              `Failed to download image ${imageUrl} for exercise ${exerciseName}:`,
              imgError
            );
            // Continue without this image, but log the error
          }
        }
        // @ts-expect-error TS(2339): Property 'images' does not exist on type '{ name: ... Remove this comment to see the full error message
        newExerciseData.images = localImagePaths;
      } else {
        // @ts-expect-error TS(2339): Property 'images' does not exist on type '{ name: ... Remove this comment to see the full error message
        newExerciseData.images = [];
      }
      const existingExercise = await exerciseDb.searchExercises(
        exerciseName,
        authenticatedUserId,
        [],
        []
      );
      if (existingExercise && existingExercise.length > 0) {
        // Check for exact duplicate before updating
        const isDuplicate = existingExercise.some(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (ex: any) => ex.name.toLowerCase() === exerciseName.toLowerCase()
        );
        if (isDuplicate) {
          duplicates.push({
            name: exerciseName,
            reason: 'Exercise with this name already exists.',
          });
          failedCount++;
          failedRows.push({
            row: exerciseData,
            reason: 'Duplicate exercise name.',
          });
          continue;
        }
        // Assuming the first match is the one to update
        await exerciseDb.updateExercise(
          existingExercise[0].id,
          authenticatedUserId,
          newExerciseData
        );
        updatedCount++;
      } else {
        await exerciseDb.createExercise(newExerciseData);
        createdCount++;
      }
    } catch (rowError) {
      failedCount++;
      // @ts-expect-error TS(2571): Object is of type 'unknown'.
      failedRows.push({ row: exerciseData, reason: rowError.message });
      log(
        'error',
        `Error processing exercise data for user ${authenticatedUserId}:`,
        rowError
      );
    }
  }
  if (duplicates.length > 0) {
    const error = new Error('Duplicate exercises found.');
    // @ts-expect-error TS(2339): Property 'status' does not exist on type 'Error'.
    error.status = 409; // Conflict
    // @ts-expect-error TS(2339): Property 'data' does not exist on type 'Error'.
    error.data = { duplicates };
    throw error;
  }
  return {
    message: 'Exercise import complete.',
    created: createdCount,
    updated: updatedCount,
    failed: failedCount,
    failedRows: failedRows,
  };
}
export { getExerciseById };
export { getOrCreateActiveCaloriesExercise };
export { getExercisesWithPagination };
export { searchExercises };
export { searchExercisesPaginated };
export { getExerciseStats };
export { getExerciseStatsBatch };
export { getAvailableEquipment };
export { getAvailableMuscleGroups };
/**
 * Postgres unique-violation on the diary entry's primary key: the
 * client-minted id is already taken, by this user (a repeated create) or by
 * someone else.
 */
function isExerciseEntryIdTaken(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const pgError = error as { code?: unknown; constraint?: unknown };
  return (
    pgError.code === '23505' && pgError.constraint === 'exercise_entries_pkey'
  );
}

/**
 * Creates a diary exercise entry, or, when the data carries a client-minted
 * `id` this user has already created, returns that stored entry untouched
 * (`replayed: true`). A phone that never heard the answer to its first create
 * (a run saved offline and uploaded later) can send it again without making a
 * second entry. Without an `id` it behaves exactly like `createExerciseEntry`.
 */
async function createOrReplayExerciseEntry(
  authenticatedUserId: string,
  actingUserId: string,
  entryData: CreateExerciseEntryRequest,
  options: { skipDuplicateCheck?: boolean; entrySource?: string } = {}
): Promise<{
  entry: Awaited<ReturnType<typeof createExerciseEntry>>;
  replayed: boolean;
}> {
  const clientEntryId: string | null = entryData.id ?? null;
  const findOwn = async () => {
    if (clientEntryId === null) return null;
    const existing = await exerciseEntryDb.getExerciseEntryById(
      clientEntryId,
      authenticatedUserId
    );
    return existing && existing.user_id === authenticatedUserId
      ? existing
      : null;
  };
  const stored = await findOwn();
  if (stored) return { entry: stored, replayed: true };
  // An entry tied to a workout plan assignment is merged into the one already
  // logged for that assignment and date, which would overwrite another entry
  // and never store this id, so a repeat could not be recognised.
  if (clientEntryId !== null && entryData.workout_plan_assignment_id) {
    throw createServiceError(
      400,
      'An entry with its own id cannot be tied to a workout plan assignment.'
    );
  }
  try {
    const entry = await createExerciseEntry(
      authenticatedUserId,
      actingUserId,
      entryData,
      options
    );
    return { entry, replayed: false };
  } catch (error) {
    if (clientEntryId === null || !isExerciseEntryIdTaken(error)) throw error;
    // Taken between the lookup and the insert: this user's own copy (two
    // copies of one create racing) or somebody else's, which row-level
    // security hides from the lookup.
    const racing = await findOwn();
    if (racing) return { entry: racing, replayed: true };
    throw createServiceError(
      409,
      'A diary entry with this id cannot be created.'
    );
  }
}
export { createExercise };
export { createExerciseEntry };
export { createOrReplayExerciseEntry };
export { getExerciseEntryById };
export { updateExerciseEntry };
export { deleteExerciseEntry };
export { updateExercise };
export { deleteExercise };
export type { LibraryDeleteMode as ExerciseDeleteMode };
export { addFreeExerciseDBExerciseToUserExercises };
export { getSuggestedExercises };
export { searchExternalExercises };
export { addExternalExerciseToUserExercises };
export { addNutritionixExerciseToUserExercises };
export { getExerciseDeletionImpact };
export { getExerciseProgressData };
export { getExerciseHistory };
export { getRecentExercises };
export { getTopExercises };
export { importExercisesFromCSV };
export { importExercisesFromJson };
export { getExercisesNeedingReview };
export { updateExerciseEntriesSnapshot };
export { getActivityDetailsByExerciseEntryIdAndProvider };
export { logWorkoutPresetGrouped };
export { createGroupedWorkoutSession };
export { createOrReplayGroupedWorkoutSession };
export { updateGroupedWorkoutSession };
export { getGroupedWorkoutSessionById };
export default {
  getExerciseById,
  getOrCreateActiveCaloriesExercise,
  getExercisesWithPagination,
  searchExercises,
  searchExercisesPaginated,
  getExerciseStats,
  getExerciseStatsBatch,
  getAvailableEquipment,
  getAvailableMuscleGroups,
  createExercise,
  createExerciseEntry,
  createOrReplayExerciseEntry,
  getExerciseEntryById,
  updateExerciseEntry,
  deleteExerciseEntry,
  updateExercise,
  deleteExercise,
  addFreeExerciseDBExerciseToUserExercises,
  getSuggestedExercises,
  searchExternalExercises,
  addExternalExerciseToUserExercises,
  addNutritionixExerciseToUserExercises,
  getExerciseDeletionImpact,
  getExerciseProgressData,
  getExerciseHistory,
  getRecentExercises,
  getTopExercises,
  importExercisesFromCSV,
  importExercisesFromJson,
  getExercisesNeedingReview,
  updateExerciseEntriesSnapshot,
  getActivityDetailsByExerciseEntryIdAndProvider,
  logWorkoutPresetGrouped,
  createGroupedWorkoutSession,
  createOrReplayGroupedWorkoutSession,
  updateGroupedWorkoutSession,
  getGroupedWorkoutSessionById,
};
