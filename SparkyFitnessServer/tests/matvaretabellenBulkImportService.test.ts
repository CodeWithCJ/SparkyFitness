import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
  getSystemClient: vi.fn(),
}));

const bulkImport = vi.hoisted(() => ({
  client: undefined as unknown,
  save: vi.fn(),
  finish: vi.fn(async () => {}),
}));
const beginBulkImportMock = vi.hoisted(() => vi.fn());
vi.mock('../services/bulkImports.js', () => ({
  beginBulkImport: beginBulkImportMock,
  readBulkImport: vi.fn(),
  failAbandonedBulkImports: vi.fn(),
  bulkImportLockKey: (kind: string, userId: string, lockScope?: string) =>
    `bulk-import:${kind}:${lockScope ?? userId}`,
}));

const fetchMock = vi.hoisted(() => vi.fn());
vi.mock('../utils/outboundUrlPolicy.js', () => ({
  createGuardedFetch: () => fetchMock,
  PUBLIC_ONLY_AI_NETWORK_POLICY: {},
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  MATVARETABELLEN_API_URL,
  startMatvaretabellenImport,
} from '../services/matvaretabellenBulkImportService.js';

const SITE = 'https://www.matvaretabellen.no';
const CODES = [
  'Protein',
  'Karbo',
  'Fett',
  'Mettet',
  'Flerum',
  'Enumet',
  'Trans',
  'Kolest',
  'Na',
  'K',
  'Fiber',
  'Mono+Di',
  'Ca',
  'Fe',
  'Vit A',
  'Vit C',
  'Vann',
  'Alko',
];

const nutrientsTable = (language: string, codes: string[]) => ({
  nutrients: codes.map((nutrientId) => ({
    nutrientId,
    name: `${nutrientId} ${language}`,
    unit: nutrientId === 'Vit A' ? 'RAE' : 'g',
  })),
  locale: language,
});

const portion = (id: string, portionName: string, quantity: number) => ({
  id,
  portionName,
  portionUnit: '',
  quantity,
  unit: 'g',
});

/** A table in the publisher's layout: one described food plus filler. */
function foodsTable(language: 'nb' | 'en', count: number) {
  const slice = portion('skive', language === 'nb' ? 'skive' : 'slice', 10);
  const decilitre = portion(
    'dl',
    language === 'nb' ? 'desiliter' : 'decilitre',
    40
  );
  return {
    foods: [
      {
        foodId: '01.001',
        foodName: language === 'nb' ? 'Brunost, fløte' : 'Brown cheese',
        foodGroupId: '1.4',
        searchKeywords: language === 'nb' ? ['mysost'] : ['whey cheese'],
        calories: { quantity: 436, unit: 'kcal' },
        // The publisher sorts portions by their name in each language.
        portions: language === 'nb' ? [decilitre, slice] : [slice, decilitre],
        constituents: [
          { nutrientId: 'Protein', sourceId: '1', quantity: 9.6, unit: 'g' },
          { nutrientId: 'Fiber', sourceId: '1', quantity: 0, unit: 'g' },
          { nutrientId: 'Vit C', sourceId: '1' },
        ],
      },
      {
        foodId: '10.137',
        foodName: 'No energy value',
        searchKeywords: [],
        // Three foods of the 2026 table look like this.
        calories: { quantity: null, unit: 'kcal' },
        portions: [],
        constituents: [
          { nutrientId: 'Protein', sourceId: '1', quantity: 2, unit: 'g' },
        ],
      },
      ...Array.from({ length: count - 2 }, (_, i) => ({
        foodId: `99.${i}`,
        foodName: `Filler ${i}`,
        searchKeywords: [],
        calories: { quantity: 1, unit: 'kcal' },
        portions: [],
        constituents: [],
      })),
    ],
    locale: language,
  };
}

function publish({
  foods = 1500,
  codes = CODES,
  page = 'provided: <a href="…">Matvaretabellen 2026</a>.',
}: { foods?: number; codes?: string[]; page?: string } = {}) {
  const bodies: Record<string, string> = {
    [MATVARETABELLEN_API_URL]: page,
    [`${SITE}/api/nb/foods.json`]: JSON.stringify(foodsTable('nb', foods)),
    [`${SITE}/api/en/foods.json`]: JSON.stringify(foodsTable('en', foods)),
    [`${SITE}/api/nb/nutrients.json`]: JSON.stringify(
      nutrientsTable('nb', codes)
    ),
    [`${SITE}/api/en/nutrients.json`]: JSON.stringify(
      nutrientsTable('en', codes)
    ),
  };
  fetchMock.mockImplementation(async (url: string) =>
    bodies[url] === undefined
      ? new Response('missing', { status: 404 })
      : new Response(bodies[url])
  );
}

const mockQuery = vi.fn();

const queries = (needle: string) =>
  mockQuery.mock.calls.filter((call) => String(call[0]).includes(needle));

/** One of the first staged foods, from the insert's parameters. */
function stagedItem(index: number) {
  const values = queries('INSERT INTO system.food_catalog_items')[0]![1];
  const base = 2 + index * 7;
  return {
    externalId: values[base],
    names: JSON.parse(values[base + 1]),
    searchText: values[base + 2],
    nutrients: JSON.parse(values[base + 3]),
    householdMeasures: JSON.parse(values[base + 5]),
  };
}

async function runImport() {
  const started = await startMatvaretabellenImport('admin-1', {
    url: MATVARETABELLEN_API_URL,
  });
  return started!.done;
}

const writtenRelease = () =>
  JSON.stringify(
    queries('INSERT INTO system.food_catalog_sources').at(-1)?.[1]
  );

describe('matvaretabellenBulkImportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    bulkImport.client = { query: mockQuery, release: vi.fn() };
    beginBulkImportMock.mockResolvedValue(bulkImport);
    mockQuery.mockImplementation(async (sql: unknown) => {
      const text = String(sql);
      if (text.includes('FROM system.food_catalog_sources')) {
        return { rows: [] };
      }
      if (text.includes('COUNT(*)')) return { rows: [{ count: 0 }] };
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    });
  });

  it('joins both languages, matching portions by id', async () => {
    publish();

    await expect(runImport()).resolves.toMatchObject({
      status: 'completed',
      imported: 1500,
    });

    const cheese = stagedItem(0);
    expect(cheese.externalId).toBe('01.001');
    expect(cheese.names).toEqual({ nb: 'Brunost, fløte', en: 'Brown cheese' });
    expect(cheese.householdMeasures).toEqual([
      { descriptions: { nb: 'desiliter', en: 'decilitre' }, grams: 40 },
      { descriptions: { nb: 'skive', en: 'slice' }, grams: 10 },
    ]);
    for (const word of ['brown', 'mysost', 'whey']) {
      expect(cheese.searchText).toContain(word);
    }
  });

  it('keeps a measured zero and leaves a missing value out', async () => {
    publish();
    await runImport();

    expect(stagedItem(0).nutrients).toEqual({
      ENERC_KCAL: 436,
      Protein: 9.6,
      Fiber: 0,
    });
    // Energy the publisher left empty (null) is unknown, not 0 kcal.
    expect(stagedItem(1).nutrients).toEqual({ Protein: 2 });
  });

  it('takes the edition from the credit the publisher asks for', async () => {
    publish();
    await runImport();

    expect(writtenRelease()).toContain(
      'Matvaretabellen 2026. Norwegian Food Safety Authority.'
    );
  });

  it('uses the import date when the page names no edition', async () => {
    publish({ page: '<html></html>' });
    await runImport();

    expect(writtenRelease()).toMatch(/Matvaretabellen \d{4}-\d{2}-\d{2}\./);
  });

  it.each([
    ['a table that is far too short', { foods: 20 }],
    ['a renamed nutrient code', { codes: CODES.slice(1) }],
  ])('refuses %s before touching the catalog', async (_name, options) => {
    publish(options);

    await expect(runImport()).rejects.toThrow('unexpected format');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('fails when a table cannot be downloaded', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 503 }));

    await expect(runImport()).rejects.toThrow('HTTP 503');
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
