import {
  getConversionFactor,
  getUnitCategory,
} from './servingSizeConversions.ts';

/**
 * Logging saved meals/recipes by weight (g / oz).
 *
 * A meal template keeps its own serving_unit (e.g. 'serving', 'piece', 'g').
 * When logging or editing a meal in the diary, the user can switch into a
 * weight unit ('g' or 'oz'), using either a remembered batch weight from a
 * previous weight log, the recipe's own saved weight, or the auto-summed
 * weight of the recipe's ingredients (weight units converted to grams, volume
 * units treated as 1 g/ml, non-weight units skipped silently).
 */

export const MEAL_WEIGHT_UNITS = ['g', 'oz'] as const;

export type MealWeightUnit = (typeof MEAL_WEIGHT_UNITS)[number];

export type MealWeightPreference = 'metric' | 'imperial';

export function isMealWeightUnit(
  unit: string | null | undefined
): unit is MealWeightUnit {
  if (typeof unit !== 'string') return false;
  const normalized = unit.trim().toLowerCase();
  return (MEAL_WEIGHT_UNITS as readonly string[]).includes(normalized);
}

function normalizeMealWeightUnit(
  unit: string | null | undefined
): MealWeightUnit | null {
  if (typeof unit !== 'string') return null;
  const normalized = unit.trim().toLowerCase();
  if (normalized === 'g' || normalized === 'oz') return normalized;
  return null;
}

export function preferredMealWeightUnit(
  preference?: MealWeightPreference | null
): MealWeightUnit {
  return preference === 'imperial' ? 'oz' : 'g';
}

export function orderedMealWeightUnits(
  preference?: MealWeightPreference | null
): readonly MealWeightUnit[] {
  return preference === 'imperial' ? ['oz', 'g'] : ['g', 'oz'];
}

/**
 * Unit options offered when logging or editing a meal: the recipe's own unit
 * first, followed by 'g' and 'oz' ordered by metric/imperial preference with
 * duplicates removed.
 */
