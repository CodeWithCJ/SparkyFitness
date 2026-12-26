import {
  FOOD_VARIANT_NUTRIENT_FIELDS,
  type FoodVariantNutrientField,
} from '../constants/foodVariantNutrients.ts';
import {
  getConversionFactor,
  getUnitCategory,
} from './servingSizeConversions.ts';

export interface FoodPortionDefinition {
  name: string;
  amount: number;
  unit: 'g' | 'ml';
}

type AmountField = FoodVariantNutrientField | 'water_ml';

export type FoodPortionSource = Partial<Record<AmountField, number | null>> & {
  serving_size: number;
  serving_unit: string;
  custom_nutrients?: Record<string, string | number> | null;
  abv_percent?: number | null;
  glycemic_index?: string | null;
  source?: 'manual' | 'ai_estimate' | 'imported';
  ai_confidence?: 'high' | 'medium' | 'low' | null;
};

export type NamedFoodPortion<T extends FoodPortionSource = FoodPortionSource> =
  Partial<Record<AmountField, number>> & {
    serving_size: number;
    serving_unit: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    custom_nutrients?: Record<string, number>;
    abv_percent?: T['abv_percent'];
    glycemic_index?: T['glycemic_index'];
    source: 'manual' | 'ai_estimate';
    ai_confidence: 'high' | 'medium' | 'low' | null;
  };

/** The known amount of a portion is entered in metric weight or volume. */
export function getFoodPortionUnit(
  unit: string | null | undefined
): 'g' | 'ml' | null {
  // A provider serving can arrive without a unit.
  const category = getUnitCategory(unit ?? '');
  return category === 'weight' ? 'g' : category === 'volume' ? 'ml' : null;
}

/** Read the explicit metric context already supported by saved serving units. */
export function parseNamedFoodPortion(
  servingUnit: string
): FoodPortionDefinition | null {
  const match = servingUnit
    .trim()
    .match(/^(.+?)\s+\((\d+(?:\.\d+)?)\s+(g|ml)\)$/);
  if (!match) return null;
  const name = match[1]!.trim();
  const amount = Number(match[2]);
  if (!name || !Number.isFinite(amount) || amount <= 0) return null;
  return { name, amount, unit: match[3] as 'g' | 'ml' };
}

/** What `labelledServingOf` reads from a variant. */
export interface LabelledServingCandidate {
  serving_size?: number | null;
  serving_unit?: string | null;
  serving_description?: string | null;
}

/** Unit names that say nothing about the portion, so they are no labelled serving. */
const GENERIC_PORTION_NAMES = new Set([
  'serving',
  'servings',
  'portion',
  'portions',
  'quantity not specified',
  'not specified',
  'undetermined',
  'unknown',
  'unit',
]);

/**
 * True for a unit name that names no real portion ("serving", "quantity not
 * specified"), so a list of a food's units can leave it out and
 * `labelledServingOf` never starts from it.
 */
export function isGenericPortionName(unit: string | null | undefined): boolean {
  return GENERIC_PORTION_NAMES.has(
    String(unit ?? '')
      .trim()
      .toLowerCase()
  );
}

/**
 * True for a serving the label names rather than the 100 g / 100 ml reference:
 * a described serving, a named portion such as "slice (30 g)", or a provider's
 * portion written as a name only, such as "1 cup, cooked" (which is not a
 * weight or volume unit we convert).
 */
function isLabelledServing(variant: LabelledServingCandidate): boolean {
  const unit = String(variant.serving_unit ?? '').trim();
  if (variant.serving_size === 100 && ['g', 'ml'].includes(unit)) return false;
  if (variant.serving_description?.trim()) return true;
  if (!unit) return false;
  if (parseNamedFoodPortion(unit)) return true;
  return getUnitCategory(unit) === null && !isGenericPortionName(unit);
}

/**
 * The serving a label names (not the 100 g / 100 ml reference), if any: a
 * variant with a described serving, a named portion such as "slice (30 g)", or
 * a provider portion named in words such as "cup, cooked". The "labelled
 * serving" starting quantity (#3929) begins from it.
 */
