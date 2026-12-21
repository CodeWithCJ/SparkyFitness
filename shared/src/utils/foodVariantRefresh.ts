import {
  FOOD_VARIANT_NUTRIENT_FIELDS,
  type FoodVariantNutrientField,
} from '../constants/foodVariantNutrients.ts';
import { getConversionFactor } from './servingSizeConversions.ts';
import { parseNamedFoodPortion } from './namedFoodPortions.ts';

/** Per-serving numeric fields re-derived from a refreshed default variant. */
export const REFRESH_SCALABLE_FIELDS = [
  ...FOOD_VARIANT_NUTRIENT_FIELDS,
  'water_ml',
] as const;

export type RefreshScalableField = (typeof REFRESH_SCALABLE_FIELDS)[number];

export type RefreshNutrientValues = Partial<
  Record<RefreshScalableField, number | string | null | undefined>
> & {
  custom_nutrients?: Record<string, string | number> | null;
};

export interface RefreshServingVariant {
  serving_size?: number | string | null;
  serving_unit?: string | null;
  is_default?: boolean | null;
}

export type RefreshVariantInput = RefreshServingVariant &
  RefreshNutrientValues & {
    abv_percent?: number | string | null;
  };

export type RefreshConversionBasis =
  'direct' | 'named_portion' | 'equivalent_peer';

export interface VariantRefreshRatio {
  ratio: number;
  basis: RefreshConversionBasis;
}

function toPositiveNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function toFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function roundScaled(value: number, precision: number): number {
  return Number(value.toFixed(precision));
}

/**
 * OFF provider_nutrients labels (base key, hyphens replaced by spaces).
 * Kept beside the shared presence check so the mobile preview and the server
 * worker treat omitted and explicitly reported zero nutrients the same way.
 */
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

export interface ProviderFieldPresenceVariant {
  provider_nutrients?: Record<string, unknown> | null;
  provider_nutrient_standard?: Record<string, string> | null;
  abv_percent?: number | string | null;
}

