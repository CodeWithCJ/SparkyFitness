import type { PoolClient } from 'pg';
import { normalizeSearchText } from '@workspace/shared';
import { toStoredTotalCarbs, type FoodProviderType } from '@workspace/shared';
import { getSystemClient } from '../../db/poolManager.js';
import { log } from '../../config/logging.js';
import {
  MAX_CATALOG_SEARCH_QUERY_CHARS,
  MAX_CATALOG_SEARCH_TERMS,
  MAX_CATALOG_SEARCH_TERM_CHARS,
  getCatalogEntryWithSource,
  searchCatalogWithSource,
} from '../../models/foodCatalogRepository.js';
import type {
  FoodCatalogItemRow,
  FoodCatalogSourceRow,
} from '../../models/foodCatalogRepository.js';
import {
  PARTIAL_SERVING_DATA,
  RANKING_NAMES,
  rankProviderMatches,
} from '../../utils/foodRanking.js';
import type { ProviderSearchResult } from '../../services/externalFoodSearchService.js';
import type { FoodProviderAdapter, ProviderCallContext } from './types.js';
import { buildPer100gFood, buildSearchSummaryFood } from './per100gMapper.js';
import type {
  MappedProviderFood,
  PortionMeasure,
  StandardNutrientField,
} from './per100gMapper.js';

/**
 * Adapter for the instance-wide mass-imported food catalogs
 * (system.food_catalog_sources / system.food_catalog_items, #3478). One
 * adapter instance serves one catalog source (the BLS first): search and
 * details are read from the catalog tables through the owner pool, never
 * from the publisher's site at request time.
 *
 * The JSONB shapes below are the contract the catalog import writes:
 * - item.names: `{ [language]: name }`
 * - item.nutrients: `{ [sourceNutrientCode]: value }`, per 100 g/ml as
 *   published (never scaled here)
 * - item.household_measures: `[{ description, grams }]`
 * - source.nutrient_dictionary: `{ [code]: { names: { [language]: name }, unit } }`
 * - source.column_mapping: `{ [standardField]: sourceNutrientCode }` with the
 *   standard fields of per100gMapper (calories, protein, ...)
 * Every parse is defensive: a malformed row is logged and skipped (search)
 * or answered with null (details) instead of throwing the whole request.
 */

type NutrientDictionaryEntry = {
  names: Record<string, string>;
  unit?: string;
};

const STANDARD_NUTRIENT_FIELDS: readonly StandardNutrientField[] = [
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
  'calcium',
  'iron',
  'vitamin_a',
  'vitamin_c',
  'caffeine_mg',
  'water_ml',
  'alcohol_g',
];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `{ [key]: string }` or null when the JSONB value is not a string map. */
function parseStringRecord(value: unknown): Record<string, string> | null {
  if (!isPlainRecord(value)) return null;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') out[key] = entry;
  }
  return out;
}

/** `{ [code]: number }` or null when the JSONB value is not a number map. */
function parseNumberRecord(value: unknown): Record<string, number> | null {
  if (!isPlainRecord(value)) return null;
  const out: Record<string, number> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'number' && Number.isFinite(entry)) out[key] = entry;
  }
  return out;
}

/**
 * The source's nutrient dictionary. Entries with an unusable shape are
 * dropped so one bad row cannot take the whole dictionary down.
 */
function parseNutrientDictionary(
  value: unknown
): Record<string, NutrientDictionaryEntry> {
  const out: Record<string, NutrientDictionaryEntry> = {};
  if (!isPlainRecord(value)) return out;
  for (const [code, entry] of Object.entries(value)) {
    if (!isPlainRecord(entry)) continue;
    const names = parseStringRecord(entry.names);
    if (!names || Object.keys(names).length === 0) continue;
    out[code] = {
      names,
      unit: typeof entry.unit === 'string' ? entry.unit : undefined,
    };
  }
  return out;
}

/** `[{ description, grams }]` portions; unusable entries are dropped. */
function parsePortions(value: unknown, language: string): PortionMeasure[] {
  if (!Array.isArray(value)) return [];
  const portions: PortionMeasure[] = [];
  for (const entry of value) {
    if (!isPlainRecord(entry)) continue;
    // A source with names in several languages stores `descriptions`; one
    // without stores a single `description`.
    const localized = parseStringRecord(entry.descriptions);
    const single =
      typeof entry.description === 'string' ? entry.description : '';
    const description = (
      (localized && pickLocalizedName(localized, language)) ||
      single
    ).trim();
    const grams = typeof entry.grams === 'number' ? entry.grams : NaN;
    if (!description || !Number.isFinite(grams) || grams <= 0) continue;
    portions.push({ description, grams });
  }
  return portions;
}

