// Pure planning for "Sync from source": decides what a refreshed provider food
// changes on a stored food and its variants. Kept free of database access so
// the rules can be unit-tested directly.

import {
  REFRESH_SCALABLE_FIELDS,
  getVariantRefreshRatio,
  matchProviderServing,
  providerFieldWasReported,
  scaleVariantNutrients,
  servingUnitKey,
  toFiniteNumber,
  toPositiveNumber,
  type RefreshNutrientValues,
  type RefreshVariantInput,
} from '../utils/foodVariantRefresh.js';
import { toImageArray } from '../utils/imageLocalizer.js';

const CORE_FIELDS = ['calories', 'protein', 'carbs', 'fat'] as const;

export interface ExistingVariantForSync extends RefreshVariantInput {
  id: string;
  is_default: boolean;
  serving_size: number | string;
  serving_unit: string;
  calories?: number | string | null;
  protein?: number | string | null;
  carbs?: number | string | null;
  fat?: number | string | null;
  water_ml?: number | string | null;
  added_sugars?: number | string | null;
  caffeine_mg?: number | string | null;
  alcohol_g?: number | string | null;
  abv_percent?: number | string | null;
  custom_nutrients?: Record<string, string | number> | null;
  [key: string]: unknown;
}

export interface ExistingFoodForSync {
  id: string;
  name: string;
  brand?: string | null;
  images?: unknown;
  provider_type?: string | null;
  provider_external_id?: string | null;
  fruit_veg_legume_percent?: number | string | null;
  nutri_score_category?: string | null;
  provider_nutriscore_grade?: string | null;
}

export interface ProviderVariantForSync extends Record<string, unknown> {
  serving_size?: number | string | null;
  serving_unit?: string | null;
  provider_nutrients?: Record<string, number | unknown> | null;
  provider_nutrient_standard?: Record<string, string> | null;
  custom_nutrients?: Record<string, number | string> | null;
}

export interface ProviderFoodForSync {
  name?: string | null;
  brand?: string | null;
  barcode?: string | null;
  image_url?: string | null;
  image_source_url?: string | null;
  images?: string[] | null;
  fruit_veg_legume_percent?: number | string | null;
  nutri_score_category?: string | null;
  provider_nutriscore_grade?: string | null;
  has_core_nutrition?: boolean | null;
  has_calories?: boolean | null;
  default_variant?: ProviderVariantForSync;
  variants?: ProviderVariantForSync[];
}

export interface VariantUpdatePlan {
  id: string;
  fields: Record<string, unknown>;
}

/** A serving the provider reports that the food does not have yet. */
export interface VariantInsertPlan {
  serving_size: number;
  serving_unit: string;
  fields: Record<string, unknown>;
}

export interface FoodSyncPlan {
  action: 'skip' | 'update';
  /** Skip reason code when action is 'skip'. */
  reason?: string;
  foodUpdates: Record<string, unknown>;
  variantUpdates: VariantUpdatePlan[];
  variantInserts: VariantInsertPlan[];
  warnings: string[];
  hasChanges: boolean;
}

/**
 * True when the food still points at the provider record the refreshed data was
 * fetched for. A food whose source link changed while the request was in flight
 * must not take the earlier product's nutrition.
 */
export function foodSourceLinkMatches(
  food: Pick<ExistingFoodForSync, 'provider_type' | 'provider_external_id'>,
  fetched: { providerType: string; externalId: string }
): boolean {
  return (
    (food.provider_type ?? null) === fetched.providerType &&
    (food.provider_external_id ?? null) === fetched.externalId
  );
}

function customNutrientsChanged(
  existing: Record<string, string | number> | null | undefined,
  next: Record<string, string | number>
): boolean {
  const before = existing ?? {};
  const beforeKeys = Object.keys(before);
  const nextKeys = Object.keys(next);
  if (beforeKeys.length !== nextKeys.length) return true;
  return nextKeys.some((key) => before[key] !== next[key]);
}

/** One provider serving with the values it reported. */
interface ProviderServing {
  serving_size: number;
  serving_unit: string;
  values: RefreshNutrientValues;
}

