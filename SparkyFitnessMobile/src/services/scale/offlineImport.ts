import type { FoodItem } from '../../types/foods';
import type { MealType } from '../../types/mealTypes';
import { newUuid } from '../../utils/ids';
import type { CreateFoodEntryPayload } from '../api/foodEntriesApi';
import { gramsToExactQuantity, gramsToQuantity } from './massUnits';
import type {
  ScaleNutritionProfile,
  ScaleOfflineRecord,
  ScalePreset,
} from './ScaleDriver';

const OFFLINE_ENTRY_NOTE = 'Logged offline via Cosori Smart Scale';

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatLocalDate(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatLocalTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function unitsPer100g(servingUnit: string | undefined): number | null {
  const unitNorm = (servingUnit ?? '').trim().toLowerCase();
  return gramsToQuantity(100, unitNorm);
}

/**
 * Normalizes a displayed food's nutrition values into a per-100g profile for
 * two-way nutrition scales. Returns null when the serving unit is not a mass unit.
 */
export function buildScaleNutritionProfile(
  name: string,
  values: {
    servingSize: number;
    servingUnit: string;
    calories?: number;
    protein?: number;
    fat?: number;
    saturatedFat?: number;
    transFat?: number;
    carbs?: number;
    fiber?: number;
    sugars?: number;
    cholesterol?: number;
    sodium?: number;
    iron?: number;
  }
): ScaleNutritionProfile | null {
  if (!(values.servingSize > 0)) return null;
  const per100 = unitsPer100g(values.servingUnit);
  if (per100 === null) return null;
  const factor = per100 / values.servingSize;
  return {
    name: name || 'Food',
    calories100g: (values.calories || 0) * factor,
    protein100g: (values.protein || 0) * factor,
    fat100g: (values.fat || 0) * factor,
    saturatedFat100g: (values.saturatedFat || 0) * factor,
    transFat100g: (values.transFat || 0) * factor,
    carbs100g: (values.carbs || 0) * factor,
    fiber100g: (values.fiber || 0) * factor,
    sugars100g: (values.sugars || 0) * factor,
    cholesterolMg100g: (values.cholesterol || 0) * factor,
    sodiumMg100g: (values.sodium || 0) * factor,
    ironMg100g: (values.iron || 0) * factor,
  };
}

/**
 * Converts a SparkyFitness library food into a Cosori scale preset normalized
 * to a 100g reference weight. Returns null if the default serving is not a mass unit.
 */
export function foodItemToScalePreset(
  food: FoodItem,
  slotId: number
): ScalePreset | null {
  const v = food.default_variant;
  if (!v || !(v.serving_size > 0)) return null;
  const per100 = unitsPer100g(v.serving_unit);
  if (per100 === null) return null;
  const factor = per100 / v.serving_size;
  return {
    slotId,
    name: food.name || 'Food',
    referenceWeightGrams: 100,
    profile: {
      name: food.name || 'Food',
      calories100g: round1((v.calories || 0) * factor),
      protein100g: round1((v.protein || 0) * factor),
      fat100g: round1((v.fat || 0) * factor),
      saturatedFat100g: round1((v.saturated_fat || 0) * factor),
      transFat100g: round1((v.trans_fat || 0) * factor),
      carbs100g: round1((v.carbs || 0) * factor),
      fiber100g: round1((v.dietary_fiber || 0) * factor),
      sugars100g: round1((v.sugars || 0) * factor),
      cholesterolMg100g: round1((v.cholesterol || 0) * factor),
      sodiumMg100g: round1((v.sodium || 0) * factor),
      ironMg100g: round1((v.iron || 0) * factor),
    },
  };
}

/**
 * Infers the best meal type ID from a Unix timestamp (seconds) in local time.
 */
export function inferMealTypeId(
  timestampSeconds: number,
  mealTypes: readonly MealType[]
): string | null {
  if (mealTypes.length === 0) return null;
  const date =
    timestampSeconds > 0 ? new Date(timestampSeconds * 1000) : new Date();
  const hour = date.getHours();
  const target =
    hour < 11
      ? 'breakfast'
      : hour < 15
        ? 'lunch'
        : hour < 21
          ? 'dinner'
          : 'snack';
  const match = mealTypes.find((mt) => mt.name.toLowerCase().includes(target));
  return match?.id ?? mealTypes[0].id;
}

/**
 * Builds a CreateFoodEntryPayload from a Cosori 0x4446 offline weighing record.
 * Links to `matchedFood` when supplied with a mass default variant (converting
 * grams to the variant's serving unit); otherwise submits a standalone per-100g
 * snapshot matching the scale's recorded macros.
 */
export function buildOfflineFoodEntryPayload(
  record: ScaleOfflineRecord,
  mealTypeId: string,
  matchedFood?: FoodItem | null,
  clientId?: string
): CreateFoodEntryPayload {
  const date =
    record.timestamp > 0 ? new Date(record.timestamp * 1000) : new Date();
  const resolvedClientId = clientId ?? newUuid();

  if (matchedFood && matchedFood.default_variant?.id) {
    const converted = gramsToExactQuantity(
      record.grams,
      matchedFood.default_variant.serving_unit
    );
    if (converted !== null && converted > 0) {
      const rounded = Math.round(converted * 10000) / 10000;
      const linkedQty = rounded > 0 ? rounded : converted;
      return {
        meal_type_id: mealTypeId,
        quantity: linkedQty,
        unit: matchedFood.default_variant.serving_unit,
        entry_date: formatLocalDate(date),
        entry_time: formatLocalTime(date),
        notes: OFFLINE_ENTRY_NOTE,
        client_id: resolvedClientId,
        food_id: matchedFood.id,
        variant_id: matchedFood.default_variant.id,
      };
    }
  }

  const quantity = Math.max(0.1, round1(record.grams));
  const factor = record.grams > 0 ? 100 / record.grams : 0;
  return {
    meal_type_id: mealTypeId,
    quantity,
    unit: 'g',
    entry_date: formatLocalDate(date),
    entry_time: formatLocalTime(date),
    notes: OFFLINE_ENTRY_NOTE,
    client_id: resolvedClientId,
    food_name: record.name || 'Cosori Offline Food',
    serving_size: 100,
    serving_unit: 'g',
    calories: round1(record.caloriesKcal * factor),
    protein: round1(record.proteinG * factor),
    carbs: round1(record.carbsG * factor),
    fat: round1(record.fatG * factor),
    saturated_fat: round1(record.saturatedFatG * factor),
    trans_fat: round1(record.transFatG * factor),
    dietary_fiber: round1(record.fiberG * factor),
    sugars: round1(record.sugarsG * factor),
    cholesterol: round1(record.cholesterolMg * factor),
    sodium: round1(record.sodiumMg * factor),
    iron: round1(record.ironMg * factor),
  };
}
