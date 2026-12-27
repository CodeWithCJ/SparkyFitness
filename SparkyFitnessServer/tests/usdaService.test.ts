import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  attachUsdaPortions,
  mapUsdaBarcodeProduct,
  searchUsdaFoods,
  type UsdaFood,
} from '../integrations/usda/usdaService.js';
import { detailCache } from '../integrations/foodProviders/detailCache.js';

describe('searchUsdaFoods', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function searchResponse() {
    return new Response(
      JSON.stringify({
        foods: [],
        currentPage: 1,
        totalPages: 1,
        totalHits: 0,
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }

  function requestOf(fetchMock: ReturnType<typeof vi.fn>) {
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    return { url: new URL(url), init, body: JSON.parse(init.body as string) };
  }

  // USDA's gateway intermittently rejects GET searches carrying a dataType
  // filter with a bare nginx 400 (#2675), so the search goes out as a POST.
  it('searches with a POST JSON body instead of GET query params', async () => {
    const fetchMock = vi.fn().mockResolvedValue(searchResponse());
    globalThis.fetch = fetchMock;

    await searchUsdaFoods('chicken breast', 'test-api-key');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const { url, init } = requestOf(fetchMock);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe(
      'application/json'
    );
    expect(url.pathname).toBe('/fdc/v1/foods/search');
    expect(url.searchParams.get('api_key')).toBe('test-api-key');
    expect(url.searchParams.has('query')).toBe(false);
    expect(url.searchParams.has('dataType')).toBe(false);
  });

  it('requests the non-branded datasets by default as a dataType array', async () => {
    const fetchMock = vi.fn().mockResolvedValue(searchResponse());
    globalThis.fetch = fetchMock;

    await searchUsdaFoods('chicken breast', 'test-api-key');

    expect(requestOf(fetchMock).body.dataType).toEqual([
      'Foundation',
      'SR Legacy',
      'Survey (FNDDS)',
    ]);
  });

  it('sends the query and paging in the body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(searchResponse());
    globalThis.fetch = fetchMock;

    await searchUsdaFoods('chicken breast', 'test-api-key', 2, 25);

    const { body } = requestOf(fetchMock);
    expect(body.query).toBe('chicken breast');
    expect(body.pageNumber).toBe(2);
    expect(body.pageSize).toBe(25);
  });

  it('omits dataType when no dataset filter is given', async () => {
    const fetchMock = vi.fn().mockResolvedValue(searchResponse());
    globalThis.fetch = fetchMock;

    await searchUsdaFoods('chicken breast', 'test-api-key', 1, 50, '');

    expect(requestOf(fetchMock).body).not.toHaveProperty('dataType');
  });

  it('throws with the response text when USDA rejects the search', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response('<html>400 Bad Request</html>', { status: 400 })
      );

    await expect(
      searchUsdaFoods('chicken breast', 'test-api-key')
    ).rejects.toThrow('USDA API error: <html>400 Bad Request</html>');
  });
});

describe('USDA search servings', () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    detailCache.clear();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

  const food = (fdcId: number, extra: Partial<UsdaFood> = {}): UsdaFood => ({
    fdcId,
    description: 'Orange juice',
    dataType: 'SR Legacy',
    foodNutrients: [{ nutrientId: 1008, value: 100 }],
    ...extra,
  });

  it('maps search foodMeasures in rank order and drops the placeholder', () => {
    const mapped = mapUsdaBarcodeProduct(
      food(1, {
        dataType: 'Survey (FNDDS)',
        foodMeasures: [
          {
            disseminationText: 'Quantity not specified',
            gramWeight: 248,
            rank: 3,
          },
          {
            disseminationText: '1 juice box/pouch (6.75 fl oz)',
            gramWeight: 209,
            rank: 2,
          },
          {
            disseminationText: '1 fun size box (4.23 fl oz)',
            gramWeight: 131,
            rank: 1,
          },
        ],
      })
    );

    expect(mapped.variants).toMatchObject([
      { serving_size: 100, serving_unit: 'g', calories: 100 },
      { serving_size: 1, serving_unit: 'fun size box' },
      { serving_size: 1, serving_unit: 'juice box/pouch' },
    ]);
    expect(mapped.variants[1].calories).toBe(131);
    expect(mapped.variants).toHaveLength(3);
  });

  it('asks in bulk, 20 ids a time, only for foods without servings, and caches', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const { fdcIds } = JSON.parse(init.body as string);
      return jsonResponse(
        fdcIds.map((fdcId: number) => ({
          fdcId,
          foodPortions: [{ gramWeight: 127, amount: 1, modifier: 'jar' }],
        }))
      );
    });
    globalThis.fetch = fetchMock;
    const foods = () => [
      ...Array.from({ length: 25 }, (_, i) => food(i + 1)),
      food(99, { foodMeasures: [{ gramWeight: 10 }] }),
      food(100, { dataType: 'Branded' }),
    ];

    const first = foods();
    await attachUsdaPortions(first, 'key');
    await attachUsdaPortions(foods(), 'key');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.map(
        ([, init]) => JSON.parse(init.body as string).fdcIds.length
      )
    ).toEqual([20, 5]);
    expect(first[0].foodPortions).toHaveLength(1);
    expect(first[25].foodPortions).toBeUndefined();
  });

  it.each([
    ['an error status', () => Promise.resolve(jsonResponse({}, 429))],
    ['a failed request', () => Promise.reject(new Error('timed out'))],
  ])('leaves the results as they were on %s', async (_name, answer) => {
    globalThis.fetch = vi.fn().mockImplementation(answer);
    const foods = [food(1)];

    await expect(attachUsdaPortions(foods, 'key')).resolves.toBeUndefined();
    expect(foods[0].foodPortions).toBeUndefined();
  });
});
