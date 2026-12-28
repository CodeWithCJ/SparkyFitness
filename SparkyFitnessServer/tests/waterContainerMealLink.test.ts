import { beforeEach, describe, expect, it, vi } from 'vitest';
import measurementService from '../services/measurementService.js';
import foodEntryService from '../services/foodEntryService.js';
import waterContainerService from '../services/waterContainerService.js';
import measurementRepository from '../models/measurementRepository.js';
import waterContainerRepository from '../models/waterContainerRepository.js';
import mealRepository from '../models/mealRepository.js';
import mealTypeRepository from '../models/mealType.js';
import {
  CreateWaterContainerBodySchema,
  UpdateWaterContainerBodySchema,
} from '../schemas/waterContainerSchemas.js';

vi.mock('../services/foodEntryService', () => ({
  default: {
    createFoodEntryMeal: vi.fn(),
    deleteFoodEntryMeal: vi.fn(),
  },
}));
vi.mock('../models/measurementRepository');
vi.mock('../models/waterContainerRepository');
vi.mock('../models/foodRepository');
vi.mock('../models/mealRepository');
vi.mock('../models/mealType');
vi.mock('../utils/timezoneLoader');
vi.mock('../models/preferenceRepository');
vi.mock('../models/foodMisc');

const USER = 'user-1';
const DAY = '2026-12-14';
const MEAL = '33333333-3333-4333-8333-333333333333';

const container = {
  id: 10,
  name: 'Morning shake',
  volume: '400.000',
  servings_per_container: 1,
  linked_quantity: 1,
  hydration_factor: 0.5,
  linked_meal_id: MEAL,
  linked_meal_type_id: 'meal-type-1',
};

describe('meal-linked drinks (#2898)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(mealTypeRepository.getMealTypeById).mockResolvedValue({
      id: 'meal-type-1',
    });
    vi.mocked(waterContainerRepository.getWaterContainerById).mockResolvedValue(
      container as never
    );
    vi.mocked(mealRepository.getMealById).mockResolvedValue({
      id: MEAL,
      name: 'Coffee + whey',
      serving_unit: 'serving',
    } as never);
    vi.mocked(foodEntryService.createFoodEntryMeal).mockResolvedValue({
      id: 'logged-meal',
    } as never);
    vi.mocked(foodEntryService.deleteFoodEntryMeal).mockResolvedValue({
      message: 'ok',
    });
  });

  const press = (drinks: number, clientId: string | null = null) =>
    measurementService.upsertWaterIntake(USER, USER, DAY, drinks, 10, clientId);

  it('logs the meal and a water row for the glass volume', async () => {
    await press(1, 'client-1');

    expect(foodEntryService.createFoodEntryMeal).toHaveBeenCalledWith(
      USER,
      USER,
      expect.objectContaining({
        meal_template_id: MEAL,
        meal_type_id: 'meal-type-1',
        quantity: 1,
        unit: 'serving',
        client_id: 'client-1',
        _clientMealModelVersion: 2,
      })
    );
    const call = vi.mocked(measurementRepository.insertWaterIntakeLog).mock
      .calls[0]!;
    expect(call[3]).toBe(200);
    expect(call[8]).toBeNull();
    expect(call[12]).toBe('logged-meal');
  });

  it('logs water only when the meal is gone', async () => {
    vi.mocked(mealRepository.getMealById).mockResolvedValue(undefined as never);
    await press(1);

    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
    expect(measurementRepository.insertWaterIntakeLog).toHaveBeenCalled();
  });

  it('logs nothing again when the press is replayed', async () => {
    vi.mocked(
      measurementRepository.findWaterIntakeLogByClientId
    ).mockResolvedValue({ id: 'w1' } as never);
    await press(1, 'client-1');

    expect(foodEntryService.createFoodEntryMeal).not.toHaveBeenCalled();
  });

  it('removes the logged meal with the drink', async () => {
    vi.mocked(measurementRepository.getWaterIntakeLogByDate).mockResolvedValue([
      { id: 'w1' },
    ] as never);
    vi.mocked(measurementRepository.deleteWaterIntakeLog).mockResolvedValue({
      id: 'w1',
      food_entry_id: null,
      food_entry_meal_id: 'logged-meal',
    });

    const result = await press(-1);

    expect(foodEntryService.deleteFoodEntryMeal).toHaveBeenCalledWith(
      USER,
      'logged-meal'
    );
    expect(result).toMatchObject({
      removedFoodEntryMealIds: ['logged-meal'],
    });
  });

  describe('linking', () => {
    const body = { name: 'Shake', volume: 400, unit: 'ml' as const };

    it('needs a glass volume and only one link', () => {
      expect(
        CreateWaterContainerBodySchema.safeParse({
          ...body,
          linked_meal_id: MEAL,
        }).success
      ).toBe(true);
      expect(
        CreateWaterContainerBodySchema.safeParse({
          ...body,
          volume: 0,
          linked_meal_id: MEAL,
        }).success
      ).toBe(false);
      expect(
        UpdateWaterContainerBodySchema.safeParse({
          linked_food_id: 'food-1',
          linked_meal_id: MEAL,
        }).success
      ).toBe(false);
    });

    it('clears the food link when a meal is set', async () => {
      await waterContainerService.updateWaterContainer(10, USER, {
        linked_meal_id: MEAL,
      });

      expect(
        waterContainerRepository.updateWaterContainer
      ).toHaveBeenCalledWith(
        10,
        USER,
        expect.objectContaining({
          linked_meal_id: MEAL,
          linked_food_id: null,
          linked_variant_id: null,
        })
      );
    });

    it('refuses a meal the person cannot see', async () => {
      vi.mocked(mealRepository.getMealById).mockResolvedValue(
        undefined as never
      );
      await expect(
        waterContainerService.updateWaterContainer(10, USER, {
          linked_meal_id: MEAL,
        })
      ).rejects.toMatchObject({ statusCode: 404 });
    });
  });
});
