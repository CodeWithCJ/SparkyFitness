import { z } from 'zod';
import {
  exerciseDistanceUnitSchema,
  exerciseLoadConventionSchema,
  exerciseModalitySchema,
} from './Exercises.api.zod.ts';
import { presetExerciseMachineSchema } from './GymMachines.api.zod.ts';
import {
  AMRAP_BONUS_MULTIPLIER_MAX,
  AMRAP_BONUS_REPS_MAX,
  DELOAD_PERCENT_MAX,
  DELOAD_PERCENT_MIN,
  doubleProgressionRangeProblem,
  FAILURES_ALLOWED_MAX,
  REP_RANGE_MIN_MAX,
  REP_STEP_MAX,
} from '../../types/progression.ts';
import {
  EXERCISE_SESSION_MAX_EXERCISES,
  WORKOUT_PRESET_MAX_TOTAL_SETS,
} from '../../constants/exercise.ts';
import {
  TARGET_PACE_MAX,
  TARGET_RPE_MAX,
  TARGET_RPE_MIN,
} from '../../utils/cardioTargets.ts';

// --- Response contracts ---
//
// These schemas type the CLIENT side of the wire format. The server does not
// run a response .parse() for presets: top-level preset rows carry pg `Date`
// timestamptz values (poolManager only overrides DATE), which would fail the
// string timestamp fields below.

/** A single set within a workout preset exercise */
export const workoutPresetSetResponseSchema = z.object({
  id: z.number(),
  set_number: z.number(),
  set_type: z.string().nullable(),
  reps: z.number().nullable(),
  weight: z.number().nullable(),
  // Per-set duration is integer SECONDS.
  duration: z.number().int().nullable(),
  // Km, meaningful on duration_distance sets. Optional: pre-distance servers
  // omit it.
  distance: z.number().nullable().optional(),
  // Cardio targets (#4344), seconds per km and RPE. Servers that store them
  // always send the keys; a missing key means the server keeps no plans.
  target_pace: z.number().nullable().optional(),
  target_rpe: z.number().nullable().optional(),
  rest_time: z.number().nullable(),
  notes: z.string().nullable(),
});

export const workoutPresetExerciseResponseSchema = z.object({
  id: z.number(),
  exercise_id: z.string(),
  image_url: z.string().nullable(),
  /** Only the lookup-by-name query selects sort_order; list/detail/search rely on row order. */
  sort_order: z.number().nullable().optional(),
  exercise_name: z.string(),
  category: z.string().nullable(),
  modality: exerciseModalitySchema.optional(),
  load_convention: exerciseLoadConventionSchema.optional(),
  /** Own distance unit (#4307). Optional: older servers omit it. */
  distance_unit: exerciseDistanceUnitSchema.nullable().optional(),
  superset_group: z.number().int().nullable(),
  // Progression & Equipment Fields
  progression_mode: z
    .enum(['rep_goal', 'fixed', 'step_load', 'manual', 'double_progression'])
    .nullable()
    .optional(),
  rep_goal: z.number().int().nullable().optional(),
  increment_type: z.enum(['weight', 'reps']).nullable().optional(),
  increment_value: z.number().nullable().optional(),
  equipment_brand: z.string().nullable().optional(),
  /**
   * Within-session ramp in kg: each successive working set steps by this much
   * (negative ramps down). Null = off. Unrelated to increment_value, which is
   * the between-session progression step. Optional: older servers omit it.
   */
  ramp_increment: z.number().nullable().optional(),
  /**
   * Failure handling and AMRAP bonus for weight progression (#3834); null =
   * off (deload_percent and amrap_bonus_multiplier fall back to 10 and 2).
   * Optional: older servers omit them.
   */
  failures_allowed: z.number().int().nullable().optional(),
  deload_percent: z.number().nullable().optional(),
  amrap_bonus_reps: z.number().int().nullable().optional(),
  amrap_bonus_multiplier: z.number().nullable().optional(),
  /**
   * Double progression: bottom of the rep range (rep_goal is the top) and the
   * reps each set goes up by; null = 8 to 12 and a step of 1. Optional: older
   * servers omit them.
   */
  rep_range_min: z.number().int().nullable().optional(),
  rep_step: z.number().int().nullable().optional(),
  /**
   * Library equipment for this exercise. Warm-up rounding uses it to pick the
   * dumbbell step instead of the plate step. Optional: older servers omit it.
   */
  equipment: z.array(z.string()).optional(),
  /**
   * Gym machine this exercise is done on (#3990), and that machine's details
   * so a workout started offline can show them. Null when none is linked or
   * the reader can't see the machine (someone else's public preset).
   * Optional: older servers omit them.
   */
  machine_id: z.string().nullable().optional(),
  machine: presetExerciseMachineSchema.nullable().optional(),
  sets: z.array(workoutPresetSetResponseSchema),
});

