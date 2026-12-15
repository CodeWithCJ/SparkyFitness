import type { FoodItem, TopFoodItem } from './foods';
import type { ExternalFoodItem, ExternalFoodVariant } from './externalFoods';
import type { Meal, MealIngredientDraft } from './meals';
import type { BarcodeFood } from '../services/api/externalFoodSearchApi';
import type { TFunction } from 'i18next';
import {
  computeFoodHealthScore,
  gradedServingChanged,
  type FoodHealthScore,
  type HealthScoreVariantInput,
  type NutriScoreCategory,
} from '@workspace/shared';
import { localizeNutrientKey } from '../utils/nutrientLocalization';
import { parseDecimalInput, toFiniteNumber } from '../utils/numericInput';

/** Convert a numeric value to a form-compatible string. Returns '' for null/undefined. */
export const toFormString = (v: number | null | undefined): string =>
  v != null ? String(v) : '';

/** Parse an optional form string to a number. Returns undefined for empty strings. */
export const parseOptional = (s: string): number | undefined =>
  s === '' ? undefined : parseDecimalInput(s) || 0;

function toOptionalFiniteNumber(value: unknown): number | undefined {
  if (value == null || value === '') {
    return undefined;
  }

  const numericValue = toFiniteNumber(value);
  return Number.isFinite(numericValue) ? numericValue : undefined;
}

function toTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Ordered list of extra nutrient fields for display and form conversion. */
export const EXTRA_NUTRIENT_FIELDS = [
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'fiber', label: 'Fiber', unit: 'g' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'sugars', label: 'Sugars', unit: 'g' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'saturatedFat', label: 'Saturated Fat', unit: 'g' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'transFat', label: 'Trans Fat', unit: 'g' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'cholesterol', label: 'Cholesterol', unit: 'mg' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'sodium', label: 'Sodium', unit: 'mg' },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'potassium', label: 'Potassium', unit: 'mg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'calcium', label: 'Calcium', unit: 'mg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'iron', label: 'Iron', unit: 'mg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'vitaminA', label: 'Vitamin A', unit: 'mcg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'vitaminC', label: 'Vitamin C', unit: 'mg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'caffeineMg', label: 'Caffeine', unit: 'mg', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'waterMl', label: 'Water Content', unit: 'ml', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'alcoholG', label: 'Alcohol', unit: 'g', additional: true },
  // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical English metadata; rendered labels are localized at presentation.
  { key: 'addedSugars', label: 'Added Sugars', unit: 'g', additional: true },
] as const;

type ExtraNutrientKey = (typeof EXTRA_NUTRIENT_FIELDS)[number]['key'];

/**
 * The key each extra nutrient goes by in the nutrient display preferences
 * (`/api/preferences/nutrient-display`), which use the server's column names.
 */
const EXTRA_NUTRIENT_PREFERENCE_KEYS: Record<ExtraNutrientKey, string> = {
  fiber: 'dietary_fiber',
  sugars: 'sugars',
  saturatedFat: 'saturated_fat',
  transFat: 'trans_fat',
  cholesterol: 'cholesterol',
  sodium: 'sodium',
  potassium: 'potassium',
  calcium: 'calcium',
  iron: 'iron',
  vitaminA: 'vitamin_a',
  vitaminC: 'vitamin_c',
  caffeineMg: 'caffeine_mg',
  waterMl: 'water_ml',
  alcoholG: 'alcohol_g',
  addedSugars: 'added_sugars',
};

export interface NutrientDisplayItem {
  /** Application-owned key; custom nutrient names may remain literal. */
  label: string;
  /** Key in the nutrient display preferences; absent for derived rows. */
  preferenceKey?: string;
  value: number;
  unit: string;
}

export interface BuildNutrientDisplayListOptions {
  // When true and `carbs` is provided, a "Total Carbs" row is inserted in the
  // primary list immediately after the carb-cluster entries (Fiber, Sugars).
  // Used by callers that have swapped the macro-bar Carbs label to "Net Carbs"
  // so users can still see the unsubtracted total without losing the row.
  showNetCarbs?: boolean;
  carbs?: number;
}

