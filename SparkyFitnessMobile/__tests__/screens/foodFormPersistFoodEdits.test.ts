import { QueryClient } from '@tanstack/react-query';
import type { FoodFormData } from '../../src/components/FoodForm';
import {
  buildVariantFromFormData,
  buildFormValuesFromVariant,
  persistFoodEdits,
} from '../../src/screens/foodForm/persistence';
import { updateFoodVariant } from '../../src/services/api/foodsApi';

jest.mock('../../src/services/api/foodsApi', () => ({
  updateFoodVariant: jest.fn(),
  updateFood: jest.fn(),
}));

const mockedUpdateFoodVariant = updateFoodVariant as jest.MockedFunction<
  typeof updateFoodVariant
>;

const formValues = {
  name: 'Oatmeal',
  brand: '',
  servingSize: '100',
  servingUnit: 'g',
  calories: '380',
  protein: '13',
  carbs: '67',
  fat: '7',
  fiber: '',
  saturatedFat: '',
  transFat: '',
  sodium: '',
  sugars: '',
  potassium: '',
  cholesterol: '',
  calcium: '',
  iron: '',
  vitaminA: '',
  vitaminC: '',
  caffeineMg: '',
  waterMl: '',
  alcoholG: '',
  addedSugars: '',
} as FoodFormData;

describe('saved serving fat breakdown', () => {
  const variant = {
    id: 'variant-1',
    serving_size: 100,
    serving_unit: 'g',
    calories: 380,
    protein: 13,
    carbs: 67,
    fat: 7,
    polyunsaturated_fat: 2,
    monounsaturated_fat: 4,
  };

  it('saves scaled fats with a new serving and falls back only for absent fields', () => {
    const selection = { kind: 'existing' as const, variant };
    expect(
      buildVariantFromFormData(
        {
          ...formValues,
          servingSize: '50',
          fat: '3.5',
          polyunsaturatedFat: '1',
          monounsaturatedFat: '2',
        },
        selection
      )
    ).toMatchObject({
      serving_size: 50,
      fat: 3.5,
      polyunsaturated_fat: 1,
      monounsaturated_fat: 2,
    });
    expect(
      buildVariantFromFormData(
        { ...formValues, polyunsaturatedFat: '' },
        selection
      )
    ).toMatchObject({
      polyunsaturated_fat: undefined,
      monounsaturated_fat: 4,
    });
  });

  it('detects a fat-only change without treating omitted fields as edits', async () => {
    const queryClient = new QueryClient();
    const baseline = buildFormValuesFromVariant(variant);
    const options = {
      queryClient,
      foodId: 'food-1',
      variantId: variant.id,
      variantInitialValues: baseline,
      foodInitialValues: formValues,
    };
    mockedUpdateFoodVariant.mockReset();
    mockedUpdateFoodVariant.mockResolvedValue({
      ...variant,
      food_id: 'food-1',
    });
    expect(await persistFoodEdits({ ...options, data: formValues })).toBe(
      false
    );
    expect(
      await persistFoodEdits({
        ...options,
        data: {
          ...formValues,
          polyunsaturatedFat: '2.0',
          monounsaturatedFat: '4',
        },
      })
    ).toBe(false);
    expect(
      await persistFoodEdits({
        ...options,
        data: {
          ...formValues,
          polyunsaturatedFat: '0',
          monounsaturatedFat: '3.5',
        },
      })
    ).toBe(true);
    expect(mockedUpdateFoodVariant).toHaveBeenCalledTimes(1);
    expect(mockedUpdateFoodVariant).toHaveBeenCalledWith(
      variant.id,
      expect.objectContaining({
        polyunsaturated_fat: 0,
        monounsaturated_fat: 3.5,
      })
    );
    queryClient.clear();
  });
});

describe('persistFoodEdits custom nutrients', () => {
  beforeEach(() => {
    mockedUpdateFoodVariant.mockReset();
    mockedUpdateFoodVariant.mockResolvedValue({ id: 'variant-1' } as never);
  });

  it('saves the variant when only a custom nutrient changed', async () => {
    const saved = await persistFoodEdits({
      queryClient: new QueryClient(),
      foodId: 'food-1',
      variantId: 'variant-1',
      customNutrients: { Zinc: 3 },
      data: formValues,
      variantInitialValues: formValues,
      variantInitialCustomNutrients: { Zinc: 1 },
      foodInitialValues: formValues,
    });

    expect(saved).toBe(true);
    expect(mockedUpdateFoodVariant).toHaveBeenCalledWith(
      'variant-1',
      expect.objectContaining({ custom_nutrients: { Zinc: 3 } })
    );
  });

  it('omits custom_nutrients on a serving-only edit when they are not loaded', async () => {
    const saved = await persistFoodEdits({
      queryClient: new QueryClient(),
      foodId: 'food-1',
      variantId: 'variant-1',
      customNutrients: null,
      data: { ...formValues, servingSize: '50' },
      variantInitialValues: formValues,
      variantInitialCustomNutrients: null,
      foodInitialValues: formValues,
    });

    expect(saved).toBe(true);
    const payload = mockedUpdateFoodVariant.mock.calls[0][1];
    // Undefined, never null: the server reads null as "clear them all".
    expect(payload.custom_nutrients).toBeUndefined();
  });

  it('omits custom_nutrients on a serving-only edit when they are undefined', async () => {
    const saved = await persistFoodEdits({
      queryClient: new QueryClient(),
      foodId: 'food-1',
      variantId: 'variant-1',
      data: { ...formValues, servingSize: '50' },
      variantInitialValues: formValues,
      variantInitialCustomNutrients: { Zinc: 3 },
      foodInitialValues: formValues,
    });

    expect(saved).toBe(true);
    const payload = mockedUpdateFoodVariant.mock.calls[0][1];
    expect('custom_nutrients' in payload).toBe(true);
    expect(payload.custom_nutrients).toBeUndefined();
  });

  it('sends nothing when neither the fields nor the custom nutrients changed', async () => {
    const saved = await persistFoodEdits({
      queryClient: new QueryClient(),
      foodId: 'food-1',
      variantId: 'variant-1',
      customNutrients: { Zinc: 1 },
      data: formValues,
      variantInitialValues: formValues,
      variantInitialCustomNutrients: { Zinc: '1' },
      foodInitialValues: formValues,
    });

    expect(saved).toBe(false);
    expect(mockedUpdateFoodVariant).not.toHaveBeenCalled();
  });
});
