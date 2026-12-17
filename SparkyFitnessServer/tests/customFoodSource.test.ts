import express from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTOM_FOOD_SOURCE_MASKED_SECRET,
  type CustomFoodSourceConfig,
} from '@workspace/shared';
import customFoodSourceRepository from '../models/customFoodSourceRepository.js';
import customFoodSourceService, {
  CustomFoodSourceError,
  extractCustomFoodItems,
  getByDotPath,
  mapCustomFoodItems,
  searchCustomFoodSource,
  validateCustomFoodSourceUrlTemplate,
} from '../services/customFoodSourceService.js';
import adminCustomFoodSourceRoutes from '../routes/adminCustomFoodSourceRoutes.js';
import {
  customFoodSourceAdapter,
  customSearchRateLimiter,
} from '../integrations/foodProviders/customFoodSourceAdapter.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'admin-1';
    req.authenticatedUserId = 'admin-1';
    next();
  },
  isAdmin: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));
vi.mock('../models/globalSettingsRepository.js', () => ({
  isPrivateNetworkAiAllowed: vi.fn().mockResolvedValue(false),
  isPrivateNetworkFoodProvidersAllowed: vi.fn().mockResolvedValue(false),
}));
vi.mock('../models/customFoodSourceRepository.js', () => ({
  default: {
    getConfigRow: vi.fn(),
    saveConfigWithGlobalProvider: vi.fn(),
    deleteConfigWithGlobalProvider: vi.fn(),
  },
}));

const PUBLIC_URL = 'https://93.184.216.34/api/foods?q={{query}}';

function baseConfig(
  overrides: Partial<CustomFoodSourceConfig> = {}
): CustomFoodSourceConfig {
  return {
    name: 'My Food DB',
    searchUrlTemplate: PUBLIC_URL,
    method: 'GET',
    resultsPath: '',
    fieldMap: {},
    nutritionBasis: 'perServing',
    ...overrides,
  };
}

type StoredRow = NonNullable<
  Awaited<ReturnType<typeof customFoodSourceRepository.getConfigRow>>
>;

let storedRow: StoredRow | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  storedRow = null;
  vi.mocked(customFoodSourceRepository.getConfigRow).mockImplementation(
    async () => storedRow
  );
  vi.mocked(
    customFoodSourceRepository.saveConfigWithGlobalProvider
  ).mockImplementation(async (input) => {
    storedRow = {
      id: 1,
      name: input.name,
      search_url_template: input.searchUrlTemplate,
      method: input.method,
      headers_ciphertext: input.headersCiphertext,
      headers_iv: input.headersIv,
      headers_auth_tag: input.headersAuthTag,
      body_template: input.bodyTemplate,
      results_path: input.resultsPath,
      field_map: input.fieldMap,
      nutrition_basis: input.nutritionBasis,
      updated_by_user_id: input.updatedByUserId,
      updated_at: new Date('2026-12-16T12:00:00.000Z'),
    };
    return storedRow;
  });
  vi.mocked(
    customFoodSourceRepository.deleteConfigWithGlobalProvider
  ).mockImplementation(async () => {
    const hadRow = storedRow !== null;
    storedRow = null;
    return hadRow;
  });
});

