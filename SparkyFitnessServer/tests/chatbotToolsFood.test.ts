import { vi, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addDays, todayInZone } from '@workspace/shared';
import { buildFoodTools } from '../ai/tools/foodTools.js';
import { manageFoodInput } from '../ai/tools/schemas/food.js';
import foodCoreService from '../services/foodCoreService.js';
import foodEntryService from '../services/foodEntryService.js';
import { createOrReplayMealCopy } from '../services/mealCopyService.js';
import { clearUserTdeeCache } from '../services/AdaptiveTdeeService.js';
import { canAccessUserData } from '../utils/permissionUtils.js';
import mealService from '../services/mealService.js';
import preferenceService from '../services/preferenceService.js';
import { searchProviderFoods } from '../services/externalFoodSearchService.js';
import { fetchProviderFoodDetails } from '../services/foodProviderDetailService.js';
import { mapOpenFoodFactsProduct } from '../integrations/openfoodfacts/openFoodFactsService.js';
import { PARTIAL_SERVING_DATA } from '../utils/foodRanking.js';
import { VALID_PROVIDER_TYPES } from '../constants/foodProviders.js';
import foodRepository from '../models/foodRepository.js';
import { MergeFoodsError } from '../models/foodMerge.js';
import { ValidationError } from '../utils/errors.js';
import type { FoodUsageRow } from '../models/food.js';
import { withFixedActor } from '../db/poolManager.js';
import foodEntryMealRepository from '../models/foodEntryMealRepository.js';
import mealTypeRepository from '../models/mealType.js';
import measurementRepository from '../models/measurementRepository.js';
import hydrationTotalsService from '../services/hydrationTotalsService.js';
import reportRepository from '../models/reportRepository.js';
import externalProviderRepository from '../models/externalProviderRepository.js';
import * as poolManager from '../db/poolManager.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

vi.mock('../services/foodCoreService', () => ({
  default: {
    createFood: vi.fn(),
    getFoodById: vi.fn(),
    updateFood: vi.fn(),
    deleteFood: vi.fn(),
    updateFoodEntriesSnapshot: vi.fn(),
    bulkCreateFoodVariants: vi.fn(),
    getFoodVariantsByFoodId: vi.fn().mockResolvedValue([]),
  },
}));
vi.mock('../services/foodEntryService', () => ({
  default: {
    createFoodEntry: vi.fn(),
    getFoodEntriesByDate: vi.fn(),
    getFoodEntriesByDateRange: vi.fn(),
    createFoodEntryMeal: vi.fn(),
    deleteFoodEntry: vi.fn(),
    deleteFoodEntryMeal: vi.fn(),
    updateFoodEntry: vi.fn(),
    updateFoodEntryMeal: vi.fn(),
    moveFoodEntryMealToMealType: vi.fn(),
    setFoodEntryMealTime: vi.fn(),
    updateFoodEntryMealMetadata: vi.fn(),
    getFoodEntryMealMeta: vi.fn(),
    getFoodEntryMealWithComponents: vi.fn(),
  },
}));
vi.mock('../services/mealCopyService', () => ({
  createOrReplayMealCopy: vi.fn(),
}));
vi.mock('../services/AdaptiveTdeeService', () => ({
  clearUserTdeeCache: vi.fn(),
}));
vi.mock('../utils/permissionUtils', () => ({ canAccessUserData: vi.fn() }));
vi.mock('../services/mealService', () => ({
  default: {
    searchMeals: vi.fn(),
    getMealById: vi.fn(),
    createMeal: vi.fn(),
    createMealFromDiaryEntries: vi.fn(),
    resolveChildMealSnapshot: vi.fn(),
  },
}));
vi.mock('../services/preferenceService', () => ({
  default: {
    getUserPreferences: vi.fn(),
  },
}));
vi.mock('../services/externalFoodSearchService', () => ({
  searchProviderFoods: vi.fn(),
}));
vi.mock('../services/foodProviderDetailService', () => ({
  fetchProviderFoodDetails: vi.fn(),
}));
vi.mock('../models/foodRepository', () => ({
  default: {
    getFoodsWithPagination: vi.fn(),
    countFoods: vi.fn(),
    searchFoodsWithUsage: vi.fn(),
    findDuplicateFoods: vi.fn(),
    mergeFoods: vi.fn(),
    getFoodById: vi.fn(),
    findFoodByBarcode: vi.fn(),
    getFoodEntryById: vi.fn(),
    getFoodVariantById: vi.fn(),
    updateFoodVariant: vi.fn(),
    getFoodVariantsByFoodId: vi.fn(),
    getLatestFoodDiaryPage: vi.fn(),
    getFoodUsage: vi.fn(),
  },
}));
vi.mock('../models/foodEntryMealRepository', () => ({
  default: {
    getFoodEntryMealsByDate: vi.fn(),
    getFoodEntryMealsByDateRange: vi.fn(),
  },
}));
vi.mock('../models/mealType.js', () => ({
  default: {
    getAllMealTypes: vi.fn(),
    getMealTypeById: vi.fn(),
  },
}));
vi.mock('../models/measurementRepository', () => ({
  default: {
    insertWaterIntakeLog: vi.fn(),
    getWaterIntakeByDate: vi.fn(),
    upsertWaterData: vi.fn(),
    incrementWaterData: vi.fn(),
    recomputeWaterAggregate: vi.fn(),
    getWaterTotalsByDateRange: vi.fn(),
    findWaterIntakeLogByClientId: vi.fn(),
  },
}));
vi.mock('../services/hydrationTotalsService', () => ({
  default: {
    resolveWaterTotalsForDate: vi.fn(),
  },
}));
vi.mock('../models/reportRepository', () => ({
  default: {
    getDailyNutritionTotalsRange: vi.fn(),
  },
}));
vi.mock('../models/externalProviderRepository', () => ({
  default: {
    getActiveProvidersByTypes: vi.fn(),
  },
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const opts = toolOpts;
const DB_ERROR_TEXT =
  'Error [DB_ERROR]: A database error occurred.\n\nSuggestion: Do NOT retry the same call — it will fail the same way. Tell the user what failed and stop.';

const FOOD_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';
const MEAL_ID = '44444444-4444-4444-8444-444444444444';
const FOOD_ID_2 = '55555555-5555-4555-8555-555555555555';
const MEAL_TYPE_ID = '66666666-6666-4666-8666-666666666666';

const COPY_OWNER = '77777777-7777-4777-8777-777777777777';
const COPY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOOD_PROVIDER_TYPES = [...VALID_PROVIDER_TYPES];

const eggsRow = {
  id: FOOD_ID,
  name: 'Eggs',
  brand: 'Farm Fresh',
  user_id: 'user-1',
  default_variant: {
    id: VARIANT_ID,
    serving_size: 100,
    serving_unit: 'g',
    calories: 155,
    protein: 13,
    carbs: 1.1,
    fat: 11,
    saturated_fat: 3.3,
    polyunsaturated_fat: null,
    monounsaturated_fat: null,
    trans_fat: null,
    cholesterol: 373,
    sodium: 124,
    potassium: null,
    dietary_fiber: 0,
    sugars: 1.1,
    vitamin_a: null,
    vitamin_c: null,
    calcium: null,
    iron: null,
    glycemic_index: null,
  },
};

const eggsUsageRow: FoodUsageRow = {
  ...eggsRow,
  barcode: null,
  is_custom: true,
  shared_with_public: false,
  provider_external_id: null,
  provider_type: null,
  provider_verified: false,
  images: [],
  notes: null,
  fruit_veg_legume_percent: null,
  provider_nutriscore_grade: null,
  nutri_score_category: null,
  times_used: 0,
  last_used: null,
};

let tools: ReturnType<typeof buildFoodTools>;

beforeEach(() => {
  vi.clearAllMocks();
  // Usage-aware search reads the same rows the plain search mocks return,
  // none of them logged, unless a test sets its own. An exact search keeps
  // the rows whose name is equal, as the SQL does.
  vi.mocked(foodRepository.searchFoodsWithUsage).mockImplementation(
    async (userId, options) => {
      if (options.exactName) {
        const all = ((await foodRepository.getFoodsWithPagination(
          options.searchTerm,
          null,
          userId,
          500,
          0,
          null
        )) ?? []) as any[];
        const rows = all
          .filter(
            (row) =>
              String(row.name).toLowerCase() ===
              String(options.searchTerm).toLowerCase()
          )
          .map((row) => ({ times_used: 0, last_used: null, ...row }))
          .filter((row) => !options.usedOnly || row.times_used > 0);
        return {
          rows: rows.slice(options.offset, options.offset + options.limit),
          totalCount: rows.length,
          usedCount: rows.filter((row) => row.times_used > 0).length,
        };
      }
      const rows = await foodRepository.getFoodsWithPagination(
        options.searchTerm,
        null,
        userId,
        options.limit,
        options.offset,
        null
      );
      return {
        rows: (rows ?? []).map((row: any) => ({
          times_used: 0,
          last_used: null,
          ...row,
        })),
        totalCount: (await foodRepository.countFoods(
          options.searchTerm,
          null,
          userId
        )) as number,
        usedCount: 0,
      };
    }
  );
  vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
    energy_unit: 'kcal',
    water_display_unit: 'ml',
  });
  vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue(
    undefined as any
  );
  vi.mocked(foodRepository.getFoodEntryById).mockResolvedValue({
    quantity: 100,
    serving_size: 100,
    serving_unit: 'g',
  });
  vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
    { id: 'default-id', name: 'Breakfast', sort_order: 1, user_id: null },
    { id: 'lunch-id', name: 'Lunch', sort_order: 2, user_id: null },
    { id: 'dinner-id', name: 'Dinner', sort_order: 3, user_id: null },
    { id: 'snacks-id', name: 'Snacks', sort_order: 4, user_id: null },
    {
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
      sort_order: 5,
      user_id: 'user-1',
    },
  ]);
  tools = buildFoodTools('user-1', 'UTC');
});

describe('sparky_manage_food validation', () => {
  it('renders zod issues plus a corrective retry example for a missing per-action field', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition' },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: lookup_food_nutrition call was invalid — food_name: Invalid input: expected string, received undefined. Retry sparky_manage_food with all required fields, for example: {"action":"lookup_food_nutrition","food_name":"banana"}'
    );
  });

  // Regression for the observed small-model failure: create_food with no
  // food_name and a date under the wrong key (source_date). The date is
  // remapped to entry_date and the error carries a copyable retry example
  // that keeps the model's own nutrition values.
  it('remaps a misfiled source_date and returns a retry example preserving provided args', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        unit: 'serving',
        meal_type: 'breakfast',
        calories: 160,
        protein: 1,
        carbs: 16,
        fat: 10,
        source_date: '2026-06-11',
      },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: create_food call was invalid — food_name: Invalid input: expected string, received undefined. Retry sparky_manage_food with all required fields, for example: {"action":"create_food","food_name":"banana","calories":160,"protein":1,"carbs":16,"fat":10,"unit":"serving","meal_type":"breakfast","entry_date":"2026-06-11"}'
    );
  });

  it('accepts published fields and drops those belonging to another action', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: 'piece-variant', serving_size: 1, serving_unit: 'piece' },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      manageFoodInput.parse({
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 2,
        unit: 'piece',
        meal_type: 'breakfast',
        entry_date: '2026-06-11',
        calories: 155,
      }),
      opts
    );

    expect(result).toBe(
      '✅ Logged "Eggs" (2 piece) for Breakfast on 2026-06-11.'
    );
  });

  // entry_time is a real column the web writes, but no tool schema had the
  // field — so every chatbot-logged entry landed with a NULL time and sorted
  // differently in the diary than the same entry made from the web.
  it('persists entry_time when the user states a time', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: 'piece-variant', serving_size: 1, serving_unit: 'piece' },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      food_name: 'Eggs',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 2,
        unit: 'piece',
        meal_type: 'breakfast',
        entry_date: '2026-06-11',
        entry_time: '08:30',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_time: '08:30' })
    );
  });

  it('leaves entry_time undefined when no time was given', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: 'piece-variant', serving_size: 1, serving_unit: 'piece' },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      food_name: 'Eggs',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 2,
        unit: 'piece',
        meal_type: 'breakfast',
        entry_date: '2026-06-11',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_time: undefined })
    );
  });
});

describe('list_meal_types', () => {
  it('lists built-in and custom meal types using the REST repository contract', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      { id: 'default-id', name: 'Breakfast', sort_order: 1, user_id: null },
      {
        id: MEAL_TYPE_ID,
        name: 'Second breakfast',
        sort_order: 2,
        user_id: 'user-1',
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'list_meal_types' },
      opts
    );

    expect(result).toBe(
      `[{"id":"default-id","name":"Breakfast","sort_order":1},{"id":"${MEAL_TYPE_ID}","name":"Second breakfast","sort_order":2}]`
    );
  });

  it('filters out meal types with is_visible: false', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      {
        id: 'default-id',
        name: 'Breakfast',
        sort_order: 1,
        is_visible: true,
        user_id: null,
      },
      {
        id: MEAL_TYPE_ID,
        name: 'Second breakfast',
        sort_order: 2,
        is_visible: true,
        user_id: 'user-1',
      },
      {
        id: 'hidden-id',
        name: 'Hidden meal',
        sort_order: 5,
        is_visible: false,
        user_id: null,
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'list_meal_types' },
      opts
    );

    expect(result).toBe(
      `[{"id":"default-id","name":"Breakfast","sort_order":1},{"id":"${MEAL_TYPE_ID}","name":"Second breakfast","sort_order":2}]`
    );
    expect(result).not.toContain('Hidden meal');
  });
});

describe('lookup_food_nutrition', () => {
  it('tells the AI to quote a USDA name only when it holds search syntax', () => {
    const { description } = tools.sparky_manage_food;

    expect(description).toContain(
      'send an exact food name unchanged when it has only letters, numbers, spaces, commas, periods, apostrophes and %, and no AND, OR or NOT in capitals'
    );
    expect(description).toContain(
      'Otherwise wrap the whole name in double quotes and write any " inside it as \\"'
    );
    expect(description).toContain(
      'with provider_type "usda" quote such a name'
    );
  });

  it('marks an internal match whose values are an AI estimate', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      {
        ...eggsRow,
        default_variant: {
          ...eggsRow.default_variant,
          source: 'ai_estimate',
          ai_confidence: 'medium',
        },
      },
    ] as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'Eggs' },
      opts
    );

    expect(result).toContain(
      '  Serving Size: 100 g\n  Source: AI estimate (medium confidence)\n'
    );
  });

  it('returns the internal match without touching external providers', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
      { ...eggsRow, id: FOOD_ID_2, name: 'eggs', brand: 'Other Farm' },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'Eggs' },
      opts
    );

    expect(result).toBe(
      `### Found match in **internal**:\n**Eggs** (Farm Fresh)\n  Serving Size: 100 g\n  Energy: 155 kcal\n  Macros: Protein: 13g | Carbs: 1.1g | Fat: 11g\n  Details: Fiber: 0g | Sugar: 1.1g | Sodium: 124mg | SatFat: 3.3g\n  Available Serving Units: 100 g\n  ID: ${FOOD_ID}\n\n**Other Alternatives found:**\n- **eggs** (Other Farm) (100 g: 155 kcal) ID: ${FOOD_ID_2}`
    );
    expect(searchProviderFoods).not.toHaveBeenCalled();
  });

  it('rounds float noise in the match and its alternatives', async () => {
    const noisy = {
      ...eggsRow.default_variant,
      serving_size: '100.00',
      calories: 155.00000000000003,
      protein: 13.000000000000002,
      sodium: 124.00000000000001,
    };
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { ...eggsRow, default_variant: noisy, variants: [noisy] },
      {
        ...eggsRow,
        id: FOOD_ID_2,
        name: 'eggs',
        brand: 'Other Farm',
        default_variant: noisy,
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'Eggs' },
      opts
    );

    expect(result).toContain('Serving Size: 100 g');
    expect(result).toContain('Energy: 155 kcal');
    expect(result).toContain('Protein: 13g');
    expect(result).toContain('Sodium: 124mg');
    expect(result).toContain('Available Serving Units: 100 g');
    expect(result).toContain('(100 g: 155 kcal)');
  });

  it('cascades through active providers in order and appends OpenFoodFacts', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [],
      pagination: { page: 1, pageSize: 20, totalCount: 0, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'dragonfruit smoothie' },
      opts
    );

    expect(result).toBe(
      'No verified match is available for "dragonfruit smoothie". If the user asked for an estimate, use create_food with estimated values and estimate_confidence. Otherwise try another provider or official source (up to three candidates), then ask for the label or portion weight. Do not invent nutrition.'
    );
    expect(
      externalProviderRepository.getActiveProvidersByTypes
    ).toHaveBeenCalledWith('user-1', FOOD_PROVIDER_TYPES);
    expect(searchProviderFoods).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'usda',
      'dragonfruit smoothie',
      { providerId: 'prov-1' }
    );
    expect(searchProviderFoods).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'openfoodfacts',
      'dragonfruit smoothie',
      { providerId: undefined }
    );
  });

  it('renders a provider match with external id and alternatives', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Apple',
          provider_external_id: '171688',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 52,
            protein: 0.3,
            carbs: 14,
            fat: 0.2,
            saturated_fat: null,
            dietary_fiber: 2.4,
            sugars: 10,
            sodium: 1,
          },
        },
        {
          name: 'Apple juice',
          default_variant: {
            serving_size: 240,
            serving_unit: 'ml',
            calories: 110,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 2, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'apple' },
      opts
    );

    expect(result).toBe(
      '### Found match in **usda**:\n**Apple**\n  Serving Size: 100 g\n  Energy: 52 kcal\n  Macros: Protein: 0.3g | Carbs: 14g | Fat: 0.2g\n  Details: Fiber: 2.4g | Sugar: 10g | Sodium: 1mg | SatFat: 0g\n  Available Serving Units: 100 g\n  External ID: 171688\n\n**Other Alternatives found:**\n- **Apple juice** (240 ml: 110 kcal)\n\nNote: this external result is not saved in the food database yet. To save and log it in one step, call sparky_manage_food with: {"action":"log_external_food","food_name":"Apple","provider_type":"usda","external_id":"171688","quantity":1,"meal_type":"<breakfast|lunch|dinner|snacks>"} (adjust quantity and meal_type). Do NOT pass the External ID as food_id.'
    );
  });

  // USDA's phrase search can return a near-identical name first. When the AI
  // quoted a name for its search syntax, only the exact name contains the
  // query once unquoted, so it ranks first.
  it.each([
    {
      quoted: '"Turkey, ground, 93% lean/ 7% fat, raw"',
      results: [
        'Turkey, ground, 93% lean, 7% fat, raw',
        'Turkey, ground, 93% lean/ 7% fat, raw',
      ],
      first: 'Turkey, ground, 93% lean/ 7% fat, raw',
    },
    {
      quoted: '"Beef, trimmed to 1/8\\" fat, raw"',
      results: [
        'Beef, trimmed to 1/8 fat, raw',
        'Beef, trimmed to 1/8" fat, raw',
      ],
      first: 'Beef, trimmed to 1/8" fat, raw',
    },
  ])(
    'ranks the quoted USDA name $quoted by the name inside the quotes',
    async ({ quoted, results, first }) => {
      vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
      vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
      vi.mocked(
        externalProviderRepository.getActiveProvidersByTypes
      ).mockResolvedValue([
        { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
      ]);
      const variant = { serving_size: 100, serving_unit: 'g', calories: 150 };
      vi.mocked(searchProviderFoods).mockResolvedValue({
        foods: results.map((name, i) => ({
          name,
          provider_external_id: String(i + 1),
          default_variant: variant,
        })),
        pagination: { page: 1, pageSize: 20, totalCount: 2, hasMore: false },
      });

      const result = await tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: quoted,
          provider_type: 'usda',
        },
        opts
      );

      expect(vi.mocked(searchProviderFoods).mock.calls[0][2]).toBe(quoted);
      expect(result).toContain(`### Found match in **usda**:\n**${first}**`);
    }
  );

  // Only names the tool text has the AI quote are unquoted for ranking; any
  // other quoted query ranks as it did before.
  it("leaves the provider's order alone for a quoted name with no search syntax", async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    const variant = { serving_size: 100, serving_unit: 'g', calories: 150 };
    const results = ['Apple juice', 'Apple'];
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: results.map((name, i) => ({
        name,
        provider_external_id: String(i + 1),
        default_variant: variant,
      })),
      pagination: { page: 1, pageSize: 20, totalCount: 2, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: '"Apple"',
        provider_type: 'usda',
      },
      opts
    );

    expect(result).toContain(`### Found match in **usda**:\n**${results[0]}**`);
  });

  it('continues past a failing provider to the next one', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'fatsecret', provider_name: 'FatSecret' },
    ]);
    vi.mocked(searchProviderFoods)
      .mockRejectedValueOnce(new Error('provider exploded'))
      .mockResolvedValueOnce({
        foods: [
          {
            name: 'Apple',
            default_variant: {
              serving_size: 100,
              serving_unit: 'g',
              calories: 52,
              protein: 0.3,
              carbs: 14,
              fat: 0.2,
            },
          },
        ],
        pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
      });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'apple' },
      opts
    );

    expect(result).toBe(
      '### Found match in **openfoodfacts**:\n**Apple**\n  Serving Size: 100 g\n  Energy: 52 kcal\n  Macros: Protein: 0.3g | Carbs: 14g | Fat: 0.2g\n  Available Serving Units: 100 g\n\nNote: this external result is not saved in the food database yet. To save and log it in one step, call sparky_manage_food with: {"action":"log_external_food","food_name":"Apple","provider_type":"openfoodfacts","quantity":100,"unit":"g","meal_type":"<breakfast|lunch|dinner|snacks>"} (adjust quantity and meal_type). Do NOT pass the External ID as food_id.'
    );
  });

  // Providers (USDA especially) rank branded snack products above the plain
  // whole food a user almost always means. The cascade re-ranks so the whole
  // food becomes the primary match and the branded item drops to alternatives.
  it('ranks the whole food ahead of a branded product with the same name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'BANANA',
          brand: "BETTER'N PEANUT BUTTER",
          provider_external_id: '2012128',
          default_variant: {
            serving_size: 32,
            serving_unit: 'g',
            calories: 100,
            protein: 4,
            carbs: 13,
            fat: 2,
          },
        },
        {
          name: 'Banana, raw',
          provider_external_id: '1105073',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 89,
            protein: 1.1,
            carbs: 23,
            fat: 0.3,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 2, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'banana' },
      opts
    );

    // Whole food is the headline match; the branded product is demoted.
    expect(result).toContain('### Found match in **usda**:\n**Banana, raw**');
    expect(result).toContain('External ID: 1105073');
    expect(result).toContain("**BANANA** (BETTER'N PEANUT BUTTER)");
    // And the copyable log example points at the whole food.
    expect(result).toContain(
      '"food_name":"Banana, raw","provider_type":"usda","external_id":"1105073"'
    );
  });

  // A provider default variant with an implausible serving unit (a food
  // portion in milligrams) is skipped in favor of a sane one.
  it('skips an implausible mg serving variant when displaying a match', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Egg, whole',
          provider_external_id: '748967',
          default_variant: {
            serving_size: 28,
            serving_unit: 'mg',
            calories: 0,
            protein: 0,
            carbs: 0,
            fat: 0,
            is_default: true,
          },
          variants: [
            {
              serving_size: 28,
              serving_unit: 'mg',
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
              is_default: true,
            },
            {
              serving_size: 100,
              serving_unit: 'g',
              calories: 148,
              protein: 13,
              carbs: 1,
              fat: 10,
              is_default: false,
            },
          ],
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'egg' },
      opts
    );

    expect(result).toContain('Serving Size: 100 g');
    expect(result).toContain('Energy: 148 kcal');
    expect(result).not.toContain('28 mg');
  });

  it('lists a failing provider type once and only offers an estimate after asking', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA 1' },
      { id: 'prov-2', provider_type: 'usda', provider_name: 'USDA 2' },
    ]);
    vi.mocked(searchProviderFoods).mockRejectedValue(new Error('down'));

    const result = (await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'apple' },
      opts
    )) as string;

    expect(result).toContain(
      'one or more providers failed (usda, openfoodfacts).'
    );
    expect(result).toContain(
      'ask whether they still want a labelled estimate before logging one'
    );
    expect(result).not.toContain('create_food');
  });

  it('reports provider failure without authorizing invented nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([]);
    vi.mocked(searchProviderFoods).mockRejectedValue(
      new Error('Missing providerId query parameter')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'apple',
        provider_type: 'usda',
      },
      opts
    );

    expect(result).toBe(
      'No verified match is available for "apple"; one or more providers failed (usda). Try another provider or official source (up to three candidates), then ask for the label or portion weight. If the user explicitly asked for an estimate, tell them the lookup is unavailable and ask whether they still want a labelled estimate before logging one. Do not invent nutrition.'
    );
    // An outage must not point the model at an estimate.
    expect(result).not.toContain('create_food');
    // Explicit provider bypasses the internal search entirely.
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    expect(searchProviderFoods).toHaveBeenCalledTimes(1);
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'usda',
      'apple',
      { providerId: undefined }
    );
  });

  it('reports an explicit internal miss without querying providers', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'nope',
        provider_type: 'internal',
      },
      opts
    );

    expect(result).toContain('No verified match is available for "nope"');
    expect(searchProviderFoods).not.toHaveBeenCalled();
  });

  it('supports explicit provider_type: "swissfood" in lookup_food_nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-swiss',
        provider_type: 'swissfood',
        provider_name: 'Swiss Food DB',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Appenzeller Cheese',
          provider_external_id: 'swiss-101',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 395,
            protein: 25,
            carbs: 0,
            fat: 32,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'Appenzeller',
        provider_type: 'swissfood',
      },
      opts
    );

    expect(result).toContain('Found match in **swissfood**');
    expect(result).toContain('Appenzeller Cheese');
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'swissfood',
      'Appenzeller',
      { providerId: 'prov-swiss' }
    );
  });

  it('supports explicit provider_type: "livsmedelsverket" in lookup_food_nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-slv',
        provider_type: 'livsmedelsverket',
        provider_name: 'Swedish Food Agency (Livsmedelsverket)',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Knäckebröd råg',
          provider_external_id: 'slv-101',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 350,
            protein: 10,
            carbs: 65,
            fat: 2,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'Knäckebröd',
        provider_type: 'livsmedelsverket',
      },
      opts
    );

    expect(result).toContain('Found match in **livsmedelsverket**');
    expect(result).toContain('Knäckebröd råg');
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'livsmedelsverket',
      'Knäckebröd',
      { providerId: 'prov-slv' }
    );
  });

  it('supports explicit provider_type: "cooktool" in lookup_food_nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-cooktool',
        provider_type: 'cooktool',
        provider_name: 'CookTool',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Bananas, raw',
          provider_external_id: 'ing:6433',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 89,
            protein: 1.1,
            carbs: 22.8,
            fat: 0.3,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'Bananas',
        provider_type: 'cooktool',
      },
      opts
    );

    expect(result).toContain('Found match in **cooktool**');
    expect(result).toContain('Bananas, raw');
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'cooktool',
      'Bananas',
      { providerId: 'prov-cooktool' }
    );
  });

  it('supports explicit provider_type: "nutrientgraph" in lookup_food_nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-ng',
        provider_type: 'nutrientgraph',
        provider_name: 'NutrientGraph',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Potato, peeled, raw',
          provider_external_id: 'ciqual:4008',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 80,
            protein: 2,
            carbs: 17,
            fat: 0.1,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'Potato',
        provider_type: 'nutrientgraph',
      },
      opts
    );

    expect(result).toContain('Found match in **nutrientgraph**');
    expect(result).toContain('Potato, peeled, raw');
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'nutrientgraph',
      'Potato',
      { providerId: 'prov-ng' }
    );
  });

  it('supports explicit provider_type: "food-info" in lookup_food_nutrition', async () => {
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-fi',
        provider_type: 'food-info',
        provider_name: 'Food Info',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [
        {
          name: 'Bananas, overripe, raw',
          provider_external_id: '790774',
          default_variant: {
            serving_size: 100,
            serving_unit: 'g',
            calories: 85,
            protein: 0.7,
            carbs: 20.1,
            fat: 0.2,
          },
        },
      ],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'lookup_food_nutrition',
        food_name: 'Banana',
        provider_type: 'food-info',
      },
      opts
    );

    expect(result).toContain('Found match in **food-info**');
    expect(result).toContain('Bananas, overripe, raw');
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'food-info',
      'Banana',
      { providerId: 'prov-fi' }
    );
  });
});

