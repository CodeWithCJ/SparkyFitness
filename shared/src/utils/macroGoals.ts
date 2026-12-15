export const MACRO_KEYS = ['protein', 'carbs', 'fat'] as const;
export type MacroKey = (typeof MACRO_KEYS)[number];

export const MACRO_MODES = ['grams', 'percentage', 'g_per_kg'] as const;
export type MacroMode = (typeof MACRO_MODES)[number];

export const MACRO_KCAL_PER_GRAM: Record<MacroKey, number> = {
  protein: 4,
  carbs: 4,
  fat: 9,
};

/** Kilocalories per gram of alcohol, for foods that carry grams of it. */
const ALCOHOL_KCAL_PER_GRAM = 7;

/**
 * Calories worked out from a food's macros (#2365): 4 per gram of protein and
 * carbs, 9 per gram of fat, plus 7 per gram of alcohol. A blank or missing
 * value counts as 0. Returns null when none of the macros has a value, so a
 * blank form is never "calculated" to 0.
 */
export function caloriesFromMacros(macros: {
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  alcohol?: number | null;
}): number | null {
  const parts = [macros.protein, macros.carbs, macros.fat, macros.alcohol];
  if (parts.every((value) => value === null || value === undefined)) {
    return null;
  }
  const grams = (value: number | null | undefined) =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : 0;
  return (
    grams(macros.protein) * MACRO_KCAL_PER_GRAM.protein +
    grams(macros.carbs) * MACRO_KCAL_PER_GRAM.carbs +
    grams(macros.fat) * MACRO_KCAL_PER_GRAM.fat +
    grams(macros.alcohol) * ALCOHOL_KCAL_PER_GRAM
  );
}

export interface MacroCalorieMismatch {
  expectedKcal: number;
  enteredKcal: number;
  diffKcal: number;
}

/**
 * Returns mismatch details when entered calories differ from macro-derived
 * calories (4/4/9 + 7 for alcohol) by more than 15% and 25 kcal (#1796).
 * Returns null when calories or macros are missing/zero or within tolerance.
 */
export function macroCalorieMismatch(params: {
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  alcohol?: number | null;
}): MacroCalorieMismatch | null {
  const entered = params.calories;
  if (
    typeof entered !== 'number' ||
    !Number.isFinite(entered) ||
    entered <= 0
  ) {
    return null;
  }
  const expected = caloriesFromMacros(params);
  if (expected === null || expected <= 0) return null;
  const diff = Math.abs(entered - expected);
  const threshold = Math.max(25, expected * 0.15);
  if (diff <= threshold) return null;
  return {
    expectedKcal: Math.round(expected),
    enteredKcal: Math.round(entered),
    diffKcal: Math.round(diff),
  };
}

export interface MacroGoalFields {
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  protein_percentage?: number | null;
  carbs_percentage?: number | null;
  fat_percentage?: number | null;
  protein_g_per_kg?: number | null;
  carbs_g_per_kg?: number | null;
  fat_g_per_kg?: number | null;
  macro_reference_weight_kg?: number | null;
}

function isFiniteNonNull(value: unknown): value is number {
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string' && value.trim() !== '') {
    return Number.isFinite(Number(value));
  }
  return false;
}

/** Determine the active input mode for a single macro from stored goal fields. */
export function macroModeOf(goal: MacroGoalFields, macro: MacroKey): MacroMode {
  if (isFiniteNonNull(goal[`${macro}_percentage`])) return 'percentage';
  if (isFiniteNonNull(goal[`${macro}_g_per_kg`])) return 'g_per_kg';
  return 'grams';
}

/** Calculate macro grams from a percentage of daily calories (after fiber deduction). */
export function calculateMacroGramsFromPercentage(
  calories: number,
  percentage: number,
  macro: MacroKey,
  dietaryFiber = 0
): number {
  const fiber = Number(dietaryFiber) || 0;
  const adjustedCalories = Math.max(0, (Number(calories) || 0) - fiber * 2);
  return (
    (adjustedCalories * (Number(percentage) / 100)) / MACRO_KCAL_PER_GRAM[macro]
  );
}

/** Calculate macro grams from g/kg of body weight, rounded to whole grams. */
export function calculateMacroGramsFromBodyWeight(
  gPerKg: number,
  weightKg: number
): number {
  const rate = Number(gPerKg);
  const weight = Number(weightKg);
  if (
    !Number.isFinite(rate) ||
    !Number.isFinite(weight) ||
    rate < 0 ||
    weight <= 0
  ) {
    return 0;
  }
  return Math.round(rate * weight);
}

export interface ResolveMacroGramsInput {
  macro: MacroKey;
  mode: MacroMode;
  value: number;
  calories?: number;
  dietaryFiber?: number;
  referenceWeightKg?: number | null;
  round?: boolean;
}

/** Resolve gram target for one macro from its mode and input value. */
export function resolveMacroGrams({
  macro,
  mode,
  value,
  calories = 0,
  dietaryFiber = 0,
  referenceWeightKg,
  round = false,
}: ResolveMacroGramsInput): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return 0;

  if (mode === 'percentage') {
    const grams = calculateMacroGramsFromPercentage(
      calories,
      num,
      macro,
      dietaryFiber
    );
    return round ? Math.round(grams) : grams;
  }

  if (mode === 'g_per_kg') {
    if (!isFiniteNonNull(referenceWeightKg) || Number(referenceWeightKg) <= 0) {
      return 0;
    }
    return calculateMacroGramsFromBodyWeight(num, Number(referenceWeightKg));
  }

  return num;
}

