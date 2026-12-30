import type { PoolClient } from 'pg';
import workoutPlanTemplateRepository from '../models/workoutPlanTemplateRepository.js';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import exerciseRepository from '../models/exerciseRepository.js';
import { getClient } from '../db/poolManager.js';
import {
  createExerciseEntriesFromTemplate,
  deleteExerciseEntriesByTemplateIdWithClient,
  WORKOUT_PLAN_ENTRY_SOURCE,
} from '../models/exerciseTemplate.js';
import {
  deleteWorkoutPlanTemplateWithClient,
  updateWorkoutPlanTemplateWithClient,
  type WorkoutPlanTemplateRow,
} from '../models/workoutPlanTemplateRepository.js';
import { log } from '../config/logging.js';
import { resolveTemplateStartDay } from '../utils/timezoneLoader.js';
import {
  acquireWorkoutPresetLocks,
  canonicalWorkoutPresetId,
  markWorkoutPresetLockClientForDiscard,
  releaseWorkoutPresetLocks,
  withWorkoutPlanTemplateSessionLock,
  withWorkoutPresetSessionLocks,
  workoutPresetLockKey,
} from '../utils/workoutPresetLocks.js';
import {
  addDays,
  compareDays,
  dayOfWeek,
  isDayString,
  EXERCISE_ENTRY_MAX_SETS,
  MAX_PLAN_ASSIGNMENTS,
  trainingDaysSchema,
  WORKOUT_PLAN_MAX_GENERATED_SETS,
  WORKOUT_PLAN_MAX_TOTAL_SETS,
} from '@workspace/shared';
import { toolDateRangeError } from '../ai/tools/schemas/common.js';

export interface WorkoutPlanAssignmentSetInput {
  id?: number | string | null;
  set_number: number;
  set_type?: string | null;
  reps?: number | null;
  weight?: number | null;
  duration?: number | null;
  rest_time?: number | null;
  notes?: string | null;
}

export interface WorkoutPlanAssignmentInput {
  id?: number | string | null;
  day_of_week?: number | null;
  session_index?: number | null;
  session_name?: string | null;
  workout_preset_id?: number | string | null;
  exercise_id?: string | null;
  sort_order?: number | null;
  sets?: WorkoutPlanAssignmentSetInput[] | null;
}

export interface CreateWorkoutPlanTemplateInput {
  plan_name: string;
  description?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  is_active?: boolean | null;
  schedule_type?: 'weekly' | 'sequential';
  entry_mode?: 'prompt' | 'prefill';
  /**
   * Weekdays a sequential plan is trained on, 0 = Sunday; empty clears them.
   * A weekly plan has its days on the assignments, so it stores none.
   */
  training_days?: number[] | null;
  assignments?: WorkoutPlanAssignmentInput[] | null;
  currentClientDate?: string | null;
}

export interface UpdateWorkoutPlanTemplateInput {
  plan_name?: string;
  description?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  is_active?: boolean | null;
  schedule_type?: 'weekly' | 'sequential';
  entry_mode?: 'prompt' | 'prefill';
  /**
   * Weekdays a sequential plan is trained on, 0 = Sunday; empty clears them.
   * A weekly plan has its days on the assignments, so it stores none.
   */
  training_days?: number[] | null;
  assignments?: WorkoutPlanAssignmentInput[] | null;
  currentClientDate?: string | null;
}

/**
 * The training days to store: undefined leaves the stored ones alone (an older
 * app that does not know the field), null or an empty list clears them.
 */
function resolveTrainingDays(
  trainingDays: unknown,
  scheduleType: 'weekly' | 'sequential'
): number[] | undefined {
  if (scheduleType !== 'sequential') return [];
  if (trainingDays === undefined) return undefined;
  if (trainingDays === null) return [];
  const parsed = trainingDaysSchema.safeParse(trainingDays);
  if (!parsed.success) {
    throw Object.assign(
      new Error('training_days must be weekdays from 0 (Sunday) to 6.'),
      { status: 400 }
    );
  }
  return parsed.data;
}

function toDayString(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const day = value.toISOString().slice(0, 10);
    return isDayString(day) ? day : null;
  }
  const day = String(value).trim();
  return isDayString(day) ? day : null;
}

function invalidWorkoutPlanDateError(field: 'start_date' | 'end_date'): Error {
  return Object.assign(new Error(`${field} must be a YYYY-MM-DD date.`), {
    status: 400,
  });
}

