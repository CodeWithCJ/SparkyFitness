import {
  CompletedSetHistory,
  DEFAULT_AMRAP_BONUS_MULTIPLIER,
  DEFAULT_DELOAD_PERCENT,
  ExerciseProgressionConfig,
  LastExercisePerformance,
  ProgressionEvaluationResult,
} from '../types/progression.ts';
import {
  NO_ADAPTIVE_ADJUSTMENT,
  adaptiveWeightStep,
  type AdaptiveAdjustment,
} from './adaptiveCoaching.ts';
import { isWarmupOrDropSetType } from './dropSetCalculator.ts';
import {
  nearestOnMachineStackKg,
  progressOnMachineStackKg,
  reduceOnMachineStackKg,
  type MachineWeightStack,
} from './machineWeightStack.ts';

/**
 * Two decimals: enough for any plate step in kg or lb, and it keeps float
 * noise from adding a weight and an increment (92.8 + 2.5) out of the
 * suggestion and the message it is quoted in.
 */
function roundSuggestedWeight(weight: number): number {
  return Math.round(weight * 100) / 100;
}

/**
 * AMRAP sets: the web labels them "AMRAP"; mobile has no AMRAP type and its
 * "Failure" set (a set taken to failure) is the same thing.
 */
export function isAmrapSetType(setType: string | null | undefined): boolean {
  const normalized = setType
    ? setType.toLowerCase().replace(/[^a-z]/g, '')
    : '';
  return normalized === 'amrap' || normalized === 'failure';
}

/** Failure handling and the AMRAP bonus only apply to weight progression. */
function isWeightProgression(config: ExerciseProgressionConfig): boolean {
  const mode = config.progressionMode ?? 'rep_goal';
  return (
    (mode === 'rep_goal' || mode === 'fixed') &&
    config.incrementType === 'weight'
  );
}

/**
 * The sets a session's goal is judged on: completed working sets with reps.
 * Warm-ups and drop sets are not working sets, so a trailing drop set can
 * neither make up a missed set nor count as an extra target set.
 */
function countedSets(sets: readonly CompletedSetHistory[]) {
  return sets.filter(
    (s) =>
      s.completed !== false && s.reps > 0 && !isWarmupOrDropSetType(s.setType)
  );
}

/**
 * Whether one session met the goal: in fixed mode every target set reached
 * the per-set reps, otherwise the session total reached the rep goal.
 */
function sessionMeetsGoal(
  config: ExerciseProgressionConfig,
  sets: readonly CompletedSetHistory[]
): boolean {
  const validSets = countedSets(sets);
  if (config.progressionMode === 'fixed') {
    const targetPerSet = config.repGoal ?? 8;
    const successfulSets = validSets.filter(
      (s) => s.reps >= targetPerSet
    ).length;
    return (
      validSets.length >= config.targetSets &&
      successfulSets >= config.targetSets
    );
  }
  const total = validSets.reduce((sum, s) => sum + s.reps, 0);
  return total >= (config.repGoal ?? config.targetSets * 8);
}

const KG_PER_LB = 0.45359237;

/** A weight in the lifter's unit, in kg. */
function unitToKg(weight: number, unit: 'kg' | 'lbs'): number {
  return unit === 'kg' ? weight : weight * KG_PER_LB;
}

/** A kg weight in the lifter's unit, two decimals as the engine suggests. */
function kgToUnit(weightKg: number, unit: 'kg' | 'lbs'): number {
  return roundSuggestedWeight(unit === 'kg' ? weightKg : weightKg / KG_PER_LB);
}

/**
 * The weight an increase suggests: last weight plus the increment, raised to
 * the next weight the linked machine has when it has a weight stack (#3990).
 */
function increasedWeight(
  config: ExerciseProgressionConfig,
  baseWeight: number,
  increment: number
): number {
  const raised = roundSuggestedWeight(baseWeight + increment);
  const unit = config.weightUnit ?? 'kg';
  const onStack = progressOnMachineStackKg(
    config.machineStack,
    unitToKg(raised, unit),
    unitToKg(baseWeight, unit)
  );
  return onStack == null ? raised : kgToUnit(onStack, unit);
}

