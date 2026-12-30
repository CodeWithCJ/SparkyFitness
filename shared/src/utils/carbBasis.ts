export const CARB_DISPLAY_BASES = ['total', 'excluding_fiber'] as const;
export type CarbDisplayBasis = (typeof CARB_DISPLAY_BASES)[number];

export const FOOD_CARB_BASES = ['total', 'net'] as const;
export type FoodCarbBasis = (typeof FOOD_CARB_BASES)[number];

// Open Food Facts' canonical country ids. The `en:` prefix is part of the id
// and stays the same whatever language the product or the user has.
const EU_UK_COUNTRY_TAGS = new Set([
  'en:united-kingdom',
  'en:great-britain',
  'en:ireland',
  'en:france',
  'en:germany',
  'en:spain',
  'en:italy',
  'en:netherlands',
  'en:belgium',
  'en:austria',
  'en:switzerland',
  'en:sweden',
  'en:norway',
  'en:denmark',
  'en:finland',
  'en:portugal',
  'en:poland',
  'en:czech-republic',
  'en:czechia',
  'en:greece',
  'en:hungary',
  'en:romania',
  'en:bulgaria',
  'en:croatia',
  'en:cyprus',
  'en:estonia',
  'en:latvia',
  'en:lithuania',
  'en:luxembourg',
  'en:malta',
  'en:slovakia',
  'en:slovenia',
  'en:iceland',
  'en:liechtenstein',
  'en:european-union',
]);

const US_CA_COUNTRY_TAGS = new Set(['en:united-states', 'en:canada']);

/**
 * Converts a user-entered or provider-imported carbohydrate value into the
 * canonical Total Carbohydrates value stored in the database (#1835).
 */
export function toStoredTotalCarbs(
  inputCarbs: number | null | undefined,
  fiber: number | null | undefined,
  basis: CarbDisplayBasis | FoodCarbBasis = 'total'
): number {
  const carbs = Math.max(0, Number(inputCarbs) || 0);
  if (basis === 'total') return carbs;
  const dietaryFiber = Math.max(0, Number(fiber) || 0);
  return Math.round((carbs + dietaryFiber) * 100) / 100;
}

/**
 * Converts a stored Total Carbohydrates value into the user's preferred
 * display/entry basis (`total` vs `excluding_fiber`).
 */
export function toDisplayCarbs(
  totalCarbs: number | null | undefined,
  fiber: number | null | undefined,
  basis: CarbDisplayBasis = 'total'
): number {
  const carbs = Math.max(0, Number(totalCarbs) || 0);
  if (basis === 'total') return carbs;
  const dietaryFiber = Math.max(0, Number(fiber) || 0);
  return Math.round(Math.max(0, carbs - dietaryFiber) * 100) / 100;
}

/**
 * Returns true when Open Food Facts country tags indicate a UK/EU nutrition
 * label (where carbohydrates exclude dietary fiber) and not US/Canada.
 */
export function isUkEuOpenFoodFactsProduct(
  countriesTags: readonly string[] | null | undefined
): boolean {
  if (!Array.isArray(countriesTags) || countriesTags.length === 0) {
    return false;
  }
  const normalized = countriesTags.map((t) => String(t).toLowerCase().trim());
  if (normalized.some((t) => US_CA_COUNTRY_TAGS.has(t))) {
    return false;
  }
  return normalized.some((t) => EU_UK_COUNTRY_TAGS.has(t));
}
