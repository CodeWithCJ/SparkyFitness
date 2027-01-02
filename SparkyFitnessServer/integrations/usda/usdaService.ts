import { log } from '../../config/logging.js';
import { normalizeNutrientUnit } from '@workspace/shared';
import {
  normalizeBarcode,
  normalizeServingUnit,
} from '../../utils/foodUtils.js';
import { detailCache } from '../foodProviders/detailCache.js';
import { ValidationError } from '../../utils/errors.js';
// Scale a per-100g map of provider nutrient values to a variant's serving and
// round to keep small micronutrient values (e.g. 18 mg magnesium) meaningful.
function scaleProviderNutrients(
  base: Record<string, number>,
  scale: number
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(base)) {
    out[key] = Math.round(value * scale * 1000) / 1000;
  }
  return out;
}
// Using native fetch (standard in Node 22+)
const USDA_API_BASE_URL = 'https://api.nal.usda.gov/fdc/v1';

// The bulk endpoint takes at most 20 ids. A search never waits longer than the
// timeout for the extra servings: rows then show as they would without them.
const USDA_BULK_FOODS_LIMIT = 20;
const USDA_PORTIONS_TIMEOUT_MS = 3000;
const USDA_PORTIONS_CACHE = 'usda-portions';

// Excludes Branded (manufacturer SKU noise) by default so a plain query like
// "chicken breast" reaches the generic entry instead of retail duplicates.
const DEFAULT_USDA_SEARCH_DATA_TYPES = 'Foundation,SR Legacy,Survey (FNDDS)';

const STANDARD_UNITS = new Set([
  'g',
  'ml',
  'oz',
  'tbsp',
  'tsp',
  'cup',
  'slice',
  'serving',
  'portion',
  'can',
  'bottle',
  'packet',
  'bag',
  'bowl',
  'plate',
  'handful',
  'scoop',
  'bar',
  'stick',
  'whole',
]);

export interface UsdaNutrient {
  nutrientId?: number;
  nutrientNumber?: string;
  // Search results expose the nutrient name flatly; detail results nest it.
  nutrientName?: string;
  unitName?: string;
  nutrient?: {
    id?: number;
    number?: string;
    name?: string;
    unitName?: string;
  };
  value?: number;
  amount?: number;
}

const USDA_NUMBER_TO_ID: Record<string, number> = {
  '208': 1008,
  '957': 2047,
  '958': 2048,
  '203': 1003,
  '204': 1004,
  '205': 1005,
  '291': 1079,
  '269': 2000,
  '307': 1093,
  '306': 1092,
  '301': 1087,
  '303': 1089,
  '601': 1253,
  '606': 1258,
  '605': 1257,
  '645': 1292,
  '646': 1293,
  '320': 1106,
  '401': 1162,
  '262': 1057,
  '255': 1051,
  '221': 1018,
};

const USDA_NAME_TO_ID: Record<string, number> = {
  energy: 1008,
  'energy (atwater general factors)': 2047,
  'energy (atwater specific factors)': 2048,
  protein: 1003,
  'total lipid (fat)': 1004,
  'carbohydrate, by difference': 1005,
  'fiber, total dietary': 1079,
  'sugars, total including nlea': 2000,
  'total sugars': 2000,
  'sugars, total': 2000,
  'sodium, na': 1093,
  'potassium, k': 1092,
  'calcium, ca': 1087,
  'iron, fe': 1089,
  cholesterol: 1253,
  'fatty acids, total saturated': 1258,
  'fatty acids, total trans': 1257,
  'fatty acids, total monounsaturated': 1292,
  'fatty acids, total polyunsaturated': 1293,
  'vitamin a, rae': 1106,
  'vitamin c, total ascorbic acid': 1162,
  caffeine: 1057,
  water: 1051,
  'alcohol, ethyl': 1018,
};

