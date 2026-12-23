import React from 'react';
import Toast from 'react-native-toast-message';
import { Alert, Dimensions } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FoodForm, { type FoodFormProps } from '../../src/components/FoodForm';
import { requestAiUnitConversion } from '../../src/services/api/aiConversionApi';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import type { NutritionLabelScan } from '../../src/utils/labelScanFood';
import type {
  FoodUnitSelectionResult,
  FoodUnitVariant,
} from '../../src/types/foodUnitVariants';

const mockBottomSheetPicker = jest.fn();
const mockFoodUnitSelectorSheet = jest.fn();
let mockUnitSelectionPayload: any;
let mockCustomNutrients: { name: string; unit: string }[] = [];
let mockUserAiConfigAllowed = false;
let mockActiveAiServiceSetting: any = null;
let mockUserPreferences: any = undefined;
let mockNutriScoreOn = true;

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => {
      mockBottomSheetPicker(props);
      return (
        <View>
          {props.renderTrigger?.({
            onPress: () => {},
            selectedOption: { label: 'g', value: 'g' },
          })}
        </View>
      );
    },
  };
});

jest.mock('../../src/components/FoodUnitSelectorSheet', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => {
      mockFoodUnitSelectorSheet(props);
      return (
        <View>
          {props.renderTrigger?.({ onPress: () => {} })}
          <Pressable onPress={() => props.onSelect(mockUnitSelectionPayload)}>
            <Text>Use Converted Unit</Text>
          </Pressable>
        </View>
      );
    },
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

// FoodForm queries server connection + custom nutrient defs + AI service
// settings via react-query. Mock all of them as inert so the form renders
// cleanly in unit-test isolation without a QueryClientProvider.
jest.mock('../../src/services/api/aiConversionApi', () => ({
  requestAiUnitConversion: jest.fn(),
}));
jest.mock('../../src/hooks', () => ({
  useServerConnection: () => ({ isConnected: true, isLoading: false }),
}));
jest.mock('../../src/hooks/useCustomNutrients', () => ({
  useCustomNutrients: () => ({
    customNutrients: mockCustomNutrients,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
}));
jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: () => ({
    data: mockActiveAiServiceSetting,
    isLoading: false,
  }),
}));
jest.mock('../../src/hooks/useUserAiConfigAllowed', () => ({
  useUserAiConfigAllowed: () => ({
    data: mockUserAiConfigAllowed,
    isLoading: false,
  }),
}));
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key === 'nutriScore' && mockNutriScoreOn,
  }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({
    preferences: mockUserPreferences,
    isLoading: false,
  }),
}));

