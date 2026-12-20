import {
  findCloseFoodMatches,
  findFoodByExactName,
  findFoodsByExactName,
  formatCloseMatches,
  NAME_RESOLUTION_WINDOW,
} from './foodNameResolution.js';
import { tool } from 'ai';
import { z } from 'zod';
import {
  addDays,
  computeFoodHealthScore,
  getConversionFactor,
  prefillEntryTime,
  roundMealServingValue,
  toDisplayCarbs,
  todayInZone,
  type CarbDisplayBasis,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import { ValidationError } from '../../utils/errors.js';
import foodCoreService from '../../services/foodCoreService.js';
import foodEntryService from '../../services/foodEntryService.js';
import mealService from '../../services/mealService.js';
import preferenceService from '../../services/preferenceService.js';
import measurementService from '../../services/measurementService.js';
import foodRepository from '../../models/foodRepository.js';
import foodEntryMealRepository from '../../models/foodEntryMealRepository.js';
import mealTypeRepository from '../../models/mealType.js';
import measurementRepository from '../../models/measurementRepository.js';
import reportRepository from '../../models/reportRepository.js';
import {
  resolveFoodProviderOrder,
  lookupFoodFromProviders,
  pickBestVariant,
  IMPLAUSIBLE_SERVING_UNITS,
  type ProviderFoodItem,
  type ProviderFoodVariant,
  type ProviderLookupResult,
} from '../../services/foodProviderLookupService.js';
import { PARTIAL_SERVING_DATA } from '../../utils/foodRanking.js';
import { hasCoreNutrition } from '../../integrations/foodProviders/per100gMapper.js';
import { fetchProviderFoodDetails } from '../../services/foodProviderDetailService.js';
import {
  resolveFoodPortion,
  validateNutritionReference,
  nutrientNumber,
  normalizePortionUnit,
  type PortionVariant,
} from '../../utils/foodPortionResolver.js';
import { ERRORS, formatZodError, toolError } from './errors.js';
import {
  compactRecord,
  dayString,
  formatConfirmation,
  formatJsonResult,
  formatList,
  formatServing,
  roundEnergy,
  roundNutrient,
} from './formatting.js';
import {
  normalizePagination,
  buildPaginatedResult,
  type PaginatedResult,
} from './pagination.js';
import { convertEnergy } from './unitConversion.js';
import { truncateNote } from './truncation.js';
import {
  manageFoodSchema,
  manageFoodInput,
  mealIngredientItemSchema,
  type ManageFoodInput,
  type MealIngredientInput,
  FOOD_USAGE_WINDOW_DAYS,
  foodSearchSortSchema,
  usedOnlySchema,
} from './schemas/food.js';
import type { FoodUsageSort } from '../../models/food.js';
import { MergeFoodsError } from '../../models/foodMerge.js';
import type { DuplicateFoodRow } from '../../models/foodMerge.js';
import {
  MAX_TOOL_DATE_RANGE_DAYS,
  optionalDateSchema,
  toolDateRangeError,
  uuidSchema,
} from './schemas/common.js';
import { normalizeActionArgs, normalizeDayKeywords } from './dates.js';
import {
  normalizeServingUnit,
  scaleNutritionForConsumedAmount,
} from '../../utils/foodUtils.js';
import { actorUserIdFor } from '../../db/poolManager.js';

const VALID_ACTIONS = [
  'search_food',
  'lookup_food_nutrition',
  'list_meal_types',
  'log_food',
  'log_external_food',
  'create_food',
  'search_meal',
  'log_meal',
  'create_meal',
  'list_diary',
  'delete_entry',
  'delete_food',
  'update_entry',
  'set_food_barcode',
  'update_food',
  'update_food_variant',
  'copy_from_yesterday',
  'save_as_meal_template',
  'log_water',
  'get_nutritional_summary',
  'get_water_history',
  'list_frequent_foods',
  'find_duplicate_foods',
  'merge_foods',
];

// Quick Add only skips *saving* a new food. Actions that log a food already in
// the user's list (log_food always, log_external_food on an internal match)
// accept the flag but must never flip the existing row hidden — that would take
// away a food the user relies on. They say so instead of silently ignoring it.
const QUICK_ADD_NOT_APPLIED =
  ' Quick Add was not applied because this food is already in your food list.';

// Units where an omitted create_food quantity defaults to 1 instead of 100.
const COUNT_BASED_UNITS = [
  'serving',
  'piece',
  'slice',
  'portion',
  'unit',
  'can',
  'bottle',
  'item',
  'pack',
  'packet',
  'scoop',
  'bar',
];

// One detail read while the chat waits on a lookup; the OpenFoodFacts default
// (10 s) is for user-initiated requests.
const SERVING_RETRY_MS = 4_000;

// Not every provider client takes an abort signal (FatSecret does not), so the
// chat stops waiting at the deadline even when the request itself runs on.
function withinServingRetry<T>(work: Promise<T | null>): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SERVING_RETRY_MS);
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

// Optional inputs and nullable DB columns are treated alike: absent.
function isSet<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

// Serving units that signal a data-entry error rather than a real food
// serving (a food portion measured in milli/microgram is almost always
// mislabeled branded data). Variants using them are demoted when picking the
// one to show/log.

// Picks the variant to surface for an external provider match. Providers
// (USDA especially) sometimes mark a nonsensical variant as default — e.g. a
// "28 mg" serving on a branded item — so prefer a variant with a plausible
// serving unit and positive size, keeping the provider's default only as a
// tiebreak within the sane set.

// Re-ranks external provider matches so generic/whole foods win over branded
// products. Providers return branded items ("EGG (SNICKERS)", "BANANA
// (BETTER'N PEANUT BUTTER)") ahead of the plain whole food a user almost
// always means, and small models just take the first result. Stable within
// each tier so the provider's own relevance order is otherwise preserved.
// Provider nutrition values arrive as strings or numbers; absent/blank/NaN
// all normalize to null so createFood stores them as empty, not 0.
function toNutrientNumber(value: unknown): number | null {
  return nutrientNumber(value);
}

// Placeholder values for corrective retry examples (see
// formatActionParseError). Date-like fields resolve to today at call time.
const FIELD_EXAMPLE_VALUES: Record<string, unknown> = {
  food_name: 'banana',
  meal_type: 'breakfast',
  quantity: 1,
  unit: 'serving',
  amount_ml: 250,
  calories: 100,
  protein: 1,
  carbs: 20,
  fat: 0.5,
  search_type: 'broad',
  meal_name: 'My Meal',
  entry_type: 'food_entry',
  entry_id: '<entry UUID from list_diary>',
  food_id: '<internal food UUID>',
  meal_id: '<meal UUID from search_meal>',
  ingredients: [{ food_id: '<internal food UUID>', quantity: 100, unit: 'g' }],
  total_servings: 1,
};

function unionOptionForAction(action: string) {
  return manageFoodSchema.options.find(
    (o) => o.shape.action.safeParse(action).success
  );
}

// Renders a failed per-action parse as a corrective error: the field problems
// plus a complete retry example built from the model's own valid args and
// placeholders for missing required fields. Small local models recover from a
// copyable example far more often than from a bare Zod trace.
function formatActionParseError(
  action: string,
  error: z.ZodError,
  args: Record<string, unknown>,
  tz: string
): string {
  const option = unionOptionForAction(action);
  if (!option) {
    return ERRORS.INVALID_ACTION(action, VALID_ACTIONS);
  }
  const example: Record<string, unknown> = { action };
  for (const [key, fieldSchema] of Object.entries(option.shape)) {
    if (key === 'action') continue;
    const schema = fieldSchema as z.ZodType;
    const provided = args[key];
    if (provided !== undefined && schema.safeParse(provided).success) {
      example[key] = provided;
    } else if (!schema.safeParse(undefined).success) {
      // Required and missing/invalid: fill with a placeholder.
      example[key] = key.includes('date')
        ? todayInZone(tz)
        : (FIELD_EXAMPLE_VALUES[key] ?? `<${key}>`);
    }
  }
  const issues = error.issues
    .map((i) =>
      i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message
    )
    .join('; ');
  return ERRORS.VALIDATION(
    `${action} call was invalid — ${issues}. Retry sparky_manage_food with all required fields, for example: ${JSON.stringify(example)}`
  );
}

function normalizeFoodUnit(unit: unknown): string {
  const normalized = String(unit ?? '')
    .trim()
    .toLowerCase();
  const aliases: Record<string, string> = {
    gram: 'g',
    grams: 'g',
    gr: 'g',
    milliliter: 'ml',
    milliliters: 'ml',
    millilitre: 'ml',
    millilitres: 'ml',
    liter: 'l',
    liters: 'l',
    litre: 'l',
    litres: 'l',
    serving: 'serving',
    servings: 'serving',
    piece: 'piece',
    pieces: 'piece',
    slice: 'slice',
    slices: 'slice',
    portion: 'portion',
    portions: 'portion',
    unit: 'unit',
    units: 'unit',
    can: 'can',
    cans: 'can',
    bottle: 'bottle',
    bottles: 'bottle',
    item: 'item',
    items: 'item',
    pack: 'pack',
    packs: 'pack',
    cup: 'cup',
    cups: 'cup',
    tablespoon: 'tbsp',
    tablespoons: 'tbsp',
    teaspoon: 'tsp',
    teaspoons: 'tsp',
  };
  return aliases[normalized] ?? normalized;
}

// A numeric prefix in a stored unit (for example "100 g") historically
// overloaded the unit with a reference serving. It cannot tell us whether a
// quantity is grams or a number of portions, so MCP must not reinterpret it.
function isAmbiguousLegacyFoodUnit(unit: unknown): boolean {
  return /^\s*\d+(?:\.\d+)?\s+\S/.test(String(unit ?? ''));
}

function formatConsumedNutrition(
  quantity: number,
  servingSize: number | string | null | undefined,
  nutrients: {
    calories?: number | string | null;
    protein?: number | string | null;
    carbs?: number | string | null;
    fat?: number | string | null;
  }
): string {
  const scaled = scaleNutritionForConsumedAmount(
    quantity,
    servingSize,
    nutrients
  );
  const present = (
    name: 'calories' | 'protein' | 'carbs' | 'fat',
    unit = ''
  ) => {
    const value = scaled[name];
    if (typeof value !== 'number') return 'unknown';
    return `${name === 'calories' ? roundEnergy(value) : roundNutrient(value)}${unit}`;
  };
  return `Consumed: ${present('calories')} kcal | P ${present('protein', 'g')} | C ${present('carbs', 'g')} | F ${present('fat', 'g')}.`;
}

async function resolveFoodLogVariantAndQuantity(args: {
  userId: string;
  foodId: string;
  variantId?: string;
  foodRow?: {
    name?: string;
    default_variant?: PortionVariant | null;
    variants?: PortionVariant[];
  };
  quantity: number;
  unit?: string;
}) {
  let explicitVariant: PortionVariant | undefined;
  if (args.variantId) {
    explicitVariant = await foodRepository.getFoodVariantById(
      args.variantId,
      args.userId
    );
    if (
      !explicitVariant ||
      (explicitVariant.food_id && explicitVariant.food_id !== args.foodId)
    ) {
      return {
        ok: false as const,
        message: 'The selected variant does not belong to this food.',
      };
    }
  }

  const food =
    args.foodRow ??
    (await foodRepository.getFoodById(args.foodId, args.userId));
  const defaultVariant =
    food?.default_variant ??
    food?.variants?.find((variant: PortionVariant) => variant.is_default) ??
    food?.variants?.[0];
  const variantsFromDb = await foodRepository.getFoodVariantsByFoodId(
    args.foodId,
    args.userId
  );
  const candidates: PortionVariant[] = [
    explicitVariant,
    defaultVariant,
    ...(food?.variants ?? []),
    ...(Array.isArray(variantsFromDb) ? variantsFromDb : []),
  ].filter((v): v is PortionVariant => Boolean(v));

  const requestedUnit = args.unit;
  if (requestedUnit && isAmbiguousLegacyFoodUnit(requestedUnit)) {
    return {
      ok: false as const,
      message: `Unit "${requestedUnit}" is ambiguous because it includes a reference serving size. Use a consumed unit such as {"quantity":75,"unit":"g"}, or an explicit serving count such as {"quantity":0.75,"unit":"serving"}.`,
    };
  }

  const resolved = resolveFoodPortion({
    quantity: args.quantity,
    unit: requestedUnit,
    variants: candidates,
    preferredVariant: defaultVariant,
    explicitVariant,
  });
  if (!resolved.ok) return resolved;
  if (!resolved.variant.id) {
    return {
      ok: false as const,
      message: 'The resolved portion has no saved variant ID.',
    };
  }
  return {
    ...resolved,
    variantId: resolved.variant.id,
  };
}

const MAX_MEAL_INGREDIENTS = 100;

type MealMacroKey = 'calories' | 'protein' | 'carbs' | 'fat';
const MEAL_MACRO_KEYS: readonly MealMacroKey[] = [
  'calories',
  'protein',
  'carbs',
  'fat',
];

interface MealMacroTotals {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  hasValue: Record<MealMacroKey, boolean>;
  incomplete: Record<MealMacroKey, boolean>;
}

const MEAL_SNAPSHOT_NUMERIC_KEYS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'added_sugars',
] as const;

interface ChildMealFoodRow {
  item_type?: string | null;
  child_meal_id?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
  serving_size?: number | string | null;
  serving_unit?: string | null;
  child_meal_serving_size?: number | string | null;
  calories?: number | string | null;
  protein?: number | string | null;
  carbs?: number | string | null;
  fat?: number | string | null;
  custom_nutrients?: Record<string, unknown> | null;
  [key: string]: unknown;
}

interface MealTemplateRef {
  id: string;
  name?: unknown;
  serving_size?: unknown;
  serving_unit?: unknown;
  total_servings?: unknown;
  foods?: unknown[] | null;
}

interface ResolvedChildMeal extends MealTemplateRef {
  name?: string | null;
  serving_size?: number | string | null;
  serving_unit?: string | null;
  total_servings?: number | string | null;
  foods?: ChildMealFoodRow[] | null;
}

interface ResolvedFoodRow {
  id: string;
  name?: string;
  default_variant?: PortionVariant | null;
  variants?: PortionVariant[];
}

function createMealMacroTotals(): MealMacroTotals {
  return {
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    hasValue: { calories: false, protein: false, carbs: false, fat: false },
    incomplete: { calories: false, protein: false, carbs: false, fat: false },
  };
}

type ResolvedMealFood = {
  item_type: 'food' | 'meal';
  food_id?: string;
  child_meal_id?: string;
  variant_id?: string;
  quantity: number;
  unit: string;
  [key: string]: unknown;
};

function addMacroTotals(
  totals: MealMacroTotals,
  scaled: Record<string, number | null>
): void {
  for (const key of MEAL_MACRO_KEYS) {
    const val = scaled[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      totals[key] += val;
      totals.hasValue[key] = true;
    } else {
      totals.incomplete[key] = true;
    }
  }
}

function copyVariantNutritionSnapshot(
  variant: Record<string, unknown>
): Record<string, unknown> {
  return {
    serving_size: (variant.serving_size as number | string | null) ?? null,
    serving_unit: (variant.serving_unit as string | null) ?? null,
    calories: (variant.calories as number | string | null) ?? null,
    protein: (variant.protein as number | string | null) ?? null,
    carbs: (variant.carbs as number | string | null) ?? null,
    fat: (variant.fat as number | string | null) ?? null,
    saturated_fat: (variant.saturated_fat as number | string | null) ?? null,
    polyunsaturated_fat:
      (variant.polyunsaturated_fat as number | string | null) ?? null,
    monounsaturated_fat:
      (variant.monounsaturated_fat as number | string | null) ?? null,
    trans_fat: (variant.trans_fat as number | string | null) ?? null,
    cholesterol: (variant.cholesterol as number | string | null) ?? null,
    sodium: (variant.sodium as number | string | null) ?? null,
    potassium: (variant.potassium as number | string | null) ?? null,
    dietary_fiber: (variant.dietary_fiber as number | string | null) ?? null,
    sugars: (variant.sugars as number | string | null) ?? null,
    vitamin_a: (variant.vitamin_a as number | string | null) ?? null,
    vitamin_c: (variant.vitamin_c as number | string | null) ?? null,
    calcium: (variant.calcium as number | string | null) ?? null,
    iron: (variant.iron as number | string | null) ?? null,
    caffeine_mg: (variant.caffeine_mg as number | string | null) ?? null,
    water_ml: (variant.water_ml as number | string | null) ?? null,
    alcohol_g: (variant.alcohol_g as number | string | null) ?? null,
    added_sugars: (variant.added_sugars as number | string | null) ?? null,
    glycemic_index: (variant.glycemic_index as string | null) ?? null,
    custom_nutrients:
      (variant.custom_nutrients as Record<string, unknown> | null) ?? null,
  };
}

function stripNullKeysFromRecord(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val !== null) out[key] = val;
  }
  return out;
}

function parseMealIngredients(
  raw: unknown
):
  | { ok: true; ingredients: MealIngredientInput[] }
  | { ok: false; error: string } {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        error: ERRORS.VALIDATION('Invalid JSON format for ingredients.'),
      };
    }
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      error: ERRORS.VALIDATION(
        'ingredients must be an array of ingredient objects.'
      ),
    };
  }
  if (parsed.length === 0) {
    return {
      ok: false,
      error: ERRORS.VALIDATION('ingredients must contain at least one item.'),
    };
  }
  if (parsed.length > MAX_MEAL_INGREDIENTS) {
    return {
      ok: false,
      error: ERRORS.VALIDATION(
        `ingredients cannot exceed ${MAX_MEAL_INGREDIENTS} items.`
      ),
    };
  }

  // Strip null-valued optional keys so stringified JSON from small models
  // (e.g. {"food_name":"Eggs","food_id":null,"quantity":2}) matches native arrays.
  const cleaned = parsed.map(stripNullKeysFromRecord);
  const result = z.array(mealIngredientItemSchema).safeParse(cleaned);
  if (!result.success) {
    return { ok: false, error: formatZodError(result.error) };
  }

  const errors: string[] = [];
  result.data.forEach((item, i) => {
    const idx = i + 1;
    const hasChild = Boolean(item.child_meal_id);
    const hasFood = Boolean(item.food_id || item.food_name);
    if (hasChild && (hasFood || item.variant_id)) {
      errors.push(
        `Ingredient #${idx}: cannot combine child_meal_id with food_id, food_name, or variant_id.`
      );
    } else if (!hasChild && !hasFood) {
      errors.push(
        `Ingredient #${idx}: provide food_id, food_name, or child_meal_id.`
      );
    }
  });
  if (errors.length > 0) {
    return { ok: false, error: ERRORS.VALIDATION(errors.join('\n')) };
  }
  return { ok: true, ingredients: result.data };
}

function formatMealServingsSummary(
  totalServings: number,
  servingSize: number,
  servingUnit: string
): string {
  const label = totalServings === 1 ? 'serving' : 'servings';
  if (servingUnit === 'serving') {
    return `${totalServings} ${label}`;
  }
  const totalAmount = roundMealServingValue(servingSize * totalServings);
  return `${totalServings} ${label} of ${servingSize} ${servingUnit}, total ${totalAmount} ${servingUnit}`;
}

function formatPerServingMacros(
  totals: MealMacroTotals,
  totalServings: number
): string | null {
  if (totalServings <= 0) return null;
  const isComplete = (key: MealMacroKey) =>
    totals.hasValue[key] && !totals.incomplete[key];
  if (!MEAL_MACRO_KEYS.some(isComplete)) return null;
  const present = (key: MealMacroKey, unit = '') => {
    if (!isComplete(key)) return 'unknown';
    const perServing = totals[key] / totalServings;
    return `${key === 'calories' ? roundEnergy(perServing) : roundNutrient(perServing)}${unit}`;
  };
  return `Per serving: ${present('calories')} kcal | P ${present('protein', 'g')} | C ${present('carbs', 'g')} | F ${present('fat', 'g')}.`;
}