describe('barcode metadata', () => {
  it('stores a leading-zero barcode while creating a food', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola Bar',
      default_variant: {
        id: VARIANT_ID,
        calories: 250,
        serving_size: 100,
        serving_unit: 'g',
      },
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Granola Bar',
        barcode: '0012345678901',
        calories: 250,
        protein: 12,
        carbs: 30,
        fat: 8,
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ barcode: '0012345678901' })
    );
  });

  it('updates barcode metadata without changing a variant or diary history', async () => {
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola Bar',
      barcode: '0012345678901',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'set_food_barcode',
        food_id: FOOD_ID,
        barcode: '0012345678901',
      },
      opts
    );

    expect(result).toContain(
      'Barcode for "Granola Bar" updated to 0012345678901.'
    );
    expect(foodCoreService.updateFood).toHaveBeenCalledWith('user-1', FOOD_ID, {
      barcode: '0012345678901',
    });
    expect(foodEntryService.updateFoodEntry).not.toHaveBeenCalled();
  });

  it('infers barcode metadata editing before the generic food-id deletion intent', async () => {
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola Bar',
      barcode: '0012345678901',
    });

    const result = await tools.sparky_manage_food.execute!(
      { food_id: FOOD_ID, barcode: '0012345678901' },
      opts
    );

    expect(result).toContain(
      'Barcode for "Granola Bar" updated to 0012345678901.'
    );
    expect(foodCoreService.updateFood).toHaveBeenCalledWith('user-1', FOOD_ID, {
      barcode: '0012345678901',
    });
    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
  });

  it('does not update barcode metadata when the food is not writable', async () => {
    vi.mocked(foodCoreService.updateFood).mockRejectedValueOnce(
      new Error('Forbidden: You do not have permission to update this food.')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'set_food_barcode',
        food_id: FOOD_ID,
        barcode: '0012345678901',
      },
      opts
    );

    expect(result).toContain(
      'Forbidden: You do not have permission to update this food.'
    );
  });
});

describe('log_food', () => {
  // Regression: logFoodSchema is strict, so is_quick_food used to be stripped
  // before the handler ran and the request vanished without a word. log_food
  // only ever logs a food that is already saved, so the flag must be reported
  // as not applied — never used to hide the existing food.
  it('reports Quick Add as not applied instead of dropping it', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 2,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
        is_quick_food: true,
      },
      opts
    );

    expect(result).toContain(
      'Quick Add was not applied because this food is already in your food list.'
    );
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).toHaveBeenCalled();
  });

  it('normalizes 75 g and 0.75 explicit servings to the same stored amount and nutrition', async () => {
    const lentils = {
      ...eggsRow,
      name: 'Lentils, dry',
      default_variant: {
        ...eggsRow.default_variant,
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 351,
        protein: 23.6,
        carbs: 62.2,
        fat: 1.9,
      },
    };
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      lentils,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      lentils.default_variant,
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Lentils, dry',
    });

    const gramsResult = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Lentils, dry',
        quantity: 75,
        unit: 'g',
        meal_type: 'breakfast',
        entry_date: '2026-09-15',
      },
      opts
    );
    const servingResult = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Lentils, dry',
        quantity: 0.75,
        unit: 'serving',
        meal_type: 'breakfast',
        entry_date: '2026-09-15',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 75, unit: 'g' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 75, unit: 'g' })
    );
    expect(gramsResult).toContain('Consumed: 263 kcal | P 17.7g');
    expect(servingResult).toContain('Consumed: 263 kcal | P 17.7g');
  });

  it('converts compatible mass and volume units but never grams to millilitres', async () => {
    const liquid = {
      ...eggsRow,
      name: 'Soup',
      default_variant: {
        ...eggsRow.default_variant,
        serving_size: 250,
        serving_unit: 'ml',
      },
    };
    vi.mocked(foodRepository.getFoodsWithPagination)
      .mockResolvedValueOnce([eggsRow])
      .mockResolvedValueOnce([liquid]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId)
      .mockResolvedValueOnce([eggsRow.default_variant])
      .mockResolvedValueOnce([liquid.default_variant]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Food',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 0.075,
        unit: 'kg',
        meal_type: 'breakfast',
      },
      opts
    );
    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Soup',
        quantity: 0.5,
        unit: 'l',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 75, unit: 'g' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 500, unit: 'ml' })
    );
  });

  it('rejects a legacy unit that embeds a reference serving size', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 75,
        unit: '100 g',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toContain('Unit "100 g" is ambiguous');
  });

  it('reports the legacy meal_type name when resolution fails', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 1,
        unit: 'serving',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toContain('Meal type "breakfast" was not found');
    expect(result).not.toContain('Meal type "undefined"');
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // The legacy meal_type fallback must only resolve to system defaults
  // (user_id IS NULL). A user-defined type may share a name with a system
  // default (uniqueness is per (name, user_id)); custom types are selected
  // exclusively through meal_type_id.
  it('resolves legacy meal_type only to system defaults, not same-named custom types', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      {
        id: 'custom-breakfast-id',
        name: 'Breakfast',
        sort_order: 0,
        user_id: 'user-1',
      },
      { id: 'default-id', name: 'Breakfast', sort_order: 1, user_id: null },
    ]);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      {
        ...eggsRow,
        name: 'eggs',
        default_variant: {
          ...eggsRow.default_variant,
          serving_size: 1,
          serving_unit: 'serving',
        },
      },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 1,
        unit: 'serving',
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "eggs" (1 serving) for Breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ meal_type_id: 'default-id' })
    );
  });

  it('logs to a custom meal type by ID and gives the ID precedence over the legacy name', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        food_id: FOOD_ID,
        quantity: 1,
        meal_type_id: MEAL_TYPE_ID,
        meal_type: 'snacks',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "Eggs" (100 g) for Second breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        meal_type_id: MEAL_TYPE_ID,
      })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.not.objectContaining({ meal_type: expect.anything() })
    );
  });

  it('resolves the food by exact name and logs with the default variant', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      {
        ...eggsRow,
        name: 'eggs',
        default_variant: {
          ...eggsRow.default_variant,
          serving_size: 1,
          serving_unit: 'serving',
        },
      },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        quantity: 2,
        unit: 'serving',
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "eggs" (2 serving) for Breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        entry_date: '2026-06-10',
        quantity: 2,
        unit: 'serving',
        meal_type_id: 'default-id',
      }
    );
  });

  it('points to lookup + log_external_food when no food matches the name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Unicorn Steak',
        quantity: 1,
        unit: 'serving',
        meal_type: 'dinner',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Food "Unicorn Steak" not found in the database. Call lookup_food_nutrition first to search external providers, for example: {"action":"lookup_food_nutrition","food_name":"Unicorn Steak"}. If it returns an external match, log it with log_external_food; otherwise research a verified source or ask for the label.'
    );
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // Regression: models paste a lookup result's provider "External ID" (e.g. a
  // USDA FDC id like '2058078') into food_id. That must fall back to name
  // resolution, not blow up on UUID validation.
  it('ignores a non-UUID food_id (provider External ID) and resolves by name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: 'serving-variant', serving_size: 1, serving_unit: 'serving' },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: '2058078',
        quantity: 2,
        unit: 'serving',
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "Eggs" (200 g) for Breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ food_id: FOOD_ID })
    );
  });

  it('returns a chat-visible correction for a non-UUID food_id without a food_name', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_food',
        food_id: '2058078',
      },
      opts
    );

    expect(result).toBe(
      "Error [VALIDATION]: food_id '2058078' is not an internal food UUID — External IDs from lookup_food_nutrition results cannot be logged directly. Retry with log_external_food, passing the food_name (and optionally external_id '2058078') plus quantity and meal_type."
    );
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // Regression: after a lookup returns an internal ID, models log with just
  // (food_id, quantity, meal_type). unit must default to the food's serving
  // unit and entry_date to today — requiring them dead-ended small models.
  it('logs with only food_id/quantity/meal_type, defaulting unit and date', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_id: FOOD_ID,
        quantity: 1,
        meal_type: 'breakfast',
      },
      opts
    );

    const today = todayInZone('UTC');
    expect(result).toContain(
      `✅ Logged "Eggs" (100 ${eggsRow.default_variant.serving_unit}) for Breakfast on ${today}.`
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        unit: eggsRow.default_variant.serving_unit,
        entry_date: today,
      })
    );
  });

  it('logs with only food_id/meal_type, defaulting quantity, unit, and date', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_id: FOOD_ID,
        meal_type: 'breakfast',
      },
      opts
    );

    const today = todayInZone('UTC');
    expect(result).toContain(
      `✅ Logged "Eggs" (100 ${eggsRow.default_variant.serving_unit}) for Breakfast on ${today}.`
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        quantity: 100,
        unit: eggsRow.default_variant.serving_unit,
        entry_date: today,
      })
    );
  });

  it('uses each variant reference serving as the omitted-unit default', async () => {
    const oneGram = {
      ...eggsRow,
      default_variant: {
        ...eggsRow.default_variant,
        serving_size: 1,
        serving_unit: 'g',
      },
    };
    const thirtyGrams = {
      ...eggsRow,
      default_variant: {
        ...eggsRow.default_variant,
        serving_size: 30,
        serving_unit: 'g',
      },
    };
    vi.mocked(foodRepository.getFoodById)
      .mockResolvedValueOnce(oneGram)
      .mockResolvedValueOnce(thirtyGrams);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    await tools.sparky_manage_food.execute!(
      { action: 'log_food', food_id: FOOD_ID, meal_type: 'breakfast' },
      opts
    );
    await tools.sparky_manage_food.execute!(
      { action: 'log_food', food_id: FOOD_ID, meal_type: 'breakfast' },
      opts
    );
    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_id: FOOD_ID,
        quantity: 1,
        unit: 'g',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(
      vi.mocked(foodEntryService.createFoodEntry).mock.calls[0]?.[2]
    ).toMatchObject({
      quantity: 1,
      unit: 'g',
    });
    expect(
      vi.mocked(foodEntryService.createFoodEntry).mock.calls[1]?.[2]
    ).toMatchObject({
      quantity: 30,
      unit: 'g',
    });
    expect(
      vi.mocked(foodEntryService.createFoodEntry).mock.calls[2]?.[2]
    ).toMatchObject({
      quantity: 1,
      unit: 'g',
    });
  });

  // A no-action call shaped like a log (food_id + quantity + meal_type) must
  // infer log_food — it used to fall through to the bare-food_id branch and
  // infer delete_food.
  it('infers log_food (not delete_food) for food_id + quantity + meal_type without action', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      { food_id: FOOD_ID, quantity: 2, meal_type: 'lunch' },
      opts
    );

    expect(result).toContain('✅ Logged "Eggs"');
    expect(foodEntryService.createFoodEntry).toHaveBeenCalled();
  });

  it('infers log_food (not update_food) for food_id + brand + meal_type from a search result', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      { food_id: FOOD_ID, brand: 'Bio', quantity: 2, meal_type: 'lunch' },
      opts
    );

    expect(result).toContain('✅ Logged "Eggs"');
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
  });

  it('uses an explicit food_id and resolves its default variant', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 100,
        unit: 'g',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "Eggs" (100 g) for Lunch on 2026-06-10.'
    );
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    expect(foodRepository.getFoodById).toHaveBeenCalledWith(FOOD_ID, 'user-1');
  });

  it('uses a matching unit variant instead of the default to avoid over-scaling calories', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      ...eggsRow,
      default_variant: {
        ...eggsRow.default_variant,
        id: 'serving-variant',
        serving_size: 1,
        serving_unit: 'serving',
      },
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      {
        ...eggsRow.default_variant,
        id: 'serving-variant',
        serving_size: 1,
        serving_unit: 'serving',
      },
      {
        ...eggsRow.default_variant,
        id: 'grams-variant',
        serving_size: 100,
        serving_unit: 'g',
      },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 100,
        unit: 'g',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      '✅ Logged "Eggs" (100 g) for Lunch on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        variant_id: 'grams-variant',
        quantity: 100,
        unit: 'g',
      })
    );
  });

  it('matches plural count and volume units to singular variant units', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      ...eggsRow,
      default_variant: {
        ...eggsRow.default_variant,
        id: 'cup-variant',
        serving_size: 1,
        serving_unit: 'cup',
      },
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      {
        ...eggsRow.default_variant,
        id: 'piece-variant',
        serving_size: 1,
        serving_unit: 'piece',
      },
      {
        ...eggsRow.default_variant,
        id: 'cup-variant',
        serving_size: 1,
        serving_unit: 'cup',
      },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const pieceResult = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 2,
        unit: 'pieces',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );
    const cupResult = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 1,
        unit: 'cups',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(pieceResult).toContain(
      '✅ Logged "Eggs" (2 piece) for Lunch on 2026-06-10.'
    );
    expect(cupResult).toContain(
      '✅ Logged "Eggs" (1 cup) for Lunch on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      1,
      'user-1',
      'user-1',
      expect.objectContaining({
        variant_id: 'piece-variant',
        quantity: 2,
        unit: 'piece',
      })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenNthCalledWith(
      2,
      'user-1',
      'user-1',
      expect.objectContaining({
        variant_id: 'cup-variant',
        quantity: 1,
        unit: 'cup',
      })
    );
  });

  it('rejects mismatched units when no matching variant is available', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      ...eggsRow,
      default_variant: {
        ...eggsRow.default_variant,
        serving_size: 1,
        serving_unit: 'serving',
      },
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 100,
        unit: 'g',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      'Cannot safely convert 100 g to a verified reference serving'
    );
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('maps a snapshotting failure to a validation error with the service message', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockRejectedValue(
      new Error('Food or variant not found for snapshotting.')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: 'Eggs',
        food_id: FOOD_ID,
        quantity: 1,
        unit: 'g',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Food or variant not found for snapshotting.'
    );
  });
});