function assertWorkoutPlanDateRange(
  startDate: string | Date | null | undefined,
  endDate: string | Date | null | undefined,
  today: string
): void {
  const hasStart =
    startDate !== null &&
    startDate !== undefined &&
    !(typeof startDate === 'string' && startDate.trim() === '');
  const hasEnd =
    endDate !== null &&
    endDate !== undefined &&
    !(typeof endDate === 'string' && endDate.trim() === '');
  let start = today;
  if (hasStart) {
    const parsedStart = toDayString(startDate);
    if (!parsedStart) throw invalidWorkoutPlanDateError('start_date');
    start = parsedStart;
  }
  if (!hasEnd) return;
  const end = toDayString(endDate);
  if (!end) throw invalidWorkoutPlanDateError('end_date');
  const rangeError = toolDateRangeError(start, end);
  if (rangeError) {
    throw Object.assign(new Error(rangeError), { status: 400 });
  }
}

function countPresetSets(
  preset: { exercises?: { sets?: unknown[] }[] } | null | undefined
): number {
  const exercises = preset?.exercises ?? [];
  if (exercises.length === 0) return 1;
  return exercises.reduce(
    (total, exercise) =>
      total +
      Math.max(Array.isArray(exercise.sets) ? exercise.sets.length : 0, 1),
    0
  );
}

function assertWorkoutPlanAssignmentBounds(
  assignments: WorkoutPlanAssignmentInput[]
): void {
  if (!Array.isArray(assignments)) {
    throw new Error('Workout plan assignments must be an array.');
  }
  if (assignments.length > MAX_PLAN_ASSIGNMENTS) {
    throw new Error(
      `Workout plan may contain at most ${MAX_PLAN_ASSIGNMENTS} assignments.`
    );
  }
  let totalSets = 0;
  for (const assignment of assignments) {
    const sets = assignment.sets ?? [];
    if (!Array.isArray(sets) || sets.length > EXERCISE_ENTRY_MAX_SETS) {
      throw new Error(
        `Each workout plan assignment may contain at most ${EXERCISE_ENTRY_MAX_SETS} sets.`
      );
    }
    // A standalone exercise with no planned sets still counts as one item
    // toward the budget; a preset assignment's exercises are counted once the
    // preset is expanded below.
    totalSets += assignment.workout_preset_id
      ? sets.length
      : Math.max(sets.length, 1);
  }
  if (totalSets > WORKOUT_PLAN_MAX_TOTAL_SETS) {
    throw new Error(
      `Workout plan may contain at most ${WORKOUT_PLAN_MAX_TOTAL_SETS} sets in all.`
    );
  }
}

async function validateAndNormalizeAssignments(
  assignments: WorkoutPlanAssignmentInput[],
  scheduleType: 'weekly' | 'sequential',
  userId: string,
  existingClient?: PoolClient
): Promise<Map<WorkoutPlanAssignmentInput, number>> {
  const weights = new Map<WorkoutPlanAssignmentInput, number>();
  const presetCache = new Map<
    string,
    { exercises?: { sets?: unknown[] }[] } | null
  >();
  let totalSets = 0;
  for (const assignment of assignments) {
    if (scheduleType === 'weekly') {
      if (
        assignment.day_of_week === undefined ||
        assignment.day_of_week === null ||
        assignment.day_of_week < 0 ||
        assignment.day_of_week > 6
      ) {
        throw new Error(
          'Weekly workout plan assignments must have a valid day_of_week (0-6).'
        );
      }
    } else if (scheduleType === 'sequential') {
      assignment.day_of_week = null;
    }
    const assignmentSets = Array.isArray(assignment.sets)
      ? assignment.sets.length
      : 0;
    let weightedSets = assignment.workout_preset_id
      ? assignmentSets
      : Math.max(assignmentSets, 1);
    totalSets += weightedSets;
    if (assignment.workout_preset_id) {
      const cacheKey = workoutPresetLockKey(assignment.workout_preset_id);
      if (!presetCache.has(cacheKey)) {
        presetCache.set(
          cacheKey,
          await workoutPresetRepository.getWorkoutPresetById(
            assignment.workout_preset_id,
            userId,
            existingClient
          )
        );
      }
      const preset = presetCache.get(cacheKey) ?? null;
      if (!preset) {
        throw new Error(
          `Workout Preset with ID ${assignment.workout_preset_id} not found.`
        );
      }
      const presetSets = countPresetSets(preset);
      totalSets += presetSets;
      weightedSets += presetSets;
    }
    weights.set(assignment, weightedSets);
    if (totalSets > WORKOUT_PLAN_MAX_TOTAL_SETS) {
      throw new Error(
        `Workout plan may contain at most ${WORKOUT_PLAN_MAX_TOTAL_SETS} sets in all.`
      );
    }
    if (assignment.exercise_id) {
      const exercise = await exerciseRepository.getExerciseById(
        assignment.exercise_id,
        userId,
        existingClient
      );
      if (!exercise) {
        throw new Error(
          `Exercise with ID ${assignment.exercise_id} not found.`
        );
      }
    }
  }
  return weights;
}