/** Build primary + additional display lists from a camelCase nutrient source. */
export function buildNutrientDisplayList(
  source: Partial<Record<ExtraNutrientKey, number | null>>,
  options: BuildNutrientDisplayListOptions & { t?: TFunction } = {}
) {
  const primary: NutrientDisplayItem[] = [];
  const additional: NutrientDisplayItem[] = [];
  for (const field of EXTRA_NUTRIENT_FIELDS) {
    const value = source[field.key];
    if (value == null) continue;
    const item: NutrientDisplayItem = {
      label: options.t
        ? localizeNutrientKey(options.t, field.key)
        : field.label,
      value,
      unit: field.unit,
      preferenceKey: EXTRA_NUTRIENT_PREFERENCE_KEYS[field.key],
    };
    if ('additional' in field && field.additional) {
      additional.push(item);
    } else {
      primary.push(item);
    }
  }

  if (options.showNetCarbs && options.carbs !== undefined) {
    const carbClusterLabels = new Set([
      options.t ? localizeNutrientKey(options.t, 'fiber') : 'Fiber',
      options.t ? localizeNutrientKey(options.t, 'sugars') : 'Sugars',
    ]);
    let insertIdx = 0;
    for (let i = 0; i < primary.length; i++) {
      if (carbClusterLabels.has(primary[i].label)) {
        insertIdx = i + 1;
      }
    }
    primary.splice(insertIdx, 0, {
      // i18n-audit-ignore-next-line hardcoded-ui-text -- canonical nutrient metadata; presentation localizes this label when a translator is available.
      label: options.t
        ? localizeNutrientKey(options.t, 'totalCarbs')
        : 'Total Carbs',
      value: options.carbs,
      unit: 'g',
    });
  }

  return { primary, additional };
}

export interface FoodInfoItem {
  recipe_has_nutrition?: boolean;
  recipeProviderId?: string;
  recipeImportScope?: string;
  id: string;
  name: string;
  brand: string | null;
  barcode?: string | null;
  /**
   * Owner-authored markdown reference note. Only local foods have one;
   * provider results and meals arrive without it.
   */
  notes?: string | null;
  provider_type?: string;
  provider_external_id?: string;
  is_custom?: boolean;
  userId?: string;
  sharedWithPublic?: boolean;
  servingSize: number;
  servingUnit: string;
  servingDescription?: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  saturatedFat?: number;
  sodium?: number;
  sugars?: number;
  transFat?: number;
  potassium?: number;
  calcium?: number;
  iron?: number;
  cholesterol?: number;
  vitaminA?: number;
  vitaminC?: number;
  caffeineMg?: number;
  waterMl?: number;
  alcoholG?: number;
  /** NULL = unknown, which is not the same as 0 g. */
  addedSugars?: number | null;
  customNutrients?: Record<string, string | number> | null;
  allergens?: string[] | null;
  traces?: string[] | null;
  variantId?: string;
  externalVariants?: ExternalFoodVariant[];
  provider_verified?: boolean;
  healthScore?: FoodHealthScore | null;
  nutriScoreCategory?: NutriScoreCategory | null;
  fruitVegLegumePercent?: number | null;
  // Photos. `images` is set for already-saved foods and meals; the two URL
  // fields carry a provider result's photo before it has been imported, and
  // must survive as far as the create payload or the food is saved without
  // one. See docs/content/8.developer/12.food-provider-images.md.
  images?: string[] | null;
  image_url?: string | null;
  image_source_url?: string | null;
  // Yield count for meal-source items — surfaces "meal makes N servings"
  // context in the diary-add screen for serving-unit meals where the
  // per-serving size suffix is suppressed.
  mealTotalServings?: number;
  source: 'local' | 'external' | 'meal';
  originalItem:
    | FoodItem
    | TopFoodItem
    | ExternalFoodItem
    | Meal
    | MealIngredientDraft
    | BarcodeFood;
}