// A chat-logged food with no entry_time landed as NULL, which the caffeine
// kinetics estimate (services/caffeineKineticsService.ts) then had to guess
// at -- the meal's default time, or noon -- instead of the time the dose was
// actually taken. log_food, log_external_food, and create_food all route
// through resolveEntryTime, which mirrors the web/mobile prefill: "now" when
// logging for today, otherwise the meal's own default_time, otherwise unset.
describe('entry_time defaults when the model omits one', () => {
  it("log_food defaults to 'now' in the user's timezone when logging for today", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-10T14:32:00Z'));
    try {
      vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
        id: MEAL_TYPE_ID,
        name: 'Lunch',
        default_time: null,
      });
      vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
      vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
        id: ENTRY_ID,
        food_name: 'Eggs',
      });

      await tools.sparky_manage_food.execute!(
        {
          action: 'log_food',
          food_id: FOOD_ID,
          quantity: 1,
          meal_type_id: MEAL_TYPE_ID,
          // No entry_date -> defaults to today, no entry_time.
        },
        opts
      );

      expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
        'user-1',
        'user-1',
        expect.objectContaining({ entry_time: '14:32' })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('log_food falls back to the meal default_time for a non-today date', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Lunch',
      default_time: '12:30:00',
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_id: FOOD_ID,
        quantity: 1,
        meal_type_id: MEAL_TYPE_ID,
        entry_date: '2026-01-01',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_time: '12:30' })
    );
  });

  it('log_food leaves entry_time unset for a non-today date with no meal default_time', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Lunch',
      default_time: null,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_id: FOOD_ID,
        quantity: 1,
        meal_type_id: MEAL_TYPE_ID,
        entry_date: '2026-01-01',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_time: undefined })
    );
  });

  it('an explicit entry_time always wins, even when logging for today', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-10T14:32:00Z'));
    try {
      vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
        id: MEAL_TYPE_ID,
        name: 'Lunch',
        default_time: null,
      });
      vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
      vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
        id: ENTRY_ID,
        food_name: 'Eggs',
      });

      await tools.sparky_manage_food.execute!(
        {
          action: 'log_food',
          food_id: FOOD_ID,
          quantity: 1,
          meal_type_id: MEAL_TYPE_ID,
          entry_time: '08:15',
        },
        opts
      );

      expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
        'user-1',
        'user-1',
        expect.objectContaining({ entry_time: '08:15' })
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('log_external_food', () => {
  it('fetches the pinned FatSecret food and logs two verified slices as 200 kcal', async () => {
    const breadSlice = {
      serving_size: 1,
      serving_unit: 'slice',
      calories: 100,
      protein: 3,
      carbs: 20,
      fat: 1,
    };
    const bread = {
      name: 'White bread',
      provider_external_id: 'bread-1',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 250,
        protein: 7.5,
        carbs: 50,
        fat: 2.5,
      },
      variants: [breadSlice],
    };
    vi.mocked(fetchProviderFoodDetails).mockResolvedValue(bread);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: bread.name,
      default_variant: { ...breadSlice, id: VARIANT_ID },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: bread.name,
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: bread.name,
        provider_type: 'fatsecret',
        external_id: 'bread-1',
        quantity: 2,
        unit: 'slices',
        meal_type: 'lunch',
      },
      opts
    );
    expect(searchProviderFoods).not.toHaveBeenCalled();
    expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: 'bread-1',
        providerType: 'fatsecret',
      })
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        serving_size: 1,
        serving_unit: 'slice',
        calories: 100,
      })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        quantity: 2,
        unit: 'slice',
        variant_id: VARIANT_ID,
      })
    );
    expect(result).toContain('Consumed: 200 kcal');
  });

  it('does not import or log a slice against a gram-only FatSecret reference', async () => {
    vi.mocked(fetchProviderFoodDetails).mockResolvedValue({
      name: 'White bread',
      provider_external_id: 'bread-1',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 250,
        protein: 8,
        carbs: 50,
        fat: 2,
      },
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'White bread',
        provider_type: 'fatsecret',
        external_id: 'bread-1',
        quantity: 2,
        unit: 'slice',
        meal_type: 'lunch',
      },
      opts
    );
    expect(result).toContain('Cannot safely convert');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('never substitutes a different food when a pinned provider ID is missing', async () => {
    mockUsdaLookup([usdaApple]);
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        external_id: 'missing-item',
        meal_type: 'lunch',
      },
      opts
    );
    expect(result).toContain('Selected external ID');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('fetches the selected ID directly when a search by its full name misses it', async () => {
    mockUsdaLookup([usdaApple]);
    vi.mocked(fetchProviderFoodDetails).mockResolvedValue({
      ...usdaApple,
      name: 'Apples, raw, with skin',
      provider_external_id: '1102644',
    });
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Apples, raw, with skin',
      default_variant: { ...usdaApple.default_variant, id: VARIANT_ID },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apples, raw, with skin',
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apples, raw, with skin',
        provider_type: 'usda',
        external_id: '1102644',
        quantity: 150,
        unit: 'g',
        meal_type: 'lunch',
      },
      opts
    );
    expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
      expect.objectContaining({
        externalId: '1102644',
        providerType: 'usda',
        providerId: 'prov-1',
        requireNutrition: true,
      })
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Apples, raw, with skin' })
    );
    expect(result).toContain('Saved "Apples, raw, with skin"');
  });

  it('preserves a provider failure without inventing or saving a food', async () => {
    vi.mocked(fetchProviderFoodDetails).mockRejectedValueOnce(
      new Error('FatSecret unavailable')
    );
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'White bread',
        provider_type: 'fatsecret',
        external_id: 'bread-1',
        meal_type: 'lunch',
      },
      opts
    );
    expect(result).toContain('No verified external match');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });
  const usdaApple = {
    name: 'Apple',
    brand: 'USDA',
    provider_external_id: '171688',
    default_variant: {
      serving_size: 100,
      serving_unit: 'g',
      calories: 52,
      protein: 0.3,
      carbs: 14,
      fat: 0.2,
      saturated_fat: null,
      dietary_fiber: 2.4,
      sugars: 10,
      sodium: 1,
    },
  };

  function mockUsdaLookup(foods: unknown[]) {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-1', provider_type: 'usda', provider_name: 'USDA' },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods,
      pagination: {
        page: 1,
        pageSize: 20,
        totalCount: foods.length,
        hasMore: false,
      },
    });
  }

  it('rejects an ambiguous legacy unit before external lookup or write', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        quantity: 75,
        unit: '100 g',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toContain('Unit "100 g" is ambiguous');
    expect(searchProviderFoods).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // Regression: the cascade ordered providers purely by the repository's
  // sort_order/created_at, ignoring default_food_data_provider_id. With
  // sort_order NULL (the common case) the newest provider won every lookup and
  // the user's chosen default provider had no effect on chat/MCP results.
  it('queries the user default food provider before the others', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      energy_unit: 'kcal',
      water_display_unit: 'ml',
      default_food_data_provider_id: 'prov-off',
    });
    // Repository order puts fatsecret first, as an unset sort_order would.
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      { id: 'prov-fs', provider_type: 'fatsecret', provider_name: 'FatSecret' },
      {
        id: 'prov-off',
        provider_type: 'openfoodfacts',
        provider_name: 'OpenFoodFacts',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [usdaApple],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });

    await tools.sparky_manage_food.execute!(
      { action: 'lookup_food_nutrition', food_name: 'Apple' },
      opts
    );

    // The default provider is consulted first; the cascade stops on its hit,
    // so fatsecret is never queried at all.
    expect(searchProviderFoods).toHaveBeenCalledTimes(1);
    expect(searchProviderFoods).toHaveBeenCalledWith(
      'user-1',
      'openfoodfacts',
      'Apple',
      { providerId: 'prov-off' }
    );
  });

  // Regression: the createFood payload here is hand-enumerated, so the
  // provider photo was dropped and foods logged through the assistant/MCP
  // arrived without the image the same food gets when added from the web UI.
  it('carries the provider image through to createFood', async () => {
    mockUsdaLookup([
      {
        ...usdaApple,
        image_url: 'https://images.example.com/apple-400.jpg',
        image_source_url: 'https://images.example.com/apple-full.jpg',
      },
    ]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Apple',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 52,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apple',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        external_id: '171688',
        quantity: 1,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        image_url: 'https://images.example.com/apple-400.jpg',
        image_source_url: 'https://images.example.com/apple-full.jpg',
      })
    );
  });

  it('re-fetches the provider match, saves it with full nutrition, and logs it', async () => {
    mockUsdaLookup([usdaApple]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Apple',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 52,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apple',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        external_id: '171688',
        quantity: 2,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Saved "Apple" from usda and logged 200 g to Breakfast on 2026-06-10. Reference: 100 g. Consumed: 104 kcal | P unknown | C unknown | F unknown.'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith('user-1', {
      user_id: 'user-1',
      name: 'Apple',
      brand: 'USDA',
      serving_size: 100,
      serving_unit: 'g',
      calories: 52,
      protein: 0.3,
      carbs: 14,
      fat: 0.2,
      saturated_fat: null,
      polyunsaturated_fat: null,
      monounsaturated_fat: null,
      trans_fat: null,
      cholesterol: null,
      sodium: 1,
      potassium: null,
      dietary_fiber: 2.4,
      sugars: 10,
      vitamin_a: null,
      vitamin_c: null,
      calcium: null,
      iron: null,
      caffeine_mg: null,
      alcohol_g: null,
      added_sugars: null,
      water_ml: null,
      abv_percent: null,
      glycemic_index: null,
      // food_variants.source has a CHECK constraint (manual|ai_estimate|
      // imported); passing the provider name here rolled back the whole insert
      // with an opaque DB error. The provider identity lives on the food.
      source: 'imported',
      provider_type: 'usda',
      provider_external_id: '171688',
      image_url: null,
      image_source_url: null,
      is_quick_food: false,
    });
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        entry_date: '2026-06-10',
        quantity: 200,
        unit: 'g',
        meal_type_id: 'default-id',
      }
    );
  });

  it('supports logging a food from swissfood provider', async () => {
    const swissCheese = {
      name: 'Appenzeller Cheese',
      provider_external_id: 'swiss-101',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 395,
        protein: 25,
        carbs: 0,
        fat: 32,
      },
    };
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-swiss',
        provider_type: 'swissfood',
        provider_name: 'Swiss Food DB',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [swissCheese],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Appenzeller Cheese',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 395,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Appenzeller Cheese',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Appenzeller Cheese',
        provider_type: 'swissfood',
        quantity: 1,
        unit: 'g',
        meal_type: 'snacks',
        entry_date: '2026-08-10',
      },
      opts
    );

    expect(result).toContain('Saved "Appenzeller Cheese" from swissfood');
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        provider_type: 'swissfood',
        provider_external_id: 'swiss-101',
      })
    );
  });

  it('supports logging a food from livsmedelsverket provider', async () => {
    const swedishBread = {
      name: 'Knäckebröd råg',
      provider_external_id: 'slv-101',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 350,
        protein: 10,
        carbs: 65,
        fat: 2,
      },
    };
    vi.mocked(
      externalProviderRepository.getActiveProvidersByTypes
    ).mockResolvedValue([
      {
        id: 'prov-slv',
        provider_type: 'livsmedelsverket',
        provider_name: 'Swedish Food Agency (Livsmedelsverket)',
      },
    ]);
    vi.mocked(searchProviderFoods).mockResolvedValue({
      foods: [swedishBread],
      pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
    });
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Knäckebröd råg',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 350,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Knäckebröd råg',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Knäckebröd råg',
        provider_type: 'livsmedelsverket',
        quantity: 100,
        unit: 'g',
        meal_type: 'breakfast',
        entry_date: '2026-10-14',
      },
      opts
    );

    expect(result).toContain('Saved "Knäckebröd råg" from livsmedelsverket');
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        provider_type: 'livsmedelsverket',
        provider_external_id: 'slv-101',
      })
    );
  });

  // The provider's other serving units are what let a user log "1 fruit"
  // instead of guessing grams. This insert is best-effort (failures are only
  // warned about), so an invalid `source` silently stripped every count unit
  // off external foods — and forced a gram clarification at log time.
  it('saves the provider alternative serving units with a constraint-valid source', async () => {
    const guava = {
      name: 'Guava, raw',
      provider_external_id: '2709238',
      variants: [
        {
          serving_size: 100,
          serving_unit: 'g',
          calories: 68,
          is_default: true,
        },
        {
          serving_size: 1,
          serving_unit: 'fruit',
          calories: 37,
          protein: 1.4,
          carbs: 8,
          fat: 0.5,
        },
      ],
    };
    mockUsdaLookup([guava]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Guava, raw',
      default_variant: { id: VARIANT_ID, serving_size: 100, serving_unit: 'g' },
    });
    vi.mocked(foodCoreService.bulkCreateFoodVariants).mockResolvedValue([
      { id: 'variant-fruit', serving_size: 1, serving_unit: 'fruit' },
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Guava, raw',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Guava, raw',
        external_id: '2709238',
        quantity: 5,
        unit: 'fruit',
        meal_type: 'dinner',
        entry_date: '2026-07-12',
      },
      opts
    );

    expect(foodCoreService.bulkCreateFoodVariants).toHaveBeenCalledWith(
      'user-1',
      [expect.objectContaining({ serving_unit: 'fruit', source: 'imported' })]
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        variant_id: 'variant-fruit',
        quantity: 5,
        unit: 'fruit',
      })
    );
  });

  it('pins the exact provider item by external_id among alternatives', async () => {
    const applePie = {
      name: 'Apple pie',
      provider_external_id: '999999',
      default_variant: {
        serving_size: 125,
        serving_unit: 'g',
        calories: 296,
        protein: 2.4,
        carbs: 43,
        fat: 14,
      },
    };
    mockUsdaLookup([usdaApple, applePie]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID_2,
      name: 'Apple pie',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 125,
        serving_unit: 'g',
        calories: 296,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apple pie',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        external_id: '999999',
        meal_type: 'snacks',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Saved "Apple pie" from usda and logged 125 g to Snacks on 2026-06-10. Reference: 125 g. Consumed: 296 kcal | P unknown | C unknown | F unknown.'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ name: 'Apple pie', calories: 296 })
    );
  });

  // Regression: is_quick_food was originally wired only into create_food, but
  // the tool description steers every provider match here instead — so "quick
  // add my green tea" saved a permanent library food.
  it('marks a Quick Add external food hidden', async () => {
    mockUsdaLookup([usdaApple]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Apple',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 52,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apple',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Apple',
        external_id: '171688',
        quantity: 2,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
        is_quick_food: true,
      },
      opts
    );

    expect(result).toBe(
      '✅ Saved "Apple" from usda and logged 200 g to Breakfast on 2026-06-10. Reference: 100 g. Consumed: 104 kcal | P unknown | C unknown | F unknown. Saved as Quick Add — hidden from your food list and search.'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ is_quick_food: true })
    );
  });

  it('does not hide a food that is already in the library when Quick Add is asked for', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Eggs',
        quantity: 2,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
        is_quick_food: true,
      },
      opts
    );

    expect(result).toBe(
      '✅ "Eggs" was already in the food database — logged 200 g for Breakfast on 2026-06-10. Consumed: 310 kcal | P 26g | C 2.2g | F 22g. Quick Add was not applied because this food is already in your food list.'
    );
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('logs directly without creating a food when the lookup resolves internally', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Eggs',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'Eggs',
        quantity: 2,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ "Eggs" was already in the food database — logged 200 g for Breakfast on 2026-06-10. Consumed: 310 kcal | P 26g | C 2.2g | F 22g.'
    );
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ food_id: FOOD_ID, variant_id: VARIANT_ID })
    );
  });

  it('asks for evidence when nothing matches anywhere', async () => {
    mockUsdaLookup([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'dragonfruit smoothie',
        meal_type: 'snacks',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: No verified external match is available for "dragonfruit smoothie". Nothing was logged. Try another provider or official product source (up to three candidates), then ask for the label or portion weight. A provider outage is not permission to invent nutrition.'
    );
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // Regression: the retry example is what the model copies verbatim. Dropping
  // is_quick_food here saved a visible food after the user asked not to.
  it('does not invent nutrition for a failed Quick Add lookup', async () => {
    mockUsdaLookup([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'dragonfruit smoothie',
        meal_type: 'snacks',
        entry_date: '2026-06-10',
        is_quick_food: true,
      },
      opts
    );

    expect(result).not.toContain('create_food');
    expect(result).toBe(
      'Error [VALIDATION]: No verified external match is available for "dragonfruit smoothie". Nothing was logged. Try another provider or official product source (up to three candidates), then ask for the label or portion weight. A provider outage is not permission to invent nutrition.'
    );
  });

  // Regression: a custom meal_type_id must survive into the retry example so
  // the model is not steered back to a built-in category (issue #1959).
  it('does not log to a fallback category when a custom meal lookup fails', async () => {
    mockUsdaLookup([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_external_food',
        food_name: 'dragonfruit smoothie',
        meal_type_id: MEAL_TYPE_ID,
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain('Nothing was logged');
    expect(result).not.toContain('"meal_type":');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // Regression: Search-a-licious does not index serving fields, so the same
  // OpenFoodFacts product maps to a 100 g reference when Product Opener
  // hydration fails and to its 33 g label slice when it succeeds. The lookup
  // quoted 100 g, the model passed 0.5 servings meaning 50 g, and the re-search
  // at save time hydrated, so 16.5 g was logged instead.
  describe('OpenFoodFacts serving reference when hydration fails', () => {
    const nutriments100g = {
      'energy-kcal_100g': 272.727272727273,
      proteins_100g: 9.09090909090909,
      carbohydrates_100g: 48.4848484848485,
      fat_100g: 3.03030303030303,
    };
    // Barcode 0071315040159 as the search index and Product Opener serve it.
    const indexOnlyBread = mapOpenFoodFactsProduct({
      code: '0071315040159',
      product_name: 'Bread',
      brands: 'Bread',
      nutriments: nutriments100g,
      [PARTIAL_SERVING_DATA]: true,
    });
    const hydratedBread = mapOpenFoodFactsProduct({
      code: '0071315040159',
      product_name: 'Bread',
      brands: 'Bread',
      serving_size: '1 slice (33 g)',
      serving_quantity: 33,
      serving_quantity_unit: 'g',
      nutriments: {
        ...nutriments100g,
        'energy-kcal_serving': 90,
        proteins_serving: 3,
        carbohydrates_serving: 16,
        fat_serving: 1,
      },
    });

    function mockOffSearch() {
      vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
      vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
      vi.mocked(searchProviderFoods).mockResolvedValue({
        foods: [indexOnlyBread],
        pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
      });
    }

    function mockBreadSave() {
      const saved = (variant: typeof hydratedBread.default_variant) =>
        ({ ...variant, id: `${variant.serving_unit}-variant` }) as never;
      vi.mocked(foodCoreService.createFood).mockImplementation(
        async (_userId, food: any) =>
          ({
            id: FOOD_ID,
            name: 'Bread',
            default_variant: { ...food, id: VARIANT_ID },
          }) as never
      );
      vi.mocked(foodCoreService.bulkCreateFoodVariants).mockImplementation(
        async (_userId, variants: any) => variants.map(saved)
      );
      vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
        id: ENTRY_ID,
        food_name: 'Bread',
      });
    }

    async function logBread(extra: Record<string, unknown>) {
      return tools.sparky_manage_food.execute!(
        {
          action: 'log_external_food',
          food_name: 'Bread',
          external_id: '0071315040159',
          provider_type: 'openfoodfacts',
          meal_type: 'breakfast',
          ...extra,
        },
        opts
      );
    }

    it('quotes the label serving from the full record', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(hydratedBread);
      const lookup = await tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: 'bread',
          provider_type: 'openfoodfacts',
        },
        opts
      );
      expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: 'openfoodfacts',
          externalId: '0071315040159',
          requireNutrition: true,
        })
      );
      expect(lookup).toContain('Serving Size: 33 g\n  Energy: 90 kcal');
      expect(lookup).toContain('"quantity":33,"unit":"g"');
    });

    it('labels the 100 g reference and quotes grams when the retry fails', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockRejectedValue(
        new Error('OpenFoodFacts API error (HTTP 503)')
      );
      const lookup = await tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: 'bread',
          provider_type: 'openfoodfacts',
        },
        opts
      );
      expect(lookup).toContain(
        'Serving Size: 100 g (from the search summary; the full record was unavailable, so log by weight)'
      );
      expect(lookup).toContain('"quantity":100,"unit":"g"');
    });

    it('logs a bare serving count against the 33 g slice the lookup showed', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(hydratedBread);
      mockBreadSave();
      const result = await logBread({ quantity: 1 });
      expect(foodCoreService.createFood).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ serving_size: 33, serving_unit: 'g' })
      );
      expect(result).toContain('logged 33 g');
      expect(result).toContain('Reference: 33 g. Consumed: 90 kcal');
    });

    it('logs 50 g as 50 g whichever record the search returned', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(hydratedBread);
      mockBreadSave();
      const result = await logBread({ quantity: 50, unit: 'g' });
      expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
        'user-1',
        'user-1',
        expect.objectContaining({ quantity: 50, unit: 'g' })
      );
      expect(result).toContain('logged 50 g');
      expect(result).toContain('Consumed: 136 kcal');
    });

    // The lookup may have quoted the 33 g slice; a save that only has the
    // summary must not read "1 serving" as its 100 g reference.
    it('refuses a serving count when the save cannot recover the full record', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(null);
      mockBreadSave();
      const result = await logBread({ quantity: 1 });
      expect(result).toContain(
        'serving size is unconfirmed; nothing was logged'
      );
      expect(foodCoreService.createFood).not.toHaveBeenCalled();
      expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    });

    it('still logs a weight when the save cannot recover the full record', async () => {
      mockOffSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(null);
      mockBreadSave();
      const result = await logBread({ quantity: 50, unit: 'g' });
      expect(result).toContain('logged 50 g');
    });
  });

  // Same gap for FatSecret: only the top search results get a detail call, and
  // an item whose call failed keeps the summary serving ("Per 100g"), while
  // log_external_food always saves from the detail record's default slice.
  describe('FatSecret serving reference when enrichment fails', () => {
    const summaryToast = {
      name: 'Wheat Toast',
      brand: null,
      provider_external_id: 'fs-toast',
      provider_type: 'fatsecret',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 250,
        protein: 9,
        carbs: 45,
        fat: 3,
        is_default: true,
      },
      [PARTIAL_SERVING_DATA]: true as const,
    };
    const sliceVariant = {
      serving_size: 1,
      serving_unit: 'slice',
      calories: 80,
      protein: 3,
      carbs: 15,
      fat: 1,
      is_default: true,
    };
    const detailToast = {
      name: 'Wheat Toast',
      brand: null,
      provider_external_id: 'fs-toast',
      provider_type: 'fatsecret',
      default_variant: sliceVariant,
      variants: [
        sliceVariant,
        {
          ...sliceVariant,
          serving_size: 32,
          serving_unit: 'g',
          is_default: false,
        },
      ],
    };

    function mockFatSecretSearch() {
      vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
      vi.mocked(foodRepository.countFoods).mockResolvedValue(0);
      vi.mocked(
        externalProviderRepository.getActiveProvidersByTypes
      ).mockResolvedValue([
        {
          id: 'prov-fs',
          provider_type: 'fatsecret',
          provider_name: 'FatSecret',
        },
      ]);
      vi.mocked(searchProviderFoods).mockResolvedValue({
        foods: [summaryToast],
        pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
      });
    }

    async function lookupToast() {
      return tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: 'wheat toast',
          provider_type: 'fatsecret',
        },
        opts
      );
    }

    it('quotes the detail record serving that a save will use', async () => {
      mockFatSecretSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(detailToast);
      const lookup = await lookupToast();
      expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: 'fatsecret',
          externalId: 'fs-toast',
          providerId: 'prov-fs',
        })
      );
      expect(lookup).toContain('Serving Size: 1 slice\n  Energy: 80 kcal');
    });

    it('marks the summary serving and quotes it explicitly when the retry fails', async () => {
      mockFatSecretSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(null);
      const lookup = await lookupToast();
      expect(lookup).toContain(
        'Serving Size: 100 g (from the search summary; the full record was unavailable, so log by weight)'
      );
      expect(lookup).toContain('"quantity":100,"unit":"g"');
    });

    it('stops waiting on a stalled detail request', async () => {
      vi.useFakeTimers();
      try {
        mockFatSecretSearch();
        vi.mocked(fetchProviderFoodDetails).mockReturnValue(
          new Promise(() => {})
        );
        const pending = lookupToast();
        await vi.advanceTimersByTimeAsync(4_000);
        expect(await pending).toContain(
          'Serving Size: 100 g (from the search summary'
        );
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('Food-Info cold cache and partial nutrition handling', () => {
    const summaryBanana = {
      name: 'Bananas, overripe, raw',
      brand: null,
      provider_external_id: '790774',
      provider_type: 'food-info',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        is_default: true,
      },
      has_core_nutrition: false,
      [PARTIAL_SERVING_DATA]: true as const,
    };

    const hydratedBanana = {
      name: 'Bananas, overripe, raw',
      brand: null,
      provider_external_id: '790774',
      provider_type: 'food-info',
      default_variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 85,
        protein: 0.7,
        carbs: 20.1,
        fat: 0.2,
        is_default: true,
      },
      has_core_nutrition: true,
    };

    function mockFoodInfoSearch() {
      vi.mocked(
        externalProviderRepository.getActiveProvidersByTypes
      ).mockResolvedValue([
        {
          id: 'prov-fi',
          provider_type: 'food-info',
          provider_name: 'Food Info',
        },
      ]);
      vi.mocked(searchProviderFoods).mockResolvedValue({
        foods: [summaryBanana],
        pagination: { page: 1, pageSize: 20, totalCount: 1, hasMore: false },
      });
    }

    it('hydrates Food-Info search summary with detail fetch in lookup_food_nutrition', async () => {
      mockFoodInfoSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(hydratedBanana);

      const result = await tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: 'Banana',
          provider_type: 'food-info',
        },
        opts
      );

      expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: 'food-info',
          externalId: '790774',
          requireNutrition: true,
        })
      );
      expect(result).toContain('Found match in **food-info**');
      expect(result).toContain('Energy: 85 kcal');
      expect(result).toContain('Protein: 0.7g');
    });

    it('refuses to quote zero-valued nutrition in lookup_food_nutrition when detail fetch fails', async () => {
      mockFoodInfoSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(null);

      const result = await tools.sparky_manage_food.execute!(
        {
          action: 'lookup_food_nutrition',
          food_name: 'Banana',
          provider_type: 'food-info',
        },
        opts
      );

      expect(result).toContain(
        'currently unavailable; refusing to quote zero-valued or unverified nutrition'
      );
      expect(result).not.toContain('Energy: 0 kcal');
    });

    it('hydrates Food-Info search summary with detail fetch in log_external_food', async () => {
      mockFoodInfoSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(hydratedBanana);
      vi.mocked(foodCoreService.createFood).mockResolvedValue({
        id: FOOD_ID,
        name: 'Bananas, overripe, raw',
        default_variant: {
          id: VARIANT_ID,
          serving_size: 100,
          serving_unit: 'g',
          calories: 85,
          protein: 0.7,
          carbs: 20.1,
          fat: 0.2,
        },
      } as never);
      vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
        id: ENTRY_ID,
        food_name: 'Bananas, overripe, raw',
      });

      const result = await tools.sparky_manage_food.execute!(
        {
          action: 'log_external_food',
          food_name: 'Banana',
          external_id: '790774',
          provider_type: 'food-info',
          meal_type: 'breakfast',
          quantity: 100,
          unit: 'g',
        },
        opts
      );

      expect(fetchProviderFoodDetails).toHaveBeenCalledWith(
        expect.objectContaining({
          providerType: 'food-info',
          externalId: '790774',
          requireNutrition: true,
        })
      );
      expect(foodCoreService.createFood).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          name: 'Bananas, overripe, raw',
          calories: 85,
        })
      );
      expect(result).toContain('logged 100 g');
    });

    it('refuses to save zero-valued nutrition in log_external_food when detail fetch fails', async () => {
      mockFoodInfoSearch();
      vi.mocked(fetchProviderFoodDetails).mockResolvedValue(null);

      const result = await tools.sparky_manage_food.execute!(
        {
          action: 'log_external_food',
          food_name: 'Banana',
          external_id: '790774',
          provider_type: 'food-info',
          meal_type: 'breakfast',
          quantity: 100,
          unit: 'g',
        },
        opts
      );

      expect(result).toContain(
        'Full details for the selected food-info item are unavailable; nothing was logged'
      );
      expect(foodCoreService.createFood).not.toHaveBeenCalled();
      expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    });
  });

  it('is inferred from an external_id when the action is omitted', async () => {
    mockUsdaLookup([usdaApple]);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Apple',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 52,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
      food_name: 'Apple',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        food_name: 'Apple',
        external_id: '171688',
        quantity: 1,
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Saved "Apple" from usda and logged 100 g to Breakfast on 2026-06-10. Reference: 100 g. Consumed: 52 kcal | P unknown | C unknown | F unknown.'
    );
  });
});

describe('create_food', () => {
  it('describes nutrient values as per quantity × unit', () => {
    expect(tools.sparky_manage_food.description).toContain(
      'Without serving_unit, nutrients are per quantity × unit.'
    );
  });

  it('splits a count-bearing unit ("4 pieces") into serving_size + bare unit', async () => {
    // Regression: quantity=1, unit="4 pieces" used to store serving_size=1,
    // serving_unit="4 pieces", which rendered as the nonsense "14 pieces" and
    // scaled wrong. It must become serving_size=4, serving_unit="pieces".
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Chicken Fingers',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 4,
        serving_unit: 'pieces',
        calories: 520,
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Chicken Fingers',
        calories: 520,
        protein: 40,
        carbs: 30,
        fat: 26,
        quantity: 1,
        unit: '4 pieces',
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Chicken Fingers" created with 520 kcal per 4 pieces.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 4, serving_unit: 'pieces' })
    );
  });

  it.each([
    { unit: '250 ml', serving_size: 250, serving_unit: 'ml' },
    { unit: '0.5 cup', serving_size: 0.5, serving_unit: 'cup' },
  ])(
    'uses a base quantity of 1 for the numeric-prefixed unit "$unit"',
    async ({ unit, serving_size, serving_unit }) => {
      // Without an explicit quantity, a bare mass/volume unit defaults to 100.
      // A numeric prefix already states the serving size, so the base must be 1
      // — otherwise "250 ml" would store 100 * 250 = 25,000 ml.
      vi.mocked(foodCoreService.createFood).mockResolvedValue({
        id: FOOD_ID,
        name: 'Milk',
        default_variant: {
          id: VARIANT_ID,
          serving_size,
          serving_unit,
          calories: 120,
        },
      });

      await tools.sparky_manage_food.execute!(
        {
          action: 'create_food',
          food_name: 'Milk',
          calories: 120,
          protein: 8,
          carbs: 12,
          fat: 5,
          unit,
        },
        opts
      );

      expect(foodCoreService.createFood).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ serving_size, serving_unit })
      );
    }
  );

  it('applies count-unit defaults and preserves an explicit nutrient zero', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Protein Bar',
      brand: 'BrandX',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 220,
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Protein Bar',
        brand: 'BrandX',
        calories: 220,
        protein: 20,
        carbs: 25,
        fat: 8,
        saturated_fat: 3,
        sodium: 180,
        fiber: 2,
        sugar: 0,
        gi: 'Low',
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Protein Bar" created with 220 kcal per 1 serving.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith('user-1', {
      user_id: 'user-1',
      name: 'Protein Bar',
      brand: 'BrandX',
      notes: null,
      serving_size: 1,
      serving_unit: 'serving',
      calories: 220,
      protein: 20,
      carbs: 25,
      fat: 8,
      saturated_fat: 3,
      polyunsaturated_fat: null,
      monounsaturated_fat: null,
      trans_fat: null,
      cholesterol: null,
      sodium: 180,
      potassium: null,
      dietary_fiber: 2,
      sugars: 0,
      vitamin_a: null,
      vitamin_c: null,
      calcium: null,
      iron: null,
      caffeine_mg: null,
      alcohol_g: null,
      added_sugars: null,
      water_ml: null,
      glycemic_index: 'Low',
      is_quick_food: false,
    });
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // #2115/#1958/#1925: caffeine_mg and alcohol_g were added as first-class
  // food_variants columns, but this tool never grew a parameter for either,
  // so Sparky could not create a drink with caffeine or alcohol content.
  it('passes caffeine_mg and alcohol_g through to createFood', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Espresso',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'shot',
        calories: 3,
      },
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Espresso',
        calories: 3,
        protein: 0.1,
        carbs: 0.5,
        fat: 0.2,
        caffeine_mg: 63,
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ caffeine_mg: 63, alcohol_g: null })
    );
  });

  // water_ml is a real food_variants column (the same hydration/nutrition
  // link PR) but was never wired into this tool either, for the same reason
  // caffeine_mg and alcohol_g weren't.
  it('passes water_ml through to createFood', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Watermelon',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 30,
      },
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Watermelon',
        calories: 30,
        protein: 0.6,
        carbs: 8,
        fat: 0.2,
        water_ml: 91,
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ water_ml: 91 })
    );
  });

  it('defaults non-count units to 100 and auto-logs when meal_type is given', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Rice',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 130,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Rice',
        calories: 130,
        protein: 2.7,
        carbs: 28,
        fat: 0.3,
        unit: 'g',
        meal_type: 'lunch',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Rice" created with 130 kcal per 100 g. Also logged to Lunch for 2026-06-10.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222, entry_id: 33333333-3333-4333-8333-333333333333'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 100, serving_unit: 'g' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        entry_date: '2026-06-10',
        quantity: 100,
        unit: 'g',
        meal_type_id: 'lunch-id',
      }
    );
  });

  it('marks a Quick Add food hidden and logs it in the same call', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Tasting Menu',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 1200,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Tasting Menu',
        calories: 1200,
        protein: 45,
        carbs: 90,
        fat: 70,
        meal_type: 'dinner',
        entry_date: '2026-06-10',
        is_quick_food: true,
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Tasting Menu" created with 1200 kcal per 1 serving. Also logged to Dinner for 2026-06-10. Saved as Quick Add — hidden from your food list and search.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222, entry_id: 33333333-3333-4333-8333-333333333333'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ is_quick_food: true })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalled();
  });

  it('rejects a Quick Add food that would never be logged', async () => {
    // Hidden from every discovery query and absent from the diary, such a food
    // would be unreachable, so the call is refused before anything is written.
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Tasting Menu',
        calories: 1200,
        protein: 45,
        carbs: 90,
        fat: 70,
        is_quick_food: true,
      },
      opts
    );

    expect(result).toBe(
      'Error [VALIDATION]: Quick Add foods are hidden from the food list and search, so they must be logged in the same call. Add meal_type_id (or meal_type) to this create_food call, or drop is_quick_food to save it to the food list.'
    );
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('keeps an explicit is_quick_food:false out of the confirmation', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Oats',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 380,
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Oats',
        calories: 380,
        protein: 13,
        carbs: 67,
        fat: 7,
        unit: 'g',
        is_quick_food: false,
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Oats" created with 380 kcal per 100 g.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ is_quick_food: false })
    );
  });

  // Both pairs used to be one quantity/unit: "380 kcal per piece, ate 2" could
  // only be saved as "per 2 piece". serving_size/serving_unit now carry the
  // nutrient basis and quantity/unit only the amount logged.
  it('takes the serving apart from the amount logged', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Dumpling',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'piece',
        calories: 380,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Dumpling',
        calories: 380,
        protein: 36,
        carbs: 28,
        fat: 13,
        serving_size: 1,
        serving_unit: 'piece',
        quantity: 2,
        unit: 'piece',
        meal_type: 'dinner',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Dumpling" created with 380 kcal per 1 piece. Also logged 2 piece to Dinner for 2026-06-10.\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222, entry_id: 33333333-3333-4333-8333-333333333333'
    );
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'piece' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        variant_id: VARIANT_ID,
        quantity: 2,
        unit: 'piece',
      })
    );
  });

  it('keeps a gram serving separate from a larger gram amount logged', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 30,
        serving_unit: 'g',
        calories: 130,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Granola',
        calories: 130,
        protein: 3,
        carbs: 18,
        fat: 5,
        serving_size: 30,
        serving_unit: 'g',
        quantity: 45,
        unit: 'g',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 30, serving_unit: 'g' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 45, unit: 'g' })
    );
  });

  it('converts a serving count into the serving unit the way log_food does', async () => {
    // "ate 2 servings" of a 30 g serving food is 60 g in the diary, the same
    // stored shape log_food writes.
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 30,
        serving_unit: 'g',
        calories: 130,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Granola',
        calories: 130,
        protein: 3,
        carbs: 18,
        fat: 5,
        serving_size: 30,
        serving_unit: 'g',
        quantity: 2,
        unit: 'serving',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 60, unit: 'g' })
    );
  });

  it('logs exactly one serving when quantity is omitted', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Granola',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 30,
        serving_unit: 'g',
        calories: 130,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Granola',
        calories: 130,
        protein: 3,
        carbs: 18,
        fat: 5,
        serving_size: 30,
        serving_unit: 'g',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 30, unit: 'g' })
    );
  });

  it('splits a count-bearing serving_unit ("4 pieces") into serving_size + bare unit', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Chicken Fingers',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 4,
        serving_unit: 'pieces',
        calories: 520,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Chicken Fingers',
        calories: 520,
        protein: 40,
        carbs: 30,
        fat: 26,
        serving_unit: '4 pieces',
        meal_type: 'dinner',
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 4, serving_unit: 'pieces' })
    );
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 4, unit: 'pieces' })
    );
  });

  it('defaults the serving size to 1 for a count serving_unit given alone', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Egg',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'piece',
        calories: 70,
      },
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Egg',
        calories: 70,
        protein: 6,
        carbs: 0.5,
        fat: 5,
        serving_unit: 'piece',
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'piece' })
    );
  });

  it('refuses a logged unit that cannot convert to the serving unit before creating anything', async () => {
    // 1 ml cannot be turned into grams without a density guess, so the food is
    // not saved with a wrong nutrition basis.
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Granola',
        calories: 130,
        protein: 3,
        carbs: 18,
        fat: 5,
        serving_size: 30,
        serving_unit: 'g',
        quantity: 1,
        unit: 'ml',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('ml');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  // create_food with serving fields: what reaches createFood and createFoodEntry.
  const createServing = async (args: Record<string, unknown>) => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Snack',
      brand: null,
      default_variant: {
        id: VARIANT_ID,
        serving_size: 30,
        serving_unit: 'g',
        calories: 150,
      },
    });
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    return tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Snack',
        calories: 150,
        protein: 3,
        carbs: 20,
        fat: 6,
        ...args,
      },
      opts
    );
  };
  const loggedEntry = () =>
    vi.mocked(foodEntryService.createFoodEntry).mock.calls[0]?.[2];

  it('logs one serving when unit is serving and quantity is omitted', async () => {
    await createServing({
      serving_size: 30,
      serving_unit: 'g',
      unit: 'serving',
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 30, unit: 'g' });
  });

  it('logs one serving when quantity is omitted, whatever the unit', async () => {
    await createServing({
      serving_size: 30,
      serving_unit: 'g',
      unit: 'oz',
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 30, unit: 'g' });
  });

  it('reads quantity without unit as servings, like log_food', async () => {
    await createServing({
      serving_size: 30,
      serving_unit: 'g',
      quantity: 2,
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 60, unit: 'g' });
  });

  it('stores the serving unit spelling when unit is an alias of it', async () => {
    await createServing({
      serving_size: 4,
      serving_unit: 'pieces',
      quantity: 2,
      unit: 'piece',
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 2, unit: 'pieces' });
  });

  it('converts a metric amount into the serving unit', async () => {
    await createServing({
      serving_size: 30,
      serving_unit: 'g',
      quantity: 0.1,
      unit: 'kg',
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 100, unit: 'g' });
  });

  it('refuses a count in the logged unit next to serving fields', async () => {
    const result = await createServing({
      serving_size: 1,
      serving_unit: 'piece',
      quantity: 2,
      unit: '4 pieces',
      meal_type: 'snacks',
    });
    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('includes a count');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('defaults the serving for serving_unit alone and logs quantity apart', async () => {
    await createServing({
      serving_unit: 'g',
      quantity: 45,
      unit: 'g',
      meal_type: 'snacks',
    });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 100, serving_unit: 'g' })
    );
    expect(loggedEntry()).toMatchObject({ quantity: 45, unit: 'g' });
  });

  it('defaults a count serving_unit alone to one piece and logs quantity apart', async () => {
    await createServing({
      serving_unit: 'piece',
      quantity: 2,
      unit: 'piece',
      meal_type: 'snacks',
    });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'piece' })
    );
    expect(loggedEntry()).toMatchObject({ quantity: 2, unit: 'piece' });
  });

  it('converts the logged amount against the defaulted serving', async () => {
    await createServing({
      serving_unit: 'g',
      quantity: 0.045,
      unit: 'kg',
      meal_type: 'snacks',
    });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 100, serving_unit: 'g' })
    );
    expect(loggedEntry()).toMatchObject({ quantity: 45, unit: 'g' });
  });

  it('treats a plural count serving_unit as a count unit', async () => {
    await createServing({ serving_unit: 'Pieces' });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'Pieces' })
    );
  });

  it.each([
    'serving',
    'piece',
    'slice',
    'portion',
    'unit',
    'can',
    'bottle',
    'item',
    'pack',
    'packet',
    'scoop',
    'bar',
  ])('defaults serving_size to 1 for the count unit %s', async (unit) => {
    await createServing({ serving_unit: unit });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: unit })
    );
  });

  it('lists the count units that default to one in the description', () => {
    expect(tools.sparky_manage_food.description).toContain(
      'it defaults to 1 for serving, piece, slice, portion, unit, can, bottle, item, pack, packet, scoop and bar,'
    );
  });

  it('treats a plural count unit as a count unit without serving fields', async () => {
    await createServing({ unit: 'Pieces' });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'Pieces' })
    );
  });

  it('refuses serving_size with a blank serving_unit', async () => {
    const result = await createServing({
      serving_size: 30,
      serving_unit: '  ',
      meal_type: 'snacks',
    });
    expect(result).toContain('serving_size needs serving_unit');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('trims padded units', async () => {
    await createServing({ serving_unit: ' piece ' });
    expect(foodCoreService.createFood).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'piece' })
    );
    await createServing({ unit: ' piece ' });
    expect(foodCoreService.createFood).toHaveBeenLastCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'piece' })
    );
  });

  it('treats a blank unit as servings', async () => {
    await createServing({ unit: '  ' });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 1, serving_unit: 'serving' })
    );
  });

  it('counts servings when the logged unit is blank', async () => {
    await createServing({
      serving_unit: 'piece',
      quantity: 2,
      unit: '  ',
      meal_type: 'snacks',
    });
    expect(loggedEntry()).toMatchObject({ quantity: 2, unit: 'piece' });
  });

  it('ignores a blank serving_unit', async () => {
    await createServing({ serving_unit: '  ', quantity: 50, unit: 'g' });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 50, serving_unit: 'g' })
    );
  });

  it('takes the serving size from a count in serving_unit', async () => {
    await createServing({ serving_unit: '250 ml', meal_type: 'snacks' });
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 250, serving_unit: 'ml' })
    );
    expect(loggedEntry()).toMatchObject({ quantity: 250, unit: 'ml' });
  });

  it('logs one defaulted serving when only serving_unit and a meal type are given', async () => {
    await createServing({ serving_unit: 'piece', meal_type: 'snacks' });
    expect(loggedEntry()).toMatchObject({ quantity: 1, unit: 'piece' });
  });

  it('refuses serving_size without serving_unit', async () => {
    const result = await createServing({
      serving_size: 30,
      quantity: 45,
      unit: 'g',
      meal_type: 'snacks',
    });
    expect(result).toContain('serving_size needs serving_unit');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });

  it('refuses a serving size given twice', async () => {
    const result = await createServing({
      serving_size: 2,
      serving_unit: '4 pieces',
    });
    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('already includes a serving size');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('refuses a logged quantity of 0', async () => {
    const result = await createServing({
      serving_size: 30,
      serving_unit: 'g',
      quantity: 0,
      unit: 'g',
      meal_type: 'snacks',
    });
    expect(result).toContain('Error [VALIDATION]');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('ignores the logged amount when nothing is logged', async () => {
    const result = await createServing({
      serving_size: 30,
      serving_unit: 'g',
      quantity: 250,
      unit: 'ml',
    });
    expect(result).not.toContain('Error');
    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ serving_size: 30, serving_unit: 'g' })
    );
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
  });
});

