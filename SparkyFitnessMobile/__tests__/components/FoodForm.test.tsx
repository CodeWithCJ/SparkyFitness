import React from 'react';
import { Alert, Dimensions } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import FoodForm, { type FoodFormProps } from '../../src/components/FoodForm';
import { requestAiUnitConversion } from '../../src/services/api/aiConversionApi';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import type { FoodUnitVariant } from '../../src/types/foodUnitVariants';

const mockBottomSheetPicker = jest.fn();
const mockFoodUnitSelectorSheet = jest.fn();
let mockUnitSelectionPayload: any;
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
    customNutrients: [],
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

  it('reports serving-size auto-scale ratios from precise serving sizes', async () => {
    const onServingChange = jest.fn();
    mockBottomSheetPicker.mockClear();
    const screen = render(
      <FoodForm
        showAutoScaleNutrition
        initialAutoScaleNutritionEnabled
        convertServingSizeOnUnitChange
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '100',
          protein: '1',
          carbs: '8',
          fat: '2',
        }}
        onServingChange={onServingChange}
        onSubmit={jest.fn()}
      />
    );

    const unitPicker = mockBottomSheetPicker.mock.calls
      .filter(([props]) => props.title === 'Select Unit')
      .at(-1);
    act(() => unitPicker![0].onSelect('oz'));
    await waitFor(() => expect(screen.getByDisplayValue('3.5')).toBeTruthy());
    onServingChange.mockClear();
    fireEvent.changeText(screen.getByDisplayValue('3.5'), '5');

    const reported = onServingChange.mock.calls.find(
      ([size, , ratio]) => size === '5' && ratio != null
    );
    expect(reported?.[2]).toBeCloseTo(5 / (100 / 28.3495), 6);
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

  describe('AI unit conversion and added sugars', () => {
    const renderAiConversion = (
      anchorAddedSugars: number | null,
      onSubmit: jest.Mock = jest.fn()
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
        added_sugars: anchorAddedSugars,
      };
      (requestAiUnitConversion as jest.Mock).mockResolvedValue({
        estimatedAmount: 240,
        confidence: 'medium',
      });

      const screen = render(
        <FoodForm
          showAutoScaleNutrition
          initialAutoScaleNutritionEnabled
          initialValues={{
            name: 'Oats',
            servingSize: '100',
            servingUnit: 'g',
            calories: '100',
            protein: '0',
            carbs: '0',
            fat: '0',
          }}
          unitSelector={{
            variants: [anchor],
            selectedSelection: { kind: 'existing', variant: anchor },
            onUnitSelectionChange: jest.fn(),
          }}
          onSubmit={onSubmit}
        />
      );
      fireEvent.press(screen.getByText('Show more nutrients ▾'));
      // Added Sugars is the last numeric input; the selected variant seeds it.
      const numericInputs = screen.getAllByPlaceholderText('0');
      fireEvent.changeText(numericInputs[numericInputs.length - 1], '7');
      return screen;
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

    it('clears added sugars when the trusted anchor does not know them', async () => {
      const screen = renderAiConversion(null);
      expect(screen.getByDisplayValue('7')).toBeTruthy();

      await convertWithAi(screen);

      await waitFor(() => {
        expect(screen.getByDisplayValue('240')).toBeTruthy();
        expect(screen.queryByDisplayValue('7')).toBeNull();
      });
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
      expect(screen.getByDisplayValue('0.12')).toBeTruthy();
      expect(screen.getByDisplayValue('0.05')).toBeTruthy();
    });

    fireEvent.changeText(screen.getByDisplayValue('100'), '200');

    expect(screen.getByDisplayValue('0.24')).toBeTruthy();
    expect(screen.getByDisplayValue('0.1')).toBeTruthy();
    expect(screen.getByDisplayValue('0.16')).toBeTruthy();
    expect(screen.getByDisplayValue('0.04')).toBeTruthy();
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

  it('does not submit a previous added sugars value when the selected variant has none', () => {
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
      added_sugars: 7.25,
    };
    const unknown: FoodUnitVariant = {
      ...known,
      id: 'variant-oz',
      serving_size: 1,
      serving_unit: 'oz',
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
      expect.objectContaining({ addedSugars: '' })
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

describe('FoodForm carbohydrate display basis', () => {
  afterEach(() => {
    mockUserPreferences = undefined;
  });

  it('shows a selected saved variant in the active display basis and submits it', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const variantA: FoodUnitVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 30,
      fat: 4,
      dietary_fiber: 5,
    };
    const variantB: FoodUnitVariant = {
      ...variantA,
      id: 'variant-2',
      calories: 200,
      carbs: 60,
      dietary_fiber: 10,
    };
    const initialValues = {
      name: 'Greek Yogurt',
      servingSize: '100',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '25',
      fat: '4',
      fiber: '5',
    };
    const screen = render(
      <FoodForm
        initialValues={initialValues}
        unitSelector={{
          variants: [variantA, variantB],
          selectedSelection: { kind: 'existing', variant: variantA },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue('25')).toBeTruthy());

    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        unitSelector={{
          variants: [variantA, variantB],
          selectedSelection: { kind: 'existing', variant: variantB },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue('50')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '50', fiber: '10' })
    );
  });

  it('shows a compatible converted draft in the active display basis and submits it', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 1,
        serving_unit: 'kg',
        calories: 12,
        protein: 1,
        carbs: 3,
        fat: 0.4,
        dietary_fiber: 0.5,
      },
    };
    const onSubmit = jest.fn();
    const onUnitSelectionChange = jest.fn((selection) => selection);
    const variant: FoodUnitVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 30,
      fat: 4,
      dietary_fiber: 5,
    };
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Greek Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '120',
          protein: '10',
          carbs: '25',
          fat: '4',
          fiber: '5',
        }}
        unitSelector={{
          variants: [variant],
          selectedSelection: { kind: 'existing', variant },
          onUnitSelectionChange,
        }}
        onSubmit={onSubmit}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue('25')).toBeTruthy());
    fireEvent.press(screen.getByText('Use Converted Unit'));

    await waitFor(() => expect(screen.getByDisplayValue('250')).toBeTruthy());
    // The parent keeps the donor in total carbs so a later conversion does not
    // subtract fiber a second time.
    expect(onUnitSelectionChange).toHaveBeenCalledWith({
      kind: 'draft',
      variant: expect.objectContaining({
        serving_size: 1,
        serving_unit: 'kg',
        carbs: 3,
        dietary_fiber: 0.5,
      }),
    });
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '250', fiber: '50' })
    );
  });

  it('reports a retained total when clamped net carbs submit', () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '10',
          protein: '1',
          carbs: '0',
          fat: '2',
          fiber: '5',
        }}
        initialRetainedTotalCarbs={3}
        onSubmit={onSubmit}
      />
    );

    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '0', fiber: '5' }),
      { retainedTotalCarbs: 3 }
    );
  });

  it('uses a clamped retained total for typed-unit references and submission', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const onUnitSelectionChange = jest.fn();
    mockFoodUnitSelectorSheet.mockClear();
    const variant: FoodUnitVariant = {
      id: 'grams',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 10,
      protein: 1,
      carbs: 3,
      fat: 2,
      dietary_fiber: 5,
    };
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '10',
          protein: '1',
          carbs: '0',
          fat: '2',
          fiber: '5',
        }}
        unitSelector={{
          variants: [variant],
          selectedSelection: { kind: 'existing', variant },
          onUnitSelectionChange,
        }}
        onSubmit={onSubmit}
      />
    );
    await waitFor(() => expect(screen.getByDisplayValue('0')).toBeTruthy());

    act(() =>
      mockFoodUnitSelectorSheet.mock.lastCall[0].onCreateUnit('My bottle')
    );
    expect(screen.getByText('How much is 1 My bottle?')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Portion amount'), '100');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(onUnitSelectionChange).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'draft',
          variant: expect.objectContaining({ carbs: 3, dietary_fiber: 5 }),
        })
      )
    );
    await waitFor(() =>
      expect(screen.queryByText('How much is 1 My bottle?')).toBeNull()
    );

    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '0', fiber: '5' }),
      { retainedTotalCarbs: 3 }
    );
  });

  it('normalizes a label scan into the net display basis for display and submission', () => {
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Yogurt',
      servingSize: '170',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '20',
      fat: '4',
      fiber: '5',
    };
    const renderWith = (nutritionLabelScan: {
      result: Record<string, number>;
      nonce: number;
    }) => (
      <FoodForm
        initialValues={initialValues}
        carbDisplayBasis="excluding_fiber"
        nutritionLabelScan={nutritionLabelScan}
        onSubmit={onSubmit}
      />
    );
    const screen = render(
      renderWith({
        result: { carbs: 30.125, fiber: 5, serving_size: 100 },
        nonce: 1,
      })
    );
    expect(screen.getByDisplayValue('25.1')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '25.125', fiber: '5' })
    );

    screen.rerender(
      renderWith({
        result: { carbs: 30, serving_size: 100 },
        nonce: 2,
      })
    );
    expect(screen.getByDisplayValue('25')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '25', fiber: '5' })
    );
  });

  it('restores a total below fiber after a clamped net round trip', async () => {
    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Bran',
      servingSize: '100',
      servingUnit: 'g',
      calories: '10',
      protein: '1',
      carbs: '3',
      fat: '2',
      fiber: '5',
    };
    const renderForm = () => (
      <FoodForm initialValues={initialValues} onSubmit={onSubmit} />
    );
    const screen = render(renderForm());

    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('0')).toBeTruthy());

    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '3', fiber: '5' })
    );
  });

  it('restores a total below fiber after selecting that variant under net carbs', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const variantA: FoodUnitVariant = {
      id: 'variant-a',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      protein: 1,
      carbs: 20,
      fat: 2,
      dietary_fiber: 5,
    };
    const variantB: FoodUnitVariant = {
      ...variantA,
      id: 'variant-b',
      carbs: 3,
    };
    const variants = [variantA, variantB];
    const renderWith = (selected: FoodUnitVariant) => (
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '100',
          protein: '1',
          carbs: '15',
          fat: '2',
          fiber: '5',
        }}
        unitSelector={{
          variants,
          selectedSelection: { kind: 'existing', variant: selected },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );
    const screen = render(renderWith(variantA));
    await waitFor(() => expect(screen.getByDisplayValue('15')).toBeTruthy());

    screen.rerender(renderWith(variantB));
    await waitFor(() => expect(screen.getByDisplayValue('0')).toBeTruthy());

    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    screen.rerender(renderWith(variantB));
    await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '3', fiber: '5' })
    );
  });

  it('keeps the retained total when another field changes while net carbs are clamped', async () => {
    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const renderForm = () => (
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '10',
          protein: '1',
          carbs: '3',
          fat: '2',
          fiber: '5',
        }}
        onSubmit={onSubmit}
      />
    );
    const screen = render(renderForm());

    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('0')).toBeTruthy());
    fireEvent.changeText(screen.getByDisplayValue('Bran'), 'Bran flakes');

    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'Bran flakes', carbs: '3', fiber: '5' })
    );
  });

  it('converts a compatible draft clamped by fiber and restores its total', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    mockUnitSelectionPayload = {
      kind: 'draft',
      variant: {
        serving_size: 100,
        serving_unit: 'kg',
        calories: 10,
        protein: 1,
        carbs: 3,
        fat: 1,
        dietary_fiber: 5,
      },
    };
    const onSubmit = jest.fn();
    const variant: FoodUnitVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      protein: 1,
      carbs: 30,
      fat: 2,
      dietary_fiber: 5,
    };
    const renderWith = () => (
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '100',
          protein: '1',
          carbs: '25',
          fat: '2',
          fiber: '5',
        }}
        unitSelector={{
          variants: [variant],
          selectedSelection: { kind: 'existing', variant },
          onUnitSelectionChange: jest.fn(),
        }}
        onSubmit={onSubmit}
      />
    );
    const screen = render(renderWith());
    await waitFor(() => expect(screen.getByDisplayValue('25')).toBeTruthy());
    fireEvent.press(screen.getByText('Use Converted Unit'));
    await waitFor(() => expect(screen.getByDisplayValue('0')).toBeTruthy());

    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    screen.rerender(renderWith());
    await waitFor(() => expect(screen.getByDisplayValue('3')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '3', fiber: '5' })
    );
  });

  it('saves a typed unit with unrounded total carbs and shows net carbs', async () => {
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    mockBottomSheetPicker.mockClear();
    const screen = render(
      <FoodForm
        initialValues={{
          name: 'Bran',
          servingSize: '100',
          servingUnit: 'g',
          calories: '10',
          protein: '1',
          carbs: '20.125',
          fat: '2',
          fiber: '5',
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
    act(() => picker().onSelect(option.value));
    expect(screen.getByText('How much is 1 My bottle?')).toBeTruthy();
    fireEvent.changeText(screen.getByLabelText('Portion amount'), '250');
    fireEvent.press(screen.getByText('Save'));
    await waitFor(() =>
      expect(screen.queryByText('How much is 1 My bottle?')).toBeNull()
    );

    fireEvent.press(screen.getByText('Add Food'));
    const submitted = onSubmit.mock.calls.at(-1)?.[0];
    expect(Number(submitted.carbs)).toBeCloseTo(50.3125, 4);
    expect(Number(submitted.fiber)).toBeCloseTo(12.5, 4);
  });

  it('keeps unrounded carbohydrates across a basis round trip', async () => {
    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Yogurt',
      servingSize: '100',
      servingUnit: 'g',
      calories: '100',
      protein: '1',
      carbs: '20.125',
      fat: '2',
      fiber: '5',
    };
    const renderForm = () => (
      <FoodForm initialValues={initialValues} onSubmit={onSubmit} />
    );
    const screen = render(renderForm());

    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('15.1')).toBeTruthy());

    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    await waitFor(() => expect(screen.getByDisplayValue('20.1')).toBeTruthy());
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '20.125' })
    );
  });

  it('keeps total carbohydrates when the caller fixes the total basis', async () => {
    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const initialValues = {
      name: 'Photo estimate',
      servingSize: '100',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '30',
      fat: '4',
      fiber: '5',
    };
    const renderForm = () => (
      <FoodForm
        initialValues={initialValues}
        carbDisplayBasis="total"
        onSubmit={onSubmit}
      />
    );
    const screen = render(renderForm());

    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    screen.rerender(renderForm());
    expect(screen.getByDisplayValue('30')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ carbs: '30', fiber: '5' })
    );
  });

  it('preserves draft edits and converts only carbs when the display basis changes', async () => {
    mockUserPreferences = {
      carb_display_basis: 'total',
      show_net_carbs: false,
    };
    const onSubmit = jest.fn();
    const variant: FoodUnitVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 120,
      protein: 10,
      carbs: 30,
      fat: 4,
      dietary_fiber: 5,
    };
    const initialValues = {
      name: 'Greek Yogurt',
      servingSize: '100',
      servingUnit: 'g',
      calories: '120',
      protein: '10',
      carbs: '30',
      fat: '4',
      fiber: '5',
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

    fireEvent.changeText(screen.getByDisplayValue('120'), '200');
    mockUserPreferences = {
      carb_display_basis: 'excluding_fiber',
      show_net_carbs: false,
    };
    screen.rerender(
      <FoodForm
        initialValues={initialValues}
        unitSelector={unitSelector}
        onSubmit={onSubmit}
      />
    );

    await waitFor(() => expect(screen.getByDisplayValue('25')).toBeTruthy());
    expect(screen.getByDisplayValue('200')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(onSubmit).toHaveBeenLastCalledWith(
      expect.objectContaining({ calories: '200', carbs: '25', fiber: '5' })
    );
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
