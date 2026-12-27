import { mealTypeLabels } from '@workspace/shared';
import { getLocalizedMealLabel } from '../constants/meals';
import type { TFunction } from 'i18next';
import type { FoodEntry } from '../types/foodEntries';
import type { FoodDisplayValues } from './foodDetails';
import type { DailyGoals } from '../types/goals';
import type { MealType } from '../types/mealTypes';
import type {
  MealFood,
  MealFoodPayload,
  MealIngredientDraft,
} from '../types/meals';
import { calculateCustomNutrientTotals } from '../services/api/foodEntriesApi';

export type MealTypeKey = string;

export interface MealGroup {
  mealTypeId: string | null;
  name: string;
  sortOrder: number;
  entries: FoodEntry[];
  isSystem: boolean;
  /** The meal type's default time ('HH:MM' or 'HH:MM:SS'), when it has one. */
  defaultTime?: string | null;
}

export interface EntryNutrition {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
}

/**
 * Single source of truth for a KNOWN meal type's display label.
 *
 * The decision is based on ownership metadata, never on the name string alone:
 * - `user_id === null` (system)  → localized label via mealTypes.* (app language).
 * - `user_id !== null` (custom)  → the literal user-defined name.
 *
 * A custom category called "breakfast", "lunch", "dinner", "snack" or
 * "other" therefore always renders its literal name.
 */
export function getMealTypeDisplayLabel(
  mealType: Pick<MealType, 'name' | 'user_id'>,
  t: TFunction
): string {
  if (mealType.user_id != null) return mealType.name;
  const lower = mealType.name.toLowerCase();
  const key = lower === 'snack' ? 'snacks' : lower;
  return getLocalizedMealLabel(t, key);
}

/**
 * Fallback label for a HISTORICAL entry whose meal type definition is not
 * present in the active list (deleted, hidden, or an older server). The
 * snapshotted name is returned literally — never auto-translated just because
 * it happens to read "breakfast" — and only entries with no name at all fall
 * back to "Other".
 */
export function getHistoricalMealTypeLabel(
  name: string | null | undefined,
  t: TFunction
): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return t('mealTypes.other', { defaultValue: 'Other' });
  return trimmed;
}

/**
 * Resolves the display label for a FOOD ENTRY by canonical id first, falling
 * back to name-only resolution only when the entry has no `meal_type_id`.
 * An id that exists but no longer resolves (deleted/hidden custom type) keeps
 * its literal historical name instead of being rematched to an active type
 * that merely shares the name.
 */
export function getFoodEntryMealTypeLabel(
  entry: { meal_type_id?: string | null; meal_type?: string | null },
  mealTypes: MealType[],
  t: TFunction
): string {
  if (entry.meal_type_id) {
    const mt = mealTypes.find((m) => m.id === entry.meal_type_id);
    if (mt) return getMealTypeDisplayLabel(mt, t);
    return getHistoricalMealTypeLabel(entry.meal_type, t);
  }
  // No id: legacy name matching may occur (pre-id servers). Resolve against
  // the active list with ownership-aware display; blank names stay literal.
  const name = ((entry.meal_type || '') as string).toLowerCase();
  if (name) {
    const mt = mealTypes.find((m) => m.name.toLowerCase() === name);
    if (mt) return getMealTypeDisplayLabel(mt, t);
  }
  return getHistoricalMealTypeLabel(entry.meal_type, t);
}

export function getMealTypeLabels(types: MealType[], t: TFunction) {
  return mealTypeLabels(
    types,
    (type) => getMealTypeDisplayLabel(type, t),
    (name, type) =>
      type.user_id == null
        ? t('mealTypes.defaultLabel', {
            name,
            defaultValue: '{{name}} (Default)',
          })
        : t('mealTypes.customLabel', {
            name,
            defaultValue: '{{name}} (Custom)',
          })
  );
}

// Hidden categories still own diary entries. Only resolve a legacy name
// when exactly one category matches it, including hidden categories.
export function entryMealTypeId(
  entry: Pick<FoodEntry, 'meal_type' | 'meal_type_id'>,
  allMealTypes: MealType[]
) {
  if (entry.meal_type_id) return entry.meal_type_id;
  const key = entry.meal_type?.trim().toLowerCase();
  if (!key) return null;
  const matches = allMealTypes.filter(
    (type) => type.name.trim().toLowerCase() === key
  );
  return matches.length === 1 ? matches[0]!.id : null;
}