export function labelledServingOf<T extends LabelledServingCandidate>(
  variants: readonly T[]
): T | undefined {
  return variants.find(isLabelledServing);
}

/**
 * Build one named serving inside the same food. Identity/default fields are
 * intentionally absent: the caller saves a variant, retaining the reference
 * serving and the existing food id. No density or AI estimate is inferred.
 */
export function buildNamedFoodPortion<T extends FoodPortionSource>(
  source: T,
  definition: FoodPortionDefinition
): NamedFoodPortion<T> | null {
  const name = definition.name.trim().replace(/\s+/g, ' ');
  const { amount, unit } = definition;
  if (
    !name ||
    name.length > 80 ||
    /[()\r\n]/.test(definition.name) ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isFinite(source.serving_size) ||
    source.serving_size <= 0 ||
    (unit !== 'g' && unit !== 'ml')
  ) {
    return null;
  }
  const factor = getConversionFactor(source.serving_unit, unit);
  if (factor === null) return null;
  return scaleToOneUnit(
    source,
    `${name} (${amount} ${unit})`,
    (amount * factor) / source.serving_size
  );
}

/** One serving named `servingUnit`, holding `ratio` times the source's serving. */
function scaleToOneUnit<T extends FoodPortionSource>(
  source: T,
  servingUnit: string,
  ratio: number
): NamedFoodPortion<T> | null {
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const portion: NamedFoodPortion<T> = {
    serving_size: 1,
    serving_unit: servingUnit,
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    abv_percent: source.abv_percent,
    glycemic_index: source.glycemic_index,
    source: source.source === 'ai_estimate' ? 'ai_estimate' : 'manual',
    ai_confidence:
      source.source === 'ai_estimate' ? (source.ai_confidence ?? null) : null,
  };
  for (const field of [...FOOD_VARIANT_NUTRIENT_FIELDS, 'water_ml'] as const) {
    const value = source[field];
    if (value == null) continue;
    const scaled = value * ratio;
    if (!Number.isFinite(scaled)) return null;
    portion[field] = scaled;
  }
  if (source.custom_nutrients) {
    portion.custom_nutrients = {};
    for (const [key, raw] of Object.entries(source.custom_nutrients)) {
      const scaled = Number(raw) * ratio;
      if (!Number.isFinite(scaled)) return null;
      portion.custom_nutrients[key] = scaled;
    }
  }
  return portion;
}

/** Classify saved servings before changing their reference; custom nutrition stays independent. */
export function isCalculatedFoodPortion(
  source: FoodPortionSource,
  variant: FoodPortionSource
): boolean {
  const definition = parseNamedFoodPortion(variant.serving_unit);
  const expected = definition && buildNamedFoodPortion(source, definition);
  if (!expected || variant.serving_size !== 1) return false;
  const equalAmount = (left: number, right: number) =>
    Math.abs(left - right) <=
    Math.max(1, Math.abs(left), Math.abs(right)) * 0.00001;
  if (
    ![...FOOD_VARIANT_NUTRIENT_FIELDS, 'water_ml'].every((field) =>
      equalAmount(
        Number(expected[field as keyof typeof expected] ?? 0),
        Number(variant[field as keyof FoodPortionSource] ?? 0)
      )
    )
  )
    return false;
  const customNames = new Set([
    ...Object.keys(expected.custom_nutrients ?? {}),
    ...Object.keys(variant.custom_nutrients ?? {}),
  ]);
  if (
    [...customNames].some(
      (name) =>
        !equalAmount(
          Number(expected.custom_nutrients?.[name] ?? 0),
          Number(variant.custom_nutrients?.[name] ?? 0)
        )
    )
  )
    return false;
  return (
    (expected.abv_percent ?? null) === (variant.abv_percent ?? null) &&
    (expected.glycemic_index ?? null) === (variant.glycemic_index ?? null)
  );
}

/** Longest name accepted for a new unit. Units already saved are left alone. */
export const FOOD_UNIT_NAME_MAX = 40;

export type FoodUnitNameProblem = 'empty' | 'long' | 'chars' | 'duplicate';

export type FoodUnitNameCheck =
  { ok: true; name: string } | { ok: false; reason: FoodUnitNameProblem };