async function assertReferencedPresetsAccessible(
  assignments: WorkoutPlanAssignmentInput[],
  userId: string
): Promise<void> {
  const requestedByCanonical = new Map<string, Array<number | string>>();
  for (const assignment of assignments) {
    const presetId = assignment.workout_preset_id;
    if (
      presetId === null ||
      presetId === undefined ||
      (typeof presetId === 'string' && presetId.trim() === '')
    ) {
      continue;
    }
    const canonical = canonicalWorkoutPresetId(presetId);
    if (!canonical || canonical.startsWith('-')) {
      throw new Error(`Workout Preset with ID ${presetId} not found.`);
    }
    const ids = requestedByCanonical.get(canonical) ?? [];
    ids.push(presetId);
    requestedByCanonical.set(canonical, ids);
  }
  if (requestedByCanonical.size === 0) return;
  const canonicalIds = [...requestedByCanonical.keys()];
  const accessible = new Set<string>();
  const lookup = (
    workoutPresetRepository as typeof workoutPresetRepository & {
      getAccessibleWorkoutPresetIds?: (
        ids: ReadonlyArray<number | string>,
        userId: string
      ) => Promise<string[]>;
    }
  ).getAccessibleWorkoutPresetIds;
  if (typeof lookup === 'function') {
    for (const id of await lookup(canonicalIds, userId)) {
      accessible.add(String(id));
    }
  } else {
    // Fallback for lightweight repository mocks that only provide the full read.
    for (const canonical of canonicalIds) {
      const preset = await workoutPresetRepository.getWorkoutPresetById(
        canonical,
        userId
      );
      if (preset) accessible.add(canonical);
    }
  }
  for (const [canonical, rawIds] of requestedByCanonical) {
    if (!accessible.has(canonical)) {
      throw new Error(`Workout Preset with ID ${rawIds[0]} not found.`);
    }
  }
}

async function getAssignmentSetWeights(
  assignments: WorkoutPlanAssignmentInput[],
  userId: string,
  existingClient?: PoolClient
): Promise<Map<WorkoutPlanAssignmentInput, number>> {
  const weights = new Map<WorkoutPlanAssignmentInput, number>();
  const presetCache = new Map<
    string,
    { exercises?: { sets?: unknown[] }[] } | null
  >();
  for (const assignment of assignments) {
    const assignmentSets = Array.isArray(assignment.sets)
      ? assignment.sets.length
      : 0;
    let weightedSets = assignment.workout_preset_id
      ? assignmentSets
      : Math.max(assignmentSets, 1);
    if (assignment.workout_preset_id) {
      const cacheKey = workoutPresetLockKey(assignment.workout_preset_id);
      if (!presetCache.has(cacheKey)) {
        presetCache.set(
          cacheKey,
          await workoutPresetRepository.getWorkoutPresetById(
            assignment.workout_preset_id,
            userId,
            existingClient
          )
        );
      }
      const preset = presetCache.get(cacheKey) ?? null;
      if (!preset) {
        throw new Error(
          `Workout Preset with ID ${assignment.workout_preset_id} not found.`
        );
      }
      weightedSets += countPresetSets(preset);
    }
    weights.set(assignment, weightedSets);
  }
  return weights;
}

interface RetainedEntryRow {
  workout_plan_assignment_id: number | string;
  entry_date: string;
}

/**
 * Assignment-days that cleanup keeps and regeneration skips: completed or
 * edited workouts and today's legacy manual rows. Counts only rows that will
 * be regenerated so the update budget matches what `createExerciseEntriesFromTemplate`
 * will actually write.
 */