/** Requested language ('nb-NO', then plain 'nb'), then 'en', then 'de', then the first available key.
 *  English before German matches the live providers (e.g. Open Food Facts
 *  falls back to product_name_en), so third-language users get English. */
function pickLocalizedName(
  names: Record<string, string>,
  language: string
): string | null {
  for (const lang of [language, language.split('-')[0], 'en', 'de']) {
    const name = names[lang];
    if (name) return name;
  }
  const firstKey = Object.keys(names)[0];
  return firstKey ? names[firstKey] : null;
}

/** '100ml' bases serve in ml, everything else in g. */
function servingUnitForBasis(basis: string): string {
  return basis.toLowerCase().includes('ml') ? 'ml' : 'g';
}

/** standard field -> source code, as the import stored it. */
function parseColumnMapping(value: unknown): Record<string, string> {
  return parseStringRecord(value) ?? {};
}

/** source code -> standard field (the column mapping inverted). */
function invertColumnMapping(
  columnMapping: Record<string, string>
): Record<string, string> {
  const inverted: Record<string, string> = {};
  for (const [standardField, sourceCode] of Object.entries(columnMapping)) {
    if (!inverted[sourceCode]) inverted[sourceCode] = standardField;
  }
  return inverted;
}

/** The standard per-100g fields the source's column mapping can fill. */
function extractPer100g(
  nutrients: Record<string, number>,
  columnMapping: Record<string, string>
): Partial<Record<StandardNutrientField, number>> {
  const per100g: Partial<Record<StandardNutrientField, number>> = {};
  for (const field of STANDARD_NUTRIENT_FIELDS) {
    const sourceCode = columnMapping[field];
    if (!sourceCode) continue;
    const value = nutrients[sourceCode];
    if (typeof value === 'number') per100g[field] = value;
  }
  return per100g;
}

export interface CatalogAdapterOptions {
  /**
   * The source reports available carbohydrate (fibre not included), as
   * European composition tables do. Foods are stored as total carbohydrate
   * (#1835), so fibre is added back and the net carbs preference subtracts it
   * once, not twice.
   */
  carbsExcludeFiber?: boolean;
}

/** extractPer100g in the app's stored convention for carbohydrate. */
function extractStoredPer100g(
  nutrients: Record<string, number>,
  columnMapping: Record<string, string>,
  options: CatalogAdapterOptions
): Partial<Record<StandardNutrientField, number>> {
  const per100g = extractPer100g(nutrients, columnMapping);
  if (options.carbsExcludeFiber && per100g.carbs !== undefined) {
    per100g.carbs = toStoredTotalCarbs(
      per100g.carbs,
      per100g.dietary_fiber,
      'net'
    );
  }
  return per100g;
}

function emptyResult(page: number, pageSize: number): ProviderSearchResult {
  return {
    foods: [],
    pagination: { page, pageSize, totalCount: 0, hasMore: false },
  };
}

async function withSystemClient<T>(
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getSystemClient();
  try {
    return await work(client);
  } finally {
    client.release();
  }
}

function mapSearchItem(
  item: FoodCatalogItemRow,
  source: FoodCatalogSourceRow,
  ctx: ProviderCallContext,
  providerType: FoodProviderType,
  sourceKey: string,
  options: CatalogAdapterOptions
): MappedProviderFood | null {
  const names = parseStringRecord(item.names);
  const name = names ? pickLocalizedName(names, ctx.language) : null;
  if (!name) {
    log(
      'warn',
      `Food catalog (${sourceKey}): item ${item.external_id} has no usable name; skipped`
    );
    return null;
  }
  const nutrients = parseNumberRecord(item.nutrients);
  if (!nutrients) {
    log(
      'warn',
      `Food catalog (${sourceKey}): item ${item.external_id} has malformed nutrients JSONB; skipped`
    );
    return null;
  }
  const per100g = extractStoredPer100g(
    nutrients,
    parseColumnMapping(source.column_mapping),
    options
  );
  const food = buildSearchSummaryFood({
    providerType,
    externalId: item.external_id,
    name,
    calories: per100g.calories ?? null,
    protein: per100g.protein ?? null,
    carbs: per100g.carbs ?? null,
    fat: per100g.fat ?? null,
    serving_size: 100,
    serving_unit: servingUnitForBasis(item.basis),
  });
  // Search matches every language's name, so ranking must too: a German
  // profile searching "oat" would otherwise rank "Salami Kroatische Art"
  // above "Hafer Flocken" (English: "Oat flakes").
  const otherNames = Object.values(names ?? {}).filter(
    (other) => other && other !== name
  );
  if (otherNames.length > 0) food[RANKING_NAMES] = otherNames;
  return food;
}

