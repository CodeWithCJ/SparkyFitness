/**
 * Suggested targets per set of a workout: the weight and reps each set of an
 * exercise is expected to be done with, worked out from the last session, the
 * preset's plan and its progression, deload, adaptive, ramp and warm-up
 * settings, and the linked machine's weight stack. Pure and unit-aware;
 * weights are kg. The mobile app's live workout reads its placeholders from
 * here (re-exported by `SparkyFitnessMobile/src/utils/workoutSession.ts`), the
 * web workout player fills its sets from it and the server's suggested-targets
 * endpoint answers with it.
 */
import type { ExerciseRecentSessionSet } from '../schemas/api/ExerciseEntries.api.zod.ts';
import type { PresetExerciseMachine } from '../schemas/api/GymMachines.api.zod.ts';
import type { LiftReturnEase } from '../schemas/api/TrainingBreak.api.zod.ts';
import type { ExerciseCoachingSignal } from '../schemas/api/WorkoutCoaching.api.zod.ts';
import type { WorkoutFormat } from '../schemas/api/WorkoutPresets.api.zod.ts';
import type { ProgressionEvaluationResult } from '../types/progression.ts';
import {
  NO_ADAPTIVE_ADJUSTMENT,
  adaptiveAdjustmentForMode,
  adaptiveWeightStepKg,
  applyAdaptiveLoadFactorKg,
  decideAdaptiveAdjustment,
  withReturnEase,
  type AdaptiveAdjustment,
} from './adaptiveCoaching.ts';
import { exerciseWeightUnit, type ExerciseUnits } from './exerciseUnits.ts';
import { isWarmupOrDropSetType, isWarmupSetType } from './dropSetCalculator.ts';
import {
  clampToMachineStackKg,
  keptWeightOnMachineStackKg,
  progressOnMachineStackKg,
  type MachineWeightStack,
} from './machineWeightStack.ts';
import {
  adaptiveAdjustmentForProgression,
  applyDeloadFactorKg,
  distributeProgressionReps,
  doubleProgressionRestartReps,
  evaluateProgression,
} from './progressionEngine.ts';
import { isFixedWeight } from './plateCalculator.ts';
import { scaleSavedWarmupKg, type WarmupOptions } from './warmupSets.ts';
import {
  calculateRampedWeightKg,
  isWeightRampActive,
  weightRampStepIndexes,
} from './weightRamp.ts';

const KG_PER_LB = 0.45359237;
const LB_PER_KG = 1 / KG_PER_LB;

/** A weight typed in `unit` as kg, the storage unit. */
function weightToKg(value: number, unit: 'kg' | 'lbs'): number {
  return unit === 'lbs' ? value * KG_PER_LB : value;
}

/**
 * A stored kg weight in `unit`, rounded to what was typed: storage is
 * numeric(6,2) kg, so 90 lb reads back as 89.99… lb and 5 lb as 4.997… lb.
 * One decimal restores a pound value, two a kilogram one.
 */
export function storedWeightInUnit(kg: number, unit: 'kg' | 'lbs'): number {
  const factor = unit === 'lbs' ? 10 : 100;
  const value = unit === 'lbs' ? kg * LB_PER_KG : kg;
  return Math.round(value * factor) / factor;
}

/**
 * Reads a record keyed by library exercise id, tolerating an entry whose
 * exercise has been deleted (`exercise_id` is then null).
 *
 * Such an entry has no library-scoped history to look up -- no PREVIOUS column,
 * no PR baseline -- so the lookup simply yields nothing. Centralising it here
 * keeps the null out of a dozen call sites that would otherwise each need a
 * guard, and makes "deleted exercise means no history" a single decision.
 */
export function historyForExercise<T>(
  record: Record<string, T>,
  exerciseId: string | null
): T | undefined {
  return exerciseId == null ? undefined : record[exerciseId];
}

/**
 * Assumed weight/reps for a set whose fields are still empty — the gray
 * Hevy-style placeholder the live row renders, and the values a completion
 * adopts when the user logs the set without typing. Weight is kg. A `null`
 * field means nothing can be assumed (a brand-new exercise with no history,
 * plan, or earlier entries).
 */
export interface AssumedSetValues {
  weight: number | null;
  reps: number | null;
  duration?: number | null;
  distance?: number | null;
}

