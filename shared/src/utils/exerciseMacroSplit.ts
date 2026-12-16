/**
 * How the calories earned back from exercise are split across the macros
 * (#1955). Ids and numbers only; each app supplies the words.
 */
import {
  isAdaptiveEarnBackSuppressed,
  normalizeCalorieGoalAdjustmentMode,
} from './calorieCalculations.ts';
import {
  MACRO_KCAL_PER_GRAM,
  MACRO_KEYS,
  macroModeOf,
  resolveDayMacroTargets,
  type MacroGoalFields,
  type ResolveDayMacroTargetsInput,
} from './macroGoals.ts';

export const EXERCISE_MACRO_SPLIT_MODES = ['goal', 'custom'] as const;
export type ExerciseMacroSplitMode =
  (typeof EXERCISE_MACRO_SPLIT_MODES)[number];

/** Percentages of the earned-back calories: protein, carbs, fat. */
export type ExerciseMacroSplit = readonly [
  protein: number,
  carbs: number,
  fat: number,
];

export const DEFAULT_EXERCISE_MACRO_SPLIT: ExerciseMacroSplit = [0, 100, 0];

export const EXERCISE_MACRO_SPLIT_PRESETS = {
  allCarbs: [0, 100, 0],
  carbsAndFat: [0, 50, 50],
} as const satisfies Record<string, ExerciseMacroSplit>;

export type ExerciseMacroSplitPreset =
  keyof typeof EXERCISE_MACRO_SPLIT_PRESETS;

export interface MacroGrams {
  protein: number;
  carbs: number;
  fat: number;
}

/** Three whole percentages from 0 to 100 that add up to 100. */
export function isValidExerciseMacroSplit(split: readonly number[]): boolean {
  return (
    split.length === 3 &&
    split.every((part) => Number.isInteger(part) && part >= 0 && part <= 100) &&
    split[0]! + split[1]! + split[2]! === 100
  );
}

export function exerciseMacroSplitPresetOf(
  split: readonly number[]
): ExerciseMacroSplitPreset | null {
  const names = Object.keys(
    EXERCISE_MACRO_SPLIT_PRESETS
  ) as ExerciseMacroSplitPreset[];
  return (
    names.find((name) =>
      EXERCISE_MACRO_SPLIT_PRESETS[name].every((part, i) => part === split[i])
    ) ?? null
  );
}

/**
 * Whether exercise credit can change this day's macros at all, so the caller
 * can skip working the credit out otherwise.
 */
export function exerciseMacroCreditApplies(
  goal: MacroGoalFields,
  rules: {
    adjust_macros_with_exercise?: boolean | null;
    exercise_macro_split_mode?: ExerciseMacroSplitMode | null;
  }
): boolean {
  if (!rules.adjust_macros_with_exercise) return false;
  return (
    rules.exercise_macro_split_mode === 'custom' ||
    MACRO_KEYS.some((macro) => macroModeOf(goal, macro) === 'percentage')
  );
}

export type ExerciseMacroSplitInactiveReason =
  /** Dynamic + Adaptive: the target already holds activity; the switch is off. */
  | 'adaptive_activity_not_separate'
  /** Percentage + Adaptive: only Dynamic can count activity separately. */
  | 'adaptive_needs_dynamic'
  /** Percentage mode with 0% of exercise calories earned back. */
  | 'earn_back_zero'
  /** Fixed or Adaptive goal mode: exercise never raises the calorie budget. */
  | 'mode_has_no_earn_back';

export type ExerciseMacroSplitStatus =
  | { active: true }
  | { active: false; reason: ExerciseMacroSplitInactiveReason };

export interface ExerciseMacroSplitStatusInput {
  calorie_goal_adjustment_mode?: string | null;
  exercise_calorie_percentage?: number | null;
  goal_mode_calculation_method?: string | null;
  adaptive_activity_separate?: boolean | null;
}

/**
 * Whether logged exercise can raise the calorie goal at all with these
 * settings, i.e. whether the split has anything to divide. Mirrors the server's
 * earn-back (`computeCalorieBalance`); reports inactive only where that gives
 * zero, and active when unsure (TDEE and device projection).
 */
export function exerciseMacroSplitStatus(
  prefs: ExerciseMacroSplitStatusInput
): ExerciseMacroSplitStatus {
  const mode = normalizeCalorieGoalAdjustmentMode(
    prefs.calorie_goal_adjustment_mode
  );
  const method = prefs.goal_mode_calculation_method;
  const separate = prefs.adaptive_activity_separate;
  if (mode === 'fixed' || mode === 'adaptive') {
    return { active: false, reason: 'mode_has_no_earn_back' };
  }
  if (isAdaptiveEarnBackSuppressed(mode, method, separate)) {
    return {
      active: false,
      reason:
        mode === 'dynamic'
          ? 'adaptive_activity_not_separate'
          : 'adaptive_needs_dynamic',
    };
  }
  if (
    mode === 'percentage' &&
    !((prefs.exercise_calorie_percentage ?? 100) > 0)
  ) {
    return { active: false, reason: 'earn_back_zero' };
  }
  return { active: true };
}

export interface ResolveExerciseMacroTargetsInput extends ResolveDayMacroTargetsInput {
  /** Exercise calories after the earn-back rule; never subtracts. */
  creditKcal: number;
  splitMode: ExerciseMacroSplitMode;
  split: readonly number[];
}

const roundOne = (value: number): number => Math.round(value * 10) / 10;

/**
 * The day's macro grams with exercise credit included, and how many of those
 * grams came from the credit.
 *
 * - `goal`: the credit joins the calorie base, so only percentage macros grow.
 * - `custom`: the macros are worked out as without exercise and the credit is
 *   added on top by the split, for gram, percentage and g/kg goals alike.
 */
export function resolveExerciseMacroTargets({
  creditKcal,
  splitMode,
  split,
  ...dayInput
}: ResolveExerciseMacroTargetsInput): MacroGrams & { added: MacroGrams } {
  const credit = Math.max(0, Number(creditKcal) || 0);
  const base = resolveDayMacroTargets(dayInput);

  if (splitMode !== 'custom') {
    const targets = resolveDayMacroTargets({
      ...dayInput,
      macroCalories: dayInput.macroCalories + credit,
    });
    return {
      ...targets,
      added: {
        protein: roundOne(targets.protein - base.protein),
        carbs: roundOne(targets.carbs - base.carbs),
        fat: roundOne(targets.fat - base.fat),
      },
    };
  }

  const parts = isValidExerciseMacroSplit(split)
    ? split
    : DEFAULT_EXERCISE_MACRO_SPLIT;
  const added: MacroGrams = {
    protein: roundOne(
      (credit * (parts[0]! / 100)) / MACRO_KCAL_PER_GRAM.protein
    ),
    carbs: roundOne((credit * (parts[1]! / 100)) / MACRO_KCAL_PER_GRAM.carbs),
    fat: roundOne((credit * (parts[2]! / 100)) / MACRO_KCAL_PER_GRAM.fat),
  };
  return {
    protein: base.protein + added.protein,
    carbs: base.carbs + added.carbs,
    fat: base.fat + added.fat,
    added,
  };
}
