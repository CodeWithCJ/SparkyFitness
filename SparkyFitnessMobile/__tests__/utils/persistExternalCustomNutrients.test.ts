import { persistExternalVariants } from '../../src/utils/persistExternalVariants';
import {
  createFoodVariant,
  fetchFoodVariants,
} from '../../src/services/api/foodsApi';
import type { ExternalFoodVariant } from '../../src/types/externalFoods';

jest.mock('../../src/services/api/foodsApi');

const mockCreate = jest.mocked(createFoodVariant);
const mockFetch = jest.mocked(fetchFoodVariants);

const reference: ExternalFoodVariant = {
  serving_size: 100,
  serving_unit: 'g',
  serving_description: '100 g',
  calories: 571,
  protein: 17.9,
  carbs: 32.1,
  fat: 46.4,
  custom_nutrients: {
    Magnesium: 232.142857,
    'Vitamin E': 22.142857,
  },
};

const portion: ExternalFoodVariant = {
  ...reference,
  serving_size: 28,
  serving_description: '28 g',
  calories: 160,
  protein: 5,
  carbs: 9,
  fat: 13,
  custom_nutrients: {
    Magnesium: 65,
    'Vitamin E': 6.2,
  },
};

const savedFood = {
  id: 'almonds',
  default_variant: {
    serving_size: 100,
    serving_unit: 'g',
  },
};

describe('External custom nutrient persistence', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockFetch.mockResolvedValue([
      {
        ...reference,
        id: 'reference',
        food_id: 'almonds',
      },
    ]);
  });

  it('persists alternate serving nutrients without rescaling', async () => {
    await persistExternalVariants(savedFood, [reference, portion]);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        food_id: 'almonds',
        serving_size: 28,
        custom_nutrients: {
          Magnesium: 65,
          'Vitamin E': 6.2,
        },
      })
    );
  });

  it('preserves explicit zeros and small decimal values', async () => {
    await persistExternalVariants(savedFood, [
      {
        ...portion,
        custom_nutrients: {
          Magnesium: 0,
          Selenium: 0.000042,
        },
      },
    ]);

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        custom_nutrients: {
          Magnesium: 0,
          Selenium: 0.000042,
        },
      })
    );
  });

  it('does not copy nutrients from another serving', async () => {
    await persistExternalVariants(savedFood, [
      reference,
      {
        ...portion,
        custom_nutrients: undefined,
      },
    ]);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0].custom_nutrients).toBeUndefined();
  });
});