/**
 * {@link applyDeloadFactor}, or on a machine with a weight stack (#3990) the
 * deload lowered to a weight the machine has.
 */
function deloadedWeight(
  weight: number,
  loadFactor: number,
  unit: 'kg' | 'lbs',
  machineStack: MachineWeightStack | null | undefined
): number {
  const onStack = reduceOnMachineStackKg(
    machineStack,
    unitToKg(weight, unit),
    loadFactor
  );
  if (onStack == null) return applyDeloadFactor(weight, loadFactor, unit);
  const deloaded = kgToUnit(onStack, unit);
  return deloaded < weight ? deloaded : weight;
}

/**
 * A deload of a weight in the lifter's unit: the weight times the factor,
 * rounded down to a loadable step (2.5 kg / 5 lb). A weight the deload
 * cannot take a step off (the result would not be lighter, or not above
 * zero) is returned unchanged, so the lift holds instead.
 */
export function applyDeloadFactor(
  weight: number,
  loadFactor: number,
  unit: 'kg' | 'lbs'
): number {
  if (!(weight > 0) || !(loadFactor < 1)) return weight;
  const step = adaptiveWeightStep(unit);
  // The tolerance only absorbs float noise (a product that should land on a
  // step but reads a hair under it); anything genuinely below a step, such
  // as 87.499, still rounds down to the step beneath.
  const steps = Math.floor((weight * loadFactor) / step + 1e-9);
  const rounded = Math.round(steps * step * 100) / 100;
  return rounded > 0 && rounded < weight ? rounded : weight;
}

/**
 * {@link applyDeloadFactor} for a stored kg weight: rounded in the lifter's
 * unit, returned in kg. With a machine weight stack (#3990) the deload lands
 * on a weight the machine has instead (`reduceOnMachineStackKg`).
 */
export function applyDeloadFactorKg(
  weightKg: number,
  loadFactor: number,
  unit: 'kg' | 'lbs',
  machineStack?: MachineWeightStack | null
): number {
  const onStack = reduceOnMachineStackKg(machineStack, weightKg, loadFactor);
  if (onStack != null) return onStack;
  if (unit === 'kg') return applyDeloadFactor(weightKg, loadFactor, 'kg');
  // Stored kg has two decimals, so 120 lb reads back as 119.9976 lb; rounded
  // to the 0.1 lb it is shown in, the deload starts from 120 lb as the
  // lifter sees it rather than one plate step lighter.
  const pounds = Math.round((weightKg / KG_PER_LB) * 10) / 10;
  const deloaded = applyDeloadFactor(pounds, loadFactor, 'lbs');
  if (deloaded === pounds) return weightKg;
  return Math.round(deloaded * KG_PER_LB * 10000) / 10000;
}

/** Two base weights in the display unit count as the same load. */
function sameLoad(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.05;
}

/**
 * Missed sessions in a row at the last session's weight, the last one
 * included. A success, or a session at another weight (an increase or an
 * earlier deload), ends the run, so the count resets after either.
 */
function consecutiveFailures(
  config: ExerciseProgressionConfig,
  lastPerformance: LastExercisePerformance
): number {
  let failures = 1;
  for (const session of lastPerformance.earlierSessions ?? []) {
    if (!sameLoad(session.baseWeight, lastPerformance.baseWeight)) break;
    if (sessionMeetsGoal(config, session.sets)) break;
    failures += 1;
  }
  return failures;
}

/**
 * The increment multiplier the AMRAP bonus earns: the last working set is an
 * AMRAP set and reached the threshold. 1 when no bonus applies.
 */
