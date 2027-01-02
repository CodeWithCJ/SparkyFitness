import { z } from 'zod';
import { machineWeightStackSchema } from '../schemas/api/GymMachines.api.zod.ts';

export const progressionModeSchema = z.enum([
  'rep_goal',
  'fixed',
  'step_load',
  'manual',
  'double_progression',
]);
export type ProgressionMode = z.infer<typeof progressionModeSchema>;

export const progressionIncrementTypeSchema = z.enum(['weight', 'reps']);
export type ProgressionIncrementType = z.infer<
  typeof progressionIncrementTypeSchema
>;

/**
 * Failure handling and the AMRAP bonus (#3834) apply to weight progression
 * only (rep goal or fixed mode with a weight increment). Every setting is
 * optional: left empty, progression behaves exactly as before.
 */
/** Most consecutive missed sessions a lift may hold before it deloads. */
export const FAILURES_ALLOWED_MAX = 5;
/**
 * Sessions of history the engine reads to count consecutive failures: the
 * last one plus as many earlier ones as the most failures allowed, and one
 * more, because double progression judges a miss against the session before
 * it. The stats endpoint returns this many recent sessions.
 */
export const PROGRESSION_HISTORY_SESSIONS = FAILURES_ALLOWED_MAX + 2;
/** Deload used when failures are allowed but no percentage was set. */
export const DEFAULT_DELOAD_PERCENT = 10;
/**
 * Deload used by double progression when no percentage was set: about one
 * weight step back to the last weight the sets reached the top with, since
 * the reps keep climbing after it.
 */
export const DEFAULT_DOUBLE_PROGRESSION_DELOAD_PERCENT = 5;

/** The deload percentage a mode uses when none was set. */
export function defaultDeloadPercentFor(
  progressionMode: string | null | undefined
): number {
  return progressionMode === 'double_progression'
    ? DEFAULT_DOUBLE_PROGRESSION_DELOAD_PERCENT
    : DEFAULT_DELOAD_PERCENT;
}
export const DELOAD_PERCENT_MIN = 1;
export const DELOAD_PERCENT_MAX = 50;
/** Increment multiplier used when an AMRAP threshold is set without one. */
export const DEFAULT_AMRAP_BONUS_MULTIPLIER = 2;
export const AMRAP_BONUS_MULTIPLIER_MAX = 5;
export const AMRAP_BONUS_REPS_MAX = 100;
/** Reps a double progression set goes up by when no rep step was set. */
export const DEFAULT_DOUBLE_PROGRESSION_REP_STEP = 1;
/**
 * The double progression rep range when it is left empty, as the editors show
 * it: the bottom when no rep_range_min is set, the top when no rep goal is.
 */
export const DEFAULT_DOUBLE_PROGRESSION_REP_RANGE = {
  min: 8,
  max: 12,
} as const;

/** The top of a double progression range: the rep goal, else the default. */
export function doubleProgressionTop(repGoal?: number | null): number {
  return repGoal ?? DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.max;
}

/**
 * The bottom a double progression works with: the one set, else the default,
 * always at least one rep under the top so there is a range to climb.
 */
export function doubleProgressionBottom(
  repGoal?: number | null,
  repRangeMin?: number | null
): number {
  const top = doubleProgressionTop(repGoal);
  return Math.max(
    1,
    Math.min(repRangeMin ?? DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.min, top - 1)
  );
}

/** Lowest top of a double progression range: room for one rep of climbing. */
export const DOUBLE_PROGRESSION_TOP_MIN = 2;

/**
 * A top typed in an editor, held within what can be saved: at least
 * DOUBLE_PROGRESSION_TOP_MIN. Null when empty (the default top applies).
 */
export function boundedDoubleProgressionTop(
  repGoal: number | null | undefined
): number | null {
  if (repGoal == null || Number.isNaN(repGoal)) return null;
  return Math.max(DOUBLE_PROGRESSION_TOP_MIN, Math.trunc(repGoal));
}

/**
 * Why a double progression range can't be saved, or null when it can: the
 * top needs room for a range (2 or more) and the bottom must stay under the
 * top (the rep goal, or the default top when it is left empty). Other modes
 * are not checked. Shared by every writer (preset API, program files, AI
 * tools) so they accept the same ranges.
 */
export function doubleProgressionRangeProblem(
  progressionMode: string | null | undefined,
  repGoal: number | null | undefined,
  repRangeMin: number | null | undefined
): 'rep_goal' | 'rep_range_min' | null {
  if (progressionMode !== 'double_progression') return null;
  if (repGoal != null && repGoal < DOUBLE_PROGRESSION_TOP_MIN)
    return 'rep_goal';
  if (repRangeMin != null && repRangeMin >= doubleProgressionTop(repGoal)) {
    return 'rep_range_min';
  }
  return null;
}

/**
 * A bottom typed in an editor, held within what can be saved: a whole number
 * from 1 to one under the top. Null when empty or when the top leaves no room
 * under it (the default bottom then applies).
 */
