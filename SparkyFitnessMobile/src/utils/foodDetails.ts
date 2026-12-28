import {
  type EnergyUnit,
  energyFromKcal,
  FOOD_FORM_UNIT_GROUPS,
  FOOD_VARIANT_NUTRIENT_FIELDS,
  parseNamedFoodPortion,
} from '@workspace/shared';
import type { TFunction } from 'i18next';
import type { ExternalFoodVariant } from '../types/externalFoods';
import type { FoodInfoItem } from '../types/foodInfo';
import type { FoodVariantDetail } from '../types/foods';
import type {
  EquivalentUnit,
  FoodUnitVariant,
} from '../types/foodUnitVariants';
import type { CreateFoodVariantPayload } from '../services/api/foodsApi';
import { formatLocalizedNumber } from '../localization';
import { energyUnitLabel } from './energyUnit';
import {
  formatLocalizedUnitQuantity,
  localizeFoodUnit,
} from './foodUnitLocalization';

export interface FoodDisplayValues {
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
  addedSugars?: number | null;
}

export interface FoodVariantOptionData extends FoodDisplayValues {
  id: string;
  label: string;
  /** Unit text for the quantity row, including a known metric equivalent. */
  quantityUnitLabel?: string;
  /** Full label for the secondary “per serving” row. */
  perServingLabel?: string;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

function trimTrailingZeros(value: string): string {
  return value.replace(/\.?0+$/, '');
}

function formatPreciseNumber(value: number, decimals: number): string {
  const rounded = roundTo(value, decimals);
  if (Object.is(rounded, -0)) {
    return '0';
  }

  return trimTrailingZeros(rounded.toFixed(decimals));
}

/**
 * Locale-aware variant of formatPreciseNumber for presentation-only labels.
 * Keeps the same rounding and trailing-zero trimming but renders the decimal
 * separator per the active application locale (EN "1.5" / PL "1,5"). Grouping
 * is disabled so serving quantities keep compact presentation.
 */
function formatPreciseNumberForDisplay(
  value: number,
  decimals: number
): string {
  const rounded = roundTo(value, decimals);
  if (Object.is(rounded, -0)) {
    return '0';
  }
  return formatLocalizedNumber(rounded, {
    maximumFractionDigits: decimals,
    useGrouping: false,
  });
}

export function formatServingSizeForDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return formatPreciseNumberForDisplay(value, 4);
}

export function formatCaloriesForDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1) {
    return formatLocalizedNumber(Math.round(value), { useGrouping: false });
  }
  return formatPreciseNumberForDisplay(value, 4);
}

/**
 * A nutrient amount for a label: at most one decimal, in the app locale, as
 * the web shows it (#2728). Whole numbers keep no trailing ".0".
 */
export function formatMacroForDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return formatPreciseNumberForDisplay(value, 1);
}

export function convertEquivalentVariantQuantity(
  quantity: number,
  fromServingSize: number | undefined,
  toServingSize: number | undefined
): number | undefined {
  if (
    !Number.isFinite(quantity) ||
    !Number.isFinite(fromServingSize) ||
    !Number.isFinite(toServingSize) ||
    !fromServingSize ||
    !toServingSize
  ) {
    return undefined;
  }

  return (quantity / fromServingSize) * toServingSize;
}

export function formatCaloriesDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1) {
    return String(Math.round(value));
  }
  return formatPreciseNumber(value, 4);
}

export function formatMacroDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (Math.abs(value) >= 1) {
    return formatPreciseNumber(value, 1);
  }
  return formatPreciseNumber(value, 4);
}

/**
 * Locale-neutral formatters for editable numeric inputs / persisted values.
 * These intentionally keep a dot decimal separator so the numeric parser stays
 * deterministic regardless of the app language. Use the *ForDisplay variants
 * for pure presentation labels.
 */
export function formatServingSizeDisplay(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return formatPreciseNumber(value, 4);
}

/**
 * An amount for the quantity box after a unit conversion. Keeps six significant
 * digits, so 0.06 g in kg stays 0.00006 instead of rounding to 0.0001 as the
 * four-decimal display does, and never uses exponent notation, which the
 * quantity parser cannot read.
 */
export function formatConvertedQuantity(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Number(value.toPrecision(6))
    .toFixed(12)
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
}

export function formatFoodFormNumber(
  value: number | undefined,
  kind: 'servingSize' | 'calories' | 'nutrient' = 'nutrient'
): string {
  if (value == null) return '';

  switch (kind) {
    case 'servingSize':
      return formatServingSizeDisplay(value);
    case 'calories':
      return formatCaloriesDisplay(value);
    case 'nutrient':
    default:
      return formatMacroDisplay(value);
  }
}

