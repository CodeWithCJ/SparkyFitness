import {
  CompletedSetHistory,
  DEFAULT_AMRAP_BONUS_MULTIPLIER,
  defaultDeloadPercentFor,
  doubleProgressionBottom,
  doubleProgressionTop,
  DEFAULT_DOUBLE_PROGRESSION_REP_STEP,
  ExerciseProgressionConfig,
  ExerciseSessionPerformance,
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
  clampToMachineStackKg,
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
  // Double progression always ends in a weight increase.
  if (mode === 'double_progression') return true;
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
 * Whether one session met the goal: in fixed mode and double progression
 * every target set reached the per-set reps (the top of the range), otherwise
 * the session total reached the rep goal.
 */
function sessionMeetsGoal(
  config: ExerciseProgressionConfig,
  sets: readonly CompletedSetHistory[]
): boolean {
  const validSets = countedSets(sets);
  if (
    config.progressionMode === 'fixed' ||
    config.progressionMode === 'double_progression'
  ) {
    // An empty goal is 8 in fixed mode and the top of the default range
    // in double progression, as each editor shows it.
    const targetPerSet =
      config.progressionMode === 'double_progression'
        ? doubleProgressionRange(config).top
        : (config.repGoal ?? 8);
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
  if (onStack == null) return raised;
  return kgToUnit(
    config.fixedWeights
      ? clampToMachineStackKg(config.machineStack, onStack)
      : onStack,
    unit
  );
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
  holdMessage: string,
  /** Missed sessions in a row when the mode counts them its own way. */
  missedInARow?: number
): ProgressionEvaluationResult | null {
  if (config.failuresAllowed == null || !isWeightProgression(config)) {
    return null;
  }
  const failures = missedInARow ?? consecutiveFailures(config, lastPerformance);
  if (failures > config.failuresAllowed) {
    const percent =
      config.deloadPercent ?? defaultDeloadPercentFor(config.progressionMode);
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
 * was goes to the nearest one (`nearestOnMachineStackKg`). With fixed
 * weights it also stays between the lightest and the heaviest of the set.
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
  if (onStack == null) return result;
  const suggestedKg = config.fixedWeights
    ? clampToMachineStackKg(config.machineStack, onStack)
    : onStack;
  return { ...result, suggestedWeight: kgToUnit(suggestedKg, unit) };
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

  if (config.progressionMode === 'double_progression') {
    return evaluateDoubleProgression(config, lastPerformance);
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

interface DoubleProgressionRange {
  bottom: number;
  top: number;
  step: number;
}

/**
 * The rep range of a double progression: the rep goal is the top (the reps
 * per set that trigger the weight increase, as in fixed mode), the bottom is
 * at least one rep under it. Fields left empty take the defaults the editors show
 * (8 to 12, step 1), as an empty fixed-mode goal counts as 8.
 */
function doubleProgressionRange(
  config: Pick<ExerciseProgressionConfig, 'repGoal' | 'repRangeMin' | 'repStep'>
): DoubleProgressionRange {
  return {
    top: doubleProgressionTop(config.repGoal),
    bottom: doubleProgressionBottom(config.repGoal, config.repRangeMin),
    step: config.repStep ?? DEFAULT_DOUBLE_PROGRESSION_REP_STEP,
  };
}

/**
 * Double progression: every working set at the bottom of the range, where the
 * sets start after any weight increase or deload.
 */
export function doubleProgressionRestartReps(
  config: Pick<ExerciseProgressionConfig, 'repGoal' | 'repRangeMin'>,
  workingSetCount: number
): number[] {
  const { bottom } = doubleProgressionRange(config);
  return Array.from({ length: workingSetCount }, () => bottom);
}

function totalReps(sets: readonly CompletedSetHistory[]): number {
  return sets.reduce((sum, s) => sum + s.reps, 0);
}

/**
 * Whether a double progression session counts as missed: a working set fell
 * below the bottom of the range, or the reps did not go up from the session
 * before it at the same weight. Without such a session (the first one at a
 * new weight) only the bottom of the range counts.
 */
function doubleProgressionMissed(
  range: DoubleProgressionRange,
  session: ExerciseSessionPerformance,
  sessionBefore: ExerciseSessionPerformance | undefined
): boolean {
  const sets = countedSets(session.sets);
  if (sets.some((s) => s.reps < range.bottom)) return true;
  if (
    sessionBefore == null ||
    !sameLoad(sessionBefore.baseWeight, session.baseWeight)
  ) {
    return false;
  }
  return totalReps(sets) <= totalReps(countedSets(sessionBefore.sets));
}

/**
 * Missed double progression sessions in a row at the last session's weight,
 * the last one included. A session with more reps, one that reached the top,
 * or one at another weight ends the run.
 */
function doubleProgressionMissedInARow(
  config: ExerciseProgressionConfig,
  range: DoubleProgressionRange,
  lastPerformance: LastExercisePerformance
): number {
  const sessions: ExerciseSessionPerformance[] = [
    lastPerformance,
    ...(lastPerformance.earlierSessions ?? []),
  ];
  let missed = 0;
  for (let i = 0; i < sessions.length; i++) {
    const session = sessions[i]!;
    if (!sameLoad(session.baseWeight, lastPerformance.baseWeight)) break;
    if (sessionMeetsGoal(config, session.sets)) break;
    if (!doubleProgressionMissed(range, session, sessions[i + 1])) break;
    missed += 1;
  }
  return missed;
}

/**
 * Each working set's next rep target: last session's reps for that set plus
 * the step, kept inside the range. A set that had no counterpart last time
 * starts at the bottom.
 */
function climbingRepTargets(
  range: DoubleProgressionRange,
  sets: readonly CompletedSetHistory[],
  targetSets: number
): number[] {
  return Array.from({ length: targetSets }, (_, i) => {
    const last = sets[i]?.reps;
    if (last == null) return range.bottom;
    return Math.min(range.top, Math.max(range.bottom, last + range.step));
  });
}

/**
 * Double progression: the reps of each working set climb through the range
 * by the rep step; once every working set reached the top, the weight goes up
 * by the increment and the sets start again at the bottom. Missed sessions
 * (see {@link doubleProgressionMissed}) hold the weight and, past the
 * failures allowed, deload (5% unless set); the reps keep climbing after a
 * deload, as with less weight the lifter manages at least as many.
 */
function evaluateDoubleProgression(
  config: ExerciseProgressionConfig,
  lastPerformance: LastExercisePerformance
): ProgressionEvaluationResult {
  const range = doubleProgressionRange(config);
  const validSets = countedSets(lastPerformance.sets);
  const totalRepsAchieved = totalReps(validSets);
  const repDifference = totalRepsAchieved - config.targetSets * range.top;
  const fromBottom = doubleProgressionRestartReps(config, config.targetSets);

  const goalMet = sessionMeetsGoal(config, lastPerformance.sets);
  const multiplier = goalMet
    ? amrapBonusMultiplier(config, lastPerformance.sets)
    : 1;
  const newWeight = goalMet
    ? increasedWeight(
        config,
        lastPerformance.baseWeight,
        config.incrementValue * multiplier
      )
    : lastPerformance.baseWeight;

  if (
    goalMet &&
    (!(lastPerformance.baseWeight > 0) ||
      !(newWeight > lastPerformance.baseWeight))
  ) {
    // No heavier weight to go to (bodyweight or assisted, or the top of a
    // machine's stack): the sets stay at the top instead of starting again
    // at the bottom for the same weight.
    return {
      goalAchieved: true,
      status: 'MAINTAIN_TARGET',
      suggestedWeight: lastPerformance.baseWeight,
      suggestedRepGoal: range.top,
      totalRepsAchieved,
      repDifference,
      repTargets: Array.from({ length: config.targetSets }, () => range.top),
      message: `All ${config.targetSets} sets reached ${range.top} reps. Add weight to keep progressing.`,
    };
  }

  if (goalMet) {
    return {
      goalAchieved: true,
      status:
        multiplier > 1
          ? 'PROGRESSION_BONUS_INCREASE'
          : 'PROGRESSION_WEIGHT_INCREASE',
      suggestedWeight: newWeight,
      suggestedRepGoal: range.bottom,
      totalRepsAchieved,
      repDifference,
      incrementMultiplier: multiplier,
      repTargets: fromBottom,
      message:
        multiplier > 1
          ? `All ${config.targetSets} sets reached ${range.top} reps and the AMRAP set reached ${config.amrapBonusReps}! Increase weight by ${multiplier}x to ${newWeight} and start again at ${range.bottom} reps.`
          : `All ${config.targetSets} sets reached ${range.top} reps! Increase weight to ${newWeight} and start again at ${range.bottom} reps.`,
    };
  }

  const climbing = climbingRepTargets(range, validSets, config.targetSets);
  const suggestedRepGoal = Math.max(...climbing);
  const missed = doubleProgressionMissedInARow(config, range, lastPerformance);
  if (missed === 0) {
    return {
      goalAchieved: true,
      status: 'PROGRESSION_REPS_INCREASE',
      suggestedWeight: lastPerformance.baseWeight,
      suggestedRepGoal,
      totalRepsAchieved,
      repDifference,
      repTargets: climbing,
      message: `Reps went up (${totalRepsAchieved} reps). Aim for ${climbing.join('/')} reps at the same weight.`,
    };
  }

  const holdBase = {
    goalAchieved: false,
    suggestedWeight: lastPerformance.baseWeight,
    suggestedRepGoal,
    totalRepsAchieved,
    repDifference,
    repTargets: climbing,
  };
  const holdMessage = `No more reps than last time (${totalRepsAchieved} reps). Hold weight and aim for ${climbing.join('/')} reps.`;
  const outcome = failureOutcome(
    config,
    lastPerformance,
    holdBase,
    holdMessage,
    missed
  );
  // A deload keeps the climbing targets: with less weight the lifter
  // manages at least as many reps as at the heavier one.
  return (
    outcome ?? { ...holdBase, status: 'MAINTAIN_TARGET', message: holdMessage }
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
 * working sets with earlier sets taking the remainder. Double progression
 * gives its own per-set targets on every outcome (`repTargets`).
 */
export function distributeProgressionReps(
  result: ProgressionEvaluationResult | null,
  progressionMode: ExerciseProgressionConfig['progressionMode'],
  workingSetCount: number
): number[] | null {
  if (result?.repTargets != null && workingSetCount > 0) {
    return result.repTargets.slice(0, workingSetCount);
  }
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