export function mealLoggingUnitOptions(
  templateUnit?: string | null,
  preference?: MealWeightPreference | null
): string[] {
  const baseUnit = templateUnit?.trim() || 'serving';
  const baseLower = baseUnit.toLowerCase();
  const options = [baseUnit];
  for (const weightUnit of orderedMealWeightUnits(preference)) {
    if (weightUnit !== baseLower) {
      options.push(weightUnit);
    }
  }
  return options;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function roundMealWeightForDisplay(
  value: number,
  _unit: MealWeightUnit
): number {
  if (!Number.isFinite(value)) return 0;
  return roundTo(value, 1);
}

export function formatMealWeightInput(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '';
  return Number(value.toPrecision(6))
    .toFixed(12)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
}

export function isSameMealWeightInput(
  a: number | null,
  b: number | null
): boolean {
  if (a === null || b === null) return a === b;
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  return formatMealWeightInput(a) === formatMealWeightInput(b);
}

export function convertMealWeight(
  amount: number,
  fromUnit: MealWeightUnit,
  toUnit: MealWeightUnit
): number {
  if (!Number.isFinite(amount) || amount <= 0) return 0;
  if (fromUnit === toUnit) return amount;
  // getConversionFactor(baseUnit, targetUnit): 1 targetUnit = X baseUnits
  // so 1 fromUnit = factor toUnits when baseUnit=toUnit, targetUnit=fromUnit.
  const factor = getConversionFactor(toUnit, fromUnit);
  if (factor === null || factor <= 0) return amount;
  return amount * factor;
}

export interface MealWeightIngredientInput {
  quantity?: number | string | null;
  unit?: string | null;
}

/**
 * Weight of one ingredient in grams.
 * - Weight units (g, kg, mg, oz, lb, lbs) convert directly to grams.
 * - Volume units (ml, l, cup, tbsp, tsp, fl oz) convert to ml and count as 1 g/ml.
 * - All other units return null and are skipped silently.
 */
export function ingredientWeightInGrams(
  ingredient: MealWeightIngredientInput
): number | null {
  const quantity = Number(ingredient.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const unit = ingredient.unit?.trim();
  if (!unit) return null;
  const category = getUnitCategory(unit);
  if (category === 'weight') {
    const gramsPerUnit = getConversionFactor('g', unit);
    if (gramsPerUnit === null) return null;
    return quantity * gramsPerUnit;
  }
  if (category === 'volume') {
    const mlPerUnit = getConversionFactor('ml', unit);
    if (mlPerUnit === null) return null;
    return quantity * mlPerUnit;
  }
  return null;
}

/**
 * Total auto-summed weight of a recipe's ingredients in grams.
 * Returns 0 when no ingredient has a weight or volume unit.
 */
export function calculateMealIngredientsWeightGrams(
  foods: ReadonlyArray<MealWeightIngredientInput>
): number {
  let total = 0;
  for (const item of foods) {
    const grams = ingredientWeightInGrams(item);
    if (grams !== null) {
      total += grams;
    }
  }
  return total > 0 ? roundTo(total, 3) : 0;
}

export type MealBatchWeightSource = 'template' | 'ingredients' | 'none';

export interface ResolvedMealBatchWeight {
  weight: number | null;
  source: MealBatchWeightSource;
  templateWeightInUnit: number | null;
  ingredientsWeightInUnit: number | null;
}

/**
 * Resolves the total dish weight (and quick-reset options) for a target weight
 * unit ('g' or 'oz') in priority order:
 *   1. Recipe template's own saved total weight (if saved in g or oz)
 *   2. Auto-summed ingredient weight (if > 0)
 *   3. None (null — user enters total dish weight manually)
 */
export function resolveMealBatchWeight(params: {
  targetUnit: MealWeightUnit;
  templateUnit?: string | null;
  templateTotalAmount?: number | null;
  ingredientsWeightGrams: number;
}): ResolvedMealBatchWeight {
  const {
    targetUnit,
    templateUnit,
    templateTotalAmount,
    ingredientsWeightGrams,
  } = params;

  const normalizedTemplateUnit = normalizeMealWeightUnit(templateUnit);
  const templateWeightInUnit =
    normalizedTemplateUnit &&
    typeof templateTotalAmount === 'number' &&
    Number.isFinite(templateTotalAmount) &&
    templateTotalAmount > 0
      ? convertMealWeight(
          templateTotalAmount,
          normalizedTemplateUnit,
          targetUnit
        )
      : null;

  const ingredientsWeightInUnit =
    Number.isFinite(ingredientsWeightGrams) && ingredientsWeightGrams > 0
      ? convertMealWeight(ingredientsWeightGrams, 'g', targetUnit)
      : null;

  if (templateWeightInUnit !== null) {
    return {
      weight: templateWeightInUnit,
      source: 'template',
      templateWeightInUnit,
      ingredientsWeightInUnit,
    };
  }
  if (ingredientsWeightInUnit !== null) {
    return {
      weight: ingredientsWeightInUnit,
      source: 'ingredients',
      templateWeightInUnit,
      ingredientsWeightInUnit,
    };
  }
  return {
    weight: null,
    source: 'none',
    templateWeightInUnit,
    ingredientsWeightInUnit,
  };
}

/**
 * Converts the currently entered portion quantity when switching logging units.
 * - Weight -> weight (g <-> oz): exact weight conversion.
 * - Non-weight <-> weight: preserves dish proportion (current / fromTotal * toTotal).
 * - Returns null when the target total amount is unavailable.
 */
export function convertMealPortionOnUnitSwitch(params: {
  currentQuantity: number;
  fromUnit: string;
  toUnit: string;
  fromTotalAmount: number;
  toTotalAmount: number | null;
}): number | null {
  const { currentQuantity, fromUnit, toUnit, fromTotalAmount, toTotalAmount } =
    params;
  if (!Number.isFinite(currentQuantity) || currentQuantity <= 0) return null;

  const fromWeight = normalizeMealWeightUnit(fromUnit);
  const toWeight = normalizeMealWeightUnit(toUnit);
  if (fromWeight && toWeight) {
    return convertMealWeight(currentQuantity, fromWeight, toWeight);
  }

  if (
    !Number.isFinite(fromTotalAmount) ||
    fromTotalAmount <= 0 ||
    toTotalAmount === null ||
    !Number.isFinite(toTotalAmount) ||
    toTotalAmount <= 0
  ) {
    return null;
  }

  const ratio = currentQuantity / fromTotalAmount;
  const converted = ratio * toTotalAmount;
  if (!Number.isFinite(converted) || converted <= 0) return null;
  return converted;
}