/**
 * Re-scores a food against a default serving, as the server does on read: the
 * provider's published grade survives, the rest is computed from the serving.
 */
export const scoreFoodForServing = (
  item: FoodInfoItem,
  defaultVariant: HealthScoreVariantInput,
  nutriScoreCategory: NutriScoreCategory | null = item.nutriScoreCategory ??
    null
): FoodHealthScore => {
  const providerGrade =
    item.healthScore?.nutri_score?.source === 'provider'
      ? item.healthScore.nutri_score.grade
      : null;
  return computeFoodHealthScore({
    provider_type: providerGrade ? 'openfoodfacts' : null,
    provider_nutriscore_grade: providerGrade,
    nutri_score_category: nutriScoreCategory,
    fruit_veg_legume_percent: item.fruitVegLegumePercent,
    default_variant: defaultVariant,
  });
};

/**
 * The score to show after an edit is saved. The server drops a provider grade
 * once the default serving's graded values change, so the screen does too;
 * an edit to another serving keeps it.
 */
export const healthScoreAfterSave = (
  item: FoodInfoItem,
  defaultBefore: HealthScoreVariantInput | undefined,
  defaultAfter: HealthScoreVariantInput,
  nutriScoreCategory: NutriScoreCategory | null
): FoodHealthScore =>
  scoreFoodForServing(
    gradedServingChanged(defaultBefore, defaultAfter)
      ? { ...item, healthScore: null }
      : item,
    defaultAfter,
    nutriScoreCategory
  );

export const foodItemToFoodInfo = (
  item: FoodItem | TopFoodItem
): FoodInfoItem => ({
  id: item.id,
  name: item.name,
  brand: item.brand,
  barcode: item.barcode ?? null,
  notes: item.notes ?? null,
  userId: item.user_id,
  sharedWithPublic: item.shared_with_public,
  allergens: item.default_variant.allergens ?? null,
  traces: item.default_variant.traces ?? null,
  provider_type: item.provider_type ?? undefined,
  provider_external_id: item.provider_external_id ?? undefined,
  provider_verified: item.provider_verified,
  servingSize: item.default_variant.serving_size,
  servingUnit: item.default_variant.serving_unit,
  calories: item.default_variant.calories,
  protein: item.default_variant.protein,
  carbs: item.default_variant.carbs,
  fat: item.default_variant.fat,
  fiber: item.default_variant.dietary_fiber,
  saturatedFat: item.default_variant.saturated_fat,
  sodium: item.default_variant.sodium,
  sugars: item.default_variant.sugars,
  transFat: item.default_variant.trans_fat,
  potassium: item.default_variant.potassium,
  calcium: item.default_variant.calcium,
  iron: item.default_variant.iron,
  cholesterol: item.default_variant.cholesterol,
  vitaminA: item.default_variant.vitamin_a,
  vitaminC: item.default_variant.vitamin_c,
  caffeineMg: item.default_variant.caffeine_mg,
  waterMl: item.default_variant.water_ml,
  alcoholG: item.default_variant.alcohol_g,
  addedSugars: item.default_variant.added_sugars,
  customNutrients: item.default_variant.custom_nutrients ?? null,
  variantId: item.default_variant.id,
  images: item.images ?? null,
  healthScore: item.health_score ?? null,
  nutriScoreCategory: item.nutri_score_category ?? null,
  fruitVegLegumePercent: item.fruit_veg_legume_percent ?? null,
  source: 'local',
  originalItem: item,
});