/**
 * A set's planned values, captured at live start from the plan or preset.
 * `preferOverHistory` is set when Workout Settings → "Use planned values as
 * placeholders" was on at that start: the planned fields then come before the
 * last session and progression (see {@link resolveAssumedSetValues}). It
 * rides on each planned set so every placeholder consumer (row, HUD, watch,
 * completion adoption) resolves the same way and it survives a cold start.
 */
export interface PlannedSetValues extends AssumedSetValues {
  preferOverHistory?: boolean;
}

/**
 * The fields of a set the resolution reads; the apps' own set rows (the
 * mobile workout card, the web playback draft) carry more and still fit.
 */
export interface SetTargetSet {
  id: string | number;
  set_type?: string | null;
  weight: number | null;
  reps: number | null;
  duration?: number | null;
  distance?: number | null;
}

/** The fields of a live session exercise the resolution reads. */
export interface SetTargetExercise {
  id: string;
  exercise_id: string | null;
  sets: readonly SetTargetSet[];
}

/** Optional adjustments layered onto the placeholder resolution. */
export interface AssumedSetOverrides {
  /**
   * Kg added to each working set's prior weight when between-session
   * progression says to go up (weight-progression overload is active).
   */
  progressionIncrementKg?: number | null;
  /**
   * Rep targets per working set (warm-ups not counted) when progression
   * raised reps; they replace each working set's history/plan reps.
   */
  progressionRepTargets?: readonly number[] | null;
  /**
   * Within-session ramp, kg per step. Working sets after the first step from
   * the first working set's placeholder; see {@link resolveAssumedSetValues}.
   */
  rampIncrementKg?: number | null;
  /** Display unit the ramp rounds in (0.25 kg / 2.5 lb). Defaults to kg. */
  weightUnit?: 'kg' | 'lbs';
  /**
   * Adaptive "lighter day" multiplier for working-set weights from history
   * (issue #1560). Rounded down to a loadable step in `weightUnit`.
   */
  adaptiveLoadFactor?: number | null;
  /**
   * Deload multiplier (#3834) for each working set's prior weight when
   * progression says the lift failed too often; rounded down to a loadable
   * step in `weightUnit`. Replaces the progression increment.
   */
  progressionLoadFactor?: number | null;
  /**
   * How a planned warm-up follows the working weight (#3835): the step it
   * rounds to (display unit) and, for a barbell exercise, the empty bar (kg).
   * Defaults to the plate step and no bar.
   */
  warmupOptions?: Pick<WarmupOptions, 'increment' | 'barWeightKg'>;
  /**
   * The weight stack of the machine the exercise is linked to (#3990). With
   * one, progression goes up to the next weight the machine has, a deload or
   * lighter day comes down to one, planned warm-ups are lowered to one, each
   * step of a ramp lands on one, and a weight taken over as it is (planned, or
   * last time's) goes to the nearest one.
   */
  machineStack?: MachineWeightStack | null;
  /** The stack is a set of fixed weights: nothing outside it is suggested. */
  fixedWeights?: boolean;
}

/**
 * A planned warm-up's weight, scaled from the preset to today's first working
 * set (`workingKg`, typed or assumed). The preset's warm-up is read as a share
 * of its own first working set, as {@link scaleSavedWarmupKg} describes. Null
 * when no loadable warm-up fits under the working weight (the step is
 * dropped: no weight to suggest); undefined when the set is not a planned
 * warm-up.
 */
function scaledPlannedWarmupKg(
  sets: readonly SetTargetSet[],
  setIndex: number,
  plannedBySetId: Record<string, PlannedSetValues> | undefined,
  workingKg: number | null | undefined,
  overrides: AssumedSetOverrides | undefined
): number | null | undefined {
  const set = sets[setIndex];
  if (set == null || !isWarmupSetType(set.set_type)) return undefined;
  const plannedKg = plannedBySetId?.[String(set.id)]?.weight;
  if (plannedKg == null) return undefined;
  const workingIndex = sets.findIndex(
    (s) => !isWarmupOrDropSetType(s.set_type)
  );
  const plannedWorkingKg =
    workingIndex >= 0
      ? plannedBySetId?.[String(sets[workingIndex]!.id)]?.weight
      : null;
  return scaleSavedWarmupKg(
    plannedKg,
    plannedWorkingKg,
    workingKg,
    overrides?.weightUnit ?? 'kg',
    { ...overrides?.warmupOptions, machineStack: overrides?.machineStack }
  );
}

