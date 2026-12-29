import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import { PARTIAL_SERVING_DATA } from '../utils/foodRanking.js';

vi.mock('../db/poolManager.js', () => ({
  getSystemClient: vi.fn(),
}));

vi.mock('../models/foodCatalogRepository.js', async (importOriginal) => ({
  // The search limits are real constants the adapter applies; only the
  // database reads are replaced.
  ...(await importOriginal<
    typeof import('../models/foodCatalogRepository.js')
  >()),
  searchCatalogWithSource: vi.fn(),
  getCatalogEntryWithSource: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({
  log: vi.fn(),
}));

import { getSystemClient } from '../db/poolManager.js';
import {
  getCatalogEntryWithSource,
  searchCatalogWithSource,
} from '../models/foodCatalogRepository.js';
import type {
  FoodCatalogItemRow,
  FoodCatalogSourceRow,
} from '../models/foodCatalogRepository.js';
import { log } from '../config/logging.js';
import { createCatalogAdapter } from '../integrations/foodProviders/catalogAdapter.js';
import type { ProviderCallContext } from '../integrations/foodProviders/types.js';
import type { MappedProviderFood } from '../integrations/foodProviders/per100gMapper.js';

const adapter = createCatalogAdapter('bls');

const mockClient = { release: vi.fn() };

function ctx(language: string): ProviderCallContext {
  return {
    userId: 'user-1',
    credentialUserId: 'user-1',
    credentials: {},
    language,
    autoScale: true,
  };
}

function sourceRow(
  overrides: Partial<FoodCatalogSourceRow> = {}
): FoodCatalogSourceRow {
  return {
    source_key: 'bls',
    display_name: 'German Nutrient Database (BLS)',
    version: '3.02',
    languages: ['de'],
    nutrient_dictionary: {
      ENERC: { names: { de: 'Energie', en: 'Energy' }, unit: 'kcal' },
      PROT: { names: { de: 'Eiweiß', en: 'Protein' }, unit: 'g' },
      FAT: { names: { de: 'Fett', en: 'Fat' }, unit: 'g' },
      CHO: {
        names: { de: 'Kohlenhydrate', en: 'Carbohydrates' },
        unit: 'g',
      },
    },
    column_mapping: {
      calories: 'ENERC',
      protein: 'PROT',
      fat: 'FAT',
      carbs: 'CHO',
    },
    release_meta: {},
    created_at: new Date('2026-12-18T00:00:00Z'),
    updated_at: new Date('2026-12-18T00:00:00Z'),
    ...overrides,
  };
}

function itemRow(
  overrides: Partial<FoodCatalogItemRow> = {}
): FoodCatalogItemRow {
  return {
    source_key: 'bls',
    external_id: 'X123',
    release_version: '3.02',
    names: { de: 'Haferflocken' },
    search_text: 'haferflocken',
    nutrients: { ENERC: 372, PROT: 13.5, FAT: 7.2, CHO: 58.7 },
    basis: '100g',
    household_measures: [{ description: 'Portion', grams: 40 }],
    group_code: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSystemClient).mockResolvedValue(
    mockClient as unknown as PoolClient
  );
});

describe('catalogAdapter search', () => {
  it('bounds a caller-supplied query before it becomes SQL', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue(null);
    const searchedWith = () =>
      vi.mocked(searchCatalogWithSource).mock.calls.at(-1) as unknown as [
        unknown,
        unknown,
        string[],
        string,
      ];

    // Thousands of short words: one request must not choose how many clauses
    // and bind parameters the statement has.
    await adapter.search(ctx('en'), 'oat '.repeat(5000), 1, 20);
    expect(searchedWith()[2]).toHaveLength(8);
    expect(searchedWith()[3].length).toBeLessThanOrEqual(200);

    // One enormous word is cut as well.
    await adapter.search(ctx('en'), 'x'.repeat(5000), 1, 20);
    expect(searchedWith()[2]).toHaveLength(1);
    expect(searchedWith()[2][0].length).toBeLessThanOrEqual(64);
    expect(searchedWith()[3].length).toBeLessThanOrEqual(200);
  });

  it('keeps an ordinary multi-word query whole', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue(null);

    await adapter.search(ctx('en'), 'Hafer Flocken Bio, ganz', 1, 20);

    const [, , terms] = vi.mocked(searchCatalogWithSource).mock
      .calls[0] as unknown as [unknown, unknown, string[]];
    expect(terms).toEqual(['hafer', 'flocken', 'bio', 'ganz']);
  });

  it('returns an empty result when the source is not live (missing or without a release)', async () => {
    // The joined read answers null for both cases (the SQL filters on
    // s.version IS NOT NULL).
    vi.mocked(searchCatalogWithSource).mockResolvedValue(null);

    const result = await adapter.search(ctx('en'), 'hafer', 1, 20);

    expect(result.foods).toEqual([]);
    expect(result.pagination).toEqual({
      page: 1,
      pageSize: 20,
      totalCount: 0,
      hasMore: false,
    });
  });

  it('returns an empty result for a blank query without hitting the database', async () => {
    const result = await adapter.search(ctx('en'), '   ', 1, 20);

    expect(result.foods).toEqual([]);
    expect(getSystemClient).not.toHaveBeenCalled();
  });

  it('normalizes the query and over-fetches candidates in one joined read', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow()],
      totalMatches: 1,
    });

    await adapter.search(ctx('en'), 'Haferflocken', 1, 20);

    expect(searchCatalogWithSource).toHaveBeenCalledWith(
      mockClient,
      'bls',
      ['haferflocken'],
      'haferflocken',
      200
    );
  });

  it('strips edge punctuation per term and matches terms in any order', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow()],
      totalMatches: 1,
    });

    await adapter.search(ctx('en'), '  „Grütze“, (Hafer)!  ', 1, 20);

    // Mirrors buildSqlSearch: terms split on whitespace, edge punctuation
    // stripped per term, inner punctuation kept; the full normalized query is
    // passed alongside for exact-match ranking. normalizeSearchText folds
    // ü -> u, so "Grütze" normalizes to "grutze".
    expect(searchCatalogWithSource).toHaveBeenCalledWith(
      mockClient,
      'bls',
      ['grutze', 'hafer'],
      '„grutze“, (hafer)!',
      200
    );
  });

  it('returns an empty result when the query is only punctuation', async () => {
    const result = await adapter.search(ctx('en'), '!!! ,', 1, 20);

    expect(result.foods).toEqual([]);
    expect(searchCatalogWithSource).not.toHaveBeenCalled();
  });

  it('maps provider_external_id, provider_type and the basis serving', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow({ basis: '100ml' })],
      totalMatches: 1,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods).toHaveLength(1);
    expect(foods[0].provider_external_id).toBe('X123');
    expect(foods[0].provider_type).toBe('bls');
    expect(foods[0].default_variant.serving_size).toBe(100);
    expect(foods[0].default_variant.serving_unit).toBe('ml');
    expect(foods[0].default_variant.calories).toBe(372);
    expect(foods[0].default_variant.protein).toBe(13.5);
    expect(result.pagination.totalCount).toBe(1);
    expect(result.pagination.hasMore).toBe(false);
  });

  it('falls back to German when the requested language is missing', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow({ names: { de: 'Haferflocken' } })],
      totalMatches: 1,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods[0].name).toBe('Haferflocken');
  });

  it('falls back to English for third-language users when both de and en exist', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow({ names: { de: 'Haferflocken', en: 'Oat flakes' } })],
      totalMatches: 1,
    });

    const result = await adapter.search(ctx('fr'), 'hafer', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods[0].name).toBe('Oat flakes');
  });

  it('falls back to the first available name key when de and en are missing', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow({ names: { fr: 'Flocons d’avoine' } })],
      totalMatches: 1,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods[0].name).toBe('Flocons d’avoine');
  });

  it('skips an item with malformed nutrients JSONB without throwing', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [
        itemRow({ nutrients: 'not-a-number-map' }),
        itemRow({ external_id: 'X999', names: { de: 'Dinkel' } }),
      ],
      totalMatches: 2,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods).toHaveLength(1);
    expect(foods[0].provider_external_id).toBe('X999');
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('malformed nutrients')
    );
  });

  it('slices the ranked candidate window into the requested page', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [
        itemRow({ external_id: 'A1' }),
        itemRow({ external_id: 'A2' }),
        itemRow({ external_id: 'A3' }),
      ],
      totalMatches: 3,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 2, 2);
    const foods = result.foods as MappedProviderFood[];

    expect(foods.map((f) => f.provider_external_id)).toEqual(['A3']);
    expect(result.pagination).toEqual({
      page: 2,
      pageSize: 2,
      totalCount: 3,
      hasMore: false,
    });
  });

  it('returns an empty page with hasMore false beyond the candidate window', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [
        itemRow({ external_id: 'A1' }),
        itemRow({ external_id: 'A2' }),
        itemRow({ external_id: 'A3' }),
      ],
      totalMatches: 3,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 5, 2);

    expect(result.foods).toEqual([]);
    expect(result.pagination).toEqual({
      page: 5,
      pageSize: 2,
      totalCount: 3,
      hasMore: false,
    });
  });

  it('ranks the full candidate window before slicing, so a better match late in the window lands on page 1', async () => {
    // All items match the query word, but 'Hafer' is an exact first-segment
    // match and outranks the 'Haferflocken' prefix matches. Unranked, page 1
    // would be [A1, A2]; ranked, the exact match A3 comes first.
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [
        itemRow({ external_id: 'A1', names: { de: 'Haferflocken' } }),
        itemRow({ external_id: 'A2', names: { de: 'Haferflocken, fein' } }),
        itemRow({ external_id: 'A3', names: { de: 'Hafer' } }),
      ],
      totalMatches: 3,
    });

    const result = await adapter.search(ctx('en'), 'hafer', 1, 2);
    const foods = result.foods as MappedProviderFood[];

    expect(foods.map((f) => f.provider_external_id)).toEqual(['A3', 'A1']);
    expect(result.pagination.totalCount).toBe(3);
  });

  it('ranks by every language name, so a German profile searching an English word gets the real matches first', async () => {
    // SQL matched both languages and pre-ranked "Oat flakes" first; the
    // display name is German, and only "Kroatische" contains "oat".
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [
        itemRow({
          external_id: 'S1',
          names: { de: 'Salami Kroatische Art', en: 'Salami Croatian-type' },
        }),
        itemRow({
          external_id: 'H1',
          names: { de: 'Hafer Flocken', en: 'Oat flakes' },
        }),
      ],
      totalMatches: 2,
    });

    const result = await adapter.search(ctx('de'), 'oat', 1, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(foods.map((f) => f.provider_external_id)).toEqual(['H1', 'S1']);
    expect(foods[0].name).toBe('Hafer Flocken');
    // The other names are for ranking only and never reach the response.
    expect(JSON.stringify(foods)).not.toContain('Oat flakes');
  });

  it('reports the true match count from SQL, not the candidate window size', async () => {
    // The SQL window function counts all matches before LIMIT; the adapter
    // must report that count rather than the number of candidates it received.
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: [itemRow({ external_id: 'A1' }), itemRow({ external_id: 'A2' })],
      totalMatches: 261,
    });

    const result = await adapter.search(ctx('en'), 'milch', 1, 2);

    expect(result.pagination.totalCount).toBe(261);
    expect(result.pagination.hasMore).toBe(true);
  });

  it('serves matches past the ranked window in SQL order, so every match is reachable', async () => {
    // 261 matches, page size 20: the first 200 rows are the ranked window;
    // page 11 starts at row 200 and needs rows the window does not hold.
    const rows = Array.from({ length: 220 }, (_, i) =>
      itemRow({
        external_id: `M${i}`,
        names: { de: i === 210 ? 'Milch' : `Magermilch ${i}` },
      })
    );
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: rows,
      totalMatches: 261,
    });

    const result = await adapter.search(ctx('en'), 'milch', 11, 20);
    const foods = result.foods as MappedProviderFood[];

    expect(searchCatalogWithSource).toHaveBeenCalledWith(
      mockClient,
      'bls',
      ['milch'],
      'milch',
      220
    );
    // Rows past the window are not re-ranked: the exact match 'Milch' at row
    // 210 stays in place instead of jumping into a page already served.
    expect(foods.map((f) => f.provider_external_id)).toEqual(
      rows.slice(200, 220).map((row) => row.external_id)
    );
    expect(result.pagination).toEqual({
      page: 11,
      pageSize: 20,
      totalCount: 261,
      hasMore: true,
    });
  });

  it('reports no more pages once the last match is served', async () => {
    const rows = Array.from({ length: 261 }, (_, i) =>
      itemRow({ external_id: `M${i}`, names: { de: `Milch ${i}` } })
    );
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source: sourceRow(),
      items: rows,
      totalMatches: 261,
    });

    const result = await adapter.search(ctx('en'), 'milch', 14, 20);

    expect((result.foods as MappedProviderFood[]).length).toBe(1);
    expect(result.pagination.hasMore).toBe(false);
  });
});