function resolveUsdaNutrientId(n: UsdaNutrient): number | undefined {
  const directId = n.nutrientId ?? n.nutrient?.id;
  if (directId !== undefined && directId !== null) return directId;

  const unitLower = (n.unitName ?? n.nutrient?.unitName)?.trim().toLowerCase();
  const numberKey = (n.nutrientNumber ?? n.nutrient?.number)?.trim();
  if (numberKey && USDA_NUMBER_TO_ID[numberKey] !== undefined) {
    // Energy number 208 can be reported in kJ; only map kcal to 1008.
    if (numberKey === '208' && unitLower === 'kj') return undefined;
    return USDA_NUMBER_TO_ID[numberKey];
  }

  const rawName = (n.nutrient?.name ?? n.nutrientName)?.trim().toLowerCase();
  if (rawName && USDA_NAME_TO_ID[rawName] !== undefined) {
    if (rawName.startsWith('energy') && unitLower === 'kj') return undefined;
    return USDA_NAME_TO_ID[rawName];
  }
  return undefined;
}

export interface UsdaMeasureUnit {
  id?: number;
  name?: string;
}

export interface UsdaPortion {
  gramWeight: number;
  amount: number;
  measureUnit?: UsdaMeasureUnit;
  portionDescription?: string;
  modifier?: string;
}

/** A serving as search results send it; details call it a portion. */
export interface UsdaMeasure {
  gramWeight: number;
  disseminationText?: string;
  rank?: number;
}

export interface UsdaFood {
  description: string;
  brandName?: string;
  brandOwner?: string;
  gtinUpc?: string;
  fdcId: number | string;
  dataType?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  packageWeight?: string;
  foodNutrients?: UsdaNutrient[];
  foodPortions?: UsdaPortion[];
  foodMeasures?: UsdaMeasure[];
}

export interface UsdaSearchResponse {
  foods: UsdaFood[];
  currentPage?: number;
  totalPages?: number;
  totalHits?: number;
}

async function searchUsdaFoods(
  query: string,
  apiKey: string | undefined,
  page = 1,
  pageSize = 50,
  dataType: string = DEFAULT_USDA_SEARCH_DATA_TYPES
): Promise<
  UsdaSearchResponse & {
    pagination: {
      page: number;
      pageSize: number;
      totalCount: number;
      hasMore: boolean;
    };
  }
> {
  try {
    // POST with a JSON body rather than GET query params: USDA's gateway
    // rejects roughly half of GET searches that carry a dataType filter with
    // a bare nginx 400, whatever the encoding, while the POST form is
    // reliable (#2675). The api_key stays in the query string.
    const searchUrl = `${USDA_API_BASE_URL}/foods/search?${new URLSearchParams({
      api_key: apiKey || '',
    }).toString()}`;
    const dataTypes = dataType
      .split(',')
      .map((type) => type.trim())
      .filter(Boolean);
    const response = await fetch(searchUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query,
        pageNumber: page,
        pageSize,
        ...(dataTypes.length > 0 && { dataType: dataTypes }),
      }),
    });
    log('debug', 'USDA API Search Response Status:', response.status);
    if (!response.ok) {
      const errorText = await response.text();
      log('error', 'USDA Food Search API error:', errorText);
      throw new Error(`USDA API error: ${errorText}`);
    }
    const data = await response.json();
    log('debug', 'USDA API Search Response Data:', data);
    return {
      ...data,
      pagination: {
        page: data.currentPage || page,
        pageSize: pageSize,
        totalCount: data.totalHits || 0,
        hasMore: (data.currentPage || page) < (data.totalPages || 1),
      },
    };
  } catch (error) {
    log(
      'error',
      `Error searching USDA foods with query "${query}" in usdaService:`,
      error
    );
    throw error;
  }
}

async function searchUsdaFoodsByBarcode(
  barcode: string,
  apiKey: string | undefined,
  signal?: AbortSignal
): Promise<{ foods: UsdaFood[] }> {
  try {
    signal?.throwIfAborted();
    const searchUrl = `${USDA_API_BASE_URL}/foods/search?query=${encodeURIComponent(barcode)}&dataType=Branded&api_key=${apiKey || ''}`;
    const response = await fetch(searchUrl, {
      method: 'GET',
      ...(signal && { signal }),
    });
    signal?.throwIfAborted();
    log('debug', 'USDA API Barcode Search Response Status:', response.status);
    if (!response.ok) {
      const errorText = await response.text();
      signal?.throwIfAborted();
      log('error', 'USDA Barcode Search API error:', errorText);
      throw new Error(`USDA API error: ${errorText}`);
    }
    const data = await response.json();
    signal?.throwIfAborted();
    log('debug', 'USDA API Barcode Search Response Data:', data);
    return data;
  } catch (error) {
    log(
      'error',
      `Error searching USDA foods by barcode "${barcode}" in usdaService:`,
      error
    );
    throw error;
  }
}