function amrapBonusMultiplier(
  config: ExerciseProgressionConfig,
  sets: readonly CompletedSetHistory[]
): number {
  if (config.amrapBonusReps == null || !isWeightProgression(config)) return 1;
  const working = countedSets(sets);
  const last = working[working.length - 1];
  if (!last || !isAmrapSetType(last.setType)) return 1;
  if (last.reps < config.amrapBonusReps) return 1;
  return config.amrapBonusMultiplier ?? DEFAULT_AMRAP_BONUS_MULTIPLIER;
}

/**
 * A weight-progression session that missed its goal: hold the weight, or,
 * once the misses in a row exceed the failures allowed, deload. Null when
 * failure handling is off, so the caller keeps its usual hold.
 */
function failureOutcome(
  config: ExerciseProgressionConfig,
  lastPerformance: LastExercisePerformance,
  base: Omit<ProgressionEvaluationResult, 'status' | 'message'>,
  holdMessage: string
): ProgressionEvaluationResult | null {
  if (config.failuresAllowed == null || !isWeightProgression(config)) {
    return null;
  }
  const failures = consecutiveFailures(config, lastPerformance);
  if (failures > config.failuresAllowed) {
    const percent = config.deloadPercent ?? DEFAULT_DELOAD_PERCENT;
    const loadFactor = 1 - percent / 100;
    const deloaded = deloadedWeight(
      lastPerformance.baseWeight,
      loadFactor,
      config.weightUnit ?? 'kg',
      config.machineStack
    );
    // A weight too light to drop a loadable step stays where it is.
    if (deloaded < lastPerformance.baseWeight) {
      return {
        ...base,
        status: 'DELOAD',
        suggestedWeight: deloaded,
        loadFactor,
        consecutiveFailures: failures,
        message: `Missed the goal ${failures} ${failures === 1 ? 'session' : 'sessions'} in a row. Deload ${percent}% to ${deloaded}.`,
      };
    }
  }
  return {
    ...base,
    status: 'FAILURE_HOLD',
    consecutiveFailures: failures,
    message: `${holdMessage} Missed ${failures} of ${config.failuresAllowed} allowed before a deload.`,
  };
}

/**
 * Statuses whose suggested weight the engine works out itself (and already
 * puts on a machine's stack); every other status suggests the last weight
 * taken over as it is.
 */
const COMPUTED_WEIGHT_STATUSES: ReadonlySet<string> = new Set([
  'PROGRESSION_WEIGHT_INCREASE',
  'PROGRESSION_BONUS_INCREASE',
  'DELOAD',
  'FIRST_SESSION',
]);

/**
 * The next session's suggestion from the last one. On a machine with a
 * weight stack (#3990) the suggested weight is always one the machine has: an
 * increase goes up to it, a deload comes down to it, and a weight kept as it
 * was goes to the nearest one (`nearestOnMachineStackKg`).
 */
export function evaluateProgression(
  config: ExerciseProgressionConfig,
  lastPerformance?: LastExercisePerformance | null
): ProgressionEvaluationResult {
  const result = evaluateProgressionOnPlates(config, lastPerformance);
  if (
    config.machineStack == null ||
    COMPUTED_WEIGHT_STATUSES.has(result.status) ||
    !(result.suggestedWeight > 0)
  ) {
    return result;
  }
  const unit = config.weightUnit ?? 'kg';
  const onStack = nearestOnMachineStackKg(
    config.machineStack,
    unitToKg(result.suggestedWeight, unit)
  );
  return onStack == null
    ? result
    : { ...result, suggestedWeight: kgToUnit(onStack, unit) };
}

