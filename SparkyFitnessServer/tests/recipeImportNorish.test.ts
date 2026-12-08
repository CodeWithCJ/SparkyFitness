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

describe('Norish recipe import', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.getExternalDataProviderDetails.mockResolvedValue({
      id: PROVIDER_ID,
      user_id: USER_ID,
      provider_type: 'norish',
      is_active: true,
      base_url: 'https://norish.example.com',
      app_key: 'norish-token',
    });
    mocks.getMappings.mockResolvedValue([]);
    mocks.fetch.mockImplementation(async (url: string | URL) => {
      if (String(url).endsWith('/nutrition')) {
        return jsonResponse({
          source: 'none',
          perServing: null,
          estimated: false,
        });
      }
      return jsonResponse({
        id: 'norish-recipe-1',
        name: 'Norish Oats',
        servings: 2,
        systemUsed: 'metric',
        categories: ['Breakfast'],
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        steps: [],
        recipeIngredients: [
          {
            id: 'ing-1',
            ingredientId: 'food-oats',
            ingredientName: 'Rolled Oats',
            amount: 100,
            unit: 'grams',
            order: 0,
            systemUsed: 'metric',
            version: 1,
          },
          {
            id: 'ing-2',
            ingredientId: null,
            ingredientName: 'Cinnamon',
            amount: null,
            unit: null,
            order: 1,
            systemUsed: 'metric',
            version: 1,
          },
        ],
      });
    });
  });

  it('previews Norish recipeIngredients and flags missing quantity/unit', async () => {
    const preview = await service.preview(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: 'norish-recipe-1',
    });

    expect(preview.name).toBe('Norish Oats');
    expect(preview.recipeServings).toBe(2);
    expect(preview.ingredients).toHaveLength(2);

    const oats = preview.ingredients[0]!;
    expect(oats.name).toBe('Rolled Oats');
    expect(oats.quantity).toBe(100);
    expect(oats.unit).toBe('g');
    expect(oats.issues).toEqual([]);

    const cinnamon = preview.ingredients[1]!;
    expect(cinnamon.name).toBe('Cinnamon');
    expect(cinnamon.issues).toContain('missing_quantity');
    expect(cinnamon.issues).toContain('missing_unit');
  });

  it('saves Norish meal with syncEligible: false and rejects nutrition sync', async () => {
    mocks.fetch.mockImplementation(async (url: string | URL) => {
      if (String(url).endsWith('/nutrition')) {
        return jsonResponse({
          source: 'none',
          perServing: null,
          estimated: false,
        });
      }
      return jsonResponse({
        id: 'norish-recipe-2',
        name: 'Simple Oats',
        servings: 1,
        systemUsed: 'metric',
        categories: ['Breakfast'],
        version: 1,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        steps: [],
        recipeIngredients: [
          {
            id: 'ing-1',
            ingredientId: 'food-oats',
            ingredientName: 'Rolled Oats',
            amount: 50,
            unit: 'g',
            order: 0,
            systemUsed: 'metric',
            version: 1,
          },
        ],
      });
    });
    mocks.getFoodById.mockResolvedValue({ id: FOOD_ID, name: 'Rolled Oats' });
    mocks.getFoodVariantById.mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      serving_size: 100,
      serving_unit: 'g',
      calories: 389,
      protein: 16.9,
      carbs: 66.3,
      fat: 6.9,
    });
    mocks.save.mockImplementation(async (_u, _meal, storedSource) => ({
      ...storedSource,
      mealId: MEAL_ID,
    }));

    const preview = await service.preview(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: 'norish-recipe-2',
    });

    const saved = await service.save(USER_ID, USER_ID, {
      providerId: PROVIDER_ID,
      recipeSlug: 'norish-recipe-2',
      sourceFingerprint: preview.sourceFingerprint,
      servings: 1,
      mappings: [
        {
          ingredientId: preview.ingredients[0]!.ingredientId,
          foodId: FOOD_ID,
          variantId: VARIANT_ID,
          quantity: 50,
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
      name: 'Simple Oats',
      foods: [],
    });

    await expect(
      service.previewNutritionSync(USER_ID, USER_ID, MEAL_ID)
    ).rejects.toMatchObject({
      status: 422,
      code: 'SYNC_UNAVAILABLE',
    });
  });
});
