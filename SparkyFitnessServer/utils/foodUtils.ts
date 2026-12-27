import { log } from '../config/logging.js';
import { ValidationError } from './errors.js';
import {
  normalizeNutrientName,
  convertNutrientAmount,
  normalizeBarcodeValue,
} from '@workspace/shared';

export interface FoodVariantWithProviderNutrients {
  provider_nutrients?: Record<string, number | unknown>;
  provider_nutrient_units?: Record<string, string>;
  custom_nutrients?: Record<string, number | string>;
  [key: string]: unknown;
}

export interface FoodWithProviderNutrients {
  default_variant?: FoodVariantWithProviderNutrients;
  variants?: FoodVariantWithProviderNutrients[];
  [key: string]: unknown;
}

export interface CustomNutrientDef {
  name: string;
  unit?: string | null;
  aliases?: string[] | null;
}

export interface AliasTarget {
  name: string;
  unit?: string | null;
}

/**
 * Build a lookup from normalized nutrient name/alias -> the custom nutrient's
 * canonical `name` and chosen `unit`. Each nutrient's own name is included as an
 * implicit alias. Matching is case/punctuation-insensitive via
 * normalizeNutrientName. On a duplicate normalized key across nutrients, the
 * first definition wins and a warning is logged.
 */
function buildAliasIndex(defs: CustomNutrientDef[]): Map<string, AliasTarget> {
  const index = new Map<string, AliasTarget>();
  if (!Array.isArray(defs)) return index;
  for (const def of defs) {
    if (!def || typeof def.name !== 'string') continue;
    const keys = [def.name, ...(Array.isArray(def.aliases) ? def.aliases : [])];
    for (const key of keys) {
      if (typeof key !== 'string') continue;
      const normalized = normalizeNutrientName(key);
      if (!normalized) continue;
      const existing = index.get(normalized);
      if (existing !== undefined) {
        if (existing.name !== def.name) {
          log(
            'warn',
            `Custom nutrient alias "${key}" (normalized "${normalized}") maps to both "${existing.name}" and "${def.name}"; keeping "${existing.name}".`
          );
        }
        continue;
      }
      index.set(normalized, { name: def.name, unit: def.unit });
    }
  }
  return index;
}

/**
 * Visit each distinct variant on a mapped provider food. `default_variant` is
 * often the same object reference as an entry in `variants[]`; dedupe by
 * reference so each variant is processed once.
 */
function forEachFoodVariant(
  food: FoodWithProviderNutrients | undefined,
  visit: (variant: FoodVariantWithProviderNutrients) => void
): void {
  if (!food) return;
  const variants = new Set<FoodVariantWithProviderNutrients>(
    [food.default_variant, ...(food.variants || [])].filter(
      (variant): variant is FoodVariantWithProviderNutrients => !!variant
    )
  );
  for (const variant of variants) visit(variant);
}

/**
 * Populate each mapped provider food's custom_nutrients by exact-matching the
 * (normalized) provider nutrient labels it carries on `provider_nutrients`
 * against the user's alias index. Mutates the foods in place. `provider_nutrients`
 * is left on the food so the client can show users the exact field names a
 * provider reports; it is import-only and never persisted (no DB column).
 */
function applyCustomNutrientMatches(
  foods: FoodWithProviderNutrients[],
  aliasIndex: Map<string, AliasTarget>
): FoodWithProviderNutrients[] {
  if (!Array.isArray(foods) || aliasIndex.size === 0) return foods;
  for (const food of foods) {
    forEachFoodVariant(food, (variant) => {
      const raw = variant.provider_nutrients;
      if (!raw || typeof raw !== 'object') return;
      const units = variant.provider_nutrient_units;
      for (const [rawKey, rawValue] of Object.entries(raw)) {
        const target = aliasIndex.get(normalizeNutrientName(rawKey));
        if (!target) continue;
        const value =
          typeof rawValue === 'number' ? rawValue : Number(rawValue);
        if (!Number.isFinite(value) || value <= 0) continue;
        // Convert the provider's amount into the custom nutrient's unit when
        // both are known and compatible; otherwise store the raw value.
        const providerUnit =
          units && typeof units === 'object' ? units[rawKey] : undefined;
        const converted = convertNutrientAmount(
          value,
          providerUnit,
          target.unit ?? undefined
        );
        const finalValue =
          converted === null ? value : Number(converted.toPrecision(15));
        variant.custom_nutrients = {
          ...(variant.custom_nutrients || {}),
          [target.name]: finalValue,
        };
      }
    });
  }
  return foods;
}

/**
 * Rebuild matched custom nutrients from the provider's raw labels against the
 * live definitions in hand. Used inside the bulk-sync locked transaction so a
 * definition deleted or renamed after the provider fetch cannot be restored by
 * stale enrichment on the fetched object.
 */
function revalidateCustomNutrientMatches(
  foods: FoodWithProviderNutrients[],
  definitions: CustomNutrientDef[]
): FoodWithProviderNutrients[] {
  if (!Array.isArray(foods)) return foods;
  for (const food of foods) {
    forEachFoodVariant(food, (variant) => {
      delete variant.custom_nutrients;
    });
  }
  return applyCustomNutrientMatches(foods, buildAliasIndex(definitions));
}