function evaluateProgressionOnPlates(
  config: ExerciseProgressionConfig,
  lastPerformance?: LastExercisePerformance | null
): ProgressionEvaluationResult {
  if (config.progressionMode === 'manual') {
    return {
      goalAchieved: false,
      status: 'MANUAL',
      suggestedWeight: lastPerformance?.baseWeight ?? 0,
      suggestedRepGoal: config.repGoal ?? 0,
      totalRepsAchieved: 0,
      repDifference: 0,
      message: 'Manual progression mode.',
    };
  }

  const effectiveRepGoal = config.repGoal ?? config.targetSets * 8;

  if (
    !lastPerformance ||
    !lastPerformance.sets ||
    lastPerformance.sets.length === 0
  ) {
    return {
      goalAchieved: false,
      status: 'FIRST_SESSION',
      suggestedWeight: 0,
      suggestedRepGoal: effectiveRepGoal,
      totalRepsAchieved: 0,
      repDifference: -effectiveRepGoal,
      message: 'First session for this exercise. Establish baseline.',
    };
  }

  const validSets = countedSets(lastPerformance.sets);
  const totalRepsAchieved = validSets.reduce((sum, s) => sum + s.reps, 0);
  const goalAchieved = sessionMeetsGoal(config, lastPerformance.sets);
  let repDifference = 0;

  if (config.progressionMode === 'fixed') {
    const targetPerSet = config.repGoal ?? 8;
    const successfulSets = validSets.filter(
      (s) => s.reps >= targetPerSet
    ).length;
    repDifference = totalRepsAchieved - config.targetSets * targetPerSet;

    if (goalAchieved) {
      if (config.incrementType === 'weight') {
        const multiplier = amrapBonusMultiplier(config, lastPerformance.sets);
        const newWeight = increasedWeight(
          config,
          lastPerformance.baseWeight,
          config.incrementValue * multiplier
        );
        return {
          goalAchieved: true,
          status:
            multiplier > 1
              ? 'PROGRESSION_BONUS_INCREASE'
              : 'PROGRESSION_WEIGHT_INCREASE',
          suggestedWeight: newWeight,
          suggestedRepGoal: targetPerSet,
          totalRepsAchieved,
          repDifference,
          incrementMultiplier: multiplier,
          message:
            multiplier > 1
              ? `All ${config.targetSets} sets reached ${targetPerSet} reps and the AMRAP set reached ${config.amrapBonusReps}! Increase weight by ${multiplier}x to ${newWeight}.`
              : `All ${config.targetSets} sets reached ${targetPerSet} reps! Increase weight to ${newWeight}.`,
        };
      } else {
        const newRepGoal = targetPerSet + config.incrementValue;
        return {
          goalAchieved: true,
          status: 'PROGRESSION_REPS_INCREASE',
          suggestedWeight: lastPerformance.baseWeight,
          suggestedRepGoal: newRepGoal,
          totalRepsAchieved,
          repDifference,
          message: `All ${config.targetSets} sets reached ${targetPerSet} reps! Target increased to ${newRepGoal} reps per set.`,
        };
      }
    }

    const holdBase = {
      goalAchieved: false,
      suggestedWeight: lastPerformance.baseWeight,
      suggestedRepGoal: targetPerSet,
      totalRepsAchieved,
      repDifference,
    };
    const holdMessage = `${successfulSets}/${config.targetSets} sets reached ${targetPerSet} reps. Hold weight.`;
    return (
      failureOutcome(config, lastPerformance, holdBase, holdMessage) ?? {
        ...holdBase,
        status: 'MAINTAIN_TARGET',
        message: holdMessage,
      }
    );
  }

  // Handle 'rep_goal' and 'step_load' modes
  repDifference = totalRepsAchieved - effectiveRepGoal;

  if (goalAchieved) {
    // Mode: step_load -> Keeps weight locked and steps up the target rep count
    if (config.progressionMode === 'step_load') {
      const newRepGoal = effectiveRepGoal + config.incrementValue;
      return {
        goalAchieved: true,
        status: 'PROGRESSION_REPS_INCREASE',
        suggestedWeight: lastPerformance.baseWeight,
        suggestedRepGoal: newRepGoal,
        totalRepsAchieved,
        repDifference,
        message: `Step-load rep target met (${totalRepsAchieved}/${effectiveRepGoal} reps)! Target increased to ${newRepGoal} reps at current load.`,
      };
    }

    // Mode: rep_goal with weight increment
    if (config.incrementType === 'weight') {
      const multiplier = amrapBonusMultiplier(config, lastPerformance.sets);
      const newWeight = increasedWeight(
        config,
        lastPerformance.baseWeight,
        config.incrementValue * multiplier
      );
      return {
        goalAchieved: true,
        status:
          multiplier > 1
            ? 'PROGRESSION_BONUS_INCREASE'
            : 'PROGRESSION_WEIGHT_INCREASE',
        suggestedWeight: newWeight,
        suggestedRepGoal: effectiveRepGoal,
        totalRepsAchieved,
        repDifference,
        incrementMultiplier: multiplier,
        message:
          multiplier > 1
            ? `Rep goal met (${totalRepsAchieved}/${effectiveRepGoal} reps) and the AMRAP set reached ${config.amrapBonusReps}! Increasing weight by ${multiplier}x to ${newWeight}.`
            : `Rep goal met (${totalRepsAchieved}/${effectiveRepGoal} reps)! Increasing weight to ${newWeight}.`,
      };
    }

    // Mode: rep_goal with rep increment
    const newRepGoal = effectiveRepGoal + config.incrementValue;
    return {
      goalAchieved: true,
      status: 'PROGRESSION_REPS_INCREASE',
      suggestedWeight: lastPerformance.baseWeight,
      suggestedRepGoal: newRepGoal,
      totalRepsAchieved,
      repDifference,
      message: `Rep goal met (${totalRepsAchieved}/${effectiveRepGoal} reps)! Target increased to ${newRepGoal} reps.`,
    };
  }

  const holdBase = {
    goalAchieved: false,
    suggestedWeight: lastPerformance.baseWeight,
    suggestedRepGoal: effectiveRepGoal,
    totalRepsAchieved,
    repDifference,
  };
  const holdMessage = `Goal not reached (${totalRepsAchieved}/${effectiveRepGoal} reps). Hold weight.`;
  return (
    failureOutcome(config, lastPerformance, holdBase, holdMessage) ?? {
      ...holdBase,
      status: 'MAINTAIN_TARGET',
      message: holdMessage,
    }
  );
}