describe('FoodForm', () => {
  it('keeps scanned nutrition when the selected provider variant has a different serving basis', () => {
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Provider yogurt',
      brand: 'Test Brand',
      servingSize: '170',
      servingUnit: 'g',
      calories: '0',
      protein: '0',
      carbs: '0',
      fat: '3',
      fiber: '3',
    };
    const variant = {
      id: 'provider-serving',
      serving_size: 170,
      serving_unit: 'g',
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 3,
      dietary_fiber: 3,
    };
    const unitSelector: NonNullable<FoodFormProps['unitSelector']> = {
      variants: [variant],
      selectedSelection: { kind: 'existing', variant },
      onUnitSelectionChange: jest.fn(),
    };
    const screen = render(
      <FoodForm
        initialValues={initialValues}
        unitSelector={unitSelector}
        onSubmit={onSubmit}
      />
    );
    fireEvent.changeText(
      screen.getByDisplayValue('Provider yogurt'),
      'My draft'
    );

    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        unitSelector={unitSelector}
        onSubmit={onSubmit}
        nutritionLabelScan={{
          result: {
            name: 'Ignore scanned identity',
            serving_size: 100,
            serving_unit: 'g',
            calories: 184,
            protein: 0,
            carbs: 12.345,
            fat: null,
            fiber: null,
          },
          nonce: 1,
        }}
      />
    );

    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'My draft',
        brand: 'Test Brand',
        servingSize: '100',
        servingUnit: 'g',
        calories: '184',
        protein: '0',
        carbs: '12.345',
        fat: '3',
        fiber: '3',
      })
    );
  });

  it('merges a label into the live draft and submits the scanned precision', () => {
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Yogurt',
      brand: 'Original brand',
      servingSize: '170',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '8.23',
      fat: '4',
      fiber: '3',
    };
    const screen = render(
      <FoodForm initialValues={initialValues} onSubmit={onSubmit} />
    );
    fireEvent.changeText(screen.getByDisplayValue('Yogurt'), 'My unsaved name');
    fireEvent.changeText(
      screen.getByDisplayValue('Original brand'),
      'My unsaved brand'
    );
    const scan = {
      result: {
        name: 'Ignore me',
        calories: 0,
        protein: 12.345,
        fiber: null,
        serving_size: 100,
      },
      nonce: 1,
    };
    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        onSubmit={onSubmit}
        nutritionLabelScan={scan}
      />
    );
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: 'My unsaved name',
        brand: 'My unsaved brand',
        servingSize: '100',
        calories: '0',
        protein: '12.345',
        carbs: '8.23',
        fat: '4',
        fiber: '3',
      })
    );
    fireEvent.changeText(screen.getByDisplayValue('12.3'), '17');
    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        onSubmit={onSubmit}
        nutritionLabelScan={scan}
      />
    );
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ protein: '17' })
    );
    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        onSubmit={onSubmit}
        nutritionLabelScan={{ result: { protein: 0 }, nonce: 2 }}
      />
    );
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ protein: '0' })
    );
  });

  beforeEach(() => {
    mockBottomSheetPicker.mockClear();
    mockFoodUnitSelectorSheet.mockClear();
    mockCustomNutrients = [];
    mockUserAiConfigAllowed = false;
    mockActiveAiServiceSetting = null;
    mockUserPreferences = undefined;
    jest.spyOn(Alert, 'alert').mockImplementation(jest.fn());
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
    };
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('scales nutrition values when auto scale is enabled and serving size changes', () => {
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8.23',
          fat: '4',
          fiber: '',
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.changeText(screen.getByDisplayValue('100'), '150');

    expect(screen.getByDisplayValue('180')).toBeTruthy();
    expect(screen.getByDisplayValue('15')).toBeTruthy();
    expect(screen.getByDisplayValue('12.3')).toBeTruthy();
    expect(screen.getByDisplayValue('6')).toBeTruthy();
  });

  it('submits precise scaled nutrition values even when the display is rounded', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8.23',
          fat: '4',
        }}
        onSubmit={onSubmit}
      />
    );

    fireEvent.changeText(screen.getByDisplayValue('100'), '150');
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        servingSize: '150',
        calories: '180',
        protein: '15',
        carbs: '12.345',
        fat: '6',
      })
    );
  });

  it('only scales the logged fat breakdown while auto scale is on', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialValues={{
          name: 'Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          fat: '8',
          polyunsaturatedFat: '2.003',
          monounsaturatedFat: '4',
        }}
        onSubmit={onSubmit}
      />
    );
    fireEvent.changeText(screen.getByDisplayValue('100'), '80');
    fireEvent(
      screen.getByLabelText('Auto Scale Nutrition'),
      'valueChange',
      true
    );
    fireEvent.changeText(screen.getByDisplayValue('80'), '40');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        servingSize: '40',
        fat: '4',
        polyunsaturatedFat: '1.0015',
        monounsaturatedFat: '2',
      })
    );
  });

  it('leaves nutrition values unchanged when auto scale is disabled', () => {
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.changeText(screen.getByDisplayValue('100'), '150');

    expect(screen.getByDisplayValue('120')).toBeTruthy();
    expect(screen.getByDisplayValue('10')).toBeTruthy();
    expect(screen.getByDisplayValue('8')).toBeTruthy();
    expect(screen.getByDisplayValue('4')).toBeTruthy();
  });

  it('uses the latest serving size when auto scale is re-enabled after manual edits', () => {
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.changeText(screen.getByDisplayValue('100'), '150');
    fireEvent(
      screen.getByLabelText('Auto Scale Nutrition'),
      'valueChange',
      true
    );
    fireEvent.changeText(screen.getByDisplayValue('150'), '200');

    expect(screen.getByDisplayValue('160')).toBeTruthy();
    expect(screen.getByDisplayValue('13.3')).toBeTruthy();
    expect(screen.getByDisplayValue('10.7')).toBeTruthy();
    expect(screen.getByDisplayValue('5.3')).toBeTruthy();
  });

  it('hides auto scale by default', () => {
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        onSubmit={jest.fn()}
      />
    );

    expect(screen.queryByLabelText('Auto Scale Nutrition')).toBeNull();
  });

  it('initializes auto scale from the provided default and still allows local toggle changes', () => {
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.changeText(screen.getByDisplayValue('100'), '150');
    expect(screen.getByDisplayValue('180')).toBeTruthy();

    fireEvent(
      screen.getByLabelText('Auto Scale Nutrition'),
      'valueChange',
      false
    );
    fireEvent.changeText(screen.getByDisplayValue('150'), '200');

    expect(screen.getByDisplayValue('180')).toBeTruthy();
  });

  it('passes grouped serving-unit sections to the picker', () => {
    render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        onSubmit={jest.fn()}
      />
    );

    const servingUnitPickerCall = mockBottomSheetPicker.mock.calls.find(
      ([props]) => props.title === 'Select Unit'
    );

    expect(servingUnitPickerCall?.[0].sections).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Weight',
          options: expect.any(Array),
        }),
        expect.objectContaining({
          title: 'Volume',
          options: expect.any(Array),
        }),
        expect.objectContaining({
          title: 'Quantity',
          options: expect.arrayContaining([
            expect.objectContaining({ label: 'portion', value: 'portion' }),
          ]),
        }),
      ])
    );
  });

  it('uses the unit selector sheet when conversion options are provided', async () => {
    const onUnitSelectionChange = jest.fn((selection) => ({
      kind: 'existing',
      variant: {
        ...selection.variant,
        id: 'variant-oz',
      },
    }));

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange,
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    expect(onUnitSelectionChange).toHaveBeenCalledWith({
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
    });

    await waitFor(() => {
      expect(screen.getByDisplayValue('1')).toBeTruthy();
    });
    expect(screen.getByText('oz')).toBeTruthy();
    expect(mockFoodUnitSelectorSheet).toHaveBeenCalled();
    expect(mockFoodUnitSelectorSheet.mock.calls[0]?.[0]?.title).toBe(
      'Select Unit'
    );
    expect(
      mockFoodUnitSelectorSheet.mock.calls[0]?.[0]?.selectedSelection
    ).toEqual({
      kind: 'existing',
      variant: {
        id: 'variant-1',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'g',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
    });
    expect(
      mockFoodUnitSelectorSheet.mock.calls[0]?.[0]?.showManualUpdateBanner
    ).toBeUndefined();
  });

  it('keeps the serving-size number while updating the unit and nutrition for a compatible converted draft unit', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'kg',
        calories: 1200,
        protein: 100,
        carbs: 80,
        fat: 40,
      },
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('100')).toBeTruthy();
    });
    expect(screen.getByText('kg')).toBeTruthy();
    expect(screen.getByDisplayValue('120000')).toBeTruthy();
    expect(screen.getByDisplayValue('10000')).toBeTruthy();
    expect(screen.getByDisplayValue('8000')).toBeTruthy();
    expect(screen.getByDisplayValue('4000')).toBeTruthy();
  });

  it('keeps current nutrition values and passes only saved variants when selecting an incompatible unit', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'cup',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByText('cup')).toBeTruthy();
    });

    expect(screen.getByDisplayValue('120')).toBeTruthy();
    expect(screen.getByDisplayValue('10')).toBeTruthy();
    expect(screen.getByDisplayValue('8')).toBeTruthy();
    expect(screen.getByDisplayValue('4')).toBeTruthy();

    const latestSelectorProps =
      mockFoodUnitSelectorSheet.mock.calls[
        mockFoodUnitSelectorSheet.mock.calls.length - 1
      ]?.[0];
    expect(latestSelectorProps?.variants).toEqual([
      expect.objectContaining({
        id: 'variant-1',
        serving_unit: 'g',
      }),
    ]);
    expect(latestSelectorProps?.selectedSelection).toEqual(
      expect.objectContaining({
        kind: 'draft',
        variant: expect.objectContaining({
          id: '__food-form-draft-unit__',
          serving_unit: 'cup',
        }),
        requiresNutritionUpdate: true,
      })
    );
    expect(latestSelectorProps?.showManualUpdateBanner).toBeUndefined();
    expect(
      screen.getByText(
        "Can't convert between units. Update nutrition values manually."
      )
    ).toBeTruthy();
  });

  it('shows the manual-update banner in the form when requested', () => {
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'draft',
            variant: {
              serving_size: 1,
              serving_unit: 'cup',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
            requiresNutritionUpdate: true,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    expect(
      screen.getByText(
        "Can't convert between units. Update nutrition values manually."
      )
    ).toBeTruthy();
  });

  it('turns auto scale off for non-AI-convertible incompatible unit drafts', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'piece',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByLabelText('Auto Scale Nutrition').props.value).toBe(
        false
      );
    });
  });

  it('keeps auto scale on for AI-convertible incompatible unit drafts', async () => {
    mockUserAiConfigAllowed = true;
    mockActiveAiServiceSetting = { provider: 'openai' };
    mockUserPreferences = { ai_assisted_conversions: true };
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'cup',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByLabelText('Auto Scale Nutrition').props.value).toBe(
        true
      );
      expect(screen.getByText('Convert with AI')).toBeTruthy();
    });
  });

  it('keeps auto scale unchanged for compatible existing-unit selections', async () => {
    mockUnitSelectionPayload = {
      kind: 'existing',
      variant: {
        id: 'variant-oz',
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
    };

    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
            {
              id: 'variant-oz',
              food_id: 'food-1',
              serving_size: 1,
              serving_unit: 'oz',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByLabelText('Auto Scale Nutrition').props.value).toBe(
        true
      );
    });
  });

  it('shows the manual-update banner and turns auto scale off when an AI-selected unit swaps to a non-AI-convertible unit', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'piece',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const aiCupVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate' as const,
      ai_confidence: 'medium' as const,
    };

    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '1',
          servingUnit: 'cup',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [aiCupVariant],
          selectedSelection: {
            kind: 'existing',
            variant: aiCupVariant,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(
        screen.getByText(
          "Can't convert between units. Update nutrition values manually."
        )
      ).toBeTruthy();
      expect(screen.getByLabelText('Auto Scale Nutrition').props.value).toBe(
        false
      );
    });
    expect(screen.queryByText('Convert with AI')).toBeNull();
  });

  it('shows the manual-update banner and AI button when an AI-selected unit swaps to an AI-convertible unit', async () => {
    mockUserAiConfigAllowed = true;
    mockActiveAiServiceSetting = { provider: 'openai' };
    mockUserPreferences = { ai_assisted_conversions: true };
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 100,
        serving_unit: 'g',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const aiCupVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate' as const,
      ai_confidence: 'medium' as const,
    };

    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '1',
          servingUnit: 'cup',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [aiCupVariant],
          selectedSelection: {
            kind: 'existing',
            variant: aiCupVariant,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      // Banner text is unconditional now; the separate "Convert with AI" button
      // below is the AI affordance when the swap is eligible.
      expect(
        screen.getByText(
          "Can't convert between units. Update nutrition values manually."
        )
      ).toBeTruthy();
      expect(screen.getByLabelText('Auto Scale Nutrition').props.value).toBe(
        true
      );
      expect(screen.getByText('Convert with AI')).toBeTruthy();
    });
  });

  describe('AI unit conversion and nutrient values', () => {
    const estimateFor = (fromAmount: number) => ({
      fromAmount,
      fromUnit: 'cup',
      toUnit: 'g',
      estimatedAmount: fromAmount * 240,
      confidence: 'medium' as const,
    });

    const delayNextEstimate = () => {
      const pending = Promise.withResolvers<ReturnType<typeof estimateFor>>();
      jest.mocked(requestAiUnitConversion).mockReturnValueOnce(pending.promise);
      return pending;
    };

    const renderAiConversion = (
      anchorAddedSugars: number | null,
      onSubmit: jest.Mock,
      controlled = true,
      confirmSavedUnit?: () => Promise<boolean>
    ) => {
      mockUserAiConfigAllowed = true;
      mockActiveAiServiceSetting = { provider: 'openai' };
      mockUserPreferences = { ai_assisted_conversions: true };
      mockUnitSelectionPayload = {
        kind: 'draft',
        variant: {
          serving_size: 1,
          serving_unit: 'cup',
          calories: 100,
          protein: 0,
          carbs: 0,
          fat: 0,
          custom_nutrients: { Zinc: 8 },
        },
        requiresNutritionUpdate: true,
      };
      const anchor = {
        id: 'variant-g',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'g',
        is_default: true,
        calories: 100,
        protein: 0,
        carbs: 0,
        fat: 0,
        dietary_fiber: 5,
        sugars: 0,
        added_sugars: anchorAddedSugars,
        custom_nutrients: { Zinc: 5 },
      };
      jest
        .mocked(requestAiUnitConversion)
        .mockReset()
        .mockImplementation(async ({ fromAmount }) => estimateFor(fromAmount));

      const scoop = {
        ...anchor,
        id: 'variant-scoop',
        is_default: false,
        serving_size: 1,
        serving_unit: 'scoop',
        sodium: 66,
        added_sugars: 7,
      };
      const variants = [anchor, scoop];
      // Adjust Nutrition passes the converted draft back into the form and
      // holds custom nutrients separately until Save.
      function Editor({ scan }: { scan?: NutritionLabelScan }) {
        const [customNutrients, setCustomNutrients] = React.useState<
          FoodFormProps['customNutrients']
        >(scoop.custom_nutrients);
        const [selection, setSelection] =
          React.useState<FoodUnitSelectionResult>({
            kind: 'existing',
            variant: scoop,
          });
        return (
          <FoodForm
            showAutoScaleNutrition
            initialAutoScaleNutritionEnabled
            nutritionLabelScan={scan}
            initialValues={{ name: 'Oats' }}
            customNutrients={customNutrients}
            onCustomNutrientsChange={setCustomNutrients}
            unitSelector={{
              variants,
              selectedSelection: selection,
              onUnitSelectionChange: controlled
                ? async (next) => {
                    if (
                      next.kind === 'existing' &&
                      confirmSavedUnit &&
                      !(await confirmSavedUnit())
                    ) {
                      return null;
                    }
                    setCustomNutrients(next.variant.custom_nutrients ?? {});
                    setSelection(next);
                  }
                : undefined,
            }}
            onSubmit={(data) => onSubmit({ ...data, customNutrients })}
          />
        );
      }
      const screen = render(<Editor />);
      fireEvent.press(screen.getByText('Show more nutrients ▾'));
      return {
        ...screen,
        scanLabel: (result: NutritionLabelScan['result']) =>
          screen.rerender(<Editor scan={{ result, nonce: 1 }} />),
      };
    };

    const addedSugarsInput = (screen: ReturnType<typeof render>) => {
      const inputs = screen.getAllByPlaceholderText('0');
      return inputs[inputs.length - 1];
    };

    const convertWithAi = async (screen: ReturnType<typeof render>) => {
      fireEvent.press(screen.getByText('Use Converted Unit'));
      fireEvent.press(await screen.findByText('Convert with AI'));
      await waitFor(() => expect(requestAiUnitConversion).toHaveBeenCalled());
    };

    const saveManualNutrition = (screen: ReturnType<typeof render>) => {
      jest
        .mocked(Alert.alert)
        .mockImplementationOnce((_title, _message, buttons) => {
          buttons?.find((button) => button.text === 'Save Anyway')?.onPress?.();
        });
      fireEvent.press(screen.getByText('Add Food'));
    };

    it.each([true, false])(
      'clears unknown nutrients through conversion, rescaling and save (controlled: %s)',
      async (controlled) => {
        const onSubmit = jest.fn();
        const screen = renderAiConversion(null, onSubmit, controlled);
        expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('66');
        expect(screen.getByDisplayValue('7')).toBeTruthy();

        await convertWithAi(screen);

        await screen.findByDisplayValue('240');
        expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('');
        expect(addedSugarsInput(screen).props.value).toBe('');

        // Auto-scale and Save both read the unrounded values behind the inputs.
        fireEvent.changeText(screen.getByDisplayValue('1'), '2');
        fireEvent.press(screen.getByText('Add Food'));
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            servingSize: '2',
            servingUnit: 'cup',
            calories: '480',
            fiber: '24',
            sugars: '0',
            sodium: '',
            addedSugars: '',
          })
        );
      }
    );

    it.each([true, false])(
      'ignores an estimate for the previous size and retries with the edited size (controlled: %s)',
      async (controlled) => {
        const onSubmit = jest.fn();
        const screen = renderAiConversion(null, onSubmit, controlled);
        const first = delayNextEstimate();
        await convertWithAi(screen);
        fireEvent.changeText(screen.getByDisplayValue('1'), '2');
        await act(async () => first.resolve(estimateFor(1)));

        // A stale result could reset the visible size or only the precise
        // value used for the next conversion and Save.
        expect(screen.getByDisplayValue('2')).toBeTruthy();
        expect(screen.queryByDisplayValue('240')).toBeNull();
        fireEvent.press(screen.getByText('Convert with AI'));
        expect(requestAiUnitConversion).toHaveBeenLastCalledWith(
          expect.objectContaining({ fromAmount: 2, fromUnit: 'cup' })
        );
        await screen.findByDisplayValue('480');
        fireEvent.press(screen.getByText('Add Food'));
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            servingSize: '2',
            servingUnit: 'cup',
            calories: '480',
            sodium: '',
            addedSugars: '',
          })
        );
      }
    );

    it.each(['12.345', '0', ''])(
      'keeps a manual added sugars edit of "%s" when an earlier estimate finishes',
      async (value) => {
        const onSubmit = jest.fn();
        const screen = renderAiConversion(5, onSubmit);
        const pending = delayNextEstimate();
        await convertWithAi(screen);
        fireEvent.changeText(addedSugarsInput(screen), value);
        expect(screen.getByText('Convert with AI')).toBeTruthy();
        await act(async () => pending.resolve(estimateFor(1)));

        expect(addedSugarsInput(screen).props.value).toBe(value);
        saveManualNutrition(screen);
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({ addedSugars: value, sodium: '66' })
        );
      }
    );

    it('keeps a custom nutrient edit through Save when an earlier estimate finishes', async () => {
      mockCustomNutrients = [{ name: 'Zinc', unit: 'mg' }];
      const onSubmit = jest.fn();
      const screen = renderAiConversion(null, onSubmit);
      const pending = delayNextEstimate();
      await convertWithAi(screen);
      fireEvent.changeText(screen.getByDisplayValue('8'), '19');
      await act(async () => pending.resolve(estimateFor(1)));

      expect(screen.getByDisplayValue('19')).toBeTruthy();
      saveManualNutrition(screen);
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ customNutrients: { Zinc: 19 }, sodium: '66' })
      );
    });

    it.each([{ serving_size: 100, serving_unit: 'g' }, {}])(
      'keeps scanned nutrition through Save when an earlier estimate finishes (serving patch: %j)',
      async (serving) => {
        const onSubmit = jest.fn();
        const screen = renderAiConversion(null, onSubmit);
        const pending = delayNextEstimate();
        await convertWithAi(screen);
        screen.scanLabel({
          ...serving,
          calories: 317,
          protein: 12.345,
          sodium: 0,
        });
        await act(async () => pending.resolve(estimateFor(1)));

        expect(screen.getByDisplayValue('317')).toBeTruthy();
        expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('0');
        saveManualNutrition(screen);
        expect(onSubmit).toHaveBeenCalledWith(
          expect.objectContaining({
            servingSize: String(serving.serving_size ?? 1),
            servingUnit: serving.serving_unit ?? 'cup',
            calories: '317',
            protein: '12.345',
            sodium: '0',
          })
        );
      }
    );

    it('keeps the estimate when the scan has no recognized serving or nutrient values', async () => {
      const screen = renderAiConversion(null, jest.fn());
      const pending = delayNextEstimate();
      await convertWithAi(screen);
      screen.scanLabel({ name: 'Oats', calories: null });
      expect(screen.getByText('Estimating…')).toBeTruthy();
      await act(async () => pending.resolve(estimateFor(1)));
      expect(screen.getByDisplayValue('240')).toBeTruthy();
    });

    it('retries with the scanned amount and unit while the old estimate is pending', async () => {
      const onSubmit = jest.fn();
      const screen = renderAiConversion(null, onSubmit);
      const first = delayNextEstimate();
      const second = delayNextEstimate();
      await convertWithAi(screen);
      screen.scanLabel({ serving_size: 2, serving_unit: 'tbsp' });
      fireEvent.press(screen.getByText('Convert with AI'));
      expect(requestAiUnitConversion).toHaveBeenLastCalledWith(
        expect.objectContaining({
          fromAmount: 2,
          fromUnit: 'tbsp',
          toUnit: 'g',
        })
      );
      await act(async () => first.resolve(estimateFor(1)));
      expect(screen.getByText('Estimating…')).toBeTruthy();
      await act(async () =>
        second.resolve({
          ...estimateFor(2),
          fromUnit: 'tbsp',
          estimatedAmount: 30,
        })
      );
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          servingSize: '2',
          servingUnit: 'tbsp',
          calories: '30',
        })
      );
    });

    it('requires a new serving size after the user clears it mid-estimate', async () => {
      const screen = renderAiConversion(null, jest.fn());
      const first = delayNextEstimate();
      await convertWithAi(screen);
      fireEvent.changeText(screen.getByDisplayValue('1'), '');
      await act(async () => first.resolve(estimateFor(1)));
      fireEvent.press(screen.getByText('Convert with AI'));
      expect(requestAiUnitConversion).toHaveBeenCalledTimes(1);
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({ text1: 'Set a serving size first' })
      );
    });

    const selectSavedGrams = async (screen: ReturnType<typeof render>) => {
      mockUnitSelectionPayload = {
        kind: 'existing',
        variant: {
          id: 'variant-g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 100,
          protein: 0,
          carbs: 0,
          fat: 0,
        },
      };
      await act(async () => {
        fireEvent.press(screen.getByText('Use Converted Unit'));
      });
    };

    it('preserves the edited serving and unknown nutrients when canceling after an estimate', async () => {
      const onSubmit = jest.fn();
      const cancel = jest.fn(async () => false);
      const screen = renderAiConversion(null, onSubmit, true, cancel);
      await convertWithAi(screen);
      await screen.findByDisplayValue('240');
      // The completed estimate describes one cup. Restoring it would undo this edit.
      fireEvent.changeText(screen.getByDisplayValue('1'), '2');
      await selectSavedGrams(screen);

      expect(cancel).toHaveBeenCalledTimes(1);
      expect(screen.getByDisplayValue('480')).toBeTruthy();
      expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('');
      expect(addedSugarsInput(screen).props.value).toBe('');
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          servingUnit: 'cup',
          servingSize: '2',
          calories: '480',
          fiber: '24',
          sugars: '0',
          sodium: '',
          potassium: '',
          addedSugars: '',
        })
      );
    });

    it('keeps the cup draft retryable when a saved unit switch is canceled', async () => {
      const onSubmit = jest.fn();
      const confirmation = Promise.withResolvers<boolean>();
      const screen = renderAiConversion(
        null,
        onSubmit,
        true,
        () => confirmation.promise
      );
      const first = delayNextEstimate();
      await convertWithAi(screen);
      await selectSavedGrams(screen);

      // The old estimate can finish while the discard dialog is open.
      await act(async () =>
        first.resolve({ ...estimateFor(1), estimatedAmount: 120 })
      );
      await act(async () => confirmation.resolve(false));
      expect(screen.queryByDisplayValue('120')).toBeNull();
      fireEvent.press(screen.getByText('Convert with AI'));
      expect(requestAiUnitConversion).toHaveBeenCalledTimes(2);
      expect(requestAiUnitConversion).toHaveBeenLastCalledWith(
        expect.objectContaining({ fromAmount: 1, fromUnit: 'cup', toUnit: 'g' })
      );
      await screen.findByDisplayValue('240');
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          servingUnit: 'cup',
          servingSize: '1',
          calories: '240',
        })
      );
    });

    it('keeps a saved unit selected while an earlier estimate finishes', async () => {
      const onSubmit = jest.fn();
      const screen = renderAiConversion(null, onSubmit);
      const first = delayNextEstimate();
      await convertWithAi(screen);

      await selectSavedGrams(screen);
      await act(async () => first.resolve(estimateFor(1)));
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          servingSize: '100',
          servingUnit: 'g',
          calories: '100',
        })
      );
    });

    it('ignores an old failure while the new estimate is pending', async () => {
      const screen = renderAiConversion(null, jest.fn());
      const first = delayNextEstimate();
      const second = delayNextEstimate();
      jest.mocked(Toast.show).mockClear();
      await convertWithAi(screen);
      fireEvent.changeText(screen.getByDisplayValue('1'), '2');
      fireEvent.press(screen.getByText('Convert with AI'));

      await act(async () => first.reject(new Error('Old estimate failed')));
      expect(Toast.show).not.toHaveBeenCalled();
      expect(screen.getByText('Estimating…')).toBeTruthy();
      await act(async () => second.resolve(estimateFor(2)));
      expect(screen.getByDisplayValue('480')).toBeTruthy();
    });

    it('scales a known zero added sugars instead of clearing it', async () => {
      const onSubmit = jest.fn();
      const screen = renderAiConversion(0, onSubmit);

      await convertWithAi(screen);

      await waitFor(() => {
        expect(screen.getByDisplayValue('240')).toBeTruthy();
        expect(addedSugarsInput(screen).props.value).toBe('0');
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({ addedSugars: '0' })
      );
    });
  });

  it('confirms before submit when the manual-update banner is showing', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'draft',
            variant: {
              serving_size: 1,
              serving_unit: 'cup',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
            requiresNutritionUpdate: true,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    fireEvent.press(screen.getByText('Add Food'));

    expect(Alert.alert).toHaveBeenCalledWith(
      'Manual Nutrition Update',
      "Can't convert between units. Update nutrition values manually before saving.",
      expect.arrayContaining([
        expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
        expect.objectContaining({ text: 'Save Anyway' }),
      ])
    );
    expect(onSubmit).not.toHaveBeenCalled();

    const buttons = (Alert.alert as jest.Mock).mock.calls[0][2];
    const saveAnyway = buttons.find(
      (button: { text: string }) => button.text === 'Save Anyway'
    );
    saveAnyway?.onPress?.();

    expect(onSubmit).toHaveBeenCalled();
  });

  it('keeps the serving-size number and auto scales from the converted nutrition values for mg-based compatible units', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'mg',
        calories: 0.0012,
        protein: 0.0005,
        carbs: 0.0008,
        fat: 0.0002,
        polyunsaturated_fat: 0.00005,
        monounsaturated_fat: 0.0001,
      },
    };

    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-1',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('100')).toBeTruthy();
      expect(screen.getByDisplayValue('0.12')).toBeTruthy();
      expect(screen.getByDisplayValue('0.05')).toBeTruthy();
    });

    fireEvent.changeText(screen.getByDisplayValue('100'), '200');

    expect(screen.getByDisplayValue('0.24')).toBeTruthy();
    expect(screen.getByDisplayValue('0.1')).toBeTruthy();
    expect(screen.getByDisplayValue('0.16')).toBeTruthy();
    expect(screen.getByDisplayValue('0.04')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        servingUnit: 'mg',
        polyunsaturatedFat: '0.01',
        monounsaturatedFat: '0.02',
      })
    );
  });

  it('keeps the serving-size number for compatible zero-calorie foods', async () => {
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'cup',
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
      },
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Water',
          servingSize: '100',
          servingUnit: 'ml',
          calories: '0',
          protein: '0',
          carbs: '0',
          fat: '0',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-ml',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'ml',
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-ml',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'ml',
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByDisplayValue('100')).toBeTruthy();
      expect(screen.getByText('cup')).toBeTruthy();
    });
    expect(screen.getAllByDisplayValue('0').length).toBeGreaterThanOrEqual(4);
  });

  it('keeps precise values in sync when unit selection is updated from props', () => {
    const onSubmit = jest.fn();
    const existingVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    };
    const selectedVariant = {
      id: 'variant-oz',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 120,
      protein: 10,
      carbs: 8.23,
      fat: 4,
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [existingVariant],
          selectedSelection: {
            kind: 'existing',
            variant: existingVariant,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    screen.rerender(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [existingVariant, selectedVariant],
          selectedSelection: {
            kind: 'existing',
            variant: selectedVariant,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        servingSize: '1',
        servingUnit: 'oz',
        calories: '120',
        protein: '10',
        carbs: '8.23',
        fat: '4',
      })
    );
  });

  it('clears previous nutrient values when the selected variant has none', () => {
    const onSubmit = jest.fn();
    const known: FoodUnitVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      sodium: 66,
      added_sugars: 7.25,
    };
    const unknown: FoodUnitVariant = {
      ...known,
      id: 'variant-oz',
      serving_size: 1,
      serving_unit: 'oz',
      sodium: undefined,
      added_sugars: null,
    };
    const initialValues = {
      name: 'Greek Yogurt',
      servingSize: '100',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '8',
      fat: '4',
      addedSugars: '7.25',
    };
    const renderWith = (variant: FoodUnitVariant) => (
      <FoodForm
        initialValues={initialValues}
        unitSelector={{
          variants: [known, unknown],
          selectedSelection: { kind: 'existing', variant },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    const screen = render(renderWith(known));
    screen.rerender(renderWith(unknown));
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ sodium: '', addedSugars: '' })
    );
  });

  it('shows the saved AI badge when the selected unit variant is AI-estimated', () => {
    const aiVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate' as const,
      ai_confidence: 'medium' as const,
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '1',
          servingUnit: 'cup',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [aiVariant],
          selectedSelection: {
            kind: 'existing',
            variant: aiVariant,
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    // Phase G follow-up: the AI provenance shows up as a plain confidence
    // label below the unit row (no sparkle, no "AI ·" prefix). The "AI"
    // marker + sparkle is reserved for the dropdown rows inside the sheet
    // (mirroring web), which aren't rendered while the sheet is closed.
    expect(screen.getByText(/Fair estimate/)).toBeTruthy();
    expect(screen.queryByText(/^AI$/)).toBeNull();
  });

  it('clears the AI badge after manually editing nutrition on a saved AI variant', async () => {
    const onUnitSelectionChange = jest.fn();
    const aiVariant = {
      id: 'variant-cup-ai',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
      source: 'ai_estimate' as const,
      ai_confidence: 'medium' as const,
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '1',
          servingUnit: 'cup',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [aiVariant],
          selectedSelection: {
            kind: 'existing',
            variant: aiVariant,
          },
          onUnitSelectionChange,
        }}
        onSubmit={jest.fn()}
      />
    );

    expect(screen.getByText(/Fair estimate/)).toBeTruthy();

    fireEvent.changeText(screen.getByDisplayValue('120'), '150');

    await waitFor(() => {
      expect(screen.queryByText(/Fair estimate/)).toBeNull();
    });

    expect(onUnitSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'draft',
        variant: expect.objectContaining({
          serving_unit: 'cup',
          source: 'manual',
          ai_confidence: null,
        }),
      })
    );
    const latestSheetProps =
      mockFoodUnitSelectorSheet.mock.calls[
        mockFoodUnitSelectorSheet.mock.calls.length - 1
      ]?.[0];
    expect(latestSheetProps?.selectedVariantId).toBeUndefined();
  });

  it('uses the Convert with AI label when AI estimation is available for an incompatible swap', async () => {
    mockUserAiConfigAllowed = true;
    mockActiveAiServiceSetting = { provider: 'openai' };
    mockUserPreferences = { ai_assisted_conversions: true };
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'cup',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      },
      requiresNutritionUpdate: true,
    };

    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        }}
        unitSelector={{
          variants: [
            {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          ],
          selectedSelection: {
            kind: 'existing',
            variant: {
              id: 'variant-g',
              food_id: 'food-1',
              serving_size: 100,
              serving_unit: 'g',
              calories: 120,
              protein: 10,
              carbs: 8,
              fat: 4,
            },
          },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => {
      expect(screen.getByText('Convert with AI')).toBeTruthy();
    });
  });

  it('keeps the trailing decimal while typing an equivalent size', () => {
    const handleChange = jest.fn();
    function Harness() {
      const [items, setItems] = React.useState([
        { serving_size: 3, serving_unit: 'g', _clientKey: 'eq-test' },
      ]);
      return (
        <FoodForm
          initialValues={{
            name: 'Greek Yogurt',
            servingSize: '100',
            servingUnit: 'g',
            calories: '120',
            protein: '10',
            carbs: '8',
            fat: '4',
          }}
          equivalents={{
            items,
            onChange: (next) => {
              handleChange(next);
              setItems(next);
            },
          }}
          onSubmit={jest.fn()}
        />
      );
    }

    const screen = render(<Harness />);

    // Typing the decimal point must not snap the field back to the parsed
    // integer — that regression made decimals impossible to enter on Android.
    fireEvent.changeText(screen.getByDisplayValue('3'), '3.');
    expect(screen.getByDisplayValue('3.')).toBeTruthy();

    fireEvent.changeText(screen.getByDisplayValue('3.'), '3.5');
    expect(screen.getByDisplayValue('3.5')).toBeTruthy();
    expect(handleChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ serving_size: 3.5, _sizeText: '3.5' }),
    ]);
  });
});

