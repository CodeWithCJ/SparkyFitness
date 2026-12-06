import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getExternalDataProviderDetails: vi.fn(),
  getMappings: vi.fn(),
  save: vi.fn(),
  getSource: vi.fn(),
  getFoodById: vi.fn(),
  getFoodVariantById: vi.fn(),
  getMealById: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../utils/adminCheck.js', () => ({
  resolveIsAdminByUserId: vi.fn().mockResolvedValue(true),
}));
vi.mock('../utils/outboundUrlPolicy.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../utils/outboundUrlPolicy.js')>();
  return {
    ...actual,
    resolveFoodProviderNetworkPolicy: vi
      .fn()
      .mockResolvedValue({ allowPrivateNetwork: true }),
    resolveAiNetworkPolicy: vi
      .fn()
      .mockResolvedValue({ allowPrivateNetwork: true }),
  };
});
vi.mock('../services/externalProviderService.js', () => ({
  default: {
    getExternalDataProviderDetails: mocks.getExternalDataProviderDetails,
  },
}));
vi.mock('../models/recipeImportRepository.js', () => ({
  default: {
    getMappings: mocks.getMappings,
    save: mocks.save,
    getSource: mocks.getSource,
    listMappings: vi.fn(),
    deleteMapping: vi.fn(),
    markSynced: vi.fn(),
  },
}));
vi.mock('../models/foodRepository.js', () => ({
  default: {
    getFoodById: mocks.getFoodById,
    getFoodVariantById: mocks.getFoodVariantById,
  },
}));
vi.mock('../models/mealRepository.js', () => ({
  default: {
    getMealById: mocks.getMealById,
  },
}));