export const externalFoodItemToFoodInfo = (
  item: ExternalFoodItem
): FoodInfoItem => ({
  recipe_has_nutrition: item.recipe_has_nutrition,
  recipeProviderId: item.recipe_provider_id,
  id: item.id,
  name: item.name,
  brand: item.brand,
  barcode: item.barcode ?? null,
  provider_type: item.provider_type,
  provider_external_id: item.provider_external_id,
  is_custom: item.is_custom,
  servingSize: item.serving_size,
  servingUnit: item.serving_unit,
  servingDescription: item.serving_description,
  calories: item.calories,
  protein: item.protein,
  carbs: item.carbs,
  fat: item.fat,
  fiber: item.fiber,
  saturatedFat: item.saturated_fat,
  sodium: item.sodium,
  sugars: item.sugars,
  transFat: item.trans_fat,
  potassium: item.potassium,
  calcium: item.calcium,
  iron: item.iron,
  cholesterol: item.cholesterol,
  customNutrients: item.custom_nutrients ?? null,
  vitaminA: item.vitamin_a,
  vitaminC: item.vitamin_c,
  caffeineMg: item.caffeine_mg,
  waterMl: item.water_ml,
  alcoholG: item.alcohol_g,
  addedSugars: item.added_sugars,
  healthScore: item.health_score ?? null,
  nutriScoreCategory: item.nutri_score_category ?? null,
  allergens: item.allergens ?? null,
  traces: item.traces ?? null,
  externalVariants: item.variants,
  provider_verified: item.provider_verified,
  images: item.images ?? null,
  image_url: item.image_url ?? null,
  image_source_url: item.image_source_url ?? null,
  source: 'external',
  originalItem: item,
});

export type MealPerServingNutrition = Pick<
  FoodInfoItem,
  'servingSize' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber'
>;

function mealNutrientPerServing(
  meal: Meal,
  field: keyof Meal['foods'][number]
): number {
  const totalServings = meal.total_servings || 1;
  const total = meal.foods.reduce((sum, food) => {
    const value = food[field];
    const scale =
      food.serving_size === 0 ? 0 : food.quantity / food.serving_size;
    return typeof value === 'number' ? sum + value * scale : sum;
  }, 0);
  return totalServings > 0 ? total / totalServings : total;
}

/** Return one serving's unrounded nutrition so consumers can scale it accurately. */
export const mealToPerServingNutrition = (
  meal: Meal
): MealPerServingNutrition => ({
  servingSize: meal.serving_size,
  calories: mealNutrientPerServing(meal, 'calories'),
  protein: mealNutrientPerServing(meal, 'protein'),
  carbs: mealNutrientPerServing(meal, 'carbs'),
  fat: mealNutrientPerServing(meal, 'fat'),
  fiber: mealNutrientPerServing(meal, 'dietary_fiber'),
});

