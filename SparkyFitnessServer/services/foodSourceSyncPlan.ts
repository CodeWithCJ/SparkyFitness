// Pure planning for "Sync from source": decides what a refreshed provider food
// changes on a stored food and its variants. Kept free of database access so
// the rules can be unit-tested directly.

import {
  REFRESH_SCALABLE_FIELDS,
  getVariantRefreshRatio,
  parseNamedFoodPortion,
  scaleVariantNutrients,
  variantsHaveEquivalentNutrients,
  type RefreshNutrientValues,
  type RefreshVariantInput,
} from '@workspace/shared';
import { toImageArray } from '../utils/imageLocalizer.js';

const CORE_FIELDS = ['calories', 'protein', 'carbs', 'fat'] as const;

/** OFF provider_nutrients labels (base key, hyphens replaced by spaces). */
const OFF_FIELD_LABELS: Record<string, string[]> = {
  calories: ['energy kcal', 'energy kj', 'energy'],
  protein: ['proteins'],
  carbs: ['carbohydrates'],
  fat: ['fat'],
  saturated_fat: ['saturated fat'],
  polyunsaturated_fat: ['polyunsaturated fat'],
  monounsaturated_fat: ['monounsaturated fat'],
  trans_fat: ['trans fat'],
  cholesterol: ['cholesterol'],
  sodium: ['sodium', 'salt'],
  potassium: ['potassium'],
  dietary_fiber: ['fiber'],
  sugars: ['sugars'],
  added_sugars: ['added sugars'],
  vitamin_a: ['vitamin a'],
  vitamin_c: ['vitamin c'],
  calcium: ['calcium'],
  iron: ['iron'],
  caffeine_mg: ['caffeine'],
  water_ml: ['water'],
  alcohol_g: ['alcohol'],
  abv_percent: ['alcohol'],
};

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