import service from '../services/recipeImportService.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222';
const FOOD_ID = '33333333-3333-4333-8333-333333333333';
const VARIANT_ID = '44444444-4444-4444-8444-444444444444';
const MEAL_ID = '55555555-5555-4555-8555-555555555555';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Tandoor recipe import', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.getExternalDataProviderDetails.mockResolvedValue({
      id: PROVIDER_ID,
      user_id: USER_ID,
      provider_type: 'tandoor',
      is_active: true,
      base_url: 'https://tandoor.example.com',
      app_key: 'tandoor-token',
    });
    mocks.getMappings.mockResolvedValue([]);
    mocks.fetch.mockImplementation(async (url: string | URL) => {
      const target = String(url);
      if (target.includes('/api/property-type/')) {
        return jsonResponse({ results: [] });
      }
      return jsonResponse({
        id: 42,
        name: 'Halloumi Salat',
        servings: 2,
        steps: [
          {
            id: 10,
            name: 'Salad',
            ingredients: [
              {
                id: 100,
                is_header: true,
                food: null,
                unit: null,
                amount: 0,
                note: 'Dressing',
              },
              {
                id: 101,
                food: { id: 1, name: 'Honig' },
                unit: { id: 2, name: 'TL' },
                amount: 1,
                conversions: [{ food: 'Honig', unit: 'g', amount: 7 }],
                note: '',
                is_header: false,
                no_amount: false,
                original_text: '1 TL Honig',
              },
              {
                id: 102,
                food: { id: 2, name: 'Salz' },
                unit: null,
                amount: 0,
                conversions: [],
                note: 'nach Geschmack',
                is_header: false,
                no_amount: true,
              },
            ],
          },
          {
            id: 11,
            name: 'Sub-step',
            ingredients: [],
            step_recipe: 99,
            step_recipe_data: { id: 99, name: 'Pita Bread' },
          },
        ],
      });
    });
  });

  it('flattens steps, skips headers, applies gram conversions, and flags no_amount and linked_recipe', async () => {
    const preview = await service.preview(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: '42',
    });

    expect(preview.name).toBe('Halloumi Salat');
    expect(preview.recipeServings).toBe(2);
    expect(preview.ingredients).toHaveLength(3);

    const honey = preview.ingredients[0]!;
    expect(honey.name).toBe('Honig');
    expect(honey.quantity).toBe(7);
    expect(honey.unit).toBe('g');
    expect(honey.originalQuantity).toBe(1);
    expect(honey.originalUnit).toBe('TL');
    expect(honey.issues).toEqual([]);

    const salt = preview.ingredients[1]!;
    expect(salt.name).toBe('Salz');
    expect(salt.issues).toContain('missing_quantity');
    expect(salt.issues).toContain('missing_unit');

    const sub = preview.ingredients[2]!;
    expect(sub.name).toBe('Pita Bread');
    expect(sub.issues).toContain('linked_recipe');
  });

  it('rejects Tandoor recipes exceeding 100 ingredients with RECIPE_TOO_LARGE', async () => {
    mocks.fetch.mockImplementation(async (url: string | URL) => {
      if (String(url).includes('/api/property-type/')) {
        return jsonResponse({ results: [] });
      }
      return jsonResponse({
        id: 43,
        name: 'Huge Recipe',
        servings: 4,
        steps: [
          {
            id: 1,
            ingredients: Array.from({ length: 101 }, (_, i) => ({
              id: i + 1,
              food: { id: i + 1, name: `Food ${i + 1}` },
              unit: { id: 1, name: 'g' },
              amount: 10,
            })),
          },
        ],
      });
    });

    await expect(
      service.preview(USER_ID, USER_ID, {
        providerId: PROVIDER_ID,
        recipeSlug: '43',
      })
    ).rejects.toMatchObject({
      status: 422,
      code: 'RECIPE_TOO_LARGE',
    });
  });

  it('saves Tandoor meal with syncEligible: false and rejects nutrition sync', async () => {
    mocks.fetch.mockImplementation(async (url: string | URL) => {
      if (String(url).includes('/api/property-type/')) {
        return jsonResponse({ results: [] });
      }
      return jsonResponse({
        id: 42,
        name: 'Honey Bowl',
        servings: 2,
        steps: [
          {
            id: 10,
            ingredients: [
              {
                id: 101,
                food: { id: 1, name: 'Honig' },
                unit: { id: 2, name: 'TL' },
                amount: 1,
                conversions: [{ food: 'Honig', unit: 'g', amount: 7 }],
              },
            ],
          },
        ],
      });
    });
    mocks.getFoodById.mockResolvedValue({ id: FOOD_ID, name: 'Honey' });
    mocks.getFoodVariantById.mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      serving_size: 100,
      serving_unit: 'g',
      calories: 304,
      protein: 0.3,
      carbs: 82.4,
      fat: 0,
    });
    mocks.save.mockImplementation(async (_u, _meal, storedSource) => ({
      ...storedSource,
      mealId: MEAL_ID,
    }));

    const preview = await service.preview(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: '42',
    });

    const saved = await service.save(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: '42',
      sourceFingerprint: preview.sourceFingerprint,
      servings: 2,
      mappings: [
        {
          ingredientId: preview.ingredients[0]!.ingredientId,
          foodId: FOOD_ID,
          variantId: VARIANT_ID,
          quantity: 7,
          unit: 'g',
          confirmed: true,
        },
      ],
    });

    expect(saved.source.syncEligible).toBe(false);

    const savedStoredSource = mocks.save.mock.calls[0]![2];
    mocks.getSource.mockResolvedValue(savedStoredSource);
    mocks.getMealById.mockResolvedValue({
      id: MEAL_ID,
      user_id: USER_ID,
      name: 'Honey Bowl',
      foods: [],
    });

    const source = await service.getSource(USER_ID, USER_ID, MEAL_ID);
    expect(source.syncEligible).toBe(false);

    await expect(
      service.previewNutritionSync(USER_ID, USER_ID, MEAL_ID)
    ).rejects.toMatchObject({
      status: 422,
      code: 'SYNC_UNAVAILABLE',
    });
  });
});