function mapDetailsItem(
  item: FoodCatalogItemRow,
  source: FoodCatalogSourceRow,
  ctx: ProviderCallContext,
  providerType: FoodProviderType,
  sourceKey: string,
  options: CatalogAdapterOptions
): MappedProviderFood | null {
  const names = parseStringRecord(item.names);
  const name = names ? pickLocalizedName(names, ctx.language) : null;
  if (!name) {
    log(
      'warn',
      `Food catalog (${sourceKey}): item ${item.external_id} has no usable name; no details`
    );
    return null;
  }
  const nutrients = parseNumberRecord(item.nutrients);
  if (!nutrients) {
    log(
      'warn',
      `Food catalog (${sourceKey}): item ${item.external_id} has malformed nutrients JSONB; no details`
    );
    return null;
  }

  const dictionary = parseNutrientDictionary(source.nutrient_dictionary);
  const columnMapping = parseColumnMapping(source.column_mapping);
  const standardBySourceCode = invertColumnMapping(columnMapping);

  // The label a nutrient shows under: its localized dictionary name, else its
  // code. The label is the key of the value, unit and standard-field maps, so
  // every nutrient needs its own final key, or a later nutrient would
  // overwrite an earlier one and its metadata would be mixed up. The import
  // accepts any component labels, so two codes can share one, and a label can
  // even look like a generated key ("Energy (ENERCC)"). Allocation is
  // deterministic over the dictionary and the item's codes: a label held by
  // one code stays as is; codes sharing a label get "<label> (<code>)", with a
  // numeric suffix if even that is taken by a literal label.
  const labelOf = (code: string): string => {
    const entry = dictionary[code];
    return entry
      ? (pickLocalizedName(entry.names, ctx.language) ?? code)
      : code;
  };
  const allCodes = [
    ...new Set([...Object.keys(dictionary), ...Object.keys(nutrients)]),
  ].sort();
  const codesPerLabel = new Map<string, number>();
  for (const code of allCodes) {
    const label = labelOf(code);
    codesPerLabel.set(label, (codesPerLabel.get(label) ?? 0) + 1);
  }
  const keyByCode = new Map<string, string>();
  const usedKeys = new Set<string>();
  for (const code of allCodes) {
    const label = labelOf(code);
    if (codesPerLabel.get(label) === 1) {
      keyByCode.set(code, label);
      usedKeys.add(label);
    }
  }
  for (const code of allCodes) {
    if (keyByCode.has(code)) continue;
    const base = `${labelOf(code)} (${code})`;
    let key = base;
    for (let suffix = 2; usedKeys.has(key); suffix++) {
      key = `${base} #${suffix}`;
    }
    keyByCode.set(code, key);
    usedKeys.add(key);
  }
  const keyOf = (code: string): string => keyByCode.get(code) ?? code;

  const providerNutrients: Record<string, number> = {};
  const providerNutrientUnits: Record<string, string> = {};
  const providerNutrientStandard: Record<string, string> = {};
  for (const [code, value] of Object.entries(nutrients)) {
    const nutrientKey = keyOf(code);
    providerNutrients[nutrientKey] = value;
    const unit = dictionary[code]?.unit;
    if (unit) providerNutrientUnits[nutrientKey] = unit;
    const standardField = standardBySourceCode[code];
    if (standardField) providerNutrientStandard[nutrientKey] = standardField;
  }

  return buildPer100gFood({
    providerType,
    externalId: item.external_id,
    name,
    per100g: extractStoredPer100g(nutrients, columnMapping, options),
    providerNutrients,
    providerNutrientUnits,
    providerNutrientStandard,
    portions: parsePortions(item.household_measures, ctx.language),
    isLiquid: servingUnitForBasis(item.basis) === 'ml',
  });
}