export const workoutFormatSchema = z.enum([
  'standard',
  'interval',
  'tabata',
  'amrap',
  'emom',
  'for_time',
]);

export const workoutPresetResponseSchema = z.object({
  id: z.number(),
  user_id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  is_public: z.boolean().nullable(),
  workout_format: workoutFormatSchema.default('standard'),
  time_cap_seconds: z.number().int().nullable().optional(),
  /** Absent from search results, present on list/detail responses. */
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
  exercises: z.array(workoutPresetExerciseResponseSchema),
});

export const workoutPresetsListResponseSchema = z.object({
  presets: z.array(workoutPresetResponseSchema),
  total: z.number(),
  page: z.number(),
  limit: z.number(),
});

// --- Request contracts ---
//
// Default strip mode, NOT .strict(): the web preset editor spreads full
// response objects (ids, exercise_name, category, …) into its save payloads,
// so unknown keys must be stripped rather than rejected.

export const workoutPresetSetRequestSchema = z.object({
  set_number: z.number().int().positive(),
  set_type: z.string().nullable().optional(),
  reps: z.number().nullable().optional(),
  weight: z.number().nullable().optional(),
  // Per-set duration is integer SECONDS.
  duration: z.number().int().nullable().optional(),
  // Km, meaningful on duration_distance sets.
  distance: z.number().nullable().optional(),
  // Cardio targets (#4344): seconds per km, and RPE.
  target_pace: z.number().positive().max(TARGET_PACE_MAX).nullable().optional(),
  target_rpe: z
    .number()
    .min(TARGET_RPE_MIN)
    .max(TARGET_RPE_MAX)
    .nullable()
    .optional(),
  rest_time: z.number().nullable().optional(),
  notes: z.string().nullable().optional(),
});

/** Why a double progression range is refused, by the field at fault. */
export const DOUBLE_PROGRESSION_RANGE_MESSAGES = {
  rep_goal: 'A double progression rep goal needs room for a range (2 or more)',
  rep_range_min: 'The bottom of the rep range must be below the rep goal',
} as const;

/** workout_preset_exercises.ramp_increment is numeric(6,2). */
export const RAMP_INCREMENT_MAX_KG = 9999.99;

export const workoutPresetExerciseRequestSchema = z
  .object({
    /** UUID, or an external source id resolved server-side (free-exercise-db). */
    exercise_id: z.string().min(1),
    image_url: z.string().nullable().optional(),
    sort_order: z.number().int().min(0).optional(),
    superset_group: z.number().int().nullable().optional(),
    // Progression & Equipment Fields
    progression_mode: z
      .enum(['rep_goal', 'fixed', 'step_load', 'manual', 'double_progression'])
      .nullable()
      .optional(),
    rep_goal: z.number().int().positive().nullable().optional(),
    increment_type: z.enum(['weight', 'reps']).nullable().optional(),
    increment_value: z.number().positive().nullable().optional(),
    equipment_brand: z.string().nullable().optional(),
    // Kg per working set within one session; bounded by numeric(6,2).
    ramp_increment: z
      .number()
      .min(-RAMP_INCREMENT_MAX_KG)
      .max(RAMP_INCREMENT_MAX_KG)
      .nullable()
      .optional(),
    // Failure handling and AMRAP bonus (#3834); ranges match the table checks.
    failures_allowed: z
      .number()
      .int()
      .min(0)
      .max(FAILURES_ALLOWED_MAX)
      .nullable()
      .optional(),
    deload_percent: z
      .number()
      .min(DELOAD_PERCENT_MIN)
      .max(DELOAD_PERCENT_MAX)
      .nullable()
      .optional(),
    amrap_bonus_reps: z
      .number()
      .int()
      .positive()
      .max(AMRAP_BONUS_REPS_MAX)
      .nullable()
      .optional(),
    amrap_bonus_multiplier: z
      .number()
      .gt(1)
      .max(AMRAP_BONUS_MULTIPLIER_MAX)
      .nullable()
      .optional(),
    // Double progression; ranges match the table checks.
    rep_range_min: z
      .number()
      .int()
      .positive()
      .max(REP_RANGE_MIN_MAX)
      .nullable()
      .optional(),
    rep_step: z
      .number()
      .int()
      .positive()
      .max(REP_STEP_MAX)
      .nullable()
      .optional(),
    /**
     * Gym machine (#3990). Left out keeps the link the same exercise had
     * before the save (older apps don't send it); null clears it.
     */
    machine_id: z.string().uuid().nullable().optional(),
    sets: z.array(workoutPresetSetRequestSchema).optional(),
  })
  .superRefine((val, ctx) => {
    if (
      val.increment_type === 'reps' &&
      val.increment_value != null &&
      !Number.isInteger(val.increment_value)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Rep increment must be a whole number integer',
        path: ['increment_value'],
      });
    }
    // A double progression range is at least one rep wide: the bottom stays
    // under its top (the rep goal, or the default top when it is left empty).
    const rangeProblem = doubleProgressionRangeProblem(
      val.progression_mode,
      val.rep_goal,
      val.rep_range_min
    );
    if (rangeProblem) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: DOUBLE_PROGRESSION_RANGE_MESSAGES[rangeProblem],
        path: [rangeProblem],
      });
    }
  });