/**
 * Resolve the assumed (placeholder) weight/reps for every set of one exercise
 * in a live workout. Each field resolves independently, first match wins:
 *
 *   1. The same-position set from the exercise's most recent prior session
 *      (what the PREVIOUS column shows), bumped by the progression increment
 *      when weight-progression overload is active — each set is bumped from
 *      its own prior weight, not flattened to one suggested weight, so
 *      pyramid/ascending-weight sets keep their relative spread.
 *   2. The planned value captured at live start (the preset's programmed set).
 *   3. The preceding row's effective value — its entered value, else its
 *      resolved placeholder.
 *
 * A planned set marked `preferOverHistory` swaps 1 and 2 for every field the
 * plan sets: the planned value wins over history and over the progression
 * bump and rep targets, which build on history. A field the plan leaves empty
 * resolves as above. Unmarked plans (the default) keep history first.
 *
 * With a ramp, the first ramp-eligible set (working or failure — warm-ups and
 * drop sets are skipped) resolves as above and becomes the base; each later
 * eligible set's weight is base + step × increment, rounded to a loadable
 * weight. The base is the first set's *placeholder*, never what was typed or
 * logged into it, so lifting heavier on set 1 does not move later sets.
 *
 * A warm-up the plan gives a weight is the exception to all of the above: it
 * is the plan's warm-up scaled to the first working set's weight (typed, else
 * its placeholder), so saved warm-ups move with progression instead of
 * repeating last session's numbers (#3835).
 */
/**
 * A working set's prior weight plus the progression increment, raised to the
 * next weight the linked machine has when it has a weight stack (#3990).
 * Both are added as they read in the display unit, as the progression engine
 * does: stored pound weights carry kg rounding (10 lb is 4.54 kg), which an
 * AMRAP multiplier can grow past the stack's tolerance (35.03 lb would be
 * raised to the next position instead of reading as 35 lb).
 */
function progressedWeightKg(
  previousKg: number,
  incrementKg: number,
  machineStack: MachineWeightStack | null | undefined,
  weightUnit: 'kg' | 'lbs'
): number {
  const raised = previousKg + incrementKg;
  const target = weightToKg(
    storedWeightInUnit(previousKg, weightUnit) +
      storedWeightInUnit(incrementKg, weightUnit),
    weightUnit
  );
  return progressOnMachineStackKg(machineStack, target, previousKg) ?? raised;
}

/**
 * Pairs each current set with its counterpart in the last session, warm-ups
 * with warm-ups, drop sets with drop sets and working sets with working sets,
 * each in order. Pairing by plain position let warm-ups added ahead of the
 * working sets take their history, leaving the working sets with a dash, and
 * let a drop set stand in for a working set's baseline (#3834). A set with no
 * counterpart (more sets than last time, or warm-ups where there were none)
 * is undefined.
 */
export function alignPreviousSets<T extends { setType?: string | null }>(
  sets: readonly { set_type?: string | null }[],
  previousSets: readonly T[] | undefined
): (T | undefined)[] {
  const kindOf = (setType: string | null | undefined) =>
    isWarmupSetType(setType)
      ? 'warmup'
      : isWarmupOrDropSetType(setType)
        ? 'drop'
        : 'working';
  const previousOfKind = {
    warmup: [] as T[],
    drop: [] as T[],
    working: [] as T[],
  };
  for (const s of previousSets ?? []) previousOfKind[kindOf(s.setType)].push(s);
  const taken = { warmup: 0, drop: 0, working: 0 };
  return sets.map((set) => {
    const kind = kindOf(set.set_type);
    return previousOfKind[kind][taken[kind]++];
  });
}