function resolveMealLogPortion(
  meal: MealTemplateRef | undefined,
  quantity: number,
  requestedUnitRaw: string
):
  | { ok: true; quantity: number; unit: string; entryTotalServings?: number }
  | { ok: false; error: string } {
  const templateServingUnit =
    typeof meal?.serving_unit === 'string' && meal.serving_unit.trim() !== ''
      ? meal.serving_unit
      : 'serving';
  const templateUnitNorm = normalizePortionUnit(templateServingUnit);
  const parsedServingSize = Number(meal?.serving_size);
  const templateServingSize =
    Number.isFinite(parsedServingSize) && parsedServingSize > 0
      ? parsedServingSize
      : 1;
  const parsedTotalServings = Number(meal?.total_servings);
  const entryTotalServings =
    Number.isFinite(parsedTotalServings) && parsedTotalServings > 0
      ? templateUnitNorm === 'serving'
        ? parsedTotalServings
        : templateServingSize * parsedTotalServings
      : undefined;
  const requestedUnitNorm = normalizePortionUnit(requestedUnitRaw);

  let resolvedQuantity: number;
  let resolvedUnit: string;

  if (requestedUnitNorm === 'serving') {
    if (templateUnitNorm !== 'serving') {
      resolvedQuantity = roundMealServingValue(quantity * templateServingSize);
      resolvedUnit = templateServingUnit;
    } else {
      resolvedQuantity = quantity;
      resolvedUnit = 'serving';
    }
  } else if (requestedUnitNorm === templateUnitNorm) {
    resolvedQuantity = quantity;
    resolvedUnit = templateServingUnit;
  } else {
    const factor = getConversionFactor(templateUnitNorm, requestedUnitNorm);
    if (factor === null) {
      const mealName = typeof meal?.name === 'string' ? meal.name : '';
      const allowedUnits =
        templateUnitNorm === 'serving'
          ? '"serving"'
          : `"serving" or "${templateServingUnit}"`;
      return {
        ok: false,
        error: ERRORS.VALIDATION(
          `Unit "${requestedUnitRaw}" is incompatible with meal "${mealName}" serving unit "${templateServingUnit}". Use ${allowedUnits}.`
        ),
      };
    }
    resolvedQuantity = roundMealServingValue(quantity * factor);
    resolvedUnit = templateServingUnit;
  }

  if (resolvedQuantity <= 0) {
    return {
      ok: false,
      error: ERRORS.VALIDATION(
        `Quantity rounds to zero in unit "${resolvedUnit}". Use a larger amount.`
      ),
    };
  }

  return {
    ok: true,
    quantity: resolvedQuantity,
    unit: resolvedUnit,
    entryTotalServings,
  };
}

async function resolveChildMealIngredient(
  userId: string,
  idx: number,
  item: MealIngredientInput,
  totals: MealMacroTotals
): Promise<
  { ok: true; food: ResolvedMealFood } | { ok: false; error: string }
> {
  const childMealId = item.child_meal_id!;
  if (!uuidSchema.safeParse(childMealId).success) {
    return {
      ok: false,
      error: `Ingredient #${idx}: child_meal_id "${childMealId}" is not a valid meal UUID.`,
    };
  }
  let child: ResolvedChildMeal;
  try {
    child = await mealService.getMealById(userId, childMealId);
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      return {
        ok: false,
        error: `Ingredient #${idx}: Linked meal "${childMealId}" was not found or is not accessible.`,
      };
    }
    throw error;
  }

  const childServingUnit = String(child.serving_unit || 'serving');
  const childUnitNorm = normalizePortionUnit(childServingUnit);
  const requestedUnitRaw = item.unit ?? 'serving';
  const requestedUnitNorm = normalizePortionUnit(requestedUnitRaw);

  let storedQty: number;
  let storedUnit: string;
  let quantityInBaseUnit: number;

  if (requestedUnitNorm === 'serving') {
    quantityInBaseUnit =
      childUnitNorm !== 'serving'
        ? item.quantity * (Number(child.serving_size) || 1)
        : item.quantity;
    storedQty = roundMealServingValue(quantityInBaseUnit);
    storedUnit = childUnitNorm !== 'serving' ? childServingUnit : 'serving';
  } else if (requestedUnitNorm === childUnitNorm) {
    storedQty = roundMealServingValue(item.quantity);
    storedUnit = childServingUnit;
    quantityInBaseUnit = item.quantity;
  } else {
    const factor = getConversionFactor(childUnitNorm, requestedUnitNorm);
    if (factor === null) {
      return {
        ok: false,
        error: `Ingredient #${idx} ("${child.name}"): Unit "${requestedUnitRaw}" is incompatible with linked meal serving unit "${childServingUnit}". Use "serving" or "${childServingUnit}".`,
      };
    }
    storedQty = roundMealServingValue(item.quantity * factor);
    storedUnit = childServingUnit;
    quantityInBaseUnit = item.quantity * factor;
  }

  if (storedQty <= 0) {
    return {
      ok: false,
      error: `Ingredient #${idx} ("${child.name ?? childMealId}"): quantity rounds to zero in the stored unit. Use a larger amount.`,
    };
  }

  const childYield =
    (Number(child.serving_size) || 1) * (Number(child.total_servings) || 1);
  const childScale = childYield > 0 ? quantityInBaseUnit / childYield : 0;
  const childRows = child.foods ?? [];
  const childRecipeTotals: Record<string, number> = {};
  const childRecipeKnown: Record<string, boolean> = {};
  for (const key of MEAL_SNAPSHOT_NUMERIC_KEYS) {
    childRecipeTotals[key] = 0;
    childRecipeKnown[key] = childRows.length > 0;
  }
  const childCustomNutrients: Record<string, number> = {};

  for (const row of childRows) {
    const isLinkedMealRow =
      row.item_type === 'meal' || Boolean(row.child_meal_id);
    const rowServingSize = Number(row.serving_size) || 1;
    const servingMultiplier = isLinkedMealRow
      ? Number(row.child_meal_serving_size) || 1
      : rowServingSize;
    const rowQty =
      normalizePortionUnit(row.unit ?? '') === 'serving' &&
      row.serving_unit &&
      normalizePortionUnit(row.serving_unit) !== 'serving'
        ? (Number(row.quantity) || 0) * servingMultiplier
        : Number(row.quantity) || 0;
    const rowScale = rowServingSize > 0 ? rowQty / rowServingSize : 0;
    for (const key of MEAL_SNAPSHOT_NUMERIC_KEYS) {
      const rawVal = row[key];
      const numericVal = Number(rawVal);
      if (
        rawVal !== null &&
        rawVal !== undefined &&
        rawVal !== '' &&
        Number.isFinite(numericVal)
      ) {
        childRecipeTotals[key] += numericVal * rowScale;
      } else {
        childRecipeKnown[key] = false;
      }
    }
    if (
      row.custom_nutrients &&
      typeof row.custom_nutrients === 'object' &&
      !Array.isArray(row.custom_nutrients)
    ) {
      for (const [name, value] of Object.entries(row.custom_nutrients)) {
        const numericVal = Number(value);
        if (Number.isFinite(numericVal)) {
          childCustomNutrients[name] =
            (childCustomNutrients[name] || 0) + numericVal * rowScale;
        }
      }
    }
    addMacroTotals(
      totals,
      scaleNutritionForConsumedAmount(rowQty * childScale, rowServingSize, {
        calories: row.calories,
        protein: row.protein,
        carbs: row.carbs,
        fat: row.fat,
      })
    );
  }

  const childSnapshot: Record<string, unknown> = {
    serving_size: childYield,
    serving_unit: childServingUnit,
    glycemic_index: null,
    custom_nutrients:
      Object.keys(childCustomNutrients).length > 0
        ? childCustomNutrients
        : null,
  };
  for (const key of MEAL_SNAPSHOT_NUMERIC_KEYS) {
    childSnapshot[key] = childRecipeKnown[key] ? childRecipeTotals[key] : null;
  }

  return {
    ok: true,
    food: {
      item_type: 'meal',
      child_meal_id: childMealId,
      quantity: storedQty,
      unit: storedUnit,
      ...childSnapshot,
    },
  };
}

async function resolveFoodIngredient(
  userId: string,
  idx: number,
  item: MealIngredientInput,
  totals: MealMacroTotals
): Promise<
  { ok: true; food: ResolvedMealFood } | { ok: false; error: string }
> {
  if (item.variant_id && !uuidSchema.safeParse(item.variant_id).success) {
    return {
      ok: false,
      error: `Ingredient #${idx}: variant_id "${item.variant_id}" is not a valid UUID.`,
    };
  }

  let foodId = item.food_id;
  let foodRow: ResolvedFoodRow | null | undefined;
  if (foodId) {
    if (!uuidSchema.safeParse(foodId).success) {
      return {
        ok: false,
        error: `Ingredient #${idx}: food_id "${foodId}" is not an internal food UUID — External IDs from lookup_food_nutrition cannot be used directly. Search saved foods with search_food or save the food first.`,
      };
    }
    foodRow = await foodRepository.getFoodById(foodId, userId);
    if (!foodRow) {
      return {
        ok: false,
        error: `Ingredient #${idx}: Food with ID "${foodId}" was not found or is not accessible.`,
      };
    }
  } else if (item.food_name) {
    foodRow = await findFoodByExactName(userId, item.food_name);
    if (!foodRow) {
      const close = await findCloseFoodMatches(userId, item.food_name);
      return {
        ok: false,
        error:
          close.length > 0
            ? `Ingredient #${idx}: No food is named exactly "${item.food_name}". Close matches:\n${formatCloseMatches(close)}`
            : `Ingredient #${idx}: Food "${item.food_name}" not found in the database. Call lookup_food_nutrition or create_food first.`,
      };
    }
    foodId = foodRow.id;
  }

  if (!foodId) {
    return {
      ok: false,
      error: `Ingredient #${idx}: Food ID could not be resolved.`,
    };
  }

  const resolved = await resolveFoodLogVariantAndQuantity({
    userId,
    foodId,
    variantId: item.variant_id,
    foodRow: foodRow ?? undefined,
    quantity: item.quantity,
    unit: item.unit,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      error: `Ingredient #${idx} ("${foodRow?.name ?? foodId}"): ${resolved.message}`,
    };
  }

  const storedQty = roundMealServingValue(resolved.quantity);
  if (storedQty <= 0) {
    return {
      ok: false,
      error: `Ingredient #${idx} ("${foodRow?.name ?? foodId}"): quantity rounds to zero in the stored unit. Use a larger amount.`,
    };
  }
  addMacroTotals(
    totals,
    scaleNutritionForConsumedAmount(storedQty, resolved.variant.serving_size, {
      calories: resolved.variant.calories,
      protein: resolved.variant.protein,
      carbs: resolved.variant.carbs,
      fat: resolved.variant.fat,
    })
  );

  return {
    ok: true,
    food: {
      item_type: 'food',
      food_id: foodId,
      variant_id: resolved.variantId,
      quantity: storedQty,
      unit: resolved.unit,
      ...copyVariantNutritionSnapshot(
        resolved.variant as Record<string, unknown>
      ),
    },
  };
}

async function resolveMealIngredients(
  userId: string,
  items: MealIngredientInput[]
): Promise<
  | { ok: true; foods: ResolvedMealFood[]; totals: MealMacroTotals }
  | { ok: false; error: string }
> {
  const foods: ResolvedMealFood[] = [];
  const errors: string[] = [];
  const totals = createMealMacroTotals();

  for (let i = 0; i < items.length; i++) {
    const idx = i + 1;
    const item = items[i];
    const resolved = item.child_meal_id
      ? await resolveChildMealIngredient(userId, idx, item, totals)
      : await resolveFoodIngredient(userId, idx, item, totals);
    if (resolved.ok) {
      foods.push(resolved.food);
    } else {
      errors.push(resolved.error);
    }
  }

  if (errors.length > 0) {
    return { ok: false, error: ERRORS.VALIDATION(errors.join('\n')) };
  }
  return { ok: true, foods, totals };
}

// MCP's date-range defaults: a single `date` overrides start/end; otherwise
// the range defaults to today (user timezone) / the start date.
function foodDateRange(
  query: {
    date?: string;
    start_date?: string;
    end_date?: string;
  },
  tz: string
): { startDate: string; endDate: string; error?: string } {
  const today = todayInZone(tz);
  const date = query.date || undefined;
  const startDate = date || query.start_date || today;
  const endDate = date || query.end_date || startDate;
  const error = toolDateRangeError(startDate, endDate, undefined, {
    allowDeferred: false,
  });
  return error ? { startDate, endDate, error } : { startDate, endDate };
}

// Water history has no required date in the MCP contract; bound the default
// to the last year ending today, and a start-only request to today.
function waterHistoryDateRange(
  query: { start_date?: string; end_date?: string },
  tz: string
): { startDate: string; endDate: string; error?: string } {
  const today = todayInZone(tz);
  const endDate = query.end_date || today;
  const startDate =
    query.start_date || addDays(endDate, -(MAX_TOOL_DATE_RANGE_DAYS - 1));
  const error = toolDateRangeError(startDate, endDate, undefined, {
    allowDeferred: false,
  });
  return error ? { startDate, endDate, error } : { startDate, endDate };
}

// The variant column set MCP's food search exposed; the server's
// default_variant JSON is projected down to it.
function projectVariant(foodId: string, v: Record<string, unknown>) {
  const result: Record<string, unknown> = {
    id: v.id,
    food_id: foodId,
    serving_size: v.serving_size,
    serving_unit: v.serving_unit,
    calories: v.calories,
    protein: v.protein,
    carbs: v.carbs,
    fat: v.fat,
  };

  const optionalFields = [
    'saturated_fat',
    'polyunsaturated_fat',
    'monounsaturated_fat',
    'trans_fat',
    'cholesterol',
    'sodium',
    'potassium',
    'dietary_fiber',
    'sugars',
    'vitamin_a',
    'vitamin_c',
    'calcium',
    'iron',
    'glycemic_index',
  ];

  for (const field of optionalFields) {
    const val = v[field];
    if (
      val !== undefined &&
      val !== null &&
      val !== 0 &&
      val !== '0' &&
      val !== 'None'
    ) {
      result[field] = val;
    }
  }

  // Estimates say so, so a model never quotes them as label values.
  if (v.source === 'ai_estimate') {
    result.source = 'ai_estimate';
    if (v.ai_confidence) result.ai_confidence = v.ai_confidence;
  }

  return result;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function projectFoodItem(row: any) {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand || undefined,
    variants: row.default_variant?.id
      ? [projectVariant(row.id, row.default_variant)]
      : [],
    // Present only on usage-aware searches: 0/null when not logged.
    ...(row.times_used !== undefined
      ? {
          times_used: Number(row.times_used) || 0,
          last_used: (row.last_used as string | null) ?? null,
        }
      : {}),
  };
}

// `user_id` is the authenticated caller on every row; never useful in output.
const CATALOG_FOOD_DROP = ['user_id'] as const;
const VARIANT_DROP = ['user_id'] as const;
// food_entries internal surrogate keys with no model use. `id` (for
// edit/delete), `food_id` (for food lookups / re-logging), and meal_type_id
// (for custom-meal round trips) are kept.
const DIARY_ENTRY_DROP = [
  'variant_id',
  'meal_plan_template_id',
  'food_entry_meal_id',
] as const;
// food_entry_meals (SELECT fem.*) audit/ownership/internal columns.
const DIARY_MEAL_DROP = [
  'user_id',
  'created_at',
  'updated_at',
  'created_by_user_id',
  'updated_by_user_id',
  'meal_template_id',
  'legacy_serving_unit_math',
  'entry_total_servings',
] as const;

interface ResolvedMealType {
  id: string;
  name: string;
  default_time: string | null;
}

async function resolveMealType(
  userId: string,
  mealTypeId?: string,
  mealType?: string
): Promise<ResolvedMealType | null> {
  if (mealTypeId) {
    const resolved = await mealTypeRepository.getMealTypeById(
      mealTypeId,
      userId
    );
    return resolved
      ? {
          id: resolved.id,
          name: resolved.name,
          default_time: resolved.default_time ?? null,
        }
      : null;
  }
  if (!mealType) {
    return null;
  }
  // For built-in meal types (by name), resolve to actual ID. The legacy
  // fallback must only match system defaults (user_id IS NULL): custom types
  // are selected exclusively via meal_type_id, and a custom type may share a
  // name with a system default (uniqueness is per (name, user_id)).
  const mealTypes = await mealTypeRepository.getAllMealTypes(userId);
  const normalizedName = mealType.trim().toLowerCase();
  const resolved = mealTypes.find(
    (type: {
      id: string;
      name: string;
      user_id: string | null;
      default_time?: string | null;
    }) =>
      type.user_id === null && type.name.trim().toLowerCase() === normalizedName
  );
  return resolved
    ? {
        id: resolved.id,
        name: resolved.name,
        default_time: resolved.default_time ?? null,
      }
    : null;
}

// Fills in a diary entry's time of day when the model didn't state one,
// mirroring the web/mobile prefill (shared prefillEntryTime): "now" in the
// user's timezone when logging for today, otherwise the meal's own default
// time, otherwise left unset. Without this, every chat-logged food landed
// with a NULL entry_time, which the caffeine kinetics estimate then had to
// guess at (falling back to the meal's default time or noon) instead of
// using the time the dose was actually taken.
function resolveEntryTime(
  explicit: string | undefined,
  mealType: ResolvedMealType,
  entryDate: string,
  tz: string
): string | undefined {
  if (explicit) return explicit;
  const prefilled = prefillEntryTime({
    defaultTime: mealType.default_time,
    isToday: entryDate === todayInZone(tz),
    tz,
  });
  return prefilled || undefined;
}

// Resolves a diary food entry from a food name the way log_food resolves
// foods: small local models reliably repeat a name they just read in the
// diary but cannot chain a list_diary call into extracting an entry UUID
// (see #2101 — they invent placeholder ids or fabricate success instead).
// Ambiguity is returned as data, not guessed at: the model gets the
// candidates with their ids and can retry with entry_id.
// The diary projection fields the resolver reads (see getFoodEntriesByDate's
// SELECT in models/foodEntry.ts — food_name is the entry's snapshot column).
interface DiaryEntryNameRow {
  id: string;
  food_name?: string | null;
  meal_type?: string | null;
  meal_type_id?: string | null;
  quantity?: number | string | null;
  unit?: string | null;
}

interface ResolveEntryByNameArgs {
  foodName: string;
  entryDate?: string;
  mealType?: string;
  mealTypeId?: string;
}

async function resolveFoodEntryByName(
  userId: string,
  tz: string,
  { foodName, entryDate, mealType, mealTypeId }: ResolveEntryByNameArgs,
  narrowByMealType: boolean
): Promise<{ ok: true; entryId: string } | { ok: false; message: string }> {
  const date = entryDate || todayInZone(tz);
  const rows: DiaryEntryNameRow[] = await foodEntryService.getFoodEntriesByDate(
    actorUserIdFor(userId),
    userId,
    date
  );
  const wanted = foodName.trim().toLowerCase();
  let matches = rows.filter(
    (row) => (row.food_name ?? '').trim().toLowerCase() === wanted
  );
  if (narrowByMealType && (mealTypeId || mealType)) {
    const resolvedMealType = await resolveMealType(
      userId,
      mealTypeId,
      mealType
    );
    if (!resolvedMealType) {
      return {
        ok: false,
        message: `Meal type "${mealTypeId ?? mealType}" was not found or is not available to this user.`,
      };
    }
    matches = matches.filter((row) => row.meal_type_id === resolvedMealType.id);
  }
  if (matches.length === 1) {
    return { ok: true, entryId: matches[0].id };
  }
  if (matches.length === 0) {
    const names = [...new Set(rows.map((row) => row.food_name ?? ''))]
      .filter(Boolean)
      .join(', ');
    return {
      ok: false,
      message: `No entry named "${foodName}" in the diary for ${date}.${names ? ` That day has: ${names}.` : ''} Use list_diary to inspect the day, then retry.`,
    };
  }
  const candidates = matches
    .map(
      (row) =>
        `- ${row.meal_type ?? 'unknown meal'}: ${row.quantity} ${row.unit} (ID: ${row.id})`
    )
    .join('\n');
  return {
    ok: false,
    message: `"${foodName}" matches ${matches.length} entries on ${date}:\n${candidates}\nRetry with the entry_id of the one you mean.`,
  };
}
// Full food_entries dumps (`SELECT fe.*`, used by recent-entries and food-usage)
// add audit/ownership columns on top of the diary projection's surrogate keys.
const FULL_ENTRY_DROP: readonly string[] = [
  ...DIARY_ENTRY_DROP,
  'user_id',
  'created_at',
  'updated_at',
  'created_by_user_id',
  'updated_by_user_id',
];