describe('catalogAdapter getDetails', () => {
  it('returns null when the source is not live or the id is unknown', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue(null);
    await expect(adapter.getDetails(ctx('en'), 'X123')).resolves.toBeNull();
    expect(getCatalogEntryWithSource).toHaveBeenCalledWith(
      mockClient,
      'bls',
      'X123'
    );
  });

  it('returns the full nutrient set with units and standard codes', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow(),
    });

    const food = (await adapter.getDetails(
      ctx('en'),
      'X123'
    )) as MappedProviderFood;

    expect(food).not.toBeNull();
    expect(food.provider_external_id).toBe('X123');
    expect(food.provider_type).toBe('bls');
    expect(food.name).toBe('Haferflocken');

    const variant = food.default_variant;
    expect(variant.serving_size).toBe(100);
    expect(variant.serving_unit).toBe('g');
    expect(variant.calories).toBe(372);
    expect(variant.protein).toBe(13.5);
    expect(variant.carbs).toBe(58.7);
    expect(variant.fat).toBe(7.2);

    expect(variant.provider_nutrients).toEqual({
      Energy: 372,
      Protein: 13.5,
      Fat: 7.2,
      Carbohydrates: 58.7,
    });
    expect(variant.provider_nutrient_units).toEqual({
      Energy: 'kcal',
      Protein: 'g',
      Fat: 'g',
      Carbohydrates: 'g',
    });
    expect(variant.provider_nutrient_standard).toEqual({
      Energy: 'calories',
      Protein: 'protein',
      Fat: 'fat',
      Carbohydrates: 'carbs',
    });
  });

  it('keeps every nutrient when two codes share a label, disambiguating them by code', async () => {
    // ENERCC and ENERCJ both read "Energy" in English: without a code suffix
    // the later value would overwrite the earlier one.
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow({
        nutrient_dictionary: {
          ENERCC: { names: { en: 'Energy' }, unit: 'kcal' },
          ENERCJ: { names: { en: 'Energy' }, unit: 'kJ' },
          PROT: { names: { en: 'Protein' }, unit: 'g' },
        },
        column_mapping: { calories: 'ENERCC', protein: 'PROT' },
      }),
      item: itemRow({ nutrients: { ENERCC: 372, ENERCJ: 1556, PROT: 13.5 } }),
    });

    const food = (await adapter.getDetails(
      ctx('en'),
      'X123'
    )) as MappedProviderFood;
    const variant = food.default_variant;

    // The colliding labels carry their code; the unique one stays as is.
    expect(variant.provider_nutrients).toEqual({
      'Energy (ENERCC)': 372,
      'Energy (ENERCJ)': 1556,
      Protein: 13.5,
    });
    // Value, unit and standard-field metadata use the same key.
    expect(variant.provider_nutrient_units).toEqual({
      'Energy (ENERCC)': 'kcal',
      'Energy (ENERCJ)': 'kJ',
      Protein: 'g',
    });
    expect(variant.provider_nutrient_standard).toEqual({
      'Energy (ENERCC)': 'calories',
      Protein: 'protein',
    });
  });

  it('never gives two nutrients one key, even when a literal label looks like a generated one', async () => {
    // ENERCC and ENERCJ share "Energy"; PROT is literally named
    // "Energy (ENERCC)", which is what ENERCC would be called.
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow({
        nutrient_dictionary: {
          ENERCC: { names: { en: 'Energy' }, unit: 'kcal' },
          ENERCJ: { names: { en: 'Energy' }, unit: 'kJ' },
          PROT: { names: { en: 'Energy (ENERCC)' }, unit: 'g' },
        },
        column_mapping: { calories: 'ENERCC', protein: 'PROT' },
      }),
      item: itemRow({ nutrients: { ENERCC: 372, ENERCJ: 1556, PROT: 13.5 } }),
    });

    const variant = (
      (await adapter.getDetails(ctx('en'), 'X123')) as MappedProviderFood
    ).default_variant;

    // Three nutrients, three keys; the literal label keeps its name.
    expect(variant.provider_nutrients).toEqual({
      'Energy (ENERCC)': 13.5,
      'Energy (ENERCC) #2': 372,
      'Energy (ENERCJ)': 1556,
    });
    expect(variant.provider_nutrient_units).toEqual({
      'Energy (ENERCC)': 'g',
      'Energy (ENERCC) #2': 'kcal',
      'Energy (ENERCJ)': 'kJ',
    });
    // Each standard field stays with its own nutrient.
    expect(variant.provider_nutrient_standard).toEqual({
      'Energy (ENERCC)': 'protein',
      'Energy (ENERCC) #2': 'calories',
    });
  });

  it('keys provider nutrients by the German names when German is requested', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow(),
    });

    const food = (await adapter.getDetails(
      ctx('de'),
      'X123'
    )) as MappedProviderFood;

    expect(food.default_variant.provider_nutrients).toEqual({
      Energie: 372,
      Eiweiß: 13.5,
      Fett: 7.2,
      Kohlenhydrate: 58.7,
    });
  });

  it('adds household measures as portion variants', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow(),
    });

    const food = (await adapter.getDetails(
      ctx('en'),
      'X123'
    )) as MappedProviderFood;

    expect(food.variants).toHaveLength(2);
    const portion = food.variants[1];
    expect(portion.is_default).toBe(false);
    expect(portion.serving_unit).toContain('Portion');
    // 40 g portion: values scaled by the mapper, per-100g values untouched.
    expect(portion.calories).toBe(Math.round(372 * 0.4));
    expect(food.default_variant.calories).toBe(372);
  });

  it('names portions in the requested language, else English', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow({
        household_measures: [
          {
            descriptions: { fi: 'desilitra', en: 'decilitre' },
            grams: 35,
          },
        ],
      }),
    });
    const portionFor = async (language: string) =>
      ((await adapter.getDetails(ctx(language), 'X123')) as MappedProviderFood)
        .variants[1].serving_unit;

    await expect(portionFor('fi')).resolves.toBe('desilitra (35 g)');
    await expect(portionFor('sv')).resolves.toBe('decilitre (35 g)');
  });

  it("matches a regional app language ('nb-NO') to the source's 'nb' names", async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow({
        names: { nb: 'Brunost', en: 'Brown cheese' },
        household_measures: [
          { descriptions: { nb: 'skive', en: 'slice' }, grams: 10 },
        ],
      }),
    });

    const food = (await adapter.getDetails(
      ctx('nb-NO'),
      'X123'
    )) as MappedProviderFood;
    expect(food.name).toBe('Brunost');
    expect(food.variants[1].serving_unit).toBe('skive (10 g)');
  });

  it('returns null without throwing on malformed nutrients JSONB', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow({ nutrients: 'not-a-number-map' }),
    });

    await expect(adapter.getDetails(ctx('en'), 'X123')).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('malformed nutrients')
    );
  });

  it('returns null without throwing on malformed names JSONB', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow(),
      item: itemRow({ names: 42 }),
    });

    await expect(adapter.getDetails(ctx('en'), 'X123')).resolves.toBeNull();
  });

  it('honours requireNutrition when the item has no core macros', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({
      source: sourceRow({ column_mapping: {} }),
      item: itemRow(),
    });

    await expect(
      adapter.getDetails(ctx('en'), 'X123', { requireNutrition: true })
    ).resolves.toBeNull();
    // Without the requirement the same item still answers with its nutrients.
    const food = (await adapter.getDetails(
      ctx('en'),
      'X123'
    )) as MappedProviderFood;
    expect(food.default_variant.provider_nutrients).toEqual({
      Energy: 372,
      Protein: 13.5,
      Fat: 7.2,
      Carbohydrates: 58.7,
    });
  });
});