export function boundedRepRangeMin(
  repRangeMin: number | null | undefined,
  repGoal: number | null | undefined
): number | null {
  if (repRangeMin == null || Number.isNaN(repRangeMin)) return null;
  const highest = Math.min(
    REP_RANGE_MIN_MAX,
    doubleProgressionTop(repGoal) - 1
  );
  if (highest < 1) return null;
  return Math.min(highest, Math.max(1, Math.trunc(repRangeMin)));
}
/** Highest bottom of a double progression rep range. */
export const REP_RANGE_MIN_MAX = 100;
/** Highest double progression rep step. */
export const REP_STEP_MAX = 10;

export const exerciseProgressionConfigSchema = z.object({
  progressionMode: progressionModeSchema.default('rep_goal').optional(),
  targetSets: z.number().int().positive().default(3),
  repGoal: z.number().int().positive().nullable().optional(),
  /**
   * Double progression: the bottom of the rep range; null =
   * DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.min. `repGoal` stays the reps per set
   * that trigger the weight increase, so it is the top of the range (null =
   * DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.max).
   */
  repRangeMin: z.number().int().positive().nullable().optional(),
  /**
   * Double progression: reps each working set goes up by from one session to
   * the next; null = DEFAULT_DOUBLE_PROGRESSION_REP_STEP.
   */
  repStep: z.number().int().positive().nullable().optional(),
  incrementType: progressionIncrementTypeSchema.default('weight'),
  incrementValue: z.number().positive().default(5),
  equipmentBrand: z.string().nullable().optional(),
  /** Consecutive missed sessions held before a deload; null = off. */
  failuresAllowed: z
    .number()
    .int()
    .min(0)
    .max(FAILURES_ALLOWED_MAX)
    .nullable()
    .optional(),
  /** Percentage taken off on a deload; null = defaultDeloadPercentFor(mode). */
  deloadPercent: z
    .number()
    .min(DELOAD_PERCENT_MIN)
    .max(DELOAD_PERCENT_MAX)
    .nullable()
    .optional(),
  /** Reps on the last working AMRAP set that earn the bonus; null = off. */
  amrapBonusReps: z
    .number()
    .int()
    .positive()
    .max(AMRAP_BONUS_REPS_MAX)
    .nullable()
    .optional(),
  /** Increment multiplier for the bonus; null = DEFAULT_AMRAP_BONUS_MULTIPLIER. */
  amrapBonusMultiplier: z
    .number()
    .gt(1)
    .max(AMRAP_BONUS_MULTIPLIER_MAX)
    .nullable()
    .optional(),
  /** Unit the weights are in, so a deload rounds to a loadable step. */
  weightUnit: z.enum(['kg', 'lbs']).optional(),
  /**
   * The weight stack of the machine the exercise is linked to (#3990): a
   * weight increase goes up to the next weight it has and a deload comes
   * down to one. Null or absent: plate steps as before.
   */
  machineStack: machineWeightStackSchema.nullable().optional(),
  /**
   * The stack is a set of fixed weights (dumbbells, kettlebells), so no
   * suggestion goes under its lightest or over its heaviest weight.
   */
  fixedWeights: z.boolean().optional(),
});

export type ExerciseProgressionConfig = z.infer<
  typeof exerciseProgressionConfigSchema
>;

export interface CompletedSetHistory {
  setNumber: number;
  reps: number;
  weight: number;
  completed?: boolean;
  /** Set type as logged ('AMRAP' on the web, 'failure' on mobile, ...). */
  setType?: string | null;
}

export interface ExerciseSessionPerformance {
  date?: string | Date;
  baseWeight: number;
  sets: CompletedSetHistory[];
}

export interface LastExercisePerformance extends ExerciseSessionPerformance {
  /**
   * Sessions before the last one, newest first (warm-ups left out, as in
   * `sets`). Only read to count consecutive failures; optional, so callers
   * without the history keep the old behaviour of holding the weight.
   */
  earlierSessions?: ExerciseSessionPerformance[];
}

export interface ProgressionEvaluationResult {
  goalAchieved: boolean;
  status:
    | 'PROGRESSION_WEIGHT_INCREASE'
    | 'PROGRESSION_BONUS_INCREASE'
    | 'PROGRESSION_REPS_INCREASE'
    | 'MAINTAIN_TARGET'
    | 'FAILURE_HOLD'
    | 'DELOAD'
    | 'FIRST_SESSION'
    | 'MANUAL';
  suggestedWeight: number;
  suggestedRepGoal: number;
  totalRepsAchieved: number;
  repDifference: number;
  message: string;
  /**
   * Weight increases: how many increments each working set goes up by (2 for
   * a doubled AMRAP bonus). Absent on other outcomes.
   */
  incrementMultiplier?: number;
  /**
   * DELOAD: the factor each working set's prior weight is multiplied by
   * before rounding down to a loadable step (0.9 for a 10% deload).
   */
  loadFactor?: number;
  /** FAILURE_HOLD / DELOAD: consecutive missed sessions, the last included. */
  consecutiveFailures?: number;
  /**
   * Double progression: the rep target of each working set, in order. Set on
   * every outcome after the first session, so the reps climb, start again at
   * the bottom after a weight increase, and keep climbing after a miss or a
   * deload.
   */
  repTargets?: number[];
}