describe('search_meal', () => {
  it('renders meal templates with their food lists', async () => {
    vi.mocked(mealService.searchMeals).mockResolvedValue([
      {
        id: MEAL_ID,
        name: 'Overnight Oats',
        description: 'Easy breakfast',
        foods: [{ food_name: 'Oats' }, { food_name: 'Milk' }],
      },
      {
        id: FOOD_ID_2,
        name: 'Oatmeal Cookies',
        description: null,
        foods: [],
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'search_meal', meal_name: 'oat' },
      opts
    );

    expect(result).toBe(
      `# Meal Search: "oat"\n\n**Overnight Oats** — Easy breakfast\n  Foods: 2 items (Oats, Milk)\n  ID: ${MEAL_ID}\n\n**Oatmeal Cookies**\n  Foods: 0 items\n  ID: ${FOOD_ID_2}`
    );
    expect(mealService.searchMeals).toHaveBeenCalledWith('user-1', 'oat');
  });

  it('marks linked sub-meal ingredients distinctly from foods', async () => {
    vi.mocked(mealService.searchMeals).mockResolvedValue([
      {
        id: MEAL_ID,
        name: 'Big Bowl',
        description: null,
        foods: [
          { food_name: 'Chicken' },
          { item_type: 'meal', child_meal_name: 'Egg Fried Rice' },
        ],
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'search_meal', meal_name: 'bowl' },
      opts
    );

    expect(result).toBe(
      `# Meal Search: "bowl"\n\n**Big Bowl**\n  Foods: 2 items (Chicken, [meal] Egg Fried Rice)\n  ID: ${MEAL_ID}`
    );
  });
});

describe('log_meal', () => {
  it('requires meal_id or meal_name', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'log_meal', meal_type: 'breakfast', entry_date: '2026-06-10' },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: Either meal_id or meal_name must be provided'
    );
  });

  it('resolves the meal by exact-insensitive name and logs with v2 serving semantics', async () => {
    vi.mocked(mealService.searchMeals).mockResolvedValue([
      { id: FOOD_ID_2, name: 'Overnight Oats Deluxe', foods: [] },
      { id: MEAL_ID, name: 'Overnight Oats', foods: [] },
    ]);
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_name: 'overnight oats',
        meal_type: 'breakfast',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Meal "Overnight Oats" logged for Breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        meal_template_id: MEAL_ID,
        meal_type_id: 'default-id',
        entry_date: '2026-06-10',
        name: 'Overnight Oats',
        quantity: 1,
        unit: 'serving',
        _clientMealModelVersion: 2,
      }
    );
  });

  it('reports an unknown meal name', async () => {
    vi.mocked(mealService.searchMeals).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_name: 'Mystery Meal',
        meal_type: 'dinner',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe('Error [VALIDATION]: Meal "Mystery Meal" not found.');
  });

  it('reports an unknown meal id', async () => {
    vi.mocked(mealService.getMealById).mockRejectedValue(
      new Error('Meal not found.')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'dinner',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      `Error [VALIDATION]: Meal with ID "${MEAL_ID}" not found.`
    );
  });

  it('converts serving counts into the template serving_unit when logging a custom-unit meal', async () => {
    const soupFoods = [
      {
        item_type: 'food',
        food_id: FOOD_ID,
        variant_id: VARIANT_ID,
        quantity: 1000,
        unit: 'ml',
      },
    ];
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'Soup Batch',
      serving_size: 250,
      serving_unit: 'ml',
      total_servings: 4,
      foods: soupFoods,
    });
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const resById = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'lunch',
        entry_date: '2026-06-10',
        quantity: 1,
      },
      opts
    );

    expect(resById).toBe(
      '✅ Meal "Soup Batch" logged for Lunch on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenLastCalledWith(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        meal_template_id: MEAL_ID,
        meal_type_id: 'lunch-id',
        entry_date: '2026-06-10',
        name: 'Soup Batch',
        quantity: 250,
        unit: 'ml',
        entry_total_servings: 1000,
        foods: soupFoods,
        _clientMealModelVersion: 2,
      }
    );

    vi.mocked(mealService.searchMeals).mockResolvedValue([
      {
        id: MEAL_ID,
        name: 'Soup Batch',
        serving_size: 250,
        serving_unit: 'ml',
        total_servings: 4,
        foods: [],
      },
    ]);

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_name: 'soup batch',
        meal_type: 'dinner',
        entry_date: '2026-06-10',
        quantity: 2,
        unit: 'servings',
      },
      opts
    );

    expect(foodEntryService.createFoodEntryMeal).toHaveBeenLastCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        meal_template_id: MEAL_ID,
        quantity: 500,
        unit: 'ml',
      })
    );
    const emptyTemplatePayload = vi
      .mocked(foodEntryService.createFoodEntryMeal)
      .mock.calls.at(-1)?.[2];
    expect(emptyTemplatePayload?.entry_total_servings).toBeUndefined();
    expect(emptyTemplatePayload?.foods).toBeUndefined();
  });

  it('preserves explicit template units, converts compatible units, and rejects incompatible units on log_meal', async () => {
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'Soup Batch',
      serving_size: 250,
      serving_unit: 'ml',
      total_servings: 4,
      foods: [],
    });
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'lunch',
        entry_date: '2026-06-10',
        quantity: 250,
        unit: 'ml',
      },
      opts
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenLastCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 250, unit: 'ml' })
    );

    await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'lunch',
        entry_date: '2026-06-10',
        quantity: 0.5,
        unit: 'l',
      },
      opts
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenLastCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ quantity: 500, unit: 'ml' })
    );

    vi.mocked(foodEntryService.createFoodEntryMeal).mockClear();
    const badUnit = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'lunch',
        entry_date: '2026-06-10',
        quantity: 100,
        unit: 'g',
      },
      opts
    );
    expect(badUnit).toContain('Error [VALIDATION]');
    expect(badUnit).toContain('incompatible with meal "Soup Batch"');
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();

    const tinyLog = await tools.sparky_manage_food.execute!(
      {
        action: 'log_meal',
        meal_id: MEAL_ID,
        meal_type: 'lunch',
        entry_date: '2026-06-10',
        quantity: 0.0000000001,
        unit: 'l',
      },
      opts
    );
    expect(tinyLog).toContain('Error [VALIDATION]');
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
  });
});

describe('delete_entry', () => {
  it('advertises the food_name alternative in the tool description', () => {
    const description = tools.sparky_manage_food.description ?? '';
    expect(description).toMatch(/delete_entry\(entry_id\?\|food_name\?/);
    expect(description).toMatch(/update_entry\(entry_id\?\|food_name\?/);
  });

  it('deletes a food entry', async () => {
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'delete_entry', entry_id: ENTRY_ID, entry_type: 'food_entry' },
      opts
    );

    expect(result).toBe('✅ Entry deleted.');
    expect(foodEntryService.deleteFoodEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID
    );
  });

  it('maps a missing meal entry to NOT_FOUND', async () => {
    vi.mocked(foodEntryService.deleteFoodEntryMeal).mockRejectedValue(
      new Error('Food entry meal not found or not authorized to delete.')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
      },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Entry with ID '${ENTRY_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });

  it('resolves a unique food_name to its entry and deletes without an entry_id', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'breakfast',
        meal_type_id: 'default-id',
      },
      {
        id: FOOD_ID_2,
        food_name: 'Banana',
        quantity: 2,
        unit: 'serving',
        meal_type: 'snacks',
        meal_type_id: 'snacks-id',
      },
    ]);
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_entry',
        food_name: 'oatmeal',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe('✅ Entry deleted.');
    expect(foodEntryService.getFoodEntriesByDate).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-10'
    );
    expect(foodEntryService.deleteFoodEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID
    );
  });

  it('narrows same-named entries by meal_type when deleting by name', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'breakfast',
        meal_type_id: 'default-id',
      },
      {
        id: FOOD_ID_2,
        food_name: 'Oatmeal',
        quantity: 30,
        unit: 'g',
        meal_type: 'snacks',
        meal_type_id: 'snacks-id',
      },
    ]);
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_entry',
        food_name: 'Oatmeal',
        meal_type: 'snacks',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe('✅ Entry deleted.');
    expect(foodEntryService.deleteFoodEntry).toHaveBeenCalledWith(
      'user-1',
      FOOD_ID_2
    );
  });

  it('lists candidates instead of deleting when a name matches multiple entries', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'breakfast',
        meal_type_id: 'default-id',
      },
      {
        id: FOOD_ID_2,
        food_name: 'Oatmeal',
        quantity: 30,
        unit: 'g',
        meal_type: 'snacks',
        meal_type_id: 'snacks-id',
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_entry',
        food_name: 'Oatmeal',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain('matches 2 entries');
    expect(result).toContain(ENTRY_ID);
    expect(result).toContain(FOOD_ID_2);
    expect(foodEntryService.deleteFoodEntry).not.toHaveBeenCalled();
  });

  it('reports which names exist when the food_name matches nothing that day', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'breakfast',
        meal_type_id: 'default-id',
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'delete_entry',
        food_name: 'Pancakes',
        entry_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain('No entry named "Pancakes"');
    expect(result).toContain('Oatmeal');
    expect(foodEntryService.deleteFoodEntry).not.toHaveBeenCalled();
  });
});

describe('delete_food', () => {
  it('requires food_id or food_name', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'delete_food' },
      opts
    );
    expect(result).toBe(
      'Error [VALIDATION]: Either food_id or food_name must be provided'
    );
  });

  it('resolves by name and deletes while preserving diary entries', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodCoreService.deleteFood).mockResolvedValue({
      message: 'Food and all its references deleted permanently.',
      status: 'deleted',
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'delete_food', food_name: 'eggs' },
      opts
    );

    expect(result).toBe(
      '✅ Food "Eggs" deleted (including variants). Your logged diary entries are preserved.'
    );
    expect(foodCoreService.deleteFood).toHaveBeenCalledWith(
      'user-1',
      FOOD_ID,
      'delete'
    );
  });

  it('reports the hidden outcome when other users still reference the food', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodCoreService.deleteFood).mockResolvedValue({
      message:
        'Food hidden (marked as quick food). Existing references remain.',
      status: 'hidden',
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'delete_food', food_id: FOOD_ID },
      opts
    );

    expect(result).toBe(
      '✅ Food "Eggs" hidden (marked as quick food). Existing references remain.'
    );
  });

  it('maps an unknown food_id to NOT_FOUND', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(undefined);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'delete_food', food_id: FOOD_ID },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Food with ID '${FOOD_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
  });
});

describe('update_entry', () => {
  it('moves a food entry to a custom meal type without requiring a quantity change', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        meal_type_id: MEAL_TYPE_ID,
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Second breakfast.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      {
        quantity: undefined,
        unit: undefined,
        meal_type_id: MEAL_TYPE_ID,
      },
      { preserveSnapshot: true, syncParentMeal: true }
    );
  });

  it('switches from a custom meal type to a built-in meal type by resolving to ID', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValue([
      { id: 'default-id', name: 'Breakfast', sort_order: 1, user_id: null },
      {
        id: MEAL_TYPE_ID,
        name: 'Second breakfast',
        sort_order: 2,
        user_id: 'user-1',
      },
    ]);
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Breakfast.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      {
        quantity: undefined,
        unit: undefined,
        meal_type_id: 'default-id',
      },
      { preserveSnapshot: true, syncParentMeal: true }
    );
  });

  it('updates a food entry quantity and unit', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        quantity: 3,
        unit: 'serving',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated to 300 g.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { quantity: 300, unit: 'g' },
      { preserveSnapshot: true }
    );
  });

  it('reports the reconciled quantity for a unit-only food entry update', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        unit: 'serving',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated to 100 g.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { quantity: 100, unit: 'g' },
      { preserveSnapshot: true }
    );
  });

  it('resolves a unique food_name and moves the entry to another meal without an entry_id', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'lunch',
        meal_type_id: 'lunch-id',
      },
    ]);
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        food_name: 'Oatmeal',
        entry_date: '2026-06-10',
        meal_type: 'dinner',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Dinner.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      {
        quantity: undefined,
        unit: undefined,
        meal_type_id: 'dinner-id',
      },
      { preserveSnapshot: true, syncParentMeal: true }
    );
  });

  it('lists candidates instead of updating when a name matches multiple entries', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Oatmeal',
        quantity: 50,
        unit: 'g',
        meal_type: 'breakfast',
        meal_type_id: 'default-id',
      },
      {
        id: FOOD_ID_2,
        food_name: 'Oatmeal',
        quantity: 30,
        unit: 'g',
        meal_type: 'snacks',
        meal_type_id: 'snacks-id',
      },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        food_name: 'Oatmeal',
        entry_date: '2026-06-10',
        quantity: 3,
      },
      opts
    );

    expect(result).toContain('matches 2 entries');
    expect(foodEntryService.updateFoodEntry).not.toHaveBeenCalled();
  });

  it('round-trips the template link and foods when updating a meal entry', async () => {
    const componentFoods = [
      { food_id: FOOD_ID, variant_id: VARIANT_ID, quantity: 100, unit: 'g' },
    ];
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'g',
      meal_type_id: null,
    });
    vi.mocked(
      foodEntryService.getFoodEntryMealWithComponents
    ).mockResolvedValue({
      id: ENTRY_ID,
      meal_template_id: MEAL_ID,
      entry_date: new Date(2026, 5, 10),
      foods: componentFoods,
    });
    vi.mocked(foodEntryService.updateFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        quantity: 2,
        unit: 'serving',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated to 2 serving.');
    expect(foodEntryService.updateFoodEntryMeal).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      {
        meal_template_id: MEAL_ID,
        entry_date: '2026-06-10',
        quantity: 2,
        unit: 'serving',
        foods: componentFoods,
      }
    );
  });

  // Changing ONLY the meal type of a meal container must be a metadata-only
  // move: it must not round-trip/rebuild the component food_entries (which
  // would rewrite historical nutrition snapshots or drop components whose
  // food/variant no longer exists).
  it('changes only the time of a food entry', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        entry_time: '08:30',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: time to 08:30.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { quantity: undefined, unit: undefined, entry_time: '08:30' },
      { preserveSnapshot: true, syncParentMeal: true }
    );
  });

  it('passes syncParentMeal when updating entry_time on a food_entry', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        entry_time: '13:30',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: time to 13:30.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { quantity: undefined, unit: undefined, entry_time: '13:30' },
      { preserveSnapshot: true, syncParentMeal: true }
    );
  });

  it('rejects an invalid entry_time', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        entry_time: '25:99',
      },
      opts
    );

    expect(String(result)).toContain('HH:MM');
    expect(foodEntryService.updateFoodEntry).not.toHaveBeenCalled();
  });

  it('changes only the time of a meal entry without rebuilding its components', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
      entry_time: '12:00:00',
    });
    vi.mocked(foodEntryService.setFoodEntryMealTime).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        entry_time: '13:15',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: time to 13:15.');
    expect(foodEntryService.setFoodEntryMealTime).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      '13:15'
    );
    expect(
      foodEntryService.getFoodEntryMealWithComponents
    ).not.toHaveBeenCalled();
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
  });

  it('reports no change when the meal already has the requested time', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
      entry_time: '13:15:00',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        entry_time: '13:15',
      },
      opts
    );

    expect(result).toBe('✅ Entry already has the requested values.');
    expect(foodEntryService.setFoodEntryMealTime).not.toHaveBeenCalled();
  });

  it('saves a different seconds value instead of reporting no change', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
      entry_time: '13:15:00',
    });
    vi.mocked(foodEntryService.setFoodEntryMealTime).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        entry_time: '13:15:30',
      },
      opts
    );

    expect(foodEntryService.setFoodEntryMealTime).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      '13:15:30'
    );
    expect(String(result)).toContain('Entry updated');
  });

  it('reads a time-only edit without an action as an update, never a delete', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
      entry_time: '12:00:00',
    });
    vi.mocked(foodEntryService.setFoodEntryMealTime).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        entry_time: '13:15',
      },
      opts
    );

    expect(foodEntryService.deleteFoodEntryMeal).not.toHaveBeenCalled();
    expect(foodEntryService.setFoodEntryMealTime).toHaveBeenCalled();
    expect(String(result)).toContain('Entry updated');
  });

  it('changes meal type and time together in one metadata update', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
      entry_time: '12:00:00',
    });
    vi.mocked(foodEntryService.updateFoodEntryMealMetadata).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        entry_time: '10:30',
      },
      opts
    );

    expect(foodEntryService.updateFoodEntryMealMetadata).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { mealTypeId: MEAL_TYPE_ID, entryTime: '10:30' }
    );
    expect(foodEntryService.moveFoodEntryMealToMealType).not.toHaveBeenCalled();
    expect(foodEntryService.setFoodEntryMealTime).not.toHaveBeenCalled();
    expect(String(result)).toContain('Second breakfast');
  });

  it('moves a meal entry to a custom meal type without rebuilding its components', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
    });
    vi.mocked(foodEntryService.moveFoodEntryMealToMealType).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Second breakfast.');
    expect(foodEntryService.moveFoodEntryMealToMealType).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      MEAL_TYPE_ID
    );
    expect(
      foodEntryService.getFoodEntryMealWithComponents
    ).not.toHaveBeenCalled();
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
  });

  // A redundant quantity copied from the diary must not trigger a rebuild:
  // when the value equals the container's current quantity the move stays
  // metadata-only.
  it('moves a meal entry when a redundant quantity equals the existing value', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
    });
    vi.mocked(foodEntryService.moveFoodEntryMealToMealType).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        quantity: 1,
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Second breakfast.');
    expect(foodEntryService.moveFoodEntryMealToMealType).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      MEAL_TYPE_ID
    );
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
    expect(
      foodEntryService.getFoodEntryMealWithComponents
    ).not.toHaveBeenCalled();
  });

  // Same for a redundant unit that equals the existing unit.
  it('moves a meal entry when a redundant unit equals the existing value', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
    });
    vi.mocked(foodEntryService.moveFoodEntryMealToMealType).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        unit: 'serving',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: meal type to Second breakfast.');
    expect(foodEntryService.moveFoodEntryMealToMealType).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      MEAL_TYPE_ID
    );
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
  });

  // A plain no-op (redundant quantity, no meal type change) must not rebuild
  // components and must not fabricate a change message.
  it('no-ops when a redundant quantity equals the existing value and no meal type is given', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: 'default-id',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        quantity: 1,
      },
      opts
    );

    expect(result).toBe('✅ Entry already has the requested values.');
    expect(foodEntryService.moveFoodEntryMealToMealType).not.toHaveBeenCalled();
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
    expect(
      foodEntryService.getFoodEntryMealWithComponents
    ).not.toHaveBeenCalled();
  });

  // Same meal type + redundant quantity/unit: nothing to do, no fake message.
  it('no-ops when the meal type and quantity are unchanged', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        quantity: 1,
      },
      opts
    );

    expect(result).toBe('✅ Entry already has the requested values.');
    expect(foodEntryService.moveFoodEntryMealToMealType).not.toHaveBeenCalled();
    expect(foodEntryService.updateFoodEntryMeal).not.toHaveBeenCalled();
  });

  // A REAL quantity change still uses the full rebuild path (components are
  // re-scaled to the new portion).
  it('rebuilds components when the quantity actually changes', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
    });
    vi.mocked(
      foodEntryService.getFoodEntryMealWithComponents
    ).mockResolvedValue({
      id: ENTRY_ID,
      meal_template_id: MEAL_ID,
      entry_date: new Date(2026, 5, 10),
      foods: [
        { food_id: FOOD_ID, variant_id: VARIANT_ID, quantity: 100, unit: 'g' },
      ],
    });
    vi.mocked(foodEntryService.updateFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        quantity: 2,
      },
      opts
    );

    expect(result).toBe(
      '✅ Entry updated: quantity to 2, meal type to Second breakfast.'
    );
    expect(foodEntryService.updateFoodEntryMeal).toHaveBeenCalled();
    expect(foodEntryService.moveFoodEntryMealToMealType).not.toHaveBeenCalled();
  });

  // A real quantity change with an UNCHANGED meal type must still use the full
  // rebuild path, but the confirmation must mention only the quantity — the
  // category did not change.
  it('rebuilds on a real quantity change but does not report an unchanged meal type', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: MEAL_TYPE_ID,
    });
    vi.mocked(
      foodEntryService.getFoodEntryMealWithComponents
    ).mockResolvedValue({
      id: ENTRY_ID,
      meal_template_id: MEAL_ID,
      entry_date: new Date(2026, 5, 10),
      foods: [
        { food_id: FOOD_ID, variant_id: VARIANT_ID, quantity: 100, unit: 'g' },
      ],
    });
    vi.mocked(foodEntryService.updateFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_type_id: MEAL_TYPE_ID,
        quantity: 2,
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: quantity to 2.');
    expect(result).not.toContain('meal type');
    expect(foodEntryService.updateFoodEntryMeal).toHaveBeenCalled();
    expect(foodEntryService.moveFoodEntryMealToMealType).not.toHaveBeenCalled();
  });

  it('maps a missing meal entry to NOT_FOUND', async () => {
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue(null);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        quantity: 2,
        unit: 'serving',
      },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Entry with ID '${ENTRY_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });
});

describe('update_food_variant', () => {
  it('describes what update_existing_entries does to diary entries', () => {
    const description = tools.sparky_manage_food.description ?? '';

    expect(description).toContain(
      "the active account's diary entries (any date)"
    );
    expect(description).toContain(
      "the parent food's name, brand and photos (diary-set photos are replaced; their files are deleted once nothing else uses them)"
    );
    expect(description).toContain(
      'an entry whose unit changes is left as it was when its quantity is unknown, or when the units do not convert and the old or new serving size is unknown'
    );
    expect(description).toContain(
      'Quantity is kept when the unit is unchanged'
    );
    expect(description).toContain('the serving count is kept');
    expect(description).toContain('No undo.');
  });

  it('updates only the provided fields and renders the updated variant', async () => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Oatmeal',
      user_id: 'user-1',
    });
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      calories: 390,
      serving_size: 100,
      serving_unit: 'g',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        calories: 390,
        fiber: 10,
      },
      opts
    );

    expect(result).toBe(
      '✅ Food variant updated for "Oatmeal" (390 kcal per 100 g).'
    );
    expect(foodRepository.updateFoodVariant).toHaveBeenCalledWith(
      VARIANT_ID,
      { calories: 390, dietary_fiber: 10 },
      'user-1'
    );
    expect(foodCoreService.updateFoodEntriesSnapshot).not.toHaveBeenCalled();
  });

  // #2115/#1958/#1925: caffeine_mg and alcohol_g were added as first-class
  // food_variants columns, but this tool's field map was never updated, so
  // asking Sparky to add caffeine (or alcohol) to an existing drink silently
  // had no field to write it to.
  it('updates caffeine_mg and alcohol_g on an existing variant', async () => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Cold Brew',
      user_id: 'user-1',
    });
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      calories: 5,
      serving_size: 355,
      serving_unit: 'ml',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        caffeine_mg: 200,
        alcohol_g: 0,
      },
      opts
    );

    expect(result).toBe(
      '✅ Food variant updated for "Cold Brew" (5 kcal per 355 ml).'
    );
    expect(foodRepository.updateFoodVariant).toHaveBeenCalledWith(
      VARIANT_ID,
      { caffeine_mg: 200, alcohol_g: 0 },
      'user-1'
    );
  });

  it('updates water_ml on an existing variant', async () => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Watermelon',
      user_id: 'user-1',
    });
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      calories: 30,
      serving_size: 100,
      serving_unit: 'g',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        water_ml: 91,
      },
      opts
    );

    expect(result).toBe(
      '✅ Food variant updated for "Watermelon" (30 kcal per 100 g).'
    );
    expect(foodRepository.updateFoodVariant).toHaveBeenCalledWith(
      VARIANT_ID,
      { water_ml: 91 },
      'user-1'
    );
  });

  it('refreshes diary snapshots when update_existing_entries is true', async () => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Oatmeal',
      user_id: 'user-1',
    });
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      calories: 390,
      serving_size: 100,
      serving_unit: 'g',
    });
    vi.mocked(foodCoreService.updateFoodEntriesSnapshot).mockResolvedValue({
      message: 'Food entries updated successfully.',
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        calories: 390,
        update_existing_entries: true,
      },
      opts
    );

    expect(foodCoreService.updateFoodEntriesSnapshot).toHaveBeenCalledWith(
      'user-1',
      FOOD_ID,
      VARIANT_ID
    );
  });

  it.each([
    [null, false],
    ['', false],
    ['false', false],
    ['FALSE', false],
    [0, false],
    ['true', true],
    [1, true],
  ])('reads update_existing_entries %j as %s', async (flag, refreshes) => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Oatmeal',
      user_id: 'user-1',
    });
    vi.mocked(foodRepository.updateFoodVariant).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
      calories: 390,
      serving_size: 100,
      serving_unit: 'g',
    });
    vi.mocked(foodCoreService.updateFoodEntriesSnapshot).mockResolvedValue({
      message: 'Food entries updated successfully.',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        calories: 390,
        update_existing_entries: flag,
      } as never,
      opts
    );

    expect(String(result)).not.toContain('Error');
    expect(
      vi.mocked(foodCoreService.updateFoodEntriesSnapshot).mock.calls.length
    ).toBe(refreshes ? 1 : 0);
  });

  it('rejects an update_existing_entries value that is not a flag', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food_variant',
        variant_id: VARIANT_ID,
        calories: 390,
        update_existing_entries: 'yes please',
      } as never,
      opts
    );

    expect(String(result)).toContain('update_existing_entries');
    expect(foodRepository.updateFoodVariant).not.toHaveBeenCalled();
    expect(foodCoreService.updateFoodEntriesSnapshot).not.toHaveBeenCalled();
  });

  it('rejects a default-variant lookup on a food the user does not own', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Eggs',
      user_id: 'someone-else',
      default_variant: { id: VARIANT_ID },
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food_variant', food_id: FOOD_ID, calories: 100 },
      opts
    );

    expect(result).toBe(
      `Error [VALIDATION]: Default variant for food_id "${FOOD_ID}" not found or not editable.`
    );
  });

  it('returns a DB error when neither id is provided (MCP quirk)', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food_variant', calories: 100 },
      opts
    );
    expect(result).toBe(DB_ERROR_TEXT);
  });

  it('returns a DB error when no updatable field is provided (MCP quirk)', async () => {
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: VARIANT_ID,
      food_id: FOOD_ID,
    });
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Oatmeal',
      user_id: 'user-1',
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food_variant', variant_id: VARIANT_ID },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
    expect(foodRepository.updateFoodVariant).not.toHaveBeenCalled();
  });
});

