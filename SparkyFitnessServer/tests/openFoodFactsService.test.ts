import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resolveOpenFoodFactsProvider,
  invalidateOpenFoodFactsSession,
  DEFAULT_OFF_BASE_URL,
} from '../integrations/openfoodfacts/openFoodFactsAuth.js';
import {
  hasUsableOffCoreNutrition,
  mapOpenFoodFactsProduct,
  isPublicOpenFoodFactsHost,
  searchOpenFoodFacts,
  searchOpenFoodFactsByBarcodeFields,
} from '../integrations/openfoodfacts/openFoodFactsService.js';
import { PARTIAL_SERVING_DATA } from '../utils/foodRanking.js';
import { withOpenFoodFactsProductReadPermit } from '../services/openFoodFactsProductReadRateLimitService.js';

vi.mock('../integrations/openfoodfacts/openFoodFactsAuth.js', () => ({
  resolveOpenFoodFactsProvider: vi.fn(),
  invalidateOpenFoodFactsSession: vi.fn(),
  resolveOffFetch: vi.fn(async () => fetch),
  DEFAULT_OFF_BASE_URL: 'https://world.openfoodfacts.org',
}));
vi.mock('../services/openFoodFactsProductReadRateLimitService.js', () => ({
  OPENFOODFACTS_INTERACTIVE_PRODUCT_READ_MAX_WAIT_MS: 5_250,
  withOpenFoodFactsProductReadPermit: vi.fn(
    (operation: () => Promise<unknown>) => operation()
  ),
}));