describe('FoodForm sodium entry unit', () => {
  const baseValues = {
    name: 'Oatcakes',
    servingSize: '100',
    servingUnit: 'g',
    calories: '450',
    protein: '10',
    carbs: '60',
    fat: '18',
    sodium: '400',
  };

  beforeEach(() => {
    mockBottomSheetPicker.mockClear();
  });

  const renderForm = (
    props: Partial<React.ComponentProps<typeof FoodForm>> = {}
  ) => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm initialValues={baseValues} onSubmit={onSubmit} {...props} />
    );
    fireEvent.press(screen.getByText('Show more nutrients ▾'));
    return { screen, onSubmit };
  };

  const selectSodiumUnit = (unit: 'sodium_mg' | 'salt_g') => {
    const call = mockBottomSheetPicker.mock.calls
      .filter(([props]) => props.title === 'Enter sodium as')
      .at(-1);
    expect(call).toBeDefined();
    act(() => call![0].onSelect(unit));
  };

  it('shows sodium in mg by default and submits it unchanged', () => {
    const { screen, onSubmit } = renderForm();

    expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('400');
    expect(screen.getByText('sodium')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Sodium (mg)'), '250');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '250' })
    );
  });

  it('offers sodium (mg) and salt (g) as the entry units', () => {
    renderForm();

    const call = mockBottomSheetPicker.mock.calls.find(
      ([props]) => props.title === 'Enter sodium as'
    );
    expect(call![0].value).toBe('sodium_mg');
    expect(call![0].options).toEqual([
      { value: 'sodium_mg', label: 'Sodium (mg)' },
      { value: 'salt_g', label: 'Salt (g)' },
    ]);
  });

  it('switching to salt shows the stored sodium as grams of salt', () => {
    const { screen } = renderForm();

    selectSodiumUnit('salt_g');

    expect(screen.getByLabelText('Salt (g)').props.value).toBe('1');
    expect(screen.getByText('salt')).toBeTruthy();
    expect(screen.queryByLabelText('Sodium (mg)')).toBeNull();
  });

  it('stores a salt entry as sodium at 400 mg per gram', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0.9');
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '360' })
    );
  });

  it('accepts a comma decimal and rounds sodium to 0.1 mg', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0,123');
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '49.2' })
    );
  });

  it('keeps the salt text as typed, trailing decimal included', () => {
    const { screen } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0.');
    expect(screen.getByLabelText('Salt (g)').props.value).toBe('0.');

    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0.50');
    expect(screen.getByLabelText('Salt (g)').props.value).toBe('0.50');
  });

  it('focusing and leaving an untouched salt field does not change sodium', () => {
    const { screen, onSubmit } = renderForm({
      initialValues: { ...baseValues, sodium: '123' },
    });

    selectSodiumUnit('salt_g');
    const input = screen.getByLabelText('Salt (g)');
    expect(input.props.value).toBe('0.31');

    fireEvent(input, 'focus');
    fireEvent(input, 'blur');
    selectSodiumUnit('sodium_mg');

    expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('123');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '123' })
    );
  });

  it('clearing the salt field clears sodium', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '');
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '' })
    );
  });

  it('switching back to mg shows the sodium the salt entry produced', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0.25');
    selectSodiumUnit('sodium_mg');

    expect(screen.getByLabelText('Sodium (mg)').props.value).toBe('100');
    fireEvent.changeText(screen.getByLabelText('Sodium (mg)'), '120');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '120' })
    );
  });

  it('follows auto-scaled sodium while salt is the entry unit', () => {
    const { screen, onSubmit } = renderForm({
      showAutoScaleNutrition: true,
      initialAutoScaleNutritionEnabled: true,
    });

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '0.5');
    fireEvent.changeText(screen.getByDisplayValue('100'), '200');

    expect(screen.getByLabelText('Salt (g)').props.value).toBe('1');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ servingSize: '200', sodium: '400' })
    );
  });

  it('ignores a salt keystroke that leaves the amount unreadable', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '1.5');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '1..5');

    expect(screen.getByLabelText('Salt (g)').props.value).toBe('1.5');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '600' })
    );
  });

  it('keeps the stored sodium when the first salt keystroke is malformed', () => {
    const { screen, onSubmit } = renderForm();

    selectSodiumUnit('salt_g');
    fireEvent.changeText(screen.getByLabelText('Salt (g)'), '1..');

    expect(screen.getByLabelText('Salt (g)').props.value).toBe('1');
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ sodium: '400' })
    );
  });

  it.each(['.', ','])(
    'lets a salt amount start with a bare %s separator',
    (separator) => {
      const { screen, onSubmit } = renderForm();

      selectSodiumUnit('salt_g');
      fireEvent.changeText(screen.getByLabelText('Salt (g)'), separator);
      expect(screen.getByLabelText('Salt (g)').props.value).toBe(separator);

      fireEvent.changeText(screen.getByLabelText('Salt (g)'), `${separator}5`);
      expect(screen.getByLabelText('Salt (g)').props.value).toBe(
        `${separator}5`
      );
      fireEvent.press(screen.getByText('Add Food'));
      expect(onSubmit).toHaveBeenLastCalledWith(
        expect.objectContaining({ sodium: '200' })
      );
    }
  );

  describe('layout by window width', () => {
    const withWindow = (width: number, fontScale = 1) =>
      jest.spyOn(Dimensions, 'get').mockReturnValue({
        width,
        height: 800,
        scale: 2,
        fontScale,
      });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('puts the unit picker under the sodium input on a 320 dp screen', () => {
      withWindow(320);
      const { screen } = renderForm();

      const controls = screen.getByTestId('sodium-field-controls');
      expect(controls.props.className).not.toContain('flex-row');
      expect(
        screen.getByLabelText('Sodium (mg)').props.className
      ).not.toContain('flex-1');
      expect(screen.getByText('sodium')).toBeTruthy();
    });

    it('keeps the unit picker beside the input on a wide screen', () => {
      withWindow(412);
      const { screen } = renderForm();

      const controls = screen.getByTestId('sodium-field-controls');
      expect(controls.props.className).toContain('flex-row');
      expect(screen.getByLabelText('Sodium (mg)').props.className).toContain(
        'flex-1'
      );
    });

    it('stacks the picker on a wide screen when the font is scaled up', () => {
      withWindow(412, 1.3);
      const { screen } = renderForm();

      expect(
        screen.getByTestId('sodium-field-controls').props.className
      ).not.toContain('flex-row');
    });
  });
});

