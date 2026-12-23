import { isDeepStrictEqual } from 'node:util';
import { clockInZone, isValidTimeZone } from '@workspace/shared';
import type { StoredMealComponent } from '../models/foodEntry.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import type { PoolClient } from 'pg';
import foodRepository from '../models/foodRepository.js';
import {
  moveDiaryEntries,
  moveMealWaterEntries,
} from '../models/foodEntryMove.js';
import foodEntryMealRepository, {
  type MealEntryMoveResult,
} from '../models/foodEntryMealRepository.js';
import { isUniqueViolationOn } from '../utils/uniqueViolation.js';
import mealRepository from '../models/mealRepository.js';
import familyAccessRepository from '../models/familyAccessRepository.js';
import { log } from '../config/logging.js';
import type {
  NutrientValue,
  FoodEntryInput,
  FoodEntrySnapshot,
  FoodVariantInput,
  MealFoodInput,
} from '../types/nutrition.js';
import mealTypeRepository from '../models/mealType.js';
import goalRepository from '../models/goalRepository.js';
import goalService from './goalService.js';
import {
  emitWebhookEvent,
  isUserInitiatedWebhookSource,
  resolveWebhookInterface,
} from './webhookService.js';
import measurementRepository from '../models/measurementRepository.js';
import reportRepository from '../models/reportRepository.js';
import { actorUserIdFor, getClient } from '../db/poolManager.js';
import { sanitizeCustomNutrients } from '../utils/foodUtils.js';
import {
  buildFoodEntrySnapshot,
  copiedVariantId,
} from '../utils/foodEntrySnapshot.js';
import Papa from 'papaparse';
import {
  type CopyReviewedFoodEntriesFromUserBody,
  type CopyReviewedFoodEntriesToUserBody,
  type CopySelectedFoodEntriesFromUserBody,
  type CopySelectedFoodEntriesToUserBody,
  acceptedCopyFingerprints,
  type FoodEntryCopyFingerprintVersion,
  hasExactReviewedFoodEntrySnapshot,
  isDayString,
  isCookedWeightUnit,
  type LastCookedFoodEntry,
  foodVolumeToMl,
  getConversionFactor,
  resolveExerciseCalories,
  SPREADSHEET_FORMULA,
  foodDiaryImportMealKey,
} from '@workspace/shared';
import customNutrientService from './customNutrientService.js';
import { removeOrphanedImages } from '../middleware/imageUpload.js';
import express from 'express';
// Helper functions (already defined)

/** What an exercise row adds to the day: the applied override when set, else the estimate. */
function countedExerciseCalories(ex: {
  calories_burned: number | string;
  calories_applied?: number | string | null;
}): number {
  return Number(ex.calories_applied ?? ex.calories_burned) || 0;
}

/**
 * The day's exercise calories for the CSV summary row. A device "Active Calories"
 * entry already includes the logged workouts, so take the larger of the two
 * instead of adding both, as the diary's exercise card does.
 */
export function exportedExerciseCalories(
  entries: {
    exercise_name?: string | null;
    calories_burned: number | string;
    calories_applied?: number | string | null;
  }[]
): number {
  let active = 0;
  let logged = 0;
  for (const ex of entries) {
    if (ex.exercise_name === 'Active Calories') {
      active += countedExerciseCalories(ex);
    } else {
      logged += countedExerciseCalories(ex);
    }
  }
  return resolveExerciseCalories(logged, active, 0).calories;
}
/**
 * A parsed row from a food-diary CSV import.
 *
 * Column values arrive as strings from the parser, but callers also pass
 * already-coerced numbers, so values stay `unknown` and are narrowed at use.
 */
interface FoodDiaryImportRow {
  date?: string;
  food_name?: string;
  meal_name?: string;
  meal_type?: string;
  quantity?: unknown;
  unit?: string;
  custom_nutrients?: unknown;
  [column: string]: unknown;
}

/** A diary row belonging to a logged meal, as read back for display. */
interface LoggedComponentEntry {
  id?: string;
  food_id?: string | null;
  variant_id?: string | null;
  quantity?: number | null;
  unit?: string | null;
  serving_size?: number | null;
  serving_unit?: string | null;
  // Nutrients come back as numeric columns and are summed directly.
  calories?: number | null;
  protein?: number | null;
  carbs?: number | null;
  fat?: number | null;
  saturated_fat?: number | null;
  polyunsaturated_fat?: number | null;
  monounsaturated_fat?: number | null;
  trans_fat?: number | null;
  cholesterol?: number | null;
  sodium?: number | null;
  potassium?: number | null;
  dietary_fiber?: number | null;
  sugars?: number | null;
  vitamin_a?: number | null;
  vitamin_c?: number | null;
  calcium?: number | null;
  iron?: number | null;
  caffeine_mg?: number | null;
  water_ml?: number | null;
  alcohol_g?: number | null;
  added_sugars?: number | null;
  glycemic_index?: string | null;
  custom_nutrients?: Record<string, unknown> | null;
  [column: string]: unknown;
}

interface LoggedMealFood extends MealFoodInput {
  // Existing diary row, null for a new ingredient, omitted by older clients.
  food_entry_id?: string | null;
}

/** The unique index behind `food_entry_meals.client_id`, to spot a lost race. */
const FOOD_ENTRY_MEAL_CLIENT_ID_INDEX = 'idx_food_entry_meals_user_client_id';

interface LoggedMealInput {
  user_id?: string;
  meal_template_id?: string | null;
  meal_type?: string | null;
  meal_type_id?: string | null;
  entry_date?: string;
  entry_time?: string | null;
  name?: string;
  description?: string | null;
  notes?: string | null;
  quantity?: unknown;
  unit?: string | null;
  legacy_serving_unit_math?: boolean;
  entry_total_servings?: number | null;
  foods?: LoggedMealFood[];
  // Set by newer clients so the server can tell which nutrition model to use.
  _clientMealModelVersion?: number;
  /** Replay key from the mobile offline queue; a repeat logs nothing new. */
  client_id?: string | null;
}

/**
 * One row's outcome from a bulk import. Shapes vary by call site (some carry
 * the created entry, some just the row index), so extra keys are permitted.
 */
interface ImportRowResult {
  index?: number;
  [key: string]: unknown;
}

/** A row that failed to import, with the reason. */
interface ImportRowError {
  index?: number;
  error: string;
  [key: string]: unknown;
}

function getGlycemicIndexValue(category: string | null | undefined) {
  switch (category) {
    case 'Very Low':
      return 10;
    case 'Low':
      return 30;
    case 'Medium':
      return 60;
    case 'High':
      return 80;
    case 'Very High':
      return 100;
    default:
      return null;
  }
}
function getGlycemicIndexCategory(value: number | null | undefined) {
  if (value === null || value === undefined) return 'None';
  if (value <= 20) return 'Very Low';
  if (value <= 50) return 'Low';
  if (value <= 70) return 'Medium';
  if (value <= 90) return 'High';
  return 'Very High';
}

interface MealTypeRow {
  id: string;
  name: string;
  user_id: string | null;
}

/** A water ledger row linked back to the food entry that created it (#2115). */
interface LinkedWaterEntryRow {
  id: string;
  entry_date: string;
  source: string | null;
}

type HttpStatusError = Error & { statusCode: number };

function copyStatusError(message: string, statusCode: number): HttpStatusError {
  return Object.assign(new Error(message), { statusCode });
}

// Resolves a meal type selector (a UUID or a legacy name) to its canonical
// id. Resolution order:
//   1. Exact id match (a caller holding a meal_type_id gets exactly that
//      type back, even when a custom type shares its name with a system
//      default).
//   2. Exact-case name match — web/mobile send the exact label of the
//      selected item, so "Lunch" must resolve to the custom "Lunch" even
//      when a system "lunch" exists (system defaults are stored lowercase;
//      uniqueness is per (name, user_id)).
//   3. Case-insensitive fallback, deterministic: the system default wins
//      among same-named types regardless of sort_order, otherwise the first
//      match is used.
// This helper is shared with the REST API, web and mobile clients, which
// still send custom type NAMES as selectors.
async function resolveMealTypeId(
  userId: string,
  mealTypeSelector: string | null | undefined
): Promise<string | null> {
  if (!mealTypeSelector) return null;

  const types: MealTypeRow[] = await mealTypeRepository.getAllMealTypes(userId);

  const selector = mealTypeSelector.trim();

  const byId = types.find(
    (type) => type.id.toLowerCase() === selector.toLowerCase()
  );
  if (byId) return byId.id;

  const exactNameMatches = types.filter(
    (type) => type.name.trim() === selector
  );

  const exactByName =
    exactNameMatches.find((type) => type.user_id === null) ??
    exactNameMatches[0];

  if (exactByName) return exactByName.id;

  const normalized = selector.toLowerCase();
  const insensitiveMatches = types.filter(
    (type) => type.name.trim().toLowerCase() === normalized
  );

  const fallback =
    insensitiveMatches.find((type) => type.user_id === null) ??
    insensitiveMatches[0];

  return fallback?.id ?? null;
}

// ── Diary CSV import ────────────────────────────────────────────────────────
//
// Bulk-creates diary log entries (food_entries), as distinct from the
// existing food-LIBRARY CSV import (foodCoreService.importFoodsInBulk /
// foodRepository.createFoodsInBulk), which only writes master-data foods and
// is untouched by this feature.
//
// Food resolution per row (see agent-docs plan "diary-csv-import"):
//   1. Name-only match within the caller-selected visibility scope (own
//      always included; family/public opt-in) — references the matched
//      food directly, never clones it, mirroring how normal diary logging
//      already stores another user's food_id for public/family foods.
//   2. Else a prior csv_import-tagged food from an earlier import.
//   3. Else auto-create a lightweight food+variant from the row's own
//      nutrient columns — but only if at least one nutrient is filled in;
//      otherwise the row is a per-row error (never a zero-nutrient food).
//
// Idempotency: every entry carries source='csv_import' plus a stable
// source_id derived from the row's content and position, so re-uploading the
// same file updates rows in place via food_entries' partial unique index on
// (user_id, source, source_id) instead of duplicating. Saved-meal expansion
// and ad-hoc meal groups are NOT idempotent (each import creates a new
// food_entry_meals instance) — food_entry_meals has no equivalent upsert key.

const DIARY_IMPORT_NUTRIENT_FIELDS = [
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

const isBlankCell = (value: unknown): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '');

const rowHasNutrients = (row: FoodDiaryImportRow): boolean =>
  DIARY_IMPORT_NUTRIENT_FIELDS.some((field) => !isBlankCell(row[field]));

// Only includes columns the row actually filled in, so blanks fall back to
// whatever the resolved food/variant already has (matched-food nutrients, or
// the DB column default) rather than overwriting them with null. Coerced to
// numbers; non-numeric cells are dropped rather than stored as NaN.
function pickFilledNutrients(row: FoodDiaryImportRow): Record<string, number> {
  const picked: Record<string, number> = {};
  for (const field of DIARY_IMPORT_NUTRIENT_FIELDS) {
    if (isBlankCell(row[field])) continue;
    const num = Number(row[field]);
    if (Number.isFinite(num)) picked[field] = num;
  }
  return picked;
}

// Custom nutrients arrive as a { name: value } object assembled client-side
// from the CSV's extra (non-standard) columns. Returns a sanitized object or
// undefined when none are present.
function rowCustomNutrients(
  row: FoodDiaryImportRow
): Record<string, unknown> | undefined {
  const cn = row.custom_nutrients;
  if (cn && typeof cn === 'object' && Object.keys(cn).length > 0) {
    return sanitizeCustomNutrients(cn as Record<string, unknown>);
  }
  return undefined;
}

function rowHasAnyNutrients(row: FoodDiaryImportRow): boolean {
  return rowHasNutrients(row) || rowCustomNutrients(row) !== undefined;
}

export type FoodDiaryNutritionBasis = 'per_portion' | 'per_serving';

// The entry snapshot override for a row. When the row supplies its own
// nutrients they represent the totals for the portion in quantity+unit (or per
// 1 unit when nutritionBasis === 'per_serving'), so we pin serving_size/serving_unit
// accordingly — otherwise the diary would rescale the provided totals.
function buildEntrySnapshotOverride(
  row: FoodDiaryImportRow,
  nutritionBasis: FoodDiaryNutritionBasis = 'per_portion',
  matchedVariant?: Record<string, unknown>
): Record<string, unknown> {
  const filled = pickFilledNutrients(row);
  const customNutrients = rowCustomNutrients(row);
  if (Object.keys(filled).length === 0 && !customNutrients) return {};
  const targetServingSize =
    nutritionBasis === 'per_serving' ? 1 : Number(row.quantity);
  const normalizedBase: Record<string, unknown> = {};
  const variantServingSize = Number(matchedVariant?.serving_size);
  const variantUnit = String(matchedVariant?.serving_unit ?? '').trim();
  const rowUnit = String(row.unit ?? '').trim();
  const unitFactor =
    variantUnit && rowUnit
      ? getConversionFactor(rowUnit, variantUnit)
      : variantUnit.toLowerCase() === rowUnit.toLowerCase()
        ? 1
        : null;
  if (
    matchedVariant &&
    Number.isFinite(variantServingSize) &&
    variantServingSize > 0 &&
    Number.isFinite(targetServingSize) &&
    targetServingSize > 0 &&
    unitFactor !== null &&
    unitFactor > 0
  ) {
    const targetInVariantUnit = targetServingSize / unitFactor;
    if (targetInVariantUnit !== variantServingSize) {
      const ratio = targetInVariantUnit / variantServingSize;
      for (const field of DIARY_IMPORT_NUTRIENT_FIELDS) {
        const raw = matchedVariant[field];
        if (raw === undefined || raw === null) continue;
        const num = Number(raw);
        if (Number.isFinite(num)) {
          normalizedBase[field] = num * ratio;
        }
      }
    }
  }
  return {
    serving_size: targetServingSize,
    serving_unit: row.unit,
    ...normalizedBase,
    ...filled,
    ...(customNutrients ? { custom_nutrients: customNutrients } : {}),
  };
}

// Deterministic per-row idempotency key. Reordering/inserting rows between
// re-imports shifts `index` and breaks the match for the shifted rows — an
// accepted limitation documented in the diary-csv-import plan.
function buildFoodDiaryImportSourceId(
  row: FoodDiaryImportRow,
  index: number
): string {
  const parts = [
    row.date,
    row.meal_type,
    row.meal_name || '',
    row.food_name || '',
    row.quantity,
    index,
  ];
  return `csv:${parts.join('|')}`;
}

// Picks which of a food's variants a row should log against: an exact
// serving_unit match (preferring the default among ties, else most recently
// updated), else the food's default variant. Auto-created foods have a
// single variant and never reach the ambiguous branches.
function selectFoodDiaryVariantId(
  variants: FoodVariantInput[],
  unit: string | undefined,
  defaultVariantId: string | undefined
): string | undefined {
  if (!variants || variants.length === 0) return defaultVariantId;
  const unitMatches = unit
    ? variants.filter(
        (v) => (v.serving_unit || '').toLowerCase() === unit.toLowerCase()
      )
    : [];
  if (unitMatches.length > 0) {
    const defaultMatch = unitMatches.find((v) => v.is_default);
    if (defaultMatch) return defaultMatch.id;
    const newest = [...unitMatches].sort(
      (a, b) =>
        new Date(b.updated_at ?? 0).getTime() -
        new Date(a.updated_at ?? 0).getTime()
    )[0];
    return newest.id;
  }
  const defaultVariant = variants.find((v) => v.is_default);
  return defaultVariant ? defaultVariant.id : defaultVariantId;
}

interface FoodDiaryImportScope {
  family?: boolean;
  public?: boolean;
}

// Resolves (or auto-creates) the food + variant a row should log against.
// Returns { error } instead of throwing so the caller can attribute the
// failure to this one row without aborting the rest of the batch.
async function resolveFoodDiaryImportFood(
  userId: string,
  row: FoodDiaryImportRow,
  scope: FoodDiaryImportScope,
  overrideNutrition: boolean,
  nutritionBasis: FoodDiaryNutritionBasis = 'per_portion'
): Promise<{
  foodId?: string;
  variantId?: string;
  variant?: Record<string, unknown>;
  error?: string;
}> {
  const foodName = (row.food_name || '').trim();
  if (!foodName) {
    return { error: 'Missing food_name.' };
  }
  const hasNutrients = rowHasAnyNutrients(row);
  const customNutrients = rowCustomNutrients(row);
  const basisServingSize = (
    nutritionBasis === 'per_serving' ? 1 : row.quantity
  ) as NutrientValue;

  // 1. Name-only match within the selected scope (own > family > public,
  // most-recently-logged breaking ties) — reference directly, never clone.
  const visible = await foodRepository.findVisibleFoodByName(
    userId,
    foodName,
    scope
  );
  if (visible) {
    const variants = await foodRepository.getFoodVariantsByFoodId(
      visible.id,
      userId
    );
    const variantId = selectFoodDiaryVariantId(
      variants,
      row.unit,
      visible.default_variant_id || visible.default_variant?.id
    );
    if (!variantId) {
      return { error: `Matched food '${foodName}' has no usable variant.` };
    }
    // Override option: rewrite the matched variant's stored nutrition with the
    // imported values. Guarded to the user's OWN foods (the frontend also
    // forces scope to mine-only when override is on, but we re-check here so a
    // family/public food is never mutated). The variant's serving basis is
    // pinned to the row's portion, matching the imported totals.
    if (overrideNutrition && hasNutrients && visible.user_id === userId) {
      await foodRepository.updateFoodVariantNutrition(variantId, userId, {
        serving_size: basisServingSize,
        serving_unit: row.unit,
        ...pickFilledNutrients(row),
        custom_nutrients: customNutrients,
      });
    }
    const matchedVariant = variants.find(
      (v: { id?: string }) => v.id === variantId
    ) as Record<string, unknown> | undefined;
    return { foodId: visible.id, variantId, variant: matchedVariant };
  }

  // 2. A food this importer previously created for this exact name.
  // Keep its existing serving basis intact unless overrideNutrition is enabled (#3661).
  const prior = await foodRepository.findFoodByProviderExternalId(
    userId,
    foodName,
    'csv_import'
  );
  if (prior) {
    const variantId = prior.default_variant_id || prior.default_variant?.id;
    if (overrideNutrition && hasNutrients && variantId) {
      await foodRepository.updateFoodVariantNutrition(variantId, userId, {
        serving_size: basisServingSize,
        serving_unit: row.unit,
        ...pickFilledNutrients(row),
        custom_nutrients: customNutrients,
      });
    }
    return {
      foodId: prior.id,
      variantId,
      variant: prior.default_variant as Record<string, unknown> | undefined,
    };
  }

  // 3. Auto-create — only if the row can describe its own nutrition.
  if (!hasNutrients) {
    return {
      error: `No existing food matched '${foodName}' within the selected scope, and no nutrient values were provided to create it.`,
    };
  }
  const created = await foodRepository.createFood({
    name: foodName,
    brand: (row.brand as string) || null,
    user_id: userId,
    is_custom: true,
    // A food made from a diary row is a library food: later imports reuse it by
    // name, so it must stay searchable (is_quick_food hides it from search).
    is_quick_food: false,
    shared_with_public: false,
    provider_type: 'csv_import',
    provider_external_id: foodName,
    provider_verified: false,
    serving_size: basisServingSize,
    serving_unit: row.unit,
    source: 'imported',
    ...pickFilledNutrients(row),
    ...(customNutrients ? { custom_nutrients: customNutrients } : {}),
  });
  return { foodId: created.id, variantId: created.default_variant?.id };
}