/**
 * Plans a "Sync from source" for a stored food. The provider is the source of
 * truth for nutrition; the person's choices about the food stay theirs.
 *
 * Rules:
 * - Core nutrition must be reported by the provider; otherwise skip the food.
 * - Each stored serving takes its values from the provider serving with the
 *   same unit ("2 nut" from the provider's "1 nut"), else from any provider
 *   serving its unit converts to (weight to weight, volume to volume, or a
 *   named portion such as "piece (30 g)"), trying the provider's default
 *   first. A serving matching neither keeps its values (a `no_unit_conversion`
 *   warning); servings the provider dropped are kept the same way.
 * - Values the provider reports overwrite the stored ones, including edits;
 *   values it does not report keep the stored value. Custom nutrients merge
 *   over the stored map, and only positive provider amounts count.
 * - A provider serving whose unit the food has no serving for is added. A
 *   serving deleted earlier therefore comes back.
 * - Serving sizes, units and which serving is the default never change.
 * - The food's name and brand are kept; photos are filled only when the food
 *   has none.
 */
export function planFoodRefresh(params: {
  food: ExistingFoodForSync;
  variants: ExistingVariantForSync[];
  providerFood: ProviderFoodForSync;
  providerType?: string | null;
}): FoodSyncPlan {
  const { food, variants, providerFood } = params;
  const providerType = params.providerType ?? food.provider_type ?? null;
  const empty: FoodSyncPlan = {
    action: 'skip',
    foodUpdates: {},
    variantUpdates: [],
    variantInserts: [],
    warnings: [],
    hasChanges: false,
  };

  if (!variants.some((variant) => variant.is_default)) {
    return { ...empty, reason: 'missing_variant' };
  }
  const providerDefault =
    providerFood.default_variant ??
    providerFood.variants?.find((variant) => variant.is_default === true) ??
    providerFood.variants?.[0];
  if (!providerDefault) {
    return { ...empty, reason: 'missing_core_nutrition' };
  }
  if (
    providerFood.has_core_nutrition === false ||
    providerFood.has_calories === false
  ) {
    return { ...empty, reason: 'missing_core_nutrition' };
  }
  for (const core of CORE_FIELDS) {
    if (
      !providerFieldWasReported(core, providerDefault, providerType) ||
      toFiniteNumber(providerDefault[core]) === null
    ) {
      return { ...empty, reason: 'missing_core_nutrition' };
    }
  }

  // Provider servings, default first, one per size and unit: a provider can
  // round "1 nut" and "10 nut" separately, so both stay available to match.
  const servings: ProviderServing[] = [];
  const seenServings = new Set<string>();
  for (const candidate of [providerDefault, ...(providerFood.variants ?? [])]) {
    const size = toPositiveNumber(candidate.serving_size);
    const unit = String(candidate.serving_unit ?? '').trim();
    const key = servingUnitKey(unit);
    if (size === null || !key || seenServings.has(`${size} ${key}`)) continue;
    seenServings.add(`${size} ${key}`);
    servings.push({
      serving_size: size,
      serving_unit: unit,
      values: providerServingValues(candidate, providerType),
    });
  }
  if (servings.length === 0) {
    return { ...empty, reason: 'no_unit_conversion' };
  }

  let providerAbv: number | null = null;
  if (providerFieldWasReported('abv_percent', providerDefault, providerType)) {
    const abv = toFiniteNumber(providerDefault.abv_percent);
    if (abv !== null) providerAbv = abv;
  }

  const warnings = new Set<string>();
  const variantUpdates: VariantUpdatePlan[] = [];
  for (const variant of variants) {
    const source = providerServingFor(servings, variant);
    if (!source) {
      warnings.add('no_unit_conversion');
      continue;
    }
    const fields = variantFieldUpdates(
      variant,
      scaleVariantNutrients(source.serving.values, source.ratio),
      providerAbv
    );
    if (Object.keys(fields).length > 0) {
      variantUpdates.push({ id: variant.id, fields });
    }
  }

  // One new serving per unit the food has no serving for (the first, so the
  // provider's default size wins).
  const coveredUnits = new Set(
    variants.map((variant) => servingUnitKey(variant.serving_unit))
  );
  const variantInserts: VariantInsertPlan[] = servings
    .filter((serving) => {
      const key = servingUnitKey(serving.serving_unit);
      if (coveredUnits.has(key)) return false;
      coveredUnits.add(key);
      return true;
    })
    .map((serving) => ({
      serving_size: serving.serving_size,
      serving_unit: serving.serving_unit,
      fields: {
        ...serving.values,
        ...(providerAbv !== null ? { abv_percent: providerAbv } : {}),
      },
    }));

  const foodUpdates: Record<string, unknown> = {};
  if (
    typeof providerFood.nutri_score_category === 'string' &&
    providerFood.nutri_score_category &&
    providerFood.nutri_score_category !== (food.nutri_score_category ?? null)
  ) {
    foodUpdates.nutri_score_category = providerFood.nutri_score_category;
  }
  const fruitVeg = toFiniteNumber(providerFood.fruit_veg_legume_percent);
  if (
    fruitVeg !== null &&
    fruitVeg !== toFiniteNumber(food.fruit_veg_legume_percent)
  ) {
    foodUpdates.fruit_veg_legume_percent = fruitVeg;
  }
  if (
    typeof providerFood.provider_nutriscore_grade === 'string' &&
    providerFood.provider_nutriscore_grade &&
    providerFood.provider_nutriscore_grade !==
      (food.provider_nutriscore_grade ?? null)
  ) {
    foodUpdates.provider_nutriscore_grade =
      providerFood.provider_nutriscore_grade;
  }

  const existingImages = toImageArray(existingFoodImages(food.images));
  if (existingImages.length === 0) {
    const providerImages = toImageArray(providerFood.images ?? null);
    const providerImage =
      providerImages.find((image) => typeof image === 'string' && image) ||
      providerFood.image_source_url ||
      providerFood.image_url ||
      '';
    if (providerImage) foodUpdates.images = [providerImage];
  }

  const hasChanges =
    Object.keys(foodUpdates).length > 0 ||
    variantUpdates.length > 0 ||
    variantInserts.length > 0;

  return {
    action: 'update',
    foodUpdates,
    variantUpdates,
    variantInserts,
    warnings: [...warnings],
    hasChanges,
  };
}