export function resolveAssumedSetValues(
  sets: readonly SetTargetSet[],
  previousSets: readonly ExerciseRecentSessionSet[] | undefined,
  plannedBySetId?: Record<string, PlannedSetValues>,
  overrides?: AssumedSetOverrides
): AssumedSetValues[] {
  const progressionIncrementKg = overrides?.progressionIncrementKg;
  const rampIncrementKg = overrides?.rampIncrementKg;
  const rampSteps = isWeightRampActive(rampIncrementKg)
    ? weightRampStepIndexes(sets)
    : null;
  let rampBaseKg: number | null = null;
  let workingIndex = 0;
  // On a deload day, the last working set's deloaded weight: a working set
  // with no working counterpart last time takes it rather than its planned
  // weight, so it is not heavier than the deloaded sets before it (#3834).
  let lastDeloadedWorkingKg: number | null = null;
  const lastEffective = {
    warmup: {
      weight: null,
      reps: null,
      duration: null,
      distance: null,
    } as AssumedSetValues,
    working: {
      weight: null,
      reps: null,
      duration: null,
      distance: null,
    } as AssumedSetValues,
  };
  const alignedPrevious = alignPreviousSets(sets, previousSets);
  const resolved = sets.map((set, index) => {
    const tier = isWarmupSetType(set.set_type) ? 'warmup' : 'working';
    const previous = alignedPrevious[index];
    const planned = plannedBySetId?.[String(set.id)];
    const planFirst = planned?.preferOverHistory === true;

    const progressionLoadFactor = overrides?.progressionLoadFactor;
    const hasPreviousWorkingWeight =
      tier === 'working' && previous?.weight != null && previous.weight > 0;
    const isWorkingSet =
      tier === 'working' && !isWarmupOrDropSetType(set.set_type);
    // Only a set with no previous weight takes the carry; a recorded weight
    // (0, or an assisted negative) stays as it was.
    const deloadCarryKg =
      progressionLoadFactor != null && isWorkingSet && previous?.weight == null
        ? lastDeloadedWorkingKg
        : null;
    const progressedPreviousWeight =
      hasPreviousWorkingWeight && progressionLoadFactor != null
        ? applyDeloadFactorKg(
            previous.weight as number,
            progressionLoadFactor,
            overrides?.weightUnit ?? 'kg',
            overrides?.machineStack
          )
        : hasPreviousWorkingWeight &&
            progressionIncrementKg != null &&
            progressionIncrementKg > 0
          ? progressedWeightKg(
              previous.weight as number,
              progressionIncrementKg,
              overrides?.machineStack,
              overrides?.weightUnit ?? 'kg'
            )
          : (deloadCarryKg ?? previous?.weight);
    if (
      progressionLoadFactor != null &&
      isWorkingSet &&
      progressedPreviousWeight != null &&
      progressedPreviousWeight > 0
    ) {
      lastDeloadedWorkingKg = progressedPreviousWeight;
    }
    // A lighter adaptive day applies to whatever the working set would
    // otherwise start from — history, or the plan when this preset has no
    // history yet — but never to the carried-forward value, which already
    // holds an adapted weight.
    const adaptiveLoadFactor = overrides?.adaptiveLoadFactor;
    const sourceWeight = planFirst
      ? (planned?.weight ?? progressedPreviousWeight)
      : (progressedPreviousWeight ?? planned?.weight);
    const adaptedSourceWeight =
      tier === 'working' && adaptiveLoadFactor != null && sourceWeight != null
        ? applyAdaptiveLoadFactorKg(
            sourceWeight,
            adaptiveLoadFactor,
            overrides?.weightUnit ?? 'kg',
            overrides?.machineStack
          )
        : sourceWeight;

    let weight = adaptedSourceWeight ?? lastEffective[tier].weight;
    // On a machine with a weight stack (#3990), a weight taken over as it is
    // (planned, or last time's) goes onto the stack: a working set to the
    // nearest position, a warm-up or drop set only down, so it never rounds
    // up onto the working weight. Computed ones are already on it.
    if (weight != null && weight > 0) {
      weight =
        keptWeightOnMachineStackKg(
          overrides?.machineStack,
          weight,
          isWarmupOrDropSetType(set.set_type)
        ) ?? weight;
      if (overrides?.fixedWeights) {
        weight = clampToMachineStackKg(overrides.machineStack, weight);
      }
    }
    const rampStep = rampSteps?.[index] ?? null;
    if (rampStep === 0) {
      rampBaseKg = weight != null && weight > 0 ? weight : null;
    } else if (
      rampStep != null &&
      rampBaseKg != null &&
      isWeightRampActive(rampIncrementKg)
    ) {
      weight = calculateRampedWeightKg(
        rampBaseKg,
        rampStep,
        rampIncrementKg,
        overrides?.weightUnit ?? 'kg',
        overrides?.machineStack
      );
    }

    // Rep targets are for working sets only; drop sets keep their own reps.
    const progressionReps =
      tier === 'working' && !isWarmupOrDropSetType(set.set_type)
        ? overrides?.progressionRepTargets?.[workingIndex++]
        : undefined;
    const historyReps = progressionReps ?? previous?.reps;
    const assumed: AssumedSetValues = {
      weight,
      reps:
        (planFirst
          ? (planned?.reps ?? historyReps)
          : (historyReps ?? planned?.reps)) ?? lastEffective[tier].reps,
      duration:
        (planFirst
          ? (planned?.duration ?? previous?.duration)
          : (previous?.duration ?? planned?.duration)) ??
        lastEffective[tier].duration ??
        null,
      distance:
        (planFirst
          ? (planned?.distance ?? previous?.distance)
          : (previous?.distance ?? planned?.distance)) ??
        lastEffective[tier].distance ??
        null,
    };
    lastEffective[tier].weight = set.weight ?? assumed.weight;
    lastEffective[tier].reps = set.reps ?? assumed.reps;
    lastEffective[tier].duration = set.duration ?? assumed.duration;
    lastEffective[tier].distance = set.distance ?? assumed.distance;
    return assumed;
  });

  // Planned warm-ups follow the first working set as it now stands (typed, or
  // its placeholder after progression), which comes after them in the list.
  const firstWorkingIndex = sets.findIndex(
    (s) => !isWarmupOrDropSetType(s.set_type)
  );
  const workingKg =
    firstWorkingIndex >= 0
      ? (sets[firstWorkingIndex]!.weight ?? resolved[firstWorkingIndex]!.weight)
      : null;
  return resolved.map((assumed, index) => {
    const scaled = scaledPlannedWarmupKg(
      sets,
      index,
      plannedBySetId,
      workingKg,
      overrides
    );
    return scaled === undefined ? assumed : { ...assumed, weight: scaled };
  });
}