// Imports a single-food row (no meal grouping) as one food_entries row.
async function importSingleFoodDiaryRow(
  authenticatedUserId: string,
  actingUserId: string,
  row: FoodDiaryImportRow,
  scope: FoodDiaryImportScope,
  overrideNutrition: boolean,
  index: number,
  nutritionBasis: FoodDiaryNutritionBasis = 'per_portion'
): Promise<any> {
  const quantity = Number(row.quantity);
  if (!row.quantity || isNaN(quantity) || quantity <= 0) {
    return { error: 'Invalid or missing quantity.', entry: row };
  }
  if (!row.date || !row.meal_type) {
    return { error: 'Missing date or meal_type.', entry: row };
  }
  const resolution = await resolveFoodDiaryImportFood(
    authenticatedUserId,
    row,
    scope,
    overrideNutrition,
    nutritionBasis
  );
  if (resolution.error) {
    return { error: resolution.error, entry: row };
  }
  try {
    const created = await foodRepository.createFoodEntry(
      {
        user_id: authenticatedUserId,
        food_id: resolution.foodId,
        variant_id: resolution.variantId,
        quantity,
        unit: row.unit,
        entry_date: row.date,
        meal_type: row.meal_type,
        source: 'csv_import',
        source_id: buildFoodDiaryImportSourceId(row, index),
        // CSV nutrient values are authoritative for this entry's snapshot
        // when present, even when the food itself was matched — they never
        // mutate the matched library food.
        ...buildEntrySnapshotOverride(row, nutritionBasis, resolution.variant),
      },
      actingUserId
    );
    return { data: created };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { error: message, entry: row };
  }
}