async function getUsdaFoodDetails(
  fdcId: string | number,
  apiKey: string | undefined,
  signal?: AbortSignal
): Promise<UsdaFood> {
  try {
    signal?.throwIfAborted();
    const rawFdcId = String(fdcId).trim();
    const numericFdcId = Number(rawFdcId);
    if (
      !/^[1-9]\d*$/.test(rawFdcId) ||
      !Number.isSafeInteger(numericFdcId) ||
      String(numericFdcId) !== rawFdcId
    ) {
      throw new ValidationError(`Invalid USDA FDC ID: ${String(fdcId)}`);
    }
    const detailsUrl = new URL(`food/${numericFdcId}`, `${USDA_API_BASE_URL}/`);
    if (apiKey) detailsUrl.searchParams.set('api_key', apiKey);
    const response = await fetch(detailsUrl, { method: 'GET', signal });
    signal?.throwIfAborted();
    log('debug', 'USDA API Details Response Status:', response.status);
    if (!response.ok) {
      const errorText = await response.text();
      signal?.throwIfAborted();
      log('error', 'USDA Food Details API error:', errorText);
      throw new Error(`USDA API error: ${errorText}`);
    }
    const data = await response.json();
    signal?.throwIfAborted();
    log('debug', 'USDA API Details Response Data:', data);
    return data;
  } catch (error) {
    log(
      'error',
      `Error fetching USDA food details for FDC ID "${fdcId}" in usdaService:`,
      error
    );
    throw error;
  }
}

/**
 * Fills `foodPortions` for search results that came without servings (SR Legacy
 * and Foundation foods), with one bulk request per 20 foods. Best effort: a
 * failure leaves the results as they were.
 */
async function attachUsdaPortions(
  foods: UsdaFood[],
  apiKey: string | undefined,
  signal?: AbortSignal
): Promise<void> {
  const missing: UsdaFood[] = [];
  for (const food of foods) {
    if (
      food.dataType === 'Branded' ||
      food.foodMeasures?.length ||
      food.foodPortions?.length
    ) {
      continue;
    }
    const cached = detailCache.get<UsdaPortion[]>(
      USDA_PORTIONS_CACHE,
      String(food.fdcId)
    );
    if (cached) food.foodPortions = cached;
    else missing.push(food);
  }
  if (missing.length === 0) return;

  const url = `${USDA_API_BASE_URL}/foods?${new URLSearchParams({
    api_key: apiKey || '',
  }).toString()}`;
  const timeout = AbortSignal.timeout(USDA_PORTIONS_TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const chunks: UsdaFood[][] = [];
  for (let i = 0; i < missing.length; i += USDA_BULK_FOODS_LIMIT) {
    chunks.push(missing.slice(i, i + USDA_BULK_FOODS_LIMIT));
  }

  await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // One nutrient (energy) keeps the reply small; portions come anyway.
          body: JSON.stringify({
            fdcIds: chunk.map((food) => Number(food.fdcId)),
            format: 'full',
            nutrients: [208],
          }),
          signal: requestSignal,
        });
        if (!response.ok) {
          throw new Error(`USDA API returned status ${response.status}`);
        }
        const details = (await response.json()) as UsdaFood[];
        const portionsById = new Map(
          details.map((detail) => [
            String(detail.fdcId),
            detail.foodPortions ?? [],
          ])
        );
        for (const food of chunk) {
          const portions = portionsById.get(String(food.fdcId));
          if (!portions) continue;
          food.foodPortions = portions;
          detailCache.set(USDA_PORTIONS_CACHE, String(food.fdcId), portions);
        }
      } catch (error) {
        log('warn', 'USDA servings lookup for search results failed:', error);
      }
    })
  );
}