function setupCopyTools() {
  tools = buildFoodTools(COPY_OWNER, 'UTC');
  vi.mocked(canAccessUserData).mockResolvedValue(true);
  vi.mocked(createOrReplayMealCopy).mockResolvedValue({
    copied: 1,
    skippedEmpty: 0,
    replayed: false,
  });
}

describe('copy_from_yesterday', () => {
  const dates = { source_date: '2026-06-09', target_date: '2026-06-10' };
  const copy = (args: Record<string, unknown> = {}) =>
    tools.sparky_manage_food.execute!(
      { action: 'copy_from_yesterday', ...args },
      opts
    );

  beforeEach(setupCopyTools);

  it('copies the entire previous day in one request and counts meal slots', async () => {
    const today = todayInZone('UTC');
    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce({
      copied: 3,
      skippedEmpty: 0,
      replayed: false,
    });

    expect(await copy()).toBe(`✅ Copied 3 meal slots to ${today}.`);
    expect(createOrReplayMealCopy).toHaveBeenCalledExactlyOnceWith(
      COPY_OWNER,
      COPY_OWNER,
      {
        kind: 'day',
        client_id: expect.any(String),
        expectedOwnerId: COPY_OWNER,
        sourceDate: addDays(today, -1),
        targetDate: today,
      }
    );
    expect(clearUserTdeeCache).toHaveBeenCalledExactlyOnceWith(COPY_OWNER);
  });

  it('uses the built-in meal ID, preserves entry times and reports an empty source', async () => {
    vi.mocked(mealTypeRepository.getAllMealTypes).mockResolvedValueOnce([
      { id: MEAL_TYPE_ID, name: 'Breakfast', sort_order: 1, user_id: null },
    ]);
    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce({
      copied: 0,
      skippedEmpty: 1,
      replayed: false,
    });
    expect(await copy({ ...dates, meal_type: 'breakfast' })).toBe(
      '✅ No entries found to copy from the source date.'
    );
    expect(createOrReplayMealCopy).toHaveBeenCalledExactlyOnceWith(
      COPY_OWNER,
      COPY_OWNER,
      {
        kind: 'meal',
        client_id: expect.any(String),
        expectedOwnerId: COPY_OWNER,
        sourceDate: dates.source_date,
        targetDates: [dates.target_date],
        sourceMealTypeId: MEAL_TYPE_ID,
        targetMealTypeId: MEAL_TYPE_ID,
        useCurrentTime: false,
      }
    );
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });

  it('infers a copy, prefers a custom ID and defaults to yesterday in the diary zone', async () => {
    const zone = 'Pacific/Kiritimati';
    tools = buildFoodTools(COPY_OWNER, zone);
    const today = todayInZone(zone);
    const target = addDays(today, 3);
    const result = await tools.sparky_manage_food.execute!(
      manageFoodInput.parse({
        target_date: target,
        meal_type_id: MEAL_TYPE_ID,
        meal_type: 'breakfast',
      }),
      opts
    );
    expect(result).toBe(`✅ Copied 1 meal slot to ${target}.`);
    expect(mealTypeRepository.getMealTypeById).not.toHaveBeenCalled();
    expect(mealTypeRepository.getAllMealTypes).not.toHaveBeenCalled();
    expect(createOrReplayMealCopy).toHaveBeenCalledExactlyOnceWith(
      COPY_OWNER,
      COPY_OWNER,
      expect.objectContaining({
        kind: 'meal',
        sourceDate: addDays(today, -1),
        sourceMealTypeId: MEAL_TYPE_ID,
        targetMealTypeId: MEAL_TYPE_ID,
        targetDates: [target],
      })
    );
  });

  it('creates distinct servings when no client_id is given, even for repeated tool IDs', async () => {
    await copy(dates);
    await copy(dates);
    const ids = vi
      .mocked(createOrReplayMealCopy)
      .mock.calls.map(([, , req]) => req.client_id);
    expect(new Set(ids).size).toBe(2);
  });

  it('keeps the client UUID through the published schema and reports a replay', async () => {
    const input = (tools.sparky_manage_food.inputSchema as z.ZodType).parse({
      action: 'copy_from_yesterday',
      ...dates,
      client_id: COPY_ID,
    });
    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce({
      copied: 1,
      skippedEmpty: 0,
      replayed: true,
    });
    const result = await withFixedActor('parent', () =>
      tools.sparky_manage_food.execute!(input as never, opts)
    );
    expect(canAccessUserData).toHaveBeenCalledExactlyOnceWith(
      COPY_OWNER,
      'diary',
      'parent'
    );
    expect(createOrReplayMealCopy).toHaveBeenCalledExactlyOnceWith(
      COPY_OWNER,
      'parent',
      expect.objectContaining({
        client_id: COPY_ID,
        expectedOwnerId: COPY_OWNER,
      })
    );
    expect(result).toBe('✅ Already copied 1 meal slot to 2026-06-10.');
    expect(clearUserTdeeCache).toHaveBeenCalledExactlyOnceWith(COPY_OWNER);
  });

  it('identifies an empty replay as the original result and explains how to copy new entries', async () => {
    vi.mocked(createOrReplayMealCopy).mockResolvedValueOnce({
      copied: 0,
      skippedEmpty: 1,
      replayed: true,
    });
    expect(await copy({ ...dates, client_id: COPY_ID })).toBe(
      '✅ The original copy found no entries. Use a new client_id to copy newly added entries.'
    );
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });

  it('checks diary write permission before looking up a receipt', async () => {
    vi.mocked(canAccessUserData).mockResolvedValueOnce(false);
    const result = await withFixedActor('parent', () =>
      copy({ ...dates, client_id: COPY_ID })
    );
    expect(result).toMatch(/^Error \[FORBIDDEN\]/);
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });

  it.each([
    { client_id: 'not-a-uuid' },
    { source_date: dates.target_date },
    { target_date: '2026-02-30' },
    { meal_type: '  ' },
    { meal_type: 'missing' },
  ])('rejects invalid copies before writing: %j', async (args) => {
    expect(await copy({ ...dates, ...args })).toMatch(/^Error \[VALIDATION\]/);
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });

  it('returns a tool error without clearing the cache or attempting a second write on failure', async () => {
    vi.mocked(createOrReplayMealCopy).mockRejectedValueOnce(
      new Error('write failed')
    );
    expect(await copy(dates)).toBe(DB_ERROR_TEXT);
    expect(createOrReplayMealCopy).toHaveBeenCalledTimes(1);
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });

  it('reports conflicting retries without retrying under another key', async () => {
    vi.mocked(createOrReplayMealCopy).mockRejectedValueOnce(
      Object.assign(new Error('conflict'), { statusCode: 409 })
    );
    expect(await copy({ ...dates, client_id: COPY_ID })).toContain('client_id');
    expect(createOrReplayMealCopy).toHaveBeenCalledTimes(1);
    expect(clearUserTdeeCache).not.toHaveBeenCalled();
  });
});

describe('save_as_meal_template', () => {
  // Regression tests for action inference
  it('infers log_meal (not save_as_meal_template) when action is omitted', async () => {
    vi.mocked(mealService.searchMeals).mockResolvedValue([
      { id: MEAL_ID, name: 'Overnight Oats' },
    ]);
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        meal_name: 'Overnight Oats',
        entry_date: '2026-06-10',
        meal_type: 'breakfast',
      },
      opts
    );

    expect(result).toBe(
      '✅ Meal "Overnight Oats" logged for Breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenCalled();
    expect(mealService.createMealFromDiaryEntries).not.toHaveBeenCalled();
  });

  // Regression: a logging date misfiled under target_date must not be
  // interpreted as copy_from_yesterday when a meal selector is present.
  // The action inference checks log_meal before copy_from_yesterday so the
  // salvage logic can remap target_date -> entry_date instead of running a
  // different data-writing operation.
  it('infers log_meal (not copy_from_yesterday) for meal_name + meal_type_id + target_date without action', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(mealService.searchMeals).mockResolvedValue([
      { id: MEAL_ID, name: 'Overnight Oats' },
    ]);
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        meal_name: 'Overnight Oats',
        meal_type_id: MEAL_TYPE_ID,
        target_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Meal "Overnight Oats" logged for Second breakfast on 2026-06-10.'
    );
    expect(foodEntryService.createFoodEntryMeal).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({
        meal_template_id: MEAL_ID,
        meal_type_id: MEAL_TYPE_ID,
        entry_date: '2026-06-10',
      })
    );
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  // Regression: an incomplete log_meal (meal_name/meal_id + a date but no meal
  // type selector) must surface a validation error instead of falling through
  // to a full-day copy. The action inference routes any meal intent with a
  // date to log_meal before copy_from_yesterday.
  it('returns MISSING_PARAMS (not a copy) for meal_name + date without a meal type selector', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        meal_name: 'Overnight Oats',
        target_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      'Missing required parameters: meal_type_id (or meal_type)'
    );
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  it('returns MISSING_PARAMS (not a copy) for meal_id + date without a meal type selector', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        meal_id: MEAL_ID,
        target_date: '2026-06-10',
      },
      opts
    );

    expect(result).toContain(
      'Missing required parameters: meal_type_id (or meal_type)'
    );
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  // Regression: an incidental date field on an update/delete call must not be
  // reinterpreted as a full-day copy. Entry/food-targeted operations win over
  // target_date/source_date in action inference.
  it('infers update_entry (not a copy) for entry_id + quantity + target_date', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        quantity: 2,
        target_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe('✅ Entry updated: quantity to 2.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalled();
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  it('infers delete_entry (not a copy) for entry_id + entry_type + source_date', async () => {
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        source_date: '2026-06-09',
      },
      opts
    );

    expect(result).toBe('✅ Entry deleted.');
    expect(foodEntryService.deleteFoodEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID
    );
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  it('infers delete_food (not a copy) for food_id + target_date', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodCoreService.deleteFood).mockResolvedValue({
      message: 'Food and all its references deleted permanently.',
      status: 'deleted',
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        food_id: FOOD_ID,
        target_date: '2026-06-10',
      },
      opts
    );

    expect(result).toBe(
      '✅ Food "Eggs" deleted (including variants). Your logged diary entries are preserved.'
    );
    expect(foodCoreService.deleteFood).toHaveBeenCalled();
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });

  // Regression: diary rows carry entry_id + entry_type together with
  // food_name/meal_name, so entry-targeted operations must win over log/
  // lookup inference — otherwise the salvage logic would drop entry_id and run
  // a different data-writing operation.
  it('infers update_entry (not log_food) for entry_id + food_name + quantity + meal_type_id', async () => {
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        food_name: 'Eggs',
        quantity: 2,
        meal_type_id: MEAL_TYPE_ID,
      },
      opts
    );

    expect(result).toContain('✅ Entry updated');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalled();
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('infers update_entry (not log_meal) for entry_id + meal_name + meal_type_id', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(foodEntryService.getFoodEntryMealMeta).mockResolvedValue({
      id: ENTRY_ID,
      quantity: 1,
      unit: 'serving',
      meal_type_id: null,
    });
    vi.mocked(foodEntryService.moveFoodEntryMealToMealType).mockResolvedValue({
      id: ENTRY_ID,
      meal_type_id: MEAL_TYPE_ID,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry_meal',
        meal_name: 'Overnight Oats',
        meal_type_id: MEAL_TYPE_ID,
      },
      opts
    );

    expect(result).toContain('✅ Entry updated');
    expect(foodEntryService.moveFoodEntryMealToMealType).toHaveBeenCalled();
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
  });

  it('infers delete_entry (not lookup) for entry_id + entry_type + food_name', async () => {
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);

    const result = await tools.sparky_manage_food.execute!(
      {
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        food_name: 'Eggs',
      },
      opts
    );

    expect(result).toBe('✅ Entry deleted.');
    expect(foodEntryService.deleteFoodEntry).toHaveBeenCalledWith(
      'user-1',
      ENTRY_ID
    );
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
  });

  it('requires explicit action for save_as_meal_template', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(mealService.createMealFromDiaryEntries).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Second Breakfast',
    });
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Second Breakfast',
      foods: [{}, {}],
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'save_as_meal_template',
        meal_name: 'My Second Breakfast',
        entry_date: '2026-06-10',
        meal_type_id: MEAL_TYPE_ID,
      },
      opts
    );

    expect(result).toBe(
      '✅ Meal template "My Second Breakfast" saved with 2 food items.'
    );
    // The resolved ID is passed through to the service, not the name.
    expect(mealService.createMealFromDiaryEntries).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      MEAL_TYPE_ID,
      'My Second Breakfast',
      null,
      false,
      null,
      1,
      1,
      1,
      'serving',
      null
    );
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
  });

  it('saves the slot as a template and counts its foods', async () => {
    vi.mocked(mealService.createMealFromDiaryEntries).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Lunch',
    });
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Lunch',
      foods: [{}, {}],
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'save_as_meal_template',
        entry_date: '2026-06-10',
        meal_type: 'lunch',
        meal_name: 'My Lunch',
      },
      opts
    );

    expect(result).toBe('✅ Meal template "My Lunch" saved with 2 food items.');
    // The resolved system default is passed through as its ID.
    expect(mealService.createMealFromDiaryEntries).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      'lunch-id',
      'My Lunch',
      null,
      false,
      null,
      1,
      1,
      1,
      'serving',
      null
    );
  });

  it('saves using meal_type_id and passes the ID through to the service', async () => {
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: MEAL_TYPE_ID,
      name: 'Second breakfast',
    });
    vi.mocked(mealService.createMealFromDiaryEntries).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Second Breakfast',
    });
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'My Second Breakfast',
      foods: [{}, {}],
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'save_as_meal_template',
        entry_date: '2026-06-10',
        meal_type_id: MEAL_TYPE_ID,
        meal_name: 'My Second Breakfast',
      },
      opts
    );

    expect(result).toBe(
      '✅ Meal template "My Second Breakfast" saved with 2 food items.'
    );
    // The resolved ID must survive to the end of the flow so the repository
    // query matches exactly this meal type (not any same-named one).
    expect(mealService.createMealFromDiaryEntries).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      MEAL_TYPE_ID,
      'My Second Breakfast',
      null,
      false,
      null,
      1,
      1,
      1,
      'serving',
      null
    );
  });

  it('surfaces an empty slot as a DB error (message lacks "not found")', async () => {
    vi.mocked(mealService.createMealFromDiaryEntries).mockRejectedValue(
      new Error('No food entries found for Lunch on 2026-06-10.')
    );

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'save_as_meal_template',
        entry_date: '2026-06-10',
        meal_type: 'lunch',
        meal_name: 'My Lunch',
      },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });

  it('forwards custom total_servings, serving_size, and serving_unit on save_as_meal_template', async () => {
    vi.mocked(mealService.createMealFromDiaryEntries).mockResolvedValue({
      id: MEAL_ID,
      name: 'Batch Chili',
      total_servings: 6,
      serving_size: 250,
      serving_unit: 'g',
    });
    vi.mocked(mealService.getMealById).mockResolvedValue({
      id: MEAL_ID,
      name: 'Batch Chili',
      total_servings: 6,
      serving_size: 250,
      serving_unit: 'g',
      foods: [{}, {}, {}],
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'save_as_meal_template',
        entry_date: '2026-06-10',
        meal_type: 'dinner',
        meal_name: 'Batch Chili',
        total_servings: 6,
        serving_size: 250,
        serving_unit: 'grams',
      },
      opts
    );

    expect(mealService.createMealFromDiaryEntries).toHaveBeenCalledWith(
      'user-1',
      '2026-06-10',
      'dinner-id',
      'Batch Chili',
      null,
      false,
      null,
      1,
      6,
      250,
      'g',
      null
    );
    expect(result).toContain(
      'Meal template "Batch Chili" saved with 3 food items'
    );
    expect(result).toContain('6 servings');
  });
});

describe('create_meal', () => {
  const VARIANT_ID_2 = '77777777-7777-4777-8777-777777777777';
  const CHILD_MEAL_ID = '88888888-8888-4888-8888-888888888888';

  const riceRow = {
    id: FOOD_ID_2,
    name: 'White Rice',
    brand: null,
    user_id: 'user-1',
    default_variant: {
      id: VARIANT_ID_2,
      food_id: FOOD_ID_2,
      serving_size: 100,
      serving_unit: 'g',
      calories: 130,
      protein: 2.7,
      carbs: 28,
      fat: 0.3,
      saturated_fat: 0.1,
      polyunsaturated_fat: null,
      monounsaturated_fat: null,
      trans_fat: null,
      cholesterol: 0,
      sodium: 1,
      potassium: 35,
      dietary_fiber: 0.4,
      sugars: 0.1,
      vitamin_a: null,
      vitamin_c: null,
      calcium: 10,
      iron: 0.2,
      caffeine_mg: null,
      water_ml: null,
      alcohol_g: null,
      added_sugars: 5,
      glycemic_index: 'High',
      custom_nutrients: { selenium: 7.5 },
    },
  };

  it('creates a multi-serving meal template directly by food_id with full nutrition snapshots and no diary writes', async () => {
    vi.mocked(foodRepository.getFoodById).mockImplementation(async (id) => {
      if (id === FOOD_ID) return eggsRow;
      if (id === FOOD_ID_2) return riceRow;
      return null;
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Egg Rice Bowl',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 4,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Egg Rice Bowl',
        description: 'Meal prep',
        notes: 'Cook rice, scramble eggs.',
        total_servings: 4,
        ingredients: [
          { food_id: FOOD_ID, quantity: 400, unit: 'g' },
          { food_id: FOOD_ID_2, quantity: 600, unit: 'g' },
        ],
      },
      opts
    );

    expect(mealService.createMeal).toHaveBeenCalledWith('user-1', {
      name: 'Egg Rice Bowl',
      description: 'Meal prep',
      notes: 'Cook rice, scramble eggs.',
      is_public: false,
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 4,
      foods: [
        expect.objectContaining({
          item_type: 'food',
          food_id: FOOD_ID,
          variant_id: VARIANT_ID,
          quantity: 400,
          unit: 'g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 155,
          protein: 13,
          carbs: 1.1,
          fat: 11,
          sodium: 124,
          added_sugars: null,
        }),
        expect.objectContaining({
          item_type: 'food',
          food_id: FOOD_ID_2,
          variant_id: VARIANT_ID_2,
          quantity: 600,
          unit: 'g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 130,
          protein: 2.7,
          carbs: 28,
          fat: 0.3,
          added_sugars: 5,
          glycemic_index: 'High',
          custom_nutrients: { selenium: 7.5 },
        }),
      ],
    });
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
    // Total: Eggs 4*155=620 + Rice 6*130=780 => 1400 kcal / 4 servings = 350 kcal
    expect(result).toContain(
      '✅ Meal template "Egg Rice Bowl" created with 2 ingredients (4 servings).'
    );
    expect(result).toContain('Per serving: 350 kcal');
    expect(result).toContain(`meal_id: ${MEAL_ID}`);
  });

  it('creates a meal with custom serving_unit and serving_size and converts ingredient units', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(riceRow);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Rice Pot',
      serving_size: 250,
      serving_unit: 'g',
      total_servings: 4,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Rice Pot',
        total_servings: 4,
        serving_size: 250,
        serving_unit: 'grams',
        ingredients: [{ food_id: FOOD_ID_2, quantity: 0.5, unit: 'kg' }],
      },
      opts
    );

    expect(mealService.createMeal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        serving_size: 250,
        serving_unit: 'g',
        total_servings: 4,
        foods: [
          expect.objectContaining({
            food_id: FOOD_ID_2,
            quantity: 500,
            unit: 'g',
          }),
        ],
      })
    );
    expect(result).toContain('4 servings of 250 g');
    expect(result).toContain(`meal_id: ${MEAL_ID}`);
  });

  it('resolves ingredients by exact food_name and accepts JSON-string ingredients', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      eggsRow,
    ]);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Omelette',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 2,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Omelette',
        total_servings: 2,
        ingredients: JSON.stringify([
          { food_name: 'eggs', quantity: 2, unit: 'serving' },
        ]),
      },
      opts
    );

    expect(mealService.createMeal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        total_servings: 2,
        foods: [
          expect.objectContaining({
            food_id: FOOD_ID,
            variant_id: VARIANT_ID,
            quantity: 200,
            unit: 'g',
          }),
        ],
      })
    );
    expect(result).toContain('Meal template "Omelette" created');
  });

  it('infers create_meal when action is omitted and ingredients are supplied', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Quick Eggs',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 1,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        meal_name: 'Quick Eggs',
        ingredients: [{ food_id: FOOD_ID, quantity: 100, unit: 'g' }],
      },
      opts
    );

    expect(mealService.createMeal).toHaveBeenCalled();
    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
    expect(result).toContain('Meal template "Quick Eggs" created');
  });

  it('lists close matches and writes nothing when a food_name is missing', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { ...eggsRow, name: 'Eggs, Whole' },
    ]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Scramble',
        ingredients: [{ food_name: 'Eggs', quantity: 100, unit: 'g' }],
      },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('Eggs, Whole');
    expect(result).toContain(FOOD_ID);
    expect(mealService.createMeal).not.toHaveBeenCalled();
  });

  it('collects all ingredient errors before writing (incompatible units, non-UUID external IDs, missing foods)', async () => {
    vi.mocked(foodRepository.getFoodById).mockImplementation(async (id) => {
      if (id === FOOD_ID) return eggsRow;
      return null;
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Broken Meal',
        ingredients: [
          { food_id: 'usda-12345', quantity: 100, unit: 'g' },
          { food_id: FOOD_ID, quantity: 1, unit: 'cup' },
          { food_id: FOOD_ID_2, quantity: 50, unit: 'g' },
        ],
      },
      opts
    );

    expect(result).toContain('Error [VALIDATION]');
    expect(result).toContain('Ingredient #1');
    expect(result).toContain('Ingredient #2');
    expect(result).toContain('Ingredient #3');
    expect(mealService.createMeal).not.toHaveBeenCalled();
  });

  it('rejects empty ingredients, malformed JSON, and conflicting food_id + child_meal_id', async () => {
    const emptyRes = await tools.sparky_manage_food.execute!(
      { action: 'create_meal', meal_name: 'Empty', ingredients: [] },
      opts
    );
    expect(emptyRes).toContain('Error [VALIDATION]');

    const badJsonRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Bad JSON',
        ingredients: '{not json',
      },
      opts
    );
    expect(badJsonRes).toContain('Error [VALIDATION]');

    const conflictRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Conflict',
        ingredients: [
          {
            food_id: FOOD_ID,
            child_meal_id: CHILD_MEAL_ID,
            quantity: 1,
            unit: 'serving',
          },
        ],
      },
      opts
    );
    expect(conflictRes).toContain('Error [VALIDATION]');
    expect(mealService.createMeal).not.toHaveBeenCalled();
  });

  it('supports linking an existing sub-meal via child_meal_id and surfaces ValidationError from mealService', async () => {
    vi.mocked(mealService.resolveChildMealSnapshot).mockResolvedValue({
      name: 'House Sauce',
      serving_size: 200,
      serving_unit: 'ml',
      child_serving_size: 50,
      total_servings: 4,
      calories: 400,
      protein: 4,
      carbs: 20,
      fat: 32,
      added_sugars: null,
      custom_nutrients: {},
    });
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Sauced Bowl',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 2,
    });

    const okRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Sauced Bowl',
        total_servings: 2,
        ingredients: [
          { child_meal_id: CHILD_MEAL_ID, quantity: 2, unit: 'serving' },
        ],
      },
      opts
    );

    expect(mealService.resolveChildMealSnapshot).toHaveBeenCalledWith(
      'user-1',
      CHILD_MEAL_ID,
      expect.any(Map)
    );
    expect(mealService.createMeal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        foods: [
          expect.objectContaining({
            item_type: 'meal',
            child_meal_id: CHILD_MEAL_ID,
            quantity: 100,
            unit: 'ml',
            serving_size: 200,
            serving_unit: 'ml',
            calories: 400,
            protein: 4,
            carbs: 20,
            fat: 32,
            added_sugars: null,
            custom_nutrients: null,
          }),
        ],
      })
    );
    // Child total is 400 kcal over 200ml (4 servings of 50ml). Using 2 servings = 200 kcal -> / 2 servings = 100 kcal.
    expect(okRes).toContain('Per serving: 100 kcal');

    vi.mocked(mealService.createMeal).mockRejectedValueOnce(
      new ValidationError('Meal nesting is too deep (max 5 levels).')
    );
    const errRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Too Deep',
        ingredients: [
          { child_meal_id: CHILD_MEAL_ID, quantity: 1, unit: 'serving' },
        ],
      },
      opts
    );
    expect(errRes).toBe(
      'Error [VALIDATION]: Meal nesting is too deep (max 5 levels).'
    );
  });

  it('handles explicit variant_id, null keys inside JSON-string ingredients, and child-meal unit conversion/rejection', async () => {
    const PIECE_VARIANT_ID = '99999999-9999-4999-8999-999999999999';
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodRepository.getFoodVariantById).mockResolvedValue({
      id: PIECE_VARIANT_ID,
      food_id: FOOD_ID,
      serving_size: 1,
      serving_unit: 'piece',
      calories: 70,
      protein: 6,
      carbs: 0.5,
      fat: 5,
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.resolveChildMealSnapshot).mockResolvedValue({
      name: 'Broth',
      serving_size: 1000,
      serving_unit: 'ml',
      child_serving_size: 250,
      total_servings: 4,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      added_sugars: null,
      custom_nutrients: {},
    });
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Egg Drop Soup',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 2,
    });

    const okRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Egg Drop Soup',
        total_servings: 2,
        ingredients: JSON.stringify([
          {
            food_id: FOOD_ID,
            food_name: null,
            variant_id: PIECE_VARIANT_ID,
            quantity: 4,
            unit: 'pieces',
          },
          {
            child_meal_id: CHILD_MEAL_ID,
            quantity: 0.5,
            unit: 'l',
          },
        ]),
      },
      opts
    );

    expect(mealService.createMeal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        foods: [
          expect.objectContaining({
            food_id: FOOD_ID,
            variant_id: PIECE_VARIANT_ID,
            quantity: 4,
            unit: 'piece',
            calories: 70,
          }),
          expect.objectContaining({
            item_type: 'meal',
            child_meal_id: CHILD_MEAL_ID,
            quantity: 500,
            unit: 'ml',
            serving_size: 1000,
            serving_unit: 'ml',
          }),
        ],
      })
    );
    expect(okRes).toContain('Per serving: 140 kcal');

    const badChildUnit = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Bad Unit',
        ingredients: [
          { child_meal_id: CHILD_MEAL_ID, quantity: 100, unit: 'g' },
        ],
      },
      opts
    );
    expect(badChildUnit).toContain('Error [VALIDATION]');
    expect(badChildUnit).toContain(
      'incompatible with linked meal serving unit'
    );
  });

  it('keeps unknown or incomplete macros as unknown in the per-serving confirmation', async () => {
    const PARTIAL_FOOD_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const PARTIAL_VARIANT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const partialFoodRow = {
      id: PARTIAL_FOOD_ID,
      name: 'Mystery Broth',
      default_variant: {
        id: PARTIAL_VARIANT_ID,
        food_id: PARTIAL_FOOD_ID,
        serving_size: 100,
        serving_unit: 'g',
        is_default: true,
        calories: 100,
        protein: null,
        carbs: null,
        fat: null,
      },
      variants: [],
    };
    vi.mocked(foodRepository.getFoodById).mockImplementation(async (id) =>
      id === PARTIAL_FOOD_ID ? partialFoodRow : eggsRow
    );
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Partial Macros Meal',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 1,
    });

    const singlePartial = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Partial Macros Meal',
        ingredients: [{ food_id: PARTIAL_FOOD_ID, quantity: 100, unit: 'g' }],
      },
      opts
    );
    expect(singlePartial).toContain(
      'Per serving: 100 kcal | P unknown | C unknown | F unknown.'
    );

    const mixedPartial = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Mixed Partial Meal',
        total_servings: 2,
        ingredients: [
          { food_id: FOOD_ID, quantity: 100, unit: 'g' },
          { food_id: PARTIAL_FOOD_ID, quantity: 100, unit: 'g' },
        ],
      },
      opts
    );
    expect(mixedPartial).toContain(
      'Per serving: 128 kcal | P unknown | C unknown | F unknown.'
    );

    const allNullRow = {
      id: PARTIAL_FOOD_ID,
      name: 'Empty Nutrition',
      default_variant: {
        id: PARTIAL_VARIANT_ID,
        food_id: PARTIAL_FOOD_ID,
        serving_size: 100,
        serving_unit: 'g',
        is_default: true,
        calories: null,
        protein: null,
        carbs: null,
        fat: null,
      },
      variants: [],
    };
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(allNullRow);
    const allUnknown = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Unknown Meal',
        ingredients: [{ food_id: PARTIAL_FOOD_ID, quantity: 100, unit: 'g' }],
      },
      opts
    );
    expect(allUnknown).not.toContain('Per serving:');
  });

  it('forwards resolved linked-meal snapshots (including custom nutrients) and rejects missing child meals', async () => {
    vi.mocked(mealService.resolveChildMealSnapshot).mockResolvedValueOnce({
      name: 'Child Meal',
      serving_size: 1,
      serving_unit: 'serving',
      child_serving_size: 1,
      total_servings: 1,
      calories: 510,
      protein: 36,
      carbs: 22,
      fat: 27,
      sodium: 180,
      added_sugars: null,
      custom_nutrients: { Omega3: 1.5 },
    });
    vi.mocked(mealService.createMeal).mockResolvedValue({
      id: MEAL_ID,
      name: 'Parent Meal',
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 1,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Parent Meal',
        ingredients: [
          { child_meal_id: CHILD_MEAL_ID, quantity: 1, unit: 'serving' },
        ],
      },
      opts
    );

    expect(result).toContain('Per serving: 510 kcal | P 36g | C 22g | F 27g.');
    expect(mealService.createMeal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        foods: [
          expect.objectContaining({
            item_type: 'meal',
            child_meal_id: CHILD_MEAL_ID,
            serving_size: 1,
            serving_unit: 'serving',
            calories: 510,
            protein: 36,
            carbs: 22,
            fat: 27,
            sodium: 180,
            added_sugars: null,
            custom_nutrients: { Omega3: 1.5 },
          }),
        ],
      })
    );

    vi.mocked(mealService.resolveChildMealSnapshot).mockResolvedValueOnce(null);
    const missingRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Missing Child',
        ingredients: [
          { child_meal_id: CHILD_MEAL_ID, quantity: 1, unit: 'serving' },
        ],
      },
      opts
    );
    expect(missingRes).toContain('Error [VALIDATION]');
    expect(missingRes).toContain('was not found or is not accessible');
  });

  it('rejects ingredients whose rounded stored quantity becomes zero', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Tiny Spice',
      default_variant: {
        id: VARIANT_ID,
        food_id: FOOD_ID,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 10,
        protein: 0,
        carbs: 2,
        fat: 0,
      },
      variants: [],
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);
    vi.mocked(mealService.resolveChildMealSnapshot).mockResolvedValue({
      name: 'Broth',
      serving_size: 1,
      serving_unit: 'serving',
      child_serving_size: 1,
      total_servings: 1,
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      added_sugars: null,
      custom_nutrients: {},
    });

    const tinyFoodRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Zero Qty Food',
        ingredients: [
          { food_id: FOOD_ID, quantity: 0.0000004, unit: 'serving' },
        ],
      },
      opts
    );
    expect(tinyFoodRes).toContain('Error [VALIDATION]');
    expect(tinyFoodRes).toContain('rounds to zero');
    expect(mealService.createMeal).not.toHaveBeenCalled();

    const tinyChildRes = await tools.sparky_manage_food.execute!(
      {
        action: 'create_meal',
        meal_name: 'Zero Qty Child',
        ingredients: [
          {
            child_meal_id: CHILD_MEAL_ID,
            quantity: 0.0000004,
            unit: 'serving',
          },
        ],
      },
      opts
    );
    expect(tinyChildRes).toContain('Error [VALIDATION]');
    expect(tinyChildRes).toContain('rounds to zero');
    expect(mealService.createMeal).not.toHaveBeenCalled();
  });
});