async function getRetainedAssignmentDays(
  client: PoolClient,
  userId: string,
  assignments: WorkoutPlanAssignmentInput[],
  windowStart: string
): Promise<Set<string>> {
  const assignmentIds = [
    ...new Set(
      assignments
        .map((assignment) => assignment.id)
        .filter(
          (id): id is number | string =>
            id !== null &&
            id !== undefined &&
            id !== '' &&
            Number.isInteger(Number(id))
        )
        .map((id) => Number(id))
    ),
  ];
  if (assignmentIds.length === 0) return new Set();
  const result = await client.query(
    `SELECT DISTINCT ee.workout_plan_assignment_id,
            to_char(ee.entry_date, 'YYYY-MM-DD') AS entry_date
     FROM exercise_entries ee
     LEFT JOIN exercise_preset_entries epe
       ON epe.id = ee.exercise_preset_entry_id
     WHERE ee.user_id = $1
       AND ee.entry_date >= $2
       AND ee.workout_plan_assignment_id = ANY($3::int[])
       AND (
         (ee.exercise_preset_entry_id IS NOT NULL AND (
           epe.id IS NULL
           OR epe.source IS DISTINCT FROM $4
           OR epe.finished_at IS NOT NULL
           OR epe.updated_at > epe.created_at
           OR EXISTS (
             SELECT 1 FROM exercise_entries edited
             WHERE edited.exercise_preset_entry_id = epe.id
               AND edited.updated_at > edited.created_at
           )
           OR EXISTS (
             SELECT 1 FROM exercise_entry_sets s
             JOIN exercise_entries se ON se.id = s.exercise_entry_id
             WHERE se.exercise_preset_entry_id = epe.id
               AND (s.started_at IS NOT NULL OR s.completed_at IS NOT NULL)
           )
         ))
         OR
         (ee.exercise_preset_entry_id IS NULL AND (
           NOT (ee.source = $4 OR (ee.source = 'Manual' AND ee.entry_date > $2))
           OR ee.updated_at > ee.created_at
           OR EXISTS (
             SELECT 1 FROM exercise_entry_sets s
             WHERE s.exercise_entry_id = ee.id
               AND (s.started_at IS NOT NULL OR s.completed_at IS NOT NULL)
           )
         ))
       )`,
    [userId, windowStart, assignmentIds, WORKOUT_PLAN_ENTRY_SOURCE]
  );
  return new Set(
    (result.rows as RetainedEntryRow[]).map(
      (row) => `${String(row.workout_plan_assignment_id)}|${row.entry_date}`
    )
  );
}

function assertGeneratedSetBudget(params: {
  assignments: WorkoutPlanAssignmentInput[];
  weights: Map<WorkoutPlanAssignmentInput, number>;
  isActive: boolean;
  scheduleType: 'weekly' | 'sequential';
  entryMode: 'prompt' | 'prefill';
  startDate: string | Date | null | undefined;
  endDate: string | Date | null | undefined;
  today: string;
  retainedAssignmentDays?: ReadonlySet<string>;
}): void {
  if (
    !params.isActive ||
    params.scheduleType === 'sequential' ||
    params.entryMode !== 'prefill'
  ) {
    return;
  }
  const startDay = toDayString(params.startDate) ?? params.today;
  const endDay = toDayString(params.endDate) ?? addDays(startDay, 365);
  const windowStart =
    compareDays(startDay, params.today) < 0 ? params.today : startDay;
  if (compareDays(windowStart, endDay) > 0) return;
  const hasValidWeekday = params.assignments.some(
    (assignment) =>
      assignment.day_of_week !== null &&
      assignment.day_of_week !== undefined &&
      assignment.day_of_week >= 0 &&
      assignment.day_of_week <= 6
  );
  if (!hasValidWeekday) return;
  let plannedSets = 0;
  for (
    let day = windowStart;
    compareDays(day, endDay) <= 0;
    day = addDays(day, 1)
  ) {
    const dow = dayOfWeek(day);
    for (const assignment of params.assignments) {
      if (assignment.day_of_week !== dow) continue;
      if (
        assignment.id !== null &&
        assignment.id !== undefined &&
        assignment.id !== '' &&
        params.retainedAssignmentDays?.has(`${String(assignment.id)}|${day}`)
      ) {
        // Completed or edited workouts are kept by cleanup and skipped by
        // regeneration, so their sets are not charged to the update budget.
        continue;
      }
      plannedSets += params.weights.get(assignment) ?? 0;
    }
    if (plannedSets > WORKOUT_PLAN_MAX_GENERATED_SETS) {
      throw new Error(
        `Workout plan may generate at most ${WORKOUT_PLAN_MAX_GENERATED_SETS} sets in all.`
      );
    }
  }
}