describe('catalogAdapter carbohydrate basis and search nutrients', () => {
  const source = sourceRow({
    column_mapping: {
      calories: 'ENERC',
      protein: 'PROT',
      fat: 'FAT',
      carbs: 'CHO',
      dietary_fiber: 'FIBT',
      sugars: 'SUGAR',
    },
  });
  const item = itemRow({
    nutrients: {
      ENERC: 76,
      PROT: 2,
      FAT: 0.1,
      CHO: 15.8,
      FIBT: 2.1,
      SUGAR: 0.65,
    },
    household_measures: [],
  });
  const net = createCatalogAdapter('bls', { carbsExcludeFiber: true });

  it('stores available carbohydrate as total carbohydrate', async () => {
    vi.mocked(getCatalogEntryWithSource).mockResolvedValue({ source, item });

    const food = (await net.getDetails(
      ctx('de'),
      'X123'
    )) as MappedProviderFood;

    expect(food.default_variant.carbs).toBe(17.9);
    expect(food.default_variant.dietary_fiber).toBe(2.1);
  });

  it('keeps a result without core nutrition marked partial', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source,
      items: [itemRow({ nutrients: { ENERC: 76, FIBT: 2.1 } })],
      totalMatches: 1,
    });

    const result = await net.search(ctx('de'), 'hafer', 1, 20);
    const [food] = result.foods as MappedProviderFood[];

    expect(food?.[PARTIAL_SERVING_DATA]).toBe(true);
  });

  it('returns fibre and sugars with search results, not only macros', async () => {
    vi.mocked(searchCatalogWithSource).mockResolvedValue({
      source,
      items: [item],
      totalMatches: 1,
    });

    const result = await net.search(ctx('de'), 'hafer', 1, 20);
    const [food] = result.foods as MappedProviderFood[];

    expect(food?.default_variant).toMatchObject({
      carbs: 17.9,
      dietary_fiber: 2.1,
      sugars: 0.7,
    });
  });
});
