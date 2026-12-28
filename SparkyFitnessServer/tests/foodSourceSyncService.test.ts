import { beforeEach, describe, expect, it, vi } from 'vitest';
import foodRepository from '../models/foodRepository.js';
import foodSourceSyncRepository from '../models/foodSourceSyncRepository.js';
import foodCoreService from '../services/foodCoreService.js';
import { refreshFoodFromSourceNow } from '../services/foodSourceSyncService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../services/preferenceService.js', () => ({
  default: {
    getUserPreferences: vi.fn().mockResolvedValue({ language: 'en' }),
  },
}));
vi.mock('../services/customNutrientService.js', () => ({
  default: { getCustomNutrientDefinitions: vi.fn().mockResolvedValue([]) },
}));
vi.mock('../models/foodRepository.js', () => ({
  default: {
    getFoodById: vi.fn(),
    localizeFoodImagesInBackground: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('../services/foodCoreService.js', () => ({
  default: { updateFoodEntriesSnapshotWithCount: vi.fn() },
  FoodEntriesSnapshotUpdateError: class extends Error {
    updatedEntries = 0;
  },
}));
vi.mock('../services/foodProviderRefreshService.js', () => ({
  resolveFoodProviderSource: vi.fn().mockResolvedValue({
    ok: true,
    providerType: 'usda',
    externalId: '2707523',
    providerId: 'prov-1',
  }),
  fetchRefreshedProviderFood: vi.fn().mockResolvedValue({
    default_variant: {
      serving_size: 100,
      serving_unit: 'g',
      calories: 747,
      protein: 9.6,
      carbs: 12.2,
      fat: 73.4,
    },
  }),
}));
vi.mock('../models/foodSourceSyncRepository.js', () => ({
  default: {
    withLockedFoodForSync: vi.fn(),
    applyFoodSourceSyncPlanInTransaction: vi.fn().mockResolvedValue(undefined),
    getFoodRevisionInTransaction: vi.fn().mockResolvedValue({
      foodUpdatedAt: '2026-12-22 00:00:00+00',
      variantUpdatedAt: {},
    }),
    updateOwnMealFoodSnapshotsForFood: vi.fn(),
  },
}));

const food = {
  id: 'food-1',
  user_id: 'user-1',
  name: 'Pecans, salted',
  provider_type: 'usda',
  provider_external_id: '2707523',
  images: ['/uploads/foods/a.jpg'],
};
const storedDefault = {
  id: 'v-g',
  is_default: true,
  serving_size: 100,
  serving_unit: 'g',
  calories: 700,
  protein: 9.6,
  carbs: 12.2,
  fat: 73.4,
};

describe('refreshFoodFromSourceNow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(food as never);
    vi.mocked(
      foodSourceSyncRepository.withLockedFoodForSync
    ).mockImplementation(async (_userId, _foodId, work) => ({
      found: true,
      result: await work({
        client: {} as never,
        food,
        variants: [storedDefault],
      }),
    }));
    vi.mocked(
      foodSourceSyncRepository.updateOwnMealFoodSnapshotsForFood
    ).mockResolvedValue({ updated: 0, skippedConversion: 0 });
  });

  it('reports a saved food as updated when a later meal or diary step fails', async () => {
    vi.mocked(
      foodSourceSyncRepository.updateOwnMealFoodSnapshotsForFood
    ).mockRejectedValue(new Error('meal write failed'));
    vi.mocked(
      foodCoreService.updateFoodEntriesSnapshotWithCount
    ).mockRejectedValue(new Error('diary write failed'));

    const result = await refreshFoodFromSourceNow('user-1', 'food-1', {
      updateDiaryEntries: true,
      syncDiaryPhotos: false,
    });

    expect(
      foodSourceSyncRepository.applyFoodSourceSyncPlanInTransaction
    ).toHaveBeenCalled();
    expect(result).toMatchObject({
      outcome: 'updated',
      servings_updated: 1,
      warnings: ['meal_update_failed', 'diary_update_failed'],
    });
  });

  it('reports a clean sync without warnings', async () => {
    const result = await refreshFoodFromSourceNow('user-1', 'food-1', {
      updateDiaryEntries: false,
      syncDiaryPhotos: false,
    });

    expect(result).toMatchObject({ outcome: 'updated', warnings: [] });
    expect(
      foodCoreService.updateFoodEntriesSnapshotWithCount
    ).not.toHaveBeenCalled();
  });
});
