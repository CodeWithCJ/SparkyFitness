import { isDeepStrictEqual } from 'node:util';
import type { FoodVariants } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import {
  mapOpenFoodFactsProduct,
  METRIC_SERVING_UNITS,
  searchOpenFoodFactsByBarcodeFields,
} from '../integrations/openfoodfacts/openFoodFactsService.js';

const RATE_LIMIT_DELAY_MS = 1000;
const MAX_RETRIES = 3;
// A scale this close to 1 means the stored values already fit the serving.
const SCALE_TOLERANCE = 0.005;
// The old mapper only copied values from a metric serving of 100 g/ml.
const COPIED_BASIS = 100;

// Per-serving amounts, in the order of the UPDATE's parameters.
const SCALED_FIELDS = [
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
] as const;

// A percentage and an index: compared, but they do not grow with the portion.
const COMPARED_FIELDS = [
  ...SCALED_FIELDS,
  'abv_percent',
  'glycemic_index',
] as const;

type VariantRow = Pick<
  FoodVariants,
  | (typeof COMPARED_FIELDS)[number]
  | 'serving_size'
  | 'serving_unit'
  | 'is_default'
  | 'custom_nutrients'
> & { id: string; food_id: string; barcode: string; updated_at: string };

interface Candidate {
  household: VariantRow;
  metric: VariantRow;
}

interface FoodCandidates {
  barcode: string;
  candidates: Candidate[];
}

export interface ReconcileResult {
  candidates: number;
  repaired: number;
  alreadyConsistent: number;
  ambiguous: number;
  fetchFailed: number;
  updateFailed: number;
}

export class HouseholdVariantReconcileAlreadyRunningError extends Error {
  constructor() {
    super('Household variant reconciliation is already running.');
    this.name = 'HouseholdVariantReconcileAlreadyRunningError';
  }
}

// One run per user at a time; a second request is refused instead of queued.
const runningReconciles = new Set<string>();

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  barcode: string,
  attempt = 1
): ReturnType<typeof searchOpenFoodFactsByBarcodeFields> {
  try {
    return await searchOpenFoodFactsByBarcodeFields(
      barcode,
      undefined,
      'en',
      undefined,
      undefined,
      'personal',
      undefined
    );
  } catch (err) {
    if (attempt < MAX_RETRIES) {
      await sleep(RATE_LIMIT_DELAY_MS * 2 ** (attempt - 1));
      return fetchWithRetry(barcode, attempt + 1);
    }
    throw err;
  }
}

async function listOffVariants(userId: string): Promise<VariantRow[]> {
  const client = await getClient(userId);
  try {
    // Metric rows are kept: a household row is only suspect next to a metric
    // row with the same values. Other spellings of metric units are dropped.
    // updated_at is read as text: a JS Date drops its microseconds, and the
    // UPDATE's comparison would then match no row.
    // The unit exclusion list is only a coarse pre-filter: findCandidates
    // decides again with METRIC_SERVING_UNITS, so a list that drifts costs
    // extra rows, not correctness.
    const { rows } = (await client.query(
      `
      SELECT fv.id, fv.food_id, fv.serving_size, fv.serving_unit, fv.is_default,
             fv.calories, fv.protein, fv.carbs, fv.fat, fv.saturated_fat,
             fv.polyunsaturated_fat, fv.monounsaturated_fat, fv.trans_fat,
             fv.cholesterol, fv.sodium, fv.potassium, fv.dietary_fiber, fv.sugars,
             fv.vitamin_a, fv.vitamin_c, fv.calcium, fv.iron, fv.caffeine_mg,
             fv.water_ml, fv.alcohol_g, fv.abv_percent, fv.glycemic_index,
             fv.custom_nutrients, fv.updated_at::text AS updated_at,
             f.provider_external_id AS barcode
      FROM food_variants fv
      JOIN foods f ON fv.food_id = f.id
      WHERE f.provider_type = 'openfoodfacts'
        AND f.user_id = $1
        AND f.provider_external_id IS NOT NULL
        AND fv.serving_unit IS NOT NULL
        AND (
          fv.serving_unit IN ('g', 'ml', 'kg', 'l', 'oz')
          OR LOWER(TRIM(fv.serving_unit)) NOT IN
            ('g','ml','kg','l','oz','gram','grams','gr','cl','dl','litre','liter',
             'millilitre','milliliter','millilitres','milliliters','fl oz','floz',
             'ounce','ounces')
        )
    `,
      [userId]
    )) as { rows: VariantRow[] };
    return rows;
  } finally {
    client.release();
  }
}