// Ad-hoc meal group: a meal_name that doesn't match any saved meal template.
// Creates one food_entry_meals parent plus one leaf food_entries row per row
// in the group, each food resolved via resolveFoodDiaryImportFood.
async function importAdHocFoodDiaryMealGroup(
  authenticatedUserId: string,
  actingUserId: string,
  group: {
    mealName: string;
    date: string;
    mealType: string;
    rows: { row: FoodDiaryImportRow; index: number }[];
  },
  scope: FoodDiaryImportScope,
  overrideNutrition: boolean,
  nutritionBasis: FoodDiaryNutritionBasis = 'per_portion'
): Promise<{ processed: ImportRowResult[]; errors: ImportRowError[] }> {
  const processed: ImportRowResult[] = [];
  const errors: ImportRowError[] = [];
  let parent;
  try {
    parent = await foodEntryMealRepository.createFoodEntryMeal(
      {
        user_id: authenticatedUserId,
        meal_type: group.mealType,
        entry_date: group.date,
        name: group.mealName,
        quantity: 1,
        unit: 'serving',
      },
      actingUserId
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push({
      error: `Failed to create meal '${group.mealName}': ${message}`,
      entry: { meal_name: group.mealName, date: group.date },
    });
    return { processed, errors };
  }
  for (const { row } of group.rows) {
    const quantity = Number(row.quantity);
    if (!row.quantity || isNaN(quantity) || quantity <= 0) {
      errors.push({ error: 'Invalid or missing quantity.', entry: row });
      continue;
    }
    const resolution = await resolveFoodDiaryImportFood(
      authenticatedUserId,
      row,
      scope,
      overrideNutrition,
      nutritionBasis
    );
    if (resolution.error) {
      errors.push({ error: resolution.error, entry: row });
      continue;
    }
    try {
      // Meal leaves intentionally carry NO source/source_id: food_entry_meals
      // has no upsert key, so each import creates a fresh parent. If leaves
      // were keyed, a re-import would UPSERT the old leaves in place (the
      // ON CONFLICT set does not touch food_entry_meal_id) and strand the new
      // parent empty. Leaving them unkeyed makes re-import cleanly duplicate
      // the whole meal, matching the documented non-idempotent meal behavior.
      const created = await foodRepository.createFoodEntry(
        {
          user_id: authenticatedUserId,
          food_id: resolution.foodId,
          variant_id: resolution.variantId,
          meal_type_id: parent.meal_type_id,
          food_entry_meal_id: parent.id,
          quantity,
          unit: row.unit,
          entry_date: group.date,
          ...buildEntrySnapshotOverride(
            row,
            nutritionBasis,
            resolution.variant
          ),
        },
        actingUserId
      );
      processed.push({ data: created });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({ error: message, entry: row });
    }
  }
  return { processed, errors };
}

// Bulk-imports diary log rows from CSV. Groups rows by meal_name so a saved
// meal is logged by expanding its template (createFoodEntryMeal), an
// unrecognized meal_name becomes an ad-hoc meal group, and everything else
// is a single food_entries row. Row failures are collected, not thrown, so
// one bad row never aborts the rest of the batch.
async function importFoodDiaryEntriesInBulk(
  authenticatedUserId: string,
  actingUserId: string,
  rows: FoodDiaryImportRow[],
  scope: FoodDiaryImportScope = {},
  overrideNutrition = false,
  nutritionBasis: FoodDiaryNutritionBasis = 'per_portion',
  rowIndexes?: readonly number[]
) {
  // Overriding stored food nutrition is only ever allowed against the user's
  // own foods, so ignore any family/public scope flags when it is on.
  const effectiveScope: FoodDiaryImportScope = overrideNutrition ? {} : scope;
  const processed: ImportRowResult[] = [];
  const errors: ImportRowError[] = [];

  const singleRows: { row: FoodDiaryImportRow; index: number }[] = [];
  const mealGroups = new Map<
    string,
    {
      mealName: string;
      date: string;
      mealType: string;
      rows: { row: FoodDiaryImportRow; index: number }[];
    }
  >();

  rows.forEach((row, position) => {
    // A row's place in the whole file is part of its saved identity.
    const index = rowIndexes?.[position] ?? position;
    const mealName = (row.meal_name || '').trim();
    // The same key splits a large import into requests on the web, so one
    // meal is never cut across two requests.
    const key = foodDiaryImportMealKey(row);
    if (key === null) {
      singleRows.push({ row, index });
      return;
    }
    const existing = mealGroups.get(key);
    if (existing) {
      existing.rows.push({ row, index });
    } else {
      mealGroups.set(key, {
        mealName,
        date: row.date ?? '',
        mealType: row.meal_type ?? '',
        rows: [{ row, index }],
      });
    }
  });

  for (const { row, index } of singleRows) {
    const result = await importSingleFoodDiaryRow(
      authenticatedUserId,
      actingUserId,
      row,
      effectiveScope,
      overrideNutrition,
      index,
      nutritionBasis
    );
    if (result.error) errors.push({ error: result.error, entry: result.entry });
    else processed.push(result.data);
  }

  for (const group of mealGroups.values()) {
    try {
      const savedMeals = await mealRepository.searchMeals(
        group.mealName,
        authenticatedUserId,
        5
      );
      const savedMeal = savedMeals.find(
        (m) =>
          String(m.name ?? '').toLowerCase() === group.mealName.toLowerCase()
      );
      const noRowHasFoodName = group.rows.every(
        ({ row }) => !row.food_name || !row.food_name.trim()
      );
      if (savedMeal && noRowHasFoodName) {
        const representative = group.rows[0]!.row;
        const newMeal = await createFoodEntryMeal(
          authenticatedUserId,
          actingUserId,
          {
            meal_template_id: savedMeal.id,
            meal_type: group.mealType,
            entry_date: group.date,
            quantity: Number(representative.quantity) || 1,
            unit: representative.unit || 'serving',
            user_id: authenticatedUserId,
          }
        );
        processed.push(newMeal);
      } else {
        const adHoc = await importAdHocFoodDiaryMealGroup(
          authenticatedUserId,
          actingUserId,
          group,
          effectiveScope,
          overrideNutrition,
          nutritionBasis
        );
        processed.push(...adHoc.processed);
        errors.push(...adHoc.errors);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push({
        error: `Failed to process meal '${group.mealName}': ${message}`,
        entry: { meal_name: group.mealName, rows: group.rows.length },
      });
    }
  }

  return {
    message:
      errors.length > 0
        ? 'Some diary entries could not be processed.'
        : 'All diary entries successfully processed.',
    processed,
    errors,
    skipped: [],
  };
}

function cookedWeightUnitError() {
  return Object.assign(
    new Error(
      'cooked_quantity is only allowed for weight units (g, kg, oz, lb).'
    ),
    { statusCode: 400 }
  );
}

/**
 * The cooked weight an updated entry ends up with (#3534). A value the client
 * sends wins. Without one, a quantity or unit change on its own clears it,
 * because the stored cooked weight belonged to the old quantity and would
 * skew the factor pre-filled next time. Otherwise the stored value stays.
 */
function resolveUpdatedCookedQuantity(
  entryData: FoodEntryInput,
  existingEntry: {
    quantity?: unknown;
    unit?: string | null;
    cooked_quantity?: number | null;
  }
): number | null {
  const finalUnit =
    entryData.unit !== undefined ? entryData.unit : existingEntry.unit;
  if (entryData.cooked_quantity !== undefined) {
    if (entryData.cooked_quantity !== null && !isCookedWeightUnit(finalUnit)) {
      throw cookedWeightUnitError();
    }
    return entryData.cooked_quantity;
  }
  const quantityChanged =
    entryData.quantity !== undefined &&
    entryData.quantity !== null &&
    Number(entryData.quantity) !== Number(existingEntry.quantity);
  const unitChanged =
    entryData.unit !== undefined && entryData.unit !== existingEntry.unit;
  if (quantityChanged || unitChanged || !isCookedWeightUnit(finalUnit)) {
    return null;
  }
  return existingEntry.cooked_quantity ?? null;
}

async function createFoodEntry(
  authenticatedUserId: string,
  actingUserId: string,
  entryData: FoodEntryInput
) {
  try {
    if (
      entryData.cooked_quantity !== undefined &&
      entryData.cooked_quantity !== null &&
      !isCookedWeightUnit(entryData.unit)
    ) {
      throw cookedWeightUnitError();
    }
    const entryWithUser = {
      ...entryData,
      user_id: entryData.user_id || authenticatedUserId,
      created_by_user_id: actingUserId,
    };
    if (entryData.custom_nutrients !== undefined) {
      entryWithUser.custom_nutrients = sanitizeCustomNutrients(
        entryData.custom_nutrients
      );
    }
    log(
      'info',
      `createFoodEntry in foodService: authenticatedUserId: ${authenticatedUserId}, actingUserId: ${actingUserId}, entryData: ${JSON.stringify(entryData)}`
    );
    const newEntry = await foodRepository.createFoodEntry(
      entryWithUser,
      actingUserId
    );
    if (isUserInitiatedWebhookSource(entryWithUser.source)) {
      emitWebhookEvent(
        authenticatedUserId,
        'food.logged',
        {
          id: newEntry?.id,
          entry_date: newEntry?.entry_date ?? entryWithUser.entry_date,
          meal_type: newEntry?.meal_type ?? entryWithUser.meal_type,
          food_name: newEntry?.food_name ?? entryWithUser.food_name,
          calories: newEntry?.calories ?? entryWithUser.calories,
          protein: newEntry?.protein ?? entryWithUser.protein,
          carbs: newEntry?.carbs ?? entryWithUser.carbs,
          fat: newEntry?.fat ?? entryWithUser.fat,
        },
        resolveWebhookInterface(entryWithUser.source)
      );
    }
    return newEntry;
  } catch (error) {
    log(
      'error',
      `Error creating food entry for user ${authenticatedUserId} by ${actingUserId} in foodService:`,
      error
    );
    throw error;
  }
}
const NUTRITION_OVERRIDE_FIELDS = [
  'food_name',
  'brand_name',
  'serving_size',
  'serving_unit',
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
  'glycemic_index',
] as const satisfies readonly (keyof FoodEntryInput)[];

const SNAPSHOT_INPUT_FIELDS = [
  'quantity',
  'unit',
  'custom_nutrients',
  ...NUTRITION_OVERRIDE_FIELDS,
] as const satisfies readonly (keyof FoodEntryInput)[];

const NUTRITION_SAVE_FIELDS = [
  ...SNAPSHOT_INPUT_FIELDS,
  'entry_date',
  'variant_id',
  'cooked_quantity',
] as const satisfies readonly (keyof FoodEntryInput)[];

interface FoodEntryUpdateOptions {
  // MCP normalizes a quantity/unit edit without choosing a new catalog
  // variant, so it must preserve the historical nutrition reference.
  preserveSnapshot?: boolean;
  syncParentMeal?: boolean;
}

async function updateFoodEntry(
  authenticatedUserId: string,
  actingUserId: string,
  entryId: string,
  entryData: FoodEntryInput,
  options: FoodEntryUpdateOptions = {}
) {
  try {
    const entryOwnerId = await foodRepository.getFoodEntryOwnerId(
      entryId,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Food entry not found.');
    }
    if (entryOwnerId !== authenticatedUserId) {
      throw new Error(
        'Forbidden: You do not have permission to update this food entry.'
      );
    }
    // Fetch the existing entry to get food_id and current variant_id if not provided in entryData
    const existingEntry = await foodRepository.getFoodEntryById(
      entryId,
      authenticatedUserId
    );
    if (!existingEntry) {
      throw new Error('Food entry not found.');
    }
    const foodIdToUse = existingEntry.food_id;
    const variantIdToUse = entryData.variant_id || existingEntry.variant_id;
    const food = foodIdToUse
      ? await foodRepository.getFoodById(foodIdToUse, authenticatedUserId)
      : null;
    const variant =
      food && variantIdToUse
        ? await foodRepository.getFoodVariantById(
            variantIdToUse,
            authenticatedUserId
          )
        : null;

    // MCP quantity, unit and meal-type edits preserve the entry snapshot: the
    // catalog can change after logging, and MCP did not choose a new variant.
    // The web/mobile update path refreshes it from the variant on a nutrition
    // edit, but an update touching none of those inputs (a note, a time, a
    // meal type) keeps the stored snapshot, which may hold adjusted values. The
    // web dialog resends quantity and unit on every save, so a value equal to
    // the stored one is not an edit.
    const variantChanged =
      entryData.variant_id !== undefined &&
      entryData.variant_id !== existingEntry.variant_id;
    const isUnchangedPortion = (field: string) =>
      (field === 'quantity' &&
        Number(entryData.quantity) === Number(existingEntry.quantity)) ||
      (field === 'unit' && entryData.unit === existingEntry.unit);
    const editsSnapshotInputs = SNAPSHOT_INPUT_FIELDS.some(
      (field) => entryData[field] !== undefined && !isUnchangedPortion(field)
    );
    const shouldRefreshSnapshot =
      variantChanged || (!options.preserveSnapshot && editsSnapshotInputs);
    // A save sending none of these (the image routes, a note) writes no
    // snapshot or variant and skips the hydration sync, so it cannot revert a
    // concurrent nutrition edit. Any other save writes them all, as one whole.
    const untouchedNutrition = !NUTRITION_SAVE_FIELDS.some(
      (field) => entryData[field] !== undefined
    );
    let newSnapshotData: FoodEntrySnapshot | undefined;
    if (shouldRefreshSnapshot && food && variant) {
      newSnapshotData = {
        ...buildFoodEntrySnapshot(food, variant),
        allergens: variant.allergens ?? null,
        traces: variant.traces ?? null,
      };
    } else if (!untouchedNutrition) {
      // No linked food, or food/variant deleted — preserve existing entry's snapshot.
      // allergens and traces stay out on purpose: the model keeps the stored
      // values when they are absent, so a concurrent refresh is not overwritten.
      newSnapshotData = {
        food_name: existingEntry.food_name,
        brand_name: existingEntry.brand_name,
        serving_size: existingEntry.serving_size,
        serving_unit: existingEntry.serving_unit,
        calories: existingEntry.calories,
        protein: existingEntry.protein,
        carbs: existingEntry.carbs,
        fat: existingEntry.fat,
        saturated_fat: existingEntry.saturated_fat,
        polyunsaturated_fat: existingEntry.polyunsaturated_fat,
        monounsaturated_fat: existingEntry.monounsaturated_fat,
        trans_fat: existingEntry.trans_fat,
        cholesterol: existingEntry.cholesterol,
        sodium: existingEntry.sodium,
        potassium: existingEntry.potassium,
        dietary_fiber: existingEntry.dietary_fiber,
        sugars: existingEntry.sugars,
        vitamin_a: existingEntry.vitamin_a,
        vitamin_c: existingEntry.vitamin_c,
        calcium: existingEntry.calcium,
        iron: existingEntry.iron,
        caffeine_mg: existingEntry.caffeine_mg,
        water_ml: existingEntry.water_ml,
        alcohol_g: existingEntry.alcohol_g,
        added_sugars: existingEntry.added_sugars,
        glycemic_index: existingEntry.glycemic_index,
        custom_nutrients: sanitizeCustomNutrients(
          existingEntry.custom_nutrients
        ),
      };
    }
    // Apply inline nutrition overrides if provided by the client
    if (newSnapshotData) {
      for (const field of NUTRITION_OVERRIDE_FIELDS) {
        if (entryData[field] !== undefined) {
          (newSnapshotData as Record<string, unknown>)[field] =
            entryData[field];
        }
      }
      if (entryData.custom_nutrients !== undefined) {
        newSnapshotData.custom_nutrients = sanitizeCustomNutrients(
          entryData.custom_nutrients
        );
      }
    }
    const parentSync =
      options.syncParentMeal &&
      (entryData.entry_time !== undefined ||
        entryData.meal_type_id !== undefined)
        ? {
            mealTypeId: entryData.meal_type_id ?? undefined,
            entryTime: entryData.entry_time ?? undefined,
          }
        : undefined;
    const updatedEntry = await foodRepository.updateFoodEntry(
      entryId,
      authenticatedUserId,
      actingUserId,
      {
        ...entryData,
        meal_type_id: entryData.meal_type_id ?? existingEntry.meal_type_id,
        variant_id: untouchedNutrition ? null : variantIdToUse,
        // undefined preserves the stored time; an explicit null clears it
        entry_time:
          entryData.entry_time !== undefined
            ? entryData.entry_time
            : existingEntry.entry_time,
        // Same contract as entry_time. Partial updates (the image-only route,
        // a quantity tweak) omit the key and must not wipe the user's note.
        notes:
          entryData.notes !== undefined ? entryData.notes : existingEntry.notes,
        cooked_quantity: resolveUpdatedCookedQuantity(entryData, existingEntry),
      }, // Ensure meal_type_id and correct variant_id are passed
      newSnapshotData, // Pass the new snapshot data
      ...(parentSync ? [parentSync] : [])
    );
    if (!updatedEntry) {
      throw new Error('Food entry not found or not authorized to update.');
    }

    // Replacing or clearing the per-entry override photo leaves the previous
    // upload orphaned. Best-effort: the row already reflects the new value.
    if (
      entryData.images !== undefined &&
      Array.isArray(existingEntry.images) &&
      existingEntry.images.length > 0
    ) {
      await removeOrphanedImages(
        existingEntry.images,
        updatedEntry.images ?? [],
        { domain: 'food_entries', entityId: entryId }
      ).catch((unlinkError) =>
        log('warn', 'Error removing replaced food entry image:', unlinkError)
      );
    }

    if (untouchedNutrition) {
      return updatedEntry;
    }

    // #2115: If this food entry is linked to a water intake ledger row,
    // update the ledger row's water_ml and/or entry_date and recompute totals.
    try {
      // Ledger write and aggregate recompute share ONE client and ONE
      // transaction. recomputeWaterAggregate takes a client precisely so a
      // caller that already holds one does not have to acquire a second (the
      // ...ForUser wrapper is for callers with no open transaction), so there
      // is no nested-acquisition risk here. Splitting them, as this did before,
      // could leave the ledger row rewritten and the daily aggregate stale --
      // and unlike a delete, that divergence does not self-heal, because the
      // aggregate is recomputed from ledger rows that are already wrong.
      const client = await getClient(authenticatedUserId, actingUserId);
      try {
        await client.query('BEGIN');
        const linkedRes = await client.query(
          `SELECT id, entry_date, hydration_factor, source
           FROM water_intake_entries
           WHERE food_entry_id = $1 AND user_id = $2`,
          [entryId, authenticatedUserId]
        );
        if (linkedRes.rows.length > 0) {
          const linkedRow = linkedRes.rows[0];
          const factor =
            linkedRow.hydration_factor !== null &&
            linkedRow.hydration_factor !== undefined
              ? Number(linkedRow.hydration_factor)
              : 1.0;

          const updatedWater = Number(updatedEntry.water_ml);
          const servingSize = Number(updatedEntry.serving_size);
          const quantity = Number(updatedEntry.quantity) || 1;
          let entryWaterMl = 0;

          if (Number.isFinite(updatedWater) && updatedWater > 0) {
            const scale =
              Number.isFinite(servingSize) && servingSize > 0
                ? quantity / servingSize
                : quantity;
            entryWaterMl = updatedWater * scale;
          } else {
            const volFallback = foodVolumeToMl(
              quantity,
              updatedEntry.unit || updatedEntry.serving_unit || ''
            );
            if (volFallback !== null) {
              entryWaterMl = volFallback;
            }
          }

          const newWaterMl = entryWaterMl * factor;
          const oldDate = String(linkedRow.entry_date).substring(0, 10);
          const newDate = String(updatedEntry.entry_date).substring(0, 10);

          // Both days' totals are locked, in the one fixed order, before the
          // ledger row moves, so a move one way and a move the other way
          // cannot wait on each other.
          const source = linkedRow.source || 'manual';
          await measurementRepository.lockWaterAggregates(
            client,
            authenticatedUserId,
            [
              { entryDate: oldDate, source },
              { entryDate: newDate, source },
            ]
          );

          await client.query(
            `UPDATE water_intake_entries
             SET water_ml = $1, entry_date = $2
             WHERE id = $3 AND user_id = $4`,
            [newWaterMl, newDate, linkedRow.id, authenticatedUserId]
          );

          // Moving the entry to another day leaves two days to rebuild.
          const dates = oldDate === newDate ? [newDate] : [newDate, oldDate];
          for (const date of dates) {
            await measurementRepository.recomputeWaterAggregate(
              client,
              authenticatedUserId,
              actingUserId,
              date,
              source
            );
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      // Non-fatal: the food entry itself is already saved, so reporting a
      // failure here would misdescribe what happened. Logged at error, not
      // warn -- the ledger row and the diary entry now disagree and nothing
      // downstream repairs that on its own.
      log(
        'error',
        `Food entry ${entryId} was updated but its linked water intake row was not; the water ring and the diary will disagree for that day:`,
        err
      );
    }

    return updatedEntry;
  } catch (error) {
    log(
      'error',
      `Error updating food entry ${entryId} by user ${authenticatedUserId} in foodService:`,
      error
    );
    throw error;
  }
}
async function deleteFoodEntry(authenticatedUserId: string, entryId: string) {
  try {
    const entryOwnerId = await foodRepository.getFoodEntryOwnerId(
      entryId,
      authenticatedUserId
    );
    if (!entryOwnerId) {
      throw new Error('Food entry not found.');
    }
    // Authorization check: Ensure the authenticated user owns the entry
    // or has family access to the owner's data.
    // For simplicity, assuming direct ownership for now.
    if (entryOwnerId !== authenticatedUserId) {
      // In a real app, you'd check family access here.
      throw new Error(
        'Forbidden: You do not have permission to delete this food entry.'
      );
    }

    // #2115: note which days a linked water ledger row will disappear from, so
    // their aggregates can be recomputed once the food entry is actually gone.
    //
    // The ledger rows themselves are NOT deleted here. water_intake_entries
    // .food_entry_id is ON DELETE CASCADE, so removing the food entry removes
    // them. Deleting them first would mean a failure in deleteFoodEntry below
    // left the drink's water credit gone while the entry it belonged to stayed
    // in the diary -- and the old code only logged that at warn level.
    let linkedRows: LinkedWaterEntryRow[] = [];
    try {
      // Read on its own client and release before calling the repository:
      // recomputeWaterAggregateForUser takes a pooled client of its own, and
      // holding two at once for a single request can exhaust the pool.
      const client = await getClient(authenticatedUserId);
      try {
        const linkedRes = await client.query(
          `SELECT id, entry_date, source
           FROM water_intake_entries
           WHERE food_entry_id = $1 AND user_id = $2`,
          [entryId, authenticatedUserId]
        );
        linkedRows = linkedRes.rows as LinkedWaterEntryRow[];
      } finally {
        client.release();
      }
    } catch (err) {
      // A failed read costs an out-of-date aggregate, not lost data, and the
      // next recompute for that day self-heals it. Deleting the entry is still
      // the right outcome, so this does not abort the delete.
      log(
        'warn',
        `Could not read linked water intake rows for food entry ${entryId}; the daily water aggregate may lag until the next recompute:`,
        err
      );
    }

    const success = await foodRepository.deleteFoodEntry(
      entryId,
      authenticatedUserId
    );
    if (!success) {
      throw new Error('Food entry not found or not authorized to delete.');
    }

    // The CASCADE has fired by now. Recompute from what is left, per affected
    // (date, source) pair -- recomputeWaterAggregate sums the ledger rather
    // than applying a delta, so a repeat is harmless.
    const recomputed = new Set<string>();
    for (const row of linkedRows) {
      const dateStr = String(row.entry_date).substring(0, 10);
      const source = row.source || 'manual';
      const key = `${dateStr}|${source}`;
      if (recomputed.has(key)) continue;
      recomputed.add(key);
      try {
        await measurementRepository.recomputeWaterAggregateForUser(
          authenticatedUserId,
          actorUserIdFor(authenticatedUserId),
          dateStr,
          source
        );
      } catch (err) {
        log(
          'warn',
          `Could not recompute the water aggregate for ${dateStr} after deleting food entry ${entryId}:`,
          err
        );
      }
    }
    return true;
  } catch (error) {
    log(
      'error',
      `Error deleting food entry ${entryId} by user ${authenticatedUserId} in foodService:`,
      error
    );
    throw error;
  }
}
async function getFoodEntriesByDate(
  authenticatedUserId: string,
  targetUserId: string,
  selectedDate: string
) {
  try {
    if (!targetUserId) {
      log(
        'error',
        'getFoodEntriesByDate: targetUserId is undefined. Returning empty array.'
      );
      return [];
    }
    const entries = await foodRepository.getFoodEntriesByDate(
      targetUserId,
      selectedDate
    );
    return entries;
  } catch (error) {
    log(
      'error',
      `Error fetching food entries for user ${targetUserId} on ${selectedDate} by ${authenticatedUserId} in foodService:`,
      error
    );
    throw error;
  }
}
/**
 * The person's most recent cooked entry of a food, for pre-filling the batch
 * yield in the add form (#3534). Null when there is none.
 */
async function getLastCookedFoodEntry(
  targetUserId: string,
  foodId: string
): Promise<LastCookedFoodEntry | null> {
  const row = await foodRepository.getLastCookedFoodEntry(targetUserId, foodId);
  if (!row) return null;
  return {
    id: String(row.id),
    entry_date: String(row.entry_date),
    quantity: Number(row.quantity),
    unit: row.unit ?? null,
    cooked_quantity: Number(row.cooked_quantity),
  };
}
async function getFoodEntriesByDateRange(
  authenticatedUserId: string,
  targetUserId: string,
  startDate: string,
  endDate: string
) {
  try {
    const entries = await foodRepository.getFoodEntriesByDateRange(
      targetUserId,
      startDate,
      endDate
    );
    return entries;
  } catch (error) {
    log(
      'error',
      `Error fetching food entries for user ${targetUserId} from ${startDate} to ${endDate} by ${authenticatedUserId} in foodService:`,
      error
    );
    throw error;
  }
}
// A meal container as seen on the target date: enough to match an equivalent
// copy (name + slot + type) and link new entries to it.
interface TargetMealRef {
  id: string;
  name: string;
  entry_time: string | null;
  meal_type_id: string;
}
async function copyFoodEntries(
  authenticatedUserId: string,
  actingUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string,
  useCurrentTime = false,
  copyTimezone?: string
) {
  let client: PoolClient | undefined;
  try {
    log(
      'info',
      `copyFoodEntries: Copying from ${sourceDate} (${sourceMealType}) to ${targetDate} (${targetMealType}) for user ${authenticatedUserId}`
    );
    // 1. Resolve both source and target to canonical ids: a name selector is
    // ambiguous when a custom type shares its name with a system default, so
    // the repository query and duplicate check must use the exact id.
    const sourceMealTypeId = await resolveMealTypeId(
      authenticatedUserId,
      sourceMealType
    );
    if (!sourceMealTypeId) {
      throw copyStatusError('Invalid source meal type.', 400);
    }
    const targetMealTypeId = await resolveMealTypeId(
      authenticatedUserId,
      targetMealType
    );
    if (!targetMealTypeId) {
      throw copyStatusError('Invalid target meal type.', 400);
    }
    // 2. Fetch source entries by canonical id
    const sourceEntries = await foodRepository.getFoodEntriesByDateAndMealType(
      authenticatedUserId,
      sourceDate,
      sourceMealTypeId
    );
    if (sourceEntries.length === 0) {
      log(
        'debug',
        `No food entries found for ${sourceMealType} on ${sourceDate} for user ${authenticatedUserId}. No entries to copy.`
      );
      return [];
    }
    // Resolve the clock once before checking out the transaction client.
    // A copy waiting on the destination lock keeps the requested minute.
    let copyTime: string | undefined;
    if (useCurrentTime) {
      // Mobile Diary dates follow the device clock. Web uses the owner’s zone.
      const zone =
        typeof copyTimezone === 'string' && isValidTimeZone(copyTimezone)
          ? copyTimezone
          : await loadUserTimezone(authenticatedUserId);
      copyTime = `${clockInZone(zone)}:00`;
    }
    // A meal container and its foods must commit together. Keep the source
    // and destination lookups in the loop on this connection as well.
    client = (await getClient(authenticatedUserId, actingUserId)) as PoolClient;
    await client.query('BEGIN');
    // Serialize copies into this owner's destination slot. The first lookup
    // must be a separate statement so it sees the preceding copy's commit.
    await client.query(
      `SELECT pg_advisory_xact_lock(hashtextextended(
         -- Hash the stored calendar day so equivalent inputs like 20261002
         -- and 2026-10-02 acquire the same lock regardless of DateStyle.
         'meal-copy:' || $1::text || ':' || to_char($2::date, 'YYYY-MM-DD') || ':' || $3::text,
         0
       ))`,
      [authenticatedUserId, targetDate, targetMealTypeId]
    );
    // Map to keep track of duplicated food_entry_meals
    // Key: old_food_entry_meal_id, Value: new_food_entry_meal_id
    const mealMapping = new Map<string, string>();
    const entriesToCreate = [];
    // Reuse destination containers on retries after a successful commit.
    // The per-entry duplicate check below is scoped to the container.
    let targetMeals: TargetMealRef[] | null = null;
    const loadTargetMeals = async (): Promise<TargetMealRef[]> => {
      if (targetMeals === null) {
        targetMeals = await foodEntryMealRepository.getFoodEntryMealsByDate(
          authenticatedUserId,
          targetDate,
          client
        );
      }
      return targetMeals!;
    };
    // A container's identity key: name + slot + type. Two source containers can
    // share a key (different foods/notes), so they are distinct occurrences, not
    // one. The key is what a copy is recognised by; the occurrence index is what
    // keeps same-key containers apart.
    const mealIdentityKey = (
      name: string,
      entryTime: string | null,
      mealTypeId: string
    ): string =>
      `${name.trim().toLowerCase()}|${entryTime ?? ''}|${mealTypeId}`;
    // Occurrence index of each source container within its key group, assigned
    // in iteration order so it matches the created_at order a prior copy made.
    const sourceOccurrenceIndex = new Map<string, number>();
    for (const entry of sourceEntries) {
      log(
        'debug',
        `copyFoodEntries: Processing source entry: ${JSON.stringify(entry)}`
      );
      let newFoodEntryMealId = null;
      // If the entry belongs to a meal container, ensure the container is duplicated
      if (entry.food_entry_meal_id) {
        if (mealMapping.has(entry.food_entry_meal_id)) {
          newFoodEntryMealId = mealMapping.get(entry.food_entry_meal_id)!;
        } else {
          // Fetch the original meal details
          const originalMeal =
            await foodEntryMealRepository.getFoodEntryMealById(
              entry.food_entry_meal_id,
              authenticatedUserId,
              client
            );
          if (originalMeal) {
            // Match the exact time we persist, including when different
            // source groups are copied into the same minute.
            const mealTime = copyTime ?? originalMeal.entry_time ?? null;
            const key = mealIdentityKey(
              originalMeal.name,
              mealTime,
              targetMealTypeId
            );
            // This source container's position among its same-key siblings, in
            // iteration order - the order a prior copy created its target
            // containers, so it lines up with their created_at order.
            const occurrenceIndex = sourceOccurrenceIndex.get(key) ?? 0;
            sourceOccurrenceIndex.set(key, occurrenceIndex + 1);
            const meals = await loadTargetMeals();
            // Existing groups are sorted by created_at. Keep newly appended
            // groups in that same order when the next request reads them.
            const matches = meals.filter(
              (meal) =>
                mealIdentityKey(
                  meal.name,
                  meal.entry_time,
                  meal.meal_type_id
                ) === key
            );
            const existingTargetId = matches[occurrenceIndex]?.id ?? null;
            if (existingTargetId !== null) {
              newFoodEntryMealId = existingTargetId;
            } else {
              const newMeal =
                await foodEntryMealRepository.createFoodEntryMealWithClient(
                  client,
                  {
                    user_id: authenticatedUserId,
                    meal_template_id: originalMeal.meal_template_id,
                    meal_type_id: targetMealTypeId,
                    entry_date: targetDate,
                    entry_time: mealTime,
                    name: originalMeal.name,
                    description: originalMeal.description,
                    // The note travels with the meal container it describes.
                    notes: originalMeal.notes ?? null,
                    quantity: originalMeal.quantity,
                    unit: originalMeal.unit,
                  },
                  actingUserId,
                  matches[occurrenceIndex - 1]?.id ?? null
                );
              newFoodEntryMealId = newMeal.id;
              meals.push(newMeal);
            }
            mealMapping.set(entry.food_entry_meal_id, newFoodEntryMealId);
            log(
              'debug',
              `copyFoodEntries: ${existingTargetId !== null ? 'Reused' : 'Duplicated'} meal container "${originalMeal.name}" (${entry.food_entry_meal_id} -> ${newFoodEntryMealId})`
            );
          }
        }
      }
      // Check for existing entry to prevent duplicates in the same meal/slot
      const existingEntry = await foodRepository.getFoodEntryByDetails(
        authenticatedUserId,
        entry.food_id,
        targetMealTypeId,
        targetDate,
        entry.variant_id,
        newFoodEntryMealId,
        client
      );
      if (!existingEntry) {
        entriesToCreate.push({
          user_id: authenticatedUserId,
          created_by_user_id: actingUserId,
          food_id: entry.food_id,
          meal_type_id: targetMealTypeId,
          food_entry_meal_id: newFoodEntryMealId, // Link the food to the new container
          quantity: Number(entry.quantity ?? 0),
          unit: entry.unit,
          entry_date: targetDate,
          entry_time: copyTime ?? entry.entry_time ?? null,
          variant_id: copiedVariantId(entry),
          meal_plan_template_id: null,
          food_name: entry.food_name,
          brand_name: entry.brand_name,
          serving_size: Number(entry.serving_size ?? 0),
          serving_unit: entry.serving_unit,
          calories: entry.calories,
          protein: entry.protein,
          carbs: entry.carbs,
          fat: entry.fat,
          saturated_fat: entry.saturated_fat,
          polyunsaturated_fat: entry.polyunsaturated_fat,
          monounsaturated_fat: entry.monounsaturated_fat,
          trans_fat: entry.trans_fat,
          cholesterol: entry.cholesterol,
          sodium: entry.sodium,
          potassium: entry.potassium,
          dietary_fiber: entry.dietary_fiber,
          sugars: entry.sugars,
          vitamin_a: entry.vitamin_a,
          vitamin_c: entry.vitamin_c,
          calcium: entry.calcium,
          iron: entry.iron,
          caffeine_mg: entry.caffeine_mg,
          water_ml: entry.water_ml,
          alcohol_g: entry.alcohol_g,
          added_sugars: entry.added_sugars,
          glycemic_index: entry.glycemic_index,
          custom_nutrients: sanitizeCustomNutrients(entry.custom_nutrients),
          allergens: entry.allergens ?? null,
          traces: entry.traces ?? null,
          // The note travels with the entry it describes.
          notes: entry.notes ?? null,
          // Copying a day keeps the cooked weight with its quantity (#3534).
          cooked_quantity: entry.cooked_quantity ?? null,
        });
        log(
          'debug',
          `copyFoodEntries: Adding entry for food_id: ${entry.food_id} into meal_id: ${newFoodEntryMealId}`
        );
      } else {
        log(
          'debug',
          `Skipping duplicate food entry for food_id ${entry.food_id} in ${targetMealType} on ${targetDate}.`
        );
      }
    }
    const newEntries = entriesToCreate.length
      ? await foodRepository.bulkCreateFoodEntries(
          entriesToCreate,
          authenticatedUserId,
          { client }
        )
      : [];
    await client.query('COMMIT');
    return newEntries;
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        client.release(true);
        client = undefined;
      }
    }
    log(
      'error',
      `Error copying food entries for user ${authenticatedUserId} from ${sourceDate} ${sourceMealType} to ${targetDate} ${targetMealType}:`,
      error
    );
    throw error;
  } finally {
    client?.release();
  }
}
async function copyFoodEntriesFromUser(
  authenticatedUserId: string,
  actingUserId: string,
  sourceUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string
) {
  try {
    log(
      'info',
      `copyFoodEntriesFromUser: Copying from user ${sourceUserId} (${sourceDate} ${sourceMealType}) to user ${authenticatedUserId} (${targetDate} ${targetMealType}) by actor ${actingUserId}`
    );
    // Copy authorization must be evaluated for the real actor performing the
    // request, not the active/switched user (authenticatedUserId here is the
    // active-context user). Otherwise a delegate acting in another user's
    // context could copy a third party's diary using that user's grants.
    const hasAccess = await familyAccessRepository.checkCopyPermissions(
      actingUserId,
      sourceUserId
    );
    if (!hasAccess) {
      throw new Error(
        'Forbidden: You do not have permissions to copy from this family member.'
      );
    }
    const sourceMealTypeId = await resolveMealTypeId(
      sourceUserId,
      sourceMealType
    );
    if (!sourceMealTypeId) {
      throw new Error(`Invalid source meal type: ${sourceMealType}`);
    }
    const sourceEntries = await foodRepository.getFoodEntriesByDateAndMealType(
      sourceUserId,
      sourceDate,
      sourceMealTypeId
    );
    if (sourceEntries.length === 0) {
      log(
        'debug',
        `No food entries found for ${sourceMealType} on ${sourceDate} for user ${sourceUserId}. No entries to copy.`
      );
      return [];
    }
    const targetMealTypeId = await resolveMealTypeId(
      authenticatedUserId,
      targetMealType
    );
    if (!targetMealTypeId) {
      throw new Error(`Invalid target meal type: ${targetMealType}`);
    }
    const mealMapping = new Map();
    const entriesToCreate = [];
    for (const entry of sourceEntries) {
      let newFoodEntryMealId = null;
      if (entry.food_entry_meal_id) {
        if (mealMapping.has(entry.food_entry_meal_id)) {
          newFoodEntryMealId = mealMapping.get(entry.food_entry_meal_id);
        } else {
          const originalMeal =
            await foodEntryMealRepository.getFoodEntryMealById(
              entry.food_entry_meal_id,
              sourceUserId
            );
          if (originalMeal) {
            const newMeal = await foodEntryMealRepository.createFoodEntryMeal(
              {
                user_id: authenticatedUserId,
                meal_template_id: originalMeal.meal_template_id,
                meal_type_id: targetMealTypeId,
                entry_date: targetDate,
                entry_time: originalMeal.entry_time ?? null,
                name: originalMeal.name,
                description: originalMeal.description,
                // The note travels with the meal container it describes.
                notes: originalMeal.notes ?? null,
                quantity: originalMeal.quantity,
                unit: originalMeal.unit,
              },
              actingUserId
            );
            newFoodEntryMealId = newMeal.id;
            mealMapping.set(entry.food_entry_meal_id, newFoodEntryMealId);
          }
        }
      }
      const existingEntry = await foodRepository.getFoodEntryByDetails(
        authenticatedUserId,
        entry.food_id,
        targetMealTypeId,
        targetDate,
        entry.variant_id,
        newFoodEntryMealId
      );
      if (!existingEntry) {
        entriesToCreate.push({
          user_id: authenticatedUserId,
          created_by_user_id: actingUserId,
          food_id: entry.food_id,
          meal_type_id: targetMealTypeId,
          food_entry_meal_id: newFoodEntryMealId,
          quantity: Number(entry.quantity ?? 0),
          unit: entry.unit,
          entry_date: targetDate,
          entry_time: entry.entry_time ?? null,
          variant_id: copiedVariantId(entry),
          meal_plan_template_id: null,
          food_name: entry.food_name,
          brand_name: entry.brand_name,
          serving_size: Number(entry.serving_size ?? 0),
          serving_unit: entry.serving_unit,
          calories: entry.calories,
          protein: entry.protein,
          carbs: entry.carbs,
          fat: entry.fat,
          saturated_fat: entry.saturated_fat,
          polyunsaturated_fat: entry.polyunsaturated_fat,
          monounsaturated_fat: entry.monounsaturated_fat,
          trans_fat: entry.trans_fat,
          cholesterol: entry.cholesterol,
          sodium: entry.sodium,
          potassium: entry.potassium,
          dietary_fiber: entry.dietary_fiber,
          sugars: entry.sugars,
          vitamin_a: entry.vitamin_a,
          vitamin_c: entry.vitamin_c,
          calcium: entry.calcium,
          iron: entry.iron,
          caffeine_mg: entry.caffeine_mg,
          water_ml: entry.water_ml,
          alcohol_g: entry.alcohol_g,
          added_sugars: entry.added_sugars,
          glycemic_index: entry.glycemic_index,
          custom_nutrients: sanitizeCustomNutrients(entry.custom_nutrients),
          allergens: entry.allergens ?? null,
          traces: entry.traces ?? null,
          // The note travels with the entry it describes.
          notes: entry.notes ?? null,
          // Copying a day keeps the cooked weight with its quantity (#3534).
          cooked_quantity: entry.cooked_quantity ?? null,
        });
      }
    }
    if (entriesToCreate.length === 0) {
      return [];
    }
    const newEntries = await foodRepository.bulkCreateFoodEntries(
      entriesToCreate,
      authenticatedUserId
    );
    return newEntries;
  } catch (error) {
    log(
      'error',
      `Error copying food entries from user ${sourceUserId} to ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

async function requireFamilyCopyPermission(
  actingUserId: string,
  familyUserId: string,
  direction: 'from' | 'to'
) {
  const hasAccess = await familyAccessRepository.checkCopyPermissions(
    actingUserId,
    familyUserId
  );
  if (!hasAccess) {
    throw copyStatusError(
      `Forbidden: You do not have permissions to copy ${direction} this family member.`,
      403
    );
  }
}

async function copySelectedFoodEntries(
  targetUserId: string,
  actingUserId: string,
  sourceUserId: string,
  sourceDate: string,
  targetDate: string,
  targetMealType: string,
  selections: CopySelectedFoodEntriesFromUserBody['entries'],
  fingerprintVersion?: FoodEntryCopyFingerprintVersion
) {
  const targetMealTypeId = await resolveMealTypeId(
    targetUserId,
    targetMealType
  );
  if (!targetMealTypeId) {
    throw copyStatusError('Invalid target meal type.', 400);
  }

  const fingerprints = acceptedCopyFingerprints(fingerprintVersion);
  // Re-fetch every source row using the server-derived owner. The repository
  // repeats this check under the same transaction as the destination writes.
  const selectedEntries = await Promise.all(
    selections.map(async (selection) => ({
      selection,
      entry: await foodRepository.getFoodEntryById(
        selection.entryId,
        sourceUserId
      ),
    }))
  );
  for (const { selection, entry } of selectedEntries) {
    if (
      !entry ||
      entry.id !== selection.entryId ||
      entry.user_id !== sourceUserId ||
      entry.entry_date !== sourceDate ||
      !fingerprints(entry).includes(selection.sourceFingerprint) ||
      !Number.isFinite(Number(entry.serving_size)) ||
      Number(entry.serving_size) <= 0
    ) {
      throw copyStatusError(
        'One or more source entries changed. Refresh the family diary.',
        409
      );
    }
  }
  return foodRepository.copySelectedFoodEntries({
    targetUserId,
    actingUserId,
    sourceUserId,
    sourceDate,
    targetDate,
    targetMealTypeId,
    selections,
    ...(fingerprintVersion ? { fingerprintVersion } : {}),
  });
}

async function copySelectedFoodEntriesFromUser(
  targetUserId: string,
  actingUserId: string,
  sourceUserId: string,
  sourceDate: string,
  targetDate: string,
  targetMealType: string,
  selections: CopySelectedFoodEntriesFromUserBody['entries']
) {
  await requireFamilyCopyPermission(actingUserId, sourceUserId, 'from');
  return copySelectedFoodEntries(
    targetUserId,
    actingUserId,
    sourceUserId,
    sourceDate,
    targetDate,
    targetMealType,
    selections
  );
}

async function copySelectedFoodEntriesToUser(
  actingUserId: string,
  targetUserId: string,
  sourceDate: string,
  targetDate: string,
  targetMealType: string,
  selections: CopySelectedFoodEntriesToUserBody['entries']
) {
  await requireFamilyCopyPermission(actingUserId, targetUserId, 'to');
  return copySelectedFoodEntries(
    targetUserId,
    actingUserId,
    actingUserId,
    sourceDate,
    targetDate,
    targetMealType,
    selections,
    'to-user'
  );
}

async function copyReviewedFoodEntries(
  targetUserId: string,
  actingUserId: string,
  sourceUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string,
  reviewedEntries: CopyReviewedFoodEntriesFromUserBody['entries'],
  fingerprintVersion?: FoodEntryCopyFingerprintVersion
) {
  const sourceMealTypeId = await resolveMealTypeId(
    sourceUserId,
    sourceMealType
  );
  const targetMealTypeId = await resolveMealTypeId(
    targetUserId,
    targetMealType
  );
  if (!sourceMealTypeId || !targetMealTypeId) {
    throw copyStatusError('Invalid source or target meal type.', 400);
  }

  const currentSourceEntries =
    await foodRepository.getFoodEntriesByDateAndMealType(
      sourceUserId,
      sourceDate,
      sourceMealTypeId
    );
  if (
    !hasExactReviewedFoodEntrySnapshot(
      currentSourceEntries,
      reviewedEntries,
      acceptedCopyFingerprints(fingerprintVersion)
    )
  ) {
    throw copyStatusError(
      'One or more source entries changed. Refresh the family diary.',
      409
    );
  }

  return foodRepository.copyReviewedFoodEntriesFromUser({
    targetUserId,
    actingUserId,
    sourceUserId,
    sourceDate,
    sourceMealTypeId,
    targetDate,
    targetMealTypeId,
    reviewedEntries,
    ...(fingerprintVersion ? { fingerprintVersion } : {}),
  });
}

async function copyReviewedFoodEntriesFromUser(
  targetUserId: string,
  actingUserId: string,
  sourceUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string,
  reviewedEntries: CopyReviewedFoodEntriesFromUserBody['entries']
) {
  await requireFamilyCopyPermission(actingUserId, sourceUserId, 'from');
  return copyReviewedFoodEntries(
    targetUserId,
    actingUserId,
    sourceUserId,
    sourceDate,
    sourceMealType,
    targetDate,
    targetMealType,
    reviewedEntries
  );
}

async function copyReviewedFoodEntriesToUser(
  actingUserId: string,
  targetUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string,
  reviewedEntries: CopyReviewedFoodEntriesToUserBody['entries']
) {
  await requireFamilyCopyPermission(actingUserId, targetUserId, 'to');
  return copyReviewedFoodEntries(
    targetUserId,
    actingUserId,
    actingUserId,
    sourceDate,
    sourceMealType,
    targetDate,
    targetMealType,
    reviewedEntries,
    'to-user'
  );
}
async function copyFoodEntriesToUser(
  authenticatedUserId: string,
  actingUserId: string,
  targetUserId: string,
  sourceDate: string,
  sourceMealType: string,
  targetDate: string,
  targetMealType: string
) {
  try {
    log(
      'info',
      `copyFoodEntriesToUser: Copying from user ${authenticatedUserId} (${sourceDate} ${sourceMealType}) to user ${targetUserId} (${targetDate} ${targetMealType}) by actor ${actingUserId}`
    );
    // Authorize the real actor, not the active/switched user — see
    // copyFoodEntriesFromUser.
    const hasAccess = await familyAccessRepository.checkCopyPermissions(
      actingUserId,
      targetUserId
    );
    if (!hasAccess) {
      throw new Error(
        'Forbidden: You do not have permissions to copy to this family member.'
      );
    }
    const sourceMealTypeId = await resolveMealTypeId(
      authenticatedUserId,
      sourceMealType
    );
    if (!sourceMealTypeId) {
      throw new Error(`Invalid source meal type: ${sourceMealType}`);
    }
    const sourceEntries = await foodRepository.getFoodEntriesByDateAndMealType(
      authenticatedUserId,
      sourceDate,
      sourceMealTypeId
    );
    if (sourceEntries.length === 0) {
      log(
        'debug',
        `No food entries found for ${sourceMealType} on ${sourceDate} for user ${authenticatedUserId}. No entries to copy.`
      );
      return [];
    }
    const targetMealTypeId = await resolveMealTypeId(
      targetUserId,
      targetMealType
    );
    if (!targetMealTypeId) {
      throw new Error(`Invalid target meal type: ${targetMealType}`);
    }
    const mealMapping = new Map();
    const entriesToCreate = [];
    for (const entry of sourceEntries) {
      let newFoodEntryMealId = null;
      if (entry.food_entry_meal_id) {
        if (mealMapping.has(entry.food_entry_meal_id)) {
          newFoodEntryMealId = mealMapping.get(entry.food_entry_meal_id);
        } else {
          const originalMeal =
            await foodEntryMealRepository.getFoodEntryMealById(
              entry.food_entry_meal_id,
              authenticatedUserId
            );
          if (originalMeal) {
            const newMeal = await foodEntryMealRepository.createFoodEntryMeal(
              {
                user_id: targetUserId,
                meal_template_id: originalMeal.meal_template_id,
                meal_type_id: targetMealTypeId,
                entry_date: targetDate,
                entry_time: originalMeal.entry_time ?? null,
                name: originalMeal.name,
                description: originalMeal.description,
                // The note travels with the meal container it describes.
                notes: originalMeal.notes ?? null,
                quantity: originalMeal.quantity,
                unit: originalMeal.unit,
              },
              actingUserId
            );
            newFoodEntryMealId = newMeal.id;
            mealMapping.set(entry.food_entry_meal_id, newFoodEntryMealId);
          }
        }
      }
      const existingEntry = await foodRepository.getFoodEntryByDetails(
        targetUserId,
        entry.food_id,
        targetMealTypeId,
        targetDate,
        entry.variant_id,
        newFoodEntryMealId
      );
      if (!existingEntry) {
        entriesToCreate.push({
          user_id: targetUserId,
          created_by_user_id: actingUserId,
          food_id: entry.food_id,
          meal_type_id: targetMealTypeId,
          food_entry_meal_id: newFoodEntryMealId,
          quantity: Number(entry.quantity ?? 0),
          unit: entry.unit,
          entry_date: targetDate,
          entry_time: entry.entry_time ?? null,
          variant_id: copiedVariantId(entry),
          meal_plan_template_id: null,
          food_name: entry.food_name,
          brand_name: entry.brand_name,
          serving_size: Number(entry.serving_size ?? 0),
          serving_unit: entry.serving_unit,
          calories: entry.calories,
          protein: entry.protein,
          carbs: entry.carbs,
          fat: entry.fat,
          saturated_fat: entry.saturated_fat,
          polyunsaturated_fat: entry.polyunsaturated_fat,
          monounsaturated_fat: entry.monounsaturated_fat,
          trans_fat: entry.trans_fat,
          cholesterol: entry.cholesterol,
          sodium: entry.sodium,
          potassium: entry.potassium,
          dietary_fiber: entry.dietary_fiber,
          sugars: entry.sugars,
          vitamin_a: entry.vitamin_a,
          vitamin_c: entry.vitamin_c,
          calcium: entry.calcium,
          iron: entry.iron,
          caffeine_mg: entry.caffeine_mg,
          water_ml: entry.water_ml,
          alcohol_g: entry.alcohol_g,
          added_sugars: entry.added_sugars,
          glycemic_index: entry.glycemic_index,
          custom_nutrients: sanitizeCustomNutrients(entry.custom_nutrients),
          allergens: entry.allergens ?? null,
          traces: entry.traces ?? null,
          // The note travels with the entry it describes.
          notes: entry.notes ?? null,
          // Copying a day keeps the cooked weight with its quantity (#3534).
          cooked_quantity: entry.cooked_quantity ?? null,
        });
      }
    }
    if (entriesToCreate.length === 0) {
      return [];
    }
    const newEntries = await foodRepository.bulkCreateFoodEntries(
      entriesToCreate,
      targetUserId
    );
    return newEntries;
  } catch (error) {
    log(
      'error',
      `Error copying food entries from user ${authenticatedUserId} to user ${targetUserId}:`,
      error
    );
    throw error;
  }
}
async function copyFoodEntriesFromYesterday(
  authenticatedUserId: string,
  actingUserId: string,
  mealType: string,
  targetDate: string,
  useCurrentTime = false,
  copyTimezone?: string
) {
  try {
    const [yearStr, monthStr, dayStr] = targetDate.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    const day = parseInt(dayStr, 10);
    if (isNaN(year) || isNaN(month) || isNaN(day)) {
      throw new Error('Invalid date format provided for targetDate.');
    }
    const priorDay = new Date(Date.UTC(year, month - 1, day));
    priorDay.setUTCDate(priorDay.getUTCDate() - 1);
    const sourceDate = priorDay.toISOString().split('T')[0];
    log(
      'info',
      `copyFoodEntriesFromYesterday: Calculating sourceDate ${sourceDate} from targetDate ${targetDate}`
    );
    // Delegate to consolidated copyFoodEntries function
    return await copyFoodEntries(
      authenticatedUserId,
      actingUserId,
      sourceDate,
      mealType,
      targetDate,
      mealType,
      useCurrentTime,
      copyTimezone
    );
  } catch (error) {
    log(
      'error',
      `Error copying food entries from prior day for user ${authenticatedUserId} to ${targetDate} ${mealType}:`,
      error
    );
    throw error;
  }
}
async function copyAllFoodEntries(
  authenticatedUserId: string,
  actingUserId: string,
  sourceDate: string,
  targetDate: string
) {
  try {
    log(
      'info',
      `copyAllFoodEntries: Copying entire day from ${sourceDate} to ${targetDate} for user ${authenticatedUserId}`
    );
    // 1. Fetch all entries from the source day to find used meal slots
    const allSourceEntries = await foodRepository.getFoodEntriesByDate(
      authenticatedUserId,
      sourceDate
    );
    if (allSourceEntries.length === 0) {
      log(
        'debug',
        `No food entries found on ${sourceDate} for user ${authenticatedUserId}. Nothing to copy.`
      );
      return [];
    }
    // 2. Identify unique meal type selectors (slots) that have data. Group by
    // the canonical id when present so two types that share a name (a custom
    // type colliding with a system default) stay separate; the name is only a
    // fallback for legacy rows without an id.
    // The repository returns loosely-typed rows; name the two columns we read.
    const sourceEntryRows = allSourceEntries as {
      meal_type_id?: string;
      meal_type?: string;
    }[];
    const usedMealTypeSelectors: (string | undefined)[] = [
      ...new Set(sourceEntryRows.map((e) => e.meal_type_id ?? e.meal_type)),
    ];
    log(
      'debug',
      `copyAllFoodEntries: Found ${usedMealTypeSelectors.length} slots with data: ${usedMealTypeSelectors.join(', ')}`
    );
    const allCopiedEntries = [];
    // 3. Loop through each slot and perform a Deep Copy. The selector may be
    // a canonical id (normal rows) or a legacy name; copyFoodEntries resolves
    // both to the exact id.
    for (const mealTypeSelector of usedMealTypeSelectors) {
      // Skip rows carrying neither an id nor a name: coercing undefined here
      // would produce the string "undefined", which is truthy and would slip
      // past the resolver's empty-selector guard.
      if (!mealTypeSelector) continue;
      const copiedEntries = await copyFoodEntries(
        authenticatedUserId,
        actingUserId,
        sourceDate,
        mealTypeSelector,
        targetDate,
        mealTypeSelector
      );
      allCopiedEntries.push(...copiedEntries);
    }
    log(
      'info',
      `Successfully copied entire day (${allCopiedEntries.length} entries) from ${sourceDate} to ${targetDate} for user ${authenticatedUserId}.`
    );
    return allCopiedEntries;
  } catch (error) {
    log(
      'error',
      `Error copying all food entries for user ${authenticatedUserId} from ${sourceDate} to ${targetDate}:`,
      error
    );
    throw error;
  }
}
async function copyAllFoodEntriesFromYesterday(
  authenticatedUserId: string,
  actingUserId: string,
  targetDate: string
) {
  try {
    const [yearStr, monthStr, dayStr] = targetDate.split('-');
    const year = parseInt(yearStr, 10);
    const month = parseInt(monthStr, 10);
    const day = parseInt(dayStr, 10);
    if (isNaN(year) || isNaN(month) || isNaN(day)) {
      throw new Error('Invalid date format provided for targetDate.');
    }
    const priorDay = new Date(Date.UTC(year, month - 1, day));
    priorDay.setUTCDate(priorDay.getUTCDate() - 1);
    const sourceDate = priorDay.toISOString().split('T')[0];
    return await copyAllFoodEntries(
      authenticatedUserId,
      actingUserId,
      sourceDate,
      targetDate
    );
  } catch (error) {
    log(
      'error',
      `Error copying all food entries from prior day for user ${authenticatedUserId} to ${targetDate}:`,
      error
    );
    throw error;
  }
}
async function getDailyNutritionSummary(userId: string, date: string) {
  try {
    const summary = await foodRepository.getDailyNutritionSummary(userId, date);
    if (!summary) {
      // Return a zero-initialized summary if no entries are found for the date
      return {
        total_calories: 0,
        total_protein: 0,
        total_carbs: 0,
        total_fat: 0,
        total_dietary_fiber: 0,
      };
    }
    return summary;
  } catch (error) {
    log(
      'error',
      `Error fetching daily nutrition summary for user ${userId} on ${date} in foodService:`,
      error
    );
    throw error;
  }
}
// New functions for food_entry_meals logic
// Safety net for the recursive flatten. The meal service validates template
// nesting at <= MAX_MEAL_NESTING_DEPTH (5) at write time; this slightly higher
// cap protects the diary expansion against unexpectedly deep/legacy structures.
const MAX_MEAL_FLATTEN_DEPTH = 6;
const MAX_MEAL_LEAF_ENTRIES = 500;

type FlattenMealRecord = {
  foods?: MealFoodInput[];
  serving_size?: number | null;
  serving_unit?: string | null;
  total_servings?: number | null;
} | null;

interface FlattenContext {
  authenticatedUserId: string;
  actingUserId: string;
  targetUserId: string;
  mealTypeId: string;
  entryDate: string;
  entryTime?: string | null;
  foodEntryMealId: string;
  mealCache?: Map<string, FlattenMealRecord>;
  leafCount?: { count: number };
}

// Recursively flattens a meal's ingredient list (foods and linked sub-meals)
// into leaf food_entries, composing the portion multiplier down the tree so a
// linked meal scales by its own serving yield. Sub-meals never produce their
// own diary rows — only leaf foods do, which keeps diary/reporting unchanged.
async function buildLeafFoodEntries(
  components: MealFoodInput[] | null | undefined,
  multiplier: number,
  ctx: FlattenContext,
  depth = 0
) {
  const mealCache = (ctx.mealCache ??= new Map<string, FlattenMealRecord>());
  const leafCount = (ctx.leafCount ??= { count: 0 });
  const countLeaf = () => {
    leafCount.count += 1;
    if (leafCount.count > MAX_MEAL_LEAF_ENTRIES) {
      throw Object.assign(
        new Error(
          `Expanded meal exceeds the maximum of ${MAX_MEAL_LEAF_ENTRIES} food entries.`
        ),
        { status: 400 }
      );
    }
  };
  const entries: FoodEntryInput[] = [];
  if (depth > MAX_MEAL_FLATTEN_DEPTH) {
    log(
      'warn',
      `Max meal nesting depth (${MAX_MEAL_FLATTEN_DEPTH}) exceeded while flattening meal for diary; stopping recursion.`
    );
    return entries;
  }
  for (const component of components || []) {
    const isMeal = component.item_type === 'meal';
    if (isMeal) {
      const childMealId = component.child_meal_id;
      if (childMealId) {
        let child: FlattenMealRecord | undefined = mealCache.get(childMealId);
        if (child === undefined && !mealCache.has(childMealId)) {
          try {
            child =
              (await mealRepository.getMealById(
                childMealId,
                ctx.authenticatedUserId
              )) ?? null;
          } catch {
            child = null;
            log(
              'warn',
              `Linked meal ${childMealId} not found/accessible while flattening; falling back to snapshot.`
            );
          }
          mealCache.set(childMealId, child ?? null);
        }
        if (child) {
          const servingSize = Number(child.serving_size) || 1.0;
          const totalServings = Number(child.total_servings) || 1.0;
          const denominator = servingSize * totalServings;
          const quantityInBaseUnit =
            component.unit === 'serving' &&
            child.serving_unit &&
            child.serving_unit !== 'serving'
              ? (Number(component.quantity) || 0) * servingSize
              : Number(component.quantity) || 0;
          const childFactor =
            denominator > 0 ? quantityInBaseUnit / denominator : 1.0;
          const childEntries = await buildLeafFoodEntries(
            child.foods,
            multiplier * childFactor,
            ctx,
            depth + 1
          );
          entries.push(...childEntries);
          continue;
        }
      }

      // Fallback for deleted sub-meals (where child_meal_id is null or not found):
      // Treat as a static custom food entry using its snapshot nutrients.
      // Stored snapshots hold full-recipe totals for `component.serving_size`,
      // so scale by `quantity / serving_size` before applying the parent multiplier.
      countLeaf();
      const snapshotQuantity = Number(component.quantity) || 0;
      const snapshotServingSize = Number(component.serving_size);
      const snapshotQuantityInBaseUnit =
        component.unit === 'serving' &&
        component.serving_unit &&
        component.serving_unit !== 'serving' &&
        Number.isFinite(snapshotServingSize) &&
        snapshotServingSize > 0
          ? snapshotQuantity * snapshotServingSize
          : snapshotQuantity;
      const snapshotFraction =
        Number.isFinite(snapshotServingSize) && snapshotServingSize > 0
          ? snapshotQuantityInBaseUnit / snapshotServingSize
          : 1;
      const fallbackNutrientScale = multiplier * snapshotFraction;
      const fallbackQuantity = snapshotQuantity * multiplier;
      const fallbackUnit = component.unit || 'serving';
      const scaledCustomNutrients =
        component.custom_nutrients &&
        typeof component.custom_nutrients === 'object' &&
        !Array.isArray(component.custom_nutrients)
          ? Object.fromEntries(
              Object.entries(component.custom_nutrients).map(([k, v]) => {
                if (v === null || v === undefined || String(v).trim() === '') {
                  return [k, v];
                }
                const n = Number(v);
                return [k, Number.isFinite(n) ? n * fallbackNutrientScale : v];
              })
            )
          : null;
      entries.push({
        user_id: ctx.targetUserId,
        created_by_user_id: ctx.actingUserId,
        food_id: null,
        variant_id: null,
        meal_type_id: ctx.mealTypeId,
        entry_date: ctx.entryDate,
        entry_time: ctx.entryTime ?? null,
        food_entry_meal_id: ctx.foodEntryMealId,
        food_name: component.food_name || 'Deleted Sub-Meal',
        quantity: fallbackQuantity,
        unit: fallbackUnit,
        // The nutrients below are already for the whole quantity; readers
        // scale by quantity / serving_size, so a null size dropped the row.
        serving_size: fallbackQuantity > 0 ? fallbackQuantity : 1,
        serving_unit: fallbackUnit,
        calories: (Number(component.calories) || 0) * fallbackNutrientScale,
        protein: (Number(component.protein) || 0) * fallbackNutrientScale,
        carbs: (Number(component.carbs) || 0) * fallbackNutrientScale,
        fat: (Number(component.fat) || 0) * fallbackNutrientScale,
        saturated_fat:
          (Number(component.saturated_fat) || 0) * fallbackNutrientScale,
        polyunsaturated_fat:
          (Number(component.polyunsaturated_fat) || 0) * fallbackNutrientScale,
        monounsaturated_fat:
          (Number(component.monounsaturated_fat) || 0) * fallbackNutrientScale,
        trans_fat: (Number(component.trans_fat) || 0) * fallbackNutrientScale,
        cholesterol:
          (Number(component.cholesterol) || 0) * fallbackNutrientScale,
        sodium: (Number(component.sodium) || 0) * fallbackNutrientScale,
        potassium: (Number(component.potassium) || 0) * fallbackNutrientScale,
        dietary_fiber:
          (Number(component.dietary_fiber) || 0) * fallbackNutrientScale,
        sugars: (Number(component.sugars) || 0) * fallbackNutrientScale,
        vitamin_a: (Number(component.vitamin_a) || 0) * fallbackNutrientScale,
        vitamin_c: (Number(component.vitamin_c) || 0) * fallbackNutrientScale,
        calcium: (Number(component.calcium) || 0) * fallbackNutrientScale,
        iron: (Number(component.iron) || 0) * fallbackNutrientScale,
        caffeine_mg:
          (Number(component.caffeine_mg) || 0) * fallbackNutrientScale,
        water_ml: (Number(component.water_ml) || 0) * fallbackNutrientScale,
        alcohol_g: (Number(component.alcohol_g) || 0) * fallbackNutrientScale,
        added_sugars:
          component.added_sugars === null ||
          component.added_sugars === undefined
            ? null
            : Number(component.added_sugars) * fallbackNutrientScale,
        glycemic_index: component.glycemic_index || null,
        custom_nutrients: scaledCustomNutrients,
      });
      continue;
    }
    countLeaf();
    const food = await foodRepository.getFoodById(
      String(component.food_id),
      ctx.authenticatedUserId
    );
    if (!food) {
      log(
        'warn',
        `Food with ID ${component.food_id} not found while flattening meal. Skipping.`
      );
      continue;
    }
    const variantId = component.variant_id || food.default_variant?.id;
    if (!variantId) {
      log(
        'warn',
        `No variant ID found for food ${component.food_id} while flattening meal. Skipping.`
      );
      continue;
    }
    const variant = await foodRepository.getFoodVariantById(
      variantId,
      ctx.authenticatedUserId
    );
    if (!variant) {
      log(
        'warn',
        `Food variant ${variantId} not found for food ${component.food_id} while flattening meal. Skipping.`
      );
      continue;
    }
    const snapshot = buildFoodEntrySnapshot(food, variant);
    const variantServingSize = Number(variant.serving_size);
    const shouldScaleServingUnit =
      component.unit === 'serving' &&
      Boolean(variant.serving_unit) &&
      variant.serving_unit !== 'serving' &&
      Number.isFinite(variantServingSize) &&
      variantServingSize > 0;
    const leafQuantity =
      (Number(component.quantity) || 0) *
      (shouldScaleServingUnit ? variantServingSize : 1) *
      multiplier;
    const leafUnit = shouldScaleServingUnit
      ? variant.serving_unit
      : component.unit;
    entries.push({
      user_id: ctx.targetUserId,
      created_by_user_id: ctx.actingUserId,
      food_id: component.food_id,
      meal_type_id: ctx.mealTypeId,
      quantity: leafQuantity,
      unit: leafUnit,
      variant_id: variantId,
      entry_date: ctx.entryDate,
      entry_time: ctx.entryTime ?? null,
      food_entry_meal_id: ctx.foodEntryMealId,
      ...snapshot,
    });
  }
  return entries;
}

/**
 * Resolves the denominator and portion multiplier for a logged meal.
 * Prefers the entry's own snapshot (or explicit overrides) so editing or
 * deleting the template later cannot shift a past entry. Falls back to the
 * live template for rows predating the snapshot columns, or defaults to 1.0.
 */
async function resolveLoggedMealPortion(
  entry: {
    meal_template_id?: string | null;
    quantity?: number | null;
    unit?: string | null;
    legacy_serving_unit_math?: boolean;
    entry_total_servings?: number | null;
  },
  authenticatedUserId: string,
  overrides?: {
    entry_total_servings?: number | null;
    transactionClient?: PoolClient;
  }
): Promise<{
  totalServings: number | null;
  multiplier: number;
}> {
  const consumedQuantity = Number(entry.quantity) || 1.0;
  let totalServings =
    overrides?.entry_total_servings !== undefined
      ? overrides.entry_total_servings
      : (entry.entry_total_servings ?? null);

  // If a template is linked and we are missing snapshot values, fetch the template to populate them
  if (entry.meal_template_id && totalServings === null) {
    try {
      const template = overrides?.transactionClient
        ? await mealRepository.getMealById(
            entry.meal_template_id,
            authenticatedUserId,
            overrides.transactionClient
          )
        : await mealRepository.getMealById(
            entry.meal_template_id,
            authenticatedUserId
          );
      if (template) {
        if (template.serving_unit === 'serving') {
          totalServings = Number(template.total_servings) || 1.0;
        } else {
          totalServings =
            (Number(template.serving_size) || 1.0) *
            (Number(template.total_servings) || 1.0);
        }
      }
    } catch (err) {
      if (overrides?.transactionClient) throw err;
      log(
        'warn',
        'Failed to fetch meal template for unscaling / portion resolution:',
        err
      );
    }
  }

  const effectiveTotalServings = Number(totalServings) || 1.0;

  let multiplier = 1.0;
  if (
    entry.meal_template_id ||
    entry.entry_total_servings ||
    overrides?.entry_total_servings
  ) {
    if (entry.legacy_serving_unit_math && entry.unit === 'serving') {
      multiplier = consumedQuantity;
    } else {
      multiplier =
        effectiveTotalServings > 0
          ? consumedQuantity / effectiveTotalServings
          : 1.0;
    }
  }

  return {
    totalServings,
    multiplier,
  };
}

async function createFoodEntryMeal(
  authenticatedUserId: string,
  actingUserId: string,
  mealData: LoggedMealInput
) {
  log(
    'info',
    `createFoodEntryMeal in foodEntryService: authenticatedUserId: ${authenticatedUserId}, actingUserId: ${actingUserId}, meal_template_id: ${mealData.meal_template_id ?? null}, meal_type_id: ${mealData.meal_type_id ?? null}, entry_date: ${mealData.entry_date ?? null}, quantity: ${mealData.quantity ?? 1}, unit: ${mealData.unit ?? 'serving'}, foodCount: ${mealData.foods?.length ?? 0}`
  );
  try {
    const targetUserId = mealData.user_id || authenticatedUserId;
    if (mealData.client_id) {
      // A request with this key already stored its meal (for example one that
      // timed out on the phone but committed here): answer with that meal and
      // log nothing. The parent and its components are written in one
      // transaction, so a stored meal is always a finished one, even one with
      // no foods, and is never rebuilt.
      const stored = await foodEntryMealRepository.findFoodEntryMealByClientId(
        targetUserId,
        mealData.client_id
      );
      if (stored) return stored;
    }
    // Backwards compatibility (issue #1023): clients on the new serving model
    // send X-Meal-Model-Version: 2. Old clients omit the header — for
    // serving-unit logs they expected the legacy special-case math
    // (multiplier = quantity), so mark the new row as legacy and compute the
    // multiplier accordingly. Non-serving units collapse identically either
    // way, so the flag has no effect there.
    const clientMealModelVersion =
      Number(mealData._clientMealModelVersion) || 1;
    const isLegacyClient = clientMealModelVersion < 2;
    const useLegacyServingMath =
      isLegacyClient && (mealData.unit || 'serving') === 'serving';

    let foodsToProcess = mealData.foods || [];
    let description = mealData.description || null;
    let name = mealData.name;
    let fetchedTemplateTotalServings: number | undefined;

    // If a meal_template id is provided fetch the template for name, description, and foods if not provided.
    if (mealData.meal_template_id) {
      log(
        'info',
        `Fetching meal template ${mealData.meal_template_id} for serving size, name, description, and foods.`
      );
      const mealTemplate = await mealRepository.getMealById(
        mealData.meal_template_id,
        authenticatedUserId
      );
      if (mealTemplate) {
        if (!name && mealTemplate.name) {
          name = mealTemplate.name;
        }
        if (!description && mealTemplate.description) {
          description = mealTemplate.description;
        }
        if (
          mealData.entry_total_servings === undefined ||
          mealData.entry_total_servings === null
        ) {
          fetchedTemplateTotalServings =
            mealTemplate.serving_unit === 'serving'
              ? Number(mealTemplate.total_servings) || 1.0
              : (Number(mealTemplate.serving_size) || 1.0) *
                (Number(mealTemplate.total_servings) || 1.0);
        }
        log(
          'info',
          `Meal template serving: ${mealTemplate.serving_size || 1.0} ${mealTemplate.serving_unit || 'serving'} × ${mealTemplate.total_servings || 1.0} servings`
        );
        // If no specific foods provided use template
        if (!mealData.foods || mealData.foods.length === 0) {
          if (mealTemplate.foods) {
            foodsToProcess = mealTemplate.foods;
          } else {
            log(
              'warn',
              `Meal template ${mealData.meal_template_id} has no foods.`
            );
          }
        }
      } else {
        log(
          'warn',
          `Meal template ${mealData.meal_template_id} not found when creating food entry meal.`
        );
      }
    }

    const portion = await resolveLoggedMealPortion(
      {
        meal_template_id: mealData.meal_template_id,
        quantity: Number(mealData.quantity) || 1.0,
        unit: mealData.unit || 'serving',
        legacy_serving_unit_math: useLegacyServingMath,
        entry_total_servings:
          mealData.entry_total_servings ?? fetchedTemplateTotalServings,
      },
      authenticatedUserId
    );

    // The parent and its components are one transaction: a request that dies
    // part-way leaves nothing behind, so a replayed key never meets a
    // half-written meal.
    const client = await getClient(targetUserId, actingUserId);
    let newFoodEntryMeal;
    try {
      await client.query('BEGIN');
      // 1. Create the parent food_entry_meals record with quantity, unit, name, description, and snapshotted yield.
      newFoodEntryMeal =
        await foodEntryMealRepository.createFoodEntryMealWithClient(
          client,
          {
            user_id: targetUserId, // Use target user ID
            meal_template_id: mealData.meal_template_id || null,
            meal_type_id: mealData.meal_type_id || null,
            meal_type: mealData.meal_type,
            entry_date: mealData.entry_date ?? '',
            entry_time: mealData.entry_time ?? null,
            name: name ?? '',
            description: description,
            // No meal-template fallback, unlike description: a note is authored
            // for this occasion. The template's own note is shown beside it.
            notes: mealData.notes ?? null,
            quantity: Number(mealData.quantity) || 1.0, // Default to 1.0
            unit: mealData.unit || 'serving', // Default to 'serving'
            legacy_serving_unit_math: useLegacyServingMath,
            entry_total_servings: portion.totalServings,
            client_id: mealData.client_id ?? null,
          },
          actingUserId
        );
      log(
        'info',
        `Portion multiplier: ${portion.multiplier} (consumed: ${Number(mealData.quantity) || 1.0}, total_servings: ${portion.totalServings}, has_template: ${!!mealData.meal_template_id}, legacy_client: ${isLegacyClient}, legacy_math: ${useLegacyServingMath})`
      );
      // 2. Create component food_entries records with scaled quantities.
      // buildLeafFoodEntries recursively flattens any linked sub-meals so the
      // diary only ever stores leaf foods (see MEAL_COMPOSITION_PLAN.md).
      const entriesToCreate = await buildLeafFoodEntries(
        foodsToProcess,
        portion.multiplier,
        {
          authenticatedUserId,
          actingUserId,
          targetUserId: newFoodEntryMeal.user_id, // target user from the created meal
          mealTypeId: newFoodEntryMeal.meal_type_id,
          entryDate: mealData.entry_date ?? '',
          entryTime: newFoodEntryMeal.entry_time ?? null,
          foodEntryMealId: newFoodEntryMeal.id,
        }
      );
      if (entriesToCreate.length > 0) {
        await foodRepository.bulkCreateFoodEntries(
          entriesToCreate,
          authenticatedUserId,
          { client }
        );
        log(
          'info',
          `Created ${entriesToCreate.length} component food entries for food_entry_meal ${newFoodEntryMeal.id}.`
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      // A copy of this same request committed its meal first (the insert
      // waited for it, so that meal is complete). That one is the meal; this
      // one is the duplicate.
      if (
        mealData.client_id &&
        isUniqueViolationOn(error, FOOD_ENTRY_MEAL_CLIENT_ID_INDEX)
      ) {
        const winner =
          await foodEntryMealRepository.findFoodEntryMealByClientId(
            targetUserId,
            mealData.client_id
          );
        if (winner) return winner;
      }
      throw error;
    } finally {
      client.release();
    }
    return newFoodEntryMeal;
  } catch (error) {
    log(
      'error',
      `Error creating food entry meal for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// Lightweight parent read for a meal container, without its component
// food_entries. Used to decide whether a quantity/unit change is real before
// choosing between the metadata-only move and the full rebuild path.
export interface FoodEntryMealMeta {
  id: string;
  quantity: number | null;
  unit: string | null;
  meal_type_id: string | null;
  entry_time?: string | null;
}

async function getFoodEntryMealMeta(
  userId: string,
  foodEntryMealId: string
): Promise<FoodEntryMealMeta | null> {
  const row = await foodEntryMealRepository.getFoodEntryMealById(
    foodEntryMealId,
    userId
  );
  if (!row || row.user_id !== userId) return null;
  return {
    id: row.id,
    quantity:
      row.quantity !== null && row.quantity !== undefined
        ? Number(row.quantity)
        : null,
    unit: row.unit ?? null,
    meal_type_id: row.meal_type_id ?? null,
    entry_time: row.entry_time ?? null,
  };
}

// Metadata-only move of a meal container (and its components) to another meal
// type. This intentionally avoids the delete-and-rebuild path used by
// updateFoodEntryMeal: moving a meal between categories must not re-read
// current food variants or rewrite the historical nutrition snapshots, and
// must not drop components when a food/variant is no longer available.
async function moveFoodEntryMealToMealType(
  authenticatedUserId: string,
  actingUserId: string,
  foodEntryMealId: string,
  mealTypeId: string
): Promise<MealEntryMoveResult> {
  try {
    const updated = await foodEntryMealRepository.moveFoodEntryMealToMealType(
      foodEntryMealId,
      mealTypeId,
      authenticatedUserId,
      actingUserId
    );
    return updated;
  } catch (error) {
    log(
      'error',
      `Error moving food entry meal ${foodEntryMealId} to meal type ${mealTypeId} for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
// The amount and unit last logged for a food, for the "last used" starting
// quantity; null when it was never logged on its own.
async function getLastLoggedPortion(userId: string, foodId: string) {
  return foodRepository.getLastLoggedPortion(userId, foodId);
}
// Metadata-only change of a logged meal's time of day (parent and components),
// without the delete-and-rebuild of updateFoodEntryMeal.
async function setFoodEntryMealTime(
  authenticatedUserId: string,
  actingUserId: string,
  foodEntryMealId: string,
  entryTime: string
): Promise<MealEntryMoveResult> {
  return foodEntryMealRepository.setFoodEntryMealTime(
    foodEntryMealId,
    entryTime,
    authenticatedUserId,
    actingUserId
  );
}
// Metadata-only change of a logged meal's meal type and time of day together,
// in one transaction (parent and components), so neither applies alone.
async function updateFoodEntryMealMetadata(
  authenticatedUserId: string,
  actingUserId: string,
  foodEntryMealId: string,
  changes: { mealTypeId?: string; entryTime?: string }
): Promise<MealEntryMoveResult> {
  return foodEntryMealRepository.updateFoodEntryMealMetadata(
    foodEntryMealId,
    changes,
    authenticatedUserId,
    actingUserId
  );
}
async function updateFoodEntryMeal(
  authenticatedUserId: string,
  actingUserId: string,
  foodEntryMealId: string,
  updatedMealData: LoggedMealInput
) {
  const updated = await writeFoodEntryMeal(
    authenticatedUserId,
    actingUserId,
    foodEntryMealId,
    updatedMealData
  );
  // A meal-linked drink (#2898) follows its meal to another day.
  if (updatedMealData.entry_date) {
    await moveMealWaterEntries(
      authenticatedUserId,
      actingUserId,
      foodEntryMealId,
      updatedMealData.entry_date
    ).catch((error: unknown) => {
      log(
        'warn',
        `Could not move the water of food entry meal ${foodEntryMealId}:`,
        error
      );
    });
  }
  return updated;
}

type ResolvedMealIngredient = Pick<
  StoredMealComponent,
  'food_id' | 'variant_id' | 'allergens' | 'traces'
> & { foodItem: LoggedMealFood };

function mealComponentMatcher(
  previous: StoredMealComponent[],
  ingredients: ResolvedMealIngredient[]
) {
  const remaining = new Map(previous.map((row) => [row.id, row]));
  // Some editors round-trip existing IDs but omit the field on additions.
  // Reserve every named row before matching legacy items, in either order.
  const reserved = new Set(
    ingredients.map(({ foodItem }) => foodItem.food_entry_id)
  );
  const legacy = previous.filter((row) => !reserved.has(row.id));
  return (ingredient: ResolvedMealIngredient) => {
    const { foodItem: food, food_id, variant_id } = ingredient;
    const id = food.food_entry_id;
    if (id === null) return {};
    const sameIngredient = (row: StoredMealComponent) => {
      // A queued edit may still send an ID that was deleted after the read.
      // A retry can also find a link cleared by the first successful save.
      if (row.food_id !== food_id && row.food_id !== food.food_id) return false;
      if (!row.food_id)
        return id !== undefined || row.food_name === food.food_name;
      // A missing link stays detached even when the food has a new default.
      if (!row.variant_id) return !food.variant_id || !variant_id;
      return row.variant_id === (food.variant_id || variant_id);
    };

    if (id !== undefined) {
      const row = remaining.get(id);
      if (!row) {
        throw Object.assign(
          new Error(
            'Invalid or repeated meal ingredient. Reload the meal and try again.'
          ),
          { statusCode: 409 }
        );
      }
      remaining.delete(id);
      // Reuse the verified row ID so a retry of this edit still addresses
      // the same ingredient, even when the edit changed its variant.
      return {
        retainedComponentId: row.id,
        original: sameIngredient(row) ? row : undefined,
      };
    }

    // Older editors have no row IDs. Never guess by array position or amount:
    // either can change during an edit, and NULL is different from [].
    const matches = legacy.filter(sameIngredient);
    const original = matches.find((row) => remaining.delete(row.id));
    // With more servings than old rows, any of them might be the addition.
    // Only accept that ambiguity when the current labels are identical too.
    const expected = original ?? ingredient;
    if (
      matches.some(
        (row) =>
          row.variant_id !== expected.variant_id ||
          !isDeepStrictEqual(row.allergens, expected.allergens) ||
          !isDeepStrictEqual(row.traces, expected.traces)
      )
    ) {
      throw Object.assign(
        new Error(
          'Cannot match the saved ingredients. Use an updated app to edit this meal.'
        ),
        { statusCode: 409 }
      );
    }
    return { original };
  };
}

async function writeFoodEntryMeal(
  authenticatedUserId: string,
  actingUserId: string,
  foodEntryMealId: string,
  updatedMealData: LoggedMealInput
) {
  log(
    'info',
    `updateFoodEntryMeal in foodEntryService: foodEntryMealId: ${foodEntryMealId}, updatedMealData: ${JSON.stringify(updatedMealData)}, authenticatedUserId: ${authenticatedUserId}, actingUserId: ${actingUserId}`
  );
  try {
    if (
      Array.isArray(updatedMealData.foods) &&
      updatedMealData.foods.length > MAX_MEAL_LEAF_ENTRIES
    ) {
      throw Object.assign(
        new Error(
          `Logged meal exceeds the maximum of ${MAX_MEAL_LEAF_ENTRIES} food entries.`
        ),
        { status: 400 }
      );
    }
    // Validate and normalize every numeric field before updating the parent or
    // deleting components. Request bodies can contain malformed snapshot data.
    const numericFoodFields = [
      'quantity',
      'serving_size',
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
    const validatedFoods = updatedMealData.foods?.map((foodItem) => {
      const validatedFood = { ...foodItem };
      for (const field of numericFoodFields) {
        const value = foodItem[field];
        if (value === undefined || value === null) continue;
        if (
          (typeof value !== 'number' && typeof value !== 'string') ||
          (typeof value === 'string' && value.trim() === '') ||
          !Number.isFinite(Number(value)) ||
          Number(value) < 0 ||
          (field === 'serving_size' && Number(value) <= 0)
        ) {
          const error: Error & { statusCode?: number } = new Error(
            `Food item ${field} must be a finite ${field === 'serving_size' ? 'positive number' : 'nonnegative number'}.`
          );
          error.statusCode = 400;
          throw error;
        }
        validatedFood[field] = Number(value);
      }
      return validatedFood;
    });
    // 1. Reject a component-affecting update that cannot rebuild its
    // components BEFORE touching the parent row. The component rows carry the
    // meal's date, meal type, and scaled nutrition, so anything that changes
    // those has to rebuild them — and rebuilding needs the foods. Persisting
    // the parent first would leave, say, a new `entry_total_servings`
    // denominator on a meal whose components are still scaled by the old one.
    if (!updatedMealData.foods) {
      const componentAffecting = (
        [
          'quantity',
          'unit',
          'entry_date',
          'meal_type_id',
          'meal_type',
          'entry_total_servings',
        ] as const
      ).filter((field) => updatedMealData[field] !== undefined);
      if (componentAffecting.length > 0) {
        const error: Error & { statusCode?: number } = new Error(
          `Updating ${componentAffecting.join(', ')} on a logged meal also rebuilds its components, so 'foods' is required.`
        );
        error.statusCode = 400;
        throw error;
      }
    }
    // Resolve every ingredient before any writes; never silently drop a row
    // that cannot be rebuilt from its snapshot or an accessible variant.
    const preparedFoods = [];
    for (const foodItem of validatedFoods ?? []) {
      const food = foodItem.food_id
        ? await foodRepository.getFoodById(
            foodItem.food_id,
            authenticatedUserId
          )
        : null;
      const variantId =
        food && (foodItem.variant_id || food.default_variant?.id);
      const variant = variantId
        ? await foodRepository.getFoodVariantById(
            variantId,
            authenticatedUserId
          )
        : null;

      if (variant?.food_id && variant.food_id !== food.id) {
        throw Object.assign(
          new Error('The variant does not belong to this food.'),
          { statusCode: 400 }
        );
      }
      // Diary editors send the stored per-serving nutrition along with the
      // edited amount. Keep that snapshot even if the library links were
      // deleted or the current variant's nutrition has changed. Older clients
      // that send only IDs still resolve their nutrition from the variant.
      // serving_size and calories describe one reference serving, not values
      // pre-scaled to the consumed quantity; scaling happens when entries are read.
      let snapshot;
      if (
        foodItem.serving_size !== undefined &&
        foodItem.serving_size !== null &&
        Number.isFinite(Number(foodItem.serving_size)) &&
        Number(foodItem.serving_size) > 0 &&
        foodItem.calories !== undefined &&
        foodItem.calories !== null
      ) {
        const foodName = (foodItem.food_name ?? food?.name ?? '').trim();
        if (!foodName) {
          const error: Error & { statusCode?: number } = new Error(
            'A food item needs a nonempty food name.'
          );
          error.statusCode = 400;
          throw error;
        }
        snapshot = buildFoodEntrySnapshot(
          {
            name: foodName,
            brand: food?.brand ?? null,
          },
          {
            ...foodItem,
            serving_size: foodItem.serving_size ?? null,
            serving_unit: foodItem.serving_unit ?? foodItem.unit ?? null,
          }
        );
      } else {
        if (!food || !variant) {
          const error: Error & { statusCode?: number } = new Error(
            'A food item needs a stored serving size and calories or an accessible food variant.'
          );
          error.statusCode = 400;
          throw error;
        }
        snapshot = buildFoodEntrySnapshot(food, variant);
      }
      preparedFoods.push({
        foodItem,
        food_id: food ? (foodItem.food_id ?? null) : null,
        variant_id: food && variant ? variantId : null,
        allergens: variant?.allergens ?? null,
        traces: variant?.traces ?? null,
        snapshot,
      });
    }
    // All meal writes share one RLS-scoped connection and transaction. A late
    // insert/constraint failure must retain both the parent and its components.
    const client = await getClient(authenticatedUserId);
    let discardClient = false;
    try {
      await client.query('BEGIN');
      // 2. Update the parent food_entry_meals record's metadata
      const updatedFoodEntryMeal =
        await foodEntryMealRepository.updateFoodEntryMeal(
          foodEntryMealId,
          {
            name: updatedMealData.name,
            description: updatedMealData.description,
            notes: updatedMealData.notes, // undefined preserves, null clears
            meal_type: updatedMealData.meal_type, // Also allow updating meal type
            meal_type_id: updatedMealData.meal_type_id, // Update meal type id so component entries inherit it
            entry_date: updatedMealData.entry_date, // And entry date
            entry_time: updatedMealData.entry_time, // undefined preserves, null clears
            meal_template_id: updatedMealData.meal_template_id, // Pass meal_template_id
            quantity: updatedMealData.quantity as number | null | undefined, // Update quantity
            unit: updatedMealData.unit, // Update unit
            entry_total_servings: updatedMealData.entry_total_servings,
          },
          authenticatedUserId,
          actingUserId,
          client
        );
      if (!updatedFoodEntryMeal) {
        throw new Error(
          'Food entry meal not found or not authorized to update.'
        );
      }
      const resolvedMealTypeId = updatedFoodEntryMeal.meal_type_id;
      // 3. Rebuild the component food_entries — but only when the caller sent
      // them. `foods` is optional, and a metadata-only update (a note, say)
      // would otherwise delete every component and recreate none, silently
      // emptying the logged meal.
      if (!updatedMealData.foods) {
        log(
          'debug',
          `updateFoodEntryMeal: metadata-only update for ${foodEntryMealId}; leaving components untouched.`
        );
        await client.query('COMMIT');
        return updatedFoodEntryMeal;
      }
      log('info', '[DEBUG] updateFoodEntryMeal Service Data:', updatedMealData); // DEBUG LOG
      // Calculate portion multiplier snapshot-first.
      const portion = await resolveLoggedMealPortion(
        {
          meal_template_id:
            updatedFoodEntryMeal.meal_template_id ??
            updatedMealData.meal_template_id,
          quantity:
            updatedMealData.quantity !== undefined
              ? Number(updatedMealData.quantity) || 1.0
              : updatedFoodEntryMeal.quantity,
          unit: updatedMealData.unit ?? updatedFoodEntryMeal.unit,
          legacy_serving_unit_math:
            updatedFoodEntryMeal.legacy_serving_unit_math === true,
          entry_total_servings:
            updatedMealData.entry_total_servings !== undefined
              ? updatedMealData.entry_total_servings
              : updatedFoodEntryMeal.entry_total_servings,
        },
        authenticatedUserId,
        { transactionClient: client }
      );
      const multiplier = portion.multiplier;
      log(
        'info',
        `Update portion scaling: multiplier ${multiplier} (consumed: ${updatedMealData.quantity ?? updatedFoodEntryMeal.quantity}, total_servings: ${portion.totalServings}, legacy: ${updatedFoodEntryMeal.legacy_serving_unit_math === true})`
      );
      const previous =
        await foodRepository.deleteFoodEntryComponentsByFoodEntryMealId(
          foodEntryMealId,
          authenticatedUserId,
          client
        );
      const matchComponent = mealComponentMatcher(previous, preparedFoods);
      const entriesToCreate = [];
      for (const ingredient of preparedFoods) {
        const { foodItem, food_id, variant_id, snapshot, allergens, traces } =
          ingredient;
        const { original, retainedComponentId } = matchComponent(ingredient);
        // Scale the food quantity
        const scaledQuantity = Number(foodItem.quantity ?? 0) * multiplier;
        entriesToCreate.push({
          user_id: authenticatedUserId,
          created_by_user_id: actingUserId,
          food_id,
          meal_type_id: resolvedMealTypeId,
          quantity: scaledQuantity, // SCALED quantity
          unit: foodItem.unit,
          // An ingredient whose variant was deleted stays detached even if
          // the library has since assigned the food another default variant.
          variant_id: original?.variant_id === null ? null : variant_id,
          // Fall back to the stored date like every other inherited field. An
          // omitted entry_date would otherwise reach the NOT NULL column and
          // fail the insert — after the delete has already run, leaving the
          // logged meal with no components and nothing to retry from.
          entry_date:
            updatedMealData.entry_date ?? updatedFoodEntryMeal.entry_date,
          entry_time: updatedFoodEntryMeal.entry_time ?? null,
          food_entry_meal_id: foodEntryMealId, // Link to the existing food_entry_meals ID
          ...snapshot,
          retainedComponentId,
          allergens: original ? original.allergens : allergens,
          traces: original ? original.traces : traces,
        });
      }
      if (entriesToCreate.length > 0) {
        await foodRepository.bulkCreateFoodEntries(
          entriesToCreate,
          authenticatedUserId,
          { client }
        );
        log(
          'info',
          `Recreated ${entriesToCreate.length} component food entries for food_entry_meal ${foodEntryMealId}.`
        );
      }
      await client.query('COMMIT');
      return updatedFoodEntryMeal;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        discardClient = true;
        log(
          'error',
          'Failed to roll back the logged meal update:',
          rollbackError
        );
      }
      throw error;
    } finally {
      client.release(discardClient);
    }
  } catch (error) {
    log(
      'error',
      `Error updating food entry meal ${foodEntryMealId} for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getFoodEntryMealWithComponents(
  authenticatedUserId: string,
  foodEntryMealId: string
) {
  log(
    'info',
    `getFoodEntryMealWithComponents in foodEntryService: foodEntryMealId: ${foodEntryMealId}, authenticatedUserId: ${authenticatedUserId}`
  );
  try {
    const foodEntryMeal = await foodEntryMealRepository.getFoodEntryMealById(
      foodEntryMealId,
      authenticatedUserId
    );
    if (!foodEntryMeal) {
      return null;
    }
    const componentFoodEntries =
      await foodRepository.getFoodEntryComponentsByFoodEntryMealId(
        foodEntryMealId,
        authenticatedUserId
      );
    // Calculate the multiplier that was used when storing, so we can unscale
    // component values for editing. New entries (legacy_serving_unit_math = false)
    // were stored with the uniform formula
    //   multiplier = quantity / (serving_size × total_servings).
    // Pre-deploy entries (legacy_serving_unit_math = true) were stored with the
    // old "unit === 'serving' → multiplier = quantity" special case.
    const portion = await resolveLoggedMealPortion(
      {
        meal_template_id: foodEntryMeal.meal_template_id,
        quantity: foodEntryMeal.quantity,
        unit: foodEntryMeal.unit,
        legacy_serving_unit_math:
          foodEntryMeal.legacy_serving_unit_math === true,
        entry_total_servings: foodEntryMeal.entry_total_servings,
      },
      authenticatedUserId
    );
    const storedMultiplier = portion.multiplier;
    log(
      'info',
      `Calculated stored multiplier for unscaling: ${storedMultiplier} (consumed: ${foodEntryMeal.quantity}, total_servings: ${portion.totalServings}, legacy: ${foodEntryMeal.legacy_serving_unit_math === true})`
    );
    // Aggregate nutritional data from componentFoodEntries (for frontend display)
    let totalCalories = 0;
    let totalProtein = 0;
    let totalCarbs = 0;
    let totalFat = 0;
    let totalSodium = 0;
    let totalFiber = 0;
    let totalSugars = 0;
    let totalSaturatedFat = 0;
    let totalPolyunsaturatedFat = 0;
    let totalMonounsaturatedFat = 0;
    let totalTransFat = 0;
    let totalCholesterol = 0;
    let totalPotassium = 0;
    let totalVitaminA = 0;
    let totalVitaminC = 0;
    let totalCalcium = 0;
    let totalIron = 0;
    let totalCaffeineMg = 0;
    let totalWaterMl = 0;
    let totalAlcoholG = 0;
    // One component with unknown added sugars makes the meal's total unknown,
    // as the web recipe totals do: unknown is not zero.
    let totalAddedSugars: number | null = null;
    let addedSugarsUnknown = false;
    // Custom nutrient totals, keyed by the user's nutrient name.
    const totalCustomNutrients: Record<string, number> = {};
    let totalCarbsForGI = 0;
    let weightedGIAccumulator = 0;
    componentFoodEntries.forEach((entry: LoggedComponentEntry) => {
      const servingSize = Number(entry.serving_size) || 1;
      const ratio = Number(entry.quantity ?? 0) / servingSize;
      totalCalories += (entry.calories || 0) * ratio;
      totalProtein += (entry.protein || 0) * ratio;
      totalCarbs += (entry.carbs || 0) * ratio;
      totalFat += (entry.fat || 0) * ratio;
      totalSodium += (entry.sodium || 0) * ratio;
      totalFiber += (entry.dietary_fiber || 0) * ratio;
      totalSugars += (entry.sugars || 0) * ratio;
      totalSaturatedFat += (entry.saturated_fat || 0) * ratio;
      totalPolyunsaturatedFat += (entry.polyunsaturated_fat || 0) * ratio;
      totalMonounsaturatedFat += (entry.monounsaturated_fat || 0) * ratio;
      totalTransFat += (entry.trans_fat || 0) * ratio;
      totalCholesterol += (entry.cholesterol || 0) * ratio;
      totalPotassium += (entry.potassium || 0) * ratio;
      totalVitaminA += (entry.vitamin_a || 0) * ratio;
      totalVitaminC += (entry.vitamin_c || 0) * ratio;
      totalCalcium += (entry.calcium || 0) * ratio;
      totalIron += (entry.iron || 0) * ratio;
      totalCaffeineMg += (entry.caffeine_mg || 0) * ratio;
      totalWaterMl += (entry.water_ml || 0) * ratio;
      totalAlcoholG += (entry.alcohol_g || 0) * ratio;
      if (entry.added_sugars === null || entry.added_sugars === undefined) {
        addedSugarsUnknown = true;
      } else {
        totalAddedSugars =
          (totalAddedSugars ?? 0) + Number(entry.added_sugars) * ratio;
      }
      // Aggregate custom nutrients
      if (
        entry.custom_nutrients &&
        typeof entry.custom_nutrients === 'object'
      ) {
        Object.entries(entry.custom_nutrients).forEach(([name, value]) => {
          if (
            value === null ||
            value === undefined ||
            String(value).trim() === ''
          ) {
            return; // Skip empty, null, or whitespace-only values
          }
          const numValue = Number(value);
          if (!isNaN(numValue)) {
            totalCustomNutrients[name] =
              (totalCustomNutrients[name] || 0) + numValue * ratio;
          }
        });
      }
      if (entry.glycemic_index && entry.carbs) {
        const giValue = getGlycemicIndexValue(entry.glycemic_index);
        if (giValue !== null) {
          weightedGIAccumulator +=
            giValue *
            ((Number(entry.carbs ?? 0) * Number(entry.quantity ?? 0)) /
              servingSize);
          totalCarbsForGI +=
            (Number(entry.carbs ?? 0) * Number(entry.quantity ?? 0)) /
            servingSize;
        }
      }
    });
    const aggregatedGlycemicIndex =
      totalCarbsForGI > 0 ? weightedGIAccumulator / totalCarbsForGI : null;
    return {
      ...foodEntryMeal,
      foods: componentFoodEntries.map((entry: LoggedComponentEntry) => {
        const quantityToReturn =
          storedMultiplier > 0
            ? Number(entry.quantity ?? 0) / storedMultiplier
            : Number(entry.quantity ?? 0);
        return {
          food_entry_id: entry.id,
          food_id: entry.food_id,
          food_name: entry.food_name,
          variant_id: entry.variant_id,
          quantity: quantityToReturn,
          unit: entry.unit,
          calories: entry.calories, // BASE value per serving_size
          protein: entry.protein,
          carbs: entry.carbs,
          fat: entry.fat,
          saturated_fat: entry.saturated_fat,
          polyunsaturated_fat: entry.polyunsaturated_fat,
          monounsaturated_fat: entry.monounsaturated_fat,
          trans_fat: entry.trans_fat,
          cholesterol: entry.cholesterol,
          sodium: entry.sodium,
          potassium: entry.potassium,
          dietary_fiber: entry.dietary_fiber,
          sugars: entry.sugars,
          vitamin_a: entry.vitamin_a,
          vitamin_c: entry.vitamin_c,
          calcium: entry.calcium,
          iron: entry.iron,
          caffeine_mg: entry.caffeine_mg,
          water_ml: entry.water_ml,
          alcohol_g: entry.alcohol_g,
          added_sugars: entry.added_sugars,
          glycemic_index: entry.glycemic_index,
          custom_nutrients: entry.custom_nutrients,
          serving_size: Number(entry.serving_size ?? 0),
          serving_unit: entry.serving_unit,
        };
      }),
      // Aggregated totals are still calculated (for display when not editing)
      calories: totalCalories,
      protein: totalProtein,
      carbs: totalCarbs,
      fat: totalFat,
      saturated_fat: totalSaturatedFat,
      polyunsaturated_fat: totalPolyunsaturatedFat,
      monounsaturated_fat: totalMonounsaturatedFat,
      trans_fat: totalTransFat,
      cholesterol: totalCholesterol,
      sodium: totalSodium,
      potassium: totalPotassium,
      dietary_fiber: totalFiber,
      sugars: totalSugars,
      vitamin_a: totalVitaminA,
      vitamin_c: totalVitaminC,
      calcium: totalCalcium,
      iron: totalIron,
      caffeine_mg: totalCaffeineMg,
      water_ml: totalWaterMl,
      alcohol_g: totalAlcoholG,
      added_sugars: addedSugarsUnknown ? null : totalAddedSugars,
      custom_nutrients: totalCustomNutrients,
      glycemic_index: getGlycemicIndexCategory(aggregatedGlycemicIndex),
    };
  } catch (error) {
    log(
      'error',
      `Error getting food entry meal ${foodEntryMealId} with components for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}
async function getFoodEntryMealsByDate(
  authenticatedUserId: string,
  targetUserId: string,
  selectedDate: string
) {
  log(
    'debug',
    `getFoodEntryMealsByDate in foodEntryService: authenticatedUserId: ${authenticatedUserId}, targetUserId: ${targetUserId}, selectedDate: ${selectedDate}`
  );
  try {
    const foodEntryMeals =
      await foodEntryMealRepository.getFoodEntryMealsByDate(
        targetUserId,
        selectedDate
      );
    const mealsWithComponents = [];
    for (const meal of foodEntryMeals) {
      const componentFoodEntries =
        await foodRepository.getFoodEntryComponentsByFoodEntryMealId(
          meal.id,
          authenticatedUserId
        );
      let totalCalories = 0;
      let totalSodium = 0;
      let totalFiber = 0;
      let totalSugars = 0;
      let totalSaturatedFat = 0;
      let totalPolyunsaturatedFat = 0;
      let totalMonounsaturatedFat = 0;
      let totalTransFat = 0;
      let totalCholesterol = 0;
      let totalPotassium = 0;
      let totalVitaminA = 0;
      let totalVitaminC = 0;
      let totalCalcium = 0;
      let totalIron = 0;
      let totalCaffeineMg = 0;
      let totalWaterMl = 0;
      let totalAlcoholG = 0;
      // One unknown component makes the total unknown, as above.
      let totalAddedSugars: number | null = null;
      let addedSugarsUnknown = false;
      // Custom nutrient totals, keyed by the user's nutrient name.
      const totalCustomNutrients: Record<string, number> = {};
      let totalProtein = 0;
      let totalCarbs = 0;
      let totalFat = 0;
      let totalCarbsForGI = 0;
      let weightedGIAccumulator = 0;
      componentFoodEntries.forEach((entry: LoggedComponentEntry) => {
        const ratio = Number(entry.quantity ?? 0) / (entry.serving_size || 1);
        totalCalories += (entry.calories || 0) * ratio;
        totalProtein += (entry.protein || 0) * ratio;
        totalCarbs += (entry.carbs || 0) * ratio;
        totalFat += (entry.fat || 0) * ratio;
        totalSodium += (entry.sodium || 0) * ratio;
        totalFiber += (entry.dietary_fiber || 0) * ratio;
        totalSugars += (entry.sugars || 0) * ratio;
        totalSaturatedFat += (entry.saturated_fat || 0) * ratio;
        totalPolyunsaturatedFat += (entry.polyunsaturated_fat || 0) * ratio;
        totalMonounsaturatedFat += (entry.monounsaturated_fat || 0) * ratio;
        totalTransFat += (entry.trans_fat || 0) * ratio;
        totalCholesterol += (entry.cholesterol || 0) * ratio;
        totalPotassium += (entry.potassium || 0) * ratio;
        totalVitaminA += (entry.vitamin_a || 0) * ratio;
        totalVitaminC += (entry.vitamin_c || 0) * ratio;
        totalCalcium += (entry.calcium || 0) * ratio;
        totalIron += (entry.iron || 0) * ratio;
        totalCaffeineMg += (entry.caffeine_mg || 0) * ratio;
        totalWaterMl += (entry.water_ml || 0) * ratio;
        totalAlcoholG += (entry.alcohol_g || 0) * ratio;
        if (entry.added_sugars === null || entry.added_sugars === undefined) {
          addedSugarsUnknown = true;
        } else {
          totalAddedSugars =
            (totalAddedSugars ?? 0) + Number(entry.added_sugars) * ratio;
        }
        // Aggregate custom nutrients
        if (
          entry.custom_nutrients &&
          typeof entry.custom_nutrients === 'object'
        ) {
          Object.entries(entry.custom_nutrients).forEach(([name, value]) => {
            if (
              value === null ||
              value === undefined ||
              String(value).trim() === ''
            ) {
              return; // Skip empty, null, or whitespace-only values
            }
            const numValue = Number(value);
            if (!isNaN(numValue)) {
              totalCustomNutrients[name] =
                (totalCustomNutrients[name] || 0) + numValue * ratio;
            }
          });
        }
        if (entry.glycemic_index && entry.carbs) {
          const giValue = getGlycemicIndexValue(entry.glycemic_index);
          if (giValue !== null) {
            weightedGIAccumulator +=
              giValue *
              ((Number(entry.carbs ?? 0) * Number(entry.quantity ?? 0)) /
                Number(entry.serving_size ?? 0));
            totalCarbsForGI +=
              (Number(entry.carbs ?? 0) * Number(entry.quantity ?? 0)) /
              Number(entry.serving_size ?? 0);
          }
        }
      });
      const aggregatedGlycemicIndex =
        totalCarbsForGI > 0 ? weightedGIAccumulator / totalCarbsForGI : null;
      mealsWithComponents.push({
        ...meal,
        foods: componentFoodEntries.map((entry: LoggedComponentEntry) => ({
          food_entry_id: entry.id,
          food_id: entry.food_id,
          food_name: entry.food_name,
          variant_id: entry.variant_id,
          quantity: Number(entry.quantity ?? 0),
          unit: entry.unit,
          calories:
            (Number(entry.calories ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          protein:
            (Number(entry.protein ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          carbs:
            (Number(entry.carbs ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          fat:
            (Number(entry.fat ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          saturated_fat:
            (Number(entry.saturated_fat ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          polyunsaturated_fat:
            (Number(entry.polyunsaturated_fat ?? 0) *
              Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          monounsaturated_fat:
            (Number(entry.monounsaturated_fat ?? 0) *
              Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          trans_fat:
            (Number(entry.trans_fat ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          cholesterol:
            (Number(entry.cholesterol ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          sodium:
            (Number(entry.sodium ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          potassium:
            (Number(entry.potassium ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          dietary_fiber:
            (Number(entry.dietary_fiber ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),

          sugars:
            (Number(entry.sugars ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          vitamin_a:
            (Number(entry.vitamin_a ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          vitamin_c:
            (Number(entry.vitamin_c ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          calcium:
            (Number(entry.calcium ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          iron:
            (Number(entry.iron ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          caffeine_mg:
            (Number(entry.caffeine_mg ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          water_ml:
            (Number(entry.water_ml ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          alcohol_g:
            (Number(entry.alcohol_g ?? 0) * Number(entry.quantity ?? 0)) /
            Number(entry.serving_size ?? 0),
          added_sugars:
            entry.added_sugars === null || entry.added_sugars === undefined
              ? null
              : (Number(entry.added_sugars) * Number(entry.quantity ?? 0)) /
                Number(entry.serving_size ?? 0),
          glycemic_index: entry.glycemic_index,
          custom_nutrients: entry.custom_nutrients,
          serving_size: Number(entry.serving_size ?? 0),
          serving_unit: entry.serving_unit,
        })),
        calories: totalCalories,
        protein: totalProtein,
        carbs: totalCarbs,
        fat: totalFat,
        saturated_fat: totalSaturatedFat,
        polyunsaturated_fat: totalPolyunsaturatedFat,
        monounsaturated_fat: totalMonounsaturatedFat,
        trans_fat: totalTransFat,
        cholesterol: totalCholesterol,
        sodium: totalSodium,
        potassium: totalPotassium,
        dietary_fiber: totalFiber,
        sugars: totalSugars,
        vitamin_a: totalVitaminA,
        vitamin_c: totalVitaminC,
        calcium: totalCalcium,
        iron: totalIron,
        caffeine_mg: totalCaffeineMg,
        water_ml: totalWaterMl,
        alcohol_g: totalAlcoholG,
        added_sugars: addedSugarsUnknown ? null : totalAddedSugars,
        custom_nutrients: totalCustomNutrients,
        glycemic_index: getGlycemicIndexCategory(aggregatedGlycemicIndex),
      });
    }
    return mealsWithComponents;
  } catch (error) {
    log(
      'error',
      `Error getting food entry meals by date for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

/** The days with a water row of this logged meal; empty when unreadable. */
async function readMealWaterDays(
  userId: string,
  foodEntryMealId: string
): Promise<Pick<LinkedWaterEntryRow, 'entry_date' | 'source'>[]> {
  try {
    const client = await getClient(userId);
    try {
      const result = await client.query(
        `SELECT DISTINCT entry_date, source
         FROM water_intake_entries
         WHERE food_entry_meal_id = $1 AND user_id = $2`,
        [foodEntryMealId, userId]
      );
      return result.rows;
    } finally {
      client.release();
    }
  } catch (error) {
    // A failed read only leaves the day's total to the next recompute.
    log(
      'warn',
      `Could not read linked water rows for food entry meal ${foodEntryMealId}:`,
      error
    );
    return [];
  }
}

async function deleteFoodEntryMeal(
  authenticatedUserId: string,
  foodEntryMealId: string
) {
  log(
    'info',
    `deleteFoodEntryMeal in foodEntryService: authenticatedUserId: ${authenticatedUserId}, foodEntryMealId: ${foodEntryMealId}`
  );
  try {
    // A meal-linked drink (#2898) goes with its meal through the CASCADE, so
    // its day's water total is rebuilt afterwards.
    const linkedDays = await readMealWaterDays(
      authenticatedUserId,
      foodEntryMealId
    );
    // foodRepository.deleteFoodEntryComponentsByFoodEntryMealId will be called due to ON DELETE CASCADE
    // on the food_entries.food_entry_meal_id foreign key.
    const success = await foodEntryMealRepository.deleteFoodEntryMeal(
      foodEntryMealId,
      authenticatedUserId
    );
    if (!success) {
      throw new Error('Food entry meal not found or not authorized to delete.');
    }
    for (const { entry_date, source } of linkedDays) {
      await measurementRepository
        .recomputeWaterAggregateForUser(
          authenticatedUserId,
          actorUserIdFor(authenticatedUserId),
          String(entry_date).substring(0, 10),
          source || 'manual'
        )
        .catch((error: unknown) => {
          log(
            'warn',
            `Could not recompute the water aggregate after deleting food entry meal ${foodEntryMealId}:`,
            error
          );
        });
    }
    return { message: 'Food entry meal deleted successfully.' };
  } catch (error) {
    log(
      'error',
      `Error deleting food entry meal ${foodEntryMealId} for user ${authenticatedUserId}:`,
      error
    );
    throw error;
  }
}

// Helpers for CSV Export
const translateMealType = (meal: string, locale: string) => {
  if (!meal) return '';
  const isFr = locale.startsWith('fr');
  if (isFr) {
    const mapFr: Record<string, string> = {
      breakfast: 'Petit-déjeuner',
      lunch: 'Déjeuner',
      dinner: 'Dîner',
      snacks: 'Collations',
    };
    return mapFr[meal?.toLowerCase()] || meal;
  } else {
    const mapEn: Record<string, string> = {
      breakfast: 'Breakfast',
      lunch: 'Lunch',
      dinner: 'Dinner',
      snacks: 'Snacks',
    };
    return mapEn[meal?.toLowerCase()] || meal;
  }
};

const formatLocalizedNumber = (num: number | string, locale: string) => {
  if (num === null || num === undefined || num === '') return '';
  const isFr = locale.startsWith('fr');
  return isFr ? String(num).replace('.', ',') : String(num);
};

const formatDateLocalized = (dateInput: string | Date, locale: string) => {
  try {
    const isFr = locale.startsWith('fr');
    const dateStr = getDayString(dateInput); // robust parsing
    const [year, month, day] = dateStr.split('-');
    return isFr ? `${day}/${month}/${year}` : `${year}-${month}-${day}`;
  } catch {
    return String(dateInput);
  }
};

const getCSVLabels = (locale: string) => {
  const isFr = locale.startsWith('fr');
  return {
    SUMMARY_ROW: isFr ? 'BILAN DU JOUR' : 'DAILY SUMMARY',
    TOTAL_CONSUMED: isFr ? 'Total Consommé' : 'Total Consumed',
    DAILY_GOALS: isFr ? 'Objectifs du jour' : 'Daily Goals',
    EXERCISE_CALORIES: isFr
      ? 'Calories Brûlées (Exercices)'
      : 'Burned Calories (Exercises)',
    WATER_CONSUMED: isFr ? 'Eau Consommée' : 'Water Consumed',
    DRINK_DETAIL: isFr ? 'Boisson' : 'Drink',
    DRINK_TIME: isFr ? 'Heure' : 'Time',
  };
};

function getDayString(dateInput: string | number | Date | unknown): string {
  if (
    typeof dateInput === 'string' &&
    isDayString(dateInput.substring(0, 10))
  ) {
    return dateInput.substring(0, 10);
  }
  const d = new Date(dateInput as string | number | Date);
  if (isNaN(d.getTime())) return String(dateInput);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

async function exportAllDiaryEntriesToCSVStream(
  userId: string,
  res: express.Response,
  delimiter: string = ';',
  locale: string = 'fr'
) {
  log(
    'info',
    `exportAllDiaryEntriesToCSVStream: Started for user ${userId} with delimiter '${delimiter}'`
  );

  const BATCH_SIZE = 500;
  let offset = 0;
  let hasMore = true;
  let isFirstBatch = true;

  // State for daily summaries
  let currentDateProcessed: string | null = null;

  const isFr = locale.startsWith('fr');
  const CSV_LABELS = getCSVLabels(locale);

  const baseHeaders = isFr
    ? [
        'Date',
        'Type de repas',
        "Nom de l'aliment",
        'Marque',
        'Quantité Consommée',
        'Unité',
        'Calories (kcal)',
        'Protéines (g)',
        'Glucides (g)',
        'Lipides (g)',
        'Gras Saturés (g)',
        'Fibres (g)',
        'Sucres (g)',
        'Sodium (mg)',
        'Cholestérol (mg)',
        'Eau (ml)',
        'Nom du Repas',
        'Heure',
      ]
    : [
        'Date',
        'Meal Type',
        'Food Name',
        'Brand',
        'Quantity Consumed',
        'Unit',
        'Calories (kcal)',
        'Protein (g)',
        'Carbs (g)',
        'Fat (g)',
        'Saturated Fat (g)',
        'Fiber (g)',
        'Sugars (g)',
        'Sodium (mg)',
        'Cholesterol (mg)',
        'Water (ml)',
        'Meal Name',
        'Time',
      ];

  try {
    // Write BOM for Excel UTF-8
    res.write('\ufeff');

    // Fetch all historical goals ONCE (O(1) query instead of N+1)
    const historicalGoals = await goalRepository.getAllHistoricalGoals(userId);
    const getGoalForDate = (dateStr: string) => {
      // First, find the most recent goal with a specific date that is <= dateStr
      // Skip goals with NULL goal_date (they are default/fallback goals)
      const datedGoal = historicalGoals.find(
        (g: { goal_date: string | Date | null }) => {
          if (!g.goal_date) return false; // Skip NULL-dated default goals
          const gDate = getDayString(g.goal_date);
          return gDate <= dateStr;
        }
      );
      if (datedGoal) return datedGoal;

      // Fallback: use the default goal (NULL goal_date) or the oldest goal
      return (
        historicalGoals.find(
          (g: { goal_date: string | Date | null }) => !g.goal_date
        ) ||
        historicalGoals[historicalGoals.length - 1] ||
        null
      );
    };

    // Fetch user custom nutrients ONCE
    const userCustomNutrients =
      await customNutrientService.getCustomNutrients(userId);

    while (hasMore) {
      const batch = await foodRepository.getFoodEntriesBatch(
        userId,
        BATCH_SIZE,
        offset
      );

      if (batch.length === 0) {
        hasMore = false;
        break;
      }

      const uniqueDates: string[] = Array.from(
        new Set(
          batch.map((e: { entry_date: string | Date }) =>
            getDayString(e.entry_date)
          )
        )
      );

      // Pre-fetch summaries for all unique dates in the current batch (O(1) batch queries instead of N+1 loop)
      const minDate = uniqueDates.reduce(
        (min, cur) => (cur < min ? cur : min),
        uniqueDates[0]
      );
      const maxDate = uniqueDates.reduce(
        (max, cur) => (cur > max ? cur : max),
        uniqueDates[0]
      );

      const [
        nutritionSummaries,
        waterEntries,
        exerciseEntries,
        waterIntakeLogs,
        resolvedGoalsByDate,
      ] = await Promise.all([
        foodRepository.getDailyNutritionSummariesByDates(userId, uniqueDates),
        measurementRepository.getWaterIntakesByDates(userId, uniqueDates),
        reportRepository.getExerciseEntries(
          userId,
          minDate,
          maxDate,
          null,
          null,
          null
        ),
        measurementRepository.getWaterIntakeLogsByDates(userId, uniqueDates),
        goalService
          .getUserGoalsForRange(userId, minDate, maxDate, true)
          .catch(() => ({}) as Record<string, unknown>),
      ]);

      const summariesCache = new Map();

      for (const dateStr of uniqueDates) {
        const nutrition =
          nutritionSummaries.find(
            (n: { entry_date: string | Date }) =>
              getDayString(n.entry_date) === dateStr
          ) || null;
        const water = waterEntries.find(
          (w: { entry_date: string | Date; water_ml: number | string }) =>
            getDayString(w.entry_date) === dateStr
        );
        const waterTotal = parseFloat(String(water?.water_ml)) || 0;

        const caloriesBurned = exportedExerciseCalories(
          exerciseEntries.filter(
            (ex: { entry_date: string | Date }) =>
              getDayString(ex.entry_date) === dateStr
          )
        );

        const drinkLogs = waterIntakeLogs.filter(
          (l: { entry_date: string | Date }) =>
            getDayString(l.entry_date) === dateStr
        );

        summariesCache.set(dateStr, {
          nutrition,
          goal:
            (resolvedGoalsByDate as Record<string, unknown>)[dateStr] ??
            getGoalForDate(dateStr),
          waterTotal,
          caloriesBurned,
          drinkLogs,
        });
      }

      const rowsToExport = [];

      for (const entry of batch) {
        const dateStr = getDayString(entry.entry_date);

        // Did the date change? Insert the summary for the PREVIOUS date
        if (currentDateProcessed !== null && currentDateProcessed !== dateStr) {
          const sumData = summariesCache.get(currentDateProcessed);
          if (sumData) {
            const sumDateFormatted = formatDateLocalized(
              currentDateProcessed,
              locale
            );

            const sumRow1: Record<string, string> = {
              [baseHeaders[0]]: sumDateFormatted,
              [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
              [baseHeaders[2]]: CSV_LABELS.TOTAL_CONSUMED,
              [baseHeaders[3]]: '',
              [baseHeaders[4]]: '',
              [baseHeaders[5]]: '',
              [baseHeaders[6]]: formatLocalizedNumber(
                (Number(sumData.nutrition?.total_calories) || 0).toFixed(1),
                locale
              ),
              [baseHeaders[7]]: formatLocalizedNumber(
                (Number(sumData.nutrition?.total_protein) || 0).toFixed(1),
                locale
              ),
              [baseHeaders[8]]: formatLocalizedNumber(
                (Number(sumData.nutrition?.total_carbs) || 0).toFixed(1),
                locale
              ),
              [baseHeaders[9]]: formatLocalizedNumber(
                (Number(sumData.nutrition?.total_fat) || 0).toFixed(1),
                locale
              ),
              [baseHeaders[10]]: '',
              [baseHeaders[11]]: formatLocalizedNumber(
                (Number(sumData.nutrition?.total_dietary_fiber) || 0).toFixed(
                  1
                ),
                locale
              ),
              [baseHeaders[12]]: '',
              [baseHeaders[13]]: '',
              [baseHeaders[14]]: '',
              [baseHeaders[15]]: '',
              [baseHeaders[16]]: '',
              [baseHeaders[17]]: '',
            };

            for (const cn of userCustomNutrients) {
              const val = sumData.nutrition?.total_custom_nutrients?.[cn.name];
              sumRow1[`${cn.name} (${cn.unit})`] = val
                ? formatLocalizedNumber((Number(val) || 0).toFixed(1), locale)
                : '0';
            }

            const sumRow2: Record<string, string> = {
              [baseHeaders[0]]: sumDateFormatted,
              [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
              [baseHeaders[2]]: CSV_LABELS.DAILY_GOALS,
              [baseHeaders[3]]: '',
              [baseHeaders[4]]: '',
              [baseHeaders[5]]: '',
              [baseHeaders[6]]: sumData.goal
                ? formatLocalizedNumber(
                    Number(sumData.goal.calories).toFixed(1),
                    locale
                  )
                : '',
              [baseHeaders[7]]: sumData.goal
                ? formatLocalizedNumber(
                    Number(sumData.goal.protein).toFixed(1),
                    locale
                  )
                : '',
              [baseHeaders[8]]: sumData.goal
                ? formatLocalizedNumber(
                    Number(sumData.goal.carbs).toFixed(1),
                    locale
                  )
                : '',
              [baseHeaders[9]]: sumData.goal
                ? formatLocalizedNumber(
                    Number(sumData.goal.fat).toFixed(1),
                    locale
                  )
                : '',
              [baseHeaders[10]]: '',
              [baseHeaders[11]]: '',
              [baseHeaders[12]]: '',
              [baseHeaders[13]]: '',
              [baseHeaders[14]]: '',
              [baseHeaders[15]]: '',
              [baseHeaders[16]]: '',
              [baseHeaders[17]]: '',
            };

            for (const cn of userCustomNutrients) {
              sumRow2[`${cn.name} (${cn.unit})`] = '';
            }

            const sumRow3: Record<string, string> = {
              [baseHeaders[0]]: sumDateFormatted,
              [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
              [baseHeaders[2]]: CSV_LABELS.EXERCISE_CALORIES,
              [baseHeaders[3]]: '',
              [baseHeaders[4]]: '',
              [baseHeaders[5]]: '',
              [baseHeaders[6]]: formatLocalizedNumber(
                sumData.caloriesBurned.toFixed(1),
                locale
              ),
              [baseHeaders[7]]: '',
              [baseHeaders[8]]: '',
              [baseHeaders[9]]: '',
              [baseHeaders[10]]: '',
              [baseHeaders[11]]: '',
              [baseHeaders[12]]: '',
              [baseHeaders[13]]: '',
              [baseHeaders[14]]: '',
              [baseHeaders[15]]: '',
              [baseHeaders[16]]: '',
              [baseHeaders[17]]: '',
            };

            for (const cn of userCustomNutrients) {
              sumRow3[`${cn.name} (${cn.unit})`] = '';
            }

            // Individual drink detail rows
            const drinkDetailRows: Record<string, string>[] = [];
            if (sumData.drinkLogs && sumData.drinkLogs.length > 0) {
              for (const drink of sumData.drinkLogs) {
                const drinkTime = drink.logged_at
                  ? new Date(drink.logged_at).toLocaleTimeString('en-GB', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })
                  : '';
                const drinkLabel = drink.container_name
                  ? `${CSV_LABELS.DRINK_DETAIL}: ${drink.container_name}`
                  : CSV_LABELS.DRINK_DETAIL;
                const drinkRow: Record<string, string> = {
                  [baseHeaders[0]]: sumDateFormatted,
                  [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
                  [baseHeaders[2]]: drinkLabel,
                  [baseHeaders[3]]: '',
                  [baseHeaders[4]]: '',
                  [baseHeaders[5]]: '',
                  [baseHeaders[6]]: '',
                  [baseHeaders[7]]: '',
                  [baseHeaders[8]]: '',
                  [baseHeaders[9]]: '',
                  [baseHeaders[10]]: '',
                  [baseHeaders[11]]: '',
                  [baseHeaders[12]]: '',
                  [baseHeaders[13]]: '',
                  [baseHeaders[14]]: '',
                  [baseHeaders[15]]: formatLocalizedNumber(
                    drink.water_ml,
                    locale
                  ),
                  [baseHeaders[16]]: '',
                  [baseHeaders[17]]: drinkTime,
                };
                for (const cn of userCustomNutrients) {
                  drinkRow[`${cn.name} (${cn.unit})`] = '';
                }
                drinkDetailRows.push(drinkRow);
              }
            }

            const sumRow4: Record<string, string> = {
              [baseHeaders[0]]: sumDateFormatted,
              [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
              [baseHeaders[2]]: CSV_LABELS.WATER_CONSUMED,
              [baseHeaders[3]]: '',
              [baseHeaders[4]]: '',
              [baseHeaders[5]]: '',
              [baseHeaders[6]]: '',
              [baseHeaders[7]]: '',
              [baseHeaders[8]]: '',
              [baseHeaders[9]]: '',
              [baseHeaders[10]]: '',
              [baseHeaders[11]]: '',
              [baseHeaders[12]]: '',
              [baseHeaders[13]]: '',
              [baseHeaders[14]]: '',
              [baseHeaders[15]]: formatLocalizedNumber(
                sumData.waterTotal,
                locale
              ),
              [baseHeaders[16]]: '',
              [baseHeaders[17]]: '',
            };

            for (const cn of userCustomNutrients) {
              sumRow4[`${cn.name} (${cn.unit})`] = '';
            }

            rowsToExport.push(
              sumRow1,
              sumRow2,
              sumRow3,
              ...drinkDetailRows,
              sumRow4
            );
          }
        }

        currentDateProcessed = dateStr;

        const scale =
          Number(entry.serving_size ?? 0) && Number(entry.serving_size ?? 0) > 0
            ? Number(entry.quantity ?? 0) / Number(entry.serving_size ?? 0)
            : 1;

        // Regular food entry
        const entryRow: Record<string, string> = {
          [baseHeaders[0]]: formatDateLocalized(entry.entry_date, locale),
          [baseHeaders[1]]: translateMealType(entry.meal_type || '', locale),
          [baseHeaders[2]]: entry.food_name || '',
          [baseHeaders[3]]: entry.brand_name || '',
          [baseHeaders[4]]: formatLocalizedNumber(
            Number(entry.quantity ?? 0),
            locale
          ),
          [baseHeaders[5]]: entry.unit || '',
          [baseHeaders[6]]: entry.calories
            ? formatLocalizedNumber((entry.calories * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[7]]: entry.protein
            ? formatLocalizedNumber((entry.protein * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[8]]: entry.carbs
            ? formatLocalizedNumber((entry.carbs * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[9]]: entry.fat
            ? formatLocalizedNumber((entry.fat * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[10]]: entry.saturated_fat
            ? formatLocalizedNumber(
                (entry.saturated_fat * scale).toFixed(1),
                locale
              )
            : '0',
          [baseHeaders[11]]: entry.dietary_fiber
            ? formatLocalizedNumber(
                (entry.dietary_fiber * scale).toFixed(1),
                locale
              )
            : '0',
          [baseHeaders[12]]: entry.sugars
            ? formatLocalizedNumber((entry.sugars * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[13]]: entry.sodium
            ? formatLocalizedNumber((entry.sodium * scale).toFixed(1), locale)
            : '0',
          [baseHeaders[14]]: entry.cholesterol
            ? formatLocalizedNumber(
                (entry.cholesterol * scale).toFixed(1),
                locale
              )
            : '0',
          [baseHeaders[15]]: '',
          [baseHeaders[16]]: entry.meal_name || '',
          [baseHeaders[17]]: '',
        };

        for (const cn of userCustomNutrients) {
          const val = entry.custom_nutrients?.[cn.name];
          entryRow[`${cn.name} (${cn.unit})`] = val
            ? formatLocalizedNumber((Number(val) * scale).toFixed(1), locale)
            : '0';
        }

        rowsToExport.push(entryRow);
      }

      // Parse to CSV chunk
      // Food, brand and meal names are free text, and a food can come from
      // someone else: a cell a spreadsheet would run as a formula is written
      // as text (CWE-1236).
      const csvChunk = Papa.unparse(rowsToExport, {
        header: isFirstBatch,
        delimiter: delimiter, // configurable
        quotes: true, // Forces double quotes around all fields
        escapeFormulae: SPREADSHEET_FORMULA,
      });

      // Write chunk to stream
      res.write(csvChunk + '\n');

      isFirstBatch = false;
      offset += BATCH_SIZE;
      hasMore = batch.length === BATCH_SIZE;
    }

    // Print summary for the VERY LAST date processed
    if (currentDateProcessed !== null) {
      const lastSummary = await foodRepository.getDailyNutritionSummary(
        userId,
        currentDateProcessed
      );
      const water = await measurementRepository.getWaterIntakeByDate(
        userId,
        currentDateProcessed
      );
      const exEntries = await reportRepository.getExerciseEntries(
        userId,
        currentDateProcessed,
        currentDateProcessed,
        null,
        null,
        null
      );

      const caloriesBurned = exportedExerciseCalories(exEntries);

      const lastDateDrinkLogs =
        await measurementRepository.getWaterIntakeLogsByDates(userId, [
          currentDateProcessed,
        ]);

      const resolvedLastGoalMap = await goalService
        .getUserGoalsForRange(
          userId,
          currentDateProcessed,
          currentDateProcessed,
          true
        )
        .catch(() => ({}) as Record<string, unknown>);

      const sumData = {
        nutrition: lastSummary,
        goal:
          (resolvedLastGoalMap as Record<string, unknown>)[
            currentDateProcessed
          ] ?? getGoalForDate(currentDateProcessed),
        waterTotal: parseFloat(String(water?.water_ml)) || 0,
        caloriesBurned: caloriesBurned,
        drinkLogs: lastDateDrinkLogs,
      };

      if (sumData) {
        const sumDateFormatted = formatDateLocalized(
          currentDateProcessed,
          locale
        );

        const finalRow1: Record<string, string> = {
          [baseHeaders[0]]: sumDateFormatted,
          [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
          [baseHeaders[2]]: CSV_LABELS.TOTAL_CONSUMED,
          [baseHeaders[3]]: '',
          [baseHeaders[4]]: '',
          [baseHeaders[5]]: '',
          [baseHeaders[6]]: formatLocalizedNumber(
            (Number(sumData.nutrition?.total_calories) || 0).toFixed(1),
            locale
          ),
          [baseHeaders[7]]: formatLocalizedNumber(
            (Number(sumData.nutrition?.total_protein) || 0).toFixed(1),
            locale
          ),
          [baseHeaders[8]]: formatLocalizedNumber(
            (Number(sumData.nutrition?.total_carbs) || 0).toFixed(1),
            locale
          ),
          [baseHeaders[9]]: formatLocalizedNumber(
            (Number(sumData.nutrition?.total_fat) || 0).toFixed(1),
            locale
          ),
          [baseHeaders[10]]: '',
          [baseHeaders[11]]: formatLocalizedNumber(
            (Number(sumData.nutrition?.total_dietary_fiber) || 0).toFixed(1),
            locale
          ),
          [baseHeaders[12]]: '',
          [baseHeaders[13]]: '',
          [baseHeaders[14]]: '',
          [baseHeaders[15]]: '',
          [baseHeaders[16]]: '',
          [baseHeaders[17]]: '',
        };

        for (const cn of userCustomNutrients) {
          const val = sumData.nutrition?.total_custom_nutrients?.[cn.name];
          finalRow1[`${cn.name} (${cn.unit})`] = val
            ? formatLocalizedNumber((Number(val) || 0).toFixed(1), locale)
            : '0';
        }

        const finalRow2: Record<string, string> = {
          [baseHeaders[0]]: sumDateFormatted,
          [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
          [baseHeaders[2]]: CSV_LABELS.DAILY_GOALS,
          [baseHeaders[3]]: '',
          [baseHeaders[4]]: '',
          [baseHeaders[5]]: '',
          [baseHeaders[6]]: sumData.goal
            ? formatLocalizedNumber(
                Number(sumData.goal.calories).toFixed(1),
                locale
              )
            : '',
          [baseHeaders[7]]: sumData.goal
            ? formatLocalizedNumber(
                Number(sumData.goal.protein).toFixed(1),
                locale
              )
            : '',
          [baseHeaders[8]]: sumData.goal
            ? formatLocalizedNumber(
                Number(sumData.goal.carbs).toFixed(1),
                locale
              )
            : '',
          [baseHeaders[9]]: sumData.goal
            ? formatLocalizedNumber(Number(sumData.goal.fat).toFixed(1), locale)
            : '',
          [baseHeaders[10]]: '',
          [baseHeaders[11]]: '',
          [baseHeaders[12]]: '',
          [baseHeaders[13]]: '',
          [baseHeaders[14]]: '',
          [baseHeaders[15]]: '',
          [baseHeaders[16]]: '',
          [baseHeaders[17]]: '',
        };

        for (const cn of userCustomNutrients) {
          finalRow2[`${cn.name} (${cn.unit})`] = '';
        }

        const finalRow3: Record<string, string> = {
          [baseHeaders[0]]: sumDateFormatted,
          [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
          [baseHeaders[2]]: CSV_LABELS.EXERCISE_CALORIES,
          [baseHeaders[3]]: '',
          [baseHeaders[4]]: '',
          [baseHeaders[5]]: '',
          [baseHeaders[6]]: formatLocalizedNumber(
            sumData.caloriesBurned.toFixed(1),
            locale
          ),
          [baseHeaders[7]]: '',
          [baseHeaders[8]]: '',
          [baseHeaders[9]]: '',
          [baseHeaders[10]]: '',
          [baseHeaders[11]]: '',
          [baseHeaders[12]]: '',
          [baseHeaders[13]]: '',
          [baseHeaders[14]]: '',
          [baseHeaders[15]]: '',
          [baseHeaders[16]]: '',
          [baseHeaders[17]]: '',
        };

        for (const cn of userCustomNutrients) {
          finalRow3[`${cn.name} (${cn.unit})`] = '';
        }

        const finalRow4: Record<string, string> = {
          [baseHeaders[0]]: sumDateFormatted,
          [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
          [baseHeaders[2]]: CSV_LABELS.WATER_CONSUMED,
          [baseHeaders[3]]: '',
          [baseHeaders[4]]: '',
          [baseHeaders[5]]: '',
          [baseHeaders[6]]: '',
          [baseHeaders[7]]: '',
          [baseHeaders[8]]: '',
          [baseHeaders[9]]: '',
          [baseHeaders[10]]: '',
          [baseHeaders[11]]: '',
          [baseHeaders[12]]: '',
          [baseHeaders[13]]: '',
          [baseHeaders[14]]: '',
          [baseHeaders[15]]: formatLocalizedNumber(sumData.waterTotal, locale),
          [baseHeaders[16]]: '',
          [baseHeaders[17]]: '',
        };

        for (const cn of userCustomNutrients) {
          finalRow4[`${cn.name} (${cn.unit})`] = '';
        }

        // Individual drink detail rows for last date
        const finalDrinkRows: Record<string, string>[] = [];
        if (sumData.drinkLogs && sumData.drinkLogs.length > 0) {
          for (const drink of sumData.drinkLogs) {
            const drinkTime = drink.logged_at
              ? new Date(drink.logged_at).toLocaleTimeString('en-GB', {
                  hour: '2-digit',
                  minute: '2-digit',
                  hour12: false,
                })
              : '';
            const drinkLabel = drink.container_name
              ? `${CSV_LABELS.DRINK_DETAIL}: ${drink.container_name}`
              : CSV_LABELS.DRINK_DETAIL;
            const drinkRow: Record<string, string> = {
              [baseHeaders[0]]: sumDateFormatted,
              [baseHeaders[1]]: CSV_LABELS.SUMMARY_ROW,
              [baseHeaders[2]]: drinkLabel,
              [baseHeaders[3]]: '',
              [baseHeaders[4]]: '',
              [baseHeaders[5]]: '',
              [baseHeaders[6]]: '',
              [baseHeaders[7]]: '',
              [baseHeaders[8]]: '',
              [baseHeaders[9]]: '',
              [baseHeaders[10]]: '',
              [baseHeaders[11]]: '',
              [baseHeaders[12]]: '',
              [baseHeaders[13]]: '',
              [baseHeaders[14]]: '',
              [baseHeaders[15]]: formatLocalizedNumber(drink.water_ml, locale),
              [baseHeaders[16]]: '',
              [baseHeaders[17]]: drinkTime,
            };
            for (const cn of userCustomNutrients) {
              drinkRow[`${cn.name} (${cn.unit})`] = '';
            }
            finalDrinkRows.push(drinkRow);
          }
        }

        const finalRows = [
          finalRow1,
          finalRow2,
          finalRow3,
          ...finalDrinkRows,
          finalRow4,
        ];

        const finalChunk = Papa.unparse(finalRows, {
          header: false,
          delimiter: delimiter,
          quotes: true,
          escapeFormulae: SPREADSHEET_FORMULA,
        });

        res.write(finalChunk + '\n');
      }
    }

    res.end();
    log(
      'info',
      `exportAllDiaryEntriesToCSVStream: Completed successfully for user ${userId}.`
    );
  } catch (error) {
    log(
      'error',
      `Error in exportAllDiaryEntriesToCSVStream for user ${userId}:`,
      error
    );
    if (!res.headersSent) {
      res.status(500).send('Internal Server Error during CSV generation');
    } else {
      res.end('\nERROR: Failed to complete export.');
    }
  }
}

export { createFoodEntry };
export { deleteFoodEntry };
export { updateFoodEntry };
export { getFoodEntriesByDate };
export { getFoodEntriesByDateRange };
export { copyFoodEntries };
export { copyFoodEntriesFromYesterday };
export { copyAllFoodEntries };
export { copyAllFoodEntriesFromYesterday };
export { getDailyNutritionSummary };
export { createFoodEntryMeal };
export { moveFoodEntryMealToMealType };
export { setFoodEntryMealTime };
export { updateFoodEntryMealMetadata };
export { getFoodEntryMealMeta };
export { updateFoodEntryMeal };
export { getFoodEntryMealWithComponents };
export { getFoodEntryMealsByDate };
export { deleteFoodEntryMeal };
export { exportAllDiaryEntriesToCSVStream };
export { copyFoodEntriesFromUser };
export { copyReviewedFoodEntriesFromUser };
export { copyReviewedFoodEntriesToUser };
export { copyFoodEntriesToUser };
export { copySelectedFoodEntriesFromUser };
export { copySelectedFoodEntriesToUser };
export { importFoodDiaryEntriesInBulk };
export { getLastLoggedPortion };
export default {
  moveDiaryEntries,
  getLastCookedFoodEntry,
  createFoodEntry,
  deleteFoodEntry,
  updateFoodEntry,
  getFoodEntriesByDate,
  getFoodEntriesByDateRange,
  copyFoodEntries,
  copyFoodEntriesFromYesterday,
  copyAllFoodEntries,
  copyAllFoodEntriesFromYesterday,
  getDailyNutritionSummary,
  createFoodEntryMeal,
  moveFoodEntryMealToMealType,
  getLastLoggedPortion,
  setFoodEntryMealTime,
  updateFoodEntryMealMetadata,
  getFoodEntryMealMeta,
  updateFoodEntryMeal,
  getFoodEntryMealWithComponents,
  getFoodEntryMealsByDate,
  deleteFoodEntryMeal,
  exportAllDiaryEntriesToCSVStream,
  copyFoodEntriesFromUser,
  copyReviewedFoodEntriesFromUser,
  copyReviewedFoodEntriesToUser,
  copyFoodEntriesToUser,
  copySelectedFoodEntriesFromUser,
  copySelectedFoodEntriesToUser,
  importFoodDiaryEntriesInBulk,
};