describe('FoodForm energy unit', () => {
  const { useEnergyUnit } = jest.requireMock<
    typeof import('../../src/hooks/useEnergyUnit')
  >('../../src/hooks/useEnergyUnit');

  beforeEach(() => {
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
  });

  afterEach(() => {
    jest.mocked(useEnergyUnit).mockReturnValue('kcal');
  });

  const values = {
    name: 'Greek Yogurt',
    servingSize: '100',
    servingUnit: 'g',
    calories: '100',
    protein: '10',
    carbs: '8',
    fat: '4',
  };

  it('shows and takes calories in kJ but saves kcal', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm initialValues={values} onSubmit={onSubmit} />
    );

    expect(screen.getByText('Calories (kJ) *')).toBeTruthy();
    // 100 kcal shown as 418 kJ.
    fireEvent.changeText(screen.getByDisplayValue('418'), '836.8');
    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calories: '200' })
    );
  });

  it('saves an untouched kcal value exactly as it was', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        initialValues={{ ...values, calories: '99.5' }}
        onSubmit={onSubmit}
      />
    );

    fireEvent.press(screen.getByText('Add Food'));

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ calories: '99.5' })
    );
  });
});

describe('FoodForm calculate from macros (#2365)', () => {
  const values: FoodFormProps['initialValues'] = {
    name: 'Oatcakes',
    servingSize: '100',
    servingUnit: 'g',
    calories: '450',
    protein: '10',
    carbs: '20',
    fat: '5',
  };
  const renderForm = (
    initialValues: FoodFormProps['initialValues'] = values
  ) => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm initialValues={initialValues} onSubmit={onSubmit} />
    );
    return { screen, onSubmit };
  };

  afterEach(() => {
    jest.mocked(useEnergyUnit).mockReturnValue('kcal');
  });

  it('is offered once a macro has a value', () => {
    const { screen } = renderForm();
    expect(screen.getByText('Calculate from macros')).toBeTruthy();
  });

  it('is not offered while every macro is blank', () => {
    const { screen } = renderForm({
      ...values,
      protein: '',
      carbs: '',
      fat: '',
    });
    expect(screen.queryByText('Calculate from macros')).toBeNull();
  });

  it('fills calories with 4 per gram of protein and carbs and 9 per gram of fat', () => {
    const { screen, onSubmit } = renderForm();
    // 10 g protein, 20 g carbs, 5 g fat: 40 + 80 + 45.
    fireEvent.press(screen.getByText('Calculate from macros'));
    expect(screen.getByDisplayValue('165')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ calories: '165' })
    );
  });

  it('counts alcohol at 7 per gram and treats a blank macro as nothing', () => {
    const { screen } = renderForm({
      ...values,
      protein: '',
      carbs: '',
      fat: '',
      alcoholG: '10',
    });
    fireEvent.press(screen.getByText('Calculate from macros'));
    expect(screen.getByDisplayValue('70')).toBeTruthy();
  });

  it('changes nothing until it is pressed', () => {
    const { screen, onSubmit } = renderForm();
    expect(screen.getByDisplayValue('450')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ calories: '450' })
    );
  });

  it('shows the result in kJ for a kJ account and still submits kcal', () => {
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
    const { screen, onSubmit } = renderForm();
    fireEvent.press(screen.getByText('Calculate from macros'));
    // 165 kcal is 690 kJ, a whole number in the unit shown.
    expect(screen.getByDisplayValue('690')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    const submitted = onSubmit.mock.calls.at(-1)![0];
    expect(Number(submitted.calories)).toBeCloseTo(165, 0);
  });

  it('makes the serving one typed unit with empty nutrients on Skip (#1940)', () => {
    const onSubmit = jest.fn();
    mockBottomSheetPicker.mockClear();
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Juice',
          servingSize: '100',
          servingUnit: 'ml',
          calories: '40',
          protein: '1',
          carbs: '9',
          fat: '0',
        }}
        onSubmit={onSubmit}
      />
    );
    const picker = () =>
      mockBottomSheetPicker.mock.calls
        .map(([props]) => props)
        .filter((props) => props.createOption)
        .at(-1);
    const option = picker().createOption('My bottle');
    expect(option.label).toBe('Use "My bottle"');
    act(() => picker().onSelect(option.value));
    expect(screen.getByText('How much is 1 My bottle?')).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByText('Skip'));
    });

    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        servingSize: '1',
        servingUnit: 'My bottle',
        calories: '',
        protein: '',
      })
    );
  });

  it('saves a skipped typed unit without the conversion warning (#1940)', () => {
    const alert = jest.spyOn(Alert, 'alert');
    const onSubmit = jest.fn();
    mockFoodUnitSelectorSheet.mockClear();
    const variant = {
      id: 'grams',
      serving_size: 100,
      serving_unit: 'g',
      calories: 70,
      protein: 2,
      carbs: 4,
      fat: 6,
    };
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Smoothie',
          servingSize: '100',
          servingUnit: 'g',
          calories: '70',
        }}
        unitSelector={{
          variants: [variant],
          selectedSelection: { kind: 'existing', variant },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );
    act(() =>
      mockFoodUnitSelectorSheet.mock.lastCall[0].onCreateUnit('My bottle')
    );
    act(() => {
      fireEvent.press(screen.getByText('Skip'));
    });
    fireEvent.press(screen.getByText('Add Food'));

    expect(alert).not.toHaveBeenCalled();
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ servingSize: '1', servingUnit: 'My bottle' })
    );
    alert.mockRestore();
  });
});