function holdsSameValues(a: VariantRow, b: VariantRow): boolean {
  return (
    COMPARED_FIELDS.every(
      (field) => (a[field] ?? null) === (b[field] ?? null)
    ) &&
    isDeepStrictEqual(a.custom_nutrients ?? null, b.custom_nutrients ?? null)
  );
}

function findCandidates(rows: VariantRow[]): FoodCandidates[] {
  const rowsByFood = new Map<string, VariantRow[]>();
  for (const row of rows) {
    const variants = rowsByFood.get(row.food_id);
    if (variants) variants.push(row);
    else rowsByFood.set(row.food_id, [row]);
  }
  const foods: FoodCandidates[] = [];
  for (const variants of rowsByFood.values()) {
    const isMetric = (row: VariantRow) =>
      METRIC_SERVING_UNITS.has(row.serving_unit);
    const metrics = variants
      .filter(isMetric)
      .sort((a, b) => Number(b.is_default) - Number(a.is_default));
    const candidates = variants
      .filter((row) => !isMetric(row))
      .flatMap((household) => {
        // A number comparison: the pg pool parses NUMERIC columns to JS
        // numbers (db/poolManager.ts). Were that parser to change, nothing
        // would match and candidates would drop to 0, which is the safe side.
        const metric = metrics.find(
          (m) =>
            m.serving_size === COPIED_BASIS && holdsSameValues(household, m)
        );
        return metric ? [{ household, metric }] : [];
      });
    if (candidates.length > 0) {
      foods.push({ barcode: variants[0].barcode, candidates });
    }
  }
  return foods;
}

// How much the stored values must change to fit the serving the current
// product states, or null when that data cannot prove it.
function provenScale(
  { household, metric }: Candidate,
  mapped: ReturnType<typeof mapOpenFoodFactsProduct>
): number | null {
  const stillStated = (mapped.variants ?? []).some(
    (v) =>
      v.serving_size === household.serving_size &&
      v.serving_unit === household.serving_unit
  );
  // With autoScale on, the mapper only adds a household variant when
  // metricVariant.serving_size === declaredServingQuantity (the #3433 guard),
  // and that variant is a spread of metricVariant. So the default variant's
  // serving_size is the household serving's weight, and the scale is read
  // from it.
  const weight = mapped.default_variant.serving_size;
  const basis = metric.serving_size;
  if (
    !stillStated ||
    !Number.isFinite(weight) ||
    weight <= 0 ||
    !Number.isFinite(basis) ||
    basis <= 0 ||
    mapped.default_variant.serving_unit !== metric.serving_unit
  ) {
    return null;
  }
  const scale = weight / basis;
  return Number.isFinite(scale) ? scale : null;
}

// Custom nutrients are a flat name -> amount object. An amount may be stored
// as numeric text; other text such as "trace" is not an amount.
function customAmount(value: unknown): number | null {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string' || value.trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? amount : null;
}

function customNutrientEntries(
  customNutrients: unknown
): [string, unknown][] | null {
  if (
    !customNutrients ||
    typeof customNutrients !== 'object' ||
    Array.isArray(customNutrients)
  ) {
    return null;
  }
  return Object.entries(customNutrients);
}

// Numeric text stays text; values that are not amounts are left alone.
function scaleCustomNutrients(customNutrients: unknown, scale: number) {
  const entries = customNutrientEntries(customNutrients);
  if (!entries) return customNutrients ?? null;
  return Object.fromEntries(
    entries.map(([name, value]) => {
      const amount = customAmount(value);
      if (amount === null) return [name, value];
      const scaled = amount * scale;
      return [name, typeof value === 'string' ? String(scaled) : scaled];
    })
  );
}

// An absurd serving_quantity (1e308) is finite, but the amounts scaled by it
// may not be: Infinity, or null once a custom nutrient is saved as JSON.
// Numeric text that parses beyond the finite range ("1e999") is a broken
// amount, not a label like "trace": it fails the candidate too.
function scalesToFiniteAmounts(row: VariantRow, scale: number): boolean {
  const entries = customNutrientEntries(row.custom_nutrients) ?? [];
  const overflowingText = entries.some(([, value]) => {
    if (typeof value !== 'string' || value.trim() === '') return false;
    const parsed = Number(value);
    return !Number.isNaN(parsed) && !Number.isFinite(parsed);
  });
  const amounts = [
    ...SCALED_FIELDS.map((field) => row[field] ?? null),
    ...entries.map(([, value]) => customAmount(value)),
  ];
  return (
    !overflowingText &&
    amounts.every(
      (amount) => amount === null || Number.isFinite(amount * scale)
    )
  );
}