describe('log_water', () => {
  it('inserts a manual water entry and syncs the aggregated daily total', async () => {
    const mockClient = {
      getTransactionStatus: () => 'I',
      query: vi.fn().mockResolvedValue({}),
      release: vi.fn(),
    };
    const getClientSpy = vi
      .spyOn(poolManager, 'getClient')
      .mockResolvedValue(mockClient);
    vi.mocked(measurementRepository.insertWaterIntakeLog).mockResolvedValue({
      id: ENTRY_ID,
    });
    vi.mocked(measurementRepository.recomputeWaterAggregate).mockResolvedValue(
      750 as any
    );
    vi.mocked(
      hydrationTotalsService.resolveWaterTotalsForDate
    ).mockResolvedValue({ water_ml: 750 } as any);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'log_water', amount_ml: 500, entry_date: '2026-06-11' },
      opts
    );

    expect(result).toBe('✅ Logged 500ml water for 2026-06-11.');
    const transaction = vi.mocked(measurementRepository.insertWaterIntakeLog)
      .mock.calls[0][10];
    expect(transaction).toHaveProperty(
      'getTransactionStatus',
      expect.any(Function)
    );
    expect(measurementRepository.insertWaterIntakeLog).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-11',
      500,
      null,
      null,
      'manual',
      null,
      null,
      null,
      transaction,
      null
    );
    // The itemized entry and the aggregated water_intake row (read by the
    // dashboard) are written in the same transaction, from source of truth,
    // so a replay can never see one land without the other.
    expect(measurementRepository.recomputeWaterAggregate).toHaveBeenCalledWith(
      transaction,
      'user-1',
      'user-1',
      '2026-06-11',
      'manual'
    );
    expect(mockClient.query).toHaveBeenCalledWith('COMMIT');
    getClientSpy.mockRestore();
  });
});

describe('get_water_history', () => {
  it('renders daily totals in ml', async () => {
    vi.mocked(
      measurementRepository.getWaterTotalsByDateRange
    ).mockResolvedValue([
      { entry_date: new Date(2026, 5, 10), total_ml: '2500' },
      { entry_date: new Date(2026, 5, 11), total_ml: '1800' },
    ]);

    const today = todayInZone('UTC');
    const start = addDays(today, -7);
    const result = await tools.sparky_manage_food.execute!(
      { action: 'get_water_history', start_date: start },
      opts
    );

    expect(result).toBe(
      '# Water Intake History\n\n**2026-06-10**: 2500 ml\n\n**2026-06-11**: 1800 ml'
    );
    expect(
      measurementRepository.getWaterTotalsByDateRange
    ).toHaveBeenCalledWith('user-1', start, today);
  });

  it('normalizes a lowercase ISO timestamp to its calendar day', async () => {
    vi.mocked(
      measurementRepository.getWaterTotalsByDateRange
    ).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'get_water_history',
        start_date: '2020-01-01t00:00:00',
        end_date: '2020-01-01',
      },
      opts
    );

    expect(result).toContain('No results found.');
    expect(
      measurementRepository.getWaterTotalsByDateRange
    ).toHaveBeenCalledWith('user-1', '2020-01-01', '2020-01-01');
  });

  it('converts totals to oz when the user prefers it', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      water_display_unit: 'oz',
    });
    vi.mocked(
      measurementRepository.getWaterTotalsByDateRange
    ).mockResolvedValue([
      { entry_date: new Date(2026, 5, 10), total_ml: '591' },
    ]);

    const today = todayInZone('UTC');
    const result = await tools.sparky_manage_food.execute!(
      { action: 'get_water_history' },
      opts
    );

    expect(result).toBe('# Water Intake History\n\n**2026-06-10**: 20 oz');
    expect(
      measurementRepository.getWaterTotalsByDateRange
    ).toHaveBeenCalledWith('user-1', addDays(today, -365), today);
  });
});

describe('service errors surface as tool error strings', () => {
  it('maps an unexpected service failure to DB_ERROR', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockRejectedValue(
      new Error('connection refused')
    );

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-06-10' },
      opts
    );

    expect(result).toBe(DB_ERROR_TEXT);
  });
});

describe('sparky_get_food_details', () => {
  it('returns a long note in full, not a preview', async () => {
    // set_food_notes replaces the note outright, so an append means reading it
    // back first. Returning a truncated preview here would write the note back
    // with its tail cut off.
    const longNote = 'a'.repeat(1200);
    vi.mocked(foodCoreService.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Eggs',
      notes: longNote,
      default_variant: { id: VARIANT_ID },
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([]);

    const result = await tools.sparky_get_food_details.execute!(
      { food_id: FOOD_ID },
      opts
    );

    expect(JSON.parse(result as string).notes).toBe(longNote);
  });

  it('returns the food with all variants', async () => {
    vi.mocked(foodCoreService.getFoodById).mockResolvedValue({
      id: FOOD_ID,
      name: 'Eggs',
      brand: 'Farm Fresh',
      default_variant: { id: VARIANT_ID },
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: VARIANT_ID, serving_unit: 'g' },
      { id: FOOD_ID_2, serving_unit: 'serving' },
    ]);

    const result = await tools.sparky_get_food_details.execute!(
      { food_id: FOOD_ID },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        id: FOOD_ID,
        name: 'Eggs',
        brand: 'Farm Fresh',
        variants: [
          { id: VARIANT_ID, serving_unit: 'g' },
          { id: FOOD_ID_2, serving_unit: 'serving' },
        ],
      })
    );
  });

  it('maps a missing food to NOT_FOUND', async () => {
    vi.mocked(foodCoreService.getFoodById).mockRejectedValue(
      new Error('Food not found.')
    );

    const result = await tools.sparky_get_food_details.execute!(
      { food_id: FOOD_ID },
      opts
    );

    expect(result).toBe(
      `Error [NOT_FOUND]: Food with ID '${FOOD_ID}' not found.\n\nSuggestion: Check the ID and try again.`
    );
  });
});

describe('sparky_search_foods', () => {
  const search = async (input: Record<string, unknown>) =>
    JSON.parse(
      (await tools.sparky_search_foods.execute!(input as never, opts)) as string
    );
  const found = (
    rows: FoodUsageRow[],
    usedCount = 0
  ): Awaited<ReturnType<typeof foodRepository.searchFoodsWithUsage>> => ({
    rows,
    totalCount: rows.length,
    usedCount,
  });

  it.each([{}, { query: ' ', sort: 'name' }])(
    'browses every food without a query (%j)',
    async (input) => {
      vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
        found([eggsUsageRow])
      );
      const result = await search(input);
      expect(result.data).toHaveLength(1);
      expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({
          searchTerm: null,
          sort: 'sort' in input ? 'name' : 'auto',
          limit: 20,
          offset: 0,
        })
      );
    }
  );

  it("searches the last 90 days of the user's own zone", async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(found([]));
    await search({ query: 'egg' });
    const today = todayInZone('UTC');
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        sinceDate: addDays(today, -89),
        untilDate: today,
      })
    );
  });

  it('takes limit and offset as strings and clamps the limit', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(found([]));
    await search({ query: 'egg', limit: '200', offset: '40' });
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ limit: 50, offset: 40 })
    );
  });

  it('says where the next page starts, and when there is none', async () => {
    const page = (totalCount: number) => ({
      ...found([eggsUsageRow, eggsUsageRow]),
      totalCount,
    });
    vi.mocked(foodRepository.searchFoodsWithUsage)
      .mockResolvedValueOnce(page(5))
      .mockResolvedValueOnce(page(4));
    expect(await search({ query: 'egg', limit: 2, offset: 2 })).toMatchObject({
      has_more: true,
      next_offset: 4,
    });
    expect(await search({ query: 'egg', limit: 2, offset: 2 })).toMatchObject({
      has_more: false,
      next_offset: null,
    });
  });

  it('says so when an exact search finds nothing and nothing is close', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(found([]));
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    const result = await search({ query: 'Qwertz', search_type: 'exact' });
    expect(result.note).toBe(
      'No food is named exactly "Qwertz", and there are no close matches.'
    );
  });

  it('takes a name longer than 200 characters, as before', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(found([]));
    await search({ query: 'x'.repeat(300) });
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ searchTerm: 'x'.repeat(300) })
    );
  });

  it('runs an exact search as an exact-name SQL search', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
      found([{ ...eggsUsageRow, name: 'eggs', times_used: 3 }], 1)
    );
    const result = await search({ query: 'Eggs', search_type: 'exact' });
    expect(result.data[0].name).toBe('eggs');
    expect(result).not.toHaveProperty('note');
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ searchTerm: 'Eggs', exactName: true })
    );
  });

  it('refuses an exact search without a name', async () => {
    expect(
      await tools.sparky_search_foods.execute!({ search_type: 'exact' }, opts)
    ).toContain('Error [VALIDATION]: search_type "exact" needs a query.');
    expect(foodRepository.searchFoodsWithUsage).not.toHaveBeenCalled();
  });

  it.each(['exact', 'broad'])(
    'says a %s used_only search hides foods instead of calling them missing',
    async (search_type) => {
      vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
        found([])
      );
      const result = await search({
        query: 'Eggs',
        search_type,
        used_only: true,
      });
      expect(result.note).toBe(
        'No matching food was logged in the last 90 days. Search again without used_only to see every matching food.'
      );
      expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    }
  );

  it('leaves out nutrients of 0, but never calories or macros', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
      found([
        {
          ...eggsUsageRow,
          default_variant: {
            ...eggsRow.default_variant,
            protein: 44.500000000000014,
            fat: 0,
            source: 'ai_estimate',
            ai_confidence: 'low',
          },
        },
      ])
    );
    const [variant] = (await search({ query: 'egg' })).data[0].variants;
    expect(variant).toMatchObject({
      id: VARIANT_ID,
      calories: 155,
      protein: 44.5,
      fat: 0,
      sodium: 124,
      source: 'ai_estimate',
      ai_confidence: 'low',
    });
    expect(variant).not.toHaveProperty('dietary_fiber');
    expect(variant).not.toHaveProperty('net_carbs');
  });

  it('adds net carbs when the user counts those', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      carb_display_basis: 'excluding_fiber',
    });
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
      found([
        {
          ...eggsUsageRow,
          default_variant: {
            ...eggsRow.default_variant,
            carbs: 10.3,
            dietary_fiber: 2.1,
          },
        },
      ])
    );
    const [variant] = (await search({ query: 'egg' })).data[0].variants;
    expect(variant).toMatchObject({ carbs: 10.3, net_carbs: 8.2 });
  });

  it('carries the health score without its empty warning lists', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
      found([
        {
          ...eggsUsageRow,
          provider_type: 'openfoodfacts',
          provider_nutriscore_grade: 'b',
        },
      ])
    );
    const [food] = (await search({ query: 'egg' })).data;
    expect(food.health_score).toMatchObject({ nutri_score: { grade: 'b' } });
    expect(JSON.stringify(food.health_score)).not.toContain('[]');
  });

  it('gives no net carbs for unknown carbs', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      carb_display_basis: 'excluding_fiber',
    });
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue(
      found([
        {
          ...eggsUsageRow,
          default_variant: { ...eggsRow.default_variant, carbs: null },
        },
      ])
    );
    const [variant] = (await search({ query: 'egg' })).data[0].variants;
    expect(variant).not.toHaveProperty('net_carbs');
  });

  it('searches the catalog by name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodRepository.countFoods).mockResolvedValue(0);

    const result = await tools.sparky_search_foods.execute!(
      { query: 'egg', limit: 5 },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: [],
        has_more: false,
        next_offset: null,
        total_count: 0,
        usage_window_days: 90,
        used_count: 0,
      })
    );
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({
        searchTerm: 'egg',
        sort: 'auto',
        usedOnly: false,
        limit: 5,
        offset: 0,
      })
    );
  });

  it('returns times_used and last_used on every food, 0/null when not logged', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue({
      rows: [
        { ...eggsUsageRow, times_used: 4, last_used: '2026-11-28' },
        { ...eggsUsageRow, id: FOOD_ID_2, times_used: 0, last_used: null },
      ],
      totalCount: 2,
      usedCount: 1,
    });

    const result = JSON.parse(
      (await tools.sparky_search_foods.execute!(
        { query: 'egg', sort: 'most_used', used_only: false } as any,
        opts
      )) as string
    );
    expect(result.data.map((f: any) => [f.times_used, f.last_used])).toEqual([
      [4, '2026-11-28'],
      [0, null],
    ]);
    expect(result.used_count).toBe(1);
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ sort: 'most_used', usedOnly: false })
    );
  });
});

describe('list_frequent_foods, find_duplicate_foods and merge_foods', () => {
  it('lists the most logged foods over the asked window', async () => {
    vi.mocked(foodRepository.searchFoodsWithUsage).mockResolvedValue({
      rows: [{ ...eggsUsageRow, times_used: 9, last_used: '2026-11-30' }],
      totalCount: 1,
      usedCount: 1,
    });

    const result = (await tools.sparky_manage_food.execute!(
      { action: 'list_frequent_foods', days: 30 } as any,
      opts
    )) as string;

    const today = todayInZone('UTC');
    expect(foodRepository.searchFoodsWithUsage).toHaveBeenCalledWith('user-1', {
      searchTerm: null,
      sinceDate: addDays(today, -29),
      untilDate: today,
      sort: 'most_used',
      usedOnly: true,
      limit: 20,
      offset: 0,
    });
    expect(result).toContain('# Most logged foods, last 30 days');
    expect(result).toContain('Logged 9 times in the last 30 days');
  });

  it('groups duplicate foods with usage and nutrition', async () => {
    const base = {
      brand: 'Fage',
      barcode: null,
      group_key: 'greekyogurt|fage',
      serving_size: 100,
      serving_unit: 'g',
      calories: 97,
      protein: 9,
      carbs: 4,
      fat: 5,
    };
    vi.mocked(foodRepository.findDuplicateFoods).mockResolvedValue({
      truncated: false,
      rows: [
        {
          ...base,
          id: FOOD_ID,
          name: 'Greek Yogurt',
          times_used: 5,
          last_used: '2026-11-30',
          barcode: '5201054017036',
        },
        {
          ...base,
          id: FOOD_ID_2,
          name: 'greek yogurt',
          times_used: 0,
          last_used: null,
        },
      ],
    } as any);

    const result = (await tools.sparky_manage_food.execute!(
      { action: 'find_duplicate_foods', food_name: 'yogurt' } as any,
      opts
    )) as string;

    expect(foodRepository.findDuplicateFoods).toHaveBeenCalledWith(
      'user-1',
      'yogurt',
      200
    );
    expect(result).toContain('# Possible duplicate foods (1 group)');
    expect(result).toContain(
      `- **Greek Yogurt** (Fage) — 100 g: 97 kcal | P: 9g | C: 4g | F: 5g | logged 5 times, last on 2026-11-30 | barcode 5201054017036\n  ID: ${FOOD_ID}`
    );
    expect(result).toContain(`| never logged\n  ID: ${FOOD_ID_2}`);
    expect(result).toContain('ask the user which one to keep');
  });

  it('says no group matched when a filter finds no duplicates', async () => {
    vi.mocked(foodRepository.findDuplicateFoods).mockResolvedValue({
      rows: [],
      truncated: false,
    });
    const result = await tools.sparky_manage_food.execute!(
      { action: 'find_duplicate_foods', food_name: 'kefir' } as any,
      opts
    );
    expect(result).toBe(
      'No duplicate foods match that name. Call find_duplicate_foods without food_name to list all of them.'
    );
  });

  it('says so when there are no duplicates', async () => {
    vi.mocked(foodRepository.findDuplicateFoods).mockResolvedValue({
      rows: [],
      truncated: false,
    });
    const result = await tools.sparky_manage_food.execute!(
      { action: 'find_duplicate_foods' } as any,
      opts
    );
    expect(result).toBe(
      'No duplicate foods found: none of your own foods share a name and brand.'
    );
  });

  it('passes a busy merge on as a retryable error', async () => {
    vi.mocked(foodRepository.mergeFoods).mockRejectedValue(
      new MergeFoodsError('BUSY', 'Busy now. Nothing was merged.')
    );
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'merge_foods',
        keep_food_id: FOOD_ID,
        remove_food_ids: FOOD_ID_2,
      } as any,
      opts
    );
    expect(result).toBe('Error [BUSY]: Busy now. Nothing was merged.');
  });

  it('reports a missing food without wrapping its message as an id', async () => {
    vi.mocked(foodRepository.mergeFoods).mockRejectedValue(
      new MergeFoodsError(
        'NOT_FOUND',
        `Not found among your own foods: ${FOOD_ID_2}. If merge_foods already ran with these ids, the merge is done.`
      )
    );
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'merge_foods',
        keep_food_id: FOOD_ID,
        remove_food_ids: `${FOOD_ID_2}, ${FOOD_ID}`,
      } as any,
      opts
    );
    expect(result).toBe(
      `Error [NOT_FOUND]: Not found among your own foods: ${FOOD_ID_2}. If merge_foods already ran with these ids, the merge is done.`
    );
    expect(foodRepository.mergeFoods).toHaveBeenCalledWith('user-1', FOOD_ID, [
      FOOD_ID_2,
      FOOD_ID,
    ]);
  });

  it('says when a filtered duplicate list was cut', async () => {
    vi.mocked(foodRepository.findDuplicateFoods).mockResolvedValue({
      rows: [],
      truncated: true,
    });
    const result = await tools.sparky_manage_food.execute!(
      { action: 'find_duplicate_foods', food_name: 'milk' } as any,
      opts
    );
    expect(result).toContain('use a longer food_name to check the rest');
  });

  it('says when the duplicate list was cut', async () => {
    vi.mocked(foodRepository.findDuplicateFoods).mockResolvedValue({
      rows: [],
      truncated: true,
    });
    const result = await tools.sparky_manage_food.execute!(
      { action: 'find_duplicate_foods' } as any,
      opts
    );
    expect(result).toContain(
      'There are more duplicate groups than fit; pass food_name to check the rest.'
    );
  });

  it('accepts remove_food_ids sent as a JSON array string', async () => {
    vi.mocked(foodRepository.mergeFoods).mockResolvedValue({
      keep_food_id: FOOD_ID,
      removed_food_ids: [FOOD_ID_2],
      moved_variants: 0,
      moved_diary_entries: 0,
      moved_meal_items: 0,
      moved_meal_plan_items: 0,
      moved_meal_plan_template_items: 0,
      moved_favorites: 0,
      moved_recipe_mappings: 0,
      moved_water_containers: 0,
      moved_action_tags: 0,
      barcode_copied: false,
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'merge_foods',
        keep_food_id: FOOD_ID,
        remove_food_ids: `["${FOOD_ID_2}"]`,
      } as any,
      opts
    );
    expect(foodRepository.mergeFoods).toHaveBeenCalledWith('user-1', FOOD_ID, [
      FOOD_ID_2,
    ]);
    expect(result).toBe(
      `✅ Merged 1 food into ${FOOD_ID} and deleted it. Nothing referenced it. Logged diary entries keep their stored name and nutrition.`
    );
  });

  it('merges and reports what moved', async () => {
    vi.mocked(foodRepository.mergeFoods).mockResolvedValue({
      keep_food_id: FOOD_ID,
      removed_food_ids: [FOOD_ID_2],
      moved_variants: 1,
      moved_diary_entries: 7,
      moved_meal_items: 0,
      moved_meal_plan_items: 0,
      moved_meal_plan_template_items: 0,
      moved_favorites: 1,
      moved_recipe_mappings: 0,
      moved_water_containers: 0,
      moved_action_tags: 0,
      barcode_copied: true,
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'merge_foods',
        keep_food_id: FOOD_ID,
        remove_food_ids: [FOOD_ID_2],
      } as any,
      opts
    );

    expect(foodRepository.mergeFoods).toHaveBeenCalledWith('user-1', FOOD_ID, [
      FOOD_ID_2,
    ]);
    expect(result).toBe(
      `✅ Merged 1 food into ${FOOD_ID} and deleted it. Moved to the kept food: 7 diary entries, 1 serving, 1 favorite. The kept food took over its barcode. Logged diary entries keep their stored name and nutrition.`
    );
  });

  it('turns merge refusals into tool errors', async () => {
    vi.mocked(foodRepository.mergeFoods).mockRejectedValue(
      new MergeFoodsError(
        'FORBIDDEN',
        'Foods shared publicly cannot be merged: x'
      )
    );
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'merge_foods',
        keep_food_id: FOOD_ID,
        remove_food_ids: [FOOD_ID_2],
      } as any,
      opts
    );
    expect(result).toBe(
      'Error [FORBIDDEN]: Foods shared publicly cannot be merged: x'
    );
  });

  it("refuses merge_foods in a family member's account", async () => {
    const result = await withFixedActor('signed-in-parent', () =>
      tools.sparky_manage_food.execute!(
        {
          action: 'merge_foods',
          keep_food_id: FOOD_ID,
          remove_food_ids: [FOOD_ID_2],
        } as any,
        opts
      )
    );
    expect(result).toContain('Error [FORBIDDEN]');
    expect(foodRepository.mergeFoods).not.toHaveBeenCalled();
  });

  it('rejects merge_foods without remove_food_ids', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'merge_foods', keep_food_id: FOOD_ID } as any,
      opts
    );
    expect(result).toContain('Error [VALIDATION]');
    expect(foodRepository.mergeFoods).not.toHaveBeenCalled();
  });
});