function refinePresetTotalSets(
  value: {
    exercises?: { sets?: unknown[] }[];
  },
  ctx: z.RefinementCtx
): void {
  const totalSets = (value.exercises ?? []).reduce(
    (total, exercise) =>
      total + (Array.isArray(exercise.sets) ? exercise.sets.length : 0),
    0
  );
  if (totalSets > WORKOUT_PRESET_MAX_TOTAL_SETS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['exercises'],
      message: `Workout preset may contain at most ${WORKOUT_PRESET_MAX_TOTAL_SETS} sets in all.`,
    });
  }
}

/** A day: the longest time cap a preset can be created or changed with. */
export const PRESET_TIME_CAP_MAX_SECONDS = 86400;

export const workoutPresetCreateRequestSchema = z
  .object({
    // Ownership comes from the authenticated request (req.userId), never the
    // body; strip mode drops the user_id older clients still send.
    name: z.string().min(1),
    description: z.string().nullable().optional(),
    is_public: z.boolean().optional(),
    workout_format: workoutFormatSchema.optional().default('standard'),
    time_cap_seconds: z
      .number()
      .int()
      .positive()
      .max(PRESET_TIME_CAP_MAX_SECONDS)
      .nullable()
      .optional(),
    exercises: z
      .array(workoutPresetExerciseRequestSchema)
      .max(EXERCISE_SESSION_MAX_EXERCISES)
      .default([]),
  })
  .superRefine(refinePresetTotalSets);

/** Update is a diff: name/description/exercises may each be omitted. */
export const workoutPresetUpdateRequestSchema = z
  .object({
    name: z.string().min(1).optional(),
    description: z.string().nullable().optional(),
    is_public: z.boolean().optional(),
    workout_format: workoutFormatSchema.optional(),
    time_cap_seconds: z
      .number()
      .int()
      .positive()
      .max(PRESET_TIME_CAP_MAX_SECONDS)
      .nullable()
      .optional(),
    exercises: z
      .array(workoutPresetExerciseRequestSchema)
      .max(EXERCISE_SESSION_MAX_EXERCISES)
      .optional(),
  })
  .superRefine(refinePresetTotalSets);

// --- Types ---

export type WorkoutFormat = z.infer<typeof workoutFormatSchema>;
export type WorkoutPresetSetResponse = z.infer<
  typeof workoutPresetSetResponseSchema
>;
export type WorkoutPresetExerciseResponse = z.infer<
  typeof workoutPresetExerciseResponseSchema
>;
export type WorkoutPresetResponse = z.infer<typeof workoutPresetResponseSchema>;
export type WorkoutPresetsListResponse = z.infer<
  typeof workoutPresetsListResponseSchema
>;
export type WorkoutPresetSetRequest = z.infer<
  typeof workoutPresetSetRequestSchema
>;
export type WorkoutPresetExerciseRequest = z.infer<
  typeof workoutPresetExerciseRequestSchema
>;
export type WorkoutPresetCreateRequest = z.infer<
  typeof workoutPresetCreateRequestSchema
>;
export type WorkoutPresetUpdateRequest = z.infer<
  typeof workoutPresetUpdateRequestSchema
>;
