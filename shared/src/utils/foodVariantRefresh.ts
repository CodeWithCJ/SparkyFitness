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