function normalizeProviderLabel(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Presence from provider metadata. Returns null when the provider sends no
 * metadata, in which case callers fall back to the mapped value.
 */
function metadataFieldPresence(
  field: string,
  providerVariant: ProviderFieldPresenceVariant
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
    const normalizedKeys = new Set(
      Object.keys(rawRecord).map(normalizeProviderLabel)
    );
    const aliases = new Set([
      normalizeProviderLabel(field),
      ...(NORMALIZED_FIELD_LABELS[field] ?? []).map(normalizeProviderLabel),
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
export function providerFieldWasReported(
  field: string,
  providerVariant: ProviderFieldPresenceVariant,
  providerType: string | null | undefined
): boolean {
  const record = providerVariant as Record<string, unknown>;
  if (providerType === 'openfoodfacts') {
    if (field === 'alcohol_g' || field === 'abv_percent') {
      const abv = toFiniteNumber(record['abv_percent']);
      return abv !== null && abv >= 0;
    }
    const labels = OFF_FIELD_LABELS[field];
    if (!labels) return toFiniteNumber(record[field]) !== null;
    const raw = providerVariant.provider_nutrients;
    if (!raw || typeof raw !== 'object') return false;
    const keys = Object.keys(raw).map((key) => key.toLowerCase());
    return labels.some((label) => keys.includes(label));
  }
  if (field === 'abv_percent') {
    return toFiniteNumber(record['abv_percent']) !== null;
  }
  const presence = metadataFieldPresence(field, providerVariant);
  if (presence !== null) return presence;
  return toFiniteNumber(record[field]) !== null;
}

/**
 * The factor that turns one nutrient amount on `refreshedDefault` into the
 * amount for one serving of `variant`, or null when the variant cannot be
 * re-derived from the default.
 *
 * Order: a direct same-category unit swap; the explicit metric definition of a
 * named portion ("cup (240 g)"); then an equivalent peer (a portion of the
 * same food whose nutrients matched the variant's before the refresh and whose
 * unit converts to the default's).
 */
export function getVariantRefreshRatio(
  refreshedDefault: RefreshServingVariant,
  variant: RefreshServingVariant,
  equivalentPeers: RefreshServingVariant[] = []
): VariantRefreshRatio | null {
  const defaultSize = toPositiveNumber(refreshedDefault.serving_size);
  const defaultUnit = String(refreshedDefault.serving_unit ?? '');
  if (defaultSize === null || !defaultUnit) return null;

  const variantUnit = String(variant.serving_unit ?? '');
  const variantSize = toPositiveNumber(variant.serving_size);

  const directFactor = getConversionFactor(defaultUnit, variantUnit);
  if (directFactor !== null && variantSize !== null) {
    return {
      ratio: (variantSize * directFactor) / defaultSize,
      basis: 'direct',
    };
  }

  const portion = parseNamedFoodPortion(variantUnit);
  if (portion) {
    const factor = getConversionFactor(defaultUnit, portion.unit);
    if (factor !== null) {
      const count = variantSize ?? 1;
      return {
        ratio: (count * portion.amount * factor) / defaultSize,
        basis: 'named_portion',
      };
    }
  }

  for (const peer of equivalentPeers) {
    const peerSize = toPositiveNumber(peer.serving_size);
    if (peerSize === null) continue;
    const factor = getConversionFactor(
      defaultUnit,
      String(peer.serving_unit ?? '')
    );
    if (factor === null) continue;
    return {
      ratio: (peerSize * factor) / defaultSize,
      basis: 'equivalent_peer',
    };
  }

  return null;
}

/**
 * Scales the nutrient values present on `source` by `ratio`. Fields that are
 * missing or blank on the source are left out of the result so the caller can
 * keep the variant's existing value. `abv_percent` is a property of the liquid,
 * not a per-serving amount, and is never scaled.
 */
export function scaleVariantNutrients<T extends RefreshNutrientValues>(
  source: T,
  ratio: number,
  precision: number = 4
): Partial<T> {
  const scaled: Record<string, unknown> = {};
  for (const field of REFRESH_SCALABLE_FIELDS) {
    const numeric = toFiniteNumber(source[field]);
    if (numeric === null) continue;
    scaled[field] = roundScaled(numeric * ratio, precision);
  }
  const sourceCustom = source['custom_nutrients'];
  if (sourceCustom && typeof sourceCustom === 'object') {
    const custom: Record<string, string | number> = {};
    for (const [name, raw] of Object.entries(sourceCustom)) {
      const numeric = toFiniteNumber(raw);
      custom[name] =
        numeric === null ? raw : roundScaled(numeric * ratio, precision);
    }
    scaled['custom_nutrients'] = custom;
  }
  return scaled as Partial<T>;
}

function comparableNutrient(value: unknown): number | string | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = toFiniteNumber(value);
  return numeric === null ? String(value) : numeric;
}

/**
 * True when two variants carry the same nutrient values (standard and custom
 * fields), which makes them equivalent servings of the same food for refresh
 * scaling. Serving size/unit, provenance and dates are ignored.
 */
export function variantsHaveEquivalentNutrients(
  left: RefreshVariantInput,
  right: RefreshVariantInput
): boolean {
  for (const field of [...REFRESH_SCALABLE_FIELDS, 'abv_percent'] as const) {
    const a = comparableNutrient(left[field]);
    const b = comparableNutrient(right[field]);
    if (a !== b) return false;
  }
  const leftCustom = left.custom_nutrients ?? {};
  const rightCustom = right.custom_nutrients ?? {};
  const leftKeys = Object.keys(leftCustom).sort();
  const rightKeys = Object.keys(rightCustom).sort();
  if (leftKeys.length !== rightKeys.length) return false;
  for (let index = 0; index < leftKeys.length; index += 1) {
    const key = leftKeys[index]!;
    if (key !== rightKeys[index]) return false;
    if (
      comparableNutrient(leftCustom[key]) !==
      comparableNutrient(rightCustom[key])
    ) {
      return false;
    }
  }
  return true;
}

export type { FoodVariantNutrientField };