describe('FoodForm Nutri-Score category', () => {
  const CATEGORY_TITLE = 'Nutri-Score category';

  const categoryPicker = () =>
    mockBottomSheetPicker.mock.calls
      .filter(([props]) => props.title === CATEGORY_TITLE)
      .at(-1)?.[0];

  beforeEach(() => {
    mockBottomSheetPicker.mockClear();
    mockNutriScoreOn = true;
  });

  it('keeps an unset category unset until one is picked', () => {
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        initialValues={{ name: 'Soup' }}
        onSubmit={onSubmit}
        showNotes
      />
    );

    expect(categoryPicker().value).toBe('');
    expect(categoryPicker().options[0]).toEqual({
      value: '',
      label: 'Not set',
    });
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit.mock.calls.at(-1)![0].nutriScoreCategory).toBe('');

    act(() => categoryPicker().onSelect('beverage'));
    act(() => categoryPicker().onSelect(''));
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit.mock.calls.at(-1)![0].nutriScoreCategory).toBe('');
  });

  it('hides the category while the Nutri-Score feature is off', () => {
    mockNutriScoreOn = false;

    const screen = render(
      <FoodForm
        initialValues={{ name: 'Soup' }}
        onSubmit={jest.fn()}
        showNotes
      />
    );

    expect(categoryPicker()).toBeUndefined();
    expect(screen.queryByText(CATEGORY_TITLE)).toBeNull();
  });
});