async function createWorkoutPlanTemplate(
  userId: string,
  planData: CreateWorkoutPlanTemplateInput
) {
  log(
    'info',
    'createWorkoutPlanTemplate service - received planData:',
    planData
  );
  // Validate assignments
  const scheduleType = planData.schedule_type || 'sequential';
  const entryMode =
    scheduleType === 'sequential' ? 'prompt' : planData.entry_mode || 'prompt';
  const trainingDays =
    resolveTrainingDays(planData.training_days, scheduleType) ?? [];
  if (planData.assignments) {
    assertWorkoutPlanAssignmentBounds(planData.assignments);
  }
  const presetIds = (planData.assignments ?? []).map(
    (assignment) => assignment.workout_preset_id
  );
  // Authorise referenced presets before locking so a caller cannot hold another
  // user's preset lock by naming an inaccessible id.
  if (planData.assignments) {
    await assertReferencedPresetsAccessible(planData.assignments, userId);
  }
  return withWorkoutPresetSessionLocks(
    userId,
    presetIds,
    async ({ client: lockClient, heldLockKeys }) => {
      let assignmentWeights = new Map<WorkoutPlanAssignmentInput, number>();
      if (planData.assignments) {
        assignmentWeights = await validateAndNormalizeAssignments(
          planData.assignments,
          scheduleType,
          userId,
          lockClient ?? undefined
        );
      }
      const today = await resolveTemplateStartDay(
        userId,
        planData.currentClientDate
      );
      assertWorkoutPlanDateRange(planData.start_date, planData.end_date, today);
      const effectiveStartDate = toDayString(planData.start_date) ?? today;
      const effectiveEndDate =
        planData.end_date === null ||
        planData.end_date === undefined ||
        planData.end_date.trim() === ''
          ? null
          : toDayString(planData.end_date);
      assertGeneratedSetBudget({
        assignments: planData.assignments ?? [],
        weights: assignmentWeights,
        isActive: Boolean(planData.is_active),
        scheduleType,
        entryMode,
        startDate: effectiveStartDate,
        endDate: effectiveEndDate,
        today,
      });
      try {
        const newPlan =
          await workoutPlanTemplateRepository.createWorkoutPlanTemplate({
            ...planData,
            start_date: effectiveStartDate,
            end_date: effectiveEndDate,
            schedule_type: scheduleType,
            entry_mode: entryMode,
            training_days: trainingDays,
            user_id: userId,
          });
        log(
          'info',
          'createWorkoutPlanTemplate service - newPlan created:',
          newPlan
        );
        if (
          newPlan.is_active &&
          newPlan.schedule_type !== 'sequential' &&
          newPlan.entry_mode === 'prefill'
        ) {
          log(
            'info',
            `createWorkoutPlanTemplate service - New plan is active, weekly, and prefill, creating exercise entries from template ${newPlan.id}`
          );
          if (heldLockKeys.length > 0) {
            await exerciseRepository.createExerciseEntriesFromTemplate(
              newPlan.id,
              userId,
              today,
              {
                presetLockKeysHeld: heldLockKeys,
                ...(lockClient ? { client: lockClient } : {}),
              }
            );
          } else {
            await exerciseRepository.createExerciseEntriesFromTemplate(
              newPlan.id,
              userId,
              today
            );
          }
        } else {
          log(
            'info',
            'createWorkoutPlanTemplate service - Skipping exercise entry creation (inactive, sequential, or prompt mode).'
          );
        }
        return newPlan;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log(
          'error',
          `Error creating workout plan template for user ${userId}: ${message}`,
          error
        );
        throw new Error('Failed to create workout plan template.', {
          cause: error,
        });
      }
    }
  );
}

async function getWorkoutPlanTemplatesByUserId(userId: string) {
  return workoutPlanTemplateRepository.getWorkoutPlanTemplatesByUserId(userId);
}

async function getWorkoutPlanTemplateById(
  userId: string,
  templateId: string | number
) {
  // RLS already gates read access (owner or family-shared via
  // can_view_exercise_library). If the row comes back, the caller is allowed to
  // see it; an extra owner check here would wrongly 403 shared templates.
  const template =
    await workoutPlanTemplateRepository.getWorkoutPlanTemplateById(
      templateId,
      userId
    );
  if (!template) {
    throw new Error('Workout plan template not found.');
  }
  return template;
}