describe('custom food source mapping', () => {
  it('reads dot-paths through objects and arrays', () => {
    const payload = { data: { items: [{ name: 'Apple' }] }, count: 1 };
    expect(getByDotPath(payload, 'data.items.0.name')).toBe('Apple');
    expect(getByDotPath(payload, 'data.missing')).toBeUndefined();
    expect(getByDotPath(payload, '')).toBe(payload);
  });

  it('extracts items from root arrays, items arrays and resultsPath', () => {
    expect(extractCustomFoodItems([{ name: 'A' }]).items).toHaveLength(1);
    expect(
      extractCustomFoodItems({ items: [{ name: 'A' }] }).items
    ).toHaveLength(1);
    expect(
      extractCustomFoodItems({ data: { foods: [{ name: 'A' }] } }, 'data.foods')
        .items
    ).toHaveLength(1);
    const missing = extractCustomFoodItems({ data: {} }, 'data.foods');
    expect(missing.items).toEqual([]);
    expect(missing.warning).toMatch(/resultsPath/);
  });

  it('maps per-serving items with missing optional fields', () => {
    const config = baseConfig({ nutritionBasis: 'perServing' });
    const result = mapCustomFoodItems(
      [
        {
          id: 7,
          name: '  Apple  ',
          calories: '52',
          protein: '0.3',
          carbs: '14',
          fat: '0.2',
        },
      ],
      config
    );
    expect(result.skippedCount).toBe(0);
    const food = result.foods[0];
    expect(food.name).toBe('Apple');
    expect(food.brand).toBeNull();
    expect(food.provider_external_id).toBe('7');
    expect(food.provider_type).toBe('custom');
    expect(food.default_variant).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 52,
      protein: 0.3,
      carbs: 14,
      fat: 0.2,
      is_default: true,
    });
    expect(food.default_variant.dietary_fiber).toBeUndefined();
    expect(food.default_variant.sugars).toBeUndefined();
  });

  it('maps the standard nested default_variant shape with zero config', () => {
    const result = mapCustomFoodItems(
      [
        {
          id: 'f1',
          name: 'Oats',
          brand: 'Farm',
          is_custom: false,
          default_variant: {
            serving_size: 40,
            serving_unit: 'g',
            calories: 150,
            protein: 5,
            carbs: 27,
            fat: 3,
            dietary_fiber: 4,
            sugars: 1,
          },
        },
      ],
      baseConfig()
    );
    expect(result.foods[0]).toMatchObject({
      name: 'Oats',
      brand: 'Farm',
      provider_external_id: 'f1',
      default_variant: {
        serving_size: 40,
        serving_unit: 'g',
        calories: 150,
        protein: 5,
        carbs: 27,
        fat: 3,
        dietary_fiber: 4,
        sugars: 1,
      },
    });
  });

  it('uses explicit fieldMap paths and per100g basis scaling', () => {
    const config = baseConfig({
      nutritionBasis: 'per100g',
      fieldMap: {
        id: 'sku',
        name: 'title',
        brand: 'maker.name',
        calories: 'nutrients.kcal',
        protein: 'nutrients.protein',
        carbs: 'nutrients.carb',
        fat: 'nutrients.fat',
        fiber: 'nutrients.fiber',
        sugar: 'nutrients.sugar',
        servingSize: 'portion.grams',
        servingUnit: 'portion.unit',
      },
    });
    const result = mapCustomFoodItems(
      [
        {
          sku: 'abc',
          title: 'Rye bread',
          maker: { name: 'Bakery' },
          portion: { grams: 50, unit: 'g' },
          nutrients: {
            kcal: 240,
            protein: 8,
            carb: 48,
            fat: 2,
            fiber: 6,
            sugar: 4,
          },
        },
      ],
      config
    );
    expect(result.foods[0]).toMatchObject({
      name: 'Rye bread',
      brand: 'Bakery',
      provider_external_id: 'abc',
      default_variant: {
        serving_size: 50,
        serving_unit: 'g',
        calories: 120,
        protein: 4,
        carbs: 24,
        fat: 1,
        dietary_fiber: 3,
        sugars: 2,
      },
    });
  });

  it('scales per100g values by mass serving units and keeps 100 g for unknown units', () => {
    const config = baseConfig({ nutritionBasis: 'per100g' });
    const result = mapCustomFoodItems(
      [
        {
          id: 'oz-food',
          name: 'Oats',
          serving_size: 1,
          serving_unit: 'oz',
          calories: 100,
          protein: 10,
          carbs: 20,
          fat: 5,
        },
        {
          id: 'slice-food',
          name: 'Bread',
          serving_size: 2,
          serving_unit: 'slices',
          calories: 250,
          protein: 8,
          carbs: 48,
          fat: 2,
        },
      ],
      config
    );
    expect(result.foods[0].default_variant).toMatchObject({
      serving_size: 1,
      serving_unit: 'oz',
      calories: 28,
      protein: 2.8,
      carbs: 5.7,
      fat: 1.4,
    });
    expect(result.foods[1].default_variant).toMatchObject({
      serving_size: 100,
      serving_unit: 'g',
      calories: 250,
      protein: 8,
      carbs: 48,
      fat: 2,
    });
  });

  it('gives distinct stable ids to id-less foods with non-Latin names', () => {
    const config = baseConfig();
    const items = [
      { name: 'りんご', calories: 52 },
      { name: 'みかん', calories: 53 },
      { name: 'りんご', calories: 52 },
    ];
    const result = mapCustomFoodItems(items, config);
    const ids = result.foods.map((food) => food.provider_external_id);
    expect(new Set(ids).size).toBe(2);
    expect(ids[0]).toBe(ids[2]);
    expect(ids[0]).not.toBe('food');
    expect(ids[0]).toContain('りんご');
  });

  it('skips items without a name or calories and records warnings', () => {
    const result = mapCustomFoodItems(
      [
        { id: '1', calories: 10 },
        { id: '2', name: 'No calories' },
        { id: '3', name: 'Good', calories: 10 },
        'not-an-object',
      ],
      baseConfig()
    );
    expect(result.foods).toHaveLength(1);
    expect(result.skippedCount).toBe(3);
    expect(result.warnings.length).toBe(3);
  });
});