/**
 * The provider serving a stored serving takes its values from, and the factor
 * from it to the stored serving: the same unit first, then any serving the
 * unit converts to, in provider order (default first).
 */
function providerServingFor(
  servings: ProviderServing[],
  variant: ExistingVariantForSync
): { serving: ProviderServing; ratio: number } | null {
  const sameUnit = matchProviderServing(servings, variant);
  if (sameUnit) return sameUnit;
  for (const serving of servings) {
    const converted = getVariantRefreshRatio(serving, {
      serving_size: variant.serving_size,
      serving_unit: variant.serving_unit,
    });
    if (converted) return { serving, ratio: converted.ratio };
  }
  return null;
}

/** The standard and custom nutrients the provider reported on a serving. */
function providerServingValues(
  serving: ProviderVariantForSync,
  providerType: string | null
): RefreshNutrientValues {
  const values: Record<string, unknown> = {};
  for (const field of REFRESH_SCALABLE_FIELDS) {
    if (!providerFieldWasReported(field, serving, providerType)) continue;
    const value = toFiniteNumber(serving[field]);
    if (value !== null) values[field] = value;
  }
  const custom: Record<string, number> = {};
  for (const [name, raw] of Object.entries(serving.custom_nutrients ?? {})) {
    const numeric = toFiniteNumber(raw);
    if (numeric !== null && numeric > 0) custom[name] = numeric;
  }
  if (Object.keys(custom).length > 0) values.custom_nutrients = custom;
  return values as RefreshNutrientValues;
}

/**
 * The fields of a stored serving that change to `scaled`. Custom nutrients
 * merge over the stored ones; ABV (a property of the liquid) is copied, not
 * scaled.
 */
function variantFieldUpdates(
  variant: ExistingVariantForSync,
  scaled: Partial<RefreshNutrientValues>,
  providerAbv: number | null
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(scaled)) {
    if (field === 'abv_percent') continue;
    if (field === 'custom_nutrients') {
      const mergedVariantCustom = {
        ...(variant.custom_nutrients ?? {}),
        ...((value as Record<string, string | number> | undefined) ?? {}),
      };
      if (
        customNutrientsChanged(variant.custom_nutrients, mergedVariantCustom)
      ) {
        fields.custom_nutrients = mergedVariantCustom;
      }
      continue;
    }
    const existingValue = toFiniteNumber(variant[field]);
    if (existingValue === null || existingValue !== (value as number)) {
      fields[field] = value;
    }
  }
  if (providerAbv !== null) {
    const existingAbv = toFiniteNumber(variant.abv_percent);
    if (existingAbv === null || existingAbv !== providerAbv) {
      fields.abv_percent = providerAbv;
    }
  }
  return fields;
}

/** Stored `images` can be a jsonb array, null, or a legacy single URL. */
function existingFoodImages(images: unknown): string[] | null {
  if (typeof images === 'string') return images ? [images] : [];
  if (Array.isArray(images)) {
    return images.filter((image): image is string => typeof image === 'string');
  }
  return [];
}