/** The finite, non-negative rule of sanitizeNumeric (models/food.ts), for the JSON map. */
function assertCustomNutrientAmounts(customNutrients: unknown) {
  if (!customNutrients || typeof customNutrients !== 'object') return;
  for (const [key, value] of Object.entries(customNutrients)) {
    if (value === null || value === undefined) continue;
    const text = String(value).replace(/^["']|["']$/g, '');
    const num = parseFloat(text);
    // Text such as "trace" stays allowed; only an explicit NaN is refused.
    const invalid = Number.isNaN(num)
      ? /^\s*[+-]?NaN/.test(text)
      : !(Number.isFinite(num) && num >= 0);
    if (invalid) {
      throw new ValidationError(
        `Custom nutrient "${key}" must be finite and non-negative.`
      );
    }
  }
}
function sanitizeCustomNutrients(
  customNutrients: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!customNutrients || typeof customNutrients !== 'object') return {};
  assertCustomNutrientAmounts(customNutrients);
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(customNutrients)) {
    // Only keep non-empty, non-null, and non-whitespace-only string values
    if (value !== null && value !== undefined && String(value).trim() !== '') {
      sanitized[key] = value;
    }
  }
  return sanitized;
}
const SERVING_UNIT_ALIASES = {
  g: 'g',
  grm: 'g',
  gm: 'g',
  gram: 'g',
  grams: 'g',
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  milliliters: 'ml',
  millilitres: 'ml',
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  tbsp: 'tbsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  tsp: 'tsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  cup: 'cup',
  cups: 'cup',
  slice: 'slice',
  slices: 'slice',
  portion: 'serving',
  portions: 'serving',
  servings: 'serving',
  serving: 'serving',
  container: 'container',
  containers: 'container',
  package: 'packet',
  packages: 'packet',
  piece: 'piece',
  pieces: 'piece',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
  mg: 'mg',
  milligram: 'mg',
  milligrams: 'mg',
  lb: 'lb',
  pound: 'lb',
  pounds: 'lb',
  l: 'l',
  liter: 'l',
  litre: 'l',
  liters: 'l',
  litres: 'l',
  can: 'can',
  cans: 'can',
  bottle: 'bottle',
  bottles: 'bottle',
  packet: 'packet',
  packets: 'packet',
  bag: 'bag',
  bags: 'bag',
  bowl: 'bowl',
  bowls: 'bowl',
  plate: 'plate',
  plates: 'plate',
  handful: 'handful',
  handfuls: 'handful',
  scoop: 'scoop',
  scoops: 'scoop',
  bar: 'bar',
  bars: 'bar',
  stick: 'stick',
  sticks: 'stick',
  whole: 'whole',
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeServingUnit(unit: any) {
  if (!unit) return 'g';
  // Strip anything in parentheses at the end: "serving (237g)" -> "serving"
  const clean = unit
    .replace(/\s*\([^)]*\)\s*$/i, '')
    .toLowerCase()
    .trim();
  // Try exact match first
  // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
  if (SERVING_UNIT_ALIASES[clean]) return SERVING_UNIT_ALIASES[clean];
  // Try first word match (e.g., "cup pieces" -> "cup")
  const firstWord = clean.split(/\s+/)[0];
  // @ts-expect-error TS(7053): Element implicitly has an 'any' type because expre... Remove this comment to see the full error message
  if (SERVING_UNIT_ALIASES[firstWord]) return SERVING_UNIT_ALIASES[firstWord];
  return clean;
}
export interface NutritionReferenceValues {
  [nutrient: string]: number | string | null | undefined;
}

/**
 * Scales nutrition stored per reference serving to a concrete consumed amount.
 * Callers must first normalize the entry unit to the reference serving unit;
 * this function deliberately has no cross-dimension conversion.
 */
function scaleNutritionForConsumedAmount(
  quantity: number,
  servingSize: number | string | null | undefined,
  nutrients: NutritionReferenceValues
): Record<string, number | null> {
  const parsedServingSize = Number(servingSize);
  const multiplier =
    Number.isFinite(parsedServingSize) && parsedServingSize > 0
      ? quantity / parsedServingSize
      : null;

  return Object.fromEntries(
    Object.entries(nutrients).map(([name, value]) => {
      if (value === null || value === undefined || value === '') {
        return [name, null];
      }
      const numeric = Number(value);
      return [
        name,
        multiplier !== null && Number.isFinite(numeric)
          ? numeric * multiplier
          : null,
      ];
    })
  );
}

/**
 * Normalises a barcode for storage and lookup: trimmed, uppercased, and a
 * 12-digit UPC-A becomes its 13-digit EAN-13 form. Letters are never padded,
 * so a 12-character store label (e.g. an Amazon FNSKU) is kept as it is.
 */
function normalizeBarcode<T>(barcode: T): T {
  if (typeof barcode === 'string') {
    return normalizeBarcodeValue(barcode) as T;
  }
  return barcode;
}

/**
 * Returns the alternate barcode for EAN/UPC interoperability:
 *   12-digit UPC-A  → 13-digit EAN-13 (prepend '0')
 *   13-digit EAN-13 starting with '0' → 12-digit UPC-A (strip leading '0')
 * Returns null when no alternate form exists.
 */
function altBarcode(barcode: string): string | null {
  // Only digit codes have an UPC-A / EAN-13 alternate.
  if (!/^\d+$/.test(barcode)) return null;
  if (barcode.length === 12) return '0' + barcode;
  if (barcode.length === 13 && barcode.startsWith('0')) return barcode.slice(1);
  return null;
}
export { assertCustomNutrientAmounts };
export { sanitizeCustomNutrients };
export { normalizeServingUnit };
export { scaleNutritionForConsumedAmount };
export { normalizeBarcode };
export { altBarcode };
export { buildAliasIndex };
export { applyCustomNutrientMatches };
export { revalidateCustomNutrientMatches };
export default {
  sanitizeCustomNutrients,
  normalizeServingUnit,
  scaleNutritionForConsumedAmount,
  normalizeBarcode,
  altBarcode,
  buildAliasIndex,
  applyCustomNutrientMatches,
  revalidateCustomNutrientMatches,
};