async function saveScaledVariant(
  userId: string,
  row: VariantRow,
  scale: number
): Promise<void> {
  const amounts = SCALED_FIELDS.map((field) => {
    const value = row[field] ?? null;
    return value === null ? null : value * scale;
  });
  // RLS-scoped, so an update can only touch the person's own foods
  const client = await getClient(userId);
  try {
    const { rowCount } = await client.query(
      `UPDATE food_variants SET
         calories = $1, protein = $2, carbs = $3, fat = $4, saturated_fat = $5,
         polyunsaturated_fat = $6, monounsaturated_fat = $7, trans_fat = $8,
         cholesterol = $9, sodium = $10, potassium = $11, dietary_fiber = $12,
         sugars = $13, vitamin_a = $14, vitamin_c = $15, calcium = $16, iron = $17,
         caffeine_mg = $18, water_ml = $19, alcohol_g = $20, custom_nutrients = $21,
         updated_at = now()
       WHERE id = $22 AND updated_at = $23`,
      [
        ...amounts,
        scaleCustomNutrients(row.custom_nutrients, scale),
        row.id,
        row.updated_at,
      ]
    );
    // Foods shared by someone else can be read but not written: RLS makes
    // that an update of no rows, not an error. A row edited since it was read
    // no longer matches its updated_at and is left as edited.
    if (rowCount === 0) {
      throw new Error('variant is not writable or changed during the run');
    }
  } finally {
    client.release();
  }
}

async function reconcileFood(
  userId: string,
  { barcode, candidates }: FoodCandidates,
  result: ReconcileResult
): Promise<void> {
  let answer: Awaited<ReturnType<typeof fetchWithRetry>>;
  try {
    // No database client is held while waiting on Open Food Facts.
    answer = await fetchWithRetry(barcode);
  } catch (err) {
    log(
      'warn',
      `reconcileOffHouseholdVariants: fetch failed for barcode ${barcode}: ${(err as Error).message}`
    );
    result.fetchFailed += candidates.length;
    return;
  }
  if (answer.status !== 1 || !answer.product) {
    result.ambiguous += candidates.length;
    return;
  }
  const { product } = answer;
  for (const candidate of candidates) {
    const { household } = candidate;
    // One malformed product or row must not end the run for the others.
    try {
      const mapped = mapOpenFoodFactsProduct(product, {
        autoScale: true,
        language: 'en',
      });
      const scale = provenScale(candidate, mapped);
      if (scale === null) {
        result.ambiguous++;
      } else if (Math.abs(scale - 1) < SCALE_TOLERANCE) {
        result.alreadyConsistent++;
      } else if (!scalesToFiniteAmounts(household, scale)) {
        result.ambiguous++;
      } else {
        try {
          await saveScaledVariant(userId, household, scale);
          result.repaired++;
        } catch (err) {
          log(
            'warn',
            `reconcileOffHouseholdVariants: update failed for variant ${household.id}: ${(err as Error).message}`
          );
          result.updateFailed++;
        }
      }
    } catch (err) {
      log(
        'warn',
        `reconcileOffHouseholdVariants: could not check variant ${household.id}: ${(err as Error).message}`
      );
      result.ambiguous++;
    }
  }
}

/**
 * Rescales Open Food Facts household servings ("2 cookies") that were saved
 * with the values of the food's metric serving (100 g). Diary entries keep
 * the nutrients they were logged with.
 */
export async function reconcileOffHouseholdVariants(
  userId: string
): Promise<ReconcileResult> {
  if (runningReconciles.has(userId)) {
    throw new HouseholdVariantReconcileAlreadyRunningError();
  }
  runningReconciles.add(userId);
  try {
    const foods = findCandidates(await listOffVariants(userId));
    const result: ReconcileResult = {
      candidates: foods.reduce((sum, food) => sum + food.candidates.length, 0),
      repaired: 0,
      alreadyConsistent: 0,
      ambiguous: 0,
      fetchFailed: 0,
      updateFailed: 0,
    };
    log(
      'info',
      `reconcileOffHouseholdVariants: checking ${result.candidates} variant(s) of ${foods.length} food(s)`
    );
    for (const [index, food] of foods.entries()) {
      // Respect OFF rate limit (unauthenticated: ~15 req/min)
      if (index > 0) await sleep(RATE_LIMIT_DELAY_MS);
      await reconcileFood(userId, food, result);
    }
    log(
      'info',
      `reconcileOffHouseholdVariants: ${result.candidates} candidate(s), ${result.repaired} repaired, ${result.alreadyConsistent} already consistent, ${result.ambiguous} ambiguous, ${result.fetchFailed} fetch failed, ${result.updateFailed} update failed`
    );
    return result;
  } finally {
    runningReconciles.delete(userId);
  }
}
