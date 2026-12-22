import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { pressAction } from './helpers/nativeHeaderTestUtils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import FoodEntryViewScreen from '../../src/screens/FoodEntryViewScreen';
import { useMealTypes, usePreferences } from '../../src/hooks';
import {
  useCreateFoodVariant,
  useFoodVariants,
} from '../../src/hooks/useFoodVariants';
import { useDeleteFoodEntry } from '../../src/hooks/useDeleteFoodEntry';
import { useUpdateFoodEntry } from '../../src/hooks/useUpdateFoodEntry';
import { useProfile } from '../../src/hooks/useProfile';

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  setParams: jest.fn(),
  replace: jest.fn(),
} as any;

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useNutrientDisplayPreferences: jest.fn(() => ({
    preferences: [],
    refetch: jest.fn(),
  })),
  useMealTypes: jest.fn(),
  usePreferences: jest.fn(() => ({
    preferences: undefined,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useServerConnection: jest.fn(() => ({ isConnected: true, isLoading: false })),
  useCustomNutrients: jest.fn(() => ({
    customNutrients: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useSetFoodEntryImages: jest.fn(() => ({
    setImages: jest.fn(),
    setImagesAsync: jest.fn().mockResolvedValue(undefined),
    isPending: false,
  })),
  useClearFoodEntryImage: jest.fn(() => ({
    clearImage: jest.fn(),
    isPending: false,
  })),
}));

jest.mock('../../src/hooks/useFoodVariants', () => ({
  useFoodVariants: jest.fn(),
  useCreateFoodVariant: jest.fn(),
}));

jest.mock('../../src/hooks/useFoods', () => ({
  useFood: jest.fn(() => ({
    food: { id: 'food-1', user_id: 'user-1' },
    isLoading: false,
  })),
}));

jest.mock('../../src/hooks/useCopyFoodEntry', () => ({
  useCopyFoodEntry: () => ({ copyFood: jest.fn(), isPending: false }),
}));

// The copy sheet has its own tests; here it only needs to mount.
jest.mock('../../src/components/CopyMealSheet', () => {
  const { forwardRef } = require('react');
  return { __esModule: true, default: forwardRef(() => null) };
});

jest.mock('../../src/hooks/useDeleteFoodEntry', () => ({
  useDeleteFoodEntry: jest.fn(),
}));

jest.mock('../../src/hooks/useUpdateFoodEntry', () => ({
  useUpdateFoodEntry: jest.fn(),
}));

jest.mock('../../src/hooks/useProfile', () => ({
  useProfile: jest.fn(),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('../../src/components/MacroCompositionRing', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: () => <View testID="macro-composition-ring" />,
  };
});

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

jest.mock('../../src/components/FadeView', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: ({ children }: any) => <>{children}</>,
  };
});

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/components/ui/Button', () => {
  const React = require('react');
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ children, onPress, disabled }: any) => (
      <Pressable onPress={disabled ? undefined : onPress}>
        {typeof children === 'string' ? <Text>{children}</Text> : children}
      </Pressable>
    ),
  };
});

jest.mock('../../src/components/StepperInput', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  return {
    __esModule: true,
    default: ({ value, onChangeText, onBlur }: any) => (
      <TextInput
        testID="quantity-input"
        value={value}
        onChangeText={onChangeText}
        onBlur={onBlur}
      />
    ),
  };
});

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      options,
      value,
      onSelect,
      renderTrigger,
      createOption,
    }: {
      options: { label: string; value: string }[];
      value: string;
      onSelect: (value: string) => void;
      renderTrigger?: (props: {
        onPress: () => void;
        selectedOption: { label: string; value: string } | undefined;
      }) => React.ReactNode;
      createOption?: (query: string) => { label: string } | null;
    }) => (
      <View>
        {createOption ? <Text>{createOption('Spoon')?.label}</Text> : null}
        {renderTrigger?.({
          onPress: () => {},
          selectedOption: options.find((option) => option.value === value),
        })}
        {options.map((option) => (
          <Pressable key={option.value} onPress={() => onSelect(option.value)}>
            <Text>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

jest.mock('../../src/components/FoodUnitSelectorSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ renderTrigger }: any) => (
      <View>{renderTrigger?.({ onPress: () => {} })}</View>
    ),
  };
});

jest.mock('../../src/components/CalendarSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockCalendarSheet = React.forwardRef((_props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({ present: jest.fn() }));
    return <View testID="calendar-sheet" />;
  });
  MockCalendarSheet.displayName = 'MockCalendarSheet';
  return {
    __esModule: true,
    default: MockCalendarSheet,
  };
});