export const mealToFoodInfo = (meal: Meal): FoodInfoItem => {
  // Expose ONE serving's nutrition (full recipe ÷ total_servings) so the
  // diary-add screen's quantity/serving_size math produces correct values.
  // Default quantity = serving_size (one serving) ⇒ scale = 1 ⇒ exactly one
  // serving's nutrition logged. Bumping quantity scales linearly.
  const nutrition = mealToPerServingNutrition(meal);
  const totalServings = meal.total_servings || 1;
  const hasField = (field: keyof Meal['foods'][number]) =>
    meal.foods.some((f) => f[field] != null);

  return {
    id: meal.id,
    name: meal.name,
    brand: null,
    servingSize: meal.serving_size,
    servingUnit: meal.serving_unit,
    calories: Math.round(nutrition.calories),
    protein: Math.round(nutrition.protein),
    carbs: Math.round(nutrition.carbs),
    fat: Math.round(nutrition.fat),
    fiber: hasField('dietary_fiber')
      ? Math.round(mealNutrientPerServing(meal, 'dietary_fiber'))
      : undefined,
    saturatedFat: hasField('saturated_fat')
      ? Math.round(mealNutrientPerServing(meal, 'saturated_fat'))
      : undefined,
    sodium: hasField('sodium')
      ? Math.round(mealNutrientPerServing(meal, 'sodium'))
      : undefined,
    sugars: hasField('sugars')
      ? Math.round(mealNutrientPerServing(meal, 'sugars'))
      : undefined,
    transFat: hasField('trans_fat')
      ? Math.round(mealNutrientPerServing(meal, 'trans_fat'))
      : undefined,
    potassium: hasField('potassium')
      ? Math.round(mealNutrientPerServing(meal, 'potassium'))
      : undefined,
    calcium: hasField('calcium')
      ? Math.round(mealNutrientPerServing(meal, 'calcium'))
      : undefined,
    iron: hasField('iron')
      ? Math.round(mealNutrientPerServing(meal, 'iron'))
      : undefined,
    cholesterol: hasField('cholesterol')
      ? Math.round(mealNutrientPerServing(meal, 'cholesterol'))
      : undefined,
    vitaminA: hasField('vitamin_a')
      ? Math.round(mealNutrientPerServing(meal, 'vitamin_a'))
      : undefined,
    vitaminC: hasField('vitamin_c')
      ? Math.round(mealNutrientPerServing(meal, 'vitamin_c'))
      : undefined,
    caffeineMg: hasField('caffeine_mg')
      ? Math.round(mealNutrientPerServing(meal, 'caffeine_mg'))
      : undefined,
    waterMl: hasField('water_ml')
      ? Math.round(mealNutrientPerServing(meal, 'water_ml'))
      : undefined,
    alcoholG: hasField('alcohol_g')
      ? Math.round(mealNutrientPerServing(meal, 'alcohol_g'))
      : undefined,
    // One unknown ingredient leaves the meal's added sugars unknown.
    addedSugars:
      meal.foods.length > 0 && meal.foods.every((f) => f.added_sugars != null)
        ? Math.round(mealNutrientPerServing(meal, 'added_sugars'))
        : undefined,
    mealTotalServings: totalServings,
    images: meal.images ?? null,
    source: 'meal',
    originalItem: meal,
  };
};

export const mealIngredientDraftToFoodInfo = (
  ingredient: MealIngredientDraft
): FoodInfoItem => {
  const servingUnit =
    toTrimmedString(ingredient.unit) ||
    toTrimmedString(ingredient.serving_unit) ||
    'serving';

  return {
    id: ingredient.food_id || '',
    name: ingredient.food_name || 'Food',
    brand: ingredient.brand,
    servingSize: toFiniteNumber(ingredient.serving_size),
    servingUnit,
    calories: toFiniteNumber(ingredient.calories),
    protein: toFiniteNumber(ingredient.protein),
    carbs: toFiniteNumber(ingredient.carbs),
    fat: toFiniteNumber(ingredient.fat),
    fiber: toOptionalFiniteNumber(ingredient.dietary_fiber),
    saturatedFat: toOptionalFiniteNumber(ingredient.saturated_fat),
    sodium: toOptionalFiniteNumber(ingredient.sodium),
    sugars: toOptionalFiniteNumber(ingredient.sugars),
    transFat: toOptionalFiniteNumber(ingredient.trans_fat),
    potassium: toOptionalFiniteNumber(ingredient.potassium),
    calcium: toOptionalFiniteNumber(ingredient.calcium),
    iron: toOptionalFiniteNumber(ingredient.iron),
    caffeineMg: toOptionalFiniteNumber(ingredient.caffeine_mg),
    waterMl: toOptionalFiniteNumber(ingredient.water_ml),
    alcoholG: toOptionalFiniteNumber(ingredient.alcohol_g),
    addedSugars: toOptionalFiniteNumber(ingredient.added_sugars),
    cholesterol: toOptionalFiniteNumber(ingredient.cholesterol),
    vitaminA: toOptionalFiniteNumber(ingredient.vitamin_a),
    vitaminC: toOptionalFiniteNumber(ingredient.vitamin_c),
    customNutrients: ingredient.custom_nutrients ?? null,
    variantId: toTrimmedString(ingredient.variant_id) || undefined,
    source: 'local',
    originalItem: ingredient,
  };
};