/** The food's servings, whether it came from a search or a details request. */
function usdaPortionsOf(food: UsdaFood): UsdaPortion[] {
  if (food.foodPortions?.length) return food.foodPortions;
  return [...(food.foodMeasures ?? [])]
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0))
    .map((measure) => ({
      gramWeight: measure.gramWeight,
      amount: 1,
      portionDescription: measure.disseminationText,
    }));
}

function evaluateFraction(fractionStr: string | null | undefined): number {
  if (!fractionStr) return 0;
  const match = fractionStr.trim().match(/^([\d\s./]+)/);
  if (!match) return 0;
  const parts = match[1].trim().split(/\s+/);
  let total = 0;
  for (const part of parts) {
    if (part.includes('/')) {
      const [num, den] = part.split('/');
      const n = parseFloat(num);
      const d = parseFloat(den);
      if (!isNaN(n) && !isNaN(d) && d !== 0) {
        total += n / d;
      }
    } else {
      const val = parseFloat(part);
      if (!isNaN(val)) total += val;
    }
  }
  return total || 0;
}

function parseMixedPortionDescription(desc: string | null | undefined) {
  if (!desc) return null;
  const trimmed = desc.trim();

  // Pattern A/B: "<weight> g or/( <amount> <unit>)"
  const patternAB =
    /^(\d+(?:\.\d+)?)\s*g\b\s*(?:or|\()\s*([\d\s./]+)\s*([a-zA-Z\s-]+)\)?$/i;
  const matchAB = trimmed.match(patternAB);
  if (matchAB) {
    const weight = parseFloat(matchAB[1]);
    const amount = evaluateFraction(matchAB[2]);
    const unit = matchAB[3].trim();
    if (amount > 0 && unit) {
      return { amount, unit, weight };
    }
  }

  // Pattern C/D: "<amount> <unit> (/, <weight> g)"
  const patternCD =
    /^([\d\s./]+)\s*([a-zA-Z\s-]+)\s*(?:,|\()\s*(\d+(?:\.\d+)?)\s*g\b\s*\)?$/i;
  const matchCD = trimmed.match(patternCD);
  if (matchCD) {
    const amount = evaluateFraction(matchCD[1]);
    const unit = matchCD[2].trim();
    const weight = parseFloat(matchCD[3]);
    if (amount > 0 && unit) {
      return { amount, unit, weight };
    }
  }

  return null;
}

function parsePackageWeight(packageWeight: string | null | undefined) {
  if (!packageWeight) return null;
  // Match metric first: e.g. "31.2 g", "1,000 ml"
  const metricMatch = packageWeight.match(
    /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(g|grm|gm|grams?|ml|milliliters?|l|liters?)\b/i
  );
  if (metricMatch) {
    return {
      size: parseFloat(metricMatch[1].replace(/,/g, '')),
      unit: metricMatch[2],
    };
  }
  // Match imperial: e.g. "1.10 oz", "1,200 lb"
  const imperialMatch = packageWeight.match(
    /\b(\d+(?:,\d{3})*(?:\.\d+)?)\s*(oz|ounce|ounces|lb|lbs|pounds?)\b/i
  );
  if (imperialMatch) {
    return {
      size: parseFloat(imperialMatch[1].replace(/,/g, '')),
      unit: imperialMatch[2],
    };
  }
  return null;
}

const scaledOrNull = (
  value: number | undefined,
  scale: number,
  precision: number
): number | null =>
  value === undefined
    ? null
    : Math.round(value * scale * precision) / precision;