/**
 * The preset exercise settings a live workout needs but the server's session
 * entries don't carry: between-session progression and the within-session
 * ramp. Captured from the preset at live start, keyed by session exercise id.
 * Increments that are weights are kg.
 */
export interface LiveExerciseConfig {
  /** The gym machine linked in the preset and its settings (#3990). */
  machine?: PresetExerciseMachine | null;
  progression_mode?:
    'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression' | null;
  rep_goal?: number | null;
  /** Double progression: bottom of the rep range and the rep step. */
  rep_range_min?: number | null;
  rep_step?: number | null;
  increment_type?: 'weight' | 'reps' | null;
  increment_value?: number | null;
  equipment_brand?: string | null;
  ramp_increment?: number | null;
  /**
   * How planned warm-ups follow the working weight (#3835): the lifter's
   * warm-up rounding step in the display unit, and the empty bar in kg for a
   * barbell exercise. Filled in at live start from the app preferences and
   * the plate inventory; absent means the plate step and no bar.
   */
  warmup_increment?: number | null;
  warmup_bar_kg?: number | null;
  /** Failure handling and AMRAP bonus (#3834). Null = off / default. */
  failures_allowed?: number | null;
  deload_percent?: number | null;
  amrap_bonus_reps?: number | null;
  amrap_bonus_multiplier?: number | null;
}

const optionalNumber = (value: number | null | undefined) =>
  value != null ? Number(value) : null;

/** Pick the live-relevant settings off a preset exercise. */
export function liveExerciseConfigFromPreset(
  exercise: Partial<LiveExerciseConfig>
): LiveExerciseConfig {
  return {
    machine: exercise.machine ?? null,
    progression_mode: exercise.progression_mode ?? null,
    rep_goal: exercise.rep_goal ?? null,
    rep_range_min: optionalNumber(exercise.rep_range_min),
    rep_step: optionalNumber(exercise.rep_step),
    increment_type: exercise.increment_type ?? null,
    increment_value:
      exercise.increment_value != null
        ? Number(exercise.increment_value)
        : null,
    equipment_brand: exercise.equipment_brand ?? null,
    ramp_increment:
      exercise.ramp_increment != null ? Number(exercise.ramp_increment) : null,
    failures_allowed: optionalNumber(exercise.failures_allowed),
    deload_percent: optionalNumber(exercise.deload_percent),
    amrap_bonus_reps: optionalNumber(exercise.amrap_bonus_reps),
    amrap_bonus_multiplier: optionalNumber(exercise.amrap_bonus_multiplier),
  };
}

type ProgressionPreviousSet = ExerciseRecentSessionSet & {
  set_type?: string | null;
};

/**
 * Evaluate between-session progression for one exercise against its most
 * recent prior session. Null when the exercise has no rep goal and isn't in
 * fixed mode (nothing configured). The engine works in the display unit, so
 * weights and a weight increment (stored kg) are converted in. The sessions
 * before that one (newest first) only count consecutive failures (#3834).
 */