/**
 * Updates a workout plan template owned by the user. For a stored prefill plan
 * the entries it generated from today on are removed first (logged, edited and
 * started or finished entries are kept, see deleteExerciseEntriesByTemplateId);
 * prompt and sequential plans never generate entries, so nothing is removed.
 * The destructive part (entry removal plus the plan update) runs in a single
 * transaction. If the updated plan is an active weekly prefill plan, its
 * entries are regenerated after the commit; the response reports how many
 * entries were removed and created.
 *
 * @param userId - Owner of the template.
 * @param templateId - Template to update.
 * @param updateData - Changed fields, assignments and the client's current date.
 * @returns The updated plan plus regenerated_entries counts (and
 * regeneration_failed when the post-commit regeneration errored).
 */
/**
 * `update` is the new values, or a function that works them out from the plan
 * as stored. The function runs while the plan is locked, so it can refuse (by
 * throwing) when the plan is no longer what the caller based the change on.
 */
async function updateWorkoutPlanTemplate(
  userId: string,
  templateId: string | number,
  update:
    | UpdateWorkoutPlanTemplateInput
    | ((
        stored: WorkoutPlanTemplateRow | null
      ) => UpdateWorkoutPlanTemplateInput)
) {
  const ownerId =
    await workoutPlanTemplateRepository.getWorkoutPlanTemplateOwnerId(
      templateId,
      userId
    );
  if (!ownerId) {
    throw new Error('Workout plan template not found.');
  }
  if (ownerId !== userId) {
    throw new Error(
      'Forbidden: You do not have permission to update this workout plan template.'
    );
  }
  return withWorkoutPlanTemplateSessionLock(
    userId,
    templateId,
    async ({ client: lockClient }) => {
      if (!lockClient) {
        throw new Error('Workout plan template lock is unavailable.');
      }
      const client = lockClient;
      // Read the stored plan under its template lock so a concurrent update
      // cannot swap retained assignments after this snapshot is validated.
      const existingTemplate =
        await workoutPlanTemplateRepository.getWorkoutPlanTemplateById(
          templateId,
          userId
        );
      const updateData =
        typeof update === 'function' ? update(existingTemplate) : update;
      log(
        'info',
        `updateWorkoutPlanTemplate service - received updateData for template ${templateId}:`,
        updateData
      );
      // If schedule_type changed between weekly and sequential, require updated assignments
      if (
        updateData.schedule_type &&
        existingTemplate?.schedule_type &&
        updateData.schedule_type !== existingTemplate.schedule_type &&
        !updateData.assignments
      ) {
        throw new Error(
          'Changing schedule_type requires providing updated assignments.'
        );
      }
      const scheduleType: 'weekly' | 'sequential' =
        updateData.schedule_type ||
        (existingTemplate?.schedule_type === 'sequential'
          ? 'sequential'
          : 'weekly');
      const trainingDays = resolveTrainingDays(
        updateData.training_days,
        scheduleType
      );
      if (updateData.assignments) {
        assertWorkoutPlanAssignmentBounds(updateData.assignments);
      }
      const effectiveAssignments: WorkoutPlanAssignmentInput[] =
        updateData.assignments ??
        ((existingTemplate?.assignments ?? []) as WorkoutPlanAssignmentInput[]);
      const today = await resolveTemplateStartDay(
        userId,
        updateData.currentClientDate
      );
      const effectiveStartDate =
        updateData.start_date !== undefined
          ? updateData.start_date
          : existingTemplate?.start_date;
      const effectiveEndDate =
        updateData.end_date !== undefined
          ? updateData.end_date
          : existingTemplate?.end_date;
      assertWorkoutPlanDateRange(effectiveStartDate, effectiveEndDate, today);
      const effectiveStartDay = toDayString(effectiveStartDate) ?? today;
      const normalizedEndDate =
        effectiveEndDate === null ||
        effectiveEndDate === undefined ||
        (typeof effectiveEndDate === 'string' && effectiveEndDate.trim() === '')
          ? null
          : toDayString(effectiveEndDate);
      const effectiveEntryMode: 'prompt' | 'prefill' =
        scheduleType === 'sequential'
          ? 'prompt'
          : updateData.entry_mode !== undefined
            ? updateData.entry_mode
            : existingTemplate?.entry_mode === 'prefill'
              ? 'prefill'
              : 'prompt';
      const effectiveIsActive =
        updateData.is_active !== undefined
          ? Boolean(updateData.is_active)
          : Boolean(existingTemplate?.is_active);
      const expandsPresets =
        effectiveIsActive &&
        scheduleType !== 'sequential' &&
        effectiveEntryMode === 'prefill';
      const requiresPresetAccess =
        Boolean(updateData.assignments) || expandsPresets;
      if (requiresPresetAccess) {
        await assertReferencedPresetsAccessible(effectiveAssignments, userId);
      }
      const presetIds = requiresPresetAccess
        ? effectiveAssignments.map((assignment) => assignment.workout_preset_id)
        : [];
      let acquiredPresetKeys: string[] = [];
      try {
        acquiredPresetKeys = await acquireWorkoutPresetLocks(client, presetIds);
        const assignmentWeights = new Map<WorkoutPlanAssignmentInput, number>();
        if (updateData.assignments) {
          const validated = await validateAndNormalizeAssignments(
            updateData.assignments,
            scheduleType,
            userId,
            client
          );
          for (const [assignment, weight] of validated) {
            assignmentWeights.set(assignment, weight);
          }
        } else if (expandsPresets) {
          const weights = await getAssignmentSetWeights(
            effectiveAssignments,
            userId,
            client
          );
          for (const [assignment, weight] of weights) {
            assignmentWeights.set(assignment, weight);
          }
        }
        let retainedAssignmentDays: Set<string> | undefined;
        if (expandsPresets) {
          const windowStart =
            compareDays(effectiveStartDay, today) < 0
              ? today
              : effectiveStartDay;
          retainedAssignmentDays = await getRetainedAssignmentDays(
            client,
            userId,
            effectiveAssignments,
            windowStart
          );
        }
        assertGeneratedSetBudget({
          assignments: effectiveAssignments,
          weights: assignmentWeights,
          isActive: effectiveIsActive,
          scheduleType,
          entryMode: effectiveEntryMode,
          startDate: effectiveStartDate,
          endDate: effectiveEndDate,
          today,
          retainedAssignmentDays,
        });
        // When a prefill plan is updated, remove the entries it generated so
        // they can be regenerated. A prompt or sequential plan never generates
        // entries; every row linked to it was logged by the user, so there is
        // nothing to remove.
        const storedPlanGeneratesEntries =
          !existingTemplate ||
          (existingTemplate.schedule_type !== 'sequential' &&
            existingTemplate.entry_mode !== 'prompt');
        const shouldUnlinkHistoricalEntries =
          existingTemplate?.schedule_type === 'weekly' &&
          updateData.schedule_type === 'sequential';
        if (shouldUnlinkHistoricalEntries) {
          log(
            'info',
            `updateWorkoutPlanTemplate service - Unlinking historical exercise entries for template ${templateId} on transition to sequential`
          );
        }
        const payload: UpdateWorkoutPlanTemplateInput = {
          plan_name: updateData.plan_name ?? existingTemplate?.plan_name ?? '',
          description:
            updateData.description !== undefined
              ? updateData.description
              : (existingTemplate?.description ?? null),
          start_date: effectiveStartDay,
          end_date: normalizedEndDate,
          is_active: effectiveIsActive,
          schedule_type: scheduleType,
          entry_mode: effectiveEntryMode,
          ...(trainingDays ? { training_days: trainingDays } : {}),
          ...(updateData.assignments
            ? { assignments: updateData.assignments }
            : {}),
        };
        // The destructive part (removing generated entries, updating the plan)
        // runs in a single transaction so a failure cannot leave the diary
        // emptied while the plan itself is unchanged. Regeneration runs after
        // the commit; it is idempotent (per assignment and day), so a failed
        // regeneration can be healed by the next update or a retry.
        let removedEntries = 0;
        let updatedPlan: WorkoutPlanTemplateRow;
        try {
          await client.query('BEGIN');
          if (storedPlanGeneratesEntries) {
            log(
              'info',
              `updateWorkoutPlanTemplate service - Deleting generated exercise entries for template ${templateId}`
            );
            removedEntries = await deleteExerciseEntriesByTemplateIdWithClient(
              client,
              templateId,
              userId,
              today
            );
          } else {
            log(
              'info',
              `updateWorkoutPlanTemplate service - Template ${templateId} does not generate entries (prompt or sequential), nothing to delete`
            );
          }
          updatedPlan = await updateWorkoutPlanTemplateWithClient(
            client,
            templateId,
            userId,
            payload,
            shouldUnlinkHistoricalEntries
          );
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          const message =
            error instanceof Error ? error.message : String(error);
          log(
            'error',
            `Error updating workout plan template ${templateId} for user ${userId}: ${message}`,
            error
          );
          throw new Error('Failed to update workout plan template.', {
            cause: error,
          });
        }
        log(
          'info',
          'updateWorkoutPlanTemplate service - updatedPlan:',
          updatedPlan
        );
        let createdEntries = 0;
        let regenerationFailed = false;
        if (
          updatedPlan.is_active &&
          updatedPlan.schedule_type !== 'sequential' &&
          updatedPlan.entry_mode === 'prefill'
        ) {
          log(
            'info',
            `updateWorkoutPlanTemplate service - Updated plan is active, weekly, and prefill, creating exercise entries from template ${updatedPlan.id}`
          );
          try {
            createdEntries = await createExerciseEntriesFromTemplate(
              updatedPlan.id,
              userId,
              today,
              {
                presetLockKeysHeld: acquiredPresetKeys,
                client,
              }
            );
          } catch (error) {
            // The plan update itself is committed; a failed regeneration must
            // not fail the whole request. createExerciseEntriesFromTemplate
            // dedupes per assignment and day, so the missing rows are filled in
            // on retry.
            regenerationFailed = true;
            log(
              'error',
              `updateWorkoutPlanTemplate service - Failed to regenerate entries for template ${updatedPlan.id}: ${
                error instanceof Error ? error.message : String(error)
              }`,
              error
            );
          }
        } else {
          log(
            'info',
            'updateWorkoutPlanTemplate service - Skipping exercise entry creation (inactive, sequential, or prompt mode).'
          );
        }
        return {
          ...updatedPlan,
          regenerated_entries: {
            removed: removedEntries,
            created: createdEntries,
          },
          ...(regenerationFailed ? { regeneration_failed: true } : {}),
        };
      } finally {
        if (acquiredPresetKeys.length > 0) {
          try {
            await releaseWorkoutPresetLocks(client, acquiredPresetKeys);
          } catch (error) {
            markWorkoutPresetLockClientForDiscard(client);
            log(
              'error',
              `Failed to release workout preset locks for plan template ${templateId}:`,
              error
            );
          }
        }
      }
    }
  );
}