const fetchMock = vi.fn();
global.fetch = fetchMock;
const EXPLICIT_ZERO_CORE_NUTRITION = { 'energy-kcal_100g': 0 };
const SEARCH_A_LICIOUS_URL = 'https://search.openfoodfacts.org/search';
// Fields the public Search-a-licious index has, as of issue #3760.
const INDEXED_SEARCH_FIELDS = new Set([
  'product_name',
  'brands',
  'code',
  'nutrition_data_per',
  'serving_quantity',
  'nutriments.energy-kcal_100g',
  'nutriments.energy-kj_100g',
  'nutriments.proteins_100g',
  'nutriments.carbohydrates_100g',
  'nutriments.fat_100g',
]);
/** Field names of every `field:term` and `field:[range]` token in a query. */
const queryFieldNames = (query: string) =>
  new Set(
    [...query.matchAll(/([A-Za-z_][\w.-]*):(?=[*[\w])/g)].map(
      (match) => match[1]
    )
  );

describe('openFoodFactsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock.mockReset();
    vi.mocked(withOpenFoodFactsProductReadPermit)
      .mockReset()
      .mockImplementation((operation) => operation());
    // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
    resolveOpenFoodFactsProvider.mockResolvedValue({
      session: null,
      baseUrl: DEFAULT_OFF_BASE_URL,
    });
  });

  describe('searchOpenFoodFacts', () => {
    it('uses Search-a-licious relevance search with the requested language and pagination', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            hits: [],
            page: 2,
            page_size: 12,
            count: 25,
          }),
      });

      const result = await searchOpenFoodFacts(
        'whole milk',
        2,
        'fr',
        undefined,
        undefined,
        12
      );

      expect(fetch).toHaveBeenCalledWith(
        'https://search.openfoodfacts.org/search',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            'Content-Type': 'application/json',
          }),
        })
      );
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      const request = fetch.mock.calls[0][1];
      expect(JSON.parse(request.body)).toEqual(
        expect.objectContaining({
          q: 'whole milk',
          page: 2,
          page_size: 12,
          boost_phrase: true,
          langs: ['fr', 'en'],
        })
      );
      expect(result.pagination).toEqual({
        page: 2,
        pageSize: 12,
        totalCount: 25,
        hasMore: true,
      });
    });

    it('sends the plain text query without an index nutrition pre-filter (#3905)', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ hits: [], page: 1, page_size: 20, count: 0 }),
      });

      await searchOpenFoodFacts('whole milk');

      const { q } = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(q).toBe('whole milk');
    });

    it('keeps products whose nutriments are missing from the index but present on Product Opener (#3905)', async () => {
      fetchMock.mockImplementation(async (url: string) => {
        if (url === SEARCH_A_LICIOUS_URL) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                hits: [
                  { code: '2035700002564', product_name: 'Arista a fettine' },
                ],
                page: 1,
                page_size: 20,
                count: 1,
              }),
          };
        }
        if (String(url).includes('/api/v2/search?code=')) {
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                products: [
                  {
                    code: '2035700002564',
                    product_name: 'Arista a fettine',
                    nutriments: {
                      'energy-kcal_100g': 242,
                      proteins_100g: 21,
                      carbohydrates_100g: 0,
                      fat_100g: 17,
                    },
                  },
                ],
              }),
          };
        }
        throw new Error(`Unexpected request: ${url}`);
      });

      const result = await searchOpenFoodFacts('arista');
      expect(result.products.map((p) => p.code)).toEqual(['2035700002564']);
    });

    it('returns products when Search-a-licious refuses fields missing from its index (#3760)', async () => {
      const products = [
        {
          code: '111',
          product_name: 'Greek Yogurt',
          nutriments: {
            energy_100g: 406,
            'energy-kcal_100g': 97,
            proteins_100g: 9,
            carbohydrates_100g: 3.6,
            fat_100g: 5,
          },
        },
        {
          code: '222',
          product_name: 'Yogurt Cup',
          serving_quantity: 150,
          nutrition_data_per: 'serving',
          nutriments: {
            'energy-kcal_serving': 120,
            proteins_serving: 6,
            carbohydrates_serving: 14,
            fat_serving: 4,
          },
        },
      ];
      fetchMock.mockImplementation(
        async (url: string, init?: { body?: string }) => {
          if (url === SEARCH_A_LICIOUS_URL) {
            const { q } = JSON.parse(String(init?.body));
            const unknown = [...queryFieldNames(q)].filter(
              (field) => !INDEXED_SEARCH_FIELDS.has(field)
            );
            if (unknown.length > 0) {
              return {
                ok: false,
                status: 400,
                json: () =>
                  Promise.resolve({
                    errors: unknown.map((field) => ({
                      title: `Unknown field name '${field}'`,
                    })),
                  }),
              };
            }
            return {
              ok: true,
              json: () =>
                Promise.resolve({
                  hits: products.map(({ code, product_name }) => ({
                    code,
                    product_name,
                  })),
                  page: 1,
                  page_size: 20,
                  count: 2,
                }),
            };
          }
          if (String(url).includes('/api/v2/search?code=')) {
            return { ok: true, json: () => Promise.resolve({ products }) };
          }
          throw new Error(`Unexpected request: ${url}`);
        }
      );

      const result = await searchOpenFoodFacts('greek yogurt');

      expect(result.products.map((product) => product.code)).toEqual([
        '111',
        '222',
      ]);
    });

    it('excludes products without mapped calories or core macros after hydration', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'incomplete',
                  product_name: 'Incomplete Banana',
                  nutriments: { 'added-sugars_100g': 0 },
                },
                {
                  code: 'complete',
                  product_name: 'Complete Banana',
                  nutriments: { 'energy-kcal_100g': 89 },
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'incomplete',
                  product_name: 'Incomplete Banana',
                  nutriments: { 'added-sugars_100g': 0 },
                },
                {
                  code: 'complete',
                  product_name: 'Complete Banana',
                  nutriments: { 'energy-kcal_100g': 89 },
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('banana');

      expect(result.products.map((product) => product.code)).toEqual([
        'complete',
      ]);
    });

    it('retains qualified index nutrition when the hydrated product loses it', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'stale-hydration',
                  product_name: 'Indexed Banana',
                  nutriments: { 'energy-kcal_100g': 89 },
                },
              ],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'stale-hydration',
                  product_name: 'Current Banana',
                  nutriments: { 'added-sugars_100g': 0 },
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('banana');

      expect(result.products).toEqual([
        expect.objectContaining({
          code: 'stale-hydration',
          product_name: 'Indexed Banana',
          nutriments: { 'energy-kcal_100g': 89 },
        }),
      ]);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 1,
        hasMore: false,
      });
    });

    it('keeps products that explicitly declare zero core nutrition values', async () => {
      const zeroNutritionProduct = {
        code: 'zero',
        product_name: 'Mineral Water',
        nutriments: {
          'energy-kcal_100g': 0,
          proteins_100g: 0,
          carbohydrates_100g: 0,
          fat_100g: 0,
        },
      };
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [zeroNutritionProduct],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ products: [zeroNutritionProduct] }),
        });

      const result = await searchOpenFoodFacts('mineral water');

      expect(result.products.map((product) => product.code)).toEqual(['zero']);
    });

    it('keeps serving-only nutrition only when a serving quantity is declared', async () => {
      const hits = [
        {
          code: 'missing-serving-size',
          product_name: 'Unknown Portion',
          nutriments: { proteins_serving: 5 },
        },
        {
          code: 'usable-serving',
          product_name: 'Known Portion',
          serving_quantity: 50,
          nutriments: { proteins_serving: 5 },
        },
      ];
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits,
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ products: hits }),
        });

      const result = await searchOpenFoodFacts('portion');

      expect(result.products.map((product) => product.code)).toEqual([
        'usable-serving',
      ]);
    });

    it('reports an inexact Search-a-licious count as the loaded range plus one', async () => {
      const hits = Array.from({ length: 20 }, (_, index) => ({
        code: String(index + 1),
        product_name: `Product ${index + 1}`,
      }));
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits,
              page: 1,
              page_size: 20,
              count: 10_000,
              is_count_exact: false,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ products: hits }),
        });

      const result = await searchOpenFoodFacts('product');

      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 20,
        totalCount: 21,
        hasMore: true,
      });
    });

    it('does not advertise a page beyond the Search-a-licious result window', async () => {
      const hits = Array.from({ length: 30 }, (_, index) => ({
        code: String(index + 1),
        product_name: `Product ${index + 1}`,
      }));
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits,
              page: 333,
              page_size: 30,
              count: 10_000,
              is_count_exact: false,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve({ products: hits }),
        });

      const result = await searchOpenFoodFacts(
        'product',
        333,
        'en',
        undefined,
        undefined,
        30
      );

      expect(result.pagination).toEqual({
        page: 333,
        pageSize: 30,
        totalCount: 9_990,
        hasMore: false,
      });
    });

    it('rejects public searches outside the Search-a-licious result window', async () => {
      await expect(
        searchOpenFoodFacts('product', 501, 'en', undefined, undefined, 20)
      ).rejects.toMatchObject({
        message: 'OpenFoodFacts search supports at most 10000 results',
        status: 400,
        statusCode: 400,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('returns current Product Opener records in Search-a-licious relevance order', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'first',
                  product_name: 'Exact Match',
                  brands: ['Brand One', 'Brand Two'],
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'second',
                  product_name: 'Less Relevant Match',
                  brands: ['Other Brand'],
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'second',
                  product_name: 'Less Relevant Match',
                  brands: 'Other Brand',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'first',
                  product_name: 'Exact Match',
                  brands: 'Brand One, Brand Two',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('exact match');

      expect(result.products.map((product) => product.code)).toEqual([
        'first',
        'second',
      ]);
      expect(result.products[0].brands).toBe('Brand One, Brand Two');
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      const requestBody = JSON.parse(fetch.mock.calls[0][1].body);
      expect(requestBody.langs).toEqual(['en']);
    });

    it('prioritizes a complete brand and product-name match over partial matches', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'partial',
                  product_name: 'High Protein Pudding',
                  brands: ['Milbona'],
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'complete',
                  product_name: 'High Protein Pudding',
                  brands: ['Ehrmann'],
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'partial',
                  product_name: 'High Protein Pudding',
                  brands: 'Milbona',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'complete',
                  product_name: 'High Protein Pudding',
                  brands: 'Ehrmann',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts(
        'Ehrmann High Protein Pudding',
        1,
        'de'
      );

      expect(result.products.map((product) => product.code)).toEqual([
        'complete',
        'partial',
      ]);
    });

    it('ranks on decoded names, so an escaped "&amp;" is not a match for "amp"', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'choc',
                  product_name: 'Chocolate &amp; Topping',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'amp',
                  product_name: 'Amp Energy Drink',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'choc',
                  product_name: 'Chocolate &amp; Topping',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'amp',
                  product_name: 'Amp Energy Drink',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('amp');

      expect(result.products.map((product) => product.code)).toEqual([
        'amp',
        'choc',
      ]);
    });

    it('does not treat a query token embedded inside another word as a phrase match', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: 'shampoo',
                  product_name: 'Herbal Shampoo',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'ham',
                  product_name: 'Smoked Ham',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'shampoo',
                  product_name: 'Herbal Shampoo',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: 'ham',
                  product_name: 'Smoked Ham',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('ham');

      expect(result.products.map((product) => product.code)).toEqual([
        'ham',
        'shampoo',
      ]);
    });

    it('hydrates search hits with current serving-scaled nutrition data', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: '4056489472261',
                  product_name: 'High Protein Pudding',
                  serving_quantity: 100,
                  nutriments: { 'energy-kcal_100g': 77 },
                },
              ],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: '4056489472261',
                  product_name: 'High Protein Pudding',
                  serving_quantity: 200,
                  serving_quantity_unit: 'g',
                  nutriments: {
                    'energy-kcal_100g': 77,
                    proteins_100g: 10,
                    magnesium_100g: 0.018,
                    magnesium_unit: 'g',
                  },
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('high protein pudding');
      const mapped = mapOpenFoodFactsProduct(result.products[0]);

      expect(mapped.default_variant).toEqual(
        expect.objectContaining({
          serving_size: 200,
          calories: 154,
          protein: 20,
          provider_nutrients: expect.objectContaining({ magnesium: 0.036 }),
        })
      );
      // @ts-expect-error mocked global fetch
      expect(fetch.mock.calls[1][0]).toContain(
        '/api/v2/search?code=4056489472261'
      );
    });

    it('encodes barcode values without escaping the bulk separator', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [{ code: '12&34', product_name: 'Encoded Product' }],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [{ code: '12&34', product_name: 'Encoded Product' }],
            }),
        });

      await searchOpenFoodFacts('encoded product');

      expect(fetchMock.mock.calls[1][0]).toContain(
        '/api/v2/search?code=12%2634&'
      );
    });

    it('uses complete Search-a-licious hits without product fan-out when bulk hydration is unavailable', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: '123',
                  product_name: 'Available Product',
                  brands: ['Search Brand'],
                  serving_quantity: 250,
                  nutriments: { 'energy-kcal_100g': 50 },
                },
                {
                  code: '456',
                  product_name: 'Second Product',
                  brands: ['Other Brand'],
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
              is_count_exact: true,
            }),
        })
        .mockResolvedValueOnce({ ok: false, status: 503 });

      const result = await searchOpenFoodFacts('available product');

      expect(result.products).toEqual([
        expect.objectContaining({
          code: '123',
          brands: 'Search Brand',
          serving_quantity: 250,
        }),
        expect.objectContaining({ code: '456', brands: 'Other Brand' }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      [
        'malformed JSON',
        () => Promise.reject(new SyntaxError('Unexpected <html>')),
      ],
      [
        'malformed product entries',
        () => Promise.resolve({ products: [null] }),
      ],
      ['an empty product list', () => Promise.resolve({ products: [] })],
    ])(
      'keeps ranked hits when bulk hydration returns %s',
      async (_case, json) => {
        fetchMock
          .mockResolvedValueOnce({
            ok: true,
            json: () =>
              Promise.resolve({
                hits: [
                  {
                    code: '123',
                    product_name: 'Product',
                    nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                  },
                ],
                page: 1,
                page_size: 20,
                count: 1,
              }),
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json,
          });

        const result = await searchOpenFoodFacts('product');

        expect(result.products).toEqual([
          expect.objectContaining({ code: '123', product_name: 'Product' }),
        ]);
        expect(fetchMock).toHaveBeenCalledTimes(2);
      }
    );

    it('keeps ranked hits when bulk hydration rejects at the network layer', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: '123',
                  product_name: 'Product',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockRejectedValueOnce(new Error('socket closed'));

      const result = await searchOpenFoodFacts('product');

      expect(result.products).toEqual([
        expect.objectContaining({ code: '123', product_name: 'Product' }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('fills only missing hydration records from Search-a-licious', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: '123',
                  product_name: 'Indexed First',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: '456',
                  product_name: 'Indexed Second',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: '123',
                  product_name: 'Current First',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('indexed');

      expect(result.products.map((product) => product.product_name)).toEqual([
        'Current First',
        'Indexed Second',
      ]);
      // The index has no serving fields; callers must know that hit's 100 g
      // reference is not the label serving.
      expect(
        result.products.map((product) => product[PARTIAL_SERVING_DATA])
      ).toEqual([undefined, true]);
      const mapped = mapOpenFoodFactsProduct(result.products[1]);
      expect(mapped[PARTIAL_SERVING_DATA]).toBe(true);
      // Server-side only: never serialized into web/mobile responses.
      expect(JSON.stringify(mapped)).not.toContain('partial');
    });

    it('throws a compact error without exposing an upstream HTML response', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: false,
        status: 503,
        text: () => Promise.resolve('<html>temporary outage</html>'),
      });

      await expect(searchOpenFoodFacts('pizza')).rejects.toThrow(
        'OpenFoodFacts search failed (HTTP 503)'
      );
    });

    it('throws a compact error for a successful HTML Search-a-licious response', async () => {
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token <html>')),
      });

      await expect(searchOpenFoodFacts('pizza')).rejects.toThrow(
        'OpenFoodFacts search returned an invalid response (HTTP 200)'
      );
    });

    it('maps upstream timeout aborts to a compact gateway timeout error', async () => {
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      fetch.mockRejectedValue(
        Object.assign(new Error('The operation was aborted due to timeout'), {
          name: 'TimeoutError',
        })
      );

      await expect(searchOpenFoodFacts('pizza')).rejects.toMatchObject({
        message: 'OpenFoodFacts request timed out',
        status: 504,
      });
    });

    it('keeps hits whose barcode is stored under its UPC-A/EAN-13 sibling form', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              // Search-a-licious indexes the zero-padded EAN-13 form...
              hits: [{ code: '0012345678905', product_name: 'Nutella' }],
              page: 1,
              page_size: 20,
              count: 1,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              // ...while Product Opener stores the 12-digit UPC-A form.
              products: [
                {
                  code: '012345678905',
                  product_name: 'Nutella',
                  brands: 'Ferrero',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('nutella');

      expect(result.products.map((product) => product.code)).toEqual([
        '012345678905',
      ]);
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      expect(fetch.mock.calls[1][0]).toContain(
        '/api/v2/search?code=0012345678905,012345678905&'
      );
    });

    it('keeps ranked hits that do not contain a barcode', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            hits: [
              {
                product_name: 'Product Without Barcode',
                brands: ['Index Brand'],
                nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
              },
            ],
            page: 1,
            page_size: 20,
            count: 1,
          }),
      });

      const result = await searchOpenFoodFacts('product without barcode');

      expect(result.products).toEqual([
        expect.objectContaining({
          product_name: 'Product Without Barcode',
          brands: 'Index Brand',
        }),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('preserves duplicate ranked hits while reusing their hydrated product', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              hits: [
                {
                  code: '123',
                  product_name: 'First Indexed Record',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
                {
                  code: '123',
                  product_name: 'Second Indexed Record',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
              page: 1,
              page_size: 20,
              count: 2,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: '123',
                  product_name: 'Current Product',
                  nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                },
              ],
            }),
        });

      const result = await searchOpenFoodFacts('product');

      expect(result.products).toHaveLength(2);
      expect(result.products.map((product) => product.product_name)).toEqual([
        'Current Product',
        'Current Product',
      ]);
    });

    describe('brand search', () => {
      const hitsResponse = (hits: object[]) => ({
        ok: true,
        json: () =>
          Promise.resolve({ hits, page: 1, page_size: 20, count: hits.length }),
      });
      const productsResponse = (products: object[]) => ({
        ok: true,
        json: () => Promise.resolve({ products }),
      });
      const searchQueries = () =>
        fetchMock.mock.calls
          .filter(([url]) => url === 'https://search.openfoodfacts.org/search')
          .map(([, init]) => JSON.parse(init.body).q as string);
      const namedKirkland = {
        code: 'named',
        product_name: 'Kirkland',
        nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
      };
      const kirklandBagel = {
        code: 'bagel',
        product_name: 'Everything Bagel',
        brands: ['Kirkland Signature'],
        nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
      };

      it('asks again with a word as the brand when no hit has every word', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(
            productsResponse([
              { ...namedKirkland },
              { ...kirklandBagel, brands: 'Kirkland Signature' },
            ])
          );

        const result = await searchOpenFoodFacts('Kirkland bagel');

        expect(searchQueries()[1]).toBe(
          '(brands:kirkland OR brands:"xx:kirkland" OR brands:"xx:Kirkland") bagel'
        );
        expect(result.products.map((product) => product.code)).toEqual([
          'bagel',
          'named',
        ]);
        // One hydration call for the merged page.
        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(String(fetchMock.mock.calls[2][0])).toContain(
          'code=bagel,named'
        );
      });

      it('tries the next word when the first brand guess finds nothing', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        const result = await searchOpenFoodFacts('bagel kirkland');

        expect(searchQueries().slice(1)).toEqual([
          '(brands:bagel OR brands:"xx:bagel" OR brands:"xx:Bagel") kirkland',
          '(brands:kirkland OR brands:"xx:kirkland" OR brands:"xx:Kirkland") bagel',
        ]);
        expect(result.products.map((product) => product.code)).toEqual([
          'bagel',
          'named',
        ]);
      });

      it('strips query syntax from the words it sends as the brand', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        await searchOpenFoodFacts('kirkland:* (bagel)');

        expect(searchQueries()[1]).toBe(
          '(brands:kirkland OR brands:"xx:kirkland" OR brands:"xx:Kirkland") bagel'
        );
      });

      it('does not ask again when a hit already has every word', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([kirklandBagel, namedKirkland]))
          .mockResolvedValueOnce(productsResponse([]));

        await searchOpenFoodFacts('kirkland bagel');

        expect(searchQueries()).toHaveLength(1);
      });

      it('does not ask again for a one-word search or a later page', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(productsResponse([]))
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(productsResponse([]));

        await searchOpenFoodFacts('bagel');
        await searchOpenFoodFacts('kirkland bagel', 2);

        expect(searchQueries()).toHaveLength(2);
      });

      it('keeps the plain results when the brand search fails', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce({ ok: false, status: 503 })
          .mockResolvedValueOnce(productsResponse([]));

        const result = await searchOpenFoodFacts('kirkland bagel');

        expect(result.products.map((product) => product.code)).toEqual([
          'named',
        ]);
      });

      it('keeps every plain hit of a full page when brand hits are added', async () => {
        const plainHits = ['p1', 'p2', 'p3'].map((code) => ({
          ...namedKirkland,
          code,
        }));
        fetchMock
          .mockResolvedValueOnce({
            ok: true,
            json: () =>
              Promise.resolve({
                hits: plainHits,
                page: 1,
                page_size: 3,
                count: 9,
              }),
          })
          .mockResolvedValueOnce(
            hitsResponse([kirklandBagel, { ...namedKirkland, code: 'p2' }])
          )
          .mockResolvedValueOnce(productsResponse([]));

        const result = await searchOpenFoodFacts(
          'kirkland bagel',
          1,
          'en',
          undefined,
          undefined,
          3
        );

        // Page 2 starts at plain offset 3, so p1 to p3 must all be on page 1;
        // the brand copy of p2 is not added twice.
        expect(result.products.map((product) => product.code)).toEqual([
          'bagel',
          'p1',
          'p2',
          'p3',
        ]);
        expect(result.pagination).toMatchObject({ page: 1, hasMore: true });
        // The brand search asks for a fixed, small number of hits.
        expect(JSON.parse(fetchMock.mock.calls[1][1].body).page_size).toBe(20);
      });

      it('counts brand hits when the plain search finds nothing', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        const result = await searchOpenFoodFacts('kirkland bagel');

        expect(result.products.map((product) => product.code)).toEqual([
          'bagel',
        ]);
        expect(result.pagination.totalCount).toBe(1);
      });

      it('stops the brand tries once their shared deadline has passed', async () => {
        let now = 1_000_000;
        const nowSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);
        try {
          fetchMock
            .mockResolvedValueOnce(hitsResponse([namedKirkland]))
            .mockImplementationOnce(async () => {
              // The first brand try uses up the whole budget.
              now += 10_001;
              return hitsResponse([]);
            })
            .mockResolvedValueOnce(productsResponse([]));

          const result = await searchOpenFoodFacts('kirkland bagel');

          expect(searchQueries()).toHaveLength(2);
          expect(result.products.map((product) => product.code)).toEqual([
            'named',
          ]);
        } finally {
          nowSpy.mockRestore();
        }
      });

      it('sends clean Search-a-licious queries without nutrition pre-filter on brand retries', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        await searchOpenFoodFacts('bagel kirkland');

        const queries = searchQueries();
        expect(queries).toEqual([
          'bagel kirkland',
          '(brands:bagel OR brands:"xx:bagel" OR brands:"xx:Bagel") kirkland',
          '(brands:kirkland OR brands:"xx:kirkland" OR brands:"xx:Kirkland") bagel',
        ]);
      });

      it('does not repeat xx: taxonomy ids when capitalization is unchanged (#4863)', async () => {
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([kirklandBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        await searchOpenFoodFacts('365 bagel');

        expect(searchQueries()[1]).toBe(
          '(brands:365 OR brands:"xx:365") bagel'
        );
      });

      it('keeps a brand hit that has no barcode', async () => {
        const codelessBagel = {
          product_name: kirklandBagel.product_name,
          brands: kirklandBagel.brands,
          nutriments: kirklandBagel.nutriments,
        };
        fetchMock
          .mockResolvedValueOnce(hitsResponse([namedKirkland]))
          .mockResolvedValueOnce(hitsResponse([codelessBagel]))
          .mockResolvedValueOnce(productsResponse([]));

        const result = await searchOpenFoodFacts('kirkland bagel');

        expect(result.products.map((product) => product.product_name)).toEqual([
          'Everything Bagel',
          'Kirkland',
        ]);
      });
    });
  });

  describe('searchOpenFoodFactsByBarcodeFields', () => {
    it('should append the lc parameter with the specified language to the product URL', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });
      await searchOpenFoodFactsByBarcodeFields('12345678', undefined, 'it');
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('&lc=it'),
        expect.any(Object)
      );
    });

    it("should default to language 'en' when not specified", async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });
      await searchOpenFoodFactsByBarcodeFields('12345678');
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('&lc=en'),
        expect.any(Object)
      );
    });

    it('acquires the shared product-read permit for the primary and alias GETs', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ status: 0 }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ status: 1, product: {} }),
        });

      await searchOpenFoodFactsByBarcodeFields('036000291452');

      expect(withOpenFoodFactsProductReadPermit).toHaveBeenCalledTimes(2);
      expect(withOpenFoodFactsProductReadPermit).toHaveBeenNthCalledWith(
        1,
        expect.any(Function),
        { maxWaitMs: 5_250 }
      );
      expect(withOpenFoodFactsProductReadPermit).toHaveBeenNthCalledWith(
        2,
        expect.any(Function),
        { maxWaitMs: 5_250 }
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  describe('authenticated request path', () => {
    it('forwards a global provider scope for barcode session resolution', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });

      await searchOpenFoodFactsByBarcodeFields(
        '12345678',
        undefined,
        'en',
        'user-A',
        'prov-1',
        'global'
      );

      expect(resolveOpenFoodFactsProvider).toHaveBeenCalledWith(
        'user-A',
        'prov-1',
        'global'
      );
    });

    it('forwards a global provider scope for search session resolution', async () => {
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ hits: [], page: 1, page_size: 20, count: 0 }),
      });

      await searchOpenFoodFacts(
        'pizza',
        1,
        'en',
        'user-A',
        'prov-1',
        20,
        'global'
      );

      expect(resolveOpenFoodFactsProvider).toHaveBeenCalledWith(
        'user-A',
        'prov-1',
        'global'
      );
    });

    it('attaches a session cookie when providerId+userId are supplied', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: 'SESS_TOKEN',
        baseUrl: DEFAULT_OFF_BASE_URL,
      });
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });

      await searchOpenFoodFactsByBarcodeFields(
        '12345678',
        undefined,
        'en',
        'user-A',
        'prov-1'
      );

      expect(resolveOpenFoodFactsProvider).toHaveBeenCalledWith(
        'user-A',
        'prov-1',
        'personal'
      );
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      const callArgs = fetch.mock.calls[0];
      expect(callArgs[1].headers).toMatchObject({
        Cookie: 'session=SESS_TOKEN',
      });
      expect(callArgs[1].redirect).toBe('manual');
    });

    it('does not attach a cookie when no providerId is supplied', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });

      await searchOpenFoodFactsByBarcodeFields('12345678');

      expect(resolveOpenFoodFactsProvider).not.toHaveBeenCalled();
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      const headers = fetch.mock.calls[0][1].headers;
      expect(headers.Cookie).toBeUndefined();
    });

    it('on 429 with cookie, invalidates and retries unauthenticated once', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: 'SESS_TOKEN',
        baseUrl: DEFAULT_OFF_BASE_URL,
      });
      fetch
        // @ts-expect-error TS(2339): Property 'mockResolvedValueOnce' does not exist on... Remove this comment to see the full error message
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
          text: () => Promise.resolve('rate limited'),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ status: 1, product: {} }),
        });

      const result = await searchOpenFoodFactsByBarcodeFields(
        '12345678',
        undefined,
        'en',
        'user-A',
        'prov-1'
      );

      expect(result).toEqual({ status: 1, product: {} });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(withOpenFoodFactsProductReadPermit).toHaveBeenCalledTimes(2);
      expect(invalidateOpenFoodFactsSession).toHaveBeenCalledWith(
        'user-A',
        'prov-1'
      );
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      expect(fetch.mock.calls[0][1].headers.Cookie).toBe('session=SESS_TOKEN');
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      expect(fetch.mock.calls[1][1].headers.Cookie).toBeUndefined();
    });

    it('shares one absolute timeout across an authenticated retry', async () => {
      vi.useFakeTimers();
      const timeoutSpy = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() => new AbortController().signal);
      try {
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        // @ts-expect-error mocked provider resolver
        resolveOpenFoodFactsProvider.mockResolvedValue({
          session: 'SESS_TOKEN',
          baseUrl: DEFAULT_OFF_BASE_URL,
        });
        fetchMock
          .mockImplementationOnce(async () => {
            vi.setSystemTime(Date.now() + 4_000);
            return { ok: false, status: 503 };
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ status: 1, product: {} }),
          });

        await searchOpenFoodFactsByBarcodeFields(
          '12345678',
          undefined,
          'en',
          'user-A',
          'prov-1'
        );

        expect(timeoutSpy).toHaveBeenNthCalledWith(1, 10_000);
        expect(timeoutSpy).toHaveBeenNthCalledWith(2, 6_000);
      } finally {
        timeoutSpy.mockRestore();
        vi.useRealTimers();
      }
    });

    it('does not start an authenticated retry after its deadline', async () => {
      vi.useFakeTimers();
      const timeoutSpy = vi
        .spyOn(AbortSignal, 'timeout')
        .mockImplementation(() => new AbortController().signal);
      try {
        vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
        // @ts-expect-error mocked provider resolver
        resolveOpenFoodFactsProvider.mockResolvedValue({
          session: 'SESS_TOKEN',
          baseUrl: DEFAULT_OFF_BASE_URL,
        });
        fetchMock
          .mockImplementationOnce(async () => {
            vi.setSystemTime(Date.now() + 10_000);
            return { ok: false, status: 503 };
          })
          .mockResolvedValueOnce({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ status: 1, product: {} }),
          });

        await expect(
          searchOpenFoodFactsByBarcodeFields(
            '12345678',
            undefined,
            'en',
            'user-A',
            'prov-1'
          )
        ).rejects.toMatchObject({
          message: 'OpenFoodFacts request timed out',
          status: 504,
        });
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        timeoutSpy.mockRestore();
        vi.useRealTimers();
      }
    });

    it('does not send an OpenFoodFacts session cookie to Search-a-licious', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: 'SESS_TOKEN',
        baseUrl: DEFAULT_OFF_BASE_URL,
      });
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve({ hits: [], page: 1, page_size: 20, count: 0 }),
      });

      await searchOpenFoodFacts('pizza', 1, 'en', 'user-A', 'prov-1');

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(withOpenFoodFactsProductReadPermit).not.toHaveBeenCalled();
      // @ts-expect-error TS(2339): Property 'mock' does not exist on type '{ (input: ... Remove this comment to see the full error message
      expect(fetch.mock.calls[0][1].headers.Cookie).toBeUndefined();
    });

    it('gives the unauthenticated retry only the remaining request budget', async () => {
      vi.useFakeTimers();
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
      try {
        let call = 0;
        // @ts-expect-error TS(2339): Property 'mockImplementation' does not exist o... Remove this comment to see the full error message
        fetch.mockImplementation(async () => {
          call += 1;
          if (call === 1) {
            return {
              ok: true,
              json: () =>
                Promise.resolve({
                  hits: [
                    {
                      code: '123',
                      product_name: 'Cookie Product',
                      nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                    },
                  ],
                  page: 1,
                  page_size: 20,
                  count: 1,
                }),
            };
          }
          if (call === 2) {
            // The authenticated bulk request answers slowly (consuming most
            // of its budget) and fails with 5x...
            vi.setSystemTime(Date.now() + 8_000);
            return { ok: false, status: 503, text: () => Promise.resolve('') };
          }
          // ...so its unauthenticated retry only shares what is left (2s).
          return {
            ok: true,
            json: () =>
              Promise.resolve({
                products: [
                  {
                    code: '123',
                    product_name: 'Cookie Product',
                    nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
                  },
                ],
              }),
          };
        });
        // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on type '{ (input: ... Remove this comment to see the full error message
        resolveOpenFoodFactsProvider.mockResolvedValue({
          session: 'stale-cookie',
          baseUrl: DEFAULT_OFF_BASE_URL,
        });

        const result = await searchOpenFoodFacts(
          'cookie',
          1,
          'en',
          'user-A',
          'prov-1'
        );

        expect(result.products.map((product) => product.code)).toEqual(['123']);
        // Budget 10s minus the 8s the failed first attempt consumed.
        expect(timeoutSpy).toHaveBeenLastCalledWith(2000);
      } finally {
        timeoutSpy.mockRestore();
        vi.useRealTimers();
      }
    });

    it('does not retry on 429 when no cookie was attached', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValueOnce' does not exist on... Remove this comment to see the full error message
      fetch.mockResolvedValueOnce({
        ok: false,
        status: 429,
        text: () => Promise.resolve('SINK-DETAIL-MARKER'),
      });

      let errorThrown: Error | null = null;
      try {
        await searchOpenFoodFactsByBarcodeFields('12345678');
      } catch (err) {
        errorThrown = err as Error;
      }
      expect(errorThrown?.message).toBe('OpenFoodFacts API error (HTTP 429)');
      expect(errorThrown?.message).not.toContain('SINK-DETAIL-MARKER');
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('self-hosted base_url resolution', () => {
    it('filters self-hosted results without usable core nutrition', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            products: [
              {
                code: 'missing',
                product_name: 'Missing Nutrition',
                nutriments: { 'added-sugars_100g': 0 },
              },
              {
                code: 'explicit-zero',
                product_name: 'Explicit Zero',
                nutriments: EXPLICIT_ZERO_CORE_NUTRITION,
              },
              {
                code: 'serving-without-size',
                product_name: 'Unknown Serving',
                nutriments: { proteins_serving: 5 },
              },
              {
                code: 'usable-serving',
                product_name: 'Known Serving',
                serving_quantity: 50,
                nutriments: { proteins_serving: 5 },
              },
            ],
            page: 1,
            page_size: 20,
            count: 4,
          }),
      });

      const result = await searchOpenFoodFacts(
        'product',
        1,
        'en',
        'user-A',
        'prov-1'
      );

      expect(result.products.map((product) => product.code)).toEqual([
        'explicit-zero',
        'usable-serving',
      ]);
    });

    it('fills self-hosted pages without excluding protein-only nutrition', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'missing-first',
                  product_name: 'Missing Nutrition',
                  nutriments: { 'added-sugars_100g': 0 },
                },
                {
                  code: 'protein-only',
                  product_name: 'Protein Only',
                  nutriments: { proteins_100g: 12 },
                },
              ],
              page: 1,
              page_size: 2,
              count: 4,
            }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () =>
            Promise.resolve({
              products: [
                {
                  code: 'missing-second',
                  product_name: 'Still Missing Nutrition',
                  nutriments: { fiber_100g: 3 },
                },
                {
                  code: 'energy',
                  product_name: 'Energy Product',
                  nutriments: { 'energy-kcal_100g': 42 },
                },
              ],
              page: 2,
              page_size: 2,
              count: 4,
            }),
        });

      const result = await searchOpenFoodFacts(
        'banana',
        1,
        'en',
        'user-A',
        'prov-1',
        2
      );

      expect(result.products.map((product) => product.code)).toEqual([
        'protein-only',
        'energy',
      ]);
      expect(result.pagination).toEqual({
        page: 1,
        pageSize: 2,
        totalCount: 2,
        hasMore: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const [request] of fetchMock.mock.calls) {
        const requestUrl = new URL(String(request));
        expect(requestUrl.searchParams.has('nutriment_0')).toBe(false);
      }
    });

    it('bounds self-hosted candidate scans that cannot fill the requested page', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      const unusableProducts = Array.from({ length: 100 }, (_, index) => ({
        code: `missing-${index}`,
        product_name: 'Missing Nutrition',
        nutriments: { fiber_100g: 3 },
      }));
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            products: unusableProducts,
            page_size: 100,
            count: 2000,
          }),
      });

      await expect(
        searchOpenFoodFacts('banana', 1, 'en', 'user-A', 'prov-1', 20)
      ).rejects.toMatchObject({
        message: 'OpenFoodFacts legacy search scan limit reached',
        status: 504,
      });
      expect(fetchMock).toHaveBeenCalledTimes(10);
    });

    it('builds the search URL from a resolved custom base_url', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ products: [], count: 0 }),
      });

      await searchOpenFoodFacts('pizza', 1, 'en', 'user-A', 'prov-1');

      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(
          /^http:\/\/sparkyfitness-foodfacts:8080\/cgi\/search\.pl/
        ),
        expect.any(Object)
      );
    });

    it('does not apply the public result-window limit while scanning a custom provider', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ products: [], count: 0 }),
      });

      await expect(
        searchOpenFoodFacts('pizza', 501, 'en', 'user-A', 'prov-1', 20)
      ).resolves.toMatchObject({
        products: [],
        pagination: { page: 501, pageSize: 20, hasMore: false },
      });

      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('page=1'),
        expect.any(Object)
      );
    });

    it('throws a compact error for a successful HTML self-hosted search response', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      // @ts-expect-error mocked global fetch
      fetch.mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token <html>')),
      });

      await expect(
        searchOpenFoodFacts('pizza', 1, 'en', 'user-A', 'prov-1')
      ).rejects.toThrow(
        'OpenFoodFacts search returned an invalid response (HTTP 200)'
      );
    });

    it('builds the barcode URL from a resolved custom base_url', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'http://sparkyfitness-foodfacts:8080',
      });
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ status: 1, product: {} }),
      });

      await searchOpenFoodFactsByBarcodeFields(
        '12345678',
        undefined,
        'en',
        'user-A',
        'prov-1'
      );

      expect(fetch).toHaveBeenCalledWith(
        expect.stringMatching(
          /^http:\/\/sparkyfitness-foodfacts:8080\/api\/v2\/product\/12345678\.json/
        ),
        expect.any(Object)
      );
    });

    it('uses Search-a-licious for an Open Food Facts country site', async () => {
      // @ts-expect-error mocked provider resolver
      resolveOpenFoodFactsProvider.mockResolvedValue({
        session: null,
        baseUrl: 'https://au.openfoodfacts.org',
      });
      fetchMock.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ hits: [], page: 1, page_size: 20, count: 0 }),
      });

      await searchOpenFoodFacts('popcorn', 1, 'en', 'user-A', 'prov-1');

      expect(fetchMock).toHaveBeenCalledWith(
        'https://search.openfoodfacts.org/search',
        expect.any(Object)
      );
      expect(fetchMock).not.toHaveBeenCalledWith(
        expect.stringContaining('/cgi/search.pl'),
        expect.any(Object)
      );
    });

    it('falls back to the public default URL when no provider/base_url is configured', async () => {
      // @ts-expect-error TS(2339): Property 'mockResolvedValue' does not exist on typ... Remove this comment to see the full error message
      fetch.mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({ hits: [], page: 1, page_size: 20, count: 0 }),
      });

      await searchOpenFoodFacts('pizza', 1, 'en');

      expect(resolveOpenFoodFactsProvider).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledWith(
        'https://search.openfoodfacts.org/search',
        expect.any(Object)
      );
    });
  });

  describe('isPublicOpenFoodFactsHost', () => {
    it.each([
      'https://world.openfoodfacts.org',
      'https://world.openfoodfacts.org/',
      'https://au.openfoodfacts.org',
      'https://uk.openfoodfacts.org',
      'http://fr.openfoodfacts.org',
      'https://openfoodfacts.org',
    ])('treats %s as Open Food Facts', (baseUrl) => {
      expect(isPublicOpenFoodFactsHost(baseUrl)).toBe(true);
    });

    it.each([
      'http://sparkyfitness-foodfacts:8080',
      'https://openfoodfacts.org.example.com',
      'https://myopenfoodfacts.org',
      'not a url',
    ])('treats %s as self-hosted', (baseUrl) => {
      expect(isPublicOpenFoodFactsHost(baseUrl)).toBe(false);
    });
  });

  describe('hasUsableOffCoreNutrition', () => {
    it('still accepts a product whose only core value is energy_100g', () => {
      // The search index no longer has this field, but hydrated product
      // documents still carry it.
      expect(
        hasUsableOffCoreNutrition({
          code: 'energy-only',
          product_name: 'Energy Only',
          nutriments: { energy_100g: 418 },
        })
      ).toBe(true);
    });
  });

  describe('mapOpenFoodFactsProduct', () => {
    const baseProduct = {
      product_name: 'Test Bread',
      brands: 'TestBrand',
      code: '1234567890123',
      serving_quantity: 50,
      nutriments: {
        'energy-kcal_100g': 250,
        proteins_100g: 8,
        carbohydrates_100g: 45,
        fat_100g: 3,
      },
    };

    it('removes floating-point noise from scaled provider nutrients', () => {
      const result = mapOpenFoodFactsProduct({
        ...baseProduct,
        nutriments: {
          ...baseProduct.nutriments,
          magnesium_100g: 0.0234,
          magnesium_unit: 'mg',
        },
      });

      expect(result.default_variant.provider_nutrients.magnesium).toBe(11.7);
    });

    it('preserves trace provider nutrients expressed in kilograms', () => {
      const result = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: {
            ...baseProduct.nutriments,
            'vitamin-b12_100g': 4e-10,
            'vitamin-b12_unit': 'kg',
          },
        },
        { autoScale: false }
      );

      expect(result.default_variant.provider_nutrients['vitamin b12']).toBe(
        4e-13
      );

      expect(
        result.default_variant.provider_nutrient_units['vitamin b12']
      ).toBe('kg');
    });

    it('preserves trace nutrients before custom unit conversion', () => {
      const product = {
        ...baseProduct,
        nutriments: {
          ...baseProduct.nutriments,
          'vitamin-b12_100g': 5.91724e-7,
          'vitamin-b12_unit': 'g',
          selenium_100g: 0.000009421,
          selenium_unit: 'g',
          'vitamin-d_100g': 0,
          'vitamin-d_unit': 'g',
        },
      };
      const reference = mapOpenFoodFactsProduct(product, { autoScale: false });
      const serving = mapOpenFoodFactsProduct(product);
      expect(
        reference.default_variant.provider_nutrients['vitamin b12']
      ).toBeCloseTo(5.91724e-7, 15);
      expect(serving.default_variant.provider_nutrients.selenium).toBeCloseTo(
        0.000009421 * 0.5,
        14
      );
      expect(serving.default_variant.provider_nutrients['vitamin d']).toBe(0);
    });

    it.each([
      { unit: 'μg', normalizedUnit: 'µg', expected: 9.421 },
      { unit: ' µg ', normalizedUnit: 'µg', expected: 9.421 },
      { unit: 'ng', normalizedUnit: 'ng', expected: 9421 },
      { unit: 'kg', normalizedUnit: 'kg', expected: 0.000000009421 },
      {
        unit: 'constructor',
        normalizedUnit: 'constructor',
        expected: 0.000009421,
      },
      { unit: '__proto__', normalizedUnit: '__proto__', expected: 0.000009421 },
    ])('maps OFF grams for $unit', ({ unit, normalizedUnit, expected }) => {
      const result = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: {
            ...baseProduct.nutriments,
            selenium_100g: 0.000009421,
            selenium_unit: unit,
          },
        },
        { autoScale: false }
      );
      expect(result.default_variant.provider_nutrients.selenium).toBeCloseTo(
        expected,
        14
      );
      expect(result.default_variant.provider_nutrient_units.selenium).toBe(
        normalizedUnit
      );
    });

    it('decodes HTML entities in the name and brand', () => {
      const result = mapOpenFoodFactsProduct({
        ...baseProduct,
        product_name: 'Chocolate &amp; Topping &#8211; caf&#xE9;',
        brands: 'M&amp;M&apos;s, Other',
      });
      expect(result.name).toBe('Chocolate & Topping – café');
      expect(result.brand).toBe("M&M's");
    });

    it('decodes entities in one pass and leaves unknown ones', () => {
      const result = mapOpenFoodFactsProduct({
        ...baseProduct,
        product_name: 'A &amp;lt; B &foo; C',
      });
      expect(result.name).toBe('A &lt; B &foo; C');
    });

    it('keeps plausible sodium and derives it from salt when missing', () => {
      const autoOff = { autoScale: false };
      const sodium = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: { ...baseProduct.nutriments, sodium_100g: 0.6 },
        },
        autoOff
      );
      expect(sodium.default_variant.sodium).toBe(600);

      const salt = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: { ...baseProduct.nutriments, salt_100g: 2 },
        },
        autoOff
      );
      expect(salt.default_variant.sodium).toBe(800);
    });

    it('decodes a localized name and ignores unsafe or unknown entities', () => {
      const result = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          product_name: 'x',
          product_name_fr:
            ' Caf&eacute;&nbsp;&amp;&nbsp;Lait &#1;&#xD800; &constructor; ',
        },
        { language: 'fr' }
      );
      expect(result.name).toBe('Caf&eacute; & Lait &#1;&#xD800; &constructor;');
    });

    it('takes sodium from salt when the sodium value is impossible', () => {
      const result = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: {
            ...baseProduct.nutriments,
            sodium_100g: 44.06,
            salt_100g: 2,
          },
        },
        { autoScale: false }
      );
      expect(result.default_variant.sodium).toBe(800);
    });

    it('keeps a declared 0 sodium and pure salt at the cap', () => {
      const map = (nutriments: Record<string, number>) =>
        mapOpenFoodFactsProduct(
          {
            ...baseProduct,
            nutriments: { ...baseProduct.nutriments, ...nutriments },
          },
          { autoScale: false }
        ).default_variant.sodium;
      expect(map({ sodium_100g: 0, salt_100g: 1 })).toBe(0);
      expect(map({ sodium_100g: 40 })).toBe(40000);
      expect(map({ salt_100g: 100 })).toBe(40000);
      expect(map({ sodium_100g: 40.1 })).toBe(0);
    });

    it('decodes uppercase named entities and collapses whitespace', () => {
      const result = mapOpenFoodFactsProduct({
        ...baseProduct,
        product_name: 'A&AMP;B  C&#160;D\t E',
        brands: ' X &nbsp; Y ,Other',
      });
      expect(result.name).toBe('A&B C D E');
      expect(result.brand).toBe('X Y');
    });

    it.each([
      ['&#x202E;', 'bidi override'],
      ['&#8203;', 'zero-width space'],
      ['&#xFEFF;', 'byte order mark'],
      ['&#x2028;', 'line separator'],
      ['&#xE000;', 'private use'],
      ['&#xFFFF;', 'noncharacter'],
      ['&#x110000;', 'beyond Unicode'],
    ])('leaves %s (%s) as written', (ref) => {
      expect(
        mapOpenFoodFactsProduct({ ...baseProduct, product_name: `A${ref}B` })
          .name
      ).toBe(`A${ref}B`);
    });

    it('decodes a valid astral code point', () => {
      expect(
        mapOpenFoodFactsProduct({
          ...baseProduct,
          product_name: 'Fruit &#x1F34E;',
        }).name
      ).toBe('Fruit \u{1F34E}');
    });

    it('skips a name candidate that decodes to nothing', () => {
      expect(
        mapOpenFoodFactsProduct(
          {
            ...baseProduct,
            product_name_de: '&nbsp;',
            product_name_en: 'Apple',
            product_name: 'Apfel',
          },
          { language: 'de' }
        ).name
      ).toBe('Apple');
      expect(
        mapOpenFoodFactsProduct({ ...baseProduct, product_name: '&nbsp;' }).name
      ).toBe('&nbsp;');
    });

    it('uses salt for a negative sodium and scales a per-serving salt', () => {
      const map = (
        nutriments: Record<string, number>,
        extra: Record<string, unknown> = {}
      ) =>
        mapOpenFoodFactsProduct(
          {
            ...baseProduct,
            ...extra,
            nutriments: { ...baseProduct.nutriments, ...nutriments },
          },
          { autoScale: false }
        ).default_variant.sodium;
      expect(map({ sodium_100g: -5, salt_100g: 2 })).toBe(800);
      // 1 g salt per 50 g serving = 2 g per 100 g = 0.8 g sodium.
      expect(map({ salt_serving: 1 }, { serving_quantity: 50 })).toBe(800);
    });

    it('uses salt when sodium is only per serving and there is no serving size', () => {
      const map = (nutriments: Record<string, number>) =>
        mapOpenFoodFactsProduct(
          {
            ...baseProduct,
            serving_quantity: undefined,
            nutriments: { ...baseProduct.nutriments, ...nutriments },
          },
          { autoScale: false }
        ).default_variant.sodium;
      expect(map({ sodium_serving: 0.1, salt_100g: 2 })).toBe(800);
      expect(map({ sodium_serving: 0, salt_100g: 2 })).toBe(0);
    });

    it('drops a sodium value above pure salt instead of importing it', () => {
      const result = mapOpenFoodFactsProduct(
        {
          ...baseProduct,
          nutriments: {
            ...baseProduct.nutriments,
            sodium_100g: 44.06,
            salt_100g: 110.15,
          },
        },
        { autoScale: false }
      );
      expect(result.default_variant.sodium).toBe(0);
    });

    it('extracts and normalizes allergens_tags and traces_tags', () => {
      const product = {
        ...baseProduct,
        allergens_tags: ['en:gluten', 'en:milk', 'en:eggs'],
        traces_tags: ['en:nuts', 'en:sesame'],
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.allergens).toEqual([
        'gluten',
        'milk',
        'eggs',
      ]);
      expect(result.default_variant.traces).toEqual(['nuts', 'sesame']);
    });

    it('strips non-english language prefixes', () => {
      const product = {
        ...baseProduct,
        allergens_tags: ['fr:gluten', 'de:milch'],
        traces_tags: ['es:nueces'],
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.allergens).toEqual(['gluten', 'milch']);
      expect(result.default_variant.traces).toEqual(['nueces']);
    });

    it('returns null for allergens and traces when tags are absent', () => {
      const result = mapOpenFoodFactsProduct(baseProduct);
      expect(result.default_variant.allergens).toBeNull();
      expect(result.default_variant.traces).toBeNull();
    });

    it('returns null when tags are empty arrays', () => {
      const product = {
        ...baseProduct,
        allergens_tags: [],
        traces_tags: [],
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.allergens).toBeNull();
      expect(result.default_variant.traces).toBeNull();
    });

    it('handles allergens present but traces absent', () => {
      const product = {
        ...baseProduct,
        allergens_tags: ['en:soy'],
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.allergens).toEqual(['soy']);
      expect(result.default_variant.traces).toBeNull();
    });

    it('falls back to energy-kj when energy-kcal_100g is missing', () => {
      const product = {
        product_name: 'KJ Energy Product',
        brands: 'TestBrand',
        code: '9999999999999',
        serving_quantity: 100,
        nutriments: {
          'energy-kj_100g': 836.8, // 836.8 / 4.184 = 200 kcal
          proteins_100g: 5,
        },
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.calories).toBe(200);
      expect(result.default_variant.protein).toBe(5);
    });

    it('falls back to *_serving nutriments when *_100g fields are missing', () => {
      const product = {
        product_name: 'Serving Only Product',
        brands: 'TestBrand',
        code: '8888888888888',
        serving_quantity: 50,
        nutriments: {
          'energy-kcal_serving': 150, // 150 kcal per 50g -> 300 kcal per 100g
          proteins_serving: 10, // 10g per 50g -> 20g per 100g
          carbohydrates_serving: 20, // 20g per 50g -> 40g per 100g
          fat_serving: 5, // 5g per 50g -> 10g per 100g
        },
      };
      const result = mapOpenFoodFactsProduct(product);
      // default_variant scales by serving_size / 100 (50 / 100 = 0.5)
      expect(result.default_variant.serving_size).toBe(50);
      expect(result.default_variant.calories).toBe(150);
      expect(result.default_variant.protein).toBe(10);
      expect(result.default_variant.carbs).toBe(20);
      expect(result.default_variant.fat).toBe(5);
    });

    it('does not apply *_serving fallbacks when serving_quantity is missing from product', () => {
      const product = {
        product_name: 'Serving Only Product No Size',
        brands: 'TestBrand',
        code: '7777777777777',
        nutriments: {
          'energy-kcal_serving': 150,
          proteins_serving: 10,
        },
      };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.default_variant.calories).toBe(0);
      expect(result.default_variant.protein).toBe(0);
    });
  });

  describe('mapOpenFoodFactsProduct serving unit derivation', () => {
    const solidBaseProduct = {
      product_name: 'Test Bread',
      brands: 'TestBrand',
      code: '1234567890123',
      serving_quantity: 50,
      nutriments: {
        'energy-kcal_100g': 250,
        proteins_100g: 8,
        carbohydrates_100g: 45,
        fat_100g: 3,
      },
    };

    // Real shape returned by world.openfoodfacts.org for Coca-Cola
    // (barcode 5449000000996), verified against the live API.
    const cocaColaProduct = {
      product_name: 'Coca-Cola',
      brands: 'Coca-Cola',
      code: '5449000000996',
      serving_size: '1 portion (330 ml)',
      serving_quantity: 330,
      serving_quantity_unit: 'ml',
      product_quantity_unit: 'ml',
      nutrition_data_per: '100g', // deliberately misleading; must be ignored
      nutriments: {
        'energy-kcal_100g': 42,
        proteins_100g: 0,
        carbohydrates_100g: 10.6,
        fat_100g: 0,
      },
    };

    it('uses serving_quantity_unit for a beverage, keeping nutrient values unconverted', () => {
      const result = mapOpenFoodFactsProduct(cocaColaProduct);
      expect(result.default_variant.serving_unit).toBe('ml');
      expect(result.default_variant.serving_size).toBe(330);
      // 42 kcal/100 * 330 = 138.6 -> rounds to 139, matching OFF's own
      // energy-kcal_serving value for this product.
      expect(result.default_variant.calories).toBe(139);
    });

    it('falls back to product_quantity_unit when serving_quantity_unit is absent', () => {
      const { serving_quantity_unit: _omit, ...rest } = cocaColaProduct;
      const result = mapOpenFoodFactsProduct(rest);
      expect(result.default_variant.serving_unit).toBe('ml');
    });

    it('falls back to parsing serving_size text when no unit field is present', () => {
      const {
        serving_quantity_unit: _omit1,
        product_quantity_unit: _omit2,
        ...rest
      } = cocaColaProduct;
      const result = mapOpenFoodFactsProduct(rest);
      expect(result.default_variant.serving_unit).toBe('ml');
    });

    it('defaults to g for a solid product with no unit signal (regression guard)', () => {
      const result = mapOpenFoodFactsProduct(solidBaseProduct);
      expect(result.default_variant.serving_unit).toBe('g');
    });

    it('ignores nutrition_data_per even though it says "100g" for a liquid', () => {
      // Guards against reintroducing nutrition_data_per as a signal: OFF sets
      // it to "100g" on this real beverage, so trusting it would regress the
      // exact bug being fixed here.
      const result = mapOpenFoodFactsProduct(cocaColaProduct);
      expect(result.default_variant.serving_unit).not.toBe('g');
    });

    it('respects an explicit g unit for a solid product', () => {
      const solidProduct = {
        ...solidBaseProduct,
        serving_quantity_unit: 'g',
        product_quantity_unit: 'g',
      };
      const result = mapOpenFoodFactsProduct(solidProduct);
      expect(result.default_variant.serving_unit).toBe('g');
    });
  });

  describe('mapOpenFoodFactsProduct household serving variant', () => {
    // Real shape for Pepperidge Farm Milano Double Dark Chocolate
    // (barcode 0014100054214), verified against the live API.
    const milanoProduct = {
      product_name: 'Milano Double Dark Chocolate',
      brands: 'Pepperidge Farm',
      code: '0014100054214',
      serving_size: '2 cookies (28 g)',
      serving_quantity: 28,
      serving_quantity_unit: 'g',
      nutrition_data_per: '100g',
      nutriments: {
        'energy-kcal_100g': 500,
        proteins_100g: 5,
        carbohydrates_100g: 64,
        fat_100g: 25,
      },
    };

    it('adds a household variant reusing the metric nutrient values, unscaled', () => {
      const result = mapOpenFoodFactsProduct(milanoProduct);
      expect(result.variants).toHaveLength(2);

      const metric = result.variants!.find((v) => v.serving_unit === 'g');
      const household = result.variants!.find(
        (v) => v.serving_unit === 'cookies'
      );
      expect(metric).toBeDefined();
      expect(household).toBeDefined();

      // Metric stays the default; household is non-default.
      expect(metric!.serving_size).toBe(28);
      expect(metric!.is_default).toBe(true);
      expect(household!.serving_size).toBe(2);
      expect(household!.is_default).toBe(false);
      expect(result.default_variant.serving_unit).toBe('g');

      // Same physical serving -> identical nutrient values, no rescaling.
      expect(household!.calories).toBe(metric!.calories);
      expect(household!.fat).toBe(metric!.fat);
    });

    it('keeps 100 g as the default and scales the servings when auto-scale is off', () => {
      // Reusing the 100 g values would log 100 g as "2 cookies", so the label
      // serving is calculated at its own 28 g.
      const result = mapOpenFoodFactsProduct(milanoProduct, {
        autoScale: false,
      });

      expect(result.default_variant).toMatchObject({
        serving_size: 100,
        calories: 500,
        is_default: true,
      });
      expect(result.variants).toMatchObject([
        { serving_size: 100, serving_unit: 'g', calories: 500 },
        { serving_size: 28, serving_unit: 'g', calories: 140 },
        { serving_size: 2, serving_unit: 'cookies', calories: 140 },
      ]);
      expect(result.variants!.filter((v) => v.is_default)).toHaveLength(1);
    });

    it('adds no serving with auto-scale off when the stated weight disagrees', () => {
      const result = mapOpenFoodFactsProduct(
        { ...milanoProduct, serving_quantity: 30 },
        { autoScale: false }
      );

      expect(result.variants).toBeUndefined();
    });

    it('reads a serving_quantity sent as text', () => {
      const scaled = mapOpenFoodFactsProduct({
        ...milanoProduct,
        serving_quantity: '28',
      });
      expect(scaled.default_variant.serving_size).toBe(28);
      expect(scaled.variants).toHaveLength(2);

      // "100" is the 100 g basis auto-scale off keeps, so the portion stays.
      const unscaled = mapOpenFoodFactsProduct(
        {
          ...milanoProduct,
          serving_size: '1 portion (100 g)',
          serving_quantity: '100',
        },
        { autoScale: false }
      );
      expect(
        unscaled.variants?.find((v) => v.serving_unit === 'serving')
      ).toMatchObject({ serving_size: 1, calories: 500 });
    });

    it('skips the household variant when its stated weight is not serving_quantity', () => {
      // "2 cookies (28 g)" against a serving_quantity of 100: the 100 g
      // values must not be offered as 2 cookies, and nothing says which of
      // the two weights is right.
      const result = mapOpenFoodFactsProduct({
        ...milanoProduct,
        serving_quantity: 100,
      });

      expect(result.variants).toBeUndefined();
      expect(result.default_variant.serving_size).toBe(100);
    });

    it('allows a stated weight within 5% of serving_quantity', () => {
      expect(
        mapOpenFoodFactsProduct({ ...milanoProduct, serving_quantity: 29 })
          .variants
      ).toHaveLength(2);
      expect(
        mapOpenFoodFactsProduct({ ...milanoProduct, serving_quantity: 30 })
          .variants
      ).toBeUndefined();
    });

    it('does not compare a stated weight in grams with a serving in millilitres', () => {
      // Honey: a tablespoon is 15 ml and weighs 21 g.
      const result = mapOpenFoodFactsProduct({
        ...milanoProduct,
        serving_size: '1 tbsp (21 g)',
        serving_quantity: 15,
        serving_quantity_unit: 'ml',
      });

      expect(
        result.variants?.find((v) => v.serving_unit === 'tbsp')
      ).toMatchObject({ serving_size: 1 });
    });

    it('compares a stated weight in another metric unit with the serving', () => {
      const bottle = {
        ...milanoProduct,
        serving_size: '1 bottle (0.5 l)',
        serving_quantity: 500,
        serving_quantity_unit: 'ml',
      };
      const can = { ...bottle, serving_size: '1 can (33 cl)' };

      expect(
        mapOpenFoodFactsProduct(bottle).variants?.find(
          (v) => v.serving_unit === 'bottle'
        )
      ).toMatchObject({ serving_size: 1 });
      expect(
        mapOpenFoodFactsProduct({ ...bottle, serving_quantity: 330 }).variants
      ).toBeUndefined();
      expect(
        mapOpenFoodFactsProduct({ ...can, serving_quantity: 330 }).variants
      ).toHaveLength(2);
      expect(mapOpenFoodFactsProduct(can).variants).toBeUndefined();
    });

    it('trusts serving_quantity when the stated weight is in another unit', () => {
      // OFF reads 16.9 fl oz as 500 ml; there is nothing to compare it with.
      const result = mapOpenFoodFactsProduct({
        ...milanoProduct,
        serving_size: '1 bottle (16.9 fl oz)',
        serving_quantity: 500,
        serving_quantity_unit: 'ml',
      });

      expect(
        result.variants?.find((v) => v.serving_unit === 'bottle')
      ).toMatchObject({ serving_size: 1 });
    });

    it('keeps the household variant with auto-scale off when it is the 100 g serving', () => {
      // #3402: "1 portion (100 g)" is the 100 g reference either way.
      const product = {
        ...milanoProduct,
        serving_size: '1 portion (100 g)',
        serving_quantity: 100,
      };
      const result = mapOpenFoodFactsProduct(product, { autoScale: false });
      const household = result.variants?.find(
        (v) => v.serving_unit === 'serving'
      );

      expect(household).toMatchObject({ serving_size: 1, calories: 500 });
      expect(result.default_variant.serving_size).toBe(100);
    });

    it('does not add a variants array for a plain metric serving_size', () => {
      const product = { ...milanoProduct, serving_size: '28 g' };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.variants).toBeUndefined();
      expect(result.default_variant.serving_unit).toBe('g');
    });

    it('handles a household volume serving like "1 cup (240 ml)"', () => {
      const product = {
        ...milanoProduct,
        serving_size: '1 cup (240 ml)',
        serving_quantity: 240,
        serving_quantity_unit: 'ml',
      };
      const result = mapOpenFoodFactsProduct(product);
      const household = result.variants?.find((v) => v.serving_unit === 'cup');
      expect(household).toBeDefined();
      expect(household!.serving_size).toBe(1);
      expect(result.default_variant.serving_unit).toBe('ml');
    });

    it('does not duplicate the metric variant when the household unit is metric', () => {
      // "28 g (28 g)" would parse a household unit of 'g' — must be skipped.
      const product = { ...milanoProduct, serving_size: '28 g (28 g)' };
      const result = mapOpenFoodFactsProduct(product);
      expect(result.variants).toBeUndefined();
    });

    it('does not add a household variant when serving_quantity is absent (no verified metric link)', () => {
      // Synthetic (not a specific confirmed-live barcode), constructed to hit
      // the gap: a parseable household descriptor with no serving_quantity.
      const product = {
        product_name: 'Synthetic No-Serving-Quantity Product',
        brands: 'Test Brand',
        code: '0000000000000',
        serving_size: '2 tbsp (28 g)',
        nutrition_data_per: '100g',
        nutriments: {
          'energy-kcal_100g': 462,
          proteins_100g: 5,
          carbohydrates_100g: 64,
          fat_100g: 25,
        },
      };
      const result = mapOpenFoodFactsProduct(product);

      expect(result.variants).toBeUndefined();
      expect(result.default_variant.serving_size).toBe(100);
      expect(result.default_variant.serving_unit).toBe('g');
      expect(result.default_variant.calories).toBe(462);
    });
  });
});