export function evaluateExerciseProgression(
  config: LiveExerciseConfig,
  sets: readonly Pick<SetTargetSet, 'set_type'>[],
  previousSets: readonly ExerciseRecentSessionSet[] | undefined,
  weightUnit: 'kg' | 'lbs',
  earlierSessions?: readonly (readonly ExerciseRecentSessionSet[])[]
): ProgressionEvaluationResult | null {
  // Fixed mode and double progression work with their defaults when no rep
  // goal is set; the other modes have nothing to progress against.
  if (
    !config.rep_goal &&
    config.progression_mode !== 'fixed' &&
    config.progression_mode !== 'double_progression'
  ) {
    return null;
  }
  // Target sets are working sets: warm-ups and drop sets are left out, as
  // the engine leaves them out of the goal.
  const workingSets = sets.filter((s) => !isWarmupOrDropSetType(s.set_type));
  const progressionMode = config.progression_mode ?? 'rep_goal';
  // Double progression raises the reps through its range on its own, so its
  // increment is always the weight step.
  const incrementType =
    progressionMode === 'double_progression'
      ? 'weight'
      : (config.increment_type ?? 'weight');
  const incrementValue = config.increment_value ?? 2.5;
  // Step-load always raises reps, so its increment is a count even when the
  // stored increment_type says weight (the repository's default).
  const incrementIsWeight =
    incrementType === 'weight' && progressionMode !== 'step_load';
  const setTypeOf = (s: ExerciseRecentSessionSet) =>
    (s as ProgressionPreviousSet).set_type ?? s.setType;
  const workingSetsOf = (
    session: readonly ExerciseRecentSessionSet[] | undefined
  ) => (session ?? []).filter((s) => !isWarmupSetType(setTypeOf(s)));
  // Rounded as they were typed, so the suggestion reads 95 lb rather than
  // the 94.997… that float kg↔lb round trips add up to.
  const toHistory = (session: readonly ExerciseRecentSessionSet[]) =>
    session.map((s, idx) => ({
      setNumber: idx + 1,
      reps: s.reps ?? 0,
      weight: s.weight ? storedWeightInUnit(s.weight, weightUnit) : 0,
      setType: setTypeOf(s) ?? null,
    }));
  const baseWeightOf = (session: readonly ExerciseRecentSessionSet[]) =>
    session[0]?.weight ? storedWeightInUnit(session[0].weight, weightUnit) : 0;
  const workingPreviousSets = workingSetsOf(previousSets);
  const earlier = (earlierSessions ?? [])
    .map(workingSetsOf)
    .filter((session) => session.length > 0)
    .map((session) => ({
      baseWeight: baseWeightOf(session),
      sets: toHistory(session),
    }));
  return evaluateProgression(
    {
      progressionMode,
      targetSets: workingSets.length || 3,
      repGoal: config.rep_goal,
      repRangeMin: config.rep_range_min ?? null,
      repStep: config.rep_step ?? null,
      incrementType,
      incrementValue: incrementIsWeight
        ? storedWeightInUnit(incrementValue, weightUnit)
        : incrementValue,
      equipmentBrand: config.equipment_brand ?? null,
      failuresAllowed: config.failures_allowed ?? null,
      deloadPercent: config.deload_percent ?? null,
      amrapBonusReps: config.amrap_bonus_reps ?? null,
      amrapBonusMultiplier: config.amrap_bonus_multiplier ?? null,
      weightUnit,
      machineStack: config.machine?.weight_stack ?? null,
      fixedWeights: isFixedWeight(config.machine),
    },
    workingPreviousSets.length > 0
      ? {
          baseWeight: baseWeightOf(workingPreviousSets),
          sets: toHistory(workingPreviousSets),
          earlierSessions: earlier,
        }
      : null
  );
}

/**
 * The kg bump placeholders take when progression says to add weight; an
 * AMRAP bonus (#3834) multiplies the increment.
 */
export function progressionIncrementKgFor(
  config: LiveExerciseConfig,
  result: ProgressionEvaluationResult | null
): number | null {
  return result?.goalAchieved &&
    (result.status === 'PROGRESSION_WEIGHT_INCREASE' ||
      result.status === 'PROGRESSION_BONUS_INCREASE')
    ? (Number(config.increment_value) || 2.5) *
        (result.incrementMultiplier ?? 1)
    : null;
}