describe('custom food source requests', () => {
  it('interpolates GET URLs and sends configured headers', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          items: [{ id: '1', name: 'Apple', calories: 52 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const result = await searchCustomFoodSource(
      baseConfig({ headers: { Authorization: 'Bearer secret' } }),
      'apple pie'
    );
    expect(result.foods).toHaveLength(1);
    expect(result.rawItemCount).toBe(1);
    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe('https://93.184.216.34/api/foods?q=apple%20pie');
    expect(init?.method).toBe('GET');
    expect((init?.headers as Record<string, string>).Authorization).toBe(
      'Bearer secret'
    );
  });

  it('interpolates POST body templates and defaults JSON content type', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { results: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await searchCustomFoodSource(
      baseConfig({
        method: 'POST',
        bodyTemplate: '{"term":"{{query}}"}',
        resultsPath: 'data.results',
      }),
      'apple pie'
    );
    const [, init] = fetchSpy.mock.calls[0];
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('{"term":"apple%20pie"}');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
  });

  it.each([
    ['file:///etc/passwd?q={{query}}', 400],
    ['ftp://93.184.216.34/foods?q={{query}}', 400],
    ['http://127.0.0.1:3000/foods?q={{query}}', 403],
    ['http://localhost:3000/foods?q={{query}}', 403],
    ['http://169.254.169.254/latest?q={{query}}', 403],
    ['http://192.168.1.20/foods?q={{query}}', 403],
  ])('rejects unsafe URL template %s', async (template, expectedStatus) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const rejectCall = searchCustomFoodSource(
      baseConfig({ searchUrlTemplate: template }),
      'apple'
    );
    await expect(rejectCall).rejects.toMatchObject({
      status: expectedStatus,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects a private URL at save validation', async () => {
    await expect(
      validateCustomFoodSourceUrlTemplate('http://127.0.0.1/foods?q={{query}}')
    ).rejects.toMatchObject({ status: 403 });
  });

  it('rejects a query placeholder in the URL authority before saving or sending headers', async () => {
    await expect(
      validateCustomFoodSourceUrlTemplate(
        'https://{{query}}.com/search?q={{query}}'
      )
    ).rejects.toMatchObject({ status: 400 });

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      searchCustomFoodSource(
        baseConfig({
          searchUrlTemplate: 'https://{{query}}.com/search?q={{query}}',
          headers: { Authorization: 'Bearer secret' },
        }),
        'attacker'
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects a query that would collapse the configured URL path', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const query of ['..', '.']) {
      await expect(
        searchCustomFoodSource(
          baseConfig({
            searchUrlTemplate: 'https://93.184.216.34/api/foods/{{query}}',
          }),
          query
        )
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('still interpolates a normal query into a path placeholder', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await searchCustomFoodSource(
      baseConfig({
        searchUrlTemplate: 'https://93.184.216.34/api/foods/{{query}}',
      }),
      'apple pie'
    );
    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://93.184.216.34/api/foods/apple%20pie'
    );
  });

  it('rejects a template with dot path segments at save validation', async () => {
    await expect(
      validateCustomFoodSourceUrlTemplate(
        'https://93.184.216.34/api/../admin?q={{query}}'
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it('requires HTTPS when configured headers are sent, but allows plain HTTP without them', async () => {
    await expect(
      validateCustomFoodSourceUrlTemplate(
        'http://93.184.216.34/api/foods?q={{query}}',
        { hasHeaders: true }
      )
    ).rejects.toMatchObject({ status: 400 });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(
      searchCustomFoodSource(
        baseConfig({
          searchUrlTemplate: 'http://93.184.216.34/api/foods?q={{query}}',
          headers: { Authorization: 'Bearer secret' },
        }),
        'apple'
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: '1', name: 'Apple', calories: 52 }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(
      searchCustomFoodSource(
        baseConfig({
          searchUrlTemplate: 'http://93.184.216.34/api/foods?q={{query}}',
        }),
        'apple'
      )
    ).resolves.toMatchObject({ rawItemCount: 1 });
  });

  it('maps timeout aborts to status 504', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(
      Object.assign(new Error('The operation was aborted due to timeout'), {
        name: 'TimeoutError',
      })
    );
    await expect(
      searchCustomFoodSource(baseConfig(), 'apple')
    ).rejects.toMatchObject({
      status: 504,
      message: 'Custom food source request timed out.',
    });
  });

  it('rejects redirects instead of following them', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { Location: 'http://127.0.0.1/secret' },
      })
    );
    await expect(
      searchCustomFoodSource(baseConfig(), 'apple')
    ).rejects.toMatchObject({
      status: 502,
      message: 'Custom food source returned a redirect, which is not allowed.',
    });
  });

  it('rejects responses larger than 2 MB', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('x'.repeat(2 * 1024 * 1024 + 10), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(
      searchCustomFoodSource(baseConfig(), 'apple')
    ).rejects.toMatchObject({
      status: 502,
      message: 'Custom food source response is too large.',
    });
  });

  it('rejects invalid JSON responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('not json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(
      searchCustomFoodSource(baseConfig(), 'apple')
    ).rejects.toMatchObject({
      status: 502,
      message: 'Custom food source returned invalid JSON.',
    });
  });

  it('maps upstream auth rejection to status 502', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Unauthorized', { status: 401 })
    );
    await expect(
      searchCustomFoodSource(baseConfig(), 'apple')
    ).rejects.toMatchObject({ status: 502 });
  });
});

describe('custom food source admin config', () => {
  it('masks saved headers, keeps masked values on re-save and never stores plaintext', async () => {
    const saved = await customFoodSourceService.saveCustomFoodSourceConfig(
      baseConfig({ headers: { Authorization: 'Bearer top-secret' } }),
      'admin-1'
    );
    expect(saved).toMatchObject({
      configured: true,
      config: {
        name: 'My Food DB',
        headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
      },
    });
    expect(saved.config?.headers?.Authorization).not.toContain('top-secret');
    expect(storedRow?.headers_ciphertext).not.toContain('top-secret');
    expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider
    ).toHaveBeenCalledWith(expect.objectContaining({ name: 'My Food DB' }), {
      name: 'My Food DB',
      adminUserId: 'admin-1',
    });

    const full = await customFoodSourceService.getFullConfig();
    expect(full?.headers).toEqual({ Authorization: 'Bearer top-secret' });

    await customFoodSourceService.saveCustomFoodSourceConfig(
      baseConfig({
        name: 'Renamed DB',
        baseUpdatedAt: saved.updatedAt ?? undefined,
        headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
      }),
      'admin-1'
    );
    const stillFull = await customFoodSourceService.getFullConfig();
    expect(stillFull?.headers).toEqual({ Authorization: 'Bearer top-secret' });
    expect(stillFull?.name).toBe('Renamed DB');
  });

  it('rejects stale saves and masked header reuse when the endpoint changes', async () => {
    const saved = await customFoodSourceService.saveCustomFoodSourceConfig(
      baseConfig({ headers: { Authorization: 'Bearer top-secret' } }),
      'admin-1'
    );
    await expect(
      customFoodSourceService.saveCustomFoodSourceConfig(
        baseConfig({
          name: 'Stale rename',
          baseUpdatedAt: '2020-01-01T00:00:00.000Z',
        }),
        'admin-1'
      )
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      customFoodSourceService.saveCustomFoodSourceConfig(
        baseConfig({
          searchUrlTemplate: 'https://93.184.216.34/other?q={{query}}',
          baseUpdatedAt: saved.updatedAt ?? undefined,
          headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
        }),
        'admin-1'
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      customFoodSourceService.testCustomFoodSource({
        sampleQuery: 'apple',
        config: baseConfig({
          baseUpdatedAt: '2020-01-01T00:00:00.000Z',
          headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
        }),
      })
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      customFoodSourceService.testCustomFoodSource({
        sampleQuery: 'apple',
        config: baseConfig({
          searchUrlTemplate: 'https://93.184.216.34/other?q={{query}}',
          baseUpdatedAt: saved.updatedAt ?? undefined,
          headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
        }),
      })
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects a stale save after the config was deleted', async () => {
    const saved = await customFoodSourceService.saveCustomFoodSourceConfig(
      baseConfig(),
      'admin-1'
    );
    await customFoodSourceService.deleteCustomFoodSourceConfig();
    vi.mocked(
      customFoodSourceRepository.saveConfigWithGlobalProvider
    ).mockClear();

    await expect(
      customFoodSourceService.saveCustomFoodSourceConfig(
        baseConfig({ baseUpdatedAt: saved.updatedAt ?? undefined }),
        'admin-1'
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider
    ).not.toHaveBeenCalled();
  });

  it('refuses a masked header value when no saved value exists', async () => {
    await expect(
      customFoodSourceService.saveCustomFoodSourceConfig(
        baseConfig({
          headers: { Authorization: CUSTOM_FOOD_SOURCE_MASKED_SECRET },
        }),
        'admin-1'
      )
    ).rejects.toMatchObject({ status: 400 });
    expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider
    ).not.toHaveBeenCalled();
  });

  it('refuses to save a private URL template', async () => {
    await expect(
      customFoodSourceService.saveCustomFoodSourceConfig(
        baseConfig({
          searchUrlTemplate: 'http://192.168.1.10/foods?q={{query}}',
        }),
        'admin-1'
      )
    ).rejects.toMatchObject({ status: 403 });
    expect(
      customFoodSourceRepository.saveConfigWithGlobalProvider
    ).not.toHaveBeenCalled();
  });

  it('deletes the config and the global custom provider row', async () => {
    const cleared =
      await customFoodSourceService.deleteCustomFoodSourceConfig();
    expect(cleared).toEqual({
      configured: false,
      config: null,
      updatedAt: null,
    });
    expect(
      customFoodSourceRepository.deleteConfigWithGlobalProvider
    ).toHaveBeenCalled();
  });

  it('returns preview diagnostics for a draft config', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: {
            items: [
              { id: '1', name: 'Apple', calories: 52 },
              { id: '2', calories: 10 },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const preview = await customFoodSourceService.testCustomFoodSource({
      sampleQuery: 'apple',
      config: baseConfig({ resultsPath: 'data.items' }),
    });
    expect(preview).toMatchObject({
      query: 'apple',
      rawItemCount: 2,
      mappedCount: 1,
      skippedCount: 1,
    });
    expect(preview.results).toHaveLength(1);
    expect(preview.warnings[0]).toMatch(/skipped/);
  });
});

describe('admin custom food source routes', () => {
  const app = express();
  app.use(express.json());
  app.use('/admin/custom-food-source', adminCustomFoodSourceRoutes);

  it('GET returns the unconfigured default', async () => {
    const response = await request(app).get('/admin/custom-food-source');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      configured: false,
      config: null,
      updatedAt: null,
    });
  });

  it('PUT validates the config schema', async () => {
    const response = await request(app)
      .put('/admin/custom-food-source')
      .send({ name: 'Bad', searchUrlTemplate: 'https://example.org/no-token' });
    expect(response.status).toBe(400);
  });

  it('POST /test returns mapped preview results', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify([{ id: '1', name: 'Apple', calories: 52 }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const response = await request(app)
      .post('/admin/custom-food-source/test')
      .send({ sampleQuery: 'apple', config: baseConfig() });
    expect(response.status).toBe(200);
    expect(response.body.mappedCount).toBe(1);
    expect(response.body.results[0].name).toBe('Apple');
  });

  it('returns the thrown HTTP status for a blocked URL', async () => {
    const response = await request(app)
      .post('/admin/custom-food-source/test')
      .send({
        sampleQuery: 'apple',
        config: baseConfig({
          searchUrlTemplate: 'http://127.0.0.1/foods?q={{query}}',
        }),
      });
    expect(response.status).toBe(403);
    expect(response.body.error).toMatch(/not allowed/i);
  });
});

describe('custom food source adapter rate limit', () => {
  beforeEach(() => {
    customSearchRateLimiter.reset();
  });

  it('limits searches per authenticated actor before loading config', async () => {
    const now = Date.now();
    for (let i = 0; i < 60; i++) {
      customSearchRateLimiter.hit('actor-1', now);
    }
    const getFullConfigSpy = vi.spyOn(customFoodSourceService, 'getFullConfig');

    await expect(
      customFoodSourceAdapter.search(
        {
          userId: 'profile-1',
          credentialUserId: 'actor-1',
          credentials: {},
          language: 'en',
          autoScale: true,
        },
        'apple',
        1,
        20
      )
    ).rejects.toMatchObject({ status: 429 });
    expect(getFullConfigSpy).not.toHaveBeenCalled();
  });
});

describe('CustomFoodSourceError contract', () => {
  it('carries the HTTP status', () => {
    const error = new CustomFoodSourceError('nope', 400);
    expect(error.status).toBe(400);
  });
});