function historicalName(name: string | null | undefined) {
  return name?.trim() || 'Other';
}

export function groupFoodEntriesByMealType(
  entries: FoodEntry[],
  mealTypes: MealType[],
  includeEmpty = false,
  allMealTypes = mealTypes
): MealGroup[] {
  const typeMap = new Map<string, MealType>();
  for (const mt of mealTypes) {
    typeMap.set(mt.id, mt);
  }

  const groupMap = new Map<
    string,
    { entries: FoodEntry[]; mt: MealType | null }
  >();
  // Unmatched entries (hidden/deleted/legacy types) are grouped by their own
  // id when present, else by their snapshotted name, so two different unknown
  // types never collapse into a single "Other" bucket. Only entries with no
  // id and no name fall through to the synthetic "other" group.
  const fallbackGroups = new Map<
    string,
    { entries: FoodEntry[]; mealTypeId: string | null; name: string }
  >();

  for (const entry of entries) {
    const id = entryMealTypeId(entry, allMealTypes);
    const matched = id ? typeMap.get(id) : undefined;
    if (matched) {
      const key = matched.id;
      if (!groupMap.has(key)) {
        groupMap.set(key, { entries: [], mt: matched });
      }
      groupMap.get(key)!.entries.push(entry);
    } else {
      const fallbackName = historicalName(entry.meal_type);
      const key = id ? `id:${id}` : `name:${fallbackName.toLowerCase()}`;
      if (!fallbackGroups.has(key)) {
        fallbackGroups.set(key, {
          entries: [],
          mealTypeId: id,
          name: fallbackName,
        });
      }
      fallbackGroups.get(key)!.entries.push(entry);
    }
  }

  const result: MealGroup[] = [];
  for (const mt of mealTypes) {
    const group = groupMap.get(mt.id);
    if (group || (includeEmpty && mt.is_visible)) {
      result.push({
        mealTypeId: mt.id,
        name: mt.name,
        sortOrder: mt.sort_order ?? 999,
        entries: group?.entries ?? [],
        isSystem: mt.user_id === null,
        defaultTime: mt.default_time ?? null,
      });
    }
  }

  if (fallbackGroups.size > 0) {
    for (const group of fallbackGroups.values()) {
      result.push({
        mealTypeId: group.mealTypeId,
        name: group.name,
        sortOrder: 9999,
        entries: group.entries,
        isSystem: false,
      });
    }
  }

  return result.sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Display label for a grouped section. System groups (isSystem === true) use
 * the canonical MEAL_CONFIG label; every fallback/historical group
 * (isSystem === false) keeps its literal snapshotted name. Consumers branch on
 * `isSystem` — never on the raw name — so a deleted custom type named
 * "breakfast" never renders as the translated system "Breakfast".
 */
export function getMealGroupLabel(group: MealGroup, t: TFunction): string {
  if (group.isSystem) {
    const lower = group.name.toLowerCase();
    const key = lower === 'snack' ? 'snacks' : lower;
    return getLocalizedMealLabel(t, key);
  }
  return getHistoricalMealTypeLabel(group.name, t);
}

/**
 * Filters entries by canonical meal type ID first, falling back to the
 * (snapshotted) name only for historical entries or older servers that do not
 * send `meal_type_id`. Two categories that share the same name but have
 * different IDs are never mixed: entries carrying an ID always match by ID.
 * Blank historical names are normalized to "other" so the synthetic Other
 * bucket and its detail screen stay in sync.
 */
export function filterFoodEntriesByMealTypeId(
  entries: FoodEntry[],
  mealTypeId: string | null | undefined,
  mealTypeName: string,
  allMealTypes: MealType[]
): FoodEntry[] {
  if (mealTypeId) {
    return entries.filter(
      (entry) => entryMealTypeId(entry, allMealTypes) === mealTypeId
    );
  }

  const key = historicalName(mealTypeName).toLowerCase();
  const matches = entries.filter(
    (entry) => historicalName(entry.meal_type).toLowerCase() === key
  );
  // A name-only route can still identify a single deleted category.
  // When groups share a display name (including the synthetic Other),
  // the name-only section owns just the unresolved entries.
  const ids = new Set(
    matches.map((entry) => entryMealTypeId(entry, allMealTypes))
  );
  if (ids.size <= 1) return matches;
  return matches.filter((entry) => !entryMealTypeId(entry, allMealTypes));
}

export function calculateEntryValue(
  value: number | undefined,
  entry: FoodEntry
): number {
  if (value === undefined || !entry.serving_size) return 0;
  return (value * entry.quantity) / entry.serving_size;
}

export function calculateEntryNutrition(entry: FoodEntry): EntryNutrition {
  return {
    calories: Math.round(calculateEntryValue(entry.calories, entry)),
    protein: Math.round(calculateEntryValue(entry.protein, entry)),
    carbs: Math.round(calculateEntryValue(entry.carbs, entry)),
    fat: Math.round(calculateEntryValue(entry.fat, entry)),
  };
}

function sumField(entries: FoodEntry[], field: keyof FoodEntry): number {
  return entries.reduce((sum, entry) => {
    const value = entry[field];
    return typeof value === 'number'
      ? sum + calculateEntryValue(value, entry)
      : sum;
  }, 0);
}

function optionalSum(
  entries: FoodEntry[],
  field: keyof FoodEntry
): number | undefined {
  const hasValue = entries.some((entry) => typeof entry[field] === 'number');
  // Unrounded: the nutrient list shows one decimal (#2728).
  return hasValue ? sumField(entries, field) : undefined;
}

/** Result type for calculateMealNutrition — standard display values plus custom nutrient aggregates. */
export interface MealNutrition {
  values: FoodDisplayValues;
  /** Aggregated custom nutrient totals across all entries (name → total consumed). */
  customNutrients: Record<string, number>;
}

export function calculateMealNutrition(entries: FoodEntry[]): MealNutrition {
  return {
    values: {
      servingSize: 1,
      servingUnit: 'meal',
      calories: Math.round(sumField(entries, 'calories')),
      // Grams stay unrounded; the meal page shows one decimal like the web (#2728).
      protein: sumField(entries, 'protein'),
      carbs: sumField(entries, 'carbs'),
      fat: sumField(entries, 'fat'),
      fiber: optionalSum(entries, 'dietary_fiber'),
      saturatedFat: optionalSum(entries, 'saturated_fat'),
      sodium: optionalSum(entries, 'sodium'),
      sugars: optionalSum(entries, 'sugars'),
      transFat: optionalSum(entries, 'trans_fat'),
      potassium: optionalSum(entries, 'potassium'),
      calcium: optionalSum(entries, 'calcium'),
      iron: optionalSum(entries, 'iron'),
      cholesterol: optionalSum(entries, 'cholesterol'),
      vitaminA: optionalSum(entries, 'vitamin_a'),
      vitaminC: optionalSum(entries, 'vitamin_c'),
      caffeineMg: optionalSum(entries, 'caffeine_mg'),
      // Summed like the rest so a meal states the water it holds, matching
      // web's MealCard. The hydration gauge still owns the day figure, which
      // comes from its own arm rather than from here.
      waterMl: optionalSum(entries, 'water_ml'),
      alcoholG: optionalSum(entries, 'alcohol_g'),
      addedSugars: optionalSum(entries, 'added_sugars'),
    },
    customNutrients: calculateCustomNutrientTotals(entries),
  };
}

export interface MealPercentageOptions {
  /**
   * System meals may read the flat `<name>_percentage` columns. Custom types
   * must not — those columns are keyed by name, so a custom "breakfast" would
   * inherit the system Breakfast share. Custom shares live in
   * `custom_meal_percentages`.
   */
  allowLegacyKeys?: boolean;
}

/**
 * Returns the configured share for a meal, preferring custom percentages keyed
 * by lowercased name and treating spaces and underscores as aliases. Unless
 * disabled, the lookup falls back to the legacy `<name>_percentage` fields.
 * Returns 0 when no goals or matching percentage exist.
 */
export function getMealPercentage(
  mealName: string,
  goals?: DailyGoals,
  options?: MealPercentageOptions
): number {
  if (!goals) return 0;

  const key = mealName.toLowerCase();

  if (goals.custom_meal_percentages) {
    if (key in goals.custom_meal_percentages) {
      return goals.custom_meal_percentages[key] ?? 0;
    }
    const altKey = key.includes('_')
      ? key.replace(/_/g, ' ')
      : key.replace(/ /g, '_');
    if (altKey in goals.custom_meal_percentages) {
      return goals.custom_meal_percentages[altKey] ?? 0;
    }
  }

  if (options?.allowLegacyKeys === false) return 0;

  const legacyKey = `${key}_percentage` as keyof DailyGoals;
  if (legacyKey in goals && typeof goals[legacyKey] === 'number') {
    return (goals[legacyKey] as number) ?? 0;
  }
  const altLegacyKey =
    `${key.replace(/ /g, '_')}_percentage` as keyof DailyGoals;
  if (altLegacyKey in goals && typeof goals[altLegacyKey] === 'number') {
    return (goals[altLegacyKey] as number) ?? 0;
  }

  return 0;
}

/**
 * Returns the rounded calorie target for a meal.
 *
 * Custom meal types use only `custom_meal_percentages`; system meal types may
 * also use the legacy `<name>_percentage` fields. Returns 0 when the goals,
 * calorie goal, or matching percentage are unavailable.
 */
export function getMealTargetCalories(
  mealName: string,
  isSystemMealType: boolean,
  goals?: DailyGoals,
  calorieGoal?: number
): number {
  if (!goals || !calorieGoal) return 0;
  const percentage = getMealPercentage(mealName, goals, {
    allowLegacyKeys: isSystemMealType,
  });
  return Math.round((calorieGoal * percentage) / 100);
}

export type MealFoodNumericField = keyof Pick<
  MealFood,
  | 'calories'
  | 'protein'
  | 'carbs'
  | 'fat'
  | 'dietary_fiber'
  | 'saturated_fat'
  | 'sodium'
  | 'sugars'
  | 'trans_fat'
  | 'potassium'
  | 'calcium'
  | 'iron'
  | 'caffeine_mg'
  | 'water_ml'
  | 'alcohol_g'
  | 'added_sugars'
  | 'cholesterol'
  | 'vitamin_a'
  | 'vitamin_c'
>;

export const ingredientScale = (food: MealFood): number =>
  food.serving_size > 0 ? food.quantity / food.serving_size : 0;

export const sumMealFoodField = (
  foods: MealFood[],
  field: MealFoodNumericField
): number =>
  foods.reduce((sum, food) => {
    const value = food[field];
    return typeof value === 'number'
      ? sum + value * ingredientScale(food)
      : sum;
  }, 0);

export const hasMealFoodField = (
  foods: MealFood[],
  field: MealFoodNumericField
): boolean => foods.some((food) => food[field] != null);

/** A Nutri-Score input: one unknown ingredient leaves the meal's total unknown. */
const hasMealFoodFieldForAll = (
  foods: MealFood[],
  field: MealFoodNumericField
): boolean => foods.length > 0 && foods.every((food) => food[field] != null);

const divide = (
  value: number | undefined,
  divisor: number
): number | undefined => (value == null ? undefined : value / divisor);

export function buildMealDisplayValuesFromFoods(
  foods: MealFood[],
  meta: {
    serving_size?: number | null;
    serving_unit?: string | null;
    total_servings?: number | null;
  },
  mode: 'total' | 'perServing' = 'total'
): FoodDisplayValues {
  const totalServings = meta.total_servings || 1;
  const divisor = mode === 'perServing' ? totalServings : 1;
  const safeDivisor = divisor > 0 ? divisor : 1;
  const optionalField = (field: MealFoodNumericField) =>
    hasMealFoodField(foods, field)
      ? divide(sumMealFoodField(foods, field), safeDivisor)
      : undefined;

  const servingSize = meta.serving_size || 1;

  return {
    servingSize:
      mode === 'perServing' ? servingSize : servingSize * totalServings,
    servingUnit: meta.serving_unit || 'serving',
    calories: sumMealFoodField(foods, 'calories') / safeDivisor,
    protein: sumMealFoodField(foods, 'protein') / safeDivisor,
    carbs: sumMealFoodField(foods, 'carbs') / safeDivisor,
    fat: sumMealFoodField(foods, 'fat') / safeDivisor,
    fiber: optionalField('dietary_fiber'),
    saturatedFat: optionalField('saturated_fat'),
    sodium: optionalField('sodium'),
    sugars: optionalField('sugars'),
    transFat: optionalField('trans_fat'),
    potassium: optionalField('potassium'),
    calcium: optionalField('calcium'),
    iron: optionalField('iron'),
    caffeineMg: optionalField('caffeine_mg'),
    waterMl: optionalField('water_ml'),
    alcoholG: optionalField('alcohol_g'),
    addedSugars: hasMealFoodFieldForAll(foods, 'added_sugars')
      ? divide(sumMealFoodField(foods, 'added_sugars'), safeDivisor)
      : undefined,
    cholesterol: optionalField('cholesterol'),
    vitaminA: optionalField('vitamin_a'),
    vitaminC: optionalField('vitamin_c'),
  };
}

export function mealFoodsToPayload(foods: MealFood[]): MealFoodPayload[] {
  return foods.map((food) => ({
    item_type: food.item_type,
    food_id: food.food_id,
    child_meal_id: food.child_meal_id,
    variant_id: food.variant_id,
    quantity: food.quantity,
    unit: food.unit,
    food_name: food.food_name,
    calories: food.calories,
    protein: food.protein,
    carbs: food.carbs,
    fat: food.fat,
    saturated_fat: food.saturated_fat,
    polyunsaturated_fat: food.polyunsaturated_fat,
    monounsaturated_fat: food.monounsaturated_fat,
    trans_fat: food.trans_fat,
    cholesterol: food.cholesterol,
    sodium: food.sodium,
    potassium: food.potassium,
    dietary_fiber: food.dietary_fiber,
    sugars: food.sugars,
    vitamin_a: food.vitamin_a,
    vitamin_c: food.vitamin_c,
    calcium: food.calcium,
    iron: food.iron,
    caffeine_mg: food.caffeine_mg,
    water_ml: food.water_ml,
    alcohol_g: food.alcohol_g,
    added_sugars: food.added_sugars,
    glycemic_index: food.glycemic_index ?? undefined,
    custom_nutrients: food.custom_nutrients,
    serving_size: food.serving_size,
    serving_unit: food.serving_unit,
  }));
}

export function draftToMealFood(
  draft: MealIngredientDraft,
  existingId?: string
): MealFood {
  return {
    id:
      existingId ??
      `custom-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
    item_type: draft.item_type ?? 'food',
    food_id: draft.food_id,
    child_meal_id: draft.child_meal_id,
    child_meal_name: draft.food_name,
    variant_id: draft.variant_id,
    quantity: draft.quantity,
    unit: draft.unit,
    food_name: draft.food_name ?? '',
    brand: draft.brand ?? null,
    serving_size: draft.serving_size,
    serving_unit: draft.serving_unit,
    calories: draft.calories,
    protein: draft.protein,
    carbs: draft.carbs,
    fat: draft.fat,
    saturated_fat: draft.saturated_fat,
    polyunsaturated_fat: draft.polyunsaturated_fat,
    monounsaturated_fat: draft.monounsaturated_fat,
    trans_fat: draft.trans_fat,
    cholesterol: draft.cholesterol,
    sodium: draft.sodium,
    potassium: draft.potassium,
    dietary_fiber: draft.dietary_fiber,
    sugars: draft.sugars,
    vitamin_a: draft.vitamin_a,
    vitamin_c: draft.vitamin_c,
    calcium: draft.calcium,
    iron: draft.iron,
    caffeine_mg: draft.caffeine_mg,
    water_ml: draft.water_ml,
    alcohol_g: draft.alcohol_g,
    added_sugars: draft.added_sugars,
    glycemic_index: draft.glycemic_index ?? undefined,
    custom_nutrients: draft.custom_nutrients,
  };
}