/** The deload multiplier (#3834) when progression says to deload. */
export function progressionLoadFactorFor(
  result: ProgressionEvaluationResult | null
): number | null {
  return result?.status === 'DELOAD' ? (result.loadFactor ?? null) : null;
}

/** The live-start settings a placeholder resolves against. */
export interface LiveAssumeSources {
  plannedSetValues: Record<string, PlannedSetValues>;
  exerciseConfigs?: Record<string, LiveExerciseConfig>;
  weightUnit?: 'kg' | 'lbs';
  /** Per-exercise unit switches (#4049); an exercise's own unit wins. */
  exerciseUnits?: ExerciseUnits;
  workoutFormat?: WorkoutFormat;
  /** Adaptive signals per library `exercise_id` (issue #1560). */
  coachingSignals?: Record<string, ExerciseCoachingSignal | null>;
  /** Lighter sessions on the way back from time off, while they last. */
  returnEase?: LiftReturnEase | null;
  /** Session exercise ids whose adaptive adjustment the user declined. */
  declinedAdaptive?: Record<string, true>;
  /**
   * The sessions before the last one per library `exercise_id`, newest
   * first, for counting consecutive failed sessions (#3834).
   */
  earlierSessionSets?: Record<string, ExerciseRecentSessionSet[][]>;
}

/**
 * The adaptive adjustment in force for one live session exercise: none when
 * the user declined it, when the workout is clock-driven (interval/WOD sets
 * aren't load-prescribed), or when there is no recent signal.
 */
export function liveAdaptiveAdjustment(
  exercise: Pick<SetTargetExercise, 'id' | 'exercise_id'>,
  sources: Pick<
    LiveAssumeSources,
    | 'coachingSignals'
    | 'declinedAdaptive'
    | 'workoutFormat'
    | 'exerciseConfigs'
    | 'returnEase'
  >
): AdaptiveAdjustment {
  if ((sources.workoutFormat ?? 'standard') !== 'standard') {
    return NO_ADAPTIVE_ADJUSTMENT;
  }
  if (sources.declinedAdaptive?.[String(exercise.id)]) {
    return NO_ADAPTIVE_ADJUSTMENT;
  }
  const fromSignals =
    exercise.exercise_id == null
      ? NO_ADAPTIVE_ADJUSTMENT
      : adaptiveAdjustmentForMode(
          decideAdaptiveAdjustment(
            sources.coachingSignals?.[exercise.exercise_id]
          ),
          sources.exerciseConfigs?.[String(exercise.id)]?.progression_mode
        );
  return withReturnEase(fromSignals, sources.returnEase);
}

/**
 * {@link resolveLiveAssumedSetValues} with what decided the values: the
 * progression engine's result, the adaptive adjustment that was applied (a
 * deload leaves coaching out), the kg step that went onto the working sets
 * and the deload factor.
 */
export interface LiveSetTargets {
  values: AssumedSetValues[];
  progression: ProgressionEvaluationResult | null;
  adaptive: AdaptiveAdjustment;
  progressionIncrementKg: number | null;
  progressionLoadFactor: number | null;
}

/**
 * {@link resolveAssumedSetValues} for one live session exercise with its
 * progression bump and ramp applied — the single resolution the live row, a
 * no-typing completion, the HUD and the rest notification all share, so what
 * a row shows is what logging it records. The ramp is standard-format only:
 * interval/WOD sets are clock-driven.
 */
export function resolveLiveAssumedSetValues(
  exercise: SetTargetExercise,
  previousSets: readonly ExerciseRecentSessionSet[] | undefined,
  sources: LiveAssumeSources,
  earlierSessions?: readonly (readonly ExerciseRecentSessionSet[])[]
): AssumedSetValues[] {
  return resolveLiveSetTargets(exercise, previousSets, sources, earlierSessions)
    .values;
}

/**
 * {@link resolveLiveAssumedSetValues} together with what decided the values
 * ({@link LiveSetTargets}), for a client that explains them (the server's
 * suggested-targets endpoint).
 */