export interface FoodSyncPlan {
  action: 'skip' | 'update';
  /** Skip reason code when action is 'skip'. */
  reason?: string;
  foodUpdates: Record<string, unknown>;
  variantUpdates: VariantUpdatePlan[];
  warnings: string[];
  hasChanges: boolean;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toPositiveNumber(value: unknown): number | null {
  const numeric = toFiniteNumber(value);
  return numeric !== null && numeric > 0 ? numeric : null;
}

function roundScaled(value: number, precision: number = 4): number {
  return Number(value.toFixed(precision));
}

function isOffProvider(providerType: string | null | undefined): boolean {
  return providerType === 'openfoodfacts';
}

const NORMALIZED_FIELD_LABELS: Record<string, string[]> = {
  calories: [
    'energy kcal',
    'energy kj',
    'energy',
    'calories',
    'kcal',
    'calorie',
  ],
  protein: ['proteins', 'protein'],
  carbs: [
    'carbohydrates',
    'carbohydrate',
    'carbs',
    'carb',
    'carbohydrate by difference',
  ],
  fat: ['fat', 'total fat', 'total lipid (fat)', 'lipids'],
  saturated_fat: [
    'saturated fat',
    'saturated fats',
    'saturated fatty acids',
    'saturatedfat',
    'fatty acids, saturated, total',
  ],
  polyunsaturated_fat: [
    'polyunsaturated fat',
    'polyunsaturated fatty acids',
    'polyunsaturatedfat',
  ],
  monounsaturated_fat: [
    'monounsaturated fat',
    'monounsaturated fatty acids',
    'monounsaturatedfat',
  ],
  trans_fat: ['trans fat', 'trans fatty acids', 'transfat'],
  cholesterol: ['cholesterol'],
  sodium: ['sodium', 'salt', 'sodium, na'],
  potassium: ['potassium'],
  dietary_fiber: ['fiber', 'dietary fiber', 'fibre', 'dietary fibre'],
  sugars: ['sugars', 'sugar', 'total sugars'],
  added_sugars: ['added sugars', 'added sugar', 'added_sugars'],
  vitamin_a: ['vitamin a', 'vitamin a rae'],
  vitamin_c: ['vitamin c'],
  calcium: ['calcium'],
  iron: ['iron'],
  caffeine_mg: ['caffeine', 'caffeine_mg'],
  water_ml: ['water', 'water_ml'],
  alcohol_g: ['alcohol', 'alcohol_g'],
};

function normalizeLabel(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * A stored default may be a named portion ("1 bar (40 g)"). Normalize its
 * serving to the explicit metric definition before deriving other variants so
 * the refresh ratio also works from that source.
 */
function refreshServingBasis(variant: ExistingVariantForSync): {
  serving_size: number | string | null | undefined;
  serving_unit: string;
} {
  const unit = String(variant.serving_unit ?? '');
  const portion = parseNamedFoodPortion(unit);
  if (!portion) {
    return { serving_size: variant.serving_size, serving_unit: unit };
  }
  const count = toPositiveNumber(variant.serving_size) ?? 1;
  return {
    serving_size: roundScaled(portion.amount * count),
    serving_unit: portion.unit,
  };
}

/**
 * Presence from provider metadata. Returns null when the provider sends no
 * metadata, in which case callers fall back to the mapped value.
 */
function metadataFieldPresence(
  field: string,
  providerVariant: ProviderVariantForSync
): boolean | null {
  const raw = providerVariant.provider_nutrients;
  const rawRecord =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  const standard = providerVariant.provider_nutrient_standard;
  if (
    standard &&
    typeof standard === 'object' &&
    Object.keys(standard).length > 0
  ) {
    const labels = Object.entries(standard)
      .filter(
        ([, mapped]) => String(mapped).toLowerCase() === field.toLowerCase()
      )
      .map(([label]) => label);
    if (labels.length === 0) return false;
    if (!rawRecord) return true;
    return labels.some((label) => toFiniteNumber(rawRecord[label]) !== null);
  }
  if (rawRecord && Object.keys(rawRecord).length > 0) {
    const normalizedKeys = new Set(Object.keys(rawRecord).map(normalizeLabel));
    const aliases = new Set([
      normalizeLabel(field),
      ...(NORMALIZED_FIELD_LABELS[field] ?? []).map(normalizeLabel),
    ]);
    for (const key of normalizedKeys) {
      if (aliases.has(key)) return true;
      // Providers often append a suffix like "Content" to their nutrition keys.
      for (const alias of aliases) {
        if (key === `${alias}content`) return true;
      }
    }
    return false;
  }
  return null;
}

/**
 * Whether the provider actually reported `field`. Open Food Facts maps several
 * absent nutrients to 0, so its raw provider_nutrients labels decide presence;
 * providers with presence metadata (provider_nutrient_standard /
 * provider_nutrients) use that metadata, and unmapped missing values stay
 * omitted while explicit zeros are accepted.
 */
function fieldWasReported(
  field: string,
  providerVariant: ProviderVariantForSync,
  providerType: string | null | undefined
): boolean {
  if (isOffProvider(providerType)) {
    if (field === 'alcohol_g' || field === 'abv_percent') {
      const abv = toFiniteNumber(providerVariant.abv_percent);
      return abv !== null && abv >= 0;
    }
    const labels = OFF_FIELD_LABELS[field];
    if (!labels) return toFiniteNumber(providerVariant[field]) !== null;
    const raw = providerVariant.provider_nutrients;
    if (!raw || typeof raw !== 'object') return false;
    const keys = Object.keys(raw).map((key) => key.toLowerCase());
    return labels.some((label) => keys.includes(label));
  }
  if (field === 'abv_percent') {
    return toFiniteNumber(providerVariant.abv_percent) !== null;
  }
  const presence = metadataFieldPresence(field, providerVariant);
  if (presence !== null) return presence;
  return toFiniteNumber(providerVariant[field]) !== null;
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

/**
 * Plans the update for a stored food from a refreshed provider food.
 *
 * Rules:
 * - Core nutrition must be reported by the provider; otherwise skip the food.
 * - Missing or zero custom nutrients keep the stored values (the shared
 *   enrichment helper already skips absent/<= 0 matches).
 * - Missing non-core standard nutrients keep the stored value; a reported 0
 *   replaces it.
 * - The stored default serving size/unit and `is_default` flags never change;
 *   provider values are rescaled to the stored serving, or the food is skipped
 *   with `no_unit_conversion` when the units cannot be converted.
 * - Other variants are re-derived from the refreshed default; a variant whose
 *   unit cannot be converted (directly, via a named portion, or via an
 *   equivalent peer) is left untouched with a `no_unit_conversion` warning.
 * - Images are filled only when the food has none.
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
    warnings: [],
    hasChanges: false,
  };

  const defaultVariant = variants.find((variant) => variant.is_default);
  if (!defaultVariant) {
    return { ...empty, reason: 'missing_variant' };
  }
  const providerDefault =
    providerFood.default_variant ??
    providerFood.variants?.find((variant) => variant.is_default === true) ??
    providerFood.variants?.[0];
  if (!providerDefault) {
    return { ...empty, reason: 'missing_core_nutrition' };
  }

  const providerSize = toPositiveNumber(providerDefault.serving_size);
  const providerUnit = String(providerDefault.serving_unit ?? '');
  const existingSize = toPositiveNumber(defaultVariant.serving_size);
  const existingUnit = String(defaultVariant.serving_unit ?? '');
  if (
    providerSize === null ||
    !providerUnit ||
    existingSize === null ||
    !existingUnit
  ) {
    return { ...empty, reason: 'no_unit_conversion' };
  }
  if (
    providerFood.has_core_nutrition === false ||
    providerFood.has_calories === false
  ) {
    return { ...empty, reason: 'missing_core_nutrition' };
  }
  // Direct conversions and stored named-portion units (e.g. "bar (40 g)")
  // share the same ratio helper used for other variants.
  const defaultConversion = getVariantRefreshRatio(
    { serving_size: providerSize, serving_unit: providerUnit },
    { serving_size: existingSize, serving_unit: existingUnit }
  );
  if (!defaultConversion) {
    return { ...empty, reason: 'no_unit_conversion' };
  }

  for (const core of CORE_FIELDS) {
    if (
      !fieldWasReported(core, providerDefault, providerType) ||
      toFiniteNumber(providerDefault[core]) === null
    ) {
      return { ...empty, reason: 'missing_core_nutrition' };
    }
  }

  const ratio = defaultConversion.ratio;

  // Scaled provider standard nutrient values (only fields the provider
  // reported; missing fields keep the stored value).
  const scaledProvider: Record<string, unknown> = {};
  for (const field of REFRESH_SCALABLE_FIELDS) {
    if (!fieldWasReported(field, providerDefault, providerType)) continue;
    const value = toFiniteNumber(providerDefault[field]);
    if (value === null) continue;
    scaledProvider[field] = roundScaled(value * ratio);
  }
  let providerAbv: number | null = null;
  if (fieldWasReported('abv_percent', providerDefault, providerType)) {
    const abv = toFiniteNumber(providerDefault.abv_percent);
    if (abv !== null) providerAbv = abv;
  }

  // Matched custom nutrients are merged onto the stored map; values the
  // provider did not match (or matched at <= 0) keep the stored value.
  const providerCustom = providerDefault.custom_nutrients ?? {};
  const mergedCustom: Record<string, string | number> = {
    ...(defaultVariant.custom_nutrients ?? {}),
  };
  const matchedCustomDefaultBasis: Record<string, number> = {};
  for (const [name, raw] of Object.entries(providerCustom)) {
    const numeric = toFiniteNumber(raw);
    if (numeric === null || numeric <= 0) continue;
    const scaledCustom = roundScaled(numeric * ratio);
    mergedCustom[name] = scaledCustom;
    matchedCustomDefaultBasis[name] = scaledCustom;
  }
  const customMatches = Object.keys(matchedCustomDefaultBasis).length;

  const defaultScaled: Record<string, unknown> = { ...scaledProvider };
  if (customMatches > 0) defaultScaled.custom_nutrients = mergedCustom;
  if (providerAbv !== null) defaultScaled.abv_percent = providerAbv;
  // Non-default variants only receive fields the provider actually reported;
  // their own values for omitted fields stay untouched.
  const variantReportedScaled: RefreshNutrientValues = {
    ...(scaledProvider as RefreshNutrientValues),
  };
  if (customMatches > 0) {
    variantReportedScaled.custom_nutrients = matchedCustomDefaultBasis;
  }

  const defaultFields: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(defaultScaled)) {
    if (field === 'custom_nutrients') {
      if (
        customNutrientsChanged(
          defaultVariant.custom_nutrients,
          value as Record<string, string | number>
        )
      ) {
        defaultFields.custom_nutrients = value;
      }
      continue;
    }
    const existingValue = toFiniteNumber(defaultVariant[field]);
    if (existingValue === null || existingValue !== value) {
      defaultFields[field] = value;
    }
  }

  const variantUpdates: VariantUpdatePlan[] = [];
  if (Object.keys(defaultFields).length > 0) {
    variantUpdates.push({ id: defaultVariant.id, fields: defaultFields });
  }

  const warnings: string[] = [];
  for (const variant of variants) {
    if (variant.id === defaultVariant.id || variant.is_default) continue;
    const peers = variants.filter(
      (candidate) =>
        candidate.id !== variant.id &&
        candidate.id !== defaultVariant.id &&
        variantsHaveEquivalentNutrients(variant, candidate)
    );
    const converted = getVariantRefreshRatio(
      refreshServingBasis(defaultVariant),
      {
        serving_size: variant.serving_size,
        serving_unit: variant.serving_unit,
      },
      peers
    );
    if (!converted) {
      warnings.push('no_unit_conversion');
      continue;
    }
    const scaled = scaleVariantNutrients(
      variantReportedScaled,
      converted.ratio
    );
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
    if (Object.keys(fields).length > 0) {
      variantUpdates.push({ id: variant.id, fields });
    }
  }

  const foodUpdates: Record<string, unknown> = {};
  const providerName =
    typeof providerFood.name === 'string' ? providerFood.name.trim() : '';
  if (providerName && providerName !== food.name) {
    foodUpdates.name = providerName;
  }
  const providerBrand =
    typeof providerFood.brand === 'string' ? providerFood.brand.trim() : '';
  if (providerBrand && providerBrand !== (food.brand ?? '')) {
    foodUpdates.brand = providerBrand;
  }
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

  // Photos are fill-only: never replace a photo the person already has.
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
    variantUpdates.some((update) => Object.keys(update.fields).length > 0);

  return {
    action: 'update',
    foodUpdates,
    variantUpdates,
    warnings,
    hasChanges,
  };
}

/** Stored `images` can be a jsonb array, null, or a legacy single URL. */
function existingFoodImages(images: unknown): string[] | null {
  if (typeof images === 'string') return images ? [images] : [];
  if (Array.isArray(images)) {
    return images.filter((image): image is string => typeof image === 'string');
  }
  return [];
}