export function createCatalogAdapter(
  sourceKey: FoodProviderType,
  options: CatalogAdapterOptions = {}
): FoodProviderAdapter {
  const providerType = sourceKey;

  return {
    async search(
      ctx: ProviderCallContext,
      query: string,
      page: number,
      pageSize: number
    ): Promise<ProviderSearchResult> {
      // The query is the caller's, so its size is bounded before anything is
      // built from it: only the first characters, the first few words and a
      // fixed length per word reach the statement (limits in
      // models/foodCatalogRepository.ts).
      const normalizedQuery = normalizeSearchText(query)
        .slice(0, MAX_CATALOG_SEARCH_QUERY_CHARS)
        .trim();
      // Mirror the local library search (buildSqlSearch): split into terms and
      // strip edge punctuation per term, so "Hafer," or any word order still
      // matches. Inner punctuation is kept, same as the local search.
      const terms = normalizedQuery
        .split(/\s+/)
        .map((term) =>
          term
            .slice(0, MAX_CATALOG_SEARCH_TERM_CHARS)
            .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')
        )
        .filter((term) => term.length > 0)
        .slice(0, MAX_CATALOG_SEARCH_TERMS);
      if (terms.length === 0) {
        return emptyResult(page, pageSize);
      }
      return withSystemClient(async (client) => {
        // One JOINed statement reads the live source and its candidate items
        // in a single snapshot, so a release switch cannot commit between
        // the two reads. Null when the source is missing or has no
        // live release. Rows come pre-ordered by relevance in SQL (see
        // searchCatalogWithSource). The first `rankWindow` rows are re-ranked
        // in JS; rows past it (only fetched for deep pages) follow in SQL
        // order. The window size does not depend on the page, so every page
        // sees the same order: no food repeats or goes missing across pages,
        // and every match is reachable.
        const rankWindow = Math.max(pageSize * 10, 200);
        const start = (page - 1) * pageSize;
        const fetchLimit = Math.max(rankWindow, start + pageSize);
        const joined = await searchCatalogWithSource(
          client,
          sourceKey,
          terms,
          normalizedQuery,
          fetchLimit
        );
        if (!joined) {
          return emptyResult(page, pageSize);
        }
        const { source, items, totalMatches } = joined;
        const toFoods = (rows: FoodCatalogItemRow[]) =>
          rows
            .map((item) =>
              mapSearchItem(item, source, ctx, providerType, sourceKey, options)
            )
            .filter((food): food is MappedProviderFood => food !== null);
        // Rank the FULL window before slicing the page, so page 1 gets the
        // best matches of the whole window, not just of its slice. The
        // ranker reads name, brand and the other-language names only, so
        // each food goes in wrapped in exactly that shape
        // (MappedProviderFood itself has no index signature and cannot be
        // passed directly).
        const ranked = rankProviderMatches(
          toFoods(items.slice(0, rankWindow)).map((food) => ({
            food,
            name: food.name,
            brand: food.brand,
            [RANKING_NAMES]: food[RANKING_NAMES],
          })),
          query
        ).map((entry) => entry.food);
        const ordered = ranked.concat(toFoods(items.slice(rankWindow)));
        // Ranking needs only names, so the full nutrient set is built for the
        // returned page alone. Without it the clients would show fibre, sugar
        // and custom nutrients as zero until a food is picked.
        const itemsById = new Map(
          items.map((item) => [item.external_id, item])
        );
        const foods = ordered.slice(start, start + pageSize).map((summary) => {
          const item = itemsById.get(summary.provider_external_id);
          const full = item
            ? mapDetailsItem(
                item,
                source,
                ctx,
                providerType,
                sourceKey,
                options
              )
            : null;
          if (!full) return summary;
          // Missing core values are zeros in the serving, so the item stays
          // marked partial and the assistant must verify it before quoting it.
          if (!full.has_core_nutrition) full[PARTIAL_SERVING_DATA] = true;
          if (summary[RANKING_NAMES]) {
            full[RANKING_NAMES] = summary[RANKING_NAMES];
          }
          return full;
        });
        return {
          foods,
          pagination: {
            page,
            pageSize,
            // True match count from the SQL window function.
            totalCount: totalMatches,
            hasMore: foods.length > 0 && start + pageSize < totalMatches,
          },
        };
      });
    },

    async getDetails(
      ctx: ProviderCallContext,
      externalId: string,
      opts?: { requireNutrition?: boolean }
    ): Promise<unknown | null> {
      return withSystemClient(async (client) => {
        // One JOINed statement: the source and the item come from a single
        // snapshot (null when the source is not live or the id is unknown).
        const joined = await getCatalogEntryWithSource(
          client,
          sourceKey,
          externalId
        );
        if (!joined) {
          return null;
        }
        const food = mapDetailsItem(
          joined.item,
          joined.source,
          ctx,
          providerType,
          sourceKey,
          options
        );
        if (!food) {
          return null;
        }
        if (opts?.requireNutrition && !food.has_core_nutrition) {
          return null;
        }
        return food;
      });
    },
  };
}