const USDA_STANDARD_FIELD_BY_ID: Record<number, string> = {
  1008: 'calories',
  2047: 'calories',
  2048: 'calories',
  1003: 'protein',
  1004: 'fat',
  1005: 'carbs',
  1258: 'saturated_fat',
  1293: 'polyunsaturated_fat',
  1292: 'monounsaturated_fat',
  1257: 'trans_fat',
  1253: 'cholesterol',
  1093: 'sodium',
  1092: 'potassium',
  1079: 'dietary_fiber',
  2000: 'sugars',
  1235: 'added_sugars',
  1106: 'vitamin_a',
  1162: 'vitamin_c',
  1087: 'calcium',
  1089: 'iron',
  1057: 'caffeine_mg',
  1051: 'water_ml',
  1018: 'alcohol_g',
};

function mapUsdaBarcodeProduct(food: UsdaFood) {
  const nutrients: Record<string | number, number> = {};
  // Every provider nutrient field keyed by USDA's EXACT label (per-100g base),
  // e.g. "Magnesium, Mg". Shown to the user for alias discovery and matched
  // against their custom nutrients on import.
  const providerNutrientsByLabel: Record<string, number> = {};
  const providerNutrientUnitsByLabel: Record<string, string> = {};
  const providerNutrientStandardByLabel: Record<string, string> = {};
  const reportedIds = new Set<number>();
  for (const n of food.foodNutrients || []) {
    const id = resolveUsdaNutrientId(n);
    const value = n.value ?? n.amount;
    // A row without an amount is unknown, not 0: leaving it out keeps the
    // nullable Nutri-Score inputs null.
    if (value === undefined || value === null) continue;
    if (id !== undefined && id !== null) {
      nutrients[id] = value;
      reportedIds.add(id);
    }
    const rawName = (n.nutrient?.name ?? n.nutrientName)?.trim();
    if (rawName) {
      providerNutrientsByLabel[rawName] = value;
      const unit = n.nutrient?.unitName;
      if (unit) {
        providerNutrientUnitsByLabel[rawName] = normalizeNutrientUnit(unit);
      }
      const standardField =
        id !== undefined && id !== null
          ? USDA_STANDARD_FIELD_BY_ID[id]
          : undefined;
      if (standardField)
        providerNutrientStandardByLabel[rawName] = standardField;
    }
  }
  const hasCaloriesPresent =
    reportedIds.has(1008) || reportedIds.has(2047) || reportedIds.has(2048);
  const hasCoreNutritionPresent =
    hasCaloriesPresent &&
    reportedIds.has(1003) &&
    reportedIds.has(1005) &&
    reportedIds.has(1004);

  const variantsMap = new Map();

  const addVariant = (
    serving_size: number,
    serving_unit: string,
    scale: number,
    is_default: boolean
  ) => {
    if (
      isNaN(serving_size) ||
      serving_size <= 0 ||
      !serving_unit ||
      isNaN(scale) ||
      scale <= 0
    ) {
      return;
    }
    const normalizedUnit = normalizeServingUnit(serving_unit);
    const roundedServingSize = Math.round(serving_size * 100) / 100;
    const key = `${roundedServingSize}_${normalizedUnit}`.toLowerCase();

    if (!variantsMap.has(key) || is_default) {
      variantsMap.set(key, {
        serving_size: roundedServingSize,
        serving_unit: normalizedUnit,
        calories: Math.round(
          (nutrients[1008] ?? nutrients[2048] ?? nutrients[2047] ?? 0) * scale
        ),
        protein: Math.round((nutrients[1003] || 0) * scale * 10) / 10,
        carbs: Math.round((nutrients[1005] || 0) * scale * 10) / 10,
        fat: Math.round((nutrients[1004] || 0) * scale * 10) / 10,
        // Nutri-Score inputs: a nutrient USDA omits stays null, so no grade is
        // computed from an invented 0.
        saturated_fat: scaledOrNull(nutrients[1258], scale, 10),
        trans_fat: Math.round((nutrients[1257] || 0) * scale * 10) / 10,
        cholesterol: Math.round((nutrients[1253] || 0) * scale),
        sodium: scaledOrNull(nutrients[1093], scale, 1),
        potassium: Math.round((nutrients[1092] || 0) * scale),
        dietary_fiber: Math.round((nutrients[1079] || 0) * scale * 10) / 10,
        sugars: scaledOrNull(nutrients[2000], scale, 10),
        calcium: Math.round((nutrients[1087] || 0) * scale),
        iron: Math.round((nutrients[1089] || 0) * scale * 10) / 10,
        polyunsaturated_fat:
          Math.round((nutrients[1293] || 0) * scale * 10) / 10,
        monounsaturated_fat:
          Math.round((nutrients[1292] || 0) * scale * 10) / 10,
        // FDC nutrient id 1106 = Vitamin A, RAE (µg). Prefer 1106 directly since
        // Sparky tracks Vitamin A in µg RAE. Do not convert undifferentiated 1104
        // (Vitamin A, IU) because 1 IU = 0.3 µg for animal retinol but 0.05 µg
        // for plant carotenoids; without source differentiation, applying a fixed
        // 0.3 factor produces incorrect RAE values (see #2936). Missing nutrients
        // default to 0 consistent with the rest of the provider mapping contract.
        vitamin_a:
          nutrients[1106] !== undefined
            ? Math.round(nutrients[1106] * scale * 10) / 10
            : 0,
        vitamin_c: Math.round((nutrients[1162] || 0) * scale * 10) / 10,
        // FDC nutrient id 1057 = Caffeine, reported mg/100g -- no unit
        // conversion needed, unlike the g/100g nutrients above.
        caffeine_mg: Math.round((nutrients[1057] || 0) * scale * 10) / 10,
        // FDC nutrient id 1051 = Water, reported in grams/100g. Water's
        // density is ~1 g/ml, so grams and millilitres are numerically
        // equivalent -- no unit conversion, same pattern as protein/carbs.
        water_ml: Math.round((nutrients[1051] || 0) * scale * 10) / 10,
        // FDC nutrient id 1018 = Alcohol, ethyl, reported in grams/100g.
        alcohol_g: Math.round((nutrients[1018] || 0) * scale * 10) / 10,
        // FDC nutrient id 1235 = Sugars, added (g/100g). Absent stays null:
        // unknown is not zero for the Nutri-Score added-sugar warnings.
        added_sugars: scaledOrNull(nutrients[1235], scale, 10),
        provider_nutrients: scaleProviderNutrients(
          providerNutrientsByLabel,
          scale
        ),
        provider_nutrient_units: providerNutrientUnitsByLabel,
        provider_nutrient_standard: providerNutrientStandardByLabel,
        is_default,
      });
    }
  };

  // 1. Base metric variant
  let servingSize: number = food.servingSize ?? 0;
  let servingSizeUnit = food.servingSizeUnit || 'g';

  if (!(servingSize > 0)) {
    const parsed = parsePackageWeight(food.packageWeight);
    if (parsed) {
      servingSize = parsed.size;
      servingSizeUnit = parsed.unit;
    } else {
      servingSize = 100;
    }
  }

  addVariant(servingSize, servingSizeUnit, servingSize / 100, true);

  // 2. 100g/ml variant (if default serving is not already 100g/ml)
  const normalizedBaseUnit = normalizeServingUnit(servingSizeUnit);
  if (
    (normalizedBaseUnit === 'g' || normalizedBaseUnit === 'ml') &&
    servingSize !== 100
  ) {
    addVariant(100, servingSizeUnit, 1.0, false);
  }

  // 3. Branded Household variant from householdServingFullText
  if (food.householdServingFullText) {
    const desc = food.householdServingFullText.trim();
    const mixed = parseMixedPortionDescription(desc);
    if (mixed) {
      const scale = mixed.weight > 0 ? mixed.weight / 100 : servingSize / 100;
      let unit = mixed.unit;
      if (food.dataType === 'Branded') {
        const normalized = normalizeServingUnit(unit);
        if (!STANDARD_UNITS.has(normalized)) {
          unit = 'piece';
        }
      }
      addVariant(mixed.amount, unit, scale, false);
    } else {
      const match = desc.match(/^([\d\s./]+)\s+(.+)$/);
      if (match) {
        const parsedSize = evaluateFraction(match[1]);
        let parsedUnit = match[2].trim();
        if (parsedSize > 0 && parsedUnit) {
          if (food.dataType === 'Branded') {
            const normalized = normalizeServingUnit(parsedUnit);
            if (!STANDARD_UNITS.has(normalized)) {
              parsedUnit = 'piece';
            }
          }
          addVariant(parsedSize, parsedUnit, servingSize / 100, false);
        }
      }
    }
  }

  // 4. Portions (for SR Legacy, Foundation, and Survey foods)
  for (const portion of usdaPortionsOf(food)) {
    const gramWeight = portion.gramWeight;
    // USDA's placeholder for an unstated amount is not a unit anyone can log.
    const isPlaceholder =
      portion.portionDescription?.trim().toLowerCase() ===
      'quantity not specified';
    if (gramWeight > 0 && !isPlaceholder) {
      let amount = portion.amount > 0 ? portion.amount : 1.0;
      let unit = 'serving';

      const measureUnitName = portion.measureUnit?.name;
      if (
        measureUnitName &&
        measureUnitName.toLowerCase() !== 'undetermined' &&
        measureUnitName.toLowerCase() !== 'quantity not specified' &&
        measureUnitName.toLowerCase() !== 'not specified'
      ) {
        unit = measureUnitName;
      } else if (portion.portionDescription) {
        unit = portion.portionDescription;
      } else if (portion.modifier) {
        unit = portion.modifier;
      }

      // Check if description has a mixed weight/count pattern (e.g. "30g or 1 piece", "1 piece (30g)")
      const mixed = parseMixedPortionDescription(
        portion.portionDescription || portion.modifier
      );
      if (mixed) {
        amount = mixed.amount;
        unit = mixed.unit;
        const finalGramWeight =
          gramWeight > 0 ? gramWeight : mixed.weight > 0 ? mixed.weight : 0;
        addVariant(amount, unit, finalGramWeight / 100, false);
        continue;
      }

      // Parse quantity prefix from unit text if present (e.g. "1 cup", "1/2 cup")
      const match = unit.trim().match(/^([\d\s./]+)\s+(.+)$/);
      if (match) {
        const parsedSize = evaluateFraction(match[1]);
        const parsedUnit = match[2].trim();
        if (parsedSize > 0 && parsedUnit) {
          amount = parsedSize;
          unit = parsedUnit;
        }
      }

      // Guard against numeric IDs (like "10205" or "90000") that sometimes populate the modifier field
      if (/^\d+$/.test(unit)) {
        if (
          portion.portionDescription &&
          !/^\d+$/.test(portion.portionDescription)
        ) {
          unit = portion.portionDescription;
          const descMatch = unit.trim().match(/^([\d\s./]+)\s+(.+)$/);
          if (descMatch) {
            const parsedSize = evaluateFraction(descMatch[1]);
            const parsedUnit = descMatch[2].trim();
            if (parsedSize > 0 && parsedUnit && !/^\d+$/.test(parsedUnit)) {
              amount = parsedSize;
              unit = parsedUnit;
            }
          }
        } else {
          unit = 'serving';
        }
      }

      addVariant(amount, unit, gramWeight / 100, false);
    }
  }

  const mappedVariants = Array.from(variantsMap.values());

  // Ensure exactly one default
  let defaultVariant = mappedVariants.find((v) => v.is_default);
  if (!defaultVariant && mappedVariants.length > 0) {
    defaultVariant = mappedVariants[0];
    defaultVariant.is_default = true;
  }

  return {
    name: food.description,
    brand: food.brandName || food.brandOwner || '',
    barcode: normalizeBarcode(food.gtinUpc),
    provider_external_id: String(food.fdcId),
    provider_type: 'usda',
    is_custom: false,
    has_core_nutrition: hasCoreNutritionPresent,
    has_calories: hasCaloriesPresent,
    default_variant: defaultVariant,
    variants: mappedVariants,
  };
}
export { searchUsdaFoods };
export { getUsdaFoodDetails };
export { attachUsdaPortions };
export { searchUsdaFoodsByBarcode };
export { mapUsdaBarcodeProduct };
export default {
  searchUsdaFoods,
  getUsdaFoodDetails,
  searchUsdaFoodsByBarcode,
  mapUsdaBarcodeProduct,
};