/**
 * Adaptive coaching (#1560) as it applies on top of a progression result:
 * a deload (#3834) already lightens the day, so coaching neither undoes nor
 * repeats it, and a failure hold cancels a coaching increase, since the
 * lifter chose to hold the weight after a miss. Shared so web and mobile
 * apply the same rules.
 */
export function adaptiveAdjustmentForProgression(
  adjustment: AdaptiveAdjustment,
  progression: ProgressionEvaluationResult | null | undefined
): AdaptiveAdjustment {
  if (progression?.status === 'DELOAD') return NO_ADAPTIVE_ADJUSTMENT;
  if (progression?.status === 'FAILURE_HOLD' && adjustment.addIncrement) {
    return NO_ADAPTIVE_ADJUSTMENT;
  }
  return adjustment;
}

/**
 * Per-working-set rep targets after a rep progression, or null when the
 * evaluation didn't raise reps. Fixed mode's suggested goal is already per
 * set; rep_goal and step_load suggest a session total, split evenly across the
 * working sets with earlier sets taking the remainder.
 */
export function distributeProgressionReps(
  result: ProgressionEvaluationResult | null,
  progressionMode: ExerciseProgressionConfig['progressionMode'],
  workingSetCount: number
): number[] | null {
  if (
    result == null ||
    !result.goalAchieved ||
    result.status !== 'PROGRESSION_REPS_INCREASE' ||
    workingSetCount <= 0
  ) {
    return null;
  }
  if (progressionMode === 'fixed') {
    return Array.from(
      { length: workingSetCount },
      () => result.suggestedRepGoal
    );
  }
  const base = Math.floor(result.suggestedRepGoal / workingSetCount);
  const remainder = result.suggestedRepGoal % workingSetCount;
  return Array.from(
    { length: workingSetCount },
    (_, i) => base + (i < remainder ? 1 : 0)
  );
}