export function formatServingDescription(desc: string): string {
  return desc.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Check if a variant represents a standard reference serving (100g or 100ml). */
export function isReferenceServing(
  serving_size: number,
  serving_unit: string
): boolean {
  return (
    serving_size === 100 && (serving_unit === 'g' || serving_unit === 'ml')
  );
}

/** Check if a variant has a meaningful serving description beyond just a numeric unit string. */
export function hasMeaningfulDescription(
  serving_description?: string | null
): boolean {
  return !!(
    serving_description &&
    serving_description.length > 0 &&
    !/^\d+(\.\d+)?\s*(g|ml|kg|l)$/i.test(serving_description)
  );
}

/**
 * Compare two variants by their persisted serving identity. Provider variants
 * can share size/unit while differing by an explicit metric package weight.
 */
export function isSameVariant(a: ServingIdentity, b: ServingIdentity): boolean {
  if (servingVariantKey(a) === servingVariantKey(b)) return true;
  if (baseServingVariantKey(a) !== baseServingVariantKey(b)) return false;
  return !(
    hasDistinctMetricServingContext(a) && hasDistinctMetricServingContext(b)
  );
}

export function foodInfoToDisplayValues(item: FoodInfoItem): FoodDisplayValues {
  return {
    servingSize: item.servingSize,
    servingUnit: item.servingUnit,
    servingDescription: item.servingDescription,
    calories: item.calories,
    protein: item.protein,
    carbs: item.carbs,
    fat: item.fat,
    fiber: item.fiber,
    saturatedFat: item.saturatedFat,
    sodium: item.sodium,
    sugars: item.sugars,
    transFat: item.transFat,
    potassium: item.potassium,
    calcium: item.calcium,
    iron: item.iron,
    caffeineMg: item.caffeineMg,
    waterMl: item.waterMl,
    alcoholG: item.alcoholG,
    addedSugars: item.addedSugars,
    cholesterol: item.cholesterol,
    vitaminA: item.vitaminA,
    vitaminC: item.vitaminC,
  };
}

export function unitVariantToDisplayValues(
  variant: FoodUnitVariant
): FoodDisplayValues {
  return {
    servingSize: variant.serving_size,
    servingUnit: variant.serving_unit,
    servingDescription: variant.serving_description ?? undefined,
    calories: variant.calories,
    protein: variant.protein,
    carbs: variant.carbs,
    fat: variant.fat,
    fiber: variant.dietary_fiber,
    saturatedFat: variant.saturated_fat,
    sodium: variant.sodium,
    sugars: variant.sugars,
    transFat: variant.trans_fat,
    potassium: variant.potassium,
    calcium: variant.calcium,
    iron: variant.iron,
    caffeineMg: variant.caffeine_mg,
    waterMl: variant.water_ml,
    alcoholG: variant.alcohol_g,
    addedSugars: variant.added_sugars,
    cholesterol: variant.cholesterol,
    vitaminA: variant.vitamin_a,
    vitaminC: variant.vitamin_c,
  };
}

export function foodInfoToUnitVariant(item: FoodInfoItem): FoodUnitVariant {
  return {
    id: item.variantId,
    serving_size: item.servingSize,
    serving_unit: item.servingUnit,
    serving_description: item.servingDescription,
    calories: item.calories,
    protein: item.protein,
    carbs: item.carbs,
    fat: item.fat,
    saturated_fat: item.saturatedFat,
    trans_fat: item.transFat,
    cholesterol: item.cholesterol,
    sodium: item.sodium,
    potassium: item.potassium,
    dietary_fiber: item.fiber,
    sugars: item.sugars,
    vitamin_a: item.vitaminA,
    vitamin_c: item.vitaminC,
    calcium: item.calcium,
    iron: item.iron,
    caffeine_mg: item.caffeineMg,
    water_ml: item.waterMl,
    alcohol_g: item.alcoholG,
    added_sugars: item.addedSugars,
    custom_nutrients: item.customNutrients ?? null,
  };
}

export function localVariantToUnitVariant(
  variant: FoodVariantDetail
): FoodUnitVariant {
  return {
    id: variant.id,
    food_id: variant.food_id,
    is_default: variant.is_default,
    serving_size: variant.serving_size,
    serving_unit: variant.serving_unit,
    calories: variant.calories,
    protein: variant.protein,
    carbs: variant.carbs,
    fat: variant.fat,
    saturated_fat: variant.saturated_fat,
    polyunsaturated_fat: variant.polyunsaturated_fat,
    monounsaturated_fat: variant.monounsaturated_fat,
    trans_fat: variant.trans_fat,
    cholesterol: variant.cholesterol,
    sodium: variant.sodium,
    potassium: variant.potassium,
    dietary_fiber: variant.dietary_fiber,
    sugars: variant.sugars,
    vitamin_a: variant.vitamin_a,
    vitamin_c: variant.vitamin_c,
    calcium: variant.calcium,
    iron: variant.iron,
    caffeine_mg: variant.caffeine_mg,
    water_ml: variant.water_ml,
    alcohol_g: variant.alcohol_g,
    added_sugars: variant.added_sugars,
    glycemic_index: variant.glycemic_index,
    custom_nutrients: variant.custom_nutrients ?? null,
    // Forward AI provenance so the sheet's `selectedVariant.source` check
    // recognizes AI variants on reopen — without this, an AI cup variant
    // loaded from the server would look like a regular math source and
    // sibling volume units would all show green checkmarks.
    source: variant.source,
    ai_confidence: variant.ai_confidence,
  };
}

export function externalVariantToUnitVariant(
  variant: ExternalFoodVariant,
  id?: string
): FoodUnitVariant {
  return {
    id,
    serving_size: variant.serving_size,
    serving_unit: variant.serving_unit,
    serving_description: variant.serving_description,
    calories: variant.calories,
    protein: variant.protein,
    carbs: variant.carbs,
    fat: variant.fat,
    saturated_fat: variant.saturated_fat,
    trans_fat: variant.trans_fat,
    cholesterol: variant.cholesterol,
    sodium: variant.sodium,
    potassium: variant.potassium,
    dietary_fiber: variant.fiber,
    sugars: variant.sugars,
    vitamin_a: variant.vitamin_a,
    vitamin_c: variant.vitamin_c,
    calcium: variant.calcium,
    iron: variant.iron,
    caffeine_mg: variant.caffeine_mg,
    water_ml: variant.water_ml,
    alcohol_g: variant.alcohol_g,
    added_sugars: variant.added_sugars,
    custom_nutrients: variant.custom_nutrients ?? undefined,
  };
}

/**
 * Prefer a provider's named serving for display while preserving reference
 * servings such as 100g/100ml as selectable/importable variants.
 *
 * When `preferredServing` is given (the serving the user already saw, e.g. on
 * the tapped search-result row), a variant matching it wins over the named
 * serving heuristic so the detail view shows the serving that was promised.
 */
export function selectDisplayVariant<
  T extends {
    serving_size: number;
    serving_unit: string;
  },
>(
  defaultVariant: T,
  variants?: T[],
  preferredServing?: ServingIdentity
): { displayVariant: T; orderedVariants: T[] | undefined } {
  if (!variants) {
    return { displayVariant: defaultVariant, orderedVariants: undefined };
  }

  const requestedVariant = preferredServing
    ? [defaultVariant, ...variants].find((variant) =>
        isSameVariant(variant, preferredServing)
      )
    : undefined;

  const namedVariant = isReferenceServing(
    defaultVariant.serving_size,
    defaultVariant.serving_unit
  )
    ? variants.find((variant) => !isMetricUnit(variant.serving_unit))
    : undefined;

  const displayVariant = requestedVariant ?? namedVariant ?? defaultVariant;
  const orderedVariants = [displayVariant];
  if (!isSameVariant(displayVariant, defaultVariant)) {
    orderedVariants.push(defaultVariant);
  }
  for (const variant of variants) {
    if (!orderedVariants.some((existing) => isSameVariant(existing, variant))) {
      orderedVariants.push(variant);
    }
  }

  return { displayVariant, orderedVariants };
}

// The words provider unit keys are made of, such as "fl_oz".
const PROVIDER_UNIT_WORDS = new Set([
  ...FOOD_FORM_UNIT_GROUPS.flatMap((group) =>
    group.units.flatMap((unit) => unit.split(' '))
  ),
  'floz',
  'fluid',
  'ounce',
  'gram',
  'milliliter',
  'tablespoon',
  'teaspoon',
  'glass',
  'package',
  'pack',
  'each',
  'small',
  'medium',
  'large',
  'extra',
  'regular',
  'half',
]);

/**
 * A provider unit key ("piece_large") reads as words. Anything else is shown
 * exactly as saved, so a unit someone typed ("St._Bottle") is never rewritten.
 */
export function formatServingUnit(unit: string | undefined | null): string {
  if (!unit) return '';
  const isProviderKey =
    /[._]/.test(unit) &&
    unit.split(/[._]/).every((word) => PROVIDER_UNIT_WORDS.has(word));
  return isProviderKey ? formatServingDescription(unit) : unit;
}

function isMetricUnit(unit: string | undefined | null): boolean {
  const normalized = unit?.trim().toLowerCase();
  return normalized === 'g' || normalized === 'ml';
}

function findMetricEquivalent(
  equivalents?: EquivalentUnit[]
): EquivalentUnit | undefined {
  return equivalents?.find((eq) => isMetricUnit(eq.serving_unit));
}

function normalizeServingText(text: string): string {
  return formatServingDescription(text).toLowerCase();
}

/** Whether a description states only this size and unit ("1.0 serving"). */
function restatesServing(
  description: string,
  servingSize: number,
  servingUnit: string | null | undefined
): boolean {
  const match = normalizeServingText(description).match(
    /^(\d+(?:[.,]\d+)?)\s*(.+)$/
  );
  return (
    !!match &&
    Number(match[1].replace(',', '.')) === coerceNumber(servingSize) &&
    match[2] === normalizeServingText(servingUnit ?? '')
  );
}

/**
 * Whether a description should be shown in place of the serving's own size
 * and unit. The provider mappers fill in `${size} ${unit}` when a provider
 * sends no description (Open Food Facts' "1 portion (100 g)" arrives as
 * "1 serving"); that text says nothing more, and showing it would drop the
 * metric equivalent and the localized unit (#3402).
 *
 * Beside the quantity (`perUnit`) the label names one unit, so a metric
 * equivalent there must be the whole serving: "oz (85 g)" for a 3 oz serving
 * would say one ounce weighs 85 g, so that serving keeps its description.
 */
function describesServing(
  values: Pick<FoodDisplayValues, 'servingUnit' | 'servingDescription'> &
    Partial<Pick<FoodDisplayValues, 'servingSize'>>,
  { perUnit = false }: { perUnit?: boolean } = {}
): boolean {
  const description = values.servingDescription;
  if (!description || !hasMeaningfulDescription(description)) return false;
  if (values.servingSize === undefined) return true;
  if (!restatesServing(description, values.servingSize, values.servingUnit)) {
    return true;
  }
  return perUnit && values.servingSize !== 1;
}

export function formatVariantServingLabel(
  t: TFunction,
  values: Pick<
    FoodDisplayValues,
    'servingSize' | 'servingUnit' | 'calories' | 'servingDescription'
  >,
  equivalents?: EquivalentUnit[]
): string {
  if (describesServing(values)) {
    return formatServingDescription(values.servingDescription ?? '');
  }

  const servingLabel = formatLocalizedUnitQuantity(
    values.servingSize,
    values.servingUnit,
    t
  );
  const metricEquivalent = !isMetricUnit(values.servingUnit)
    ? findMetricEquivalent(equivalents)
    : undefined;

  if (metricEquivalent) {
    return `${servingLabel} (${formatLocalizedUnitQuantity(metricEquivalent.serving_size, metricEquivalent.serving_unit, t)})`;
  }

  return servingLabel;
}

/**
 * Format the unit beside the editable quantity. Unlike picker labels this omits
 * the redundant serving count, but retains a known metric equivalent.
 */
export function formatQuantityUnitLabel(
  t: TFunction,
  values: Pick<FoodDisplayValues, 'servingUnit' | 'servingDescription'> &
    Partial<Pick<FoodDisplayValues, 'servingSize'>>,
  equivalents?: EquivalentUnit[]
): string {
  if (describesServing(values, { perUnit: true })) {
    return formatServingDescription(values.servingDescription ?? '');
  }

  const metricEquivalent = !isMetricUnit(values.servingUnit)
    ? findMetricEquivalent(equivalents)
    : undefined;
  const unitLabel = localizeFoodUnit(formatServingUnit(values.servingUnit), t);

  if (metricEquivalent) {
    return `${unitLabel} (${formatLocalizedUnitQuantity(metricEquivalent.serving_size, metricEquivalent.serving_unit, t)})`;
  }

  return unitLabel;
}

export function formatVariantLabel(
  t: TFunction,
  values: Pick<
    FoodDisplayValues,
    'servingSize' | 'servingUnit' | 'calories' | 'servingDescription'
  >,
  energyUnit: EnergyUnit = 'kcal',
  equivalents?: EquivalentUnit[]
): string {
  const servingLabel = formatVariantServingLabel(t, values, equivalents);
  const amount = formatCaloriesForDisplay(
    energyFromKcal(values.calories, energyUnit)
  );
  return `${servingLabel} (${amount} ${energyUnitLabel(energyUnit, t)})`;
}

export function formatServingChoiceLabel(
  serving: string,
  choice: 'logged' | 'current',
  t: TFunction
): string {
  return choice === 'logged'
    ? t('foodEntryAdd.pickers.loggedServing', {
        defaultValue: '{{serving}} — Logged',
        serving,
      })
    : t('foodEntryAdd.pickers.currentServing', {
        defaultValue: '{{serving}} — Current',
        serving,
      });
}

function getSelectableVariantGroups<T extends FoodVariantDetail>(
  variants: T[] = [],
  { expandEquivalents = false }: { expandEquivalents?: boolean } = {}
): VariantGroup<T>[] {
  return groupEquivalentVariants(variants).flatMap((group) => {
    if (!expandEquivalents) {
      // Provider foods fold a serving's weight into its label ("3 oz (85 g)");
      // only a 100 g/ml reference stays selectable beside a named portion.
      if (isMetricUnit(group.base.serving_unit)) return [group];
      const references = variants.filter(
        (variant) =>
          isReferenceServing(variant.serving_size, variant.serving_unit) &&
          group.equivalents.some((equivalent) => equivalent.id === variant.id)
      );
      return [
        group,
        ...references.map((reference) => ({
          base: reference,
          equivalents: [],
        })),
      ];
    }

    // Saved foods list every saved unit, as the web does: the main unit keeps
    // its metric equivalent in the label, and each equivalent follows as a row
    // of its own so "1 serving" or "28 g" can be picked and logged. A row that
    // only restates one already listed is left out.
    const rows: VariantGroup<T>[] = [group];
    for (const variant of variants) {
      if (!group.equivalents.some((equivalent) => equivalent.id === variant.id))
        continue;
      if (rows.some((row) => isSameVariant(row.base, variant))) continue;
      rows.push({ base: variant, equivalents: [] });
    }
    return rows;
  });
}

/**
 * The amount that keeps the same food when the picker moves between two units
 * saved as equal (0.5 cup to 2 servings or 56 g). `shownServing` is the serving
 * the quantity is currently in; the amount is only converted when it is the
 * `from` unit as saved, so a unit changed on the adjust screen or since the
 * entry was logged is never converted through the wrong size. Undefined when
 * the units are not equal, so the caller keeps its own default.
 */
export function equivalentQuantityOnSwitch(
  variants: FoodVariantDetail[] | undefined,
  fromVariantId: string | undefined,
  toVariantId: string,
  quantity: number,
  shownServing: { servingSize?: number; servingUnit?: string }
): number | undefined {
  if (!fromVariantId || fromVariantId === toVariantId || !(quantity > 0))
    return undefined;
  const from = variants?.find((variant) => variant.id === fromVariantId);
  const to = variants?.find((variant) => variant.id === toVariantId);
  if (!from || !to) return undefined;
  if (
    from.serving_size !== shownServing.servingSize ||
    from.serving_unit !== shownServing.servingUnit
  ) {
    return undefined;
  }
  // Same nutrition means the same amount of food, whether the saved rows are
  // grouped (a named portion and its gram weight are not) or not.
  if (
    !nutritionMatches(from, to) ||
    hasConflictingMetricServingContext(from, to)
  )
    return undefined;
  return convertEquivalentVariantQuantity(
    quantity,
    from.serving_size,
    to.serving_size
  );
}

export function resolveLocalPickerVariantId(
  variants: FoodVariantDetail[] | undefined,
  selectedVariantId?: string
): string | undefined {
  if (!selectedVariantId) return undefined;

  const groups = getSelectableVariantGroups(variants, {
    expandEquivalents: true,
  });
  const selectedGroup =
    groups.find(({ base }) => base.id === selectedVariantId) ??
    groups.find(({ equivalents }) =>
      equivalents.some((equivalent) => equivalent.id === selectedVariantId)
    );

  return selectedGroup?.base.id;
}

export function buildLocalVariantOptions(
  t: TFunction,
  variants?: FoodVariantDetail[],
  energyUnit: EnergyUnit = 'kcal'
): FoodVariantOptionData[] {
  return getSelectableVariantGroups(variants, {
    expandEquivalents: true,
  }).map(({ base, equivalents }) => {
    const values = {
      servingSize: base.serving_size,
      servingUnit: base.serving_unit,
      calories: base.calories,
    };

    return {
      id: base.id,
      label: formatVariantLabel(t, values, energyUnit, equivalents),
      quantityUnitLabel: formatQuantityUnitLabel(t, values, equivalents),
      perServingLabel: formatVariantServingLabel(t, values, equivalents),
      servingSize: base.serving_size,
      servingUnit: base.serving_unit,
      calories: base.calories,
      protein: base.protein,
      carbs: base.carbs,
      fat: base.fat,
      fiber: base.dietary_fiber,
      saturatedFat: base.saturated_fat,
      sodium: base.sodium,
      sugars: base.sugars,
      transFat: base.trans_fat,
      potassium: base.potassium,
      calcium: base.calcium,
      iron: base.iron,
      caffeineMg: base.caffeine_mg,
      waterMl: base.water_ml,
      alcoholG: base.alcohol_g,
      addedSugars: base.added_sugars,
      cholesterol: base.cholesterol,
      vitaminA: base.vitamin_a,
      vitaminC: base.vitamin_c,
    };
  });
}

type ExternalOptionVariant = FoodVariantDetail & {
  serving_description?: string | null;
};

export function buildExternalVariantOptions(
  t: TFunction,
  variants?: ExternalFoodVariant[],
  energyUnit: EnergyUnit = 'kcal'
): FoodVariantOptionData[] {
  const optionVariants: ExternalOptionVariant[] = (variants ?? []).map(
    (variant, index) => ({
      ...variant,
      id: `ext-${index}`,
      food_id: '',
      dietary_fiber: variant.fiber,
    })
  );

  return getSelectableVariantGroups(optionVariants).map(
    ({ base, equivalents }) => {
      const servingDescription = base.serving_description ?? undefined;
      const values = {
        servingSize: base.serving_size,
        servingUnit: base.serving_unit,
        servingDescription,
        calories: base.calories,
      };
      const weights = groupedWeightBelongsToServing(base, equivalents)
        ? equivalents
        : undefined;
      return {
        id: base.id,
        label: formatVariantLabel(t, values, energyUnit, weights),
        quantityUnitLabel: formatQuantityUnitLabel(t, values, weights),
        perServingLabel: formatVariantServingLabel(t, values, weights),
        servingDescription,
        servingSize: base.serving_size,
        servingUnit: base.serving_unit,
        calories: base.calories,
        protein: base.protein,
        carbs: base.carbs,
        fat: base.fat,
        fiber: base.dietary_fiber,
        saturatedFat: base.saturated_fat,
        sodium: base.sodium,
        sugars: base.sugars,
        transFat: base.trans_fat,
        potassium: base.potassium,
        calcium: base.calcium,
        iron: base.iron,
        caffeineMg: base.caffeine_mg,
        waterMl: base.water_ml,
        alcoholG: base.alcohol_g,
        addedSugars: base.added_sugars,
        cholesterol: base.cholesterol,
        vitaminA: base.vitamin_a,
        vitaminC: base.vitamin_c,
      };
    }
  );
}

export function buildLocalUnitVariants(
  variants?: FoodVariantDetail[]
): FoodUnitVariant[] {
  return (variants ?? []).map(localVariantToUnitVariant);
}

export function buildExternalUnitVariants(
  variants?: ExternalFoodVariant[]
): FoodUnitVariant[] {
  return (variants ?? []).map((variant, index) =>
    externalVariantToUnitVariant(variant, `ext-${index}`)
  );
}

export interface ServingIdentity {
  serving_size?: number;
  serving_unit?: string;
  serving_description?: string | null;
}

const METRIC_SERVING_UNIT_PATTERN = /^(?:g|kg|ml|l)$/i;
const METRIC_CONTEXT_PATTERN = /\(\s*(\d+(?:[.,]\d+)?)\s*(g|kg|ml|l)\s*\)\s*$/i;

export function toPersistedServingUnit(variant: ServingIdentity): string {
  const servingUnit = variant.serving_unit?.trim() || 'serving';
  if (
    METRIC_SERVING_UNIT_PATTERN.test(servingUnit) ||
    METRIC_CONTEXT_PATTERN.test(servingUnit)
  ) {
    return servingUnit;
  }

  const metricContext = variant.serving_description
    ?.trim()
    .match(METRIC_CONTEXT_PATTERN);
  if (!metricContext) return servingUnit;

  const [, amount, unit] = metricContext;
  return `${servingUnit} (${amount} ${unit.toLowerCase()})`;
}

function normalizeServingUnitKey(servingUnit: string): string {
  return servingUnit.replace(/\s+/g, '').toLowerCase();
}

export function servingVariantKey(variant: ServingIdentity): string {
  return `${variant.serving_size}:${normalizeServingUnitKey(
    toPersistedServingUnit(variant)
  )}`;
}

export function baseServingVariantKey(variant: ServingIdentity): string {
  const servingUnit = toPersistedServingUnit(variant).replace(
    /\s+\(\s*\d+(?:[.,]\d+)?\s*(?:g|kg|ml|l)\s*\)\s*$/i,
    ''
  );
  return `${variant.serving_size}:${normalizeServingUnitKey(servingUnit)}`;
}

export function hasDistinctMetricServingContext(
  variant: ServingIdentity
): boolean {
  return servingVariantKey(variant) !== baseServingVariantKey(variant);
}

export function buildCreateFoodVariantInput(
  variant: FoodUnitVariant
): Omit<CreateFoodVariantPayload, 'food_id'> {
  return {
    serving_size: variant.serving_size,
    serving_unit: toPersistedServingUnit(variant),
    calories: variant.calories,
    protein: variant.protein,
    carbs: variant.carbs,
    fat: variant.fat,
    dietary_fiber: variant.dietary_fiber,
    saturated_fat: variant.saturated_fat,
    polyunsaturated_fat: variant.polyunsaturated_fat,
    monounsaturated_fat: variant.monounsaturated_fat,
    sodium: variant.sodium,
    sugars: variant.sugars,
    trans_fat: variant.trans_fat,
    potassium: variant.potassium,
    calcium: variant.calcium,
    iron: variant.iron,
    caffeine_mg: variant.caffeine_mg,
    water_ml: variant.water_ml,
    alcohol_g: variant.alcohol_g,
    added_sugars: variant.added_sugars,
    cholesterol: variant.cholesterol,
    vitamin_a: variant.vitamin_a,
    vitamin_c: variant.vitamin_c,
    glycemic_index: variant.glycemic_index,
    abv_percent: variant.abv_percent,
    custom_nutrients: variant.custom_nutrients ?? undefined,
    // AI-Assisted Unit Conversions provenance — when the variant originated
    // from an AI estimate (deferred draft from FoodUnitSelectorSheet), preserve
    // source/ai_confidence so the persisted row carries the provenance +
    // badge surfaces on the picker next time.
    source: variant.source,
    ai_confidence: variant.ai_confidence,
  };
}

export function buildCreateFoodVariantPayload(
  foodId: string,
  variant: FoodUnitVariant
): CreateFoodVariantPayload {
  return {
    food_id: foodId,
    ...buildCreateFoodVariantInput(variant),
  };
}

export function resolveFoodDisplayValues({
  item,
  selectedVariantId,
  localVariantOptions = [],
  externalVariantOptions = [],
}: {
  item: FoodInfoItem;
  selectedVariantId?: string;
  localVariantOptions?: FoodVariantOptionData[];
  externalVariantOptions?: FoodVariantOptionData[];
}): FoodDisplayValues {
  if (selectedVariantId) {
    const selectedVariant =
      localVariantOptions.find((variant) => variant.id === selectedVariantId) ??
      externalVariantOptions.find(
        (variant) => variant.id === selectedVariantId
      );

    if (selectedVariant) {
      return selectedVariant;
    }
  }

  return foodInfoToDisplayValues(item);
}

type NutritionLike = Partial<
  Record<(typeof FOOD_VARIANT_NUTRIENT_FIELDS)[number], unknown>
> & {
  custom_nutrients?: Record<string, string | number> | null;
};

/** Reads a stored nutrient value as a number; blank or invalid values count as 0. */
function coerceNumber(value: unknown): number {
  if (value == null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Whether the metric weight grouped with a provider serving is that
 * serving's own. Servings are grouped on equal nutrition, which every amount
 * of an all-zero food shares. A provider that states a serving's weight sends
 * it with the same values, so a weight such as 1.2 g for one almond holds
 * whenever the values are not all zero. Values can also match the 100 g or
 * 100 ml reference by rounding, since providers scale each portion from it: a
 * 125 ml glass of a drink with 1 kcal and 1 mg of sodium per 100 ml rounds to
 * the same values. That weight needs a value of 10 or more, which rounding to
 * whole units can only make match an amount up to about 10% away.
 */
function groupedWeightBelongsToServing(
  variant: NutritionLike,
  equivalents: EquivalentUnit[]
): boolean {
  const weight = findMetricEquivalent(equivalents);
  if (!weight) return true;
  const values = [
    ...FOOD_VARIANT_NUTRIENT_FIELDS.map((field) => variant[field]),
    ...Object.values(variant.custom_nutrients ?? {}),
  ].map((value) => Math.abs(coerceNumber(value)));
  return isReferenceServing(weight.serving_size, weight.serving_unit)
    ? values.some((value) => value >= 10)
    : values.some((value) => value > 0);
}

/** True when two custom-nutrient maps hold the same amounts (a missing key counts as 0). */
export function customNutrientsMatch(
  a: Record<string, string | number> | null | undefined,
  b: Record<string, string | number> | null | undefined
): boolean {
  const ac = a ?? {};
  const bc = b ?? {};
  const keys = new Set([...Object.keys(ac), ...Object.keys(bc)]);
  for (const key of keys) {
    if (coerceNumber(ac[key]) !== coerceNumber(bc[key])) return false;
  }
  return true;
}

/** True when two variants hold the same nutrient and custom-nutrient amounts. */
export function nutritionMatches(a: NutritionLike, b: NutritionLike): boolean {
  for (const field of FOOD_VARIANT_NUTRIENT_FIELDS) {
    if (coerceNumber(a[field]) !== coerceNumber(b[field])) return false;
  }
  return customNutrientsMatch(a.custom_nutrients, b.custom_nutrients);
}

export function toEquivalentUnit(variant: FoodVariantDetail): EquivalentUnit {
  return {
    id: variant.id,
    serving_size: variant.serving_size,
    serving_unit: variant.serving_unit,
  };
}

export interface VariantGroup<T extends FoodVariantDetail = FoodVariantDetail> {
  base: T;
  equivalents: EquivalentUnit[];
}

function hasConflictingMetricServingContext(
  a: ServingIdentity,
  b: ServingIdentity
): boolean {
  return (
    hasDistinctMetricServingContext(a) &&
    hasDistinctMetricServingContext(b) &&
    baseServingVariantKey(a) === baseServingVariantKey(b) &&
    servingVariantKey(a) !== servingVariantKey(b)
  );
}

export function groupEquivalentVariants<
  T extends FoodVariantDetail & ServingIdentity = FoodVariantDetail,
>(variants: T[] | undefined): VariantGroup<T>[] {
  const groups: VariantGroup<T>[] = [];
  for (const variant of variants ?? []) {
    const match = groups.find(
      (g) =>
        nutritionMatches(g.base, variant) &&
        !separateNamedPortion(g.base, variant) &&
        !hasConflictingMetricServingContext(g.base, variant)
    );
    if (match) {
      // Prefer a context-rich persisted serving over its matching legacy row so
      // variants such as package (200 g) and package (400 g) remain separate
      // visible options even when the undecorated package row was loaded first.
      const shouldPromoteMetricContext =
        !hasDistinctMetricServingContext(match.base) &&
        hasDistinctMetricServingContext(variant) &&
        baseServingVariantKey(match.base) === baseServingVariantKey(variant);

      // Also promote a non-reference variant when a reference serving
      // (100g/100ml) was matched first — the picker option should carry the
      // user-friendly name (e.g. "piece") with the metric equivalent inline,
      // not the other way around. Without this swap, the reference variant
      // becomes the lone base option and the selected non-reference variant
      // is pushed into a fallback, producing a duplicate "gram entry" in the
      // picker alongside the correct serving.
      if (
        shouldPromoteMetricContext ||
        (isReferenceServing(match.base.serving_size, match.base.serving_unit) &&
          !isReferenceServing(variant.serving_size, variant.serving_unit))
      ) {
        match.equivalents.push(toEquivalentUnit(match.base));
        match.base = variant;
      } else {
        match.equivalents.push(toEquivalentUnit(variant));
      }
    } else {
      // Fallback: the same persisted serving identity with different nutrition
      // (for example provider rounding) is still one picker option.
      const sizeMatch = groups.find(
        (g) =>
          !separateNamedPortion(g.base, variant) &&
          isSameVariant(g.base, variant)
      );
      if (sizeMatch) {
        const shouldPromoteMetricContext =
          !hasDistinctMetricServingContext(sizeMatch.base) &&
          hasDistinctMetricServingContext(variant) &&
          baseServingVariantKey(sizeMatch.base) ===
            baseServingVariantKey(variant);
        if (shouldPromoteMetricContext) {
          sizeMatch.equivalents.push(toEquivalentUnit(sizeMatch.base));
          sizeMatch.base = variant;
        } else {
          sizeMatch.equivalents.push(toEquivalentUnit(variant));
        }
      } else {
        groups.push({ base: variant, equivalents: [] });
      }
    }
  }
  return groups;
}

function separateNamedPortion(a: ServingIdentity, b: ServingIdentity): boolean {
  const namedA = parseNamedFoodPortion(a.serving_unit ?? '');
  const namedB = parseNamedFoodPortion(b.serving_unit ?? '');
  if (namedA && namedB) {
    return (
      a.serving_size !== b.serving_size ||
      namedA.amount !== namedB.amount ||
      namedA.unit !== namedB.unit ||
      namedA.name.replace(/\s+/g, ' ').toLowerCase() !==
        namedB.name.replace(/\s+/g, ' ').toLowerCase()
    );
  }
  return Boolean(
    (namedA || namedB) && servingVariantKey(a) !== servingVariantKey(b)
  );
}

type DesiredSiblingRow = Partial<FoodVariantDetail> & { id?: string };

export interface DiffSiblingRowsResult {
  creates: DesiredSiblingRow[];
  updates: (DesiredSiblingRow & { id: string })[];
  deletes: string[];
}

function rowsEqual(
  current: Partial<FoodUnitVariant>,
  desired: Partial<FoodUnitVariant>
): boolean {
  if (coerceNumber(current.serving_size) !== coerceNumber(desired.serving_size))
    return false;
  if ((current.serving_unit ?? '') !== (desired.serving_unit ?? ''))
    return false;
  if ((current.glycemic_index ?? '') !== (desired.glycemic_index ?? ''))
    return false;
  // Unknown (null) and 0 are different facts: the Nutri-Score is withheld
  // until sugars and sodium are known, so filling a blank with 0 must save.
  const knownChanged = FOOD_VARIANT_NUTRIENT_FIELDS.some(
    (field) => (current[field] == null) !== (desired[field] == null)
  );
  return !knownChanged && nutritionMatches(current, desired);
}

// The unit grouping rules treat text as zero. For diary choices, "trace"
// must match literally, while "3" and 3 describe the same amount.
function comparableAmount(value: string | number) {
  if (typeof value !== 'string' || !value.trim()) return value;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : value;
}

/** Only collapse the diary and library choices if they carry the same data.
 * Grouping equivalent units treats a missing custom nutrient as zero, and
 * water is outside the fields used to group units.
 */
export function sameServingAndNutrition(
  current: FoodUnitVariant,
  logged: FoodUnitVariant
): boolean {
  if (!rowsEqual(current, logged)) return false;
  if ((current.water_ml ?? null) !== (logged.water_ml ?? null)) return false;
  const currentValues = current.custom_nutrients ?? {};
  const loggedValues = logged.custom_nutrients ?? {};
  const keys = Object.keys(currentValues);
  return (
    keys.length === Object.keys(loggedValues).length &&
    keys.every(
      (key) =>
        Object.hasOwn(loggedValues, key) &&
        comparableAmount(currentValues[key]) ===
          comparableAmount(loggedValues[key])
    )
  );
}

export function diffSiblingRows(
  current: FoodVariantDetail[],
  desired: DesiredSiblingRow[]
): DiffSiblingRowsResult {
  const currentById = new Map<string, FoodVariantDetail>();
  for (const row of current) {
    currentById.set(row.id, row);
  }

  const creates: DesiredSiblingRow[] = [];
  const updates: (DesiredSiblingRow & { id: string })[] = [];
  const desiredIds = new Set<string>();

  for (const row of desired) {
    if (!row.id) {
      creates.push(row);
      continue;
    }
    desiredIds.add(row.id);
    const currentRow = currentById.get(row.id);
    if (!currentRow) {
      creates.push(row);
      continue;
    }
    if (rowsEqual(currentRow, row)) continue;
    updates.push(row as DesiredSiblingRow & { id: string });
  }

  const deletes = current
    .filter((row) => !desiredIds.has(row.id))
    .map((row) => row.id);

  return { creates, updates, deletes };
}

export function applyDisplayValuesToFoodInfo(
  item: FoodInfoItem,
  displayValues: FoodDisplayValues,
  variantId?: string
): FoodInfoItem {
  return {
    ...item,
    servingSize: displayValues.servingSize,
    servingUnit: displayValues.servingUnit,
    servingDescription: displayValues.servingDescription,
    calories: displayValues.calories,
    protein: displayValues.protein,
    carbs: displayValues.carbs,
    fat: displayValues.fat,
    fiber: displayValues.fiber,
    saturatedFat: displayValues.saturatedFat,
    sodium: displayValues.sodium,
    sugars: displayValues.sugars,
    transFat: displayValues.transFat,
    potassium: displayValues.potassium,
    calcium: displayValues.calcium,
    iron: displayValues.iron,
    caffeineMg: displayValues.caffeineMg,
    waterMl: displayValues.waterMl,
    alcoholG: displayValues.alcoholG,
    addedSugars: displayValues.addedSugars,
    cholesterol: displayValues.cholesterol,
    vitaminA: displayValues.vitaminA,
    vitaminC: displayValues.vitaminC,
    variantId,
  };
}

/**
 * Steps a serving quantity by half-serving increments. An off-grid value snaps
 * to the nearest boundary in the tap direction (so odd typed values land back
 * on the grid); an on-grid value steps by one increment. Never drops below one
 * increment.
 */
export function nextQuantity(
  quantity: number,
  delta: number,
  step: number
): number {
  const increment = step * 0.5 || 1;
  const boundary =
    delta > 0
      ? Math.ceil(quantity / increment) * increment
      : Math.floor(quantity / increment) * increment;
  const next = boundary !== quantity ? boundary : quantity + delta * increment;
  return Math.max(increment, next);
}