const NUTRIENT_FIELDS = [
  'calories',
  'protein',
  'carbs',
  'fat',
  'saturated_fat',
  'polyunsaturated_fat',
  'monounsaturated_fat',
  'trans_fat',
  'cholesterol',
  'sodium',
  'potassium',
  'dietary_fiber',
  'sugars',
  'vitamin_a',
  'vitamin_c',
  'calcium',
  'iron',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
  'added_sugars',
] as const;

// Stored food_entries nutrients describe serving_size × serving_unit. Scaled
// diary rows echo the main ones so a model can check them against the food.
const PER_SERVING_FIELDS = ['calories', 'protein', 'carbs', 'fat'] as const;

const DIARY_NUTRIENTS_NOTE =
  ' Nutrient fields are already scaled to the amount eaten when nutrients_basis is "consumed" (never multiply them by quantity again; per_serving has the stored values for serving_size serving_unit, omitted when they equal the scaled ones). With nutrients_basis "serving" the logged unit does not match serving_unit, so they are the stored values per serving_size serving_unit, not scaled.';

const hasValue = (value: unknown) =>
  value !== null && value !== undefined && value !== '';

/**
 * A diary row with its nutrients scaled to the amount eaten. `nutrients_basis`
 * says which amount the nutrient fields describe: "consumed" (scaled; the
 * stored serving values are under `per_serving`) or "serving" (the row's unit
 * differs from serving_unit, so the values are still per serving_size). Units
 * are not converted (kg vs g): the rest of the app stores quantity in
 * serving_unit, so a mismatch is old data and its values are left as stored.
 */
function projectFoodDiaryEntry(
  row: Record<string, unknown>,
  dropFields: readonly string[] = DIARY_ENTRY_DROP
): Record<string, unknown> {
  const compacted = compactRecord(row, dropFields);
  const hasCustomNutrients =
    !!row.custom_nutrients &&
    typeof row.custom_nutrients === 'object' &&
    !Array.isArray(row.custom_nutrients) &&
    Object.keys(row.custom_nutrients).length > 0;
  if (
    !hasCustomNutrients &&
    !NUTRIENT_FIELDS.some((field) => hasValue(row[field]))
  ) {
    return compacted;
  }
  compacted.nutrients_basis = 'serving';
  const quantity = Number(row.quantity);
  const storedUnit = typeof row.unit === 'string' ? row.unit : 'g';
  const isLegacyAmbiguous = isAmbiguousLegacyFoodUnit(storedUnit);
  const isServingCount = normalizeFoodUnit(storedUnit) === 'serving';
  const servingUnit =
    typeof row.serving_unit === 'string' ? row.serving_unit : null;
  const compatibleUnit =
    isServingCount ||
    (servingUnit !== null &&
      normalizeServingUnit(storedUnit) === normalizeServingUnit(servingUnit));

  const parsedServingSize = Number(row.serving_size);
  const hasValidServingSize =
    Number.isFinite(parsedServingSize) && parsedServingSize > 0;
  const effectiveServingSize = hasValidServingSize
    ? parsedServingSize
    : isServingCount
      ? 1
      : null;
  // A serving-denominated reference already counts servings: serving_size 4.5
  // with serving_unit "serving" means the stored nutrients cover 4.5 servings
  // (the shape the diary CSV import writes). Only a gram/ml reference needs the
  // serving count converted into the reference unit first.
  const servingSizeIsServingCount =
    servingUnit !== null && normalizeFoodUnit(servingUnit) === 'serving';
  const consumedQuantity =
    isServingCount && !servingSizeIsServingCount
      ? quantity * (hasValidServingSize ? parsedServingSize : 1)
      : quantity;

  if (
    !isLegacyAmbiguous &&
    compatibleUnit &&
    Number.isFinite(quantity) &&
    effectiveServingSize !== null
  ) {
    const multiplier = consumedQuantity / effectiveServingSize;
    compacted.nutrients_basis = 'consumed';
    // Only when it adds something: with no stored serving_size the reference
    // is implied, and with a multiplier of 1 the values are the same.
    if (hasValidServingSize && multiplier !== 1) {
      const perServing: Record<string, number> = {};
      for (const field of PER_SERVING_FIELDS) {
        const val = Number(row[field]);
        if (hasValue(row[field]) && Number.isFinite(val)) {
          perServing[field] = Number(val.toFixed(3));
        }
      }
      if (Object.keys(perServing).length > 0) {
        compacted.per_serving = perServing;
      }
    }
    for (const field of NUTRIENT_FIELDS) {
      const val = Number(row[field]);
      if (hasValue(row[field]) && Number.isFinite(val)) {
        compacted[field] = Number((val * multiplier).toFixed(3));
      }
    }

    if (
      row.custom_nutrients &&
      typeof row.custom_nutrients === 'object' &&
      !Array.isArray(row.custom_nutrients)
    ) {
      const scaledCustom: Record<string, number> = {};
      for (const [key, val] of Object.entries(
        row.custom_nutrients as Record<string, unknown>
      )) {
        const num = Number(val);
        if (Number.isFinite(num)) {
          scaledCustom[key] = Number((num * multiplier).toFixed(3));
        }
      }
      if (Object.keys(scaledCustom).length > 0) {
        compacted.custom_nutrients = scaledCustom;
      }
    }
  }

  return compacted;
}

// Catalog row for the JSON helpers: the server's default_variant JSON is
// folded into MCP's `variants` array shape, both compacted.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function projectCatalogFood(row: any) {
  const { default_variant: defaultVariant, ...rest } = row;
  const compacted = compactRecord(rest, CATALOG_FOOD_DROP);
  // A user's note can be as long as the whole response budget; preview it so
  // one recipe cannot crowd out the other foods in a list.
  const notePreview = truncateNote(compacted.notes);
  if (notePreview) compacted.notes = notePreview;
  const healthScore = computeFoodHealthScore(row);
  const hasHealthSignal =
    healthScore.nutri_score !== null ||
    Object.values(healthScore.warnings).some((list) => list.length > 0);
  return {
    ...compacted,
    ...(hasHealthSignal ? { health_score: healthScore } : {}),
    variants: defaultVariant?.id
      ? [compactRecord(defaultVariant, VARIANT_DROP)]
      : [],
  };
}

// Usage window for food search: the last `days` days of the profile's diary,
// ending on the profile's own today.
function usageWindow(today: string, days = FOOD_USAGE_WINDOW_DAYS) {
  return { sinceDate: addDays(today, -(days - 1)), untilDate: today };
}

// A catalog row from getFoodsWithPagination, as far as the exact search
// reads it; the rest goes to projectFoodItem untouched.
type CatalogMatch = { id: string; name: string } & Record<string, unknown>;

interface SearchUsageOptions {
  sort: FoodUsageSort;
  usedOnly: boolean;
  today: string;
}

type FoodSearchResult = PaginatedResult<ReturnType<typeof projectFoodItem>> & {
  // Matches logged in the usage window (usage-aware searches only).
  used_count?: number;
};

// Internal food search mirroring MCP's searchFood: "broad" is a substring
// match, "exact" a case-insensitive name match. With `usage`, each food
// carries the profile's times_used/last_used and results are ordered by
// `usage.sort`, all in SQL; without it (name resolution) the exact match is
// filtered here over the server's substring search and the order stays name
// relevance.
async function searchFoodInternal(
  userId: string,
  foodName: string,
  searchType: 'exact' | 'broad',
  limitArg?: number,
  offsetArg?: number,
  usage?: SearchUsageOptions
): Promise<FoodSearchResult> {
  const { limit, offset } = normalizePagination(limitArg, offsetArg);
  if (usage) {
    // Exact or broad, in SQL, so the name match and usage order apply to all
    // of the profile's foods, not to a fetched window of them.
    const result = await foodRepository.searchFoodsWithUsage(userId, {
      searchTerm: foodName,
      exactName: searchType === 'exact',
      ...usageWindow(usage.today),
      sort: usage.sort,
      usedOnly: usage.usedOnly,
      limit,
      offset,
    });
    return {
      ...buildPaginatedResult(
        result.rows.map(projectFoodItem),
        result.totalCount,
        offset
      ),
      used_count: result.usedCount,
    };
  }
  if (searchType === 'exact') {
    const rows = await foodRepository.getFoodsWithPagination(
      foodName,
      null,
      userId,
      NAME_RESOLUTION_WINDOW,
      0,
      null
    );
    const matches = (rows as CatalogMatch[]).filter(
      (r) => String(r.name).toLowerCase() === foodName.toLowerCase()
    );
    return buildPaginatedResult(
      matches.slice(offset, offset + limit).map(projectFoodItem),
      matches.length,
      offset
    );
  }
  const [rows, totalCount] = await Promise.all([
    foodRepository.getFoodsWithPagination(
      foodName,
      null,
      userId,
      limit,
      offset,
      null
    ),
    foodRepository.countFoods(foodName, null, userId),
  ]);
  return buildPaginatedResult(rows.map(projectFoodItem), totalCount, offset);
}

async function getUserCarbDisplayBasis(
  userId: string
): Promise<CarbDisplayBasis> {
  try {
    const prefs = await preferenceService.getUserPreferences(
      actorUserIdFor(userId),
      userId
    );
    if (
      prefs?.carb_display_basis === 'excluding_fiber' ||
      prefs?.show_net_carbs === true
    ) {
      return 'excluding_fiber';
    }
  } catch {
    // Fall back to default 'total' when preferences are unavailable.
  }
  return 'total';
}

// One food in a search_food / list_frequent_foods reply.
function formatFoodSearchItem(
  f: ReturnType<typeof projectFoodItem>,
  days: number,
  carbBasis: CarbDisplayBasis = 'total'
): string {
  const v = f.variants[0];
  let text = `**${f.name}**`;
  if (f.brand) text += ` (${f.brand})`;
  if (v) {
    const displayCarbs = toDisplayCarbs(
      Number(v.carbs ?? 0),
      Number(v.dietary_fiber ?? 0),
      carbBasis
    );
    const carbPrefix = carbBasis === 'excluding_fiber' ? 'Net C' : 'C';
    text += `\n  ${formatServing(v.serving_size, v.serving_unit)}: ${roundEnergy(v.calories)} kcal | P: ${roundNutrient(v.protein)}g | ${carbPrefix}: ${roundNutrient(displayCarbs)}g | F: ${roundNutrient(v.fat)}g`;
    if (v.source === 'ai_estimate') {
      text += ` | AI estimate${v.ai_confidence ? ` (${v.ai_confidence} confidence)` : ''}`;
    }
  }
  if (f.times_used !== undefined) {
    text +=
      f.times_used > 0
        ? `\n  Logged ${f.times_used} time${f.times_used === 1 ? '' : 's'} in the last ${days} days, last on ${f.last_used}`
        : `\n  Not logged in the last ${days} days`;
  }
  text += `\n  ID: ${f.id}`;
  if (v) text += ` | Variant: ${v.id}`;
  return text;
}

function formatDuplicateFoods(
  rows: DuplicateFoodRow[],
  truncated: boolean,
  filtered: boolean
) {
  if (rows.length === 0 && !truncated) {
    return filtered
      ? 'No duplicate foods match that name. Call find_duplicate_foods without food_name to list all of them.'
      : 'No duplicate foods found: none of your own foods share a name and brand.';
  }
  const groups = new Map<string, DuplicateFoodRow[]>();
  for (const row of rows) {
    const group = groups.get(row.group_key) ?? [];
    group.push(row);
    groups.set(row.group_key, group);
  }
  const blocks = [...groups.values()].map((group) => {
    const head = group[0];
    const lines = group.map((r) => {
      let line = `- **${r.name}**${r.brand ? ` (${r.brand})` : ''}`;
      if (r.calories !== null) {
        line += ` — ${formatServing(r.serving_size, r.serving_unit)}: ${roundEnergy(r.calories)} kcal | P: ${roundNutrient(r.protein)}g | C: ${roundNutrient(r.carbs)}g | F: ${roundNutrient(r.fat)}g`;
      }
      line +=
        r.times_used > 0
          ? ` | logged ${r.times_used} time${r.times_used === 1 ? '' : 's'}, last on ${r.last_used}`
          : ' | never logged';
      if (r.barcode) line += ` | barcode ${r.barcode}`;
      line += `\n  ID: ${r.id}`;
      return line;
    });
    return `## ${head.name}${head.brand ? ` (${head.brand})` : ''}\n${lines.join('\n')}`;
  });
  let text = `# Possible duplicate foods (${groups.size} group${groups.size === 1 ? '' : 's'})\n\n${blocks.join('\n\n')}`;
  if (truncated) {
    text += filtered
      ? '\n\nThere are more duplicates than fit; use a longer food_name to check the rest.'
      : '\n\nThere are more duplicate groups than fit; pass food_name to check the rest.';
  }
  text +=
    '\n\nSame name does not always mean same food: compare the nutrition, then ask the user which one to keep before calling merge_foods(keep_food_id, remove_food_ids).';
  return text;
}

// Per-day nutrition totals with the user's energy-unit conversion applied —
// MCP's getNutritionalSummary row shape (fiber/sugar aliases included).
// Shared with the report tools.
export async function getNutritionalSummaryRows(
  userId: string,
  startDate: string,
  endDate: string
) {
  const prefs = await preferenceService.getUserPreferences(
    actorUserIdFor(userId),
    userId
  );
  const energyUnit = (prefs?.energy_unit as string) || 'kcal';
  const rows = await reportRepository.getDailyNutritionTotalsRange(
    userId,
    startDate,
    endDate
  );
  const carbBasis = await getUserCarbDisplayBasis(userId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return rows.map((row: any) => {
    const calories = Number(row.calories || 0);
    // Display rows for the MCP tools (callers only print them): day sums of
    // scaled entries carry float noise.
    const nutrient = (value: unknown) => roundNutrient(Number(value || 0));
    const displayCarbs = toDisplayCarbs(
      Number(row.carbs || 0),
      Number(row.fiber || 0),
      carbBasis
    );
    return {
      entry_date: dayString(row.entry_date),
      calories: roundEnergy(
        energyUnit === 'kJ' ? convertEnergy(calories, 'kcal', 'kJ') : calories
      ),
      protein: nutrient(row.protein),
      carbs: nutrient(displayCarbs),
      fat: nutrient(row.fat),
      saturated_fat: nutrient(row.saturated_fat),
      polyunsaturated_fat: nutrient(row.polyunsaturated_fat),
      monounsaturated_fat: nutrient(row.monounsaturated_fat),
      trans_fat: nutrient(row.trans_fat),
      cholesterol: nutrient(row.cholesterol),
      sodium: nutrient(row.sodium),
      potassium: nutrient(row.potassium),
      fiber: nutrient(row.fiber),
      sugar: nutrient(row.sugar),
      vitamin_a: nutrient(row.vitamin_a),
      vitamin_c: nutrient(row.vitamin_c),
      calcium: nutrient(row.calcium),
      iron: nutrient(row.iron),
      nutrition_warning:
        Number(row.legacy_ambiguous_entry_count || 0) > 0
          ? 'Totals exclude legacy entries with ambiguous units. Correct those entries explicitly before treating this day as complete.'
          : undefined,
      energy_unit: energyUnit,
    };
  });
}

// Per-day water totals converted into the user's display unit — MCP's
// getWaterHistory row shape. Shared with the report tools.
export async function getWaterHistoryRows(
  userId: string,
  startDate?: string,
  endDate?: string
) {
  const prefs = await preferenceService.getUserPreferences(
    actorUserIdFor(userId),
    userId
  );
  const waterUnit = (prefs?.water_display_unit as string) || 'ml';
  const rows = await measurementRepository.getWaterTotalsByDateRange(
    userId,
    startDate,
    endDate
  );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return rows.map((row: any) => {
    const ml = Number(row.total_ml || 0);
    return {
      entry_date: dayString(row.entry_date),
      amount: waterUnit === 'oz' ? Math.round((ml / 29.5735) * 10) / 10 : ml,
      unit: waterUnit,
    };
  });
}

/**
 * Fetch verified provider details using the selected provider's credentials.
 * Returns null when the provider cannot supply usable nutrition; callers must
 * request another verified source rather than inventing a fallback.
 */
async function fetchVerifiedProviderFood(
  userId: string,
  providerType: string,
  externalId: string,
  providerId?: string,
  signal?: AbortSignal
): Promise<ProviderFoodItem | null> {
  try {
    const detail = await fetchProviderFoodDetails({
      credentialUserId: userId,
      dataUserId: userId,
      providerType,
      externalId,
      providerId,
      signal,
      requireNutrition: true,
    });
    if (
      !detail ||
      typeof detail !== 'object' ||
      !('name' in detail) ||
      typeof detail.name !== 'string' ||
      !('provider_external_id' in detail) ||
      String(detail.provider_external_id) !== externalId
    )
      return null;
    return detail as ProviderFoodItem;
  } catch {
    log(
      'warn',
      `[Food Tool] Full details unavailable from ${providerType}; refusing to estimate.`
    );
    return null;
  }
}

async function lookupFoodNutrition(
  userId: string,
  foodName: string,
  providerType?: string,
  externalId?: string
): Promise<ProviderLookupResult> {
  // Internal DB search (unless another provider was explicitly requested)
  if (!externalId && (!providerType || providerType === 'internal')) {
    const internalExact = await searchFoodInternal(userId, foodName, 'exact');
    if (internalExact.data.length > 0) {
      return {
        source: 'internal',
        food: internalExact.data[0],
        alternatives: internalExact.data.slice(1),
      };
    }
    const internalBroad = await searchFoodInternal(userId, foodName, 'broad');
    if (internalBroad.data.length > 0) {
      return {
        source: 'internal',
        food: internalBroad.data[0],
        alternatives: internalBroad.data.slice(1),
      };
    }
    // "internal" explicitly requested and not found: stop here
    if (providerType === 'internal') {
      return { source: 'internal', food: null };
    }
  }

  // The provider half of the cascade lives in foodProviderLookupService so the
  // food-photo matcher runs the identical order and ranking.
  const targetProviders = await resolveFoodProviderOrder(userId, providerType);
  return lookupFoodFromProviders(userId, foodName, targetProviders, externalId);
}

// Standalone domain tools.
const foodPaginationSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});

const foodDateRangeShape = {
  date: optionalDateSchema,
  start_date: optionalDateSchema,
  end_date: optionalDateSchema,
};

function refineFoodDateRange(
  value: { date?: string; start_date?: string; end_date?: string },
  ctx: z.RefinementCtx
): void {
  if (value.date || !value.start_date || !value.end_date) return;
  const error = toolDateRangeError(value.start_date, value.end_date);
  if (error) {
    ctx.addIssue({ code: 'custom', path: ['end_date'], message: error });
  }
}

const foodDateRangeSchema = z
  .object(foodDateRangeShape)
  .superRefine(refineFoodDateRange);

// Diary payloads contain nested entries and can hit MCP response limits much
// sooner than catalog lists. Keep their public page size conservative without
// narrowing unrelated list/search/usage tools.
const foodDiaryDateRangeSchema = z
  .object({
    ...foodDateRangeShape,
    limit: z.number().int().min(1).max(50).optional(),
    offset: z.number().int().min(0).optional(),
  })
  .superRefine(refineFoodDateRange);

const listFoodsSchema = foodPaginationSchema.extend({
  search: z.string().optional(),
});

const getFoodDetailsSchema = z.object({
  food_id: z.string().min(1),
});

const searchFoodsSchema = foodPaginationSchema.extend({
  query: z.string().min(1),
  sort: foodSearchSortSchema,
  used_only: usedOnlySchema,
});

const recentFoodEntriesSchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
});

const foodUsageSchema = z
  .object({
    ...foodDateRangeShape,
    ...foodPaginationSchema.shape,
    food_id: z.string().min(1),
  })
  .superRefine(refineFoodDateRange);

/** `HH:MM` or `HH:MM:SS` as a full `HH:MM:SS`, so equal times compare equal. */
function fullTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value;
}