jest.mock('../../src/components/TimeSheet', () => {
  const React = require('react');
  const { View } = require('react-native');
  const MockTimeSheet = React.forwardRef((_props: any, ref: any) => {
    React.useImperativeHandle(ref, () => ({ present: jest.fn() }));
    return <View testID="time-sheet" />;
  });
  MockTimeSheet.displayName = 'MockTimeSheet';
  return {
    __esModule: true,
    default: MockTimeSheet,
  };
});

const mockUseMealTypes = useMealTypes as jest.MockedFunction<
  typeof useMealTypes
>;
const mockUseFoodVariants = useFoodVariants as jest.MockedFunction<
  typeof useFoodVariants
>;
const mockUseCreateFoodVariant = useCreateFoodVariant as jest.MockedFunction<
  typeof useCreateFoodVariant
>;
const mockUseDeleteFoodEntry = useDeleteFoodEntry as jest.MockedFunction<
  typeof useDeleteFoodEntry
>;
const mockUseUpdateFoodEntry = useUpdateFoodEntry as jest.MockedFunction<
  typeof useUpdateFoodEntry
>;
const mockUseProfile = useProfile as jest.MockedFunction<typeof useProfile>;
const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

describe('FoodEntryViewScreen', () => {
  const navigation = mockNavigation;

  const mockCreateVariant = jest.fn();
  const mockUpdateEntry = jest.fn();

  const baseEntry = {
    id: 'entry-1',
    food_id: 'food-1',
    variant_id: 'variant-1',
    user_id: 'user-1',
    meal_type: 'breakfast',
    meal_type_id: 'meal-1',
    quantity: 1,
    unit: 'cup',
    food_name: 'Greek Yogurt',
    brand_name: 'Sparky',
    entry_date: '2026-05-07',
    serving_size: 1,
    calories: 100,
    protein: 15,
    carbs: 6,
    fat: 0,
  };

  const renderScreen = (params?: Record<string, unknown>) =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodEntryViewScreen
          navigation={navigation}
          route={
            {
              key: 'FoodEntryView-key',
              name: 'FoodEntryView',
              params: { entry: baseEntry, ...params },
            } as any
          }
        />
      </SafeAreaProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockUsePreferences.mockReturnValue({
      preferences: undefined,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    mockUseMealTypes.mockReturnValue({
      mealTypes: [
        { id: 'meal-1', name: 'breakfast', is_visible: true, sort_order: 1 },
      ] as any,
      defaultMealTypeId: 'meal-1',
      isLoading: false,
      isError: false,
    });
    mockUseFoodVariants.mockReturnValue({
      variants: [
        {
          id: 'variant-1',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'cup',
          calories: 100,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
      ] as any,
      isLoading: false,
      isError: false,
    });
    mockUseCreateFoodVariant.mockReturnValue({
      createVariant: mockCreateVariant,
      isPending: false,
    });
    mockUseDeleteFoodEntry.mockReturnValue({
      confirmAndDelete: jest.fn(),
      isPending: false,
      invalidateCache: jest.fn(),
    });
    mockUseUpdateFoodEntry.mockReturnValue({
      updateEntry: mockUpdateEntry,
      isPending: false,
      invalidateCache: jest.fn(),
    });
    mockUseProfile.mockReturnValue({
      profile: { id: 'user-1' } as any,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
  });

  it('redirects to EditLoggedMeal when the entry has food_entry_meal_id', () => {
    renderScreen({ entry: { ...baseEntry, food_entry_meal_id: 'fem-99' } });
    expect(navigation.replace).toHaveBeenCalledWith('EditLoggedMeal', {
      foodEntryMealId: 'fem-99',
    });
  });

  it('shows gram macros to one decimal place, like the web (#2728)', () => {
    const screen = renderScreen({
      entry: { ...baseEntry, protein: 12.34, carbs: 6.56, fat: 0.5 },
    });
    expect(screen.getByText('12.3g')).toBeTruthy();
    expect(screen.getByText('6.6g')).toBeTruthy();
    expect(screen.getByText('0.5g')).toBeTruthy();
  });

  it('does not redirect for a standalone food entry', () => {
    renderScreen();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('renders verified badge for verified diary entries', () => {
    const screen = renderScreen({
      entry: { ...baseEntry, provider_verified: true },
    });

    expect(screen.getByText('Greek Yogurt')).toBeTruthy();
    expect(screen.getByTestId('verified-badge')).toBeTruthy();
  });

  it('offers every saved unit when editing a grouped local entry', () => {
    mockUseFoodVariants.mockReturnValue({
      variants: [
        {
          id: 'variant-portion',
          food_id: 'food-1',
          is_default: true,
          serving_size: 1,
          serving_unit: 'portion',
          serving_description: 'portion (150 g)',
          calories: 183,
          protein: 4,
          carbs: 40,
          fat: 0,
        },
        {
          id: 'variant-reference',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          serving_description: '100 g',
          calories: 122,
          protein: 2.7,
          carbs: 27,
          fat: 0,
        },
        {
          id: 'variant-portion-grams',
          food_id: 'food-1',
          serving_size: 150,
          serving_unit: 'g',
          serving_description: '150 g',
          calories: 183,
          protein: 4,
          carbs: 40,
          fat: 0,
        },
      ] as any,
      isLoading: false,
      isError: false,
    });

    const screen = renderScreen({
      entry: {
        ...baseEntry,
        variant_id: 'variant-reference',
        quantity: 100,
        unit: 'g',
        serving_size: 100,
        calories: 122,
        protein: 2.7,
        carbs: 27,
      },
    });

    pressAction(screen, navigation, 'Edit');

    expect(screen.getByText('1 portion (150 g) (183 cal)')).toBeTruthy();
    expect(screen.getByText('100 g (122 cal)')).toBeTruthy();
    expect(screen.getByText('150 g (183 cal)')).toBeTruthy();
  });

  it('applies the unit returned from adjust nutrition and saves against that variant', async () => {
    const screen = renderScreen({
      adjustedValues: {
        name: 'Greek Yogurt',
        brand: 'Sparky',
        servingSize: '1',
        servingUnit: 'oz',
        calories: '120',
        protein: '10',
        carbs: '8',
        fat: '4',
        fiber: '',
        saturatedFat: '',
        sodium: '',
        sugars: '',
        transFat: '',
        potassium: '',
        calcium: '',
        iron: '',
        cholesterol: '',
        vitaminA: '',
        vitaminC: '',
      },
      adjustedUnitSelection: {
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
      },
    });

    await waitFor(() => {
      expect(navigation.setParams).toHaveBeenCalledWith({
        adjustedValues: undefined,
        adjustedUnitSelection: undefined,
      });
    });

    expect(screen.getByText('1 serving · 1 cup per serving')).toBeTruthy();

    pressAction(screen, navigation, 'Edit');
    pressAction(screen, navigation, 'Done');

    expect(mockUpdateEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        variant_id: 'variant-oz',
        unit: 'oz',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
      }),
      // What the new serving reads like while the change waits on the phone.
      expect.objectContaining({ serving_unit: 'oz', calories: 120 })
    );
    expect(screen.queryByText('Create Draft Unit')).toBeNull();
  });

  describe('Weighed it cooked (#3534)', () => {
    const riceVariants = {
      variants: [
        {
          id: 'variant-1',
          food_id: 'food-1',
          is_default: true,
          serving_size: 100,
          serving_unit: 'g',
          serving_description: '100 g',
          calories: 360,
          protein: 7,
          carbs: 79,
          fat: 1,
        },
      ] as any,
      isLoading: false,
      isError: false,
    };
    const cookedRice = {
      ...baseEntry,
      food_name: 'Rice',
      quantity: 120,
      unit: 'g',
      serving_size: 100,
      calories: 360,
      cooked_quantity: 300,
    };

    it('reopens with the yield and sends the new raw and cooked quantity', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({ entry: cookedRice });
      pressAction(screen, navigation, 'Edit');

      expect(screen.getByLabelText('Weighed it cooked').props.value).toBe(true);
      expect(
        screen.getByText('Same batch as this entry: 120 g raw → 300 g cooked')
      ).toBeTruthy();
      fireEvent.changeText(screen.getByLabelText('You ate (cooked, g)'), '200');
      expect(screen.getByTestId('quantity-input').props.value).toBe('80');

      pressAction(screen, navigation, 'Done');
      expect(mockUpdateEntry).toHaveBeenCalledWith(
        expect.objectContaining({ quantity: 80, cooked_quantity: 200 })
      );
    });

    it('clears the cooked weight when the switch is turned off', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({ entry: cookedRice });
      pressAction(screen, navigation, 'Edit');
      fireEvent(
        screen.getByLabelText('Weighed it cooked'),
        'valueChange',
        false
      );
      pressAction(screen, navigation, 'Done');
      expect(mockUpdateEntry).toHaveBeenCalledWith({ cooked_quantity: null });
    });

    it('sends the cooked weight with a quantity change so the server keeps it in step', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({
        entry: { ...cookedRice, cooked_quantity: null },
      });
      pressAction(screen, navigation, 'Edit');
      fireEvent.changeText(screen.getByTestId('quantity-input'), '150');
      pressAction(screen, navigation, 'Done');
      expect(mockUpdateEntry).toHaveBeenCalledWith({
        quantity: 150,
        cooked_quantity: null,
      });
    });
    it('keeps the calculated raw quantity when nutrition is adjusted while editing', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({ entry: cookedRice });
      pressAction(screen, navigation, 'Edit');
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      // Back from Adjust nutrition with a different serving size.
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryViewScreen
            navigation={navigation}
            route={
              {
                key: 'FoodEntryView-key',
                name: 'FoodEntryView',
                params: {
                  entry: cookedRice,
                  adjustedValues: {
                    name: 'Rice',
                    brand: '',
                    servingSize: '200',
                    servingUnit: 'g',
                    calories: '720',
                    protein: '14',
                    carbs: '158',
                    fat: '2',
                    fiber: '',
                    saturatedFat: '',
                    sodium: '',
                    sugars: '',
                    transFat: '',
                    potassium: '',
                    calcium: '',
                    iron: '',
                    cholesterol: '',
                    vitaminA: '',
                    vitaminC: '',
                  },
                },
              } as any
            }
          />
        </SafeAreaProvider>
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      pressAction(screen, navigation, 'Done');
      const payload = mockUpdateEntry.mock.calls[0][0];
      expect(payload.serving_size).toBe(200);
      expect(payload).not.toHaveProperty('quantity');
    });

    it('drops the calculated quantity when nutrition comes back in another unit', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({ entry: cookedRice });
      pressAction(screen, navigation, 'Edit');
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      // Back from Adjust nutrition with a different serving size.
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryViewScreen
            navigation={navigation}
            route={
              {
                key: 'FoodEntryView-key',
                name: 'FoodEntryView',
                params: {
                  entry: cookedRice,
                  adjustedValues: {
                    name: 'Rice',
                    brand: '',
                    servingSize: '0.5',
                    servingUnit: 'kg',
                    calories: '1800',
                    protein: '14',
                    carbs: '158',
                    fat: '2',
                    fiber: '',
                    saturatedFat: '',
                    sodium: '',
                    sugars: '',
                    transFat: '',
                    potassium: '',
                    calcium: '',
                    iron: '',
                    cholesterol: '',
                    vitaminA: '',
                    vitaminC: '',
                  },
                },
              } as any
            }
          />
        </SafeAreaProvider>
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe('0.5');

      pressAction(screen, navigation, 'Done');
      const payload = mockUpdateEntry.mock.calls[0][0];
      expect(payload).toEqual(
        expect.objectContaining({
          quantity: 0.5,
          unit: 'kg',
          cooked_quantity: null,
        })
      );
    });

    it('drops the calculated quantity when only the unit changes', () => {
      mockUseFoodVariants.mockReturnValue(riceVariants as any);
      const screen = renderScreen({ entry: cookedRice });
      pressAction(screen, navigation, 'Edit');
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      // Back from Adjust nutrition with a different serving size.
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryViewScreen
            navigation={navigation}
            route={
              {
                key: 'FoodEntryView-key',
                name: 'FoodEntryView',
                params: {
                  entry: cookedRice,
                  adjustedValues: {
                    name: 'Rice',
                    brand: '',
                    servingSize: '100',
                    servingUnit: 'kg',
                    calories: '360000',
                    protein: '14',
                    carbs: '158',
                    fat: '2',
                    fiber: '',
                    saturatedFat: '',
                    sodium: '',
                    sugars: '',
                    transFat: '',
                    potassium: '',
                    calcium: '',
                    iron: '',
                    cholesterol: '',
                    vitaminA: '',
                    vitaminC: '',
                  },
                },
              } as any
            }
          />
        </SafeAreaProvider>
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe('100');

      pressAction(screen, navigation, 'Done');
      const payload = mockUpdateEntry.mock.calls[0][0];
      expect(payload).toEqual(
        expect.objectContaining({
          quantity: 100,
          unit: 'kg',
          cooked_quantity: null,
        })
      );
    });
  });

  it('converts returned net carbs back to total before saving an adjusted entry', async () => {
    const screen = renderScreen({
      adjustedCarbDisplayBasis: 'excluding_fiber',
      adjustedValues: {
        name: 'Greek Yogurt',
        brand: 'Sparky',
        servingSize: '1',
        servingUnit: 'cup',
        calories: '100',
        protein: '15',
        carbs: '15.1253',
        fat: '0',
        fiber: '5.0001',
        saturatedFat: '',
        sodium: '',
        sugars: '',
        transFat: '',
        potassium: '',
        calcium: '',
        iron: '',
        cholesterol: '',
        vitaminA: '',
        vitaminC: '',
      },
    });

    await waitFor(() => {
      expect(navigation.setParams).toHaveBeenCalledWith({
        adjustedValues: undefined,
        adjustedCarbDisplayBasis: undefined,
        adjustedUnitSelection: undefined,
        adjustedCustomNutrients: undefined,
      });
    });

    pressAction(screen, navigation, 'Edit');
    pressAction(screen, navigation, 'Done');

    const [payload, preview] = mockUpdateEntry.mock.calls.at(-1);
    expect(payload.carbs).toBeCloseTo(20.1254, 6);
    expect(payload.dietary_fiber).toBeCloseTo(5.0001, 6);
    expect(preview.carbs).toBeCloseTo(20.1254, 6);
  });

  it('uses the retained total for a clamped adjusted entry', async () => {
    const screen = renderScreen({
      adjustedCarbDisplayBasis: 'excluding_fiber',
      adjustedTotalCarbs: 3,
      adjustedValues: {
        name: 'Greek Yogurt',
        brand: 'Sparky',
        servingSize: '1',
        servingUnit: 'cup',
        calories: '100',
        protein: '15',
        carbs: '0',
        fat: '0',
        fiber: '5',
        saturatedFat: '',
        sodium: '',
        sugars: '',
        transFat: '',
        potassium: '',
        calcium: '',
        iron: '',
        cholesterol: '',
        vitaminA: '',
        vitaminC: '',
      },
    });

    await waitFor(() => {
      expect(navigation.setParams).toHaveBeenCalledWith(
        expect.objectContaining({ adjustedTotalCarbs: undefined })
      );
    });

    pressAction(screen, navigation, 'Edit');
    pressAction(screen, navigation, 'Done');

    const [payload, preview] = mockUpdateEntry.mock.calls.at(-1);
    expect(payload).toEqual(
      expect.objectContaining({ carbs: 3, dietary_fiber: 5 })
    );
    expect(preview).toEqual(
      expect.objectContaining({ carbs: 3, dietary_fiber: 5 })
    );
  });

  it('opens nutrition editing with net display carbs and a retained clamped total', () => {
    mockUsePreferences.mockReturnValue({
      preferences: {
        carb_display_basis: 'excluding_fiber',
        show_net_carbs: false,
      },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as never);
    const screen = renderScreen({
      entry: {
        ...baseEntry,
        food_id: null,
        variant_id: null,
        carbs: 30,
        dietary_fiber: 5,
      },
    });
    pressAction(screen, navigation, 'Edit');
    fireEvent.press(screen.getByLabelText('Opens nutrition editing'));
    expect(navigation.navigate).toHaveBeenLastCalledWith(
      'FoodForm',
      expect.objectContaining({
        initialValues: expect.objectContaining({ carbs: '25' }),
      })
    );

    navigation.navigate.mockClear();
    const clamped = renderScreen({
      entry: {
        ...baseEntry,
        food_id: null,
        variant_id: null,
        carbs: 3,
        dietary_fiber: 5,
      },
    });
    pressAction(clamped, navigation, 'Edit');
    fireEvent.press(clamped.getByLabelText('Opens nutrition editing'));
    expect(navigation.navigate).toHaveBeenLastCalledWith(
      'FoodForm',
      expect.objectContaining({
        initialRetainedTotalCarbs: 3,
        initialValues: expect.objectContaining({ carbs: '0' }),
      })
    );
  });

  it('offers a typed unit only on your own entry (#4161)', () => {
    const own = renderScreen();
    pressAction(own, navigation, 'Edit');
    expect(own.getByText('Use "Spoon"')).toBeTruthy();
    own.unmount();

    const other = renderScreen({ entry: { ...baseEntry, user_id: 'other' } });
    expect(other.queryByText('Use "Spoon"')).toBeNull();
  });
});