/** A unit name as it is saved: outer spaces gone, inner runs collapsed. */
export function normalizeFoodUnitName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

/** Counting units every food list treats as known, besides weight and volume. */
const RESERVED_UNIT_NAMES = new Set(['piece', 'pieces', 'serving', 'servings']);

/**
 * Whether a typed name can be added as a new unit of a food. It is a duplicate
 * when the food already has it (as a unit or as the name of a named portion,
 * whatever the capitals) or when it is a standard unit.
 */
export function checkFoodUnitName(
  input: string,
  existingUnits: ReadonlyArray<string | null | undefined>
): FoodUnitNameCheck {
  const name = normalizeFoodUnitName(input);
  if (!name) return { ok: false, reason: 'empty' };
  if (/[()\r\n]/.test(input)) return { ok: false, reason: 'chars' };
  if (name.length > FOOD_UNIT_NAME_MAX) return { ok: false, reason: 'long' };
  const key = name.toLowerCase();
  const taken = (unit: string | null | undefined): boolean => {
    if (!unit) return false;
    if (normalizeFoodUnitName(unit).toLowerCase() === key) return true;
    const named = parseNamedFoodPortion(unit);
    return !!named && normalizeFoodUnitName(named.name).toLowerCase() === key;
  };
  if (
    getUnitCategory(name) !== null ||
    RESERVED_UNIT_NAMES.has(key) ||
    existingUnits.some(taken)
  ) {
    return { ok: false, reason: 'duplicate' };
  }
  return { ok: true, name };
}

/**
 * The serving a typed unit's amount is measured against: the default one when
 * it is a weight or volume, else the first that is. Undefined for a food with
 * neither.
 */
export function foodPortionReference<
  T extends { serving_unit: string; is_default?: boolean | null },
>(variants: readonly T[]): T | undefined {
  return (
    variants.find(
      (variant) =>
        variant.is_default && getFoodPortionUnit(variant.serving_unit)
    ) ?? variants.find((variant) => getFoodPortionUnit(variant.serving_unit))
  );
}

/**
 * The serving a typed unit saves.
 *
 * With an amount against a weight or volume reference it is a named portion,
 * "Jar (500 g)". Against any other reference the amount counts that serving's
 * unit ("1 Sleeve = 3 piece") and the unit keeps the plain name. Without an
 * amount the nutrients are left at zero for the person to type.
 *
 * Null when the amount or the reference cannot produce a serving.
 */
export function buildFoodUnitVariant<T extends FoodPortionSource>({
  name,
  amount,
  reference,
}: {
  name: string;
  amount?: number | null;
  reference?: T | null;
}): NamedFoodPortion<T> | null {
  const unitName = normalizeFoodUnitName(name);
  if (!unitName) return null;
  if (amount == null) {
    return {
      serving_size: 1,
      serving_unit: unitName,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      source: 'manual',
      ai_confidence: null,
    };
  }
  if (!reference || !Number.isFinite(amount) || amount <= 0) return null;
  const unit = getFoodPortionUnit(reference.serving_unit);
  if (unit) {
    return buildNamedFoodPortion(reference, { name: unitName, amount, unit });
  }
  if (!(reference.serving_size > 0)) return null;
  return scaleToOneUnit(reference, unitName, amount / reference.serving_size);
}

/**
 * Whether a unit picker may offer to add a unit: on your own food, or on a
 * provider food not saved yet (it is saved as yours), never while acting for
 * someone else. An unknown owner is allowed; the server has the final say.
 */
export function canAddFoodUnit({
  saved,
  ownerId,
  viewerId,
  actingOnBehalf,
}: {
  saved: boolean;
  ownerId?: string | null;
  viewerId?: string | null;
  actingOnBehalf?: boolean;
}): boolean {
  if (actingOnBehalf) return false;
  if (!saved || !ownerId || !viewerId) return true;
  return ownerId === viewerId;
}

/**
 * An amount in a new unit, restated in a unit the food already has, for someone
 * who may not add units to it. `factor` is how many of the existing unit make
 * one of the new one.
 */
export function quantityInExistingUnit(
  quantity: number,
  factor: number
): number {
  return Math.round(quantity * factor * 1000) / 1000;
}