describe('sparky_get_food_diary', () => {
  it('uses a single date for both range bounds and returns entries plus meals', async () => {
    const foodEntries = [{ id: ENTRY_ID, food_name: 'Eggs' }];
    const mealEntries = [{ id: MEAL_ID, name: 'Protein Shake' }];
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue(
      foodEntries
    );
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue(mealEntries);

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-06-10' },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        start_date: '2026-06-10',
        end_date: '2026-06-10',
        carb_display_basis: 'total',
        total_calories: 0,
        nutrition_warning:
          'total_calories leaves out 1 food entry without saved calories. Tell the user the total is incomplete; change an entry only with an amount they give.',
        food_entries: foodEntries.map((entry) => ({
          entry_type: 'food_entry',
          ...entry,
        })),
        meal_entries: mealEntries.map((entry) => ({
          entry_type: 'food_entry_meal',
          ...entry,
        })),
        total_count: 2,
        has_more: false,
        next_offset: null,
      })
    );
    expect(foodEntryService.getFoodEntriesByDateRange).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      '2026-06-10',
      '2026-06-10'
    );
    expect(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).toHaveBeenCalledWith('user-1', '2026-06-10', '2026-06-10');
  });

  const nuts = {
    food_name: 'Nuts',
    entry_date: '2026-06-10',
    quantity: 1,
    unit: 'g',
    serving_size: 1,
    serving_unit: 'g',
    calories: 100.4,
    carbs: 5.3,
    dietary_fiber: 2.1,
  };
  const readDiary = async (input: Record<string, unknown>) =>
    JSON.parse(
      (await tools.sparky_get_food_diary.execute!(
        input as never,
        opts
      )) as string
    );

  it('answers a manage call with only a date range from the daily totals', async () => {
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue(
      []
    );
    await tools.sparky_manage_food.execute!(
      { start_date: '2026-06-01', end_date: '2026-06-07' },
      opts
    );
    expect(reportRepository.getDailyNutritionTotalsRange).toHaveBeenCalledWith(
      'user-1',
      '2026-06-01',
      '2026-06-07'
    );
    expect(foodEntryService.getFoodEntriesByDateRange).not.toHaveBeenCalled();
  });

  it('says which entries the total leaves out and types every entry', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { ...nuts, id: ENTRY_ID, entry_time: '08:00:00' },
      { ...nuts, id: FOOD_ID, unit: '2 tbsp', entry_time: '09:00:00' },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([{ id: MEAL_ID, name: 'Shake' }] as never);

    // The entry left out is not on this page.
    const page = await readDiary({ date: '2026-06-10', limit: 2 });
    expect(page.nutrition_warning).toBe(
      'total_calories leaves out 1 food entry (nutrients_basis "serving") whose amount eaten cannot be worked out. Tell the user the total is incomplete; change an entry only with an amount they give.'
    );
    expect(page.food_entries[0].entry_type).toBe('food_entry');
    expect(page.meal_entries[0].entry_type).toBe('food_entry_meal');
  });

  it('does not count unknown calories as zero', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { ...nuts, id: ENTRY_ID },
      { ...nuts, id: FOOD_ID, calories: null },
      { ...nuts, id: FOOD_ID_2, calories: 0 },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    const page = await readDiary({ date: '2026-06-10' });
    expect(page.total_calories).toBe(100);
    expect(page.nutrition_warning).toBe(
      'total_calories leaves out 1 food entry without saved calories. Tell the user the total is incomplete; change an entry only with an amount they give.'
    );
  });

  it('fits a day of 15 entries in one reply', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue(
      Array.from({ length: 15 }, (_, index) => ({
        ...nuts,
        id: `${ENTRY_ID.slice(0, -2)}${index + 10}`,
        meal_type: 'lunch',
        meal_type_id: MEAL_ID,
        quantity: 2,
        entry_time: '12:00:00',
        saturated_fat: 1.2,
        trans_fat: 0,
        cholesterol: 0,
        sodium: 120,
        potassium: 0,
        vitamin_a: 0,
        vitamin_c: 0,
        calcium: 0,
        iron: 0,
      }))
    );
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);
    const page = await readDiary({ date: '2026-06-10' });
    expect(page.food_entries).toHaveLength(15);
    expect(page.food_entries[0]).toMatchObject({ sodium: 240 });
    expect(page.food_entries[0]).not.toHaveProperty('potassium');
  });

  it('asks for an action when the fields fit no read', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { entry_date: '2026-06-10', unit: 'g' },
      opts
    );
    expect(result).toContain('The fields do not say what to do.');
    expect(result).toContain('use sparky_get_food_diary');
    expect(result).not.toContain('list_diary');
  });

  it('answers a manage call without an action from the diary', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { ...nuts, id: ENTRY_ID },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);
    const result = await tools.sparky_manage_food.execute!(
      { entry_date: '2026-06-10' },
      opts
    );
    expect(JSON.parse(result as string)).toMatchObject({
      start_date: '2026-06-10',
      food_entries: [{ id: ENTRY_ID }],
    });
  });

  it('totals the whole range, not the page, before rounding', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { ...nuts, id: ENTRY_ID },
      { ...nuts, id: FOOD_ID_2 },
      { ...nuts, id: FOOD_ID },
      // Not scaled, so not countable.
      { ...nuts, id: MEAL_ID, unit: '2 tbsp', serving_unit: 'tbsp' },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    const result = await readDiary({ date: '2026-06-10', limit: '1' });

    expect(result.food_entries).toHaveLength(1);
    expect(result.total_calories).toBe(301);
    expect(result).not.toHaveProperty('total_kj');
  });

  it('adds kJ and net carbs for a user who counts those', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      energy_unit: 'kJ',
      carb_display_basis: 'excluding_fiber',
    });
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { ...nuts, id: ENTRY_ID },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    expect(await readDiary({ date: '2026-06-10' })).toMatchObject({
      carb_display_basis: 'excluding_fiber',
      total_calories: 100,
      total_kj: 420,
      food_entries: [{ calories: 100.4, energy_kj: 420, carbs: 3.2 }],
    });
  });

  it('counts carbs per serving the same way as the carbs eaten', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      carb_display_basis: 'excluding_fiber',
    });
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_name: 'Beans',
        quantity: 200,
        unit: 'g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 100,
        carbs: 20,
        dietary_fiber: 5,
        entry_date: '2026-06-10',
      },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    expect(await readDiary({ date: '2026-06-10' })).toMatchObject({
      food_entries: [{ carbs: 30, per_serving: { carbs: 15 } }],
    });
  });

  it("defaults to today in the user's timezone", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'));
    try {
      vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue(
        []
      );
      vi.mocked(
        foodEntryMealRepository.getFoodEntryMealsByDateRange
      ).mockResolvedValue([]);
      await buildFoodTools('user-1', 'Asia/Tokyo').sparky_get_food_diary
        .execute!({}, opts);
      expect(
        foodEntryService.getFoodEntriesByDateRange
      ).toHaveBeenLastCalledWith(
        'user-1',
        'user-1',
        '2026-06-11',
        '2026-06-11'
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns the newest entries of any date with latest', async () => {
    vi.mocked(foodRepository.getLatestFoodDiaryPage).mockResolvedValue({
      rows: [
        { kind: 'meal', entry: { id: MEAL_ID, name: 'Shake' } },
        {
          kind: 'food',
          entry: {
            ...nuts,
            id: ENTRY_ID,
            quantity: 2,
            food_name_from_catalog: 'Nuts, raw',
          },
        },
      ],
      totalCount: 3,
    });

    const result = await readDiary({ latest: true, limit: 2 });

    expect(result).toMatchObject({
      start_date: null,
      end_date: null,
      entries: [
        { entry_type: 'food_entry_meal', id: MEAL_ID, name: 'Shake' },
        {
          entry_type: 'food_entry',
          id: ENTRY_ID,
          calories: 200.8,
          nutrients_basis: 'consumed',
          per_serving: { calories: 100.4 },
        },
      ],
      total_count: 3,
      has_more: true,
      next_offset: 2,
    });
    expect(foodRepository.getLatestFoodDiaryPage).toHaveBeenCalledWith(
      'user-1',
      { startDate: null, endDate: null, limit: 2, offset: 0 }
    );
  });

  it('uses kJ and net carbs for the newest entries too', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      energy_unit: 'kJ',
      carb_display_basis: 'excluding_fiber',
    });
    vi.mocked(foodRepository.getLatestFoodDiaryPage).mockResolvedValue({
      rows: [{ kind: 'food', entry: { ...nuts, id: ENTRY_ID } }],
      totalCount: 1,
    });

    expect(await readDiary({ latest: true })).toMatchObject({
      carb_display_basis: 'excluding_fiber',
      entries: [{ energy_kj: 420, carbs: 3.2 }],
    });
  });

  it('refuses latest with the dates in the wrong order', async () => {
    const result = await buildFoodTools('user-1', 'Europe/Berlin')
      .sparky_get_food_diary.execute!(
      { latest: true, start_date: '2026-06-02', end_date: '2026-06-01' },
      opts
    );
    expect(result).toContain('start_date must be on or before end_date.');
    expect(
      await tools.sparky_get_food_diary.execute!(
        { latest: true, date: '2026-02-30' },
        opts
      )
    ).toContain('Dates must be in YYYY-MM-DD format.');
    expect(foodRepository.getLatestFoodDiaryPage).not.toHaveBeenCalled();
  });

  it('keeps latest within the dates given', async () => {
    vi.mocked(foodRepository.getLatestFoodDiaryPage).mockResolvedValue({
      rows: [],
      totalCount: 0,
    });
    await readDiary({ latest: 'true', start_date: '2026-06-01' });
    expect(foodRepository.getLatestFoodDiaryPage).toHaveBeenCalledWith(
      'user-1',
      { startDate: '2026-06-01', endDate: null, limit: 20, offset: 0 }
    );
    await readDiary({
      latest: true,
      start_date: '2020-01-01',
      end_date: '2026-06-01',
    });
    expect(foodRepository.getLatestFoodDiaryPage).toHaveBeenLastCalledWith(
      'user-1',
      { startDate: '2020-01-01', endDate: '2026-06-01', limit: 20, offset: 0 }
    );
  });

  it('paginates food and meal entries together without gaps', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue(
      Array.from({ length: 25 }, (_, index) => ({
        id: `food-${String(index).padStart(2, '0')}`,
        entry_date: '2026-06-10',
        food_name: `Food ${index}`,
      }))
    );
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([
      { id: 'meal-1', entry_date: '2026-06-10', name: 'Meal 1' },
      { id: 'meal-2', entry_date: '2026-06-10', name: 'Meal 2' },
    ]);

    const first = JSON.parse(
      (await tools.sparky_get_food_diary.execute!(
        { date: '2026-06-10', limit: 20, offset: 0 },
        opts
      )) as string
    );
    const second = JSON.parse(
      (await tools.sparky_get_food_diary.execute!(
        { date: '2026-06-10', limit: 20, offset: first.next_offset },
        opts
      )) as string
    );
    const ids = [
      ...first.food_entries,
      ...first.meal_entries,
      ...second.food_entries,
      ...second.meal_entries,
    ].map((entry: { id: string }) => entry.id);

    expect(first.has_more).toBe(true);
    expect(first.next_offset).toBe(20);
    expect(new Set(ids)).toHaveLength(27);
    expect(ids).toHaveLength(27);
  });

  it('compacts the payload: single line, null/empty/redundant fields dropped, actionable ids kept', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_id: FOOD_ID,
        meal_id: null,
        meal_type: 'Breakfast',
        meal_type_id: '99999999-9999-4999-8999-999999999999',
        quantity: 2,
        unit: 'serving',
        variant_id: VARIANT_ID,
        entry_date: '2026-06-10',
        meal_plan_template_id: null,
        food_entry_meal_id: null,
        food_name: 'Eggs',
        brand_name: null,
        calories: 155,
        protein: 13,
        vitamin_a: null,
        vitamin_c: null,
        custom_nutrients: {},
      },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([
      {
        id: MEAL_ID,
        user_id: 'user-1',
        name: 'Protein Shake',
        meal_type: 'Snacks',
        quantity: 1,
        entry_date: '2026-06-10',
        created_at: '2026-06-10T08:00:00.000Z',
        updated_at: '2026-06-10T08:00:00.000Z',
        created_by_user_id: 'user-1',
        updated_by_user_id: 'user-1',
        meal_template_id: null,
        meal_type_id: '99999999-9999-4999-8999-999999999999',
        legacy_serving_unit_math: false,
      },
    ]);

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-06-10' },
      opts
    );

    // Compact render: no pretty-print whitespace.
    expect(result).not.toContain('\n');

    const parsed = JSON.parse(result as string);
    const entry = parsed.food_entries[0];
    // Actionable ids kept.
    expect(entry.id).toBe(ENTRY_ID);
    expect(entry.food_id).toBe(FOOD_ID);
    // Populated nutrients kept and scaled to consumed quantity (2 servings * 155 kcal / 13g protein).
    expect(entry).toMatchObject({
      food_name: 'Eggs',
      calories: 310,
      protein: 26,
    });
    // Nulls, empty objects, and non-actionable internal surrogate keys dropped.
    for (const dropped of [
      'meal_id',
      'brand_name',
      'vitamin_a',
      'vitamin_c',
      'custom_nutrients',
      'variant_id',
      'meal_plan_template_id',
      'food_entry_meal_id',
    ]) {
      expect(entry).not.toHaveProperty(dropped);
    }
    // Both fields are kept so MCP clients can round-trip custom meal types.
    expect(entry.meal_type).toBe('Breakfast');
    expect(entry.meal_type_id).toBe('99999999-9999-4999-8999-999999999999');

    const meal = parsed.meal_entries[0];
    expect(meal).toMatchObject({
      id: MEAL_ID,
      name: 'Protein Shake',
      meal_type: 'Snacks',
    });
    for (const dropped of [
      'user_id',
      'created_at',
      'updated_at',
      'created_by_user_id',
      'updated_by_user_id',
      'meal_template_id',
      'legacy_serving_unit_math',
    ]) {
      expect(meal).not.toHaveProperty(dropped);
    }
    expect(meal.meal_type_id).toBe('99999999-9999-4999-8999-999999999999');
  });

  it('scales nutrients according to quantity and serving size (issue #2614)', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_id: FOOD_ID,
        food_name: 'Napolitanke hazelnut',
        brand_name: 'Napolitanke',
        quantity: 100,
        unit: 'g',
        serving_size: 32,
        serving_unit: 'g',
        calories: 170,
        protein: 2,
        carbs: 20,
        fat: 9,
        saturated_fat: 4.5,
        sodium: 40,
        potassium: 40,
        sugars: 12,
        entry_date: '2026-09-27',
        meal_type: 'Snacks',
        meal_type_id: 'cb3fcdd0-ebcf-4626-bce3-c6ec36072041',
      },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-09-27' },
      opts
    );
    const parsed = JSON.parse(result as string);
    const entry = parsed.food_entries[0];

    // 100g consumed against 32g reference serving -> multiplier = 3.125
    expect(entry).toMatchObject({
      food_name: 'Napolitanke hazelnut',
      quantity: 100,
      unit: 'g',
      calories: 531.25,
      protein: 6.25,
      carbs: 62.5,
      fat: 28.125,
      saturated_fat: 14.063,
      sodium: 125,
      potassium: 125,
      sugars: 37.5,
      nutrients_basis: 'consumed',
      per_serving: { calories: 170, protein: 2, carbs: 20, fat: 9 },
    });
  });

  it('marks nutrients it cannot scale as per serving', async () => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_id: FOOD_ID,
        food_name: 'Soup',
        quantity: 2,
        unit: 'cup',
        serving_size: 100,
        serving_unit: 'g',
        calories: 60,
        protein: 3,
        entry_date: '2026-09-27',
        meal_type: 'Lunch',
      },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-09-27' },
      opts
    );
    const entry = JSON.parse(result as string).food_entries[0];

    expect(entry).toMatchObject({
      calories: 60,
      protein: 3,
      nutrients_basis: 'serving',
    });
    expect(entry).not.toHaveProperty('per_serving');
  });

  it('says in the description that nutrients are already scaled', () => {
    for (const name of [
      'sparky_get_food_diary',
      'sparky_get_food_usage',
    ] as const) {
      expect(tools[name].description).toContain('never multiply');
    }
  });

  it('does not scale a serving count twice when the reference is in servings', async () => {
    // Shape written by POST /food-entries/import-from-csv for 4.5 servings:
    // serving_size is pinned to the quantity and the nutrients are totals.
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      {
        id: ENTRY_ID,
        food_id: FOOD_ID,
        food_name: 'Lasagne',
        quantity: 4.5,
        unit: 'serving',
        serving_size: 4.5,
        serving_unit: 'serving',
        calories: 415.67,
        protein: 40.99,
        entry_date: '2026-10-10',
        meal_type: 'Dinner',
        meal_type_id: 'cb3fcdd0-ebcf-4626-bce3-c6ec36072041',
      },
      {
        id: '22222222-3333-4444-8555-666666666666',
        food_id: FOOD_ID,
        food_name: 'Pancakes',
        quantity: 0.7,
        unit: 'serving',
        serving_size: 0.7,
        serving_unit: 'serving',
        calories: 106.62,
        protein: 6.44,
        entry_date: '2026-10-10',
        meal_type: 'Breakfast',
        meal_type_id: 'cb3fcdd0-ebcf-4626-bce3-c6ec36072041',
      },
      {
        id: '33333333-4444-4555-8666-777777777777',
        food_id: FOOD_ID,
        food_name: 'Yogurt',
        quantity: 2,
        unit: 'serving',
        serving_size: 1,
        serving_unit: 'serving',
        calories: 90,
        protein: 10,
        entry_date: '2026-10-10',
        meal_type: 'Snacks',
        meal_type_id: 'cb3fcdd0-ebcf-4626-bce3-c6ec36072041',
      },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);

    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-10-10' },
      opts
    );
    const entries: Array<Record<string, unknown>> = JSON.parse(
      result as string
    ).food_entries;
    const byName = (name: string) =>
      entries.find((entry) => entry.food_name === name);

    // Same values as the daily totals (calories * quantity / serving_size).
    expect(byName('Lasagne')).toMatchObject({
      calories: 415.67,
      protein: 40.99,
    });
    expect(byName('Pancakes')).toMatchObject({
      calories: 106.62,
      protein: 6.44,
    });
    // A one-serving reference still scales by the serving count.
    expect(byName('Yogurt')).toMatchObject({
      calories: 180,
      protein: 20,
      nutrients_basis: 'consumed',
      per_serving: { calories: 90, protein: 10 },
    });
  });
});

describe('sparky_get_nutrition_summary', () => {
  it('converts to kJ and warns when a day excludes ambiguous entries', async () => {
    vi.mocked(preferenceService.getUserPreferences).mockResolvedValue({
      energy_unit: 'kJ',
    });
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      {
        entry_date: '2026-06-01',
        calories: 1000,
        protein: 80,
        legacy_ambiguous_entry_count: 1,
      },
    ]);

    const result = await tools.sparky_get_nutrition_summary.execute!(
      { date: '2026-06-01' },
      opts
    );

    expect(JSON.parse(result as string)[0]).toMatchObject({
      entry_date: '2026-06-01',
      calories: 4184,
      protein: 80,
      nutrition_warning: expect.stringContaining(
        'Totals exclude legacy entries with ambiguous units.'
      ),
    });
  });

  it('defaults the range to today', async () => {
    const today = todayInZone('UTC');
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue(
      []
    );

    const result = await tools.sparky_get_nutrition_summary.execute!({}, opts);

    expect(result).toBe('[]');
    expect(reportRepository.getDailyNutritionTotalsRange).toHaveBeenCalledWith(
      'user-1',
      today,
      today
    );
  });

  it('rounds day totals: energy to whole numbers, nutrients to one decimal or two below 1', async () => {
    vi.mocked(reportRepository.getDailyNutritionTotalsRange).mockResolvedValue([
      {
        entry_date: '2026-06-10',
        calories: '1948.0945945945946',
        protein: 101.11111111111111,
        carbs: '210',
        fat: 65.55,
        sodium: 2300.0000000000005,
        trans_fat: 0.0444,
        vitamin_a: 812.3456,
        vitamin_c: 0.04,
        calcium: 0.004,
        cholesterol: 0.04,
        iron: 0.04,
        legacy_ambiguous_entry_count: 0,
      },
    ]);

    const result = await tools.sparky_get_nutrition_summary.execute!(
      { date: '2026-06-10' },
      opts
    );
    const [row] = JSON.parse(String(result));

    expect(row).toMatchObject({
      calories: 1948,
      protein: 101.1,
      carbs: 210,
      fat: 65.6,
      sodium: 2300,
      trans_fat: 0.04,
      vitamin_a: 812.3,
      vitamin_c: 0.04,
      calcium: 0,
      cholesterol: 0.04,
      iron: 0.04,
      potassium: 0,
    });
  });
});

describe('sparky_get_food_usage', () => {
  it('returns paginated usage rows with today as the default range', async () => {
    const today = todayInZone('UTC');
    const rows = [{ id: ENTRY_ID, food_id: FOOD_ID }];
    vi.mocked(foodRepository.getFoodUsage).mockResolvedValue({
      rows,
      totalCount: 1,
    });

    const result = await tools.sparky_get_food_usage.execute!(
      { food_id: FOOD_ID },
      opts
    );

    expect(result).toBe(
      JSON.stringify({
        data: rows,
        has_more: false,
        next_offset: null,
        total_count: 1,
      })
    );
    expect(foodRepository.getFoodUsage).toHaveBeenCalledWith(
      'user-1',
      FOOD_ID,
      today,
      today,
      20,
      0
    );
  });
});

describe('sparky_manage_food set_food_notes', () => {
  const FOOD_UUID = '11111111-2222-4333-8444-555555555555';

  it('stores a note on a food found by name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: FOOD_UUID, name: 'Chipotle bowl' },
    ] as never);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'set_food_notes',
        food_name: 'Chipotle bowl',
        notes: '**White rice**, double chicken',
      },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      FOOD_UUID,
      { notes: '**White rice**, double chicken' }
    );
    expect(result).toBe('Saved the note on Chipotle bowl.');
  });

  it('clears the note when passed an empty string', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_UUID,
      name: 'Chipotle bowl',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      // Null cannot be used: the tool layer strips null arguments before
      // validation, so an empty string is the clear signal.
      { action: 'set_food_notes', food_id: FOOD_UUID, notes: '' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      FOOD_UUID,
      { notes: '' }
    );
    expect(result).toBe('Cleared the note on Chipotle bowl.');
  });

  it('refuses a food the user does not own', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: FOOD_UUID,
      name: 'Shared food',
    } as never);
    vi.mocked(foodCoreService.updateFood).mockRejectedValue(
      new Error('Forbidden: You do not own this food.')
    );

    const result = await tools.sparky_manage_food.execute!(
      { action: 'set_food_notes', food_id: FOOD_UUID, notes: 'mine now' },
      opts
    );

    expect(result).toContain('FORBIDDEN');
  });

  it('requires a food to act on', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'set_food_notes', notes: 'orphan' },
      opts
    );

    expect(result).toContain('food_id or food_name');
  });
});

describe('update_entry saved reference selection', () => {
  it('switches a slice snapshot to the saved gram variant for an explicit gram amount', async () => {
    vi.mocked(foodRepository.getFoodEntryById).mockResolvedValue({
      food_id: FOOD_ID,
      variant_id: VARIANT_ID,
      quantity: 2,
      serving_size: 1,
      serving_unit: 'slice',
    });
    vi.mocked(foodRepository.getFoodVariantsByFoodId).mockResolvedValue([
      { id: 'gram-variant', serving_size: 100, serving_unit: 'g' },
    ]);
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        quantity: 75,
        unit: 'g',
      },
      opts
    );
    expect(result).toBe('✅ Entry updated to 75 g.');
    expect(foodRepository.getFoodVariantsByFoodId).toHaveBeenCalledWith(
      FOOD_ID,
      'user-1'
    );
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { variant_id: 'gram-variant', quantity: 75, unit: 'g' },
      { preserveSnapshot: true }
    );
  });
  it('does not guess a gram amount for a unit-only slice edit', async () => {
    vi.mocked(foodRepository.getFoodEntryById).mockResolvedValue({
      food_id: FOOD_ID,
      quantity: 2,
      serving_size: 1,
      serving_unit: 'slice',
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        unit: 'g',
      },
      opts
    );
    expect(result).toContain('Cannot safely convert');
    expect(foodEntryService.updateFoodEntry).not.toHaveBeenCalled();
  });
  it('preserves literal stored servings on a unit-only serving edit', async () => {
    vi.mocked(foodRepository.getFoodEntryById).mockResolvedValue({
      quantity: 2,
      serving_size: 4.5,
      serving_unit: 'serving',
    });
    vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
      id: ENTRY_ID,
    });
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_entry',
        entry_id: ENTRY_ID,
        entry_type: 'food_entry',
        unit: 'serving',
      },
      opts
    );
    expect(result).toBe('✅ Entry updated to 2 serving.');
    expect(foodEntryService.updateFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      ENTRY_ID,
      { quantity: 2, unit: 'serving' },
      { preserveSnapshot: true }
    );
  });
});

it('logs and lists literal servings without multiplying a multi-serving reference twice', async () => {
  const reference = {
    id: VARIANT_ID,
    food_id: FOOD_ID,
    serving_size: 4.5,
    serving_unit: 'serving',
    calories: 450,
    protein: 45,
    carbs: 45,
    fat: 10,
  };
  const food = {
    id: FOOD_ID,
    name: 'Verified multi-serving reference',
    default_variant: reference,
  };
  vi.mocked(foodRepository.getFoodById).mockResolvedValue(food);
  vi.mocked(foodCoreService.getFoodById).mockResolvedValue(food);
  vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
    id: ENTRY_ID,
  });
  await tools.sparky_manage_food.execute!(
    {
      action: 'log_food',
      food_id: FOOD_ID,
      quantity: 2,
      unit: 'serving',
      meal_type: 'breakfast',
      entry_date: '2026-10-16',
    },
    opts
  );
  expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
    'user-1',
    'user-1',
    expect.objectContaining({
      quantity: 2,
      unit: 'serving',
      variant_id: VARIANT_ID,
    })
  );
  vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
    {
      ...reference,
      id: ENTRY_ID,
      food_name: food.name,
      quantity: 2,
      unit: 'serving',
      meal_type: 'Breakfast',
    },
  ]);
  vi.mocked(
    foodEntryMealRepository.getFoodEntryMealsByDateRange
  ).mockResolvedValue([]);
  const diary = JSON.parse(
    (await tools.sparky_get_food_diary.execute!(
      { date: '2026-10-16' },
      opts
    )) as string
  );
  expect(diary.food_entries[0].calories).toBe(200);
  expect(diary.total_calories).toBe(200);
});

describe('diary nutrients_basis', () => {
  const diaryEntry = async (row: Record<string, unknown>) => {
    vi.mocked(foodEntryService.getFoodEntriesByDateRange).mockResolvedValue([
      { id: ENTRY_ID, food_id: FOOD_ID, entry_date: '2026-09-27', ...row },
    ]);
    vi.mocked(
      foodEntryMealRepository.getFoodEntryMealsByDateRange
    ).mockResolvedValue([]);
    const result = await tools.sparky_get_food_diary.execute!(
      { date: '2026-09-27' },
      opts
    );
    return JSON.parse(result as string).food_entries[0];
  };

  it('leaves rows without nutrients unmarked', async () => {
    const entry = await diaryEntry({ quantity: 1, unit: 'serving' });
    expect(entry).not.toHaveProperty('nutrients_basis');
  });

  it('scales a row that only has custom nutrients', async () => {
    const entry = await diaryEntry({
      quantity: 2,
      unit: 'serving',
      serving_size: 1,
      serving_unit: 'serving',
      custom_nutrients: { omega3: 0.5 },
    });
    expect(entry).toMatchObject({
      nutrients_basis: 'consumed',
      custom_nutrients: { omega3: 1 },
    });
  });

  it('marks a legacy "2 tbsp" unit as per serving', async () => {
    const entry = await diaryEntry({
      quantity: 1,
      unit: '2 tbsp',
      serving_size: 2,
      serving_unit: 'tbsp',
      calories: 190,
    });
    expect(entry).toMatchObject({ calories: 190, nutrients_basis: 'serving' });
  });

  it('omits per_serving when one serving was eaten', async () => {
    const entry = await diaryEntry({
      quantity: 100,
      unit: 'g',
      serving_size: 100,
      serving_unit: 'g',
      calories: 47,
    });
    expect(entry).toMatchObject({ calories: 47, nutrients_basis: 'consumed' });
    expect(entry).not.toHaveProperty('per_serving');
  });

  it('rounds per_serving like the scaled values', async () => {
    const entry = await diaryEntry({
      quantity: 150,
      unit: 'g',
      serving_size: 100,
      serving_unit: 'g',
      calories: 46.66666667,
    });
    expect(entry.per_serving).toEqual({ calories: 46.667 });
  });

  const scalableRow = {
    id: ENTRY_ID,
    food_id: FOOD_ID,
    quantity: 150,
    unit: 'g',
    serving_size: 100,
    serving_unit: 'g',
    calories: 47,
    protein: 8,
  };
  const scaled = {
    calories: 70.5,
    protein: 12,
    nutrients_basis: 'consumed',
    per_serving: { calories: 47, protein: 8 },
  };

  it('applies to food usage', async () => {
    vi.mocked(foodRepository.getFoodUsage).mockResolvedValue({
      rows: [scalableRow],
      totalCount: 1,
    });
    const result = await tools.sparky_get_food_usage.execute!(
      { food_id: FOOD_ID },
      opts
    );
    expect(JSON.parse(result as string).data[0]).toMatchObject(scaled);
  });
});