async function deleteWorkoutPlanTemplate(
  userId: string,
  templateId: string | number
) {
  log(
    'info',
    `deleteWorkoutPlanTemplate service - received templateId: ${templateId} for user: ${userId}`
  );
  const ownerId =
    await workoutPlanTemplateRepository.getWorkoutPlanTemplateOwnerId(
      templateId,
      userId
    );
  if (ownerId === null || ownerId === undefined) {
    throw new Error('Workout plan template not found.');
  }
  if (ownerId !== userId) {
    throw new Error(
      'Forbidden: You do not have permission to delete this workout plan template.'
    );
  }
  try {
    return await withWorkoutPresetSessionLocks(userId, [], async () => {
      // Delete future associated exercise entries, and decouple past ones via ON DELETE SET NULL
      log(
        'info',
        `deleteWorkoutPlanTemplate service - Deleting future associated exercise entries for template ${templateId}`
      );
      const today = await resolveTemplateStartDay(userId);
      // Removing the generated entries and the plan itself happens in one
      // transaction so a failure cannot delete the diary rows and keep the plan.
      const client = await getClient(userId); // User-specific operation
      let deleted;
      try {
        await client.query('BEGIN');
        await deleteExerciseEntriesByTemplateIdWithClient(
          client,
          templateId,
          userId,
          today
        );
        deleted = await deleteWorkoutPlanTemplateWithClient(
          client,
          templateId,
          userId
        );
        await client.query('COMMIT');
      } catch (txError) {
        await client.query('ROLLBACK');
        throw txError;
      } finally {
        client.release();
      }
      if (!deleted) {
        throw new Error(
          'Workout plan template not found or could not be deleted.'
        );
      }
      log('info', `Workout plan template ${templateId} deleted successfully.`);
      return { message: 'Workout plan template deleted successfully.' };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log(
      'error',
      `Error deleting workout plan template ${templateId} for user ${userId}: ${message}`,
      error
    );
    throw new Error('Failed to delete workout plan template.', {
      cause: error,
    });
  }
}

async function getActiveWorkoutPlanForDate(userId: string, date: string) {
  return workoutPlanTemplateRepository.getActiveWorkoutPlanForDate(
    userId,
    date
  );
}

export { createWorkoutPlanTemplate };
export { getWorkoutPlanTemplatesByUserId };
export { getWorkoutPlanTemplateById };
export { updateWorkoutPlanTemplate };
export { deleteWorkoutPlanTemplate };
export { getActiveWorkoutPlanForDate };
export default {
  createWorkoutPlanTemplate,
  getWorkoutPlanTemplatesByUserId,
  getWorkoutPlanTemplateById,
  updateWorkoutPlanTemplate,
  deleteWorkoutPlanTemplate,
  getActiveWorkoutPlanForDate,
};
