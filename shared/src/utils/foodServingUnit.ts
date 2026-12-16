export const FOOD_SERVING_UNITS = ['metric', 'imperial'] as const;
export type FoodServingUnitPreference = (typeof FOOD_SERVING_UNITS)[number];

export const GRAMS_PER_OUNCE = 28.349523125;
export const ML_PER_FL_OZ = 29.5735295625;

export function isMetricWeightServingUnit(
  unit: string | null | undefined
): boolean {
  const u = (unit ?? '').trim().toLowerCase();
  return u === 'g' || u === 'gram' || u === 'grams';
}

export function isMetricVolumeServingUnit(
  unit: string | null | undefined
): boolean {
  const u = (unit ?? '').trim().toLowerCase();
  return u === 'ml' || u === 'milliliter' || u === 'milliliters';
}

/**
 * Converts a raw metric mass/volume serving into its imperial logging unit
 * (`oz` or `fl oz`) when the user's Food Serving Unit preference is `imperial` (#3745).
 */
export function convertMetricServingForPreference(
  quantity: number,
  unit: string | null | undefined,
  preference: FoodServingUnitPreference | null | undefined
): { quantity: number; unit: string } {
  const rawUnit = (unit ?? 'g').trim() || 'g';
  if (preference !== 'imperial') {
    return { quantity, unit: rawUnit };
  }
  if (isMetricWeightServingUnit(rawUnit)) {
    const oz = Math.round((quantity / GRAMS_PER_OUNCE) * 100) / 100;
    return { quantity: oz > 0 ? oz : 1, unit: 'oz' };
  }
  if (isMetricVolumeServingUnit(rawUnit)) {
    const flOz = Math.round((quantity / ML_PER_FL_OZ) * 100) / 100;
    return { quantity: flOz > 0 ? flOz : 1, unit: 'fl oz' };
  }
  return { quantity, unit: rawUnit };
}