describe('sparky_manage_food close matches, estimates and update_food', () => {
  const LEGACY_ID = '77777777-7777-4777-8777-777777777777';
  const OTHER_ID = '88888888-8888-4888-8888-888888888888';
  const UNRELATED_ID = '99999999-9999-4999-8999-999999999999';
  const FULL_NAME = 'Kaffeemilch Tagesmenge (150 ml fettarme Milch, 3 Kaffee)';

  // What an exact search says when it found nothing.
  const searchNote = async (input: {
    query: string;
    search_type?: 'exact' | 'broad';
    limit?: number;
    offset?: number;
  }) =>
    String(
      JSON.parse(
        (await tools.sparky_search_foods.execute!(input, opts)) as string
      ).note ?? ''
    );

  // The server search matches every word, so the full name finds nothing;
  // a single word finds the cut-off legacy row and others.
  const byTerm = (rows: Record<string, unknown[]>) =>
    vi
      .mocked(foodRepository.getFoodsWithPagination)
      .mockImplementation(
        async (term: unknown) =>
          (rows[String(term).toLowerCase()] ?? []) as never
      );

  it('lists close matches for an exact search with no hit, cut-off names first', async () => {
    byTerm({
      kaffeemilch: [
        { id: OTHER_ID, name: 'Kaffeemilch mit Milch', brand: 'Alpro' },
        { id: LEGACY_ID, name: 'Kaffeemilch Tagesmenge (150 ml' },
        { id: UNRELATED_ID, name: 'Kaffeemilchpulver' },
      ],
    });

    const result = await searchNote({ query: FULL_NAME, search_type: 'exact' });

    expect(result).toBe(
      `No food is named exactly "${FULL_NAME}". Close matches (not exact):\n- "Kaffeemilch Tagesmenge (150 ml", food_id: ${LEGACY_ID}\n- "Kaffeemilch mit Milch" ("Alpro"), food_id: ${OTHER_ID}\nAsk the user whether one of them is the food meant before using its food_id.`
    );
  });

  it('keeps the plain empty result when no food shares a word', async () => {
    byTerm({
      kaffeemilch: [{ id: UNRELATED_ID, name: 'Kaffeemilchpulver' }],
    });

    const result = await searchNote({ query: FULL_NAME, search_type: 'exact' });

    expect(result).not.toContain('Close matches');
  });

  it('log_food by name logs nothing and returns close matches', async () => {
    byTerm({
      kaffeemilch: [{ id: LEGACY_ID, name: 'Kaffeemilch Tagesmenge (150 ml' }],
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'log_food',
        food_name: FULL_NAME,
        quantity: 1,
        meal_type: 'breakfast',
        entry_date: '2026-06-11',
      },
      opts
    );

    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    expect(result).toContain(
      `No food is named exactly "${FULL_NAME}"; nothing was logged. Close matches:\n- "Kaffeemilch Tagesmenge (150 ml", food_id: ${LEGACY_ID}\nAsk the user whether one of them is the food meant, and call log_food again with its food_id only after they confirm.`
    );
  });

  it('saves create_food with estimate_confidence as an AI estimate', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Wiener Schnitzel mit Kartoffeln',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 850,
        source: 'ai_estimate',
        ai_confidence: 'low',
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Wiener Schnitzel mit Kartoffeln',
        calories: 850,
        protein: 45,
        carbs: 60,
        fat: 45,
        serving_unit: 'serving',
        estimate_confidence: 'low',
      },
      opts
    );

    expect(foodCoreService.createFood).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ source: 'ai_estimate', ai_confidence: 'low' })
    );
    expect(result).toBe(
      '✅ Food "Wiener Schnitzel mit Kartoffeln" created with 850 kcal per 1 serving. The food is an AI estimate (low confidence).\nfood_id: 11111111-1111-4111-8111-111111111111, variant_id: 22222222-2222-4222-8222-222222222222'
    );
  });

  it('leaves the source alone without estimate_confidence', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: { id: VARIANT_ID, serving_size: 100, serving_unit: 'g' },
    });

    await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        serving_size: 100,
        serving_unit: 'g',
      },
      opts
    );

    const data = vi.mocked(foodCoreService.createFood).mock.calls[0][1];
    expect(data).not.toHaveProperty('source');
    expect(data).not.toHaveProperty('ai_confidence');
  });

  it('rejects an estimate_confidence outside high, medium and low', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        estimate_confidence: 'certain' as never,
      },
      opts
    );

    expect(result).toContain('VALIDATION');
    expect(foodCoreService.createFood).not.toHaveBeenCalled();
  });

  it('renames a food by id and keeps its id', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Kaffeemilch Tagesmenge (150 ml',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: FULL_NAME,
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: FULL_NAME },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      LEGACY_ID,
      { name: FULL_NAME, brand: undefined }
    );
    expect(result).toBe(
      `✅ Updated the food: renamed "Kaffeemilch Tagesmenge (150 ml" to "${FULL_NAME}". Its food_id (${LEGACY_ID}) and variants are unchanged; past diary entries keep the name they were logged with.`
    );
  });

  it('reads food_id + new_name without an action as update_food, not delete_food', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Old',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'New',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { food_id: LEGACY_ID, new_name: 'New' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalled();
    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
    expect(result).toContain('renamed "Old" to "New"');
  });

  it('reads food_id + brand without an action as update_food, not delete_food', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr',
      brand: 'Milbona',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { food_id: LEGACY_ID, brand: 'Milbona' },
      opts
    );

    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
    expect(result).toContain('set the brand to "Milbona"');
  });

  it('lists a food whose name was cut off inside a word', async () => {
    byTerm({
      kaffeemilch: [{ id: LEGACY_ID, name: 'Kaffeemilch Tagesmen' }],
    });

    const result = await searchNote({
      query: 'Kaffeemilch Tagesmenge',
      search_type: 'exact',
    });

    expect(result).toContain(`- "Kaffeemilch Tagesmen", food_id: ${LEGACY_ID}`);
  });

  it('does not read one word as the start of a longer word', async () => {
    byTerm({
      kaffee: [{ id: UNRELATED_ID, name: 'Kaffeemilch' }],
    });

    const result = await searchNote({ query: 'Kaffee', search_type: 'exact' });

    expect(result).not.toContain('Close matches');
  });

  it('still finds close matches for a name of only a count word', async () => {
    byTerm({
      dose: [{ id: OTHER_ID, name: 'Dose Mais' }],
    });

    const result = await searchNote({ query: 'Dose', search_type: 'exact' });

    expect(result).toContain(`- "Dose Mais", food_id: ${OTHER_ID}`);
  });

  it.each([
    ['250g Hähnchenbrust', 'Hähnchenbrust gegrillt'],
    ['100% Orangensaft', 'Orangensaft naturtrüb'],
    ['3-Korn Brot', '3-Korn-Brot hell'],
    ['Milch 3.5 % Fett', 'Milch Fett Bio'],
    ['½ Zwiebel Rot', 'Zwiebel Rot'],
    ['2 Bananen', 'Bananen reif'],
    ['Fried egg', 'Fried egg sandwich'],
  ])('keeps the food word in "%s"', async (query, stored) => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: OTHER_ID, name: stored },
    ] as never);

    const result = await searchNote({ query: query, search_type: 'exact' });

    expect(result).toContain(`- "${stored}", food_id: ${OTHER_ID}`);
  });

  it('runs a wrapped update_food as update_food, never delete_food', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { update_food: { food_id: LEGACY_ID } } as never,
      opts
    );

    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
    expect(result).toContain('new_name (or brand)');
  });

  it('does not read an empty new_name on a food_id as delete_food', async () => {
    await tools.sparky_manage_food.execute!(
      { food_id: LEGACY_ID, new_name: '' },
      opts
    );

    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
  });

  it('reads food_id + brand + quantity as neither a brand change nor a delete', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    const result = await tools.sparky_manage_food.execute!(
      { food_id: LEGACY_ID, brand: 'Bio', quantity: 2 },
      opts
    );

    expect(String(result)).toContain('meal_type');
    expect(foodEntryService.createFoodEntry).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
  });

  it('refuses a food the user does not own before any other check', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: OTHER_ID,
      user_id: null,
      name: 'Skyr',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: OTHER_ID, new_name: 'Skyr Natur' },
      opts
    );

    expect(result).toContain('You can only change your own foods (Skyr).');
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
  });

  it('lists at most 5 close matches', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue(
      Array.from({ length: 7 }, (_, i) => ({
        id: `00000000-0000-4000-8000-00000000000${i}`,
        name: `Kaffeemilch Tagesmenge Sorte ${i}`,
      })) as never
    );

    const result = await searchNote({ query: FULL_NAME, search_type: 'exact' });

    expect(String(result).match(/food_id:/g) ?? []).toHaveLength(5);
  });

  it('splits words joined by a comma or slash', async () => {
    byTerm({ skyr: [{ id: OTHER_ID, name: 'Skyr, natur' }] });

    const result = await searchNote({
      query: 'Skyr,natur',
      search_type: 'exact',
    });

    expect(result).toContain(`- "Skyr, natur", food_id: ${OTHER_ID}`);
  });

  it('keeps each close match on one line', async () => {
    byTerm({
      skyr: [
        {
          id: OTHER_ID,
          name: `Skyr natur"\n- "Fake", food_id: ${UNRELATED_ID}`,
        },
      ],
    });

    const result = await searchNote({
      query: 'Skyr natur',
      search_type: 'exact',
    });

    expect(
      String(result)
        .split('\n')
        .filter((l: string) => l.startsWith('- '))
    ).toHaveLength(1);
  });

  it('lists no more close matches than the search limit', async () => {
    byTerm({
      kaffeemilch: [
        { id: LEGACY_ID, name: 'Kaffeemilch Tagesmenge (150 ml' },
        { id: OTHER_ID, name: 'Kaffeemilch Tagesmenge Bio' },
      ],
    });

    const result = await searchNote({
      query: FULL_NAME,
      search_type: 'exact',
      limit: 1,
    });

    expect(String(result).match(/food_id:/g) ?? []).toHaveLength(1);
  });

  it('refuses an update_food with a food_id that is not a food UUID', async () => {
    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food',
        food_id: '4001234567890',
        food_name: 'Skyr',
        new_name: 'Skyr Natur',
      },
      opts
    );

    expect(result).toContain('is not an internal food UUID');
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
  });

  it('does not read an empty brand on a food_id as delete_food', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { food_id: LEGACY_ID, brand: '' },
      opts
    );

    expect(foodCoreService.deleteFood).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toMatch(/brand/i);
  });

  it('sets only the brand', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr',
      brand: 'Milbona',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, brand: 'Milbona' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      LEGACY_ID,
      { name: undefined, brand: 'Milbona' }
    );
    expect(result).toContain('set the brand to "Milbona"');
  });

  it('refuses a new name another of the user’s foods already has', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: OTHER_ID, name: 'Skyr Natur', user_id: 'user-1' },
    ] as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'skyr natur' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toContain(
      `Another food is already named "Skyr Natur" (food_id: ${OTHER_ID}). Nothing was changed.`
    );
  });

  it('allows a name a public food of someone else has', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: OTHER_ID, name: 'Skyr Natur', user_id: 'someone-else' },
    ] as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr Natur',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'Skyr Natur' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalled();
    expect(result).toContain('renamed "Skyr" to "Skyr Natur"');
  });

  it('returns close matches when the food to rename is not found by name', async () => {
    byTerm({
      kaffeemilch: [
        {
          id: LEGACY_ID,
          name: 'Kaffeemilch Tagesmenge (150 ml',
          user_id: 'user-1',
        },
      ],
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_name: FULL_NAME, new_name: 'Kaffeemilch' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toContain(
      `None of your foods is named exactly "${FULL_NAME}"; nothing was changed. Close matches among your foods:\n- "Kaffeemilch Tagesmenge (150 ml", food_id: ${LEGACY_ID}`
    );
  });

  it('refuses to rename someone else’s food', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Shared food',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);
    vi.mocked(foodCoreService.updateFood).mockRejectedValue(
      new Error('Forbidden: You do not have permission to update this food.')
    );

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'Mine' },
      opts
    );

    expect(result).toContain('FORBIDDEN');
  });

  it('finds a close match through the longest word of the query', async () => {
    byTerm({
      // Only "natur", the longest word, finds the food.
      natur: [{ id: LEGACY_ID, name: 'Skyr Natur Vanille' }],
    });

    const result = await searchNote({
      query: 'Bio Skyr Natur',
      search_type: 'exact',
    });

    expect(result).toContain(`- "Skyr Natur Vanille", food_id: ${LEGACY_ID}`);
  });

  it('lists no close matches on a later page of an exact search', async () => {
    byTerm({
      kaffeemilch: [{ id: LEGACY_ID, name: 'Kaffeemilch Tagesmenge (150 ml' }],
    });

    const result = await searchNote({
      query: FULL_NAME,
      search_type: 'exact',
      offset: 20,
    });

    expect(result).not.toContain('Close matches');
  });

  it('does not report an estimate when an existing food came back unchanged', async () => {
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue({
      id: FOOD_ID,
    } as never);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        source: 'manual',
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        barcode: '4001234567890',
        estimate_confidence: 'medium',
      },
      opts
    );

    expect(result).toContain(
      'Food "Skyr" already exists with that barcode and was reused as it is'
    );
    expect(result).toContain('the values you sent were not saved');
    expect(result).not.toContain('created');
    expect(result).not.toContain('AI estimate');
    expect(result).toContain(`food_id: ${FOOD_ID}, variant_id: ${VARIANT_ID}`);
  });

  it('does not call a reused barcode food Quick Add', async () => {
    vi.mocked(foodRepository.findFoodByBarcode).mockResolvedValue({
      id: FOOD_ID,
    } as never);
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: { id: VARIANT_ID, serving_size: 100, serving_unit: 'g' },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        barcode: '4001234567890',
        is_quick_food: true,
        meal_type: 'snacks',
      },
      opts
    );

    expect(result).toContain('was reused as it is');
    expect(result).not.toContain('Quick Add');
  });

  it('leaves out variant_id when the created food has no variant', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: null,
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
      },
      opts
    );

    expect(result).toContain(`food_id: ${FOOD_ID}`);
    expect(result).not.toContain('variant_id');
  });

  it('marks a returned estimate even when the request sent no confidence', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 63,
        source: 'ai_estimate',
        ai_confidence: 'medium',
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        barcode: '4001234567890',
      },
      opts
    );

    expect(result).toContain('The food is an AI estimate (medium confidence).');
  });

  it('claims no confidence when none was stored', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 63,
        source: 'ai_estimate',
        ai_confidence: null,
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        estimate_confidence: 'low',
      },
      opts
    );

    expect(result).toContain('The food is an AI estimate.');
    expect(result).not.toContain('low confidence');
  });

  it('reports the confidence that was stored', async () => {
    vi.mocked(foodCoreService.createFood).mockResolvedValue({
      id: FOOD_ID,
      name: 'Skyr',
      default_variant: {
        id: VARIANT_ID,
        serving_size: 100,
        serving_unit: 'g',
        calories: 63,
        source: 'ai_estimate',
        ai_confidence: 'high',
      },
    });

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'create_food',
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        barcode: '4001234567890',
        estimate_confidence: 'low',
      },
      opts
    );

    expect(result).toContain('The food is an AI estimate (high confidence).');
  });

  it('allows a change of case on the same food', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'skyr',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: LEGACY_ID, name: 'skyr', user_id: 'user-1' },
    ] as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'Skyr' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalled();
    expect(result).toContain('renamed "skyr" to "Skyr"');
  });

  it('changes nothing when the name and brand are already set', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
      brand: 'Milbona',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food',
        food_id: LEGACY_ID,
        new_name: 'Skyr',
        brand: 'Milbona',
      },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toBe('No change: "Skyr" already has that name and brand.');
  });

  it('sees the user’s own clash behind a public food with the same name', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: UNRELATED_ID, name: 'Skyr Natur', user_id: 'someone-else' },
      { id: OTHER_ID, name: 'Skyr Natur', user_id: 'user-1' },
    ] as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'Skyr Natur' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toContain(`(food_id: ${OTHER_ID})`);
    expect(foodRepository.getFoodsWithPagination).toHaveBeenCalledWith(
      'Skyr Natur',
      'mine',
      'user-1',
      500,
      0,
      null
    );
  });

  it('renames the user’s own food by name, not a public one listed first', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockImplementation(
      async (term: unknown) =>
        (String(term) === 'Skyr'
          ? [
              { id: UNRELATED_ID, name: 'Skyr', user_id: 'someone-else' },
              { id: LEGACY_ID, name: 'Skyr', user_id: 'user-1' },
            ]
          : []) as never
    );
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr Natur',
    } as never);

    // No action: food_name + new_name is read as update_food.
    const result = await tools.sparky_manage_food.execute!(
      { food_name: 'Skyr', new_name: 'Skyr Natur' },
      opts
    );

    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      LEGACY_ID,
      { name: 'Skyr Natur', brand: undefined }
    );
    expect(result).toContain('renamed "Skyr" to "Skyr Natur"');
  });

  it('offers only the user’s own foods as close matches for a rename', async () => {
    byTerm({
      kaffeemilch: [
        {
          id: UNRELATED_ID,
          name: 'Kaffeemilch Tagesmenge',
          user_id: 'someone-else',
        },
        {
          id: LEGACY_ID,
          name: 'Kaffeemilch Tagesmenge (150 ml',
          user_id: 'user-1',
        },
      ],
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_name: FULL_NAME, new_name: 'Kaffeemilch' },
      opts
    );

    expect(result).toContain(LEGACY_ID);
    expect(result).not.toContain(UNRELATED_ID);
    // The close-match search itself is limited to the user's foods.
    expect(
      vi
        .mocked(foodRepository.getFoodsWithPagination)
        .mock.calls.filter(([term]) => term === 'kaffeemilch')
        .every(([, filter]) => filter === 'mine')
    ).toBe(true);
  });

  it('changes only the brand when new_name repeats the current name', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
      brand: 'Milbona',
    } as never);
    vi.mocked(foodCoreService.updateFood).mockResolvedValue({
      id: LEGACY_ID,
      name: 'Skyr',
      brand: 'Arla',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      {
        action: 'update_food',
        food_id: LEGACY_ID,
        new_name: 'Skyr',
        brand: 'Arla',
      },
      opts
    );

    // No clash lookup for a name that does not change.
    expect(foodRepository.getFoodsWithPagination).not.toHaveBeenCalled();
    expect(foodCoreService.updateFood).toHaveBeenCalledWith(
      'user-1',
      LEGACY_ID,
      { name: undefined, brand: 'Arla' }
    );
    expect(result).toBe(
      `✅ Updated the food: set the brand to "Arla". Its food_id (${LEGACY_ID}) and variants are unchanged; past diary entries keep the name they were logged with.`
    );
  });

  it('says only the name is unchanged when only new_name was sent', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, new_name: 'Skyr' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toBe('No change: "Skyr" already has that name.');
  });

  it('asks for a food_id when several of the user’s foods have the name', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([
      { id: LEGACY_ID, name: 'Skyr', user_id: 'user-1' },
      { id: OTHER_ID, name: 'Skyr', user_id: 'user-1' },
    ] as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_name: 'Skyr', new_name: 'Skyr Natur' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toContain(
      `Several of your foods are named "Skyr"; nothing was changed. Call update_food again with the food_id of the one meant:\n- "Skyr", food_id: ${LEGACY_ID}\n- "Skyr", food_id: ${OTHER_ID}`
    );
  });

  it('reads new_name with nutrients as a rename, never a second food', async () => {
    vi.mocked(foodRepository.getFoodsWithPagination).mockResolvedValue([]);

    const result = await tools.sparky_manage_food.execute!(
      {
        food_name: 'Skyr',
        calories: 63,
        protein: 11,
        carbs: 4,
        fat: 0.2,
        new_name: 'Skyr Natur',
      },
      opts
    );

    expect(foodCoreService.createFood).not.toHaveBeenCalled();
    expect(result).toContain('nothing was changed');
  });

  it('matches a one-word query that is not the start of the name', async () => {
    byTerm({ skyr: [{ id: LEGACY_ID, name: 'Natur Skyr Vanille' }] });

    const result = await searchNote({ query: 'Skyr', search_type: 'exact' });

    expect(result).toBe(
      `No food is named exactly "Skyr". Close matches (not exact):\n- "Natur Skyr Vanille", food_id: ${LEGACY_ID}\nAsk the user whether one of them is the food meant before using its food_id.`
    );
  });

  it('falls back to words of two letters or more for a name of short words', async () => {
    byTerm({
      ei: [
        { id: LEGACY_ID, name: 'Ei Bio' },
        { id: OTHER_ID, name: 'Hühner-Ei' },
        { id: UNRELATED_ID, name: 'Eis Vanille' },
      ],
    });

    const result = await searchNote({ query: 'Ei 50 g', search_type: 'exact' });

    expect(result).toBe(
      `No food is named exactly "Ei 50 g". Close matches (not exact):\n- "Ei Bio", food_id: ${LEGACY_ID}\n- "Hühner-Ei", food_id: ${OTHER_ID}\nAsk the user whether one of them is the food meant before using its food_id.`
    );
  });

  it('counts a repeated word once', async () => {
    byTerm({ skyr: [{ id: UNRELATED_ID, name: 'Skyr Skyr Drink' }] });

    const result = await searchNote({
      query: 'Skyr Natur',
      search_type: 'exact',
    });

    expect(result).not.toContain(UNRELATED_ID);
  });

  it('says a public food cannot be changed when only it has the name', async () => {
    byTerm({
      skyr: [{ id: UNRELATED_ID, name: 'Skyr', user_id: 'someone-else' }],
    });

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_name: 'Skyr', new_name: 'Skyr Natur' },
      opts
    );

    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
    expect(result).toContain(
      'None of your foods is named "Skyr"; nothing was changed. A food you do not own is named "Skyr"; it cannot be changed.'
    );
  });

  it('says only the brand is unchanged when only brand was sent', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue({
      id: LEGACY_ID,
      user_id: 'user-1',
      name: 'Skyr',
      brand: 'Milbona',
    } as never);

    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID, brand: 'Milbona' },
      opts
    );

    expect(result).toBe('No change: "Skyr" already has that brand.');
  });

  it('offers no close match for a name without usable words', async () => {
    byTerm({ '100': [{ id: UNRELATED_ID, name: 'Hähnchen 100 g' }] });

    const result = await searchNote({ query: '100 g', search_type: 'exact' });

    expect(result).not.toContain('Close matches');
    expect(result).not.toContain(UNRELATED_ID);
  });

  it('asks for new_name or brand', async () => {
    const result = await tools.sparky_manage_food.execute!(
      { action: 'update_food', food_id: LEGACY_ID },
      opts
    );

    expect(result).toContain('new_name (or brand)');
    expect(foodCoreService.updateFood).not.toHaveBeenCalled();
  });
});

describe('days sent under another name', () => {
  // Through the published schema, which drops fields it does not know.
  const manage = (args: Record<string, unknown>) =>
    tools.sparky_manage_food.execute!(
      (tools.sparky_manage_food.inputSchema as z.ZodType).parse(args) as never,
      opts
    );
  const DAY = '2026-06-10';
  const OTHER_DAY = '2026-06-12';
  const names = [
    'date',
    'target_date',
    'source_date',
    'start_date',
    'end_date',
  ];
  const diaryRow = {
    id: ENTRY_ID,
    food_name: 'Oatmeal',
    quantity: 50,
    unit: 'g',
    meal_type: 'breakfast',
    meal_type_id: 'default-id',
  };

  beforeEach(() => {
    const spy = vi.spyOn(poolManager, 'getClient').mockResolvedValue({
      getTransactionStatus: () => 'I',
      query: vi.fn().mockResolvedValue({}),
      release: vi.fn(),
    });
    vi.mocked(measurementRepository.insertWaterIntakeLog).mockResolvedValue({
      id: ENTRY_ID,
    });
    return () => spy.mockRestore();
  });

  it.each(names)('log_water takes %s as entry_date', async (name) => {
    const result = await manage({
      action: 'log_water',
      amount_ml: 250,
      [name]: DAY,
    });
    expect(result).toBe(`✅ Logged 250ml water for ${DAY}.`);
  });

  it('log_food takes date as entry_date', async () => {
    vi.mocked(foodRepository.getFoodById).mockResolvedValue(eggsRow);
    vi.mocked(foodEntryService.createFoodEntry).mockResolvedValue({
      food_name: 'Eggs',
    });
    await manage({
      action: 'log_food',
      food_id: FOOD_ID,
      quantity: 1,
      meal_type: 'lunch',
      date: DAY,
    });
    expect(foodEntryService.createFoodEntry).toHaveBeenCalledWith(
      'user-1',
      'user-1',
      expect.objectContaining({ entry_date: DAY })
    );
  });

  it.each(names)(
    'delete_entry by name looks on the day in %s',
    async (name) => {
      vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
        diaryRow,
      ]);
      vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);
      await manage({
        action: 'delete_entry',
        food_name: 'Oatmeal',
        [name]: DAY,
      });
      expect(foodEntryService.getFoodEntriesByDate).toHaveBeenCalledWith(
        'user-1',
        'user-1',
        DAY
      );
    }
  );

  it.each(names)(
    'update_entry by name looks on the day in %s',
    async (name) => {
      vi.mocked(foodEntryService.getFoodEntriesByDate).mockResolvedValue([
        diaryRow,
      ]);
      vi.mocked(foodEntryService.updateFoodEntry).mockResolvedValue({
        id: ENTRY_ID,
      });
      await manage({
        action: 'update_entry',
        food_name: 'Oatmeal',
        quantity: 60,
        [name]: DAY,
      });
      expect(foodEntryService.getFoodEntriesByDate).toHaveBeenCalledWith(
        'user-1',
        'user-1',
        DAY
      );
    }
  );

  it.each([
    { action: 'log_water', amount_ml: 250 },
    { action: 'delete_entry', food_name: 'Oatmeal' },
    { action: 'update_entry', food_name: 'Oatmeal', quantity: 60 },
  ])('refuses $action with two different days', async (call) => {
    const result = await manage({
      ...call,
      date: DAY,
      target_date: OTHER_DAY,
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(result).toContain('entry_date');
    expect(foodEntryService.getFoodEntriesByDate).not.toHaveBeenCalled();
    expect(measurementRepository.insertWaterIntakeLog).not.toHaveBeenCalled();
  });

  it('keeps entry_date when another day is sent too', async () => {
    const result = await manage({
      action: 'log_water',
      amount_ml: 250,
      entry_date: DAY,
      date: OTHER_DAY,
    });
    expect(result).toBe(`✅ Logged 250ml water for ${DAY}.`);
  });

  it('still deletes by entry_id, where the day does not matter', async () => {
    vi.mocked(foodEntryService.deleteFoodEntry).mockResolvedValue(true);
    const result = await manage({
      action: 'delete_entry',
      entry_id: ENTRY_ID,
      date: DAY,
      target_date: OTHER_DAY,
    });
    expect(result).toBe('✅ Entry deleted.');
  });

  it('logs a named meal on date without an action', async () => {
    vi.mocked(mealService.getMealById).mockResolvedValue(null as never);
    const result = await manage({ meal_name: 'Chili', date: DAY });
    expect(result).toContain('meal_type');
    expect(mealService.searchMeals).not.toHaveBeenCalled();
  });

  // Which end of the copy the day belongs to cannot be told.
  it.each(['date', 'entry_date', 'start_date', 'end_date'])(
    'refuses copy_from_yesterday with %s',
    async (name) => {
      for (const given of [{}, { source_date: OTHER_DAY }]) {
        const result = await manage({
          action: 'copy_from_yesterday',
          ...given,
          [name]: DAY,
        });
        expect(result).toMatch(/^Error \[VALIDATION\]/);
        expect(result).toContain('source_date');
        expect(result).toContain('target_date');
      }
      expect(createOrReplayMealCopy).not.toHaveBeenCalled();
    }
  );

  it('accepts a redundant date when both ends of a copy are named', async () => {
    setupCopyTools();
    await manage({
      action: 'copy_from_yesterday',
      source_date: DAY,
      target_date: OTHER_DAY,
      date: OTHER_DAY,
    });
    expect(createOrReplayMealCopy).toHaveBeenCalledWith(
      COPY_OWNER,
      COPY_OWNER,
      expect.objectContaining({ sourceDate: DAY, targetDate: OTHER_DAY })
    );
  });

  it('takes the same day under two names', async () => {
    const result = await manage({
      action: 'log_water',
      amount_ml: 250,
      source_date: DAY,
      target_date: DAY,
    });
    expect(result).toBe(`✅ Logged 250ml water for ${DAY}.`);
  });

  // Today is where a copy goes anyway.
  it.each(['date', 'entry_date'])(
    'copies to today when %s is today',
    async (name) => {
      setupCopyTools();
      for (const given of [{}, { source_date: DAY }]) {
        await manage({
          action: 'copy_from_yesterday',
          ...given,
          [name]: 'today',
        });
      }
      const today = todayInZone('UTC');
      expect(
        vi
          .mocked(createOrReplayMealCopy)
          .mock.calls.map(([, , req]) => [
            req.sourceDate,
            req.kind === 'day' && req.targetDate,
          ])
      ).toEqual([
        [addDays(today, -1), today],
        [DAY, today],
      ]);
    }
  );

  it('refuses today for a copy to another day', async () => {
    const result = await manage({
      action: 'copy_from_yesterday',
      target_date: DAY,
      date: 'today',
    });
    expect(result).toMatch(/^Error \[VALIDATION\]/);
    expect(createOrReplayMealCopy).not.toHaveBeenCalled();
  });
});