export function resolveLiveSetTargets(
  exercise: SetTargetExercise,
  previousSets: readonly ExerciseRecentSessionSet[] | undefined,
  sources: LiveAssumeSources,
  earlierSessions: readonly (readonly ExerciseRecentSessionSet[])[] = historyForExercise(
    sources.earlierSessionSets ?? {},
    exercise.exercise_id
  ) ?? []
): LiveSetTargets {
  const weightUnit = exerciseWeightUnit(
    sources.exerciseUnits,
    String(exercise.id),
    sources.weightUnit ?? 'kg'
  );
  const config = sources.exerciseConfigs?.[String(exercise.id)];
  const progression =
    config == null
      ? null
      : evaluateExerciseProgression(
          config,
          exercise.sets,
          previousSets,
          weightUnit,
          earlierSessions
        );
  const progressionLoadFactor = progressionLoadFactorFor(progression);
  // Adaptive coaching (#1560) nudges the engine's output: it can cancel an
  // increase, add one step, or lighten the day. Pain never adds load. A
  // deload (#3834) already lightens the day, so coaching leaves it alone
  // rather than undoing it or lightening it twice.
  const adaptive = adaptiveAdjustmentForProgression(
    liveAdaptiveAdjustment(exercise, sources),
    progression
  );
  const engineIncrementKg =
    config == null ? null : progressionIncrementKgFor(config, progression);
  const progressionIncrementKg = adaptive.blockIncrease
    ? null
    : adaptive.addIncrement && engineIncrementKg == null
      ? adaptiveIncrementKgFor(config, weightUnit)
      : engineIncrementKg;
  const workingSetCount = exercise.sets.filter(
    (s) => !isWarmupOrDropSetType(s.set_type)
  ).length;
  // A weight increase adaptive coaching adds on its own starts a double
  // progression's sets at the bottom of the range, as the engine's does.
  // Only when the weight really goes up: a bodyweight or assisted set, or
  // one at the top of a machine's stack, keeps its weight and its reps.
  // Checked on the history paired with today's working sets, the same
  // pairing the weights are taken from, so a set from last time with no
  // counterpart today can't restart the reps.
  const alignedPrevious = alignPreviousSets(exercise.sets, previousSets);
  const adaptiveRaisedDoubleProgression =
    config?.progression_mode === 'double_progression' &&
    engineIncrementKg == null &&
    progressionIncrementKg != null &&
    exercise.sets.some((set, index) => {
      if (isWarmupOrDropSetType(set.set_type)) return false;
      const weight = alignedPrevious[index]?.weight ?? 0;
      return (
        weight > 0 &&
        progressedWeightKg(
          weight,
          progressionIncrementKg,
          config.machine?.weight_stack ?? null,
          weightUnit
        ) > weight
      );
    });
  const progressionRepTargets = adaptive.blockIncrease
    ? null
    : adaptiveRaisedDoubleProgression
      ? doubleProgressionRestartReps(
          { repGoal: config.rep_goal, repRangeMin: config.rep_range_min },
          workingSetCount
        )
      : distributeProgressionReps(
          progression,
          config?.progression_mode ?? 'rep_goal',
          workingSetCount
        );
  const rampIncrementKg =
    (sources.workoutFormat ?? 'standard') === 'standard'
      ? (config?.ramp_increment ?? null)
      : null;
  const values = resolveAssumedSetValues(
    exercise.sets,
    previousSets,
    sources.plannedSetValues,
    {
      progressionIncrementKg,
      progressionRepTargets,
      rampIncrementKg,
      weightUnit,
      adaptiveLoadFactor: adaptive.loadFactor,
      warmupOptions: {
        increment: config?.warmup_increment ?? undefined,
        barWeightKg: config?.warmup_bar_kg ?? undefined,
      },
      progressionLoadFactor,
      machineStack: config?.machine?.weight_stack ?? null,
      fixedWeights: isFixedWeight(config?.machine),
    }
  );
  return {
    values,
    progression,
    adaptive,
    progressionIncrementKg,
    progressionLoadFactor,
  };
}

/**
 * The kg step a "too easy twice" adaptive increase adds: the preset's own
 * weight increment when it has one, else one loadable step in the lifter's
 * unit (2.5 kg / 5 lb).
 */
function adaptiveIncrementKgFor(
  config: LiveExerciseConfig | undefined,
  weightUnit: 'kg' | 'lbs'
): number {
  // Double progression's increment is always the weight step.
  if (
    config?.increment_value != null &&
    (config.progression_mode === 'double_progression' ||
      ((config.increment_type ?? 'weight') === 'weight' &&
        config.progression_mode !== 'step_load'))
  ) {
    return Number(config.increment_value);
  }
  return adaptiveWeightStepKg(weightUnit);
}