export interface ResolveDayMacroTargetsInput {
  goal: MacroGoalFields;
  macroCalories: number;
  dietaryFiber?: number;
  autoUpdateWithWeighIn?: boolean;
  dayWeightKg?: number | null;
}

/**
 * Resolve effective daily protein, carbs, and fat grams for a goal row.
 * - Percentage macros scale from `macroCalories`.
 * - g/kg macros scale from `dayWeightKg` when `autoUpdateWithWeighIn` is true
 *   (falling back to `macro_reference_weight_kg`, then stored grams).
 * - Gram macros keep their stored value.
 */
export function resolveDayMacroTargets({
  goal,
  macroCalories,
  dietaryFiber = 0,
  autoUpdateWithWeighIn = false,
  dayWeightKg = null,
}: ResolveDayMacroTargetsInput): {
  protein: number;
  carbs: number;
  fat: number;
} {
  const effectiveWeightKg =
    autoUpdateWithWeighIn &&
    isFiniteNonNull(dayWeightKg) &&
    Number(dayWeightKg) > 0
      ? Number(dayWeightKg)
      : isFiniteNonNull(goal.macro_reference_weight_kg) &&
          Number(goal.macro_reference_weight_kg) > 0
        ? Number(goal.macro_reference_weight_kg)
        : null;

  const resolveOne = (macro: MacroKey): number => {
    const mode = macroModeOf(goal, macro);
    if (mode === 'percentage') {
      return calculateMacroGramsFromPercentage(
        macroCalories,
        Number(goal[`${macro}_percentage`]),
        macro,
        dietaryFiber
      );
    }
    if (mode === 'g_per_kg') {
      if (effectiveWeightKg !== null) {
        return calculateMacroGramsFromBodyWeight(
          Number(goal[`${macro}_g_per_kg`]),
          effectiveWeightKg
        );
      }
      return Number(goal[macro]) || 0;
    }
    return Number(goal[macro]) || 0;
  };

  return {
    protein: resolveOne('protein'),
    carbs: resolveOne('carbs'),
    fat: resolveOne('fat'),
  };
}

export function hasAnyGPerKgMacro(goal: MacroGoalFields): boolean {
  return MACRO_KEYS.some((m) => macroModeOf(goal, m) === 'g_per_kg');
}

export function allMacrosArePercentage(
  modes: Record<MacroKey, MacroMode>
): boolean {
  return MACRO_KEYS.every((m) => modes[m] === 'percentage');
}

export function isMacroDistributionValid(
  goal: MacroGoalFields,
  latestWeightKg?: number | null
): boolean {
  if (hasAnyGPerKgMacro(goal)) {
    const hasRef =
      (goal.macro_reference_weight_kg !== null &&
        goal.macro_reference_weight_kg !== undefined &&
        goal.macro_reference_weight_kg > 0) ||
      (latestWeightKg !== null &&
        latestWeightKg !== undefined &&
        latestWeightKg > 0);
    if (!hasRef) return false;
  }
  const modes = {
    protein: macroModeOf(goal, 'protein'),
    carbs: macroModeOf(goal, 'carbs'),
    fat: macroModeOf(goal, 'fat'),
  };
  if (!allMacrosArePercentage(modes)) return true;
  const total =
    (Number(goal.protein_percentage) || 0) +
    (Number(goal.carbs_percentage) || 0) +
    (Number(goal.fat_percentage) || 0);
  return Math.round(total) === 100;
}

export type MacroEditableGoal = MacroGoalFields & {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  dietary_fiber?: number | null;
};

export function finalizeMacrosForSave<T extends MacroEditableGoal>(
  goal: T,
  latestWeightKg?: number | null
): T {
  const next = { ...goal };
  const anyGPerKg = hasAnyGPerKgMacro(next);
  const refWeightKg =
    next.macro_reference_weight_kg && next.macro_reference_weight_kg > 0
      ? next.macro_reference_weight_kg
      : latestWeightKg && latestWeightKg > 0
        ? latestWeightKg
        : null;

  next.macro_reference_weight_kg = anyGPerKg ? refWeightKg : null;

  for (const macro of MACRO_KEYS) {
    const mode = macroModeOf(next, macro);
    if (mode === 'percentage') {
      next[macro] = resolveMacroGrams({
        macro,
        mode: 'percentage',
        value: Number(next[`${macro}_percentage`]) || 0,
        calories: next.calories,
        dietaryFiber: next.dietary_fiber ?? 0,
        round: true,
      });
      next[`${macro}_g_per_kg`] = null;
    } else if (mode === 'g_per_kg') {
      next[macro] = resolveMacroGrams({
        macro,
        mode: 'g_per_kg',
        value: Number(next[`${macro}_g_per_kg`]) || 0,
        referenceWeightKg: refWeightKg,
        round: true,
      });
      next[`${macro}_percentage`] = null;
    } else {
      next[`${macro}_percentage`] = null;
      next[`${macro}_g_per_kg`] = null;
    }
  }

  return next;
}