export function buildFoodTools(userId: string, tz: string) {
  return {
    sparky_manage_food: tool({
      description: `Nutrition tracking: search food, log meals, create foods, manage diary.

Actions:
- search_food(food_name, search_type:"exact"|"broad", sort?, used_only?, limit?, offset?) — an exact search with no hit lists up to 5 close matches, labelled as not exact. Each food says how often and when the user last logged it in the last ${FOOD_USAGE_WINDOW_DAYS} days. The default sort "auto" puts close name matches the user logs most first; prefer those unless the user names another. sort: "relevance" (name match only), "most_used", "recent", "name". used_only:true returns only foods logged in that window.
- lookup_food_nutrition(food_name, provider_type?) — the cascade lookup to run before create_food, except when the user gave the values or asked for an estimate (see create_food). Bypasses regular cascade to search specific provider (e.g. openfoodfacts, usda, yazio) if provider_type given. With provider_type "usda", send an exact food name unchanged when it has only letters, numbers, spaces, commas, periods, apostrophes and %, and no AND, OR or NOT in capitals. Otherwise wrap the whole name in double quotes and write any " inside it as \\" (USDA reads the other characters and those words as search syntax, so a lone / or unpaired " fails the search).
- list_meal_types() — lists the user's built-in and custom meal types with IDs, names, and sort order.
- log_food(quantity, meal_type_id?|meal_type?, food_name?|food_id?, unit?, entry_date?, variant_id?) — use meal_type_id for custom meal types; the legacy meal_type fallback accepts "breakfast"|"lunch"|"dinner"|"snacks". meal_type_id takes precedence when both are supplied. Provide food_name or food_id (an internal food UUID, never a lookup result's External ID); unit defaults to the food's serving unit, entry_date defaults to today. Works only for foods already in the database (source='internal'). When no food has that exact name it logs nothing and lists up to 5 close matches with their food_id; ask the user which one they meant before logging one.
- log_external_food(food_name, meal_type_id?|meal_type?, quantity?, unit?, entry_date?, external_id?, provider_type?, is_quick_food?) — PREFERRED way to log an external lookup_food_nutrition match (usda/openfoodfacts/...): the server re-fetches the provider result, saves it with full nutrition, and logs it in one call. food_name is searched again, so with provider_type "usda" quote such a name as described under lookup_food_nutrition. quantity is in servings and defaults to 1. Set is_quick_food:true ONLY when the user explicitly asks to quick-add the food or not save it to their food list.
- create_food(food_name, calories, protein, carbs, fat, brand?, barcode?, notes?, serving_size?, serving_unit?, quantity?, unit?, meal_type_id?, meal_type?, entry_date?, is_quick_food?, saturated_fat?, fiber?, sugar?, sodium?, caffeine_mg?, alcohol_g?, added_sugars?, water_ml?, ...) — Run lookup_food_nutrition first, unless the user gave the values (for example from the label) or asked for an estimate of a home-made, restaurant or mixed meal. Use verified label/source values for custom foods, or an estimate only when the user explicitly requests one, and then set estimate_confidence (high|medium|low) so it is saved as an AI estimate; for external lookup matches use log_external_food instead. Set serving_unit (and serving_size; it defaults to 1 for serving, piece, slice, portion, unit, can, bottle, item, pack, packet, scoop and bar, to the count in a unit such as "250 ml", and to 100 otherwise, so give it for other countable units) to the serving the nutrients are for; quantity/unit is then only the amount logged, read like log_food when logging: no quantity logs one serving, no unit counts servings. Example, 380 kcal per piece and 2 eaten: {serving_size:1, serving_unit:"piece", quantity:2, unit:"piece"}. Without serving_unit, nutrients are per quantity × unit. Include meal_type_id (or legacy meal_type) + entry_date to also log the food in the same call. Include source-supported nutrients and omit unknown values; never replace unknown with zero. Set is_quick_food:true ONLY when the user explicitly asks to quick-add the food or not save it to their food list; it then requires meal_type_id (or meal_type) in the same call. Pass notes only when the user gave reference detail worth keeping on the food itself — how they order or prepare it, or a recipe; it is markdown, it is not a nutrition field, and you must never invent one. Returns food_id, variant_id (when the food has one) and, when logged, entry_id; with a barcode the user already has, that existing food is reused unchanged, the reply says so, and its IDs are returned.
- set_food_barcode(food_id, barcode) — updates product metadata only; it never changes variants or diary history.
- update_food(food_id|food_name, new_name?, brand?) — renames a saved food or sets its brand. The food_id, variants and diary entries stay; past diary entries keep the name they were logged with. Owner-only.
- search_meal(meal_name)
- log_meal(meal_type_id?|meal_type?, entry_date, meal_id?, meal_name?, quantity?)
- create_meal(meal_name, ingredients, total_servings?, serving_size?, serving_unit?, description?, notes?) — Creates a reusable meal template directly from saved foods (or linked sub-meals) without logging anything to the diary. ingredients is a non-empty array (or JSON string) of {food_id?|food_name?|child_meal_id?, variant_id?, quantity, unit?} for the WHOLE recipe batch; unit defaults to "serving" and convertible units (e.g. kg -> g) are converted automatically. total_servings sets how many servings the recipe yields (defaults to 1); logging 1 serving later scales all ingredients by 1 / total_servings. For non-"serving" units (g, ml, oz, cup, tbsp, tsp, piece), set serving_unit and serving_size (size of one serving) alongside total_servings. Returns meal_id and per-serving macros.
- list_diary(entry_date?) — the day's entries; for calories and macros eaten and left, use sparky_get_day_status
- delete_entry(entry_id?|food_name?, entry_type?, entry_date?, meal_type?|meal_type_id?) — deletes one diary entry. Provide entry_id when you have it; otherwise food_name is resolved against the diary for entry_date (defaults to today), with meal_type narrowing when the same food appears in several meals. Ambiguous names return the candidates with their ids instead of deleting.
- delete_food(food_id?|food_name?) — deletes food + variants from library; logged diary entries are preserved
- update_entry(entry_id?|food_name?, entry_type?, entry_date?, quantity?, unit?, entry_time?, meal_type_id?, meal_type?) — changes quantity/unit, the time of day (entry_time, HH:MM) and/or moves the entry to another meal type (meal_type/meal_type_id is the NEW meal). Provide entry_id when you have it; otherwise food_name is resolved against the diary for entry_date (defaults to today). Ambiguous names return the candidates with their ids instead of updating.
- update_food_variant(food_id|variant_id, serving_size?, serving_unit?, calories?, protein?, carbs?, fat?, saturated_fat?, fiber?, sugar?, sodium?, caffeine_mg?, alcohol_g?, added_sugars?, water_ml?, ..., update_existing_entries?) — updates an existing food variant without deleting the food. Use this to add or change a drink's caffeine_mg, alcohol_g, or water_ml without recreating it. food_id (or variant_id) is mandatory: run search_food first and pass the resulting food_id. Do not call this with only nutrient fields — it cannot resolve a name. Defaults to leaving existing diary entries unchanged. With update_existing_entries=true, the active account's diary entries (any date) logged against the variant are overwritten from it: serving and nutrients, plus the parent food's name, brand and photos (diary-set photos are replaced; their files are deleted once nothing else uses them). Quantity is kept when the unit is unchanged; if the unit changes it is converted (g to oz) or, for units that do not convert (g to piece), the serving count is kept; an entry whose unit changes is left as it was when its quantity is unknown, or when the units do not convert and the old or new serving size is unknown. No undo.
- copy_from_yesterday(target_date?, source_date?, meal_type_id?|meal_type?)
- set_food_notes(food_id?|food_name?, notes) — Sets the markdown reference note on a saved food (how the user orders or prepares it, a recipe). Pass an empty string to clear it. It REPLACES the existing note, so when the user is adding to one, read the food first and send the merged text. Owner-only: it fails on someone else's shared or public food. Never write a note the user did not ask for.
- save_as_meal_template(entry_date, meal_type_id?|meal_type?, meal_name, total_servings?, serving_size?, serving_unit?, description?, notes?) — REQUIRES EXPLICIT action field. Saves diary entries for a given date and meal type as a reusable meal template. total_servings defaults to 1 (set it when the logged entries represent a multi-serving batch). notes is an optional markdown reference note (e.g. a recipe) and is only set when the user supplied one.
- log_water(amount_ml, entry_date)
- get_nutritional_summary(start_date, end_date) — returns macro breakdown for a range of dates
- get_water_history(start_date?, end_date?)
- list_frequent_foods(days?, limit?, offset?) — the saved foods the user logged most in the last days (default ${FOOD_USAGE_WINDOW_DAYS}), with counts and last date.
- find_duplicate_foods(food_name?) — read-only: groups the user's own foods that share a name and brand (case, spaces and punctuation ignored), with nutrition and how often each was logged.
- merge_foods(keep_food_id, remove_food_ids) — folds duplicates into keep_food_id: their servings, diary entries, meal templates, meal plans and plan templates, favorites, recipe import mappings, water containers and action tags move to it, and the duplicates are deleted. Refused for a food another account (a family member) logged, planned, saved or put on an action tag in their own account. Their notes, photos and provider links are not kept. Up to 20 ids. Own, non-public foods only; not in a family member's account. Logged entries keep their stored nutrition. No undo: show the user what will be merged and get a yes first.`,
      inputSchema: manageFoodInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          (args) => {
            // entry_id is an unambiguous identifier of an operation on an
            // existing diary row. It must win over any incidental food_name /
            // meal_name / external_id / date fields: list_diary naturally
            // returns entry_id + entry_type together with food_name or
            // meal_name, and letting a log/lookup action claim those fields
            // would make the salvage logic drop entry_id and run a different
            // data-writing operation.
            if (
              args.entry_id &&
              (args.quantity !== undefined ||
                args.unit ||
                args.entry_time !== undefined ||
                args.meal_type ||
                args.meal_type_id)
            ) {
              return 'update_entry';
            }
            if (args.entry_id && args.entry_type) {
              return 'delete_entry';
            }
            if (args.ingredients !== undefined) {
              return 'create_meal';
            }
            if (args.amount_ml) {
              return 'log_water';
            }
            if (args.external_id) {
              return 'log_external_food';
            }
            // Before create_food, so a rename sent with nutrients never
            // creates a second food under the old name, and before the
            // food_id fallback below, which would read it as delete_food.
            if (
              args.new_name !== undefined &&
              args.new_name !== null &&
              (args.food_id || args.food_name)
            ) {
              return 'update_food';
            }
            if (
              args.food_name &&
              (args.calories !== undefined || args.protein !== undefined)
            ) {
              return 'create_food';
            }
            if (
              (args.food_name || args.food_id) &&
              (args.meal_type || args.meal_type_id)
            ) {
              if (
                args.food_name?.toLowerCase() === 'water' ||
                args.unit === 'ml'
              ) {
                return 'log_water';
              }
              return 'log_food';
            }
            if (args.food_name) {
              return 'lookup_food_nutrition';
            }
            // log_meal must be checked before copy_from_yesterday: small
            // models often file a logging date under target_date/source_date,
            // and the salvage logic remaps those to entry_date for logging
            // actions. A meal_name or meal_id combined with any date (or a
            // type selector) is a log intent — inferring copy first would
            // silently drop meal_name/meal_id and run a different
            // data-writing operation instead of a validation error when the
            // type selector is missing.
            if (args.meal_id) {
              return 'log_meal';
            }
            if (
              args.meal_name &&
              (args.meal_type ||
                args.meal_type_id ||
                args.entry_date ||
                args.target_date ||
                args.source_date)
            ) {
              return 'log_meal';
            }
            if (args.meal_name) {
              return 'search_meal';
            }
            // Entry/food-targeted operations win over an incidental date
            // field: a model may add target_date/source_date to an
            // update/delete call, and the salvage logic would otherwise strip
            // the id fields and run a full-day copy instead.
            if (args.food_id && args.barcode) {
              return 'set_food_barcode';
            }
            // After the meal-type check above, so food_id + brand + a meal
            // still logs; a brand alone on a food_id is an edit, not a delete.
            if (args.food_id && args.brand !== undefined) {
              // With an amount it is a log without a meal: log_food asks for
              // the meal, where the food_id fallback below would delete.
              return args.quantity !== undefined || args.unit
                ? 'log_food'
                : 'update_food';
            }
            if (args.food_id) {
              return 'delete_food';
            }
            if (args.target_date || args.source_date) {
              return 'copy_from_yesterday';
            }
            if (args.meal_type || args.meal_type_id) {
              return 'log_meal';
            }
            if (args.start_date || args.end_date) {
              return 'get_nutritional_summary';
            }
            if (args.entry_date) {
              return 'list_diary';
            }
            return 'list_diary'; // fallback
          }
        ) as Record<string, any>;

        // Models routinely paste a lookup result's provider "External ID"
        // into food_id, which must be an internal UUID. When the food_name is
        // also present, drop the bad id and resolve by name (log_food's
        // normal path); otherwise return a chat-visible correction instead of
        // letting the strict union emit a bare "Must be a valid UUID".
        if (
          typeof normalized.food_id === 'string' &&
          !uuidSchema.safeParse(normalized.food_id).success
        ) {
          if (normalized.action === 'update_food') {
            // A write must not fall back to another food that has the name.
            return ERRORS.VALIDATION(
              `food_id '${normalized.food_id}' is not an internal food UUID. Use the food_id from search_food${normalized.food_name ? ', or leave it out to change your food named by food_name' : ''}.`
            );
          }
          if (normalized.food_name) {
            log(
              'info',
              `[foodTools] Ignoring non-UUID food_id '${normalized.food_id}' (likely a provider External ID); resolving by food_name`
            );
            delete normalized.food_id;
          } else {
            return ERRORS.VALIDATION(
              `food_id '${normalized.food_id}' is not an internal food UUID — External IDs from lookup_food_nutrition results cannot be logged directly. Retry with log_external_food, passing the food_name (and optionally external_id '${normalized.food_id}') plus quantity and meal_type.`
            );
          }
        }

        // Same trap for variant_id; dropping it falls back to the default
        // variant, which is what the model wanted anyway.
        if (
          typeof normalized.variant_id === 'string' &&
          !uuidSchema.safeParse(normalized.variant_id).success
        ) {
          log(
            'info',
            `[foodTools] Ignoring non-UUID variant_id '${normalized.variant_id}'; using the default variant`
          );
          delete normalized.variant_id;
        }
        const loggingActions = [
          'log_food',
          'log_external_food',
          'create_food',
          'log_meal',
          'log_water',
          'save_as_meal_template',
        ];
        // Small-model salvage: a date supplied under the wrong key on a
        // logging action (source_date/target_date belong to
        // copy_from_yesterday) becomes entry_date instead of an
        // unrecognized-key failure.
        if (loggingActions.includes(normalized.action)) {
          const misfiled = normalized.source_date || normalized.target_date;
          if (misfiled && !normalized.entry_date) {
            normalized.entry_date = misfiled;
            log(
              'info',
              `[foodTools] Remapped misfiled date '${misfiled}' to entry_date for ${normalized.action}`
            );
          }
          delete normalized.source_date;
          delete normalized.target_date;
        }
        // Default missing entry_date to today's date string for logging actions
        if (
          normalized.entry_date === undefined &&
          loggingActions.includes(normalized.action)
        ) {
          normalized.entry_date = todayInZone(tz);
        }

        let parsed = manageFoodSchema.safeParse(normalized);
        if (!parsed.success) {
          // Small-model salvage: drop keys the action doesn't accept (models
          // bleed fields across actions) and re-parse once.
          const badKeys = parsed.error.issues.flatMap((i) =>
            i.code === 'unrecognized_keys' ? i.keys : []
          );
          if (badKeys.length > 0) {
            for (const key of badKeys) delete normalized[key];
            log(
              'info',
              `[foodTools] Dropped unrecognized keys for ${normalized.action}: ${badKeys.join(', ')}`
            );
            parsed = manageFoodSchema.safeParse(normalized);
          }
        }
        if (!parsed.success) {
          return formatActionParseError(
            String(normalized.action),
            parsed.error,
            normalized,
            tz
          );
        }
        const args: ManageFoodInput = parsed.data;
        const optionalMealFields = args as {
          meal_type_id?: string;
          meal_type?: string;
          quantity?: number;
          unit?: string;
          entry_time?: string;
        };
        const mealTypeRequiredActions = [
          'log_food',
          'log_external_food',
          'log_meal',
          'save_as_meal_template',
        ];
        if (
          mealTypeRequiredActions.includes(args.action) &&
          !optionalMealFields.meal_type_id &&
          !optionalMealFields.meal_type
        ) {
          return ERRORS.MISSING_PARAMS(['meal_type_id (or meal_type)']);
        }
        if (
          args.action === 'update_entry' &&
          optionalMealFields.quantity === undefined &&
          optionalMealFields.unit === undefined &&
          optionalMealFields.entry_time === undefined &&
          !optionalMealFields.meal_type_id &&
          !optionalMealFields.meal_type
        ) {
          return ERRORS.VALIDATION(
            'update_entry requires quantity, unit, entry_time, meal_type_id, or meal_type'
          );
        }
        try {
          switch (args.action) {
            case 'search_food': {
              const sort = args.sort ?? 'auto';
              const usedOnly = args.used_only === true;
              const result = await searchFoodInternal(
                userId,
                args.food_name,
                args.search_type,
                args.limit,
                args.offset,
                { sort, usedOnly, today: todayInZone(tz) }
              );
              if (
                args.search_type === 'exact' &&
                !args.offset &&
                result.total_count === 0
              ) {
                // With used_only an empty result only means none was logged
                // lately; saying no food has the name would invite a duplicate.
                if (usedOnly) {
                  return `No food named exactly "${args.food_name}" was logged in the last ${FOOD_USAGE_WINDOW_DAYS} days. Search again without used_only to see every food with that name.`;
                }
                const close = await findCloseFoodMatches(
                  userId,
                  args.food_name,
                  { limit: Math.min(args.limit ?? 5, 5) }
                );
                if (close.length > 0) {
                  return `No food is named exactly "${args.food_name}". Close matches (not exact):\n${formatCloseMatches(close)}\nAsk the user whether one of them is the food meant before using its food_id.`;
                }
              }
              const days = FOOD_USAGE_WINDOW_DAYS;
              if (usedOnly && result.total_count === 0 && !args.offset) {
                return `No food matching "${args.food_name}" was logged in the last ${days} days. Search again without used_only to see every matching food.`;
              }
              const title = `Food Search: "${args.food_name}" (${args.search_type}, sort: ${sort}${usedOnly ? ', logged foods only' : ''}; usage = last ${days} days)`;
              const carbBasis = await getUserCarbDisplayBasis(userId);
              let text = formatList(
                result.data,
                title,
                (f: ReturnType<typeof projectFoodItem>) =>
                  formatFoodSearchItem(f, days, carbBasis),
                {
                  total_count: result.total_count,
                  has_more: result.has_more,
                  next_offset: result.next_offset,
                }
              );
              const used = result.used_count ?? 0;
              if (
                sort === 'auto' &&
                !usedOnly &&
                used > 0 &&
                used < result.total_count
              ) {
                // After the heading, which holds the user's search text.
                const cut = text.indexOf('\n\n', title.length) + 2;
                text = `${text.slice(0, cut)}${used} of ${result.total_count} matches were logged in the last ${days} days; prefer those unless the user names another.\n\n${text.slice(cut)}`;
              }
              return text;
            }

            case 'list_frequent_foods': {
              const days = args.days ?? FOOD_USAGE_WINDOW_DAYS;
              const { limit, offset } = normalizePagination(
                args.limit,
                args.offset
              );
              const result = await foodRepository.searchFoodsWithUsage(userId, {
                searchTerm: null,
                ...usageWindow(todayInZone(tz), days),
                sort: 'most_used',
                usedOnly: true,
                limit,
                offset,
              });
              const page = buildPaginatedResult(
                result.rows.map(projectFoodItem),
                result.totalCount,
                offset
              );
              const carbBasis = await getUserCarbDisplayBasis(userId);
              return formatList(
                page.data,
                `Most logged foods, last ${days} days`,
                (f: ReturnType<typeof projectFoodItem>) =>
                  formatFoodSearchItem(f, days, carbBasis),
                {
                  total_count: page.total_count,
                  has_more: page.has_more,
                  next_offset: page.next_offset,
                }
              );
            }

            case 'find_duplicate_foods': {
              const maxRows = 200;
              const { rows, truncated } =
                await foodRepository.findDuplicateFoods(
                  userId,
                  args.food_name,
                  maxRows
                );
              return formatDuplicateFoods(
                rows,
                truncated,
                !!args.food_name?.trim()
              );
            }

            case 'merge_foods': {
              // Only the account owner may merge: row-level security would
              // also let a delegate write the owner's rows, and the merge
              // deletes foods, as with other owner-level changes.
              if (actorUserIdFor(userId) !== userId) {
                return ERRORS.OWN_ACCOUNT_ONLY();
              }
              try {
                const merged = await foodRepository.mergeFoods(
                  userId,
                  args.keep_food_id,
                  args.remove_food_ids
                );
                const count = (n: number, one: string, many: string) =>
                  `${n} ${n === 1 ? one : many}`;
                const moved = (
                  [
                    [
                      merged.moved_diary_entries,
                      'diary entry',
                      'diary entries',
                    ],
                    [merged.moved_variants, 'serving', 'servings'],
                    [merged.moved_meal_items, 'meal item', 'meal items'],
                    [
                      merged.moved_meal_plan_items,
                      'meal plan item',
                      'meal plan items',
                    ],
                    [
                      merged.moved_meal_plan_template_items,
                      'meal plan template item',
                      'meal plan template items',
                    ],
                    [merged.moved_favorites, 'favorite', 'favorites'],
                    [
                      merged.moved_recipe_mappings,
                      'recipe import mapping',
                      'recipe import mappings',
                    ],
                    [
                      merged.moved_water_containers,
                      'water container',
                      'water containers',
                    ],
                    [merged.moved_action_tags, 'action tag', 'action tags'],
                  ] as const
                )
                  .filter(([n]) => n > 0)
                  .map(([n, one, many]) => count(n, one, many));
                const removed = merged.removed_food_ids.length;
                return formatConfirmation(
                  `Merged ${count(removed, 'food', 'foods')} into ${merged.keep_food_id} and deleted ${removed === 1 ? 'it' : 'them'}.${moved.length > 0 ? ` Moved to the kept food: ${moved.join(', ')}.` : ` Nothing referenced ${removed === 1 ? 'it' : 'them'}.`}${merged.barcode_copied ? ` The kept food took over ${removed === 1 ? 'its' : 'their'} barcode.` : ''} Logged diary entries keep their stored name and nutrition.`
                );
              } catch (error) {
                if (error instanceof MergeFoodsError) {
                  if (error.code === 'NOT_FOUND' || error.code === 'BUSY') {
                    return toolError(error.code, error.message);
                  }
                  return error.code === 'FORBIDDEN'
                    ? ERRORS.FORBIDDEN(error.message)
                    : ERRORS.VALIDATION(error.message);
                }
                throw error;
              }
            }

            case 'list_meal_types': {
              const mealTypes =
                await mealTypeRepository.getAllMealTypes(userId);
              return formatJsonResult(
                mealTypes
                  .filter(
                    (mealType: { is_visible: boolean }) =>
                      mealType.is_visible !== false
                  )
                  .map(
                    (mealType: {
                      id: string;
                      name: string;
                      sort_order: number;
                    }) => ({
                      id: mealType.id,
                      name: mealType.name,
                      sort_order: mealType.sort_order,
                    })
                  )
              );
            }

            case 'lookup_food_nutrition': {
              const result = await lookupFoodNutrition(
                userId,
                args.food_name,
                args.provider_type
              );

              if (!result.food) {
                const failed = [...new Set(result.failed_providers ?? [])];
                if (result.source === 'unavailable') {
                  return `No verified match is available for "${args.food_name}"; one or more providers failed${failed.length ? ` (${failed.join(', ')})` : ''}. Try another provider or official source (up to three candidates), then ask for the label or portion weight. If the user explicitly asked for an estimate, tell them the lookup is unavailable and ask whether they still want a labelled estimate before logging one. Do not invent nutrition.`;
                }
                return `No verified match is available for "${args.food_name}". If the user asked for an estimate, use create_food with estimated values and estimate_confidence. Otherwise try another provider or official source (up to three candidates), then ask for the label or portion weight. Do not invent nutrition.`;
              }

              let f = result.food;
              // A search result built from a summary (OpenFoodFacts without
              // Product Opener hydration, FatSecret without its detail call,
              // or summary-only search results like Food-Info/CookTool)
              // can quote a different serving or placeholder zero-nutrition.
              // Fetch the shown match's full record.
              if (f[PARTIAL_SERVING_DATA] && f.provider_external_id) {
                const detail = await withinServingRetry(
                  fetchVerifiedProviderFood(
                    userId,
                    result.source,
                    String(f.provider_external_id),
                    result.provider_id,
                    AbortSignal.timeout(SERVING_RETRY_MS)
                  )
                );
                if (detail) {
                  f = detail;
                } else if (!hasCoreNutrition(f)) {
                  return `Full details for "${args.food_name}" from ${result.source} are currently unavailable; refusing to quote zero-valued or unverified nutrition. Try another provider or official source.`;
                }
              }
              let text = `### Found match in **${result.source}**:\n`;
              text += `**${f.name}**`;
              if (f.brand) text += ` (${f.brand})`;

              if (result.source === 'internal' && f.id) {
                const dbVariants = await foodRepository.getFoodVariantsByFoodId(
                  f.id,
                  userId
                );
                if (Array.isArray(dbVariants)) {
                  f.variants = dbVariants.map((variant) => ({ ...variant }));
                }
              }

              const v =
                result.source === 'internal'
                  ? f.default_variant || f.variants?.[0]
                  : pickBestVariant(f);
              if (v) {
                text += `\n  Serving Size: ${formatServing(v.serving_size, v.serving_unit)}`;
                if (v.source === 'ai_estimate') {
                  text += `\n  Source: AI estimate${v.ai_confidence ? ` (${v.ai_confidence} confidence)` : ''}`;
                }
                if (f[PARTIAL_SERVING_DATA])
                  text +=
                    ' (from the search summary; the full record was unavailable, so log by weight)';
                const carbBasis = await getUserCarbDisplayBasis(userId);
                const displayCarbs = toDisplayCarbs(
                  Number(v.carbs ?? 0),
                  Number(v.dietary_fiber ?? 0),
                  carbBasis
                );
                const carbLabel =
                  carbBasis === 'excluding_fiber' ? 'Net Carbs' : 'Carbs';
                text += `\n  Energy: ${roundEnergy(v.calories ?? v.energy ?? 0)} kcal`;
                text += `\n  Macros: Protein: ${roundNutrient(v.protein)}g | ${carbLabel}: ${roundNutrient(displayCarbs)}g | Fat: ${roundNutrient(v.fat)}g`;
                if (
                  isSet(v.saturated_fat) ||
                  isSet(v.dietary_fiber) ||
                  isSet(v.sugars) ||
                  isSet(v.sodium)
                ) {
                  text += `\n  Details: Fiber: ${roundNutrient(v.dietary_fiber ?? 0)}g | Sugar: ${roundNutrient(v.sugars ?? 0)}g | Sodium: ${roundNutrient(v.sodium ?? 0)}mg | SatFat: ${roundNutrient(v.saturated_fat ?? 0)}g`;
                }

                const plausibleVariants = (f.variants || []).filter(
                  (vOpt: any) =>
                    vOpt &&
                    Number(vOpt.serving_size) > 0 &&
                    !IMPLAUSIBLE_SERVING_UNITS.has(
                      String(vOpt.serving_unit || '').toLowerCase()
                    )
                );
                if (plausibleVariants.length > 0) {
                  const units = plausibleVariants
                    .map((vOpt: any) =>
                      formatServing(vOpt.serving_size, vOpt.serving_unit)
                    )
                    .join(', ');
                  text += `\n  Available Serving Units: ${units}`;
                } else {
                  text += `\n  Available Serving Units: ${formatServing(v.serving_size, v.serving_unit)}`;
                }

                // Internal hits carry a usable food UUID; surface it so the
                // model can call log_food(food_id) directly.
                if (result.source === 'internal' && f.id) {
                  text += `\n  ID: ${f.id}`;
                }
                if (f.provider_external_id) {
                  text += `\n  External ID: ${f.provider_external_id}`;
                }
              }

              if (result.alternatives && result.alternatives.length > 0) {
                text += '\n\n**Other Alternatives found:**';
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                result.alternatives.slice(0, 5).forEach((alt: any) => {
                  const altV =
                    result.source === 'internal'
                      ? alt.default_variant || alt.variants?.[0]
                      : pickBestVariant(alt);
                  text += `\n- **${alt.name}**`;
                  if (alt.brand) text += ` (${alt.brand})`;
                  if (altV) {
                    text += ` (${formatServing(altV.serving_size, altV.serving_unit)}: ${roundEnergy(altV.calories ?? altV.energy ?? 0)} kcal${altV.source === 'ai_estimate' ? ', AI estimate' : ''})`;
                  }
                });
              }

              // External-provider results are not yet in the user's food
              // database, and their External ID is not a food_id. The hint is
              // a literal, filled-in example call: small local models copy an
              // example far more reliably than they carry the food name and
              // nutrition values across turns into their own call.
              if (result.source !== 'internal') {
                const exampleCall = JSON.stringify({
                  action: 'log_external_food',
                  food_name: f.name,
                  provider_type: result.source,
                  ...(f.provider_external_id
                    ? { external_id: String(f.provider_external_id) }
                    : {}),
                  ...((result.source === 'openfoodfacts' ||
                    f[PARTIAL_SERVING_DATA]) &&
                  v
                    ? { quantity: Number(v.serving_size), unit: v.serving_unit }
                    : { quantity: 1 }),
                  meal_type: '<breakfast|lunch|dinner|snacks>',
                });
                text += `\n\nNote: this external result is not saved in the food database yet. To save and log it in one step, call sparky_manage_food with: ${exampleCall} (adjust quantity and meal_type). Do NOT pass the External ID as food_id.`;
              }

              return text;
            }

            case 'log_food': {
              const mealType = await resolveMealType(
                userId,
                args.meal_type_id,
                args.meal_type
              );
              if (!mealType) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              let foodId = args.food_id;
              const variantId = args.variant_id;
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              let foodRow: any;
              if (!foodId) {
                if (!args.food_name) {
                  return ERRORS.MISSING_PARAMS(['food_name (or food_id)']);
                }
                foodRow = await findFoodByExactName(userId, args.food_name);
                if (!foodRow) {
                  const close = await findCloseFoodMatches(
                    userId,
                    args.food_name
                  );
                  if (close.length > 0) {
                    return ERRORS.VALIDATION(
                      `No food is named exactly "${args.food_name}"; nothing was logged. Close matches:\n${formatCloseMatches(close)}\nAsk the user whether one of them is the food meant, and call log_food again with its food_id only after they confirm. Otherwise call lookup_food_nutrition.`
                    );
                  }
                  return ERRORS.VALIDATION(
                    `Food "${args.food_name}" not found in the database. Call lookup_food_nutrition first to search external providers, for example: {"action":"lookup_food_nutrition","food_name":"${args.food_name}"}. If it returns an external match, log it with log_external_food; otherwise research a verified source or ask for the label.`
                  );
                }
                foodId = foodRow.id;
              }

              if (!foodId) {
                return ERRORS.VALIDATION('Food ID could not be resolved.');
              }

              const resolvedLog = await resolveFoodLogVariantAndQuantity({
                userId,
                foodId,
                variantId,
                foodRow,
                quantity: args.quantity,
                unit: args.unit,
              });
              if (!resolvedLog.ok) {
                return ERRORS.VALIDATION(resolvedLog.message);
              }

              const entryDate = args.entry_date || todayInZone(tz);
              const entry = await foodEntryService.createFoodEntry(
                userId,
                actorUserIdFor(userId),
                {
                  user_id: userId,
                  food_id: foodId,
                  variant_id: resolvedLog.variantId,
                  entry_date: entryDate,
                  quantity: resolvedLog.quantity,
                  unit: resolvedLog.unit,
                  meal_type_id: mealType.id,
                  entry_time: resolveEntryTime(
                    args.entry_time,
                    mealType,
                    entryDate,
                    tz
                  ),
                }
              );
              let loggedMsg = `Logged "${entry.food_name}" (${resolvedLog.quantity} ${resolvedLog.unit}) for ${mealType.name} on ${entryDate}.`;
              if (entry.id) {
                loggedMsg += ` Entry ID: ${entry.id}. Reference: ${formatServing(resolvedLog.variant.serving_size, resolvedLog.variant.serving_unit)}. ${formatConsumedNutrition(resolvedLog.quantity, resolvedLog.variant.serving_size, resolvedLog.variant)}`;
              }
              // log_food only ever logs a food already in the database, so
              // Quick Add can never apply here.
              if (args.is_quick_food) loggedMsg += QUICK_ADD_NOT_APPLIED;
              return formatConfirmation(loggedMsg);
            }

            case 'log_external_food': {
              const mealType = await resolveMealType(
                userId,
                args.meal_type_id,
                args.meal_type
              );
              if (!mealType) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              const entryDate = args.entry_date || todayInZone(tz);
              const quantity = args.quantity ?? 1;
              if (args.unit && isAmbiguousLegacyFoodUnit(args.unit)) {
                return ERRORS.VALIDATION(
                  `Unit "${args.unit}" is ambiguous because it includes a reference serving size. Use a consumed unit such as {"quantity":75,"unit":"g"}, or an explicit serving count such as {"quantity":0.75,"unit":"serving"}.`
                );
              }
              const pinnedDetails = Boolean(
                args.external_id && args.provider_type === 'fatsecret'
              );
              const pinnedProvider = pinnedDetails
                ? (await resolveFoodProviderOrder(userId, 'fatsecret'))[0]
                : undefined;
              let result = pinnedDetails
                ? {
                    source: 'fatsecret',
                    provider_id: pinnedProvider?.id,
                    food: await fetchVerifiedProviderFood(
                      userId,
                      'fatsecret',
                      args.external_id!,
                      pinnedProvider?.id
                    ),
                    alternatives: [],
                  }
                : await lookupFoodNutrition(
                    userId,
                    args.food_name,
                    args.provider_type,
                    args.external_id
                  );
              // Searching again by the product's full name often misses the
              // item the lookup found under the user's words ("olive oil" vs
              // "Organic Extra Virgin Olive Oil"). Fetch that exact ID before
              // refusing, so the model doesn't loop on lookups or retype
              // nutrition into create_food.
              if (
                !result.food &&
                !pinnedDetails &&
                args.external_id &&
                args.provider_type
              ) {
                const provider = (
                  await resolveFoodProviderOrder(userId, args.provider_type)
                )[0];
                const food = await fetchVerifiedProviderFood(
                  userId,
                  args.provider_type,
                  args.external_id,
                  provider?.id
                );
                if (food) {
                  result = {
                    source: args.provider_type,
                    provider_id: provider?.id,
                    food,
                    alternatives: [],
                  };
                }
              }
              if (result.source === 'ai_estimate' || !result.food) {
                if (args.external_id && !pinnedDetails)
                  return ERRORS.VALIDATION(
                    `Selected external ID "${args.external_id}" was not returned by any active provider. Nothing was logged. Look up that exact item again; do not substitute another result.`
                  );
                return ERRORS.VALIDATION(
                  `No verified external match is available for "${args.food_name}". Nothing was logged. Try another provider or official product source (up to three candidates), then ask for the label or portion weight. A provider outage is not permission to invent nutrition.`
                );
              }
              const candidates: ProviderFoodItem[] = [
                result.food,
                ...(result.alternatives ?? []),
              ];
              let match = args.external_id
                ? candidates.find(
                    (c) =>
                      String(c.provider_external_id ?? '') ===
                      String(args.external_id)
                  )
                : candidates[0];
              if (!match) {
                return ERRORS.VALIDATION(
                  `Selected external ID "${args.external_id}" was not returned by ${result.source}. Nothing was logged. Look up that exact item again; do not substitute another result.`
                );
              }

              if (result.source === 'internal') {
                // Already saved: log it directly against the existing food.
                if (!match.id)
                  return ERRORS.VALIDATION('The saved food has no ID.');
                const logged = await resolveFoodLogVariantAndQuantity({
                  userId,
                  foodId: match.id,
                  foodRow: match,
                  quantity,
                  unit: args.unit,
                });
                if (!logged.ok) return ERRORS.VALIDATION(logged.message);
                const entry = await foodEntryService.createFoodEntry(
                  userId,
                  actorUserIdFor(userId),
                  {
                    user_id: userId,
                    food_id: match.id,
                    variant_id: logged.variantId,
                    entry_date: entryDate,
                    quantity: logged.quantity,
                    unit: logged.unit,
                    meal_type_id: mealType.id,
                    entry_time: resolveEntryTime(
                      args.entry_time,
                      mealType,
                      entryDate,
                      tz
                    ),
                  }
                );
                let existingMsg = `"${entry.food_name}" was already in the food database — logged ${logged.quantity} ${logged.unit} for ${mealType.name} on ${entryDate}. ${formatConsumedNutrition(logged.quantity, logged.variant.serving_size, logged.variant)}`;
                if (args.is_quick_food) {
                  // Never flip an existing library food to quick: the user
                  // already has it saved, and hiding it would remove a food
                  // they rely on rather than skip saving a new one.
                  existingMsg += QUICK_ADD_NOT_APPLIED;
                }
                return formatConfirmation(existingMsg);
              }

              // FatSecret search summaries are not a serving reference. Fetch
              // the exact selected ID, including household/metric equivalents.
              if (result.source === 'fatsecret' && !pinnedDetails) {
                const externalId = match.provider_external_id;
                if (!externalId)
                  return ERRORS.VALIDATION(
                    'FatSecret returned no food ID; nothing was logged.'
                  );
                const detail = await fetchVerifiedProviderFood(
                  userId,
                  result.source,
                  externalId,
                  result.provider_id
                );
                if (
                  !detail ||
                  String(detail.provider_external_id) !== String(externalId)
                ) {
                  return ERRORS.VALIDATION(
                    'Full details for the selected FatSecret item are unavailable; nothing was logged. Retry or ask for the label.'
                  );
                }
                match = detail;
              }
              // Same summary gap as in lookup_food_nutrition: save from the
              // full record so the reference matches what the lookup quoted.
              if (match[PARTIAL_SERVING_DATA] && match.provider_external_id) {
                const detail = await fetchVerifiedProviderFood(
                  userId,
                  result.source,
                  String(match.provider_external_id),
                  result.provider_id
                );
                if (detail) {
                  match = detail;
                } else if (!hasCoreNutrition(match)) {
                  return ERRORS.VALIDATION(
                    `Full details for the selected ${result.source} item are unavailable; nothing was logged. Retry or ask for the label.`
                  );
                }
              }
              // Still the summary: its reference serving may not be the one
              // the lookup quoted, so a serving count could log the wrong
              // amount. Only a weight or volume converts safely.
              if (match[PARTIAL_SERVING_DATA]) {
                const unit = normalizePortionUnit(args.unit);
                if (
                  getConversionFactor('g', unit) === null &&
                  getConversionFactor('ml', unit) === null
                ) {
                  return ERRORS.VALIDATION(
                    'Full details for this item are unavailable, so its serving size is unconfirmed; nothing was logged. Log it by weight or volume (for example 30 g), or retry.'
                  );
                }
              }
              const providerVariants = match.variants?.length
                ? match.variants
                : match.default_variant
                  ? [match.default_variant]
                  : [];
              const portion = resolveFoodPortion({
                quantity,
                unit: args.unit,
                variants: providerVariants,
                preferredVariant: pickBestVariant(match),
              });
              if (!portion.ok) return ERRORS.VALIDATION(portion.message);
              const v = portion.variant;
              const nutritionIssue = validateNutritionReference(v);
              if (
                nutritionIssue ||
                [v.calories ?? v.energy, v.protein, v.carbs, v.fat].some(
                  (value) => toNutrientNumber(value) === null
                )
              ) {
                return ERRORS.VALIDATION(
                  `Provider result for "${match.name}" needs verification: ${nutritionIssue || 'core nutrition is incomplete'}. Nothing was saved or logged. Try up to three verified candidates, then ask for the label.`
                );
              }
              const food = await foodCoreService.createFood(userId, {
                user_id: userId,
                name: match.name,
                brand: match.brand || null,
                serving_size: Number(v.serving_size),
                serving_unit: v.serving_unit!,
                calories: toNutrientNumber(v.calories ?? v.energy),
                protein: toNutrientNumber(v.protein),
                carbs: toNutrientNumber(v.carbs),
                fat: toNutrientNumber(v.fat),
                saturated_fat: toNutrientNumber(v.saturated_fat),
                polyunsaturated_fat: toNutrientNumber(v.polyunsaturated_fat),
                monounsaturated_fat: toNutrientNumber(v.monounsaturated_fat),
                trans_fat: toNutrientNumber(v.trans_fat),
                cholesterol: toNutrientNumber(v.cholesterol),
                sodium: toNutrientNumber(v.sodium),
                potassium: toNutrientNumber(v.potassium),
                dietary_fiber: toNutrientNumber(v.dietary_fiber),
                sugars: toNutrientNumber(v.sugars),
                vitamin_a: toNutrientNumber(v.vitamin_a),
                vitamin_c: toNutrientNumber(v.vitamin_c),
                calcium: toNutrientNumber(v.calcium),
                iron: toNutrientNumber(v.iron),
                caffeine_mg: toNutrientNumber(v.caffeine_mg),
                alcohol_g: toNutrientNumber(v.alcohol_g),
                added_sugars: toNutrientNumber(v.added_sugars),
                water_ml: toNutrientNumber(v.water_ml),
                abv_percent: toNutrientNumber(v.abv_percent),
                glycemic_index: v.glycemic_index || null,
                // food_variants.source is constrained to manual|ai_estimate|
                // imported — the provider name ('usda', 'openfoodfacts', …)
                // violates the CHECK and rolls the whole insert back. The
                // provider identity belongs on the food, not the variant's
                // source. Matches services/healthDataHandlers.ts.
                source: 'imported',
                provider_type: result.source,
                provider_external_id: match.provider_external_id ?? null,
                // Carry the provider photo across like the web import does.
                // createFood funnels this through resolveImageInput and
                // localizes it after commit, so a food logged through the
                // assistant gets the same image as one added from the UI.
                image_url:
                  typeof match.image_url === 'string' ? match.image_url : null,
                image_source_url:
                  typeof match.image_source_url === 'string'
                    ? match.image_source_url
                    : null,
                // Quick Add applies here too: this branch saves a brand-new
                // library food, which is exactly what the user is opting out
                // of. createFood's provider dedup can't flip an existing food
                // to quick — refreshExistingExternalFoodMetadata only ever
                // writes provider_verified and images.
                is_quick_food: args.is_quick_food === true,
              });

              // A provider food may already exist with a different default.
              // Keep the selected source serving and use its persisted ID.
              const savedVariants =
                await foodCoreService.getFoodVariantsByFoodId(userId, food.id);
              const availableVariants: PortionVariant[] = [
                food.default_variant,
                ...(savedVariants ?? []),
              ].filter((variant): variant is NonNullable<typeof variant> =>
                Boolean(variant)
              );
              const sameReference = (
                left: PortionVariant,
                right: PortionVariant
              ) =>
                nutrientNumber(left.serving_size) ===
                  nutrientNumber(right.serving_size) &&
                left.serving_unit === right.serving_unit;
              const otherVariants = [
                v,
                ...(match.variants || []).filter((variant) => variant !== v),
              ].filter(
                (varOpt: ProviderFoodVariant) =>
                  !validateNutritionReference(varOpt) &&
                  !availableVariants.some((saved) =>
                    sameReference(saved, varOpt)
                  )
              );
              let createdVariants: PortionVariant[] = [];
              if (otherVariants.length > 0) {
                const variantsToSave = otherVariants.map(
                  (varOpt: ProviderFoodVariant) => ({
                    food_id: food.id,
                    serving_size: toNutrientNumber(varOpt.serving_size) ?? 100,
                    serving_unit: varOpt.serving_unit || 'g',
                    calories: toNutrientNumber(
                      varOpt.calories ?? varOpt.energy
                    ),
                    protein: toNutrientNumber(varOpt.protein),
                    carbs: toNutrientNumber(varOpt.carbs),
                    fat: toNutrientNumber(varOpt.fat),
                    saturated_fat: toNutrientNumber(varOpt.saturated_fat),
                    polyunsaturated_fat: toNutrientNumber(
                      varOpt.polyunsaturated_fat
                    ),
                    monounsaturated_fat: toNutrientNumber(
                      varOpt.monounsaturated_fat
                    ),
                    trans_fat: toNutrientNumber(varOpt.trans_fat),
                    cholesterol: toNutrientNumber(varOpt.cholesterol),
                    sodium: toNutrientNumber(varOpt.sodium),
                    potassium: toNutrientNumber(varOpt.potassium),
                    dietary_fiber: toNutrientNumber(varOpt.dietary_fiber),
                    sugars: toNutrientNumber(varOpt.sugars),
                    vitamin_a: toNutrientNumber(varOpt.vitamin_a),
                    vitamin_c: toNutrientNumber(varOpt.vitamin_c),
                    calcium: toNutrientNumber(varOpt.calcium),
                    iron: toNutrientNumber(varOpt.iron),
                    caffeine_mg: toNutrientNumber(varOpt.caffeine_mg),
                    alcohol_g: toNutrientNumber(varOpt.alcohol_g),
                    added_sugars: toNutrientNumber(varOpt.added_sugars),
                    water_ml: toNutrientNumber(varOpt.water_ml),
                    abv_percent: toNutrientNumber(varOpt.abv_percent),
                    glycemic_index: varOpt.glycemic_index || null,
                    is_default: false,
                    // Same CHECK constraint as the default variant above: the
                    // provider name is not a valid source. This insert is
                    // best-effort (failures are only warned about), so the bad
                    // value silently cost the food every alternative serving unit
                    // the provider returned — including the count units ("1
                    // fruit", "1 slice") whose absence forces a gram
                    // clarification at log time.
                    source: 'imported',
                  })
                );
                try {
                  createdVariants =
                    await foodCoreService.bulkCreateFoodVariants(
                      userId,
                      variantsToSave
                    );
                } catch (err) {
                  log(
                    'warn',
                    '[Food Tool] Failed to bulk save alternative variants:',
                    err
                  );
                }
              }

              const selectedVariant = [
                ...availableVariants,
                ...createdVariants,
              ].find((saved) => sameReference(saved, v));
              if (!selectedVariant?.id)
                return ERRORS.VALIDATION(
                  'The selected provider serving could not be saved; nothing was logged.'
                );
              const logged = resolveFoodPortion({
                quantity,
                unit: args.unit,
                variants: [...availableVariants, ...createdVariants],
                preferredVariant: selectedVariant,
                explicitVariant: selectedVariant,
              });
              if (!logged.ok) return ERRORS.VALIDATION(logged.message);
              if (!logged.variant.id)
                return ERRORS.VALIDATION(
                  'The imported food has no saved reference variant; nothing was logged.'
                );

              await foodEntryService.createFoodEntry(
                userId,
                actorUserIdFor(userId),
                {
                  user_id: userId,
                  food_id: food.id,
                  variant_id: logged.variant.id,
                  entry_date: entryDate,
                  quantity: logged.quantity,
                  unit: logged.unit,
                  meal_type_id: mealType.id,
                  entry_time: resolveEntryTime(
                    args.entry_time,
                    mealType,
                    entryDate,
                    tz
                  ),
                }
              );
              let savedMsg = `Saved "${food.name}" from ${result.source} and logged ${logged.quantity} ${logged.unit} to ${mealType.name} on ${entryDate}. Reference: ${formatServing(logged.variant.serving_size, logged.variant.serving_unit)}. ${formatConsumedNutrition(logged.quantity, logged.variant.serving_size, logged.variant)}`;
              if (args.is_quick_food) {
                savedMsg +=
                  ' Saved as Quick Add — hidden from your food list and search.';
              }
              return formatConfirmation(savedMsg);
            }

            case 'create_food': {
              // serving_unit (with an optional serving_size) sets the basis the
              // nutrients are for. Without it, quantity/unit do, exactly as before.
              const servingUnit = args.serving_unit?.trim() || undefined;
              const usesServingFields = servingUnit !== undefined;
              if (args.serving_size !== undefined && !usesServingFields) {
                return ERRORS.VALIDATION(
                  'serving_size needs serving_unit, for example {"serving_size":30,"serving_unit":"g"}. quantity/unit are then the amount eaten, logged when meal_type_id or meal_type is set.'
                );
              }
              const rawUnit = servingUnit ?? (args.unit?.trim() || 'serving');
              // A unit that already encodes a count ("4 pieces", "2 cups") must be
              // split into a numeric serving_size and a bare unit. Stored verbatim it
              // becomes serving_size=1, serving_unit="4 pieces" — which then renders as
              // the nonsense "14 pieces" (serving_size concatenated with serving_unit)
              // and scales wrong. Peel a leading positive number off as a multiplier.
              const countPrefix = /^\s*(\d+(?:\.\d+)?)\s+(\S.*)$/.exec(rawUnit);
              const hasPositivePrefix =
                countPrefix !== null && Number(countPrefix[1]) > 0;
              const unitMultiplier = hasPositivePrefix
                ? Number(countPrefix![1])
                : 1;
              const targetUnit = countPrefix ? countPrefix[2].trim() : rawUnit;
              // normalizePortionUnit folds case and plurals ("Pieces" -> "piece").
              const isCountUnit = COUNT_BASED_UNITS.includes(
                normalizePortionUnit(targetUnit)
              );
              if (
                usesServingFields &&
                args.serving_size !== undefined &&
                hasPositivePrefix
              ) {
                return ERRORS.VALIDATION(
                  `"${rawUnit}" already includes a serving size. Put the number in serving_size or in the unit, not both.`
                );
              }
              // A numeric prefix already states the serving size ("250 ml" is one
              // 250 ml serving), so the implicit base is 1 — not the 100 default
              // used for bare mass/volume units, which would store 25,000 ml.
              const targetQuantity =
                ((usesServingFields ? args.serving_size : args.quantity) ||
                  (hasPositivePrefix || isCountUnit ? 1 : 100)) *
                unitMultiplier;
              const mealType =
                args.meal_type_id || args.meal_type
                  ? await resolveMealType(
                      userId,
                      args.meal_type_id,
                      args.meal_type
                    )
                  : undefined;
              if (mealType === null) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              // A quick food is filtered out of every discovery query, so one
              // that is never logged is unreachable from both the food list and
              // the diary — dead data with no way for the user to find it.
              if (args.is_quick_food && !mealType) {
                return ERRORS.VALIDATION(
                  'Quick Add foods are hidden from the food list and search, so they must be logged in the same call. Add meal_type_id (or meal_type) to this create_food call, or drop is_quick_food to save it to the food list.'
                );
              }
              // Amount to log. Without serving fields it is the serving itself. With
              // them, quantity/unit is what was eaten, read the way log_food reads
              // it: no quantity is one serving, no unit is a count of servings, and
              // another unit is converted to the serving unit. Checked before
              // anything is created.
              let loggedQuantity = targetQuantity;
              let loggedUnit = targetUnit;
              if (
                usesServingFields &&
                mealType &&
                args.quantity !== undefined
              ) {
                const eatenUnit = args.unit?.trim() || 'serving';
                if (args.quantity <= 0) {
                  return ERRORS.VALIDATION(
                    'quantity is the amount eaten and must be above 0. Leave it out to log one serving.'
                  );
                }
                if (isAmbiguousLegacyFoodUnit(eatenUnit)) {
                  return ERRORS.VALIDATION(
                    `Unit "${eatenUnit}" includes a count. With serving_size/serving_unit, put the amount eaten in quantity and a bare unit in unit, for example {"quantity":2,"unit":"piece"}.`
                  );
                }
                if (
                  normalizePortionUnit(eatenUnit) ===
                  normalizePortionUnit(targetUnit)
                ) {
                  loggedQuantity = args.quantity;
                } else {
                  const converted = resolveFoodPortion({
                    quantity: args.quantity,
                    unit: eatenUnit,
                    variants: [
                      {
                        serving_size: targetQuantity,
                        serving_unit: targetUnit,
                      },
                    ],
                  });
                  if (!converted.ok) {
                    return ERRORS.VALIDATION(
                      `Cannot log ${args.quantity} ${eatenUnit} against a food served per ${targetQuantity} ${targetUnit}: the units cannot be converted without a guess. Nothing was created. Log in "${targetUnit}" or "serving", or set serving_unit to match the amount eaten.`
                    );
                  }
                  loggedQuantity = converted.quantity;
                  loggedUnit = converted.unit;
                }
              }
              const rawFoodName = args.food_name?.trim() || 'Food';
              const notes = args.notes ?? null;
              // createFood hands back the user's food with this barcode as it
              // is, so look it up first to tell the model which it got.
              const barcodeFood = args.barcode
                ? await foodRepository.findFoodByBarcode(args.barcode, userId)
                : null;
              const food = await foodCoreService.createFood(userId, {
                user_id: userId,
                name: rawFoodName,
                brand: args.brand || null,
                barcode: args.barcode,
                notes,
                serving_size: targetQuantity,
                serving_unit: targetUnit,
                calories: args.calories,
                protein: args.protein,
                carbs: args.carbs,
                fat: args.fat,
                saturated_fat: args.saturated_fat ?? null,
                polyunsaturated_fat: args.polyunsaturated_fat ?? null,
                monounsaturated_fat: args.monounsaturated_fat ?? null,
                trans_fat: args.trans_fat ?? null,
                cholesterol: args.cholesterol ?? null,
                sodium: args.sodium ?? null,
                potassium: args.potassium ?? null,
                dietary_fiber: args.fiber ?? null,
                sugars: args.sugar ?? null,
                vitamin_a: args.vitamin_a ?? null,
                vitamin_c: args.vitamin_c ?? null,
                calcium: args.calcium ?? null,
                iron: args.iron ?? null,
                caffeine_mg: args.caffeine_mg ?? null,
                alcohol_g: args.alcohol_g ?? null,
                added_sugars: args.added_sugars ?? null,
                water_ml: args.water_ml ?? null,
                glycemic_index: args.gi || null,
                // Not `|| null`: that quirk is for numerics, and it would turn
                // an explicit false into null.
                is_quick_food: args.is_quick_food === true,
                ...(args.estimate_confidence
                  ? {
                      source: 'ai_estimate',
                      ai_confidence: args.estimate_confidence,
                    }
                  : {}),
              });
              const v = food.default_variant;
              const reused = !!barcodeFood && barcodeFood.id === food?.id;
              const perServing = `${roundEnergy(v?.calories || 0)} kcal per ${formatServing(v?.serving_size || 100, v?.serving_unit || 'g')}`;
              let msg = reused
                ? `Food "${food.name}" already exists with that barcode and was reused as it is (${perServing}); the values you sent were not saved.`
                : `Food "${food.name}" created with ${perServing}.`;
              const ids = food?.id ? [`food_id: ${food.id}`] : [];
              if (v?.id) ids.push(`variant_id: ${v.id}`);
              if (mealType) {
                const entryDate = args.entry_date || todayInZone(tz);
                const entry = await foodEntryService.createFoodEntry(
                  userId,
                  actorUserIdFor(userId),
                  {
                    user_id: userId,
                    food_id: food.id,
                    variant_id: v?.id,
                    entry_date: entryDate,
                    quantity: loggedQuantity,
                    unit: loggedUnit,
                    meal_type_id: mealType.id,
                    entry_time: resolveEntryTime(
                      args.entry_time,
                      mealType,
                      entryDate,
                      tz
                    ),
                  }
                );
                msg += usesServingFields
                  ? ` Also logged ${loggedQuantity} ${loggedUnit} to ${mealType.name} for ${entryDate}.`
                  : ` Also logged to ${mealType.name} for ${entryDate}.`;
                if (entry?.id) ids.push(`entry_id: ${entry.id}`);
              }
              if (args.is_quick_food && !reused) {
                msg +=
                  ' Saved as Quick Add — hidden from your food list and search.';
              }
              // A barcode that matches an existing food returns that food
              // unchanged, so describe the returned variant, not the request.
              if (v?.source === 'ai_estimate') {
                msg += v.ai_confidence
                  ? ` The food is an AI estimate (${v.ai_confidence} confidence).`
                  : ' The food is an AI estimate.';
              }
              return formatConfirmation(
                ids.length > 0 ? `${msg}\n${ids.join(', ')}` : msg
              );
            }

            case 'search_meal': {
              const meals = await mealService.searchMeals(
                userId,
                args.meal_name
              );
              return formatList(
                meals,
                `Meal Search: "${args.meal_name}"`,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (m: any) => {
                  let text = `**${m.name}**`;
                  if (m.description) text += ` — ${m.description}`;
                  text += `\n  Foods: ${m.foods.length} items`;
                  if (m.foods.length > 0) {
                    text += ` (${m.foods
                      // eslint-disable-next-line @typescript-eslint/no-explicit-any
                      .map((f: any) =>
                        f.item_type === 'meal'
                          ? `[meal] ${f.child_meal_name || f.food_name}`
                          : f.food_name
                      )
                      .join(', ')})`;
                  }
                  text += `\n  ID: ${m.id}`;
                  return text;
                }
              );
            }

            case 'log_meal': {
              const mealType = await resolveMealType(
                userId,
                args.meal_type_id,
                args.meal_type
              );
              if (!mealType) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              if (!args.meal_id && !args.meal_name) {
                return ERRORS.VALIDATION(
                  'Either meal_id or meal_name must be provided'
                );
              }
              let mealId = args.meal_id;
              let mealName = args.meal_name || '';
              let mealTemplate: MealTemplateRef | undefined;
              if (!mealId && args.meal_name) {
                // Exact-insensitive name match over the server's substring
                // search (MCP's `name ILIKE $1 LIMIT 1`).
                const meals: MealTemplateRef[] = await mealService.searchMeals(
                  userId,
                  args.meal_name
                );
                const name = args.meal_name.toLowerCase();
                const match = meals.find(
                  (m) =>
                    typeof m.name === 'string' && m.name.toLowerCase() === name
                );
                if (!match) {
                  return ERRORS.VALIDATION(
                    `Meal "${args.meal_name}" not found.`
                  );
                }
                mealId = match.id;
                mealName = typeof match.name === 'string' ? match.name : '';
                mealTemplate = match;
              } else if (mealId) {
                try {
                  const meal: MealTemplateRef = await mealService.getMealById(
                    userId,
                    mealId
                  );
                  mealName = typeof meal.name === 'string' ? meal.name : '';
                  mealTemplate = meal;
                } catch (error) {
                  if (
                    error instanceof Error &&
                    error.message.includes('not found')
                  ) {
                    return ERRORS.VALIDATION(
                      `Meal with ID "${mealId}" not found.`
                    );
                  }
                  throw error;
                }
              }
              const portion = resolveMealLogPortion(
                mealTemplate,
                args.quantity || 1,
                args.unit || 'serving'
              );
              if (!portion.ok) {
                return portion.error;
              }
              const templateFoods =
                Array.isArray(mealTemplate?.foods) &&
                mealTemplate.foods.length > 0
                  ? (mealTemplate.foods as Parameters<
                      typeof foodEntryService.createFoodEntryMeal
                    >[2]['foods'])
                  : undefined;
              await foodEntryService.createFoodEntryMeal(
                userId,
                actorUserIdFor(userId),
                {
                  user_id: userId,
                  meal_template_id: mealId,
                  meal_type_id: mealType.id,
                  entry_date: args.entry_date,
                  name: mealName,
                  quantity: portion.quantity,
                  unit: portion.unit,
                  ...(templateFoods && portion.entryTotalServings !== undefined
                    ? { entry_total_servings: portion.entryTotalServings }
                    : {}),
                  ...(templateFoods ? { foods: templateFoods } : {}),
                  _clientMealModelVersion: 2,
                }
              );
              return formatConfirmation(
                `Meal "${mealName}" logged for ${mealType.name} on ${args.entry_date}.`
              );
            }

            case 'create_meal': {
              const parsedIngredients = parseMealIngredients(args.ingredients);
              if (!parsedIngredients.ok) {
                return parsedIngredients.error;
              }
              const resolved = await resolveMealIngredients(
                userId,
                parsedIngredients.ingredients
              );
              if (!resolved.ok) {
                return resolved.error;
              }
              const servingUnit = args.serving_unit ?? 'serving';
              const totalServings = args.total_servings ?? 1;
              const servingSize =
                servingUnit === 'serving' ? 1 : (args.serving_size ?? 1);
              const meal = await mealService.createMeal(userId, {
                name: args.meal_name,
                description: args.description ?? null,
                notes: args.notes ?? null,
                is_public: false,
                serving_size: servingSize,
                serving_unit: servingUnit,
                total_servings: totalServings,
                foods: resolved.foods,
              });
              const count = resolved.foods.length;
              const servingsText = formatMealServingsSummary(
                totalServings,
                servingSize,
                servingUnit
              );
              const perServing = formatPerServingMacros(
                resolved.totals,
                totalServings
              );
              const headline = `Meal template "${meal.name}" created with ${count} ${count === 1 ? 'ingredient' : 'ingredients'} (${servingsText}).${perServing ? ` ${perServing}` : ''}`;
              return formatConfirmation(
                meal.id ? `${headline}\nmeal_id: ${meal.id}` : headline
              );
            }

            case 'list_diary': {
              const date = args.entry_date || todayInZone(tz);
              const prefs = await preferenceService.getUserPreferences(
                actorUserIdFor(userId),
                userId
              );
              const eUnit = (prefs?.energy_unit as string) || 'kcal';
              const foodRows = await foodEntryService.getFoodEntriesByDate(
                actorUserIdFor(userId),
                userId,
                date
              );
              const mealRows =
                await foodEntryMealRepository.getFoodEntryMealsByDate(
                  userId,
                  date
                );

              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const foodEntries = foodRows.map((row: any) => {
                const quantity = Number(row.quantity);
                const storedUnit = row.unit || 'g';
                const isLegacyAmbiguous = isAmbiguousLegacyFoodUnit(storedUnit);
                const isServingCount =
                  normalizeFoodUnit(storedUnit) === 'serving';
                const compatibleUnit =
                  isServingCount ||
                  normalizeServingUnit(storedUnit) ===
                    normalizeServingUnit(row.serving_unit);
                const consumedQuantity =
                  isServingCount &&
                  normalizeFoodUnit(row.serving_unit) !== 'serving'
                    ? quantity * Number(row.serving_size)
                    : quantity;
                const scaled =
                  !isLegacyAmbiguous && compatibleUnit
                    ? scaleNutritionForConsumedAmount(
                        consumedQuantity,
                        row.serving_size,
                        row
                      )
                    : null;
                const calories = scaled?.calories;
                const displayCalories =
                  calories !== null && calories !== undefined && eUnit === 'kJ'
                    ? convertEnergy(calories, 'kcal', 'kJ')
                    : calories;

                return {
                  id: row.id,
                  food_name: row.food_name,
                  quantity,
                  unit: storedUnit,
                  meal_type: row.meal_type ? String(row.meal_type) : 'snacks',
                  meal_type_id: row.meal_type_id
                    ? String(row.meal_type_id)
                    : undefined,
                  entry_type: 'food_entry' as const,
                  nutrition_warning:
                    isLegacyAmbiguous || !compatibleUnit
                      ? 'Nutrition is not included because this legacy entry has an ambiguous unit. Correct it explicitly with quantity and unit.'
                      : undefined,
                  // Unrounded, so the day total is the sum of exact values
                  // (like the other tools); rounded when printed.
                  energy:
                    scaled && isSet(row.calories)
                      ? Number(displayCalories)
                      : undefined,
                };
              });

              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const mealEntries = mealRows.map((row: any) => ({
                id: row.id,
                meal_name: row.name,
                quantity: Number(row.quantity),
                unit:
                  typeof row.unit === 'string' && row.unit.trim() !== ''
                    ? row.unit
                    : 'serving',
                meal_type: row.meal_type ? String(row.meal_type) : 'snacks',
                meal_type_id: row.meal_type_id
                  ? String(row.meal_type_id)
                  : undefined,
                entry_type: 'food_entry_meal' as const,
              }));

              const allEntries = [...foodEntries, ...mealEntries];
              const dateLabel = args.entry_date || 'Today';
              let text = `# Food Diary: ${dateLabel}\n\n`;

              if (allEntries.length === 0) {
                text += 'No entries found for this date.';
              } else {
                const grouped: Record<string, typeof allEntries> = {};
                for (const entry of allEntries) {
                  const mt = entry.meal_type || 'other';
                  if (!grouped[mt]) grouped[mt] = [];
                  grouped[mt].push(entry);
                }

                let totalEnergy = 0;
                for (const [mealType, entries] of Object.entries(grouped)) {
                  text += `## ${mealType.charAt(0).toUpperCase() + mealType.slice(1)}\n`;
                  for (const entry of entries) {
                    if (entry.entry_type === 'food_entry') {
                      text += `- **${entry.food_name}** — ${entry.quantity} ${entry.unit}`;
                      if (
                        entry.energy !== undefined &&
                        Number.isFinite(entry.energy)
                      ) {
                        text += ` (${roundEnergy(entry.energy)} ${eUnit})`;
                        totalEnergy += entry.energy;
                      } else if (entry.nutrition_warning) {
                        text += `\n  Warning: ${entry.nutrition_warning}`;
                      }
                      text += `\n  ID: ${entry.id} | Type: food_entry`;
                      if (entry.meal_type_id) {
                        text += ` | Meal type: ${entry.meal_type} (${entry.meal_type_id})`;
                      }
                      text += '\n';
                    } else {
                      const amountLabel =
                        normalizePortionUnit(entry.unit) === 'serving'
                          ? `${entry.quantity}x`
                          : `${entry.quantity} ${entry.unit}`;
                      text += `- **${entry.meal_name}** (meal template) — ${amountLabel}`;
                      text += `\n  ID: ${entry.id} | Type: food_entry_meal`;
                      if (entry.meal_type_id) {
                        text += ` | Meal type: ${entry.meal_type} (${entry.meal_type_id})`;
                      }
                      text += '\n';
                    }
                  }
                  text += '\n';
                }

                if (totalEnergy > 0) {
                  text += `---\n**Total Energy:** ${roundEnergy(totalEnergy)} ${eUnit}`;
                }
              }

              return text;
            }

            case 'delete_entry': {
              let entryId = args.entry_id;
              let entryType = args.entry_type;
              if (!entryId) {
                if (!args.food_name) {
                  return ERRORS.MISSING_PARAMS(['entry_id or food_name']);
                }
                const resolved = await resolveFoodEntryByName(
                  userId,
                  tz,
                  {
                    foodName: args.food_name,
                    entryDate: args.entry_date,
                    mealType: args.meal_type,
                    mealTypeId: args.meal_type_id,
                  },
                  true
                );
                if (!resolved.ok) {
                  return ERRORS.VALIDATION(resolved.message);
                }
                entryId = resolved.entryId;
                entryType = 'food_entry';
              }
              try {
                if ((entryType ?? 'food_entry') === 'food_entry') {
                  await foodEntryService.deleteFoodEntry(userId, entryId);
                } else {
                  await foodEntryService.deleteFoodEntryMeal(userId, entryId);
                }
              } catch (error) {
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND('Entry', entryId);
                }
                throw error;
              }
              return formatConfirmation('Entry deleted.');
            }

            case 'set_food_notes': {
              if (!args.food_id && !args.food_name) {
                return ERRORS.VALIDATION(
                  'Either food_id or food_name must be provided'
                );
              }
              let notesFoodId = args.food_id;
              let notesFoodName = args.food_name;
              if (!notesFoodId) {
                const row = await findFoodByExactName(
                  userId,
                  args.food_name ?? ''
                );
                if (!row) {
                  return ERRORS.VALIDATION(
                    `Food "${args.food_name}" not found.`
                  );
                }
                notesFoodId = row.id;
                notesFoodName = row.name;
              } else {
                const row = await foodRepository.getFoodById(
                  notesFoodId,
                  userId
                );
                if (!row) {
                  return ERRORS.NOT_FOUND(
                    'Food',
                    args.food_id || args.food_name || 'unknown'
                  );
                }
                notesFoodName = row.name;
              }
              try {
                // The service rejects a food the user does not own, so a
                // shared or public food cannot be edited through here.
                // sanitizeNotes turns an empty string into NULL, which is how
                // clearing is expressed: the tool layer strips null arguments
                // before validation, so null can never reach here.
                await foodCoreService.updateFood(userId, notesFoodId!, {
                  notes: args.notes ?? '',
                });
              } catch (err) {
                // updateFood throws Forbidden for a food the user does not
                // own, which is a normal outcome for a shared or public food.
                const message =
                  err instanceof Error ? err.message : String(err);
                return message.toLowerCase().includes('forbidden')
                  ? ERRORS.FORBIDDEN(
                      `You can only edit notes on your own foods (${notesFoodName}).`
                    )
                  : ERRORS.DB_ERROR(err);
              }
              return args.notes?.trim()
                ? `Saved the note on ${notesFoodName}.`
                : `Cleared the note on ${notesFoodName}.`;
            }

            case 'delete_food': {
              if (!args.food_id && !args.food_name) {
                return ERRORS.VALIDATION(
                  'Either food_id or food_name must be provided'
                );
              }
              let foodId = args.food_id;
              let name = args.food_name;
              if (!foodId) {
                const row = await findFoodByExactName(
                  userId,
                  args.food_name ?? ''
                );
                if (!row) {
                  return ERRORS.VALIDATION(
                    `Food "${args.food_name}" not found.`
                  );
                }
                foodId = row.id;
                name = row.name;
              } else {
                const row = await foodRepository.getFoodById(foodId, userId);
                if (!row) {
                  return ERRORS.NOT_FOUND(
                    'Food',
                    args.food_id || args.food_name || 'unknown'
                  );
                }
                name = row.name;
              }
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              let result: any;
              try {
                // 'delete' deliberately, never 'delete_with_history': the
                // assistant removes the food from the library, it does not get
                // to destroy logged history on a casual "delete this food".
                result = await foodCoreService.deleteFood(
                  userId,
                  String(foodId),
                  'delete'
                );
              } catch (error) {
                if (
                  error instanceof Error &&
                  (error.message.includes('not found') ||
                    error.message.includes('Forbidden'))
                ) {
                  return ERRORS.NOT_FOUND(
                    'Food',
                    args.food_id || args.food_name || 'unknown'
                  );
                }
                throw error;
              }
              if (result.status === 'hidden') {
                // Named drift: other users still reference this food, so the
                // server hides it instead of deleting (MCP hit an FK
                // violation here and returned a DB error).
                return formatConfirmation(
                  `Food "${name}" hidden (marked as quick food). Existing references remain.`
                );
              }
              return formatConfirmation(
                `Food "${name}" deleted (including variants). Your logged diary entries are preserved.`
              );
            }

            case 'update_entry': {
              // Name resolution never narrows by meal_type here: for updates
              // the meal selector is the TARGET the entry moves to, not a
              // filter on the source.
              let entryId = args.entry_id;
              let entryType = args.entry_type ?? 'food_entry';
              if (!entryId) {
                if (!args.food_name) {
                  return ERRORS.MISSING_PARAMS(['entry_id or food_name']);
                }
                const resolved = await resolveFoodEntryByName(
                  userId,
                  tz,
                  { foodName: args.food_name, entryDate: args.entry_date },
                  false
                );
                if (!resolved.ok) {
                  return ERRORS.VALIDATION(resolved.message);
                }
                entryId = resolved.entryId;
                entryType = 'food_entry';
              }
              const mealType =
                args.meal_type_id || args.meal_type
                  ? await resolveMealType(
                      userId,
                      args.meal_type_id,
                      args.meal_type
                    )
                  : undefined;
              if (mealType === null) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              const mealTypeUpdate = mealType
                ? { meal_type_id: mealType.id }
                : {};
              let entryQuantity = args.quantity;
              let entryUnit = args.unit;
              let replacementVariantId: string | undefined;
              if (entryType === 'food_entry' && entryUnit !== undefined) {
                if (isAmbiguousLegacyFoodUnit(entryUnit)) {
                  return ERRORS.VALIDATION(
                    `Unit "${entryUnit}" is ambiguous because it includes a reference serving size. Use a consumed unit such as {"quantity":75,"unit":"g"}, or an explicit serving count such as {"quantity":0.75,"unit":"serving"}.`
                  );
                }
                const existingEntry = await foodRepository.getFoodEntryById(
                  entryId,
                  userId
                );
                if (!existingEntry) return ERRORS.NOT_FOUND('Entry', entryId);
                let requestedQuantity =
                  entryQuantity ?? Number(existingEntry.quantity);
                // With no supplied quantity, changing the unit must preserve
                // the consumed amount. Convert the stored canonical amount
                // into the requested representation before reconciling it
                // back to the variant unit.
                if (entryQuantity === undefined) {
                  if (
                    normalizeFoodUnit(entryUnit) === 'serving' &&
                    normalizeFoodUnit(existingEntry.serving_unit) !== 'serving'
                  ) {
                    const servingSize = Number(existingEntry.serving_size);
                    if (Number.isFinite(servingSize) && servingSize > 0) {
                      requestedQuantity /= servingSize;
                    }
                  } else {
                    const conversionFactor = getConversionFactor(
                      normalizeFoodUnit(existingEntry.serving_unit),
                      normalizeFoodUnit(entryUnit)
                    );
                    if (conversionFactor !== null) {
                      requestedQuantity /= conversionFactor;
                    }
                  }
                }
                let reconciled = resolveFoodPortion({
                  quantity: requestedQuantity,
                  unit: entryUnit,
                  variants: [existingEntry],
                  explicitVariant: existingEntry,
                });
                // Keep the historical reference whenever it can represent the edit.
                // An explicit new amount may select another saved reference (e.g.
                // slices -> grams); the service then refreshes that variant's snapshot.
                if (
                  !reconciled.ok &&
                  entryQuantity !== undefined &&
                  existingEntry.food_id
                ) {
                  const variants = await foodRepository.getFoodVariantsByFoodId(
                    existingEntry.food_id,
                    userId
                  );
                  const alternative = resolveFoodPortion({
                    quantity: entryQuantity,
                    unit: entryUnit,
                    variants: variants ?? [],
                  });
                  if (alternative.ok && alternative.variant.id) {
                    reconciled = alternative;
                    replacementVariantId = alternative.variant.id;
                  }
                }
                if (!reconciled.ok)
                  return ERRORS.VALIDATION(reconciled.message);
                entryQuantity = reconciled.quantity;
                entryUnit = reconciled.unit;
              }
              let quantityChanged = entryQuantity !== undefined;
              let unitChanged = entryUnit !== undefined;
              // For a food_entry the type is written whenever a selector is
              // present; for a food_entry_meal it is refined below against the
              // container's current meal_type_id so unchanged categories are
              // not reported as changed.
              let mealTypeChanged = mealType !== undefined;
              try {
                if (entryType === 'food_entry') {
                  await foodEntryService.updateFoodEntry(
                    userId,
                    actorUserIdFor(userId),
                    entryId,
                    {
                      ...(replacementVariantId
                        ? { variant_id: replacementVariantId }
                        : {}),
                      quantity: entryQuantity,
                      unit: entryUnit,
                      ...(args.entry_time !== undefined
                        ? { entry_time: args.entry_time }
                        : {}),
                      ...mealTypeUpdate,
                    },
                    {
                      preserveSnapshot: true,
                      ...(args.entry_time !== undefined ||
                      mealType !== undefined
                        ? { syncParentMeal: true }
                        : {}),
                    }
                  );
                } else {
                  // Lightweight parent read (no components) to decide whether
                  // the quantity/unit actually change. A redundant quantity or
                  // unit copied from list_diary (or a plain no-op) must never
                  // trigger the destructive delete-and-rebuild path — only a
                  // real quantity/unit change does.
                  const existingMeta =
                    await foodEntryService.getFoodEntryMealMeta(
                      userId,
                      entryId
                    );
                  if (!existingMeta) {
                    return ERRORS.NOT_FOUND('Entry', entryId);
                  }
                  quantityChanged =
                    args.quantity !== undefined &&
                    Number(args.quantity) !== Number(existingMeta.quantity);
                  unitChanged =
                    args.unit !== undefined && args.unit !== existingMeta.unit;
                  mealTypeChanged =
                    mealType !== undefined &&
                    mealType.id !== existingMeta.meal_type_id;

                  if (!quantityChanged && !unitChanged) {
                    // No effective quantity/unit change: metadata-only edits
                    // (category and/or time of day), or a genuine no-op.
                    const timeChanged =
                      args.entry_time !== undefined &&
                      fullTime(args.entry_time) !==
                        fullTime(existingMeta.entry_time ?? '');
                    if (!mealTypeChanged && !timeChanged) {
                      return formatConfirmation(
                        'Entry already has the requested values.'
                      );
                    }
                    const done: string[] = [];
                    if (
                      mealTypeChanged &&
                      timeChanged &&
                      mealType &&
                      args.entry_time !== undefined
                    ) {
                      // Both fields in one transaction, so a failure leaves
                      // neither changed.
                      await foodEntryService.updateFoodEntryMealMetadata(
                        userId,
                        actorUserIdFor(userId),
                        entryId,
                        { mealTypeId: mealType.id, entryTime: args.entry_time }
                      );
                      return formatConfirmation(
                        `Entry updated: meal type to ${mealType.name}, time to ${args.entry_time.slice(0, 5)}.`
                      );
                    }
                    if (mealTypeChanged) {
                      if (!mealType) {
                        return ERRORS.VALIDATION(
                          'Meal type could not be resolved.'
                        );
                      }
                      await foodEntryService.moveFoodEntryMealToMealType(
                        userId,
                        actorUserIdFor(userId),
                        entryId,
                        mealType.id
                      );
                      done.push(`meal type to ${mealType.name}`);
                    }
                    if (timeChanged && args.entry_time !== undefined) {
                      await foodEntryService.setFoodEntryMealTime(
                        userId,
                        actorUserIdFor(userId),
                        entryId,
                        args.entry_time
                      );
                      done.push(`time to ${args.entry_time.slice(0, 5)}`);
                    }
                    return formatConfirmation(
                      `Entry updated: ${done.join(', ')}.`
                    );
                  }

                  // Real quantity/unit change: round-trip the template link and
                  // component foods so the server's edit path rescales
                  // components instead of detaching them.
                  const existing =
                    await foodEntryService.getFoodEntryMealWithComponents(
                      userId,
                      entryId
                    );
                  if (!existing) {
                    return ERRORS.NOT_FOUND('Entry', entryId);
                  }
                  await foodEntryService.updateFoodEntryMeal(
                    userId,
                    actorUserIdFor(userId),
                    entryId,
                    {
                      meal_template_id: existing.meal_template_id,
                      entry_date: dayString(existing.entry_date),
                      quantity: args.quantity ?? existing.quantity,
                      unit: args.unit ?? existing.unit,
                      ...(args.entry_time !== undefined
                        ? { entry_time: args.entry_time }
                        : {}),
                      ...mealTypeUpdate,
                      foods: existing.foods,
                    }
                  );
                }
              } catch (error) {
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND('Entry', entryId);
                }
                throw error;
              }
              const updates = [
                quantityChanged ? `quantity to ${entryQuantity}` : '',
                unitChanged ? `unit to ${entryUnit}` : '',
                mealTypeChanged ? `meal type to ${mealType?.name}` : '',
                args.entry_time !== undefined
                  ? `time to ${args.entry_time.slice(0, 5)}`
                  : '',
              ].filter(Boolean);
              if (
                quantityChanged &&
                unitChanged &&
                !mealTypeChanged &&
                args.entry_time === undefined
              ) {
                return formatConfirmation(
                  `Entry updated to ${entryQuantity} ${entryUnit}.`
                );
              }
              return formatConfirmation(
                `Entry updated: ${updates.join(', ')}.`
              );
            }

            case 'set_food_barcode': {
              const updatedFood = await foodCoreService.updateFood(
                userId,
                args.food_id,
                { barcode: args.barcode }
              );
              return formatConfirmation(
                `Barcode for "${updatedFood.name}" updated to ${args.barcode}.`
              );
            }

            case 'update_food': {
              if (!args.new_name && !args.brand) {
                return ERRORS.MISSING_PARAMS(['new_name (or brand)']);
              }
              let renameId = args.food_id;
              if (!renameId) {
                if (!args.food_name) {
                  return ERRORS.MISSING_PARAMS(['food_id (or food_name)']);
                }
                // Only the user's own foods can be changed, so search those
                // alone: public foods could otherwise fill the search window.
                const own = (
                  await findFoodsByExactName(userId, args.food_name, {
                    mine: true,
                  })
                ).filter(
                  (r: { user_id?: string | null }) => r.user_id === userId
                );
                if (own.length > 1) {
                  return ERRORS.VALIDATION(
                    `Several of your foods are named "${args.food_name}"; nothing was changed. Call update_food again with the food_id of the one meant:\n${formatCloseMatches(own)}`
                  );
                }
                const row = own[0];
                if (!row) {
                  const close = await findCloseFoodMatches(
                    userId,
                    args.food_name,
                    { ownOnly: true }
                  );
                  // A public or shared food with that name cannot be changed.
                  const named = await findFoodsByExactName(
                    userId,
                    args.food_name
                  );
                  const notOwn =
                    named.length > 0
                      ? ` A food you do not own is named "${args.food_name}"; it cannot be changed.`
                      : '';
                  return ERRORS.VALIDATION(
                    close.length > 0
                      ? `None of your foods is named exactly "${args.food_name}"; nothing was changed.${notOwn} Close matches among your foods:\n${formatCloseMatches(close)}\nAsk the user whether one of them is the food meant before calling update_food with its food_id.`
                      : `None of your foods is named "${args.food_name}"; nothing was changed.${notOwn}`
                  );
                }
                renameId = row.id as string;
              }
              const before = await foodRepository.getFoodById(renameId, userId);
              if (!before) {
                return ERRORS.NOT_FOUND('Food', renameId);
              }
              if (before.user_id !== userId) {
                return ERRORS.FORBIDDEN(
                  `You can only change your own foods (${before.name}).`
                );
              }
              const renames =
                args.new_name !== undefined && args.new_name !== before.name;
              const rebrands =
                args.brand !== undefined && args.brand !== before.brand;
              if (!renames && !rebrands) {
                return `No change: "${before.name}" already has that ${args.new_name && args.brand ? 'name and brand' : args.new_name ? 'name' : 'brand'}.`;
              }
              if (renames) {
                // Two of the user's foods with one name would make every
                // lookup by name ambiguous; a change of case on the same food
                // is fine, and public foods of others do not count.
                const clash = (
                  await findFoodsByExactName(userId, args.new_name!, {
                    mine: true,
                  })
                ).find(
                  (r: { id: string; user_id?: string | null }) =>
                    r.id !== renameId && r.user_id === userId
                );
                if (clash) {
                  return ERRORS.VALIDATION(
                    `Another food is already named "${clash.name}" (food_id: ${clash.id}). Nothing was changed.`
                  );
                }
              }
              let renamed: Awaited<
                ReturnType<typeof foodCoreService.updateFood>
              >;
              try {
                renamed = await foodCoreService.updateFood(userId, renameId, {
                  name: renames ? args.new_name : undefined,
                  brand: rebrands ? args.brand : undefined,
                });
              } catch (err) {
                const message =
                  err instanceof Error ? err.message : String(err);
                return message.toLowerCase().includes('forbidden')
                  ? ERRORS.FORBIDDEN(
                      `You can only change your own foods (${before.name}).`
                    )
                  : ERRORS.DB_ERROR(err);
              }
              const changes = [
                renames && `renamed "${before.name}" to "${renamed.name}"`,
                rebrands && `set the brand to "${renamed.brand}"`,
              ].filter(Boolean);
              return formatConfirmation(
                `Updated the food: ${changes.join(' and ')}. Its food_id (${renameId}) and variants are unchanged; past diary entries keep the name they were logged with.`
              );
            }

            case 'update_food_variant': {
              if (!args.food_id && !args.variant_id) {
                // MCP quirk: this guard threw a plain error whose message
                // does not contain 'not found', so it surfaced as a DB
                // error — ported as-is.
                return ERRORS.DB_ERROR();
              }
              let variantId = args.variant_id;
              if (!variantId) {
                // The guard above ensures one of the two is set, but narrow
                // explicitly so the repository keeps its non-null contract.
                if (!args.food_id) {
                  return ERRORS.DB_ERROR();
                }
                const food = await foodRepository.getFoodById(
                  args.food_id,
                  userId
                );
                if (
                  !food ||
                  food.user_id !== userId ||
                  !food.default_variant?.id
                ) {
                  return ERRORS.VALIDATION(
                    `Default variant for food_id "${args.food_id}" not found or not editable.`
                  );
                }
                variantId = food.default_variant.id;
              }
              const variant = await foodRepository.getFoodVariantById(
                variantId,
                userId
              );
              const parentFood = variant
                ? await foodRepository.getFoodById(variant.food_id, userId)
                : null;
              if (!variant || !parentFood || parentFood.user_id !== userId) {
                return ERRORS.VALIDATION(
                  `Food variant "${variantId}" not found or not editable.`
                );
              }
              if (args.food_id && variant.food_id !== args.food_id) {
                // MCP quirk: "does not belong" threw and surfaced as a DB
                // error — ported as-is.
                return ERRORS.DB_ERROR();
              }

              const updates: Record<string, unknown> = {};
              const fieldMap: Record<string, string> = {
                serving_size: 'serving_size',
                serving_unit: 'serving_unit',
                calories: 'calories',
                protein: 'protein',
                carbs: 'carbs',
                fat: 'fat',
                saturated_fat: 'saturated_fat',
                polyunsaturated_fat: 'polyunsaturated_fat',
                monounsaturated_fat: 'monounsaturated_fat',
                trans_fat: 'trans_fat',
                cholesterol: 'cholesterol',
                sodium: 'sodium',
                potassium: 'potassium',
                fiber: 'dietary_fiber',
                sugar: 'sugars',
                vitamin_a: 'vitamin_a',
                vitamin_c: 'vitamin_c',
                calcium: 'calcium',
                iron: 'iron',
                caffeine_mg: 'caffeine_mg',
                alcohol_g: 'alcohol_g',
                added_sugars: 'added_sugars',
                water_ml: 'water_ml',
                gi: 'glycemic_index',
              };
              for (const [inputField, dbField] of Object.entries(fieldMap)) {
                const value = (args as Record<string, unknown>)[inputField];
                if (value !== undefined) {
                  updates[dbField] = value;
                }
              }
              if (Object.keys(updates).length === 0) {
                // MCP quirk: "at least one field" threw and surfaced as a
                // DB error — ported as-is.
                return ERRORS.DB_ERROR();
              }

              const updated = await foodRepository.updateFoodVariant(
                variantId,
                updates,
                userId
              );
              if (args.update_existing_entries) {
                await foodCoreService.updateFoodEntriesSnapshot(
                  userId,
                  String(variant.food_id),
                  String(variantId)
                );
              }
              return formatConfirmation(
                `Food variant updated for "${parentFood.name}" (${roundEnergy(updated.calories ?? 0)} kcal per ${formatServing(updated.serving_size ?? '?', updated.serving_unit)}).`
              );
            }

            case 'copy_from_yesterday': {
              // MCP's defaults: target falls back to today, source to
              // yesterday-of-today (not yesterday-of-target).
              const targetDate = args.target_date || todayInZone(tz);
              const sourceDate =
                args.source_date || addDays(todayInZone(tz), -1);
              const mealType =
                args.meal_type_id || args.meal_type
                  ? await resolveMealType(
                      userId,
                      args.meal_type_id,
                      args.meal_type
                    )
                  : undefined;
              if (mealType === null) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              const copied = mealType
                ? await foodEntryService.copyFoodEntries(
                    userId,
                    actorUserIdFor(userId),
                    sourceDate,
                    mealType.id,
                    targetDate,
                    mealType.id
                  )
                : await foodEntryService.copyAllFoodEntries(
                    userId,
                    actorUserIdFor(userId),
                    sourceDate,
                    targetDate
                  );
              if (copied.length === 0) {
                return formatConfirmation(
                  'No entries found to copy from the source date.'
                );
              }
              return formatConfirmation(
                `Copied ${copied.length} entries to ${targetDate}.`
              );
            }

            case 'save_as_meal_template': {
              const mealType =
                args.meal_type_id || args.meal_type
                  ? await resolveMealType(
                      userId,
                      args.meal_type_id,
                      args.meal_type
                    )
                  : undefined;
              if (!mealType) {
                return ERRORS.VALIDATION(
                  `Meal type "${args.meal_type_id ?? args.meal_type}" was not found or is not available to this user.`
                );
              }
              const hasCustomServings =
                args.total_servings !== undefined ||
                args.serving_size !== undefined ||
                args.serving_unit !== undefined;
              const servingUnit = args.serving_unit ?? 'serving';
              const totalServings = args.total_servings ?? 1;
              const servingSize =
                servingUnit === 'serving' ? 1 : (args.serving_size ?? 1);
              const meal = await mealService.createMealFromDiaryEntries(
                userId,
                args.entry_date,
                mealType.id,
                args.meal_name,
                args.description ?? null,
                false,
                null,
                1,
                totalServings,
                servingSize,
                servingUnit,
                args.notes ?? null
              );
              // createMealFromDiaryEntries returns the meal without its
              // foods; re-fetch for the item count.
              const saved = await mealService.getMealById(userId, meal.id);
              const servingsSuffix = hasCustomServings
                ? ` (${formatMealServingsSummary(totalServings, servingSize, servingUnit)})`
                : '';
              return formatConfirmation(
                `Meal template "${meal.name}" saved with ${saved.foods.length} food items${servingsSuffix}.`
              );
            }

            case 'log_water': {
              await measurementService.logWaterIntakeAmount(
                userId,
                actorUserIdFor(userId),
                args.entry_date,
                args.amount_ml
              );
              return formatConfirmation(
                `Logged ${args.amount_ml}ml water for ${args.entry_date}.`
              );
            }

            case 'get_nutritional_summary': {
              const range = foodDateRange(args, tz);
              if (range.error) return ERRORS.VALIDATION(range.error);
              const summary = await getNutritionalSummaryRows(
                userId,
                range.startDate,
                range.endDate
              );
              const eUnit =
                summary.length > 0 ? summary[0].energy_unit : 'kcal';
              return formatList(
                summary,
                `Nutritional Summary (${range.startDate} to ${range.endDate})`,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (s: any) => {
                  let text = `**${s.entry_date}**:\n`;
                  text += `  Macros: ${s.calories} ${eUnit} | P: ${s.protein}g | C: ${s.carbs}g | F: ${s.fat}g\n`;
                  text += `  Fiber: ${s.fiber}g | Sugar: ${s.sugar}g | Sodium: ${s.sodium}mg\n`;
                  if (s.saturated_fat || s.cholesterol || s.potassium) {
                    text += `  Other: SatFat: ${s.saturated_fat}g | Chol: ${s.cholesterol}mg | Potas: ${s.potassium}mg`;
                  }
                  if (s.nutrition_warning) {
                    text += `\n  Warning: ${s.nutrition_warning}`;
                  }
                  return text;
                }
              );
            }

            case 'get_water_history': {
              const range = waterHistoryDateRange(args, tz);
              if (range.error) return ERRORS.VALIDATION(range.error);
              const history = await getWaterHistoryRows(
                userId,
                range.startDate,
                range.endDate
              );
              return formatList(
                history,
                'Water Intake History',
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (h: any) => `**${h.entry_date}**: ${h.amount} ${h.unit}`
              );
            }

            default:
              return ERRORS.INVALID_ACTION(
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                String((args as any).action),
                VALID_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Food Tool] Error:', error);
          if (
            error instanceof ValidationError ||
            (error instanceof Error &&
              (error.message.includes('not found') ||
                error.message.includes('Forbidden')))
          ) {
            return ERRORS.VALIDATION(error.message);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_list_foods: tool({
      description:
        'Returns a paginated food catalog for the authenticated user, including variants.',
      inputSchema: listFoodsSchema,
      execute: async (rawArgs) => {
        const parsed = listFoodsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { limit, offset } = normalizePagination(
            parsed.data.limit,
            parsed.data.offset
          );
          const search = parsed.data.search?.trim() || undefined;
          const [rows, totalCount] = await Promise.all([
            foodRepository.getFoodsWithPagination(
              search,
              null,
              userId,
              limit,
              offset,
              null
            ),
            foodRepository.countFoods(search, null, userId),
          ]);
          const data = buildPaginatedResult(
            rows.map(projectCatalogFood),
            totalCount,
            offset
          );
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Food Tool] sparky_list_foods error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Food', 'unknown');
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_food_details: tool({
      description:
        'Returns full details for one food by food_id, including available variants.',
      inputSchema: getFoodDetailsSchema,
      execute: async (rawArgs) => {
        const parsed = getFoodDetailsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const food = await foodCoreService.getFoodById(
            userId,
            parsed.data.food_id
          );
          const variants = await foodRepository.getFoodVariantsByFoodId(
            parsed.data.food_id,
            userId
          );
          const { default_variant: _defaultVariant, ...rest } = food;
          const compacted = compactRecord(rest, CATALOG_FOOD_DROP);
          // The note is returned in full here, unlike the catalog listings.
          // set_food_notes replaces the stored note outright, so appending to
          // one means reading it first — and reading a truncated preview would
          // write back a note with its tail cut off.
          const data = {
            ...compacted,
            variants: variants.map((v: Record<string, unknown>) =>
              compactRecord({ ...v }, VARIANT_DROP)
            ),
          };
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Food Tool] sparky_get_food_details error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Food', parsed.data.food_id);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_search_foods: tool({
      description: `Searches foods by name for the authenticated user. Each food carries times_used and last_used: how often and when the user last logged it in the last ${FOOD_USAGE_WINDOW_DAYS} days (0/null if not). By default close name matches the user logs most come first; prefer those unless the user names another.`,
      inputSchema: searchFoodsSchema,
      execute: async (rawArgs) => {
        const parsed = searchFoodsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { limit, offset } = normalizePagination(
            parsed.data.limit,
            parsed.data.offset
          );
          const result = await foodRepository.searchFoodsWithUsage(userId, {
            searchTerm: parsed.data.query,
            ...usageWindow(todayInZone(tz)),
            sort: parsed.data.sort ?? 'auto',
            usedOnly: parsed.data.used_only === true,
            limit,
            offset,
          });
          const data = buildPaginatedResult(
            result.rows.map((row) => ({
              ...projectCatalogFood(row),
              // Explicit 0/null: compactRecord drops a null last_used.
              times_used: Number(row.times_used) || 0,
              last_used: row.last_used ?? null,
            })),
            result.totalCount,
            offset
          );
          return formatJsonResult({
            ...data,
            usage_window_days: FOOD_USAGE_WINDOW_DAYS,
            used_count: result.usedCount,
          });
        } catch (error) {
          log('error', '[Food Tool] sparky_search_foods error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Food', parsed.data.query);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_food_diary: tool({
      description:
        'Returns entry-level food diary data for a specific date or date range.' +
        DIARY_NUTRIENTS_NOTE +
        ' For day totals use sparky_get_nutrition_summary; for what is left against the goals, sparky_get_day_status.',
      inputSchema: foodDiaryDateRangeSchema,
      execute: async (rawArgs) => {
        const parsed = foodDiaryDateRangeSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const range = foodDateRange(parsed.data, tz);
          if (range.error) return ERRORS.VALIDATION(range.error);
          const { startDate, endDate } = range;
          const { limit, offset } = normalizePagination(
            parsed.data.limit,
            parsed.data.offset
          );
          const foodEntries = await foodEntryService.getFoodEntriesByDateRange(
            actorUserIdFor(userId),
            userId,
            startDate,
            endDate
          );
          const mealEntries =
            await foodEntryMealRepository.getFoodEntryMealsByDateRange(
              userId,
              startDate,
              endDate
            );
          const ordered = [
            ...foodEntries.map((entry: Record<string, unknown>) => ({
              kind: 'food' as const,
              entry,
            })),
            ...mealEntries.map((entry: Record<string, unknown>) => ({
              kind: 'meal' as const,
              entry,
            })),
          ].sort((left, right) => {
            const leftKey = `${left.entry.entry_date ?? ''}|${left.entry.entry_time ?? ''}|${left.entry.id ?? ''}`;
            const rightKey = `${right.entry.entry_date ?? ''}|${right.entry.entry_time ?? ''}|${right.entry.id ?? ''}`;
            return leftKey.localeCompare(rightKey);
          });
          const carbBasis = await getUserCarbDisplayBasis(userId);
          const adjustEntryCarbs = (entry: Record<string, unknown>) => {
            if (carbBasis !== 'excluding_fiber') return entry;
            return {
              ...entry,
              carbs: toDisplayCarbs(
                Number(entry.carbs ?? 0),
                Number(entry.dietary_fiber ?? 0),
                'excluding_fiber'
              ),
            };
          };
          const page = ordered.slice(offset, offset + limit);
          const hasMore = offset + page.length < ordered.length;
          const data = {
            start_date: startDate,
            end_date: endDate,
            carb_display_basis: carbBasis,
            food_entries: page
              .filter((item) => item.kind === 'food')
              .map((item) =>
                adjustEntryCarbs(
                  projectFoodDiaryEntry(item.entry, DIARY_ENTRY_DROP)
                )
              ),
            meal_entries: page
              .filter((item) => item.kind === 'meal')
              .map((item) =>
                adjustEntryCarbs(compactRecord(item.entry, DIARY_MEAL_DROP))
              ),
            total_count: ordered.length,
            has_more: hasMore,
            next_offset: hasMore ? offset + page.length : null,
            totals_scope: 'page',
          };
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Food Tool] sparky_get_food_diary error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Food diary',
              parsed.data.date || parsed.data.start_date || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_nutrition_summary: tool({
      description:
        'Returns nutrition summary rows for a specific date or date range.',
      inputSchema: foodDateRangeSchema,
      execute: async (rawArgs) => {
        const parsed = foodDateRangeSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const range = foodDateRange(parsed.data, tz);
          if (range.error) return ERRORS.VALIDATION(range.error);
          const data = await getNutritionalSummaryRows(
            userId,
            range.startDate,
            range.endDate
          );
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Food Tool] sparky_get_nutrition_summary error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Nutrition summary',
              parsed.data.date || parsed.data.start_date || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_recent_food_entries: tool({
      description:
        'Returns recent entry-level food diary rows for the authenticated user.' +
        DIARY_NUTRIENTS_NOTE,
      inputSchema: recentFoodEntriesSchema,
      execute: async (rawArgs) => {
        const parsed = recentFoodEntriesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const limit = Math.min(Math.max(parsed.data.limit ?? 50, 1), 200);
          const rows = await foodRepository.getRecentFoodEntries(userId, limit);
          const data = rows.map((r: Record<string, unknown>) =>
            projectFoodDiaryEntry(r, FULL_ENTRY_DROP)
          );
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Food Tool] sparky_get_recent_food_entries error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Food entries', 'recent');
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_food_usage: tool({
      description:
        'Shows where a specific food_id was used in the diary.' +
        DIARY_NUTRIENTS_NOTE,
      inputSchema: foodUsageSchema,
      execute: async (rawArgs) => {
        const parsed = foodUsageSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { food_id, ...query } = parsed.data;
          const range = foodDateRange(query, tz);
          if (range.error) return ERRORS.VALIDATION(range.error);
          const { startDate, endDate } = range;
          const { limit, offset } = normalizePagination(
            query.limit,
            query.offset
          );
          const { rows, totalCount } = await foodRepository.getFoodUsage(
            userId,
            food_id,
            startDate,
            endDate,
            limit,
            offset
          );
          const data = buildPaginatedResult(
            rows.map((r: Record<string, unknown>) =>
              projectFoodDiaryEntry(r, FULL_ENTRY_DROP)
            ),
            totalCount,
            offset
          );
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Food Tool] sparky_get_food_usage error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Food', parsed.data.food_id);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
