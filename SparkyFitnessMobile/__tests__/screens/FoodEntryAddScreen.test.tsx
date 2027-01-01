import React, { type ComponentProps } from 'react';
import { testLiveDailyTotalsLayout } from './helpers/liveDailyTotalsLayoutTestUtils';
import {
  act,
  fireEvent,
  render,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions, Keyboard, Platform } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import {
  findHeaderItemByAccessibilityLabel,
  pressActionByAccessibilityLabel,
} from './helpers/nativeHeaderTestUtils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { mockWindowSize } from '../helpers/mockWindowSize';
import Toast from 'react-native-toast-message';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';
import { useEnergyUnit } from '../../src/hooks/useEnergyUnit';
import FoodEntryAddScreen from '../../src/screens/FoodEntryAddScreen';
import { FooterSaveBar } from '../../src/components/FormScreenChrome';
import { useMealTypes, useToggleFavorite } from '../../src/hooks';
import {
  useCreateFoodVariant,
  useFoodVariants,
} from '../../src/hooks/useFoodVariants';
import { useSaveFood } from '../../src/hooks/useSaveFood';
import { QueryClientProvider } from '@tanstack/react-query';
import * as foodsApi from '../../src/services/api/foodsApi';
import { useAddFoodEntry } from '../../src/hooks/useAddFoodEntry';
import { useAddFoodEntryMeal } from '../../src/hooks/useAddFoodEntryMeal';
import { setPendingMealIngredientSelection } from '../../src/services/mealBuilderSelection';
import { setPendingMealPlanSelection } from '../../src/services/mealPlanSelection';
import { consumePendingRecipeImportSelection } from '../../src/services/recipeImportSelection';
import { consumePendingContainerLinkSelection } from '../../src/services/waterContainerLinkSelection';
import { consumePendingActionTagSelection } from '../../src/services/actionTagSelection';
import { buildMealIngredientDraft } from '../../src/utils/mealBuilderDraft';
import type { BarcodeLookupContext } from '../../src/utils/barcodeFoods';
import {
  foodItemToFoodInfo,
  mealIngredientDraftToFoodInfo,
  mealToFoodInfo,
} from '../../src/types/foodInfo';
import type { FoodInfoItem } from '../../src/types/foodInfo';
import type { FoodItem } from '../../src/types/foods';
import type { MealFood } from '../../src/types/meals';
import type {
  RootStackParamList,
  RootStackScreenProps,
} from '../../src/types/navigation';
import { useDiaryDateStore } from '../../src/stores/diaryDateStore';

jest.mock('../../src/components/LiveDailyTotalsStrip', () =>
  require('./helpers/liveDailyTotalsLayoutTestUtils').mockLiveDailyTotalsStrip()
);

jest.mock('../../src/hooks/useRecipeImport', () => ({
  ...jest.requireActual('../../src/hooks/useRecipeImport'),
  useRecipeImportAccess: () => mockRecipeScope,
}));
let mockRecipeScope: string | null = 'owner-server';
let mockUseRealStepperInput = false;
const mockRecipeClient = new (jest.requireActual(
  '@tanstack/react-query'
).QueryClient)({ defaultOptions: { queries: { gcTime: Infinity } } });
const mockBarcodeSources = jest.fn();
jest.mock('../../src/components/BarcodeSources', () => ({
  __esModule: true,
  default: (props: {
    context: BarcodeLookupContext;
    onSelect: (item: FoodInfoItem, context: BarcodeLookupContext) => void;
  }) => {
    mockBarcodeSources(props);
    return null;
  },
}));

const mockPop = jest.fn((count: number) => ({
  type: 'POP',
  payload: { count },
}));
const mockPopToTop = jest.fn(() => ({ type: 'POP_TO_TOP' }));
const mockPopTo = jest.fn(
  (name: string, params?: object, options?: { merge?: boolean }) => ({
    type: 'POP_TO',
    payload: { name, params, merge: options?.merge },
  })
);

type FoodEntryNavigation = RootStackScreenProps<'FoodEntryAdd'>['navigation'];
type NavigationStateFixture = ReturnType<FoodEntryNavigation['getState']>;
// A full navigation state (not just routes), so the fixture matches the
// navigation contract the `satisfies` check cannot enforce on a partial mock.
const navStateFromRoutes = (names: string[]): NavigationStateFixture =>
  ({
    key: 'root',
    index: names.length - 1,
    routeNames: names,
    routes: names.map((name, i) => ({ name, key: `route-${i}` })),
    stale: false,
    type: 'stack',
  }) as NavigationStateFixture;
const mockNavigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  replace: jest.fn(),
  setParams: jest.fn(),
  dispatch: jest.fn(),
  setOptions: jest.fn(),
  isFocused: jest.fn(() => true),
  getState: jest.fn(() => navStateFromRoutes(['FoodEntryAdd'])),
  addListener: jest.fn<
    ReturnType<FoodEntryNavigation['addListener']>,
    Parameters<FoodEntryNavigation['addListener']>
  >(() => jest.fn()),
} satisfies Partial<jest.Mocked<FoodEntryNavigation>>;

const mockUseFocusEffect = jest.fn();

jest.mock('@react-navigation/native', () => {
  const actual = jest.requireActual('@react-navigation/native');
  return {
    ...actual,
    useNavigation: () => mockNavigation,
    useFocusEffect: (cb: () => void) => mockUseFocusEffect(cb),
    StackActions: {
      pop: (count: number) => mockPop(count),
      popToTop: () => mockPopToTop(),
      popTo: (name: string, params?: object, options?: { merge?: boolean }) =>
        mockPopTo(name, params, options),
    },
  };
});

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueryClient: () => mockRecipeClient,
  useQuery: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useNutrientDisplayPreferences: jest.fn(() => ({ preferences: [] })),
  useMealTypes: jest.fn(),
  usePreferences: jest.fn(() => ({
    preferences: undefined,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useServerConnection: jest.fn(() => ({ isConnected: true, isLoading: false })),
  useProfile: jest.fn(() => ({ profile: { id: 'owner' } })),
  useFavorites: jest.fn(() => ({
    favoriteFoods: [],
    favoriteMeals: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useToggleFavorite: jest.fn(() => ({
    toggleFavorite: jest.fn(),
    isPending: false,
  })),
}));

const mockUseLastCookedFoodEntry = jest.fn(() => ({ data: null }));
jest.mock('../../src/hooks/useLastCookedFoodEntry', () => ({
  useLastCookedFoodEntry: (...args: unknown[]) =>
    mockUseLastCookedFoodEntry(...args),
}));

// The account's "starting quantity" setting (#3929) and the amount last logged.
let mockQuantityMode = 'current';
jest.mock('../../src/hooks/useFoodLoggingPreferences', () => ({
  useFoodLoggingPreferences: () => ({
    quantityMode: mockQuantityMode,
    shareFoodsPublic: false,
    shareExercisesPublic: false,
  }),
}));
const mockUseLastLoggedPortion = jest.fn((..._args: unknown[]) => ({
  data: null as null | {
    quantity: number;
    unit: string;
    variant_id: string | null;
  },
}));
jest.mock('../../src/hooks/useLastLoggedPortion', () => ({
  useLastLoggedPortion: (...args: unknown[]) =>
    mockUseLastLoggedPortion(...args),
}));

jest.mock('../../src/hooks/useFoodVariants', () => ({
  useFoodVariants: jest.fn(),
  useCreateFoodVariant: jest.fn(),
}));

jest.mock('../../src/hooks/useSaveFood', () => ({
  useSaveFood: jest.fn(),
}));

jest.mock('../../src/hooks/useAddFoodEntry', () => ({
  useAddFoodEntry: jest.fn(),
}));

jest.mock('../../src/hooks/useAddFoodEntryMeal', () => ({
  useAddFoodEntryMeal: jest.fn(),
}));

jest.mock('../../src/services/mealBuilderSelection', () => ({
  setPendingMealIngredientSelection: jest.fn(),
  consumePendingMealIngredientSelection: jest.fn(),
}));

jest.mock('../../src/services/mealPlanSelection', () => ({
  ...jest.requireActual('../../src/services/mealPlanSelection'),
  setPendingMealPlanSelection: jest.fn(),
}));

jest.mock('../../src/components/FoodImagePicker', () => {
  const { Pressable, Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ onItemsChange }: any) => (
      <Pressable
        onPress={() =>
          onItemsChange([
            { kind: 'new', uri: 'file:///plate.jpg', id: 'new-1' },
          ])
        }
      >
        <Text>Pick test photo</Text>
      </Pressable>
    ),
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
    default: ({
      children,
      onPress,
      disabled,
      loading,
      accessibilityLabel,
    }: {
      children: React.ReactNode;
      onPress?: () => void;
      disabled?: boolean;
      loading?: boolean;
      accessibilityLabel?: string;
    }) => (
      <Pressable
        onPress={disabled || loading ? undefined : onPress}
        accessibilityLabel={accessibilityLabel}
      >
        {typeof children === 'string' ? <Text>{children}</Text> : children}
      </Pressable>
    ),
  };
});

jest.mock('../../src/components/StepperInput', () => {
  const React = require('react');
  const { TextInput } = require('react-native');
  const stepper = jest.requireActual<
    typeof import('../../src/components/StepperInput')
  >('../../src/components/StepperInput');
  const ActualStepperInput = stepper.default;
  return {
    __esModule: true,
    ...stepper,
    default: (
      props: ComponentProps<
        typeof import('../../src/components/StepperInput').default
      >
    ) =>
      mockUseRealStepperInput ? (
        <ActualStepperInput
          {...props}
          inputProps={{ ...props.inputProps, testID: 'quantity-input' }}
        />
      ) : (
        <TextInput
          testID="quantity-input"
          value={props.value}
          onChangeText={props.onChangeText}
          onBlur={props.onBlur}
        />
      ),
  };
});

interface MockPickerOption {
  label: string;
  value: string;
}
interface MockPickerProps {
  options?: MockPickerOption[];
  sections?: { options: MockPickerOption[] }[];
  value: string;
  onSelect: (value: string) => void;
  renderTrigger?: (props: {
    onPress: () => void;
    selectedOption: MockPickerOption | undefined;
  }) => React.ReactNode;
  createOption?: (query: string) => MockPickerOption | null;
}
// Text "typed" into a unit picker that offers to add units.
let mockTypedUnit = '';
jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      options: flatOptions,
      sections,
      value,
      onSelect,
      renderTrigger,
      createOption,
    }: MockPickerProps) => {
      const listed =
        flatOptions ?? sections?.flatMap((section) => section.options) ?? [];
      const typed = mockTypedUnit ? createOption?.(mockTypedUnit) : null;
      const options = typed ? [...listed, typed] : listed;
      return (
        <View>
          {renderTrigger?.({
            onPress: () => {},
            selectedOption: options.find((option) => option.value === value),
          })}
          {options.map((option) => (
            <Pressable
              key={option.value}
              onPress={() => onSelect(option.value)}
            >
              <Text>{option.label}</Text>
            </Pressable>
          ))}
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
    default: ({ variants, onSelect, renderTrigger }: any) => (
      <View>
        {renderTrigger?.({ onPress: () => {} })}
        {variants.map((variant: any, index: number) => (
          <Pressable
            key={variant.id ?? `variant-${index}`}
            onPress={() => onSelect({ kind: 'existing', variant })}
          >
            <Text>{`${variant.serving_size} ${variant.serving_unit} (${Math.round(variant.calories)} kcal)`}</Text>
          </Pressable>
        ))}
        <Pressable
          onPress={() =>
            onSelect({
              kind: 'draft',
              variant: {
                serving_size: 1,
                serving_unit: 'oz',
                calories: 120,
                protein: 10,
                carbs: 8,
                fat: 4,
              },
            })
          }
        >
          <Text>Create Draft Unit</Text>
        </Pressable>
      </View>
    ),
  };
});

jest.mock('../../src/components/FoodNutritionSummary', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <Text>{name}</Text>,
    FoodNutritionHeader: ({ name }: any) => <Text>{name}</Text>,
    FoodNutrientBreakdown: () => null,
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

jest.mock('../../src/utils/mealBuilderDraft', () => {
  const actual = jest.requireActual('../../src/utils/mealBuilderDraft');
  return {
    ...actual,
    buildMealIngredientDraft: jest.fn(actual.buildMealIngredientDraft),
    buildMealIngredientDraftFromSavedFood: jest.fn(
      actual.buildMealIngredientDraftFromSavedFood
    ),
  };
});

const { useQuery } = jest.requireMock('@tanstack/react-query') as {
  useQuery: jest.Mock;
};
const mockUseMealTypes = useMealTypes as jest.MockedFunction<
  typeof useMealTypes
>;
const mockUseToggleFavorite = useToggleFavorite as jest.MockedFunction<
  typeof useToggleFavorite
>;
const mockUseFoodVariants = useFoodVariants as jest.MockedFunction<
  typeof useFoodVariants
>;
const mockUseCreateFoodVariant = useCreateFoodVariant as jest.MockedFunction<
  typeof useCreateFoodVariant
>;
const mockUseSaveFood = useSaveFood as jest.MockedFunction<typeof useSaveFood>;
const mockUseAddFoodEntry = useAddFoodEntry as jest.MockedFunction<
  typeof useAddFoodEntry
>;
const mockUseAddFoodEntryMeal = useAddFoodEntryMeal as jest.MockedFunction<
  typeof useAddFoodEntryMeal
>;
const mockSetPendingMealIngredientSelection =
  setPendingMealIngredientSelection as jest.MockedFunction<
    typeof setPendingMealIngredientSelection
  >;
const mockSetPendingMealPlanSelection =
  setPendingMealPlanSelection as jest.MockedFunction<
    typeof setPendingMealPlanSelection
  >;
const mockBuildMealIngredientDraft =
  buildMealIngredientDraft as jest.MockedFunction<
    typeof buildMealIngredientDraft
  >;
const mockToast = Toast as unknown as { show: jest.Mock };

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

describe('FoodEntryAddScreen', () => {
  const navigation = mockNavigation as typeof mockNavigation &
    FoodEntryNavigation;

  const mockSaveFoodAsync = jest.fn();
  const mockAddEntry = jest.fn();
  const mockAddEntryAsync = jest.fn();
  const mockInvalidateCache = jest.fn();
  const mockAddMeal = jest.fn();
  const mockInvalidateMealCache = jest.fn();
  const mockCreateVariant = jest.fn();

  const baseLocalItem = {
    id: 'food-1',
    name: 'Greek Yogurt',
    brand: 'Sparky',
    servingSize: 1,
    servingUnit: 'cup',
    calories: 100,
    protein: 15,
    carbs: 6,
    fat: 0,
    variantId: 'variant-1',
    source: 'local' as const,
    originalItem: {
      id: 'food-1',
      name: 'Greek Yogurt',
    },
  };

  const baseExternalItem = {
    id: 'external-1',
    name: 'Protein Bar',
    brand: 'Remote Brand',
    servingSize: 1,
    servingUnit: 'bar',
    calories: 200,
    protein: 20,
    carbs: 22,
    fat: 7,
    source: 'external' as const,
    originalItem: {
      id: 'external-1',
      name: 'Protein Bar',
    },
  };

  const baseMealItem = {
    id: 'meal-1',
    name: 'Breakfast Meal',
    brand: null,
    servingSize: 1,
    servingUnit: 'serving',
    calories: 450,
    protein: 25,
    carbs: 40,
    fat: 18,
    source: 'meal' as const,
    originalItem: {
      id: 'meal-1',
      name: 'Breakfast Meal',
      foods: [],
    },
  };

  const renderScreen = (params: any) =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodEntryAddScreen
          navigation={navigation}
          route={
            {
              key: 'FoodEntryAdd-key',
              name: 'FoodEntryAdd',
              params,
            } as any
          }
        />
      </SafeAreaProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    mockTypedUnit = '';
    mockRecipeScope = 'owner-server';
    mockUseRealStepperInput = false;
    mockNavigation.isFocused.mockReturnValue(true);
    mockRecipeClient.clear();
    mockRecipeClient.setQueryData(['userProfile'], { id: 'owner' });
    useQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
    });
    mockUseMealTypes.mockReturnValue({
      mealTypes: [
        { id: 'meal-1', name: 'breakfast', is_visible: true, sort_order: 1 },
      ] as any,
      defaultMealTypeId: 'meal-1',
      isLoading: false,
      isError: false,
    });
    mockUseFoodVariants.mockImplementation((foodId, options) => ({
      variants:
        foodId === 'food-1' && options?.enabled !== false
          ? ([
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
            ] as any)
          : undefined,
      isLoading: false,
      isError: false,
    }));
    mockUseCreateFoodVariant.mockReturnValue({
      createVariant: mockCreateVariant,
      isPending: false,
    });
    mockUseSaveFood.mockReturnValue({
      saveFood: jest.fn(),
      saveFoodAsync: mockSaveFoodAsync,
      isPending: false,
      isSaved: false,
    });
    mockUseAddFoodEntry.mockImplementation((options) => ({
      addEntry: (input: any) => {
        mockAddEntry(input);
        options?.onSuccess?.({ entry_date: '2026-04-23' } as any);
      },
      addEntryAsync: async (input: any) => {
        mockAddEntryAsync(input);
        options?.onSuccess?.({ entry_date: '2026-04-23' } as any);
        return { id: 'entry-1' } as any;
      },
      isPending: false,
      invalidateCache: mockInvalidateCache,
    }));
    mockUseAddFoodEntryMeal.mockImplementation((options) => ({
      addMeal: (input: any) => {
        mockAddMeal(input);
        options?.onSuccess?.();
      },
      isPending: false,
      invalidateCache: mockInvalidateMealCache,
    }));
  });

  testLiveDailyTotalsLayout(
    () => renderScreen({ item: baseLocalItem }),
    KeyboardAwareScrollView,
    '-mx-4 -mt-4'
  );

  it('opens the exact missing-nutrition Mealie recipe as an ingredient meal without logging food', () => {
    const screen = renderScreen({
      item: {
        ...baseExternalItem,
        provider_type: 'mealie',
        provider_external_id: 'rice / beans',
        recipe_has_nutrition: false,
        recipeProviderId: 'personal-provider',
        recipeImportScope: 'owner-server',
      },
    });
    fireEvent.press(screen.getByText('Import ingredients as a meal'));
    expect(mockNavigation.navigate).toHaveBeenCalledWith('RecipeImport', {
      providerId: 'personal-provider',
      recipeSlug: 'rice / beans',
      scope: 'owner-server',
    });
    expect(mockAddEntry).not.toHaveBeenCalled();
    expect(mockAddMeal).not.toHaveBeenCalled();
  });

  it('does not offer the recipe handoff after the owner changes', () => {
    const screen = renderScreen({
      item: {
        ...baseExternalItem,
        provider_type: 'mealie',
        provider_external_id: 'rice',
        recipe_has_nutrition: false,
        recipeProviderId: 'personal-provider',
        recipeImportScope: 'previous-owner',
      },
    });
    expect(screen.queryByText('Import ingredients as a meal')).toBeNull();
  });
  it('logs an imported cooked batch as an ordinary 450g portion worth 600kcal', () => {
    const item = mealToFoodInfo({
      id: 'cooked-meal',
      user_id: 'owner',
      name: 'Cooked rice',
      description: null,
      is_public: false,
      serving_size: 450,
      serving_unit: 'g',
      total_servings: 4,
      created_at: '2026-11-04',
      updated_at: '2026-11-04',
      foods: [
        {
          id: 'ingredient',
          food_id: 'rice',
          variant_id: 'rice-variant',
          food_name: 'Dry rice',
          brand: null,
          quantity: 600,
          unit: 'g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 400,
          protein: 10,
          carbs: 80,
          fat: 2,
        },
      ],
    });
    expect(item.servingSize).toBe(450);
    expect(item.calories).toBe(600);
    const screen = renderScreen({ item });
    fireEvent.press(screen.getByText('Add Meal'));
    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'cooked-meal',
        quantity: 450,
        unit: 'g',
      })
    );
  });

  it('preserves the source mass through the actual recipe food picker', async () => {
    mockUseFoodVariants.mockReturnValue({
      variants: undefined,
      isLoading: false,
      isError: false,
    });
    const screen = renderScreen({
      item: { ...baseLocalItem, servingSize: 100, servingUnit: 'g' },
      pickerMode: 'meal-builder',
      recipeImportTarget: {
        draftKey: 'draft',
        ingredientId: 'rice',
        quantity: 0.6,
        unit: 'kg',
      },
    });
    expect(screen.getByDisplayValue('600')).toBeTruthy();
  });

  it('keeps the chosen recipe unit when its equivalents load late', () => {
    consumePendingRecipeImportSelection();
    mockUseFoodVariants.mockReturnValue({
      variants: undefined,
      isLoading: true,
      isError: false,
    });
    const params = {
      item: { ...baseLocalItem, servingSize: 1, servingUnit: 'kg' },
      recipeImportTarget: {
        draftKey: 'draft',
        ingredientId: 'rice',
        quantity: 0.8,
        unit: 'kg',
      },
    };
    const screen = renderScreen(params);
    expect(screen.getByDisplayValue('0.8')).toBeTruthy();
    const nutrition = { calories: 100, protein: 15, carbs: 6, fat: 0 };
    mockUseFoodVariants.mockReturnValue({
      variants: [
        {
          id: 'grams',
          food_id: 'food-1',
          serving_size: 1000,
          serving_unit: 'g',
          ...nutrition,
        },
        {
          id: 'variant-1',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'kg',
          ...nutrition,
        },
      ],
      isLoading: false,
      isError: false,
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodEntryAddScreen
          navigation={navigation}
          route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
        />
      </SafeAreaProvider>
    );
    // kg is a saved unit of its own, so it is not swapped for its 1000 g twin.
    expect(screen.getByDisplayValue('0.8')).toBeTruthy();
    fireEvent.press(screen.getByText('Add Food'));
    expect(consumePendingRecipeImportSelection()).toMatchObject({
      ingredient: { quantity: 0.8, unit: 'kg', variant_id: 'variant-1' },
    });
  });

  describe('converting to a unit the food does not have', () => {
    const gramFood = { ...baseLocalItem, servingSize: 100, servingUnit: 'g' };
    const gramVariant = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 200,
      protein: 20,
      carbs: 10,
      fat: 5,
    };

    beforeEach(() => {
      mockUseFoodVariants.mockReturnValue({
        variants: [gramVariant] as any,
        isLoading: false,
        isError: false,
      });
    });

    it('offers units the shown serving converts to, leaving out the ones it has', () => {
      const screen = renderScreen({ item: gramFood, mealTypeId: 'meal-1' });
      expect(screen.getByText('oz')).toBeTruthy();
      expect(screen.getByText('kg')).toBeTruthy();
      expect(screen.queryByText('cups')).toBeNull();
      expect(screen.queryByText('mg')).toBeTruthy();
    });

    it("offers nothing to convert to while the food's units are still loading", () => {
      mockUseFoodVariants.mockReturnValue({
        variants: undefined,
        isLoading: true,
        isError: false,
      });
      const screen = renderScreen({ item: gramFood, mealTypeId: 'meal-1' });
      expect(screen.queryByText('oz')).toBeNull();
      expect(screen.queryByText('kg')).toBeNull();
    });

    it('does not offer units to convert to when the screen only picks an item', () => {
      const screen = renderScreen({
        item: gramFood,
        pickerMode: 'meal-builder',
      });
      expect(screen.queryByText('oz')).toBeNull();
    });

    it('converts the amount, saves the unit, then logs the entry against it', async () => {
      mockCreateVariant.mockResolvedValue({
        id: 'variant-oz',
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
      });
      const screen = renderScreen({
        item: gramFood,
        mealTypeId: 'meal-1',
        date: '2026-04-23',
      });
      fireEvent.press(screen.getByText('oz'));
      expect(screen.getByDisplayValue(/^3\.5/)).toBeTruthy();

      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() => expect(mockAddEntry).toHaveBeenCalledTimes(1));
      expect(mockCreateVariant).toHaveBeenCalledWith(
        expect.objectContaining({
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'oz',
        })
      );
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            food_id: 'food-1',
            variant_id: 'variant-oz',
            unit: 'oz',
          }),
        })
      );
    });

    it('logs nothing when the unit cannot be saved', async () => {
      mockCreateVariant.mockRejectedValue(new Error('offline'));
      const screen = renderScreen({
        item: gramFood,
        mealTypeId: 'meal-1',
        date: '2026-04-23',
      });
      fireEvent.press(screen.getByText('oz'));
      fireEvent.press(screen.getByText('Add Food'));
      await waitFor(() => expect(mockCreateVariant).toHaveBeenCalledTimes(1));
      expect(mockAddEntry).not.toHaveBeenCalled();
    });
  });

  it.each([
    { sourceUnit: 'kg', edited: undefined, expected: '600' },
    { sourceUnit: 'kg', edited: '0.8', expected: '800' },
    { sourceUnit: null, edited: '37', expected: '37' },
    { sourceUnit: null, edited: '.', expected: '.' },
    { sourceUnit: null, edited: undefined, expected: '' },
  ])(
    'keeps the recipe amount while a food without a default serving loads ($sourceUnit, $edited)',
    ({ sourceUnit, edited, expected }) => {
      // Search returns a default-variant projection with null columns when none is marked default.
      const food = {
        id: 'food-1',
        name: 'Rice without a default serving',
        brand: null,
        is_custom: false,
        default_variant: {
          id: undefined,
          serving_size: null,
          serving_unit: null,
          calories: null,
          protein: null,
          carbs: null,
          fat: null,
        },
      } as unknown as FoodItem;
      const item = foodItemToFoodInfo(food);
      expect(item.servingUnit).toBeNull();
      mockUseFoodVariants.mockReturnValue({
        variants: undefined,
        isLoading: true,
        isError: false,
      });
      const params = {
        item,
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'rice',
          quantity: 0.6,
          unit: sourceUnit,
        },
      };
      const screen = renderScreen(params);
      expect(screen.getByTestId('quantity-input').props.value).toBe('0.6');
      if (edited !== undefined)
        fireEvent.changeText(screen.getByTestId('quantity-input'), edited);
      mockUseFoodVariants.mockReturnValue({
        variants: [
          {
            id: 'grams',
            food_id: 'food-1',
            serving_size: 100,
            serving_unit: 'g',
            calories: 400,
            protein: 8,
            carbs: 80,
            fat: 2,
          },
        ],
        isLoading: false,
        isError: false,
      });
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
          />
        </SafeAreaProvider>
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe(expected);
      if (expected === '' || expected === '.') {
        fireEvent.press(screen.getByText('Add Food'));
        expect(mockBuildMealIngredientDraft).not.toHaveBeenCalled();
      }
    }
  );

  it('preserves an explicit edit when the first variant cannot initialize a source amount', () => {
    mockUseFoodVariants.mockReturnValue({
      variants: undefined,
      isLoading: true,
      isError: false,
    });
    const params = {
      item: {
        ...baseLocalItem,
        variantId: undefined,
        servingSize: 100,
        servingUnit: 'g',
      },
      recipeImportTarget: {
        draftKey: 'draft',
        ingredientId: 'rice',
        quantity: null,
        unit: null,
      },
    };
    const screen = renderScreen(params);
    fireEvent.changeText(screen.getByTestId('quantity-input'), '37');
    mockUseFoodVariants.mockReturnValue({
      variants: [
        {
          id: 'grams',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 400,
          protein: 8,
          carbs: 80,
          fat: 2,
        },
      ],
      isLoading: false,
      isError: false,
    });
    screen.rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodEntryAddScreen
          navigation={navigation}
          route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
        />
      </SafeAreaProvider>
    );
    expect(screen.getByDisplayValue('37')).toBeTruthy();
  });

  it.each([
    'profile',
    'scope',
    'cache-clear',
    'same-owner',
    'ordinary',
  ] as const)(
    'checks the initiating recipe owner before a new external save after %s',
    async (change) => {
      consumePendingRecipeImportSelection();
      mockSaveFoodAsync.mockResolvedValue({
        id: 'saved',
        default_variant: { id: 'saved-variant' },
      });
      const params = {
        item: baseExternalItem,
        pickerMode: 'meal-builder' as const,
        ...(change === 'ordinary'
          ? {}
          : {
              recipeImportTarget: {
                draftKey: 'draft',
                ingredientId: 'bar',
                quantity: 2,
                unit: 'bar',
              },
            }),
      };
      const screen = renderScreen(params);
      act(() => {
        if (change === 'profile' || change === 'ordinary')
          mockRecipeClient.setQueryData(['userProfile'], { id: 'other-owner' });
        if (change === 'cache-clear') {
          mockRecipeClient.clear();
          mockRecipeClient.setQueryData(['userProfile'], { id: 'owner' });
        }
        if (change === 'same-owner')
          mockRecipeClient.setQueryData(['userProfile'], { id: 'owner' });
      });
      if (change === 'scope') mockRecipeScope = 'other-owner-server';
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
          />
        </SafeAreaProvider>
      );
      fireEvent.press(screen.getByText('Add Food'));
      if (change === 'same-owner' || change === 'ordinary') {
        await waitFor(() => expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1));
        await waitFor(() =>
          expect(navigation.dispatch).toHaveBeenCalledTimes(1)
        );
      } else {
        expect(mockSaveFoodAsync).not.toHaveBeenCalled();
        expect(navigation.dispatch).not.toHaveBeenCalled();
        expect(consumePendingRecipeImportSelection()).toBeNull();
      }
      mockSaveFoodAsync.mockReset();
    }
  );

  it.each(['owner-server', 'replacement-owner-server'])(
    'explains how to recover a recipe picker mounted without an owner before %s loads',
    (loadedScope) => {
      consumePendingRecipeImportSelection();
      mockRecipeScope = null;
      mockRecipeClient.clear();
      const params = {
        item: baseExternalItem,
        pickerMode: 'meal-builder' as const,
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'bar',
          quantity: 2,
          unit: 'bar',
        },
      };
      const screen = renderScreen(params);
      const recovery =
        'Reopen the recipe import review and choose this ingredient again.';
      expect(screen.getByText(recovery)).toBeTruthy();
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(true);
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSaveFoodAsync).not.toHaveBeenCalled();
      act(() => {
        mockRecipeClient.setQueryData(['userProfile'], {
          id: loadedScope === 'owner-server' ? 'owner' : 'replacement-owner',
        });
        mockRecipeClient.setQueryData(['serverConfigs'], {
          activeConfig: { id: 'server', url: 'https://example.test' },
        });
      });
      mockRecipeScope = loadedScope;
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
          />
        </SafeAreaProvider>
      );
      expect(screen.getByText(recovery)).toBeTruthy();
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(true);
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSaveFoodAsync).not.toHaveBeenCalled();
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(consumePendingRecipeImportSelection()).toBeNull();
    }
  );

  it.each(['same-owner-reauthentication', 'replacement-profile'] as const)(
    'renders recipe recovery and rejects a captured Add callback synchronously after %s',
    (change) => {
      consumePendingRecipeImportSelection();
      const screen = renderScreen({
        item: baseExternalItem,
        pickerMode: 'meal-builder',
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'bar',
          quantity: 2,
          unit: 'bar',
        },
      });
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(false);
      const addBeforeIdentityChange = screen.UNSAFE_getByType(FooterSaveBar)
        .props.onPress as () => void;
      act(() => {
        if (change === 'same-owner-reauthentication') mockRecipeClient.clear();
        mockRecipeClient.setQueryData(['userProfile'], {
          id:
            change === 'same-owner-reauthentication' ? 'owner' : 'other-owner',
        });
        addBeforeIdentityChange();
      });
      expect(mockSaveFoodAsync).not.toHaveBeenCalled();
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(true);
      expect(
        screen.getByText(
          'Reopen the recipe import review and choose this ingredient again.'
        )
      ).toBeTruthy();
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(consumePendingRecipeImportSelection()).toBeNull();
    }
  );

  it('keeps an ordinary external food selection available without recipe identity', async () => {
    mockRecipeScope = null;
    mockSaveFoodAsync.mockResolvedValue({
      id: 'saved',
      default_variant: { id: 'saved-variant' },
    });
    const screen = renderScreen({
      item: baseExternalItem,
      pickerMode: 'meal-builder',
    });
    expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(false);
    expect(
      screen.queryByText(
        'Reopen the recipe import review and choose this ingredient again.'
      )
    ).toBeNull();
    fireEvent.press(screen.getByText('Add Food'));
    await waitFor(() =>
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledTimes(1)
    );
    expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    mockSaveFoodAsync.mockReset();
  });

  it.each([
    {
      action: 'add',
      sourceUnit: 'g',
      quantity: 200,
      servingSize: 100,
      initialUnit: 'g',
      before: '250',
      after: '250',
    },
    {
      action: 'remove',
      sourceUnit: 'g',
      quantity: 200,
      servingSize: 100,
      initialUnit: 'g',
      before: '150',
      after: '150',
    },
    {
      action: 'add',
      sourceUnit: null,
      quantity: null,
      servingSize: 100,
      initialUnit: 'g',
      before: '50',
      after: '50',
    },
    {
      action: 'remove',
      sourceUnit: null,
      quantity: null,
      servingSize: 100,
      initialUnit: 'g',
      before: '50',
      after: '50',
    },
    {
      action: 'add',
      sourceUnit: 'kg',
      quantity: 0.6,
      servingSize: 1,
      initialUnit: 'kg',
      before: '1',
      after: '1000',
    },
    {
      action: 'remove',
      sourceUnit: 'kg',
      quantity: 0.6,
      servingSize: 1,
      initialUnit: 'kg',
      before: '0.5',
      after: '500',
    },
  ])(
    'preserves an actual $action stepper edit while the first recipe variant loads ($sourceUnit)',
    ({
      action,
      sourceUnit,
      quantity,
      servingSize,
      initialUnit,
      before,
      after,
    }) => {
      mockUseRealStepperInput = true;
      mockUseFoodVariants.mockReturnValue({
        variants: undefined,
        isLoading: true,
        isError: false,
      });
      const params = {
        item: {
          ...baseLocalItem,
          variantId: undefined,
          servingSize,
          servingUnit: initialUnit,
        },
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'rice',
          quantity,
          unit: sourceUnit,
        },
      };
      const screen = renderScreen(params);
      fireEvent.press(screen.getByTestId(`icon-${action}`));
      expect(screen.getByTestId('quantity-input').props.value).toBe(before);
      mockUseFoodVariants.mockReturnValue({
        variants: [
          {
            id: 'grams',
            food_id: 'food-1',
            serving_size: 100,
            serving_unit: 'g',
            calories: 400,
            protein: 8,
            carbs: 80,
            fat: 2,
          },
        ],
        isLoading: false,
        isError: false,
      });
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
          />
        </SafeAreaProvider>
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe(after);
    }
  );

  it.each([
    // Window, font scale, measured row, width for "1234.5".
    [320, 1, 288, 80],
    [360, 1.12, 328, 89],
    [360, 1.15, 328, 91],
    [360, 1.65, 328, 127],
    [320, 3.2, 288, '100%'],
    [320, 3.571, 288, '100%'],
    [360, 3.571, 328, 246],
    [360, 3.2, 328, 239],
    [1024, 3.571, 688, 266],
    [1024, 3.2, 300, '100%'],
  ] as const)(
    'keeps the quantity editable at width %i and font scale %f',
    (width, fontScale, rowWidth, longWidth) => {
      const dimensions = mockWindowSize(width, fontScale);
      try {
        mockUseRealStepperInput = true;
        const screen = renderScreen({
          item: baseLocalItem,
          date: '2026-04-23',
          entryTime: '08:15',
        });
        const input = screen.getByTestId('quantity-input');
        const stacked = longWidth === '100%';
        expect(input).toHaveStyle({
          height: Math.max(40, Math.ceil(24 * fontScale)),
          width:
            width === 320 && stacked ? '100%' : Math.ceil(48 * fontScale + 8),
          fontSize: 20,
        });
        const quantityRow = screen.getByTestId('quantity-row');
        fireEvent(quantityRow, 'layout', {
          nativeEvent: { layout: { width: rowWidth } },
        });
        const shortWidth = stacked ? '100%' : Math.ceil(48 * fontScale + 8);
        expect(input).toHaveStyle({ width: shortWidth });
        fireEvent(input, 'focus');
        fireEvent.changeText(input, '250/3');
        expect(input.props.value).toBe('250/3');
        expect(within(quantityRow).queryByTestId('icon-add')).toBeNull();
        const scroll = screen.UNSAFE_getByType(KeyboardAwareScrollView);
        const expressionOffset = scroll.props.bottomOffset;
        fireEvent.changeText(input, '1234.5');
        expect(input.props.value).toBe('1234.5');
        expect(input).toHaveStyle({ width: longWidth });
        expect(scroll.props.bottomOffset).toBe(
          expressionOffset + (stacked ? 44 : 0)
        );
        expect(within(quantityRow).getByTestId('icon-add')).toBeTruthy();
        expect(within(quantityRow).getByTestId('icon-remove')).toBeTruthy();
        if (stacked) {
          const increase = screen.getByLabelText('Increase quantity');
          const decrease = screen.getByLabelText('Decrease quantity');
          expect(increase).toHaveStyle({ flex: 1, height: 44 });
          expect(decrease).toHaveStyle({ flex: 1, height: 44 });
          fireEvent.press(increase);
          expect(input.props.value).toBe('1235');
          expect(input).toHaveStyle({ width: '100%' });
          fireEvent.press(decrease);
          expect(input.props.value).toBe('1234.5');
        }
        expect(screen.getByTestId('quantity-operator-chips')).toBeTruthy();
        fireEvent.press(screen.getByText('Clear'));
        expect(screen.queryByText('Clear')).toBeNull();
        fireEvent.press(screen.getByText('Use Today'));
        expect(screen.getByText('Use Yesterday')).toBeTruthy();
      } finally {
        dimensions.mockRestore();
      }
    }
  );

  it('retains the ordinary actual stepper amount through food selection', () => {
    mockUseRealStepperInput = true;
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-builder',
    });
    fireEvent.press(screen.getByTestId('icon-add'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1.5');
    fireEvent.press(screen.getByTestId('icon-remove'));
    expect(screen.getByTestId('quantity-input').props.value).toBe('1');
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        ingredient: expect.objectContaining({ quantity: 1, unit: 'cup' }),
      })
    );
  });

  it.each(['meal-builder', undefined] as const)(
    'returns the recipe ingredient to its draft without diary or NFC writes (%s)',
    async (pickerMode) => {
      consumePendingRecipeImportSelection();
      consumePendingActionTagSelection();
      const target = {
        draftKey: 'recipe-draft',
        ingredientId: 'yogurt',
        quantity: 2,
        unit: 'cup',
      };
      const screen = renderScreen({
        item: baseLocalItem,
        pickerMode,
        recipeImportTarget: target,
        returnDepth: 3,
      });

      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() =>
        expect(consumePendingRecipeImportSelection()).toEqual({
          target,
          ingredient: expect.objectContaining({
            food_id: 'food-1',
            variant_id: 'variant-1',
            quantity: 2,
            unit: 'cup',
          }),
        })
      );
      expect(navigation.dispatch).toHaveBeenCalledWith({
        type: 'POP',
        payload: { count: 3 },
      });
      expect(consumePendingActionTagSelection()).toBeNull();
      expect(mockSetPendingMealIngredientSelection).not.toHaveBeenCalled();
      expect(mockAddEntry).not.toHaveBeenCalled();
    }
  );

  it.each(['handler', 'effect'] as const)(
    'retains edited recipe amounts through the %s variant path',
    async (path) => {
      const variants = [
        {
          id: 'variant-1',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 100,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
        {
          id: 'grams-two',
          food_id: 'food-1',
          serving_size: 50,
          serving_unit: 'g',
          calories: 70,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
        {
          id: 'kilos',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'kg',
          calories: 900,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
      ];
      mockUseFoodVariants.mockReturnValue({
        variants: path === 'handler' ? variants : undefined,
        isLoading: false,
        isError: false,
      });
      const params = {
        item: { ...baseLocalItem, servingSize: 100, servingUnit: 'g' },
        pickerMode: 'meal-builder' as const,
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'rice',
          quantity: 600,
          unit: 'g',
        },
      };
      const screen = renderScreen(params);
      fireEvent.changeText(screen.getByDisplayValue('600'), '800');
      if (path === 'handler') {
        fireEvent.press(screen.getAllByText('50 g (70 kcal)')[0]);
        expect(screen.getByDisplayValue('800')).toBeTruthy();
        fireEvent.press(screen.getAllByText('1 kg (900 kcal)')[0]);
      } else {
        // Saved variants arrive from the existing API hook after the amount was edited.
        mockUseFoodVariants.mockReturnValue({
          variants: [{ ...variants[2], id: 'variant-1' }],
          isLoading: false,
          isError: false,
        });
        screen.rerender(
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
            />
          </SafeAreaProvider>
        );
      }
      expect(screen.getByDisplayValue('0.8')).toBeTruthy();
    }
  );
  it.each([
    'current',
    'ordinary',
    'blur',
    'unmount',
    'cache-clear',
    'profile',
  ] as const)(
    'keeps real shared save-hook notifications current after %s',
    async (departure) => {
      mockUseSaveFood.mockImplementation(
        jest.requireActual<typeof import('../../src/hooks/useSaveFood')>(
          '../../src/hooks/useSaveFood'
        ).useSaveFood
      );
      let fail!: (error: Error) => void;
      const save = jest.spyOn(foodsApi, 'saveFood').mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          })
      );
      const view = render(
        <QueryClientProvider client={mockRecipeClient}>
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: {
                  item: baseExternalItem,
                  pickerMode: 'meal-builder',
                  ...(departure === 'ordinary'
                    ? {}
                    : {
                        recipeImportTarget: {
                          draftKey: 'draft',
                          ingredientId: 'bar',
                          quantity: 2,
                          unit: 'bar',
                        },
                      }),
                },
              }}
            />
          </SafeAreaProvider>
        </QueryClientProvider>
      );
      fireEvent.press(view.getByText('Add Food'));
      await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
      act(() => {
        if (departure === 'blur') {
          mockNavigation.isFocused.mockReturnValue(false);
          for (const [event, listener] of mockNavigation.addListener.mock.calls)
            if (event === 'blur')
              listener({ type: 'blur', target: 'FoodEntryAdd-key' });
        }
        if (departure === 'cache-clear') mockRecipeClient.clear();
        if (departure === 'profile')
          mockRecipeClient.setQueryData(['userProfile'], { id: 'other-owner' });
      });
      if (departure === 'unmount') view.unmount();
      await act(async () => fail(new Error('save rejected')));
      if (departure === 'current' || departure === 'ordinary')
        expect(Toast.show).toHaveBeenCalledWith(
          expect.objectContaining({ text1: 'Failed to save food' })
        );
      else expect(Toast.show).not.toHaveBeenCalled();
      save.mockRestore();
      if (departure !== 'unmount') view.unmount();
    }
  );

  it.each([
    'blur',
    'refocus',
    'unmount',
    'cache-clear',
    'target-replacement',
    'owner-replacement',
  ] as const)(
    'discards a recipe selection whose external save completes after %s',
    async (departure) => {
      consumePendingRecipeImportSelection();
      let finish: (value: unknown) => void = () => {};
      mockSaveFoodAsync.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const screen = renderScreen({
        item: baseExternalItem,
        pickerMode: 'meal-builder',
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'bar',
          quantity: 2,
          unit: 'bar',
        },
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
      act(() => {
        if (departure === 'blur' || departure === 'refocus')
          for (const [event, listener] of mockNavigation.addListener.mock.calls)
            if (event === 'blur')
              listener({ type: 'blur', target: 'FoodEntryAdd-key' });
        mockNavigation.isFocused.mockReturnValue(
          departure !== 'blur' && departure !== 'unmount'
        );
      });
      if (
        departure === 'owner-replacement' ||
        departure === 'target-replacement'
      ) {
        if (departure === 'owner-replacement') mockRecipeScope = 'other-owner';
        screen.rerender(
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: {
                  item: baseExternalItem,
                  pickerMode: 'meal-builder',
                  recipeImportTarget: {
                    draftKey:
                      departure === 'target-replacement'
                        ? 'new-draft'
                        : 'draft',
                    ingredientId: 'bar',
                    quantity: 2,
                    unit: 'bar',
                  },
                },
              }}
            />
          </SafeAreaProvider>
        );
      }
      if (departure === 'unmount') screen.unmount();
      if (departure === 'cache-clear') {
        act(() => {
          mockNavigation.isFocused.mockReturnValue(true);
          mockRecipeClient.clear();
        });
      }
      await act(async () => {
        finish({ id: 'saved', default_variant: { id: 'saved-variant' } });
      });
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(consumePendingRecipeImportSelection()).toBeNull();
    }
  );

  it.each([false, true])(
    'invalidates a pending recipe save only after committed target replacement (%s)',
    async (replace) => {
      consumePendingRecipeImportSelection();
      let finish: (value: unknown) => void = () => {};
      mockSaveFoodAsync.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const target = {
        draftKey: 'draft-a',
        ingredientId: 'bar',
        quantity: 2,
        unit: 'bar',
      };
      const view = (recipeImportTarget: typeof target) => (
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{
              key: 'FoodEntryAdd-key',
              name: 'FoodEntryAdd',
              params: {
                item: baseExternalItem,
                pickerMode: 'meal-builder',
                recipeImportTarget,
              },
            }}
          />
        </SafeAreaProvider>
      );
      const screen = render(view(target));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
      if (replace) screen.rerender(view({ ...target, draftKey: 'draft-b' }));
      screen.rerender(view({ ...target }));
      expect(navigation.isFocused()).toBe(true);
      await act(async () =>
        finish({ id: 'saved-food', default_variant: { id: 'saved-variant' } })
      );
      if (replace) {
        expect(navigation.dispatch).not.toHaveBeenCalled();
        expect(consumePendingRecipeImportSelection()).toBeNull();
      } else {
        expect(navigation.dispatch).toHaveBeenCalledTimes(1);
        expect(consumePendingRecipeImportSelection()).toMatchObject({
          target,
          ingredient: { food_id: 'saved-food', variant_id: 'saved-variant' },
        });
      }
    }
  );

  it('returns a persisted recipe candidate override without creating another local variant', async () => {
    consumePendingRecipeImportSelection();
    mockUseFoodVariants.mockReturnValue({
      variants: undefined,
      isLoading: false,
      isError: false,
    });
    const variant = {
      id: 'mapped-variant',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      protein: 1,
      carbs: 2,
      fat: 3,
    };
    const target = {
      draftKey: 'draft',
      ingredientId: 'rice',
      quantity: 600,
      unit: 'g',
    };
    const screen = renderScreen({
      item: {
        ...baseLocalItem,
        variantId: variant.id,
        servingSize: 100,
        servingUnit: 'g',
      },
      pickerMode: 'meal-builder',
      recipeImportTarget: target,
      selectedVariantOverride: variant,
    });
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockCreateVariant).not.toHaveBeenCalled();
    expect(consumePendingRecipeImportSelection()).toMatchObject({
      target,
      ingredient: {
        food_id: 'food-1',
        variant_id: 'mapped-variant',
        quantity: 600,
        unit: 'g',
      },
    });
    expect(navigation.dispatch).toHaveBeenCalledTimes(1);
  });
  it('keeps incomplete recipe amount input across same-unit variants and requires input for incompatible units', () => {
    const variants = [
      {
        id: 'variant-1',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'g',
        calories: 100,
        protein: 1,
        carbs: 2,
        fat: 3,
      },
      {
        id: 'other-g',
        food_id: 'food-1',
        serving_size: 50,
        serving_unit: 'g',
        calories: 70,
        protein: 1,
        carbs: 2,
        fat: 3,
      },
      {
        id: 'volume',
        food_id: 'food-1',
        serving_size: 100,
        serving_unit: 'ml',
        calories: 120,
        protein: 1,
        carbs: 2,
        fat: 3,
      },
    ];
    mockUseFoodVariants.mockReturnValue({
      variants,
      isLoading: false,
      isError: false,
    });
    const screen = renderScreen({
      item: { ...baseLocalItem, servingSize: 100, servingUnit: 'g' },
      recipeImportTarget: {
        draftKey: 'draft',
        ingredientId: 'rice',
        quantity: 600,
        unit: 'g',
      },
    });
    fireEvent.changeText(screen.getByDisplayValue('600'), '.');
    fireEvent.press(screen.getAllByText('50 g (70 kcal)')[0]);
    expect(screen.getByTestId('quantity-input').props.value).toBe('.');
    fireEvent.changeText(screen.getByTestId('quantity-input'), '800');
    fireEvent.press(screen.getAllByText('100 ml (120 kcal)')[0]);
    expect(screen.getByTestId('quantity-input').props.value).toBe('');
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockBuildMealIngredientDraft).not.toHaveBeenCalled();
  });
  it('requires an explicit amount when source volume cannot become the selected mass', () => {
    mockUseFoodVariants.mockReturnValue({
      variants: undefined,
      isLoading: false,
      isError: false,
    });
    const screen = renderScreen({
      item: { ...baseLocalItem, servingSize: 100, servingUnit: 'g' },
      pickerMode: 'meal-builder',
      recipeImportTarget: {
        draftKey: 'draft',
        ingredientId: 'milk',
        quantity: 250,
        unit: 'ml',
      },
    });
    expect(screen.queryByDisplayValue('250')).toBeNull();
    expect(screen.queryByDisplayValue('100')).toBeNull();
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockBuildMealIngredientDraft).not.toHaveBeenCalled();
  });

  it.each(['meal-builder', 'meal-plan', undefined] as const)(
    'switches barcode source with a fresh item and preserves %s return context',
    (pickerMode) => {
      const barcodeLookup: BarcodeLookupContext = {
        barcode: '1234567890123',
        providerId: 'local',
      };
      const mealPlanTarget = {
        dayOfWeek: 2,
        mealTypeId: 'meal-1',
        mealTypeName: 'Breakfast',
      };
      renderScreen({
        item: baseLocalItem,
        barcodeLookup,
        date: '2026-04-23',
        mealTypeId: 'meal-1',
        pickerMode,
        returnDepth: 2,
        mealPlanTarget,
        entryNotes: 'Keep my note',
        entryTime: '08:15',
      });
      const nextItem: FoodInfoItem = {
        ...baseExternalItem,
        provider_type: 'example',
        provider_external_id: 'external-1',
        originalItem: {
          name: baseExternalItem.name,
          brand: null,
          is_custom: false,
          default_variant: {
            serving_size: 1,
            serving_unit: 'bar',
            calories: 200,
            protein: 20,
            carbs: 22,
            fat: 7,
            is_default: true,
          },
        },
      };
      const nextContext = { ...barcodeLookup, providerId: 'provider-two' };
      const props = mockBarcodeSources.mock.calls.at(-1)?.[0] as {
        onSelect: (item: FoodInfoItem, context: BarcodeLookupContext) => void;
      };
      props.onSelect(nextItem, nextContext);
      expect(mockNavigation.replace).toHaveBeenCalledWith('FoodEntryAdd', {
        item: nextItem,
        barcodeLookup: nextContext,
        date: '2026-04-23',
        mealTypeId: 'meal-1',
        pickerMode,
        returnDepth: 2,
        mealPlanTarget,
        entryNotes: 'Keep my note',
        entryTime: '08:15',
      });
      expect(mockSaveFoodAsync).not.toHaveBeenCalled();
      expect(mockAddEntry).not.toHaveBeenCalled();
    }
  );

  it('keeps the recipe import ingredient when the barcode source is switched', () => {
    const barcodeLookup: BarcodeLookupContext = {
      barcode: '1234567890123',
      providerId: 'local',
    };
    const recipeImportTarget = {
      draftKey: 'draft',
      ingredientId: 'milk',
      quantity: 250,
      unit: 'g',
    };
    renderScreen({
      item: baseLocalItem,
      barcodeLookup,
      pickerMode: 'meal-builder',
      returnDepth: 2,
      recipeImportTarget,
    });
    const props = mockBarcodeSources.mock.lastCall?.[0] as {
      onSelect: (item: FoodInfoItem, context: BarcodeLookupContext) => void;
    };
    props.onSelect(baseExternalItem, barcodeLookup);
    expect(mockNavigation.replace).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        pickerMode: 'meal-builder',
        returnDepth: 2,
        recipeImportTarget,
      })
    );
  });

  describe('entry time after switching barcode source', () => {
    let previousDiaryDate: string;

    beforeEach(() => {
      previousDiaryDate = useDiaryDateStore.getState().selectedDate;
      mockUseMealTypes.mockReturnValue({
        ...mockUseMealTypes(),
        mealTypes: [
          {
            id: 'meal-1',
            name: 'Breakfast target',
            user_id: 'test-user',
            created_at: '2020-01-01T00:00:00Z',
            is_visible: true,
            show_in_quick_log: true,
            sort_order: 1,
            default_time: '08:00',
          },
          {
            id: 'meal-2',
            name: 'Lunch target',
            user_id: 'test-user',
            created_at: '2020-01-01T00:00:00Z',
            is_visible: true,
            show_in_quick_log: true,
            sort_order: 2,
            default_time: '12:30',
          },
        ],
      });
    });

    afterEach(() => {
      useDiaryDateStore.getState().setSelectedDate(previousDiaryDate);
    });

    const switchToLocalSource = (screen: ReturnType<typeof render>) => {
      const props = mockBarcodeSources.mock.lastCall?.[0] as {
        onSelect: (item: FoodInfoItem, context: BarcodeLookupContext) => void;
      };
      props.onSelect(baseLocalItem, {
        barcode: '1234567890123',
        providerId: 'local',
      });
      const params = mockNavigation.replace.mock.lastCall?.[1] as
        RootStackParamList['FoodEntryAdd'] | undefined;
      if (!params)
        throw new Error('Source switch did not replace the add screen');
      screen.unmount();
      return renderScreen(params);
    };

    const renderBarcodeEntry = (entryTime?: string) =>
      renderScreen({
        item: baseExternalItem,
        barcodeLookup: { barcode: '1234567890123', providerId: 'provider-one' },
        date: '2020-04-23',
        mealTypeId: 'meal-1',
        entryTime,
      });

    it('recalculates an untouched automatic time when the meal changes after a source switch', () => {
      const screen = switchToLocalSource(renderBarcodeEntry());
      fireEvent.press(screen.getByText('Lunch target'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({ entry_time: '12:30' }),
        })
      );
    });

    it('fills an untouched time when a past entry changes to today after a source switch', () => {
      mockUseMealTypes.mockReturnValue({
        ...mockUseMealTypes(),
        mealTypes: mockUseMealTypes().mealTypes.map((mealType) => ({
          ...mealType,
          default_time: null,
        })),
      });
      const screen = switchToLocalSource(renderBarcodeEntry());
      fireEvent.press(screen.getByText('Use Today'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            entry_time: expect.stringMatching(/^([01]\d|2[0-3]):[0-5]\d$/),
          }),
        })
      );
    });

    it('keeps an explicitly selected time through a source switch and meal/date changes', () => {
      const screen = switchToLocalSource(renderBarcodeEntry('09:45'));
      fireEvent.press(screen.getByText('Lunch target'));
      fireEvent.press(screen.getByText('Use Today'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({ entry_time: '09:45' }),
        })
      );
    });

    it('keeps an intentional clear as a null entry time after a source switch and meal/date changes', () => {
      const initialScreen = renderBarcodeEntry();
      fireEvent.press(initialScreen.getByText('Clear'));
      const screen = switchToLocalSource(initialScreen);
      fireEvent.press(screen.getByText('Lunch target'));
      fireEvent.press(screen.getByText('Use Today'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({ entry_time: null }),
        })
      );
    });
  });

  const loggedYogurt = {
    food_entry_id: 'logged-row',
    food_id: 'food-1',
    food_name: 'Yogurt',
    brand: null,
    quantity: 100,
    unit: 'g',
    serving_size: 100,
    serving_unit: 'g',
    calories: 85,
    protein: 6,
    carbs: 4,
    fat: 2,
  };

  it.each(['variant-1', undefined])(
    'shows the logged serving until a library serving is picked (logged variant %s)',
    (variant_id) => {
      // In the library variant-1 is now 1 cup. A deleted variant also has
      // no live option for the grams recorded in the diary.
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo({ ...loggedYogurt, variant_id }),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      expect(screen.getByText('g')).toBeTruthy();
      expect(screen.getByText(/100 g per serving/)).toBeTruthy();
      expect(screen.queryByText(/1 cup per serving/)).toBeNull();
      fireEvent.changeText(screen.getByTestId('quantity-input'), '150');
      fireEvent.press(screen.getByText('100 g (85 kcal)'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('150');
      fireEvent.press(screen.getByText('1 cup (100 kcal)'));
      expect(screen.getByText(/1 cup per serving/)).toBeTruthy();
      fireEvent.changeText(screen.getByTestId('quantity-input'), '2');
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: expect.objectContaining({
          variant_id: 'variant-1',
          quantity: 2,
          serving_size: 1,
          unit: 'cup',
          calories: 100,
        }),
        ingredientIndex: 0,
      });
    }
  );

  const savedYogurt = {
    ...loggedYogurt,
    variant_id: 'variant-1',
    polyunsaturated_fat: 0.5,
    monounsaturated_fat: 1,
    custom_nutrients: { iodine: 3 },
  };

  it('refreshes both serving choices when the mounted screen changes language', async () => {
    await initializeI18n('en');
    const logged = {
      ...savedYogurt,
      serving_size: 1.5,
      serving_unit: 'cup',
      quantity: 1.5,
      unit: 'cup',
    };
    mockUseFoodVariants.mockReturnValue({
      variants: [{ ...logged, id: 'variant-1', protein: 9 }],
      isLoading: false,
      isError: false,
    });
    const screen = renderScreen({
      item: mealIngredientDraftToFoodInfo(logged),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
    });
    expect(screen.getAllByText(/1\.5 cups \(85 kcal\)/)).toHaveLength(2);

    try {
      await act(async () => {
        await i18n.changeLanguage('pl');
      });
      const serving = `1,5 ${catalogText('pl', 'foodUnit.unitPlurals.cup_few')} (85 ${catalogText('pl', 'common.kcalUnit')})`;
      expect(screen.getAllByText(serving, { exact: false })).toHaveLength(2);
      expect(screen.queryByText(/1\.5 cups \(85 kcal\)/)).toBeNull();
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    }
  });

  it('displays both versions in kJ and returns the chosen serving in kcal', () => {
    mockUseFoodVariants.mockReturnValue({
      variants: [{ ...savedYogurt, id: 'variant-1', protein: 9 }],
      isLoading: false,
      isError: false,
    });
    jest.mocked(useEnergyUnit).mockReturnValue('kJ');
    try {
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(savedYogurt),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      expect(screen.getByText('100 g (356 kJ) — Logged')).toBeTruthy();
      fireEvent.press(screen.getByText('100 g (356 kJ) — Current'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredientIndex: 0,
        ingredient: expect.objectContaining({ calories: 85, protein: 9 }),
      });
    } finally {
      jest.mocked(useEnergyUnit).mockReturnValue('kcal');
    }
  });

  it.each([
    { protein: 9 },
    { custom_nutrients: { iodine: 6 } },
    { custom_nutrients: { iodine: 3, zinc: 0 } },
    { polyunsaturated_fat: 0.25, monounsaturated_fat: 1.5 },
    { sodium: 0 },
    { water_ml: 60 },
  ])(
    'offers the current serving when only nutrition changes (%j)',
    (change) => {
      const current = { ...savedYogurt, id: 'variant-1', ...change };
      mockUseFoodVariants.mockReturnValue({
        variants: [current],
        isLoading: false,
        isError: false,
      });
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(savedYogurt),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      expect(screen.getByText('100 g (85 kcal) — Logged')).toBeTruthy();
      fireEvent.press(screen.getByText('100 g (85 kcal) — Current'));
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: expect.objectContaining({
          variant_id: 'variant-1',
          protein: current.protein,
          polyunsaturated_fat: current.polyunsaturated_fat,
          monounsaturated_fat: current.monounsaturated_fat,
          custom_nutrients: current.custom_nutrients,
          ...change,
        }),
        ingredientIndex: 0,
      });
    }
  );

  it.each([
    ['trace', 0, 2],
    ['trace', 'unknown', 2],
    ['trace', 'trace', 1],
    ['3', 3, 1],
  ] as const)(
    'compares logged %s and current %s custom amounts',
    (logged, current, count) => {
      mockUseFoodVariants.mockReturnValue({
        variants: [
          {
            ...savedYogurt,
            id: 'variant-1',
            custom_nutrients: { selenium: current },
          },
        ],
        isLoading: false,
        isError: false,
      });
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo({
          ...savedYogurt,
          custom_nutrients: { selenium: logged },
        }),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      expect(screen.getAllByText(/100 g \(85 kcal\)/)).toHaveLength(count);
    }
  );

  it.each([false, true])(
    'keeps the chosen serving after Adjust nutrition (picked current: %s)',
    (pickedCurrent) => {
      const logged = { ...savedYogurt, glycemic_index: 'low' };
      const current = {
        ...savedYogurt,
        id: 'variant-1',
        protein: 9,
        glycemic_index: 'high',
      };
      mockUseFoodVariants.mockReturnValue({
        variants: [current],
        isLoading: false,
        isError: false,
      });
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(logged),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
        adjustedUnitSelection: {
          kind: 'existing',
          variant: pickedCurrent
            ? current
            : { ...logged, id: current.id, isLoggedSnapshot: true },
        },
        adjustedValues: {
          name: 'Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '85',
          protein: pickedCurrent ? '9' : '6',
          carbs: '4',
          fat: '2',
        },
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredientIndex: 0,
        ingredient: expect.objectContaining({
          variant_id: current.id,
          protein: pickedCurrent ? 9 : 6,
          glycemic_index: pickedCurrent ? 'high' : 'low',
          ...(pickedCurrent ? {} : { food_entry_id: logged.food_entry_id }),
        }),
      });
    }
  );

  it.each(['high', undefined])(
    'uses the converted Current draft glycemic index (%s) even when the logged serving had a value',
    (glycemic_index) => {
      const logged = { ...savedYogurt, glycemic_index: 'low' };
      const current = {
        ...savedYogurt,
        id: 'variant-1',
        protein: 9,
        glycemic_index,
      };
      mockUseFoodVariants.mockReturnValue({
        variants: [current],
        isLoading: false,
        isError: false,
      });
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(logged),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
        adjustedUnitSelection: {
          kind: 'draft',
          variant: {
            serving_size: 1,
            serving_unit: 'oz',
            calories: 24,
            protein: 2.55,
            carbs: 1.13,
            fat: 0.57,
            glycemic_index,
          },
        },
        adjustedValues: {
          name: 'Yogurt',
          servingSize: '1',
          servingUnit: 'oz',
          calories: '24',
          protein: '2.55',
          carbs: '1.13',
          fat: '0.57',
        },
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredientIndex: 0,
        ingredient: expect.objectContaining({
          unit: 'oz',
          protein: 2.55,
          glycemic_index,
        }),
      });
    }
  );

  it.each([6, 9])(
    'keeps the logged serving by default with %i g of protein in the library',
    (protein) => {
      mockUseFoodVariants.mockReturnValue({
        variants: [
          { ...savedYogurt, id: 'variant-1', protein },
          {
            ...savedYogurt,
            id: 'cup',
            serving_unit: 'cup',
            serving_size: 1,
            calories: 95,
          },
        ],
        isLoading: false,
        isError: false,
      });
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(savedYogurt),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      expect(screen.getAllByText(/100 g \(85 kcal\)/)).toHaveLength(
        protein === 6 ? 1 : 2
      );
      pressActionByAccessibilityLabel(screen, navigation, 'Adjust nutrition');
      const logged = expect.objectContaining({
        id: 'variant-1',
        isLoggedSnapshot: true,
        protein: 6,
      });
      const cup = expect.objectContaining({ id: 'cup' });
      expect(navigation.navigate).toHaveBeenCalledWith(
        'FoodForm',
        expect.objectContaining({
          selectedUnitSelection: { kind: 'existing', variant: logged },
          availableUnitVariants:
            protein === 6
              ? [logged, cup]
              : [
                  logged,
                  expect.objectContaining({ id: 'variant-1', protein: 9 }),
                  cup,
                ],
        })
      );
      fireEvent.changeText(screen.getByTestId('quantity-input'), '150');
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: { ...savedYogurt, quantity: 150 },
        ingredientIndex: 0,
      });
    }
  );

  it('uses the adjusted logged serving and fat breakdown on re-entry and save', () => {
    const ingredient = {
      ...loggedYogurt,
      variant_id: 'variant-1',
      fat: 8,
      polyunsaturated_fat: 2,
      monounsaturated_fat: 4,
    };
    const screen = renderScreen({
      item: mealIngredientDraftToFoodInfo(ingredient),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
      adjustedValues: {
        name: 'Yogurt',
        servingSize: '50',
        servingUnit: 'g',
        calories: '43',
        protein: '3',
        carbs: '2',
        fat: '4',
        polyunsaturatedFat: '1',
        monounsaturatedFat: '2',
      },
    });
    expect(screen.getByText('50 g (43 kcal)')).toBeTruthy();
    expect(screen.getByText(/50 g per serving/)).toBeTruthy();
    pressActionByAccessibilityLabel(screen, navigation, 'Adjust nutrition');
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodForm',
      expect.objectContaining({
        initialValues: expect.objectContaining({
          servingSize: '50',
          servingUnit: 'g',
          polyunsaturatedFat: '1',
          monounsaturatedFat: '2',
        }),
        selectedUnitSelection: expect.objectContaining({
          variant: expect.objectContaining({
            serving_size: 50,
            serving_unit: 'g',
            polyunsaturated_fat: 1,
            monounsaturated_fat: 2,
          }),
        }),
      })
    );
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        food_entry_id: 'logged-row',
        variant_id: 'variant-1',
        unit: 'g',
        serving_size: 50,
        fat: 4,
        polyunsaturated_fat: 1,
        monounsaturated_fat: 2,
      }),
      ingredientIndex: 0,
    });
  });

  it('keeps the logged variant when changing the amount of an equivalent serving', () => {
    // The picker groups these into one unit. Their allergen labels differ.
    mockUseFoodVariants.mockReturnValue({
      variants: [
        { ...loggedYogurt, id: 'other', allergens: ['egg'] },
        { ...loggedYogurt, id: 'logged', allergens: ['milk'] },
      ],
      isLoading: false,
      isError: false,
    });
    const ingredient = { ...loggedYogurt, variant_id: 'logged' };
    const screen = renderScreen({
      item: mealIngredientDraftToFoodInfo(ingredient),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
    });
    fireEvent.changeText(screen.getByTestId('quantity-input'), '150');
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        variant_id: 'logged',
        quantity: 150,
      }),
      ingredientIndex: 0,
    });
  });

  it('uses a different serving when the user explicitly picks it', () => {
    const screen = renderScreen({
      item: mealIngredientDraftToFoodInfo({
        ...loggedYogurt,
        variant_id: 'logged',
      }),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
    });
    fireEvent.press(screen.getByText('1 cup (100 kcal)'));
    fireEvent.press(screen.getByText('Add Food'));
    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        variant_id: 'variant-1',
        unit: 'cup',
        calories: 100,
      }),
      ingredientIndex: 0,
    });
  });

  it.each(['food-1', undefined])(
    'returns a nutrition adjustment without restoring a deleted variant (food %s)',
    (food_id) => {
      const ingredient = {
        ...loggedYogurt,
        food_id,
        custom_nutrients: { iodine: 3 },
        polyunsaturated_fat: 1,
      };
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(ingredient),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
        adjustedValues: {
          name: 'Yogurt',
          servingSize: '100',
          servingUnit: 'g',
          calories: '94',
          protein: '8',
          carbs: '4',
          fat: '2',
        },
        adjustedCustomNutrients: { iodine: 6 },
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: expect.objectContaining({
          ...ingredient,
          variant_id: undefined,
          calories: 94,
          protein: 8,
          custom_nutrients: { iodine: 6 },
        }),
        ingredientIndex: 0,
      });
    }
  );

  it.each(['food-1', undefined])(
    'keeps a logged ingredient without a variant when editing its amount (food %s)',
    (food_id) => {
      // food-1 has a different serving in the library. The other row lost both links.
      const ingredient = { ...loggedYogurt, food_id };
      const screen = renderScreen({
        item: mealIngredientDraftToFoodInfo(ingredient),
        pickerMode: 'meal-builder',
        ingredientIndex: 0,
      });
      fireEvent.changeText(screen.getByTestId('quantity-input'), '150');
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: { ...ingredient, quantity: 150 },
        ingredientIndex: 0,
      });
    }
  );

  it('stores a pending ingredient and pops back for local foods in meal-builder mode', async () => {
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-builder',
      returnDepth: 2,
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
        ingredient: expect.objectContaining({
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 1,
          unit: 'cup',
        }),
        ingredientIndex: undefined,
      });
    });
    expect(navigation.dispatch).toHaveBeenCalledWith({
      type: 'POP',
      payload: { count: 2 },
    });
    expect(mockAddEntry).not.toHaveBeenCalled();
  });

  it('saves external foods first and then stores the ingredient draft in meal-builder mode', async () => {
    mockSaveFoodAsync.mockResolvedValue({
      id: 'saved-food-1',
      name: 'Protein Bar',
      brand: 'Remote Brand',
      is_custom: false,
      default_variant: {
        id: 'saved-variant-1',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
    });

    const screen = renderScreen({
      item: baseExternalItem,
      pickerMode: 'meal-builder',
      returnDepth: 3,
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    });
    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        food_id: 'saved-food-1',
        variant_id: 'saved-variant-1',
        quantity: 1,
      }),
      ingredientIndex: undefined,
    });
    expect(navigation.dispatch).toHaveBeenCalledWith({
      type: 'POP',
      payload: { count: 3 },
    });
    expect(mockAddEntry).not.toHaveBeenCalled();
  });

  it('preserves converted nutrition when first adding an external converted unit to a meal', async () => {
    mockSaveFoodAsync.mockResolvedValue({
      id: 'saved-food-1',
      name: 'Protein Bar',
      brand: 'Remote Brand',
      is_custom: false,
      default_variant: {
        id: 'saved-variant-1',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
    });
    mockCreateVariant.mockResolvedValue({
      id: 'saved-variant-oz',
      food_id: 'saved-food-1',
      serving_size: '1',
      serving_unit: 'oz',
      calories: undefined,
      protein: undefined,
      carbs: undefined,
      fat: undefined,
    });

    const screen = renderScreen({
      item: baseExternalItem,
      pickerMode: 'meal-builder',
      adjustedValues: {
        name: 'Protein Bar',
        brand: 'Remote Brand',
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
        kind: 'draft',
        variant: {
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

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockCreateVariant).toHaveBeenCalledTimes(1);
    });

    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        food_id: 'saved-food-1',
        variant_id: 'saved-variant-oz',
        quantity: 1,
        unit: 'oz',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      }),
      ingredientIndex: undefined,
    });
  });

  it('does not pop when saving an external food fails and relies on the save-food toast', async () => {
    mockSaveFoodAsync.mockImplementation(async () => {
      mockToast.show({
        type: 'error',
        text1: 'Failed to save food',
        text2: 'Please try again.',
      });
      throw new Error('save failed');
    });

    const screen = renderScreen({
      item: baseExternalItem,
      pickerMode: 'meal-builder',
      returnDepth: 1,
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    });
    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to save food',
      text2: 'Please try again.',
    });
    expect(mockToast.show).not.toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to add food',
      text2: 'Please try again.',
    });
    expect(mockSetPendingMealIngredientSelection).not.toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('shows a fallback toast when draft building fails after an external save succeeds', async () => {
    mockSaveFoodAsync.mockResolvedValue({
      id: 'saved-food-1',
      name: 'Protein Bar',
      brand: 'Remote Brand',
      is_custom: false,
      default_variant: {
        id: 'saved-variant-1',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
    });
    mockBuildMealIngredientDraft.mockImplementationOnce(() => {
      throw new Error('bad draft');
    });

    const screen = renderScreen({
      item: baseExternalItem,
      pickerMode: 'meal-builder',
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    });
    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Failed to add food',
      text2: 'Please try again.',
    });
    expect(mockSetPendingMealIngredientSelection).not.toHaveBeenCalled();
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  const pestoMeal = {
    id: 'meal-pesto',
    user_id: 'user-1',
    name: 'Basil Pesto',
    description: null,
    notes: null,
    is_public: false,
    serving_size: 1,
    serving_unit: 'serving',
    total_servings: 4,
    created_at: '',
    updated_at: '',
    foods: [
      {
        id: 'mf-1',
        food_id: 'food-basil',
        variant_id: 'variant-basil',
        quantity: 100,
        unit: 'g',
        food_name: 'Basil',
        brand: null,
        serving_size: 100,
        serving_unit: 'g',
        calories: 400,
        protein: 8,
        carbs: 4,
        fat: 40,
      },
    ],
  };

  it('links a meal picked in meal-builder mode as a sub-meal', () => {
    const screen = renderScreen({
      item: mealToFoodInfo(pestoMeal),
      pickerMode: 'meal-builder',
      returnDepth: 1,
    });

    fireEvent.changeText(screen.getByTestId('quantity-input'), '2');
    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith({
      ingredient: expect.objectContaining({
        item_type: 'meal',
        child_meal_id: 'meal-pesto',
        food_name: 'Basil Pesto',
        quantity: 2,
        unit: 'serving',
        serving_size: 4,
        serving_unit: 'serving',
        calories: 400,
      }),
      ingredientIndex: undefined,
    });
    const ingredient =
      mockSetPendingMealIngredientSelection.mock.calls[0][0].ingredient;
    expect(ingredient.variant_id).toBeUndefined();
    expect(ingredient.food_id).toBeUndefined();
    expect(mockToast.show).not.toHaveBeenCalled();
  });

  it('starts a linked meal edit from the stored quantity', () => {
    const screen = renderScreen({
      item: mealToFoodInfo(pestoMeal),
      pickerMode: 'meal-builder',
      ingredientIndex: 0,
      returnDepth: 1,
      initialQuantity: 3,
    });

    expect(screen.getByTestId('quantity-input').props.value).toBe('3');
  });

  it('keeps the linked meal ingredient list read-only', () => {
    const screen = renderScreen({
      item: mealToFoodInfo(pestoMeal),
      pickerMode: 'meal-builder',
    });

    expect(
      screen.getByText(
        'Added as a linked meal. Changes to it update this meal.'
      )
    ).toBeTruthy();
    expect(screen.queryByLabelText('Add Food')).toBeNull();
  });

  it('rejects a meal in a recipe import picker', () => {
    const screen = renderScreen({
      item: mealToFoodInfo(pestoMeal),
      pickerMode: 'meal-builder',
      recipeImportTarget: {
        recipeId: 'r',
        ingredientIndex: 0,
        quantity: 1,
        unit: 'serving',
      },
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockToast.show).toHaveBeenCalledWith({
      type: 'error',
      text1: 'Meals not supported here',
      text2: 'Select a food instead of another meal.',
    });
    expect(mockSetPendingMealIngredientSelection).not.toHaveBeenCalled();
  });

  it('returns a local food assignment to the meal-plan editor', async () => {
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-plan',
      returnDepth: 2,
      mealPlanTarget: {
        dayOfWeek: 2,
        mealTypeId: 'lunch',
        mealTypeName: 'Lunch',
        assignmentIndex: 0,
      },
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSetPendingMealPlanSelection).toHaveBeenCalledWith({
        assignmentIndex: 0,
        assignment: expect.objectContaining({
          item_type: 'food',
          day_of_week: 2,
          meal_type_id: 'lunch',
          meal_type: 'Lunch',
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 1,
          unit: 'cup',
          nutrition: {
            servingSize: 1,
            calories: 100,
            protein: 15,
            carbs: 6,
            fat: 0,
          },
        }),
      });
    });
    expect(navigation.dispatch).toHaveBeenCalledWith({
      type: 'POP',
      payload: { count: 2 },
    });
    expect(mockAddEntry).not.toHaveBeenCalled();
  });

  it('evaluates an expression quantity before handing it to the meal-plan editor', async () => {
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-plan',
      returnDepth: 2,
      mealPlanTarget: {
        dayOfWeek: 2,
        mealTypeId: 'lunch',
        mealTypeName: 'Lunch',
        assignmentIndex: 0,
      },
    });

    fireEvent.changeText(screen.getByTestId('quantity-input'), '100/2');
    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockSetPendingMealPlanSelection).toHaveBeenCalledWith(
        expect.objectContaining({
          assignment: expect.objectContaining({
            item_type: 'food',
            quantity: 50,
            quantityText: '50',
          }),
        })
      );
    });
  });

  it('evaluates an expression quantity before handing a meal to the meal-plan editor', () => {
    const screen = renderScreen({
      item: baseMealItem,
      pickerMode: 'meal-plan',
      returnDepth: 2,
      mealPlanTarget: {
        dayOfWeek: 4,
        mealTypeId: 'dinner',
        mealTypeName: 'Dinner',
        assignmentIndex: 1,
      },
    });

    fireEvent.changeText(screen.getByTestId('quantity-input'), '2 + 1');
    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockSetPendingMealPlanSelection).toHaveBeenCalledWith(
      expect.objectContaining({
        assignment: expect.objectContaining({
          item_type: 'meal',
          quantity: 3,
          quantityText: '3',
        }),
      })
    );
  });

  it('returns a reusable meal assignment to the meal-plan editor', () => {
    const screen = renderScreen({
      item: baseMealItem,
      pickerMode: 'meal-plan',
      returnDepth: 2,
      mealPlanTarget: {
        dayOfWeek: 4,
        mealTypeId: 'dinner',
        mealTypeName: 'Dinner',
        assignmentIndex: 1,
      },
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockSetPendingMealPlanSelection).toHaveBeenCalledWith({
      assignmentIndex: 1,
      assignment: expect.objectContaining({
        item_type: 'meal',
        day_of_week: 4,
        meal_type_id: 'dinner',
        meal_type: 'Dinner',
        meal_id: 'meal-1',
        meal_name: 'Breakfast Meal',
        quantity: 1,
        unit: 'serving',
        nutrition: {
          servingSize: 1,
          calories: 450,
          protein: 25,
          carbs: 40,
          fat: 18,
        },
      }),
    });
    expect(mockToast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'Meals not supported here' })
    );
  });

  it('hands a food and its amount back to the NFC tag form', async () => {
    consumePendingActionTagSelection();
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'action-tag',
      returnDepth: 2,
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() =>
      expect(navigation.dispatch).toHaveBeenCalledWith({
        type: 'POP',
        payload: { count: 2 },
      })
    );
    expect(consumePendingActionTagSelection()).toEqual({
      kind: 'food',
      foodId: 'food-1',
      variantId: 'variant-1',
      name: 'Greek Yogurt',
      quantity: 1,
      unit: 'cup',
    });
    expect(mockAddEntry).not.toHaveBeenCalled();
  });

  it('hands a gram-based meal back to the NFC tag form in its own unit', () => {
    consumePendingActionTagSelection();
    const screen = renderScreen({
      item: { ...baseMealItem, servingSize: 200, servingUnit: 'g' },
      pickerMode: 'action-tag',
      returnDepth: 2,
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(consumePendingActionTagSelection()).toEqual(
      expect.objectContaining({
        kind: 'meal',
        mealId: 'meal-1',
        name: 'Breakfast Meal',
        unit: 'g',
      })
    );
    expect(mockAddMeal).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'Meals not supported here' })
    );
  });

  it('hands a meal back to the water container form (#2898)', () => {
    consumePendingContainerLinkSelection();
    const screen = renderScreen({
      item: baseMealItem,
      pickerMode: 'container-link',
      returnDepth: 2,
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(consumePendingContainerLinkSelection()).toEqual(
      expect.objectContaining({
        kind: 'meal',
        mealId: 'meal-1',
        name: 'Breakfast Meal',
        unit: 'serving',
      })
    );
    expect(mockAddMeal).not.toHaveBeenCalled();
    expect(mockToast.show).not.toHaveBeenCalledWith(
      expect.objectContaining({ text1: 'Meals not supported here' })
    );
  });

  it('hides diary-only controls in meal-builder mode', () => {
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-builder',
    });

    expect(screen.queryByText('Date')).toBeNull();
    expect(screen.queryByText('Meal')).toBeNull();
  });

  it('hides diary-only controls in meal-plan mode', () => {
    const screen = renderScreen({
      item: baseLocalItem,
      pickerMode: 'meal-plan',
      mealPlanTarget: {
        dayOfWeek: 1,
        mealTypeId: 'meal-1',
        mealTypeName: 'Breakfast',
      },
    });

    expect(screen.queryByText('Date')).toBeNull();
    expect(screen.queryByText('Meal')).toBeNull();
  });

  it('preserves the saved quantity when editing a meal ingredient draft', () => {
    const screen = renderScreen({
      item: {
        ...baseLocalItem,
        originalItem: {
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: 2.5,
        },
      },
      pickerMode: 'meal-builder',
    });

    expect(screen.getByDisplayValue('2.5')).toBeTruthy();
  });

  it('pre-selects a mealTypeId passed through navigation and sends it in the payload', () => {
    // Two visible meal types; the route pins the custom one.
    mockUseMealTypes.mockReturnValue({
      mealTypes: [
        { id: 'meal-1', name: 'breakfast', is_visible: true, sort_order: 1 },
        {
          id: 'custom-pw',
          name: 'Pre-Workout',
          is_visible: true,
          sort_order: 0,
        },
      ] as any,
      defaultMealTypeId: 'meal-1',
      isLoading: false,
      isError: false,
    });

    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-05-15',
      mealTypeId: 'custom-pw',
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_type_id: 'custom-pw',
        meal_type: 'Pre-Workout',
      })
    );
  });

  it('keeps a custom category named Lunch distinct from the system lunch', () => {
    // A CUSTOM category named "Lunch" (user-owned) stays its own option with
    // its own canonical id; the system "lunch" keeps its id. Both render the
    // same English label, so the distinction is asserted via the payload id.
    mockUseMealTypes.mockReturnValue({
      mealTypes: [
        {
          id: 'sys-l',
          name: 'lunch',
          user_id: null,
          is_visible: true,
          sort_order: 1,
        },
        {
          id: 'custom-l',
          name: 'Lunch',
          user_id: 'user1',
          is_visible: true,
          sort_order: 0,
        },
      ] as any,
      defaultMealTypeId: 'sys-l',
      isLoading: false,
      isError: false,
    });

    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-05-15',
      mealTypeId: 'custom-l',
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_type_id: 'custom-l',
        meal_type: 'Lunch',
      })
    );
  });

  it('dispatches addMeal when logging a meal item (not addEntry)', () => {
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [],
      isLoading: false,
      isError: false,
    } as any);

    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'meal-1',
        meal_type: 'breakfast',
        meal_type_id: 'meal-1',
        entry_date: '2026-05-15',
        name: 'Breakfast Meal',
        quantity: 1,
        unit: 'serving',
      })
    );
    expect(mockAddMeal.mock.calls[0][0]).not.toHaveProperty('foods');
    expect(mockAddEntry).not.toHaveBeenCalled();
  });

  it('logs a meal with customizedFoods passed through navigation params', () => {
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [],
      isLoading: false,
      isError: false,
    } as any);

    const customizedFoods: MealFood[] = [
      {
        id: 'mf-1',
        meal_id: 'meal-1',
        food_id: 'food-1',
        name: 'Oats',
        food_name: 'Oats',
        brand: null,
        quantity: 50,
        unit: 'g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 389,
        protein: 16.9,
        carbs: 66.3,
        fat: 6.9,
      },
    ];

    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: customizedFoods,
        },
      },
      customizedFoods,
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'meal-1',
        foods: [
          expect.objectContaining({
            food_id: 'food-1',
            quantity: 50,
            unit: 'g',
          }),
        ],
      })
    );
  });

  it('resets edits from the meal screen back to the saved ingredients', () => {
    const oats: MealFood = {
      id: 'mf-1',
      meal_id: 'meal-1',
      food_id: 'food-1',
      name: 'Oats',
      food_name: 'Oats',
      brand: null,
      quantity: 100,
      unit: 'g',
      serving_size: 100,
      serving_unit: 'g',
      calories: 389,
      protein: 16.9,
      carbs: 66.3,
      fat: 6.9,
    };

    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: [oats],
        },
      },
      customizedFoods: [{ ...oats, quantity: 50 }],
      date: '2026-05-15',
    });

    expect(screen.getByText('50 g')).toBeTruthy();
    fireEvent.press(screen.getByText('Reset'));
    expect(screen.queryByText('Reset')).toBeNull();
    // The list shows the saved amount again, matching what will be logged.
    expect(screen.queryByText('50 g')).toBeNull();
    expect(screen.getByText('100 g')).toBeTruthy();

    fireEvent.press(screen.getByText('Add Meal'));

    // The saved meal is logged as it is, so no ingredient list is sent.
    expect(mockAddMeal.mock.calls[0][0].foods).toBeUndefined();
  });

  it('allows adjusting ingredient quantity via modal before logging', () => {
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [],
      isLoading: false,
      isError: false,
    } as any);

    const initialFoods: MealFood[] = [
      {
        id: 'mf-1',
        meal_id: 'meal-1',
        food_id: 'food-1',
        name: 'Rolled Oats',
        food_name: 'Rolled Oats',
        brand: null,
        quantity: 100,
        unit: 'g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 389,
        protein: 16.9,
        carbs: 66.3,
        fat: 6.9,
      },
    ];

    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: initialFoods,
        },
      },
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Rolled Oats'));

    const stepperInput = screen.getByDisplayValue('100');
    fireEvent.changeText(stepperInput, '150');

    fireEvent.press(screen.getByText('Apply'));

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'meal-1',
        foods: [
          expect.objectContaining({
            food_id: 'food-1',
            quantity: 150,
            unit: 'g',
          }),
        ],
      })
    );
  });

  it('allows switching an ingredient to a saved portion before logging', () => {
    // food-1's saved variants (beforeEach) include "1 cup" (variant-1). Only
    // saved portions are offered: logging re-reads nutrition by variant id.

    const initialFoods: MealFood[] = [
      {
        id: 'mf-1',
        meal_id: 'meal-1',
        food_id: 'food-1',
        name: 'Rolled Oats',
        food_name: 'Rolled Oats',
        brand: null,
        quantity: 100,
        unit: 'g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 389,
        protein: 16.9,
        carbs: 66.3,
        fat: 6.9,
      },
    ];

    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: initialFoods,
        },
      },
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Rolled Oats'));

    const ozCountBefore = screen.queryAllByText('oz').length;
    fireEvent.press(screen.getByLabelText('Change unit'));

    expect(screen.queryAllByText('oz')).toHaveLength(ozCountBefore);
    fireEvent.press(screen.getByText('1 cup'));

    fireEvent.press(screen.getByText('Apply'));

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'meal-1',
        foods: [
          expect.objectContaining({
            food_id: 'food-1',
            variant_id: 'variant-1',
            quantity: 1,
            unit: 'cup',
            serving_unit: 'cup',
          }),
        ],
      })
    );
  });

  it('allows removing an ingredient from a meal before logging', () => {
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [],
      isLoading: false,
      isError: false,
    } as any);

    const initialFoods: MealFood[] = [
      {
        id: 'mf-1',
        meal_id: 'meal-1',
        food_id: 'food-1',
        name: 'Rolled Oats',
        food_name: 'Rolled Oats',
        brand: null,
        quantity: 100,
        unit: 'g',
        serving_size: 100,
        serving_unit: 'g',
        calories: 389,
        protein: 16.9,
        carbs: 66.3,
        fat: 6.9,
      },
      {
        id: 'mf-2',
        meal_id: 'meal-1',
        food_id: 'food-2',
        name: 'Whole Milk',
        food_name: 'Whole Milk',
        brand: null,
        quantity: 200,
        unit: 'ml',
        serving_size: 200,
        serving_unit: 'ml',
        calories: 122,
        protein: 6.8,
        carbs: 9.6,
        fat: 6.6,
      },
    ];

    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: initialFoods,
        },
      },
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Whole Milk'));

    fireEvent.press(screen.getByText('Remove from Meal'));

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({
        meal_template_id: 'meal-1',
        foods: [
          expect.objectContaining({
            food_id: 'food-1',
            quantity: 100,
          }),
        ],
      })
    );
    expect(mockAddMeal.mock.calls[0][0].foods).toHaveLength(1);
  });

  it('does not offer removing the only ingredient of a meal', () => {
    const screen = renderScreen({
      item: {
        ...baseMealItem,
        originalItem: {
          id: 'meal-1',
          name: 'Breakfast Meal',
          foods: [
            {
              id: 'mf-1',
              meal_id: 'meal-1',
              food_id: 'food-1',
              name: 'Rolled Oats',
              food_name: 'Rolled Oats',
              brand: null,
              quantity: 100,
              unit: 'g',
              serving_size: 100,
              serving_unit: 'g',
              calories: 389,
              protein: 16.9,
              carbs: 66.3,
              fat: 6.9,
            },
          ],
        },
      },
      date: '2026-05-15',
    });

    fireEvent.press(screen.getByText('Rolled Oats'));

    expect(screen.getByText('Apply')).toBeTruthy();
    expect(screen.queryByText('Remove from Meal')).toBeNull();
  });

  it('sends the entry note when logging a meal item', () => {
    // Meals build their payload through buildFoodEntryMealPayload, which used
    // to have no notes field — so the note field was editable but discarded.
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [],
      isLoading: false,
      isError: false,
    } as any);

    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-05-15',
    });

    fireEvent.changeText(
      screen.getByLabelText('Note for this entry'),
      'half portion'
    );
    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockAddMeal).toHaveBeenCalledWith(
      expect.objectContaining({ notes: 'half portion' })
    );
  });

  it('preserves numeric-string meal quantities and serving units when reopening an ingredient draft', () => {
    const screen = renderScreen({
      item: {
        ...baseLocalItem,
        originalItem: {
          food_id: 'food-1',
          variant_id: 'variant-1',
          quantity: '2.5',
          unit: '',
          serving_unit: 'oz',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        },
      },
      pickerMode: 'meal-builder',
    });

    expect(screen.getByDisplayValue('2.5')).toBeTruthy();
  });

  it('keeps the normal log-entry path and diary controls outside meal-builder mode', () => {
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
    });

    expect(screen.getByText('Date')).toBeTruthy();
    expect(screen.getByText('Meal')).toBeTruthy();
    expect(screen.getByText(/· 1 cup per serving/)).toBeTruthy();

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockAddEntry).toHaveBeenCalledWith({
      saveFoodPayload: undefined,
      createEntryPayload: {
        meal_type_id: 'meal-1',
        quantity: 1,
        unit: 'cup',
        entry_date: '2026-04-23',
        entry_time: null,
        notes: null,
        food_id: 'food-1',
        variant_id: 'variant-1',
      },
    });
    expect(mockSetPendingMealIngredientSelection).not.toHaveBeenCalled();
  });

  it('returns to the diary root after a plain log-entry add', () => {
    // Regression: the log-entry success handler must fall through to
    // popToTop when no returnDepth param is set — reading the defaulted
    // `returnDepth` local (?? 1) instead turned every plain add into a
    // one-screen pop.
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
    });

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockPopToTop).toHaveBeenCalledTimes(1);
    expect(mockPop).not.toHaveBeenCalled();
    expect(navigation.dispatch).toHaveBeenCalledWith({ type: 'POP_TO_TOP' });
  });

  it('pops back one screen after an add launched with a basket returnDepth', () => {
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
      returnDepth: 1,
    });

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockPop).toHaveBeenCalledWith(1);
    expect(mockPopToTop).not.toHaveBeenCalled();
  });

  it('returns to the diary root after a plain meal add', () => {
    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-04-23',
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockInvalidateMealCache).toHaveBeenCalled();
    expect(mockPopToTop).toHaveBeenCalledTimes(1);
    expect(mockPop).not.toHaveBeenCalled();
  });

  it('pops back one screen after a meal add launched with a basket returnDepth', () => {
    const screen = renderScreen({
      item: baseMealItem,
      date: '2026-04-23',
      returnDepth: 1,
    });

    fireEvent.press(screen.getByText('Add Meal'));

    expect(mockPop).toHaveBeenCalledWith(1);
    expect(mockPopToTop).not.toHaveBeenCalled();
  });

  it('pops to the named returnRoute after a log-entry add launched from a meal view', () => {
    // A meal-type view passes returnRoute so a logged food returns to it rather
    // than the diary root.
    mockNavigation.getState.mockReturnValueOnce(
      navStateFromRoutes([
        'Tabs',
        'MealTypeDetail',
        'FoodSearch',
        'FoodEntryAdd',
      ])
    );
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
      returnRoute: 'MealTypeDetail',
    });

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockPopTo).toHaveBeenCalledWith(
      'MealTypeDetail',
      { date: '2026-04-23' },
      { merge: true }
    );
    expect(mockPopToTop).not.toHaveBeenCalled();
    expect(mockPop).not.toHaveBeenCalled();
  });

  it('keeps a basket alive over a named returnRoute', () => {
    // A basket in progress (returnDepth) must return to FoodSearch, so it wins
    // over a named returnRoute.
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
      returnDepth: 1,
      returnRoute: 'MealTypeDetail',
    });

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockPop).toHaveBeenCalledWith(1);
    expect(mockPopTo).not.toHaveBeenCalled();
    expect(mockPopToTop).not.toHaveBeenCalled();
  });

  it('shows grams for a grouped local portion instead of only the named unit', () => {
    mockUseFoodVariants.mockReturnValueOnce({
      variants: [
        {
          id: 'variant-piece',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'piece',
          calories: 100,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
        {
          id: 'variant-grams',
          food_id: 'food-1',
          serving_size: 15,
          serving_unit: 'g',
          calories: 100,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
      ],
      isLoading: false,
      isError: false,
    } as any);

    const screen = renderScreen({
      item: {
        ...baseLocalItem,
        servingUnit: 'piece',
        variantId: 'variant-piece',
      },
      date: '2026-04-23',
    });

    expect(screen.getByText('piece (15 g)')).toBeTruthy();
    expect(screen.getByText(/piece \(15 g\) per serving/)).toBeTruthy();
  });

  it('keeps a 100 g reference available alongside a named local portion', () => {
    mockUseFoodVariants.mockReturnValue({
      variants: [
        {
          id: 'variant-portion',
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'portion',
          serving_description: 'portion (150 g)',
          calories: 180,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
        {
          id: 'variant-reference',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          serving_description: '100 g',
          calories: 120,
          protein: 10,
          carbs: 4,
          fat: 0,
        },
        {
          id: 'variant-portion-grams',
          food_id: 'food-1',
          serving_size: 150,
          serving_unit: 'g',
          serving_description: '150 g',
          calories: 180,
          protein: 15,
          carbs: 6,
          fat: 0,
        },
      ],
      isLoading: false,
      isError: false,
    } as any);

    const screen = renderScreen({
      item: {
        ...baseLocalItem,
        servingSize: 100,
        servingUnit: 'g',
        servingDescription: '100 g',
        calories: 120,
        protein: 10,
        carbs: 4,
        fat: 0,
        variantId: 'variant-reference',
      },
      date: '2026-04-23',
    });

    expect(screen.getByLabelText('Select Serving')).toBeTruthy();
    expect(screen.getByText('1 portion (150 g) (180 kcal)')).toBeTruthy();
    expect(screen.getByText('100 g (120 kcal)')).toBeTruthy();
  });

  it('keeps converted local units in the adjust flow and logs the returned variant', async () => {
    const screen = renderScreen({
      item: baseLocalItem,
      date: '2026-04-23',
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

    fireEvent.press(screen.getByText('Add Food'));

    expect(mockAddEntry).toHaveBeenCalledWith({
      saveFoodPayload: undefined,
      createEntryPayload: expect.objectContaining({
        meal_type_id: 'meal-1',
        quantity: 1,
        unit: 'oz',
        entry_date: '2026-04-23',
        food_id: 'food-1',
        variant_id: 'variant-oz',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
      }),
    });
    expect(screen.queryByText('Create Draft Unit')).toBeNull();
  });

  it('switches a saved external draft unit into the local logging flow', async () => {
    mockSaveFoodAsync.mockResolvedValue({
      id: 'saved-food-1',
      name: 'Protein Bar',
      brand: 'Remote Brand',
      is_custom: false,
      default_variant: {
        id: 'saved-variant-1',
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
      },
    });
    mockCreateVariant.mockResolvedValue({
      id: 'saved-variant-oz',
      food_id: 'saved-food-1',
      serving_size: 1,
      serving_unit: 'oz',
      calories: 120,
      protein: 10,
      carbs: 8,
      fat: 4,
    });

    const screen = renderScreen({
      item: baseExternalItem,
      date: '2026-04-23',
      adjustedValues: {
        name: 'Protein Bar',
        brand: 'Remote Brand',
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
        addedSugars: '',
      },
      adjustedUnitSelection: {
        kind: 'draft',
        variant: {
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

    expect(screen.getByText(/1 oz per serving/)).toBeTruthy();

    pressActionByAccessibilityLabel(screen, navigation, 'Save Food');

    await waitFor(() => {
      expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(mockCreateVariant).toHaveBeenCalledWith({
        food_id: 'saved-food-1',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
        dietary_fiber: undefined,
        saturated_fat: undefined,
        polyunsaturated_fat: undefined,
        monounsaturated_fat: undefined,
        sodium: undefined,
        sugars: undefined,
        trans_fat: undefined,
        potassium: undefined,
        calcium: undefined,
        iron: undefined,
        cholesterol: undefined,
        vitamin_a: undefined,
        vitamin_c: undefined,
        caffeine_mg: 0,
        water_ml: 0,
        alcohol_g: 0,
        glycemic_index: undefined,
        custom_nutrients: undefined,
        source: undefined,
        ai_confidence: undefined,
      });
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockAddEntry).toHaveBeenCalledWith({
        saveFoodPayload: undefined,
        createEntryPayload: {
          meal_type_id: 'meal-1',
          quantity: 1,
          unit: 'oz',
          entry_date: '2026-04-23',
          entry_time: null,
          notes: null,
          food_id: 'saved-food-1',
          variant_id: 'saved-variant-oz',
        },
      });
    });
    expect(mockSaveFoodAsync).toHaveBeenCalledTimes(1);
    expect(mockAddEntryAsync).not.toHaveBeenCalled();
  });

  it('chains save and create-variant when an external converted unit is selected', async () => {
    const screen = renderScreen({
      item: baseExternalItem,
      date: '2026-04-23',
      adjustedValues: {
        name: 'Protein Bar',
        brand: 'Remote Brand',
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
        kind: 'draft',
        variant: {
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

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockAddEntryAsync).toHaveBeenCalledWith({
        saveFoodPayload: expect.objectContaining({
          name: 'Protein Bar',
          brand: 'Remote Brand',
          serving_size: 1,
          serving_unit: 'bar',
          calories: 200,
          protein: 20,
          carbs: 22,
          fat: 7,
        }),
        saveThenCreateVariantPayload: expect.objectContaining({
          serving_size: 1,
          serving_unit: 'oz',
          calories: 120,
          protein: 10,
          carbs: 8,
          fat: 4,
        }),
        createEntryPayload: {
          meal_type_id: 'meal-1',
          quantity: 1,
          unit: 'oz',
          entry_date: '2026-04-23',
          entry_time: null,
          notes: null,
        },
      });
    });
  });

  it.each([
    'unchanged',
    'switch-before-submit',
    'switch-during-submit',
    'removed-equivalents',
    'no-equivalents',
    'pending-variant-writes',
  ] as const)(
    'deferred equivalent submission lifecycle: %s',
    async (scenario) => {
      mockUseAddFoodEntry.mockImplementation(
        jest.requireActual<typeof import('../../src/hooks/useAddFoodEntry')>(
          '../../src/hooks/useAddFoodEntry'
        ).useAddFoodEntry
      );

      const foodEntriesApi = jest.requireActual<
        typeof import('../../src/services/api/foodEntriesApi')
      >('../../src/services/api/foodEntriesApi');

      const first = {
        serving_size: 1,
        serving_unit: 'bar',
        calories: 200,
        protein: 20,
        carbs: 22,
        fat: 7,
        sodium: 20,
        custom_nutrients: {
          Magnesium: 60,
          'Vitamin E': 3.72,
          Selenium: 0.000042,
        },
      };

      const second = {
        ...first,
        serving_size: 100,
        serving_unit: 'g',
        calories: 400,
        protein: 40,
        carbs: 44,
        fat: 14,
        sodium: 80,
        custom_nutrients: {
          Magnesium: 120,
          'Vitamin E': 7.44,
          Selenium: 0.000084,
        },
      };

      const storedFirst = {
        ...first,
        id: 'saved-variant-a',
        food_id: 'saved-food',
      };

      const storedSecond = {
        ...second,
        id: 'saved-variant-b',
        food_id: 'saved-food',
      };

      const savedFood: FoodItem = {
        id: 'saved-food',
        name: 'Protein Bar',
        brand: 'Remote Brand',
        is_custom: true,
        default_variant: storedFirst,
      };

      const equivalents = [
        { serving_size: 50, serving_unit: 'g' },
        { serving_size: 0.05, serving_unit: 'kg' },
      ];

      let finishSave!: (food: FoodItem) => void;
      const finishVariantWrites: (() => void)[] = [];

      const save = jest.spyOn(foodsApi, 'saveFood').mockImplementation(
        () =>
          new Promise<FoodItem>((resolve) => {
            finishSave = resolve;
          })
      );

      const fetchVariants = jest
        .spyOn(foodsApi, 'fetchFoodVariants')
        .mockResolvedValue([storedFirst, storedSecond]);

      const create = jest
        .spyOn(foodsApi, 'createFoodVariant')
        .mockImplementation((payload) => {
          const variant = {
            ...payload,
            id: `equivalent-${payload.serving_unit}`,
          };

          if (scenario === 'pending-variant-writes') {
            return new Promise((resolve) => {
              finishVariantWrites.push(() => resolve(variant));
            });
          }

          return Promise.resolve(variant);
        });

      const createEntry = jest
        .spyOn(foodEntriesApi, 'createFoodEntry')
        .mockImplementation(async (payload) => ({
          id: 'entry-1',
          food_id: payload.food_id,
          variant_id: payload.variant_id,
          entry_date: payload.entry_date,
          meal_type: 'breakfast',
          quantity: payload.quantity,
          unit: payload.unit,
          serving_size: 1,
          calories: 200,
        }));

      const params: RootStackParamList['FoodEntryAdd'] = {
        item: {
          ...baseExternalItem,
          variantId: 'ext-0',
          customNutrients: first.custom_nutrients,
          externalVariants: [first, second],
        },
        date: '2026-04-23',
        adjustedCustomNutrients: first.custom_nutrients,
        pendingEquivalents:
          scenario === 'no-equivalents' ? undefined : equivalents,
      };

      const tree = (nextParams: RootStackParamList['FoodEntryAdd']) => (
        <QueryClientProvider client={mockRecipeClient}>
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: nextParams,
              }}
            />
          </SafeAreaProvider>
        </QueryClientProvider>
      );

      try {
        const view = render(tree(params));

        if (scenario === 'removed-equivalents') {
          // Simulate clearing consumed navigation params, then
          // returning from a second edit with no equivalents.
          view.rerender(
            tree({
              ...params,
              adjustedCustomNutrients: undefined,
              pendingEquivalents: undefined,
            })
          );
          view.rerender(
            tree({
              ...params,
              adjustedCustomNutrients: {
                ...first.custom_nutrients,
              },
              pendingEquivalents: undefined,
            })
          );
        }

        const switchServing = () => {
          fireEvent.press(view.getAllByText('100 g (400 kcal)')[0]);
        };

        if (scenario === 'switch-before-submit') {
          switchServing();
        }

        fireEvent.press(view.getByText('Add Food'));

        await waitFor(() => {
          expect(save).toHaveBeenCalledTimes(1);
        });

        const submitted = scenario === 'switch-before-submit' ? second : first;

        expect(save.mock.calls[0]?.[0]).toEqual(
          expect.objectContaining({
            calories: submitted.calories,
            protein: submitted.protein,
            custom_nutrients: submitted.custom_nutrients,
          })
        );

        if (scenario === 'switch-during-submit') {
          switchServing();
        }

        await act(async () => {
          finishSave(savedFood);
        });

        await waitFor(() => {
          expect(createEntry).toHaveBeenCalledTimes(1);
        });

        if (scenario === 'pending-variant-writes') {
          await waitFor(() => {
            expect(create).toHaveBeenCalledTimes(2);
          });

          await act(async () => {});

          expect(
            mockRecipeClient
              .getMutationCache()
              .getAll()
              .some((mutation) => mutation.state.status === 'pending')
          ).toBe(true);

          await act(async () => {
            finishVariantWrites.forEach((finish) => finish());
          });
        }

        await waitFor(() => {
          expect(navigation.dispatch).toHaveBeenCalled();
        });

        if (
          scenario === 'switch-before-submit' ||
          scenario === 'removed-equivalents' ||
          scenario === 'no-equivalents'
        ) {
          expect(create).not.toHaveBeenCalled();
        } else {
          expect(create).toHaveBeenCalledTimes(2);

          for (const equivalent of equivalents) {
            expect(create).toHaveBeenCalledWith(
              expect.objectContaining({
                food_id: 'saved-food',
                ...equivalent,
                calories: first.calories,
                protein: first.protein,
                carbs: first.carbs,
                fat: first.fat,
                sodium: first.sodium,
                custom_nutrients: first.custom_nutrients,
              })
            );
          }
        }
      } finally {
        await act(async () => {
          finishVariantWrites.forEach((finish) => finish());
        });
        save.mockRestore();
        fetchVariants.mockRestore();
        create.mockRestore();
        createEntry.mockRestore();
      }
    }
  );

  it.each([
    {
      label: 'populated nutrients',
      nutrients: { Magnesium: 60, 'Vitamin E': 3.72 },
    },
    {
      label: 'zero and small values',
      nutrients: { Magnesium: 0, Selenium: 0.000042 },
    },
    {
      label: 'missing nutrients',
      nutrients: null,
    },
  ])(
    'preserves custom nutrients in deferred equivalent variants: $label',
    async ({ nutrients }) => {
      const equivalents = [
        { serving_size: 100, serving_unit: 'g' },
        { serving_size: 0.1, serving_unit: 'kg' },
      ];
      const screen = renderScreen({
        item: {
          ...baseExternalItem,
          customNutrients: { Magnesium: 65 },
        },
        date: '2026-04-23',
        adjustedCustomNutrients: nutrients,
        pendingEquivalents: equivalents,
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith(
          expect.objectContaining({ pendingEquivalents: undefined })
        );
      });
      pressActionByAccessibilityLabel(screen, navigation, 'Adjust nutrition');
      expect(navigation.navigate).toHaveBeenCalledWith(
        'FoodForm',
        expect.objectContaining({
          initialEquivalents: equivalents,
          customNutrients: nutrients,
          selectedUnitSelection: expect.objectContaining({
            variant: expect.objectContaining({ custom_nutrients: nutrients }),
          }),
        })
      );
      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() => {
        expect(mockAddEntry).toHaveBeenCalledTimes(1);
        expect(mockAddEntry).toHaveBeenCalledWith(
          expect.objectContaining({
            deferredEquivalentVariants: equivalents.map((equivalent) =>
              expect.objectContaining({
                ...equivalent,
                calories: 200,
                custom_nutrients: nutrients ?? undefined,
              })
            ),
          })
        );
      });
    }
  );

  it('keeps standard and custom nutrients aligned for a grouped external variant', async () => {
    const originalVariant = {
      serving_size: 1,
      serving_unit: 'bar',
      calories: 200,
      protein: 20,
      carbs: 22,
      fat: 7,
      is_default: true,
      custom_nutrients: { Magnesium: 65 },
    };

    const groupedVariant = {
      ...originalVariant,
      calories: 195,
      is_default: false,
      custom_nutrients: { Magnesium: 60 },
    };

    const screen = renderScreen({
      item: {
        ...baseExternalItem,
        variantId: 'ext-0',
        customNutrients: originalVariant.custom_nutrients,
        externalVariants: [originalVariant, groupedVariant],
      },
      date: '2026-04-23',
      adjustedUnitSelection: {
        kind: 'existing',
        variant: {
          ...groupedVariant,
          id: 'ext-1',
        },
      },
    });

    await waitFor(() => {
      expect(navigation.setParams).toHaveBeenCalledWith({
        adjustedValues: undefined,
        adjustedUnitSelection: undefined,
      });
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          saveFoodPayload: expect.objectContaining({
            serving_size: 1,
            serving_unit: 'bar',
            calories: 195,
            custom_nutrients: { Magnesium: 60 },
          }),
        })
      );
    });
  });

  it('preserves distinct custom nutrients in base food and draft variant payloads', async () => {
    const screen = renderScreen({
      item: {
        ...baseExternalItem,
        customNutrients: {
          Magnesium: 65,
          'Vitamin E': 6.2,
        },
      },
      date: '2026-04-23',
      adjustedValues: {
        name: 'Protein Bar',
        brand: 'Remote Brand',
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
        kind: 'draft',
        variant: {
          serving_size: 1,
          serving_unit: 'oz',
          calories: 120,
          protein: 10,
          carbs: 8,
          fat: 4,
          custom_nutrients: {
            Magnesium: 39,
            'Vitamin E': 3.72,
          },
        },
      },
    });

    await waitFor(() => {
      expect(navigation.setParams).toHaveBeenCalledWith({
        adjustedValues: undefined,
        adjustedUnitSelection: undefined,
      });
    });

    fireEvent.press(screen.getByText('Add Food'));

    await waitFor(() => {
      expect(mockAddEntryAsync).toHaveBeenCalledWith({
        saveFoodPayload: expect.objectContaining({
          name: 'Protein Bar',
          brand: 'Remote Brand',
          serving_size: 1,
          serving_unit: 'bar',
          calories: 200,
          protein: 20,
          carbs: 22,
          fat: 7,
          custom_nutrients: {
            Magnesium: 65,
            'Vitamin E': 6.2,
          },
        }),
        saveThenCreateVariantPayload: expect.objectContaining({
          serving_size: 1,
          serving_unit: 'oz',
          calories: 120,
          protein: 10,
          carbs: 8,
          fat: 4,
          custom_nutrients: {
            Magnesium: 39,
            'Vitamin E': 3.72,
          },
        }),
        createEntryPayload: {
          meal_type_id: 'meal-1',
          quantity: 1,
          unit: 'oz',
          entry_date: '2026-04-23',
          entry_time: null,
          notes: null,
        },
      });
    });
  });

  describe('draft adjustedUnitSelection handling', () => {
    // Use a stable variants array so the useFoodVariants mock doesn't create a
    // new array reference on every render (which would cause the adjustedUnitSelection
    // useEffect to loop via the localUnitVariants dependency).
    const stableVariants = [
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
    ];

    beforeEach(() => {
      mockUseFoodVariants.mockImplementation((foodId, options) => ({
        variants:
          foodId === 'food-1' && options?.enabled !== false
            ? (stableVariants as any)
            : undefined,
        isLoading: false,
        isError: false,
      }));
    });

    const draftAdjustedValues = {
      name: 'Greek Yogurt',
      brand: 'Sparky',
      servingSize: '30',
      servingUnit: 'mg',
      calories: '50',
      protein: '5',
      carbs: '3',
      fat: '2',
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
    };

    // A local food switched to oz, an unsaved unit, picked for an NFC tag.
    const pickConvertedUnitForTag = async (
      extraParams: Record<string, unknown> = {}
    ) => {
      consumePendingActionTagSelection();
      mockCreateVariant.mockResolvedValue({
        id: 'variant-oz-new',
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
        calories: 120,
        protein: 10,
        carbs: 8,
        fat: 4,
      });
      const screen = renderScreen({
        item: baseLocalItem,
        pickerMode: 'action-tag',
        returnDepth: 2,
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
          kind: 'draft',
          variant: {
            serving_size: 1,
            serving_unit: 'oz',
            calories: 120,
            protein: 10,
            carbs: 8,
            fat: 4,
          },
        },
        ...extraParams,
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith(
          expect.objectContaining({
            adjustedValues: undefined,
            adjustedUnitSelection: undefined,
          })
        );
      });

      fireEvent.press(screen.getByText('Add Food'));
      await waitFor(() => expect(mockCreateVariant).toHaveBeenCalledTimes(1));
    };

    it('saves a converted unit as a serving before handing a local food to the NFC tag form', async () => {
      await pickConvertedUnitForTag();

      await waitFor(() =>
        expect(navigation.dispatch).toHaveBeenCalledWith({
          type: 'POP',
          payload: { count: 2 },
        })
      );
      expect(mockCreateVariant).toHaveBeenCalledWith(
        expect.objectContaining({
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'oz',
          calories: 120,
          protein: 10,
          carbs: 8,
          fat: 4,
        })
      );
      expect(consumePendingActionTagSelection()).toEqual(
        expect.objectContaining({
          kind: 'food',
          foodId: 'food-1',
          variantId: 'variant-oz-new',
          unit: 'oz',
        })
      );
      expect(mockAddEntry).not.toHaveBeenCalled();
    });

    it('drops the NFC tag pick when the screen was left while the serving saved', async () => {
      navigation.isFocused.mockReturnValueOnce(false);

      await pickConvertedUnitForTag();

      await waitFor(() => expect(navigation.isFocused).toHaveBeenCalled());
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(consumePendingActionTagSelection()).toBeNull();
    });

    // The saved cup serving with its nutrition adjusted to `calories`.
    const pickAdjustedServingForTag = async (
      calories: string,
      extraParams: Record<string, unknown> = {}
    ) => {
      consumePendingActionTagSelection();
      const screen = renderScreen({
        item: baseLocalItem,
        pickerMode: 'action-tag',
        returnDepth: 2,
        adjustedValues: {
          ...draftAdjustedValues,
          servingSize: '1',
          servingUnit: 'cup',
          calories,
          protein: '15',
          carbs: '6',
          fat: '0',
          caffeineMg: '',
          waterMl: '',
          alcoholG: '',
          addedSugars: '',
        },
        ...extraParams,
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith(
          expect.objectContaining({ adjustedValues: undefined })
        );
      });

      fireEvent.press(screen.getByText('Add Food'));
    };

    it('refuses an NFC tag pick whose saved serving had its nutrition changed here', async () => {
      await pickAdjustedServingForTag('150');

      await waitFor(() =>
        expect(mockToast.show).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            text1: "Choose one of this food's servings",
          })
        )
      );
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(mockCreateVariant).not.toHaveBeenCalled();
      expect(consumePendingActionTagSelection()).toBeNull();
    });

    it('refuses an NFC tag pick whose saved serving had only a custom nutrient changed here', async () => {
      await pickAdjustedServingForTag('100', {
        adjustedCustomNutrients: { omega3: 2 },
      });

      await waitFor(() =>
        expect(mockToast.show).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            text1: "Choose one of this food's servings",
          })
        )
      );
      expect(navigation.dispatch).not.toHaveBeenCalled();
      expect(consumePendingActionTagSelection()).toBeNull();
    });

    it('saves adjusted custom nutrients on the serving made for an NFC tag', async () => {
      await pickConvertedUnitForTag({ adjustedCustomNutrients: { omega3: 2 } });

      expect(mockCreateVariant).toHaveBeenCalledWith(
        expect.objectContaining({
          serving_unit: 'oz',
          custom_nutrients: { omega3: 2 },
        })
      );
    });

    it('hands the saved serving to the NFC tag form when adjusted nutrition was saved to it', async () => {
      await pickAdjustedServingForTag('100');

      await waitFor(() =>
        expect(navigation.dispatch).toHaveBeenCalledWith({
          type: 'POP',
          payload: { count: 2 },
        })
      );
      expect(consumePendingActionTagSelection()).toEqual(
        expect.objectContaining({
          kind: 'food',
          variantId: 'variant-1',
          unit: 'cup',
        })
      );
    });

    it('preserves real selectedVariantId for local foods when draft is returned', async () => {
      // Regression: draft branch was calling setSelectedVariantId(draftId) for
      // local foods, poisoning save payloads with a non-persisted variant ID.
      const screen = renderScreen({
        item: baseLocalItem,
        date: '2026-04-23',
        adjustedValues: draftAdjustedValues,
        adjustedUnitSelection: {
          kind: 'draft',
          variant: {
            id: 'FORM_DRAFT_UNIT_ID',
            serving_size: 30,
            serving_unit: 'mg',
            calories: 50,
            protein: 5,
            carbs: 3,
            fat: 2,
          },
        },
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith({
          adjustedValues: undefined,
          adjustedUnitSelection: undefined,
        });
      });

      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() => {
        expect(mockAddEntry).toHaveBeenCalledWith(
          expect.objectContaining({
            createEntryPayload: expect.objectContaining({
              variant_id: 'variant-1', // real persisted ID, not 'FORM_DRAFT_UNIT_ID'
            }),
          })
        );
      });
    });

    it('updates selectedVariantId for external foods when draft is returned', async () => {
      // External foods don't have persisted variant IDs, so draft ID update is correct.
      const screen = renderScreen({
        item: baseExternalItem,
        date: '2026-04-23',
        adjustedValues: {
          ...draftAdjustedValues,
          name: 'Protein Bar',
          brand: 'Remote Brand',
        },
        adjustedUnitSelection: {
          kind: 'draft',
          variant: {
            id: 'EXTERNAL_DRAFT_VARIANT_ID',
            serving_size: 30,
            serving_unit: 'mg',
            calories: 50,
            protein: 5,
            carbs: 3,
            fat: 2,
          },
        },
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith({
          adjustedValues: undefined,
          adjustedUnitSelection: undefined,
        });
      });

      // For external foods the screen should render without crash
      expect(screen.getByText('Add Food')).toBeTruthy();
    });

    it('passes displayValues-based selectedUnitSelection when re-opening AdjustNutrition after draft return', async () => {
      // After receiving a draft unit back, re-opening AdjustNutrition should pass
      // selectedUnitSelection whose variant nutrition matches the current displayValues
      // (the adjusted values), not the original DB variant's nutrition.
      const screen = renderScreen({
        item: baseLocalItem,
        date: '2026-04-23',
        adjustedValues: draftAdjustedValues,
        adjustedUnitSelection: {
          kind: 'draft',
          variant: {
            id: undefined,
            serving_size: 30,
            serving_unit: 'mg',
            calories: 50,
            protein: 5,
            carbs: 3,
            fat: 2,
          },
        },
      });

      await waitFor(() => {
        expect(navigation.setParams).toHaveBeenCalledWith({
          adjustedValues: undefined,
          adjustedUnitSelection: undefined,
        });
      });

      // Find and press the nutrition edit (pencil) button
      pressActionByAccessibilityLabel(screen, navigation, 'Adjust nutrition');
      expect(navigation.navigate).toHaveBeenCalledWith(
        'FoodForm',
        expect.objectContaining({
          selectedUnitSelection: expect.objectContaining({
            variant: expect.objectContaining({
              serving_unit: 'mg',
              calories: 50,
            }),
          }),
        })
      );
    });
  });

  describe('favorite star', () => {
    // The toggle updates the favorites cache optimistically, so `isFavorite`
    // flips the instant the first tap lands. A second tap before the first
    // settles therefore sends the OPPOSITE operation, and the two writes can
    // reach the server out of order — leaving it in the state opposite the
    // user's last tap. Gating the star on its own in-flight mutation closes it.
    it('disables the favorite star while a toggle is already in flight', () => {
      mockUseToggleFavorite.mockReturnValue({
        toggleFavorite: jest.fn(),
        isPending: true,
      });

      renderScreen({ item: baseLocalItem, mealType: 'breakfast' });

      const star = findHeaderItemByAccessibilityLabel(
        navigation,
        'Add to favorites'
      );
      expect(star).toBeDefined();
      expect(star?.disabled).toBe(true);
    });

    it('leaves the favorite star enabled when no toggle is in flight', () => {
      mockUseToggleFavorite.mockReturnValue({
        toggleFavorite: jest.fn(),
        isPending: false,
      });

      renderScreen({ item: baseLocalItem, mealType: 'breakfast' });

      const star = findHeaderItemByAccessibilityLabel(
        navigation,
        'Add to favorites'
      );
      expect(star?.disabled).toBe(false);
    });

    it('does not disable unrelated header actions while a toggle is in flight', () => {
      mockUseToggleFavorite.mockReturnValue({
        toggleFavorite: jest.fn(),
        isPending: true,
      });

      renderScreen({ item: baseLocalItem, mealType: 'breakfast' });

      // The gate is scoped to the star: an in-flight favorite toggle must not
      // block editing or saving.
      const edit = findHeaderItemByAccessibilityLabel(
        navigation,
        'Adjust nutrition'
      );
      expect(edit?.disabled).toBe(false);
    });
  });

  const riceItem = {
    ...baseLocalItem,
    id: 'food-rice',
    name: 'Rice',
    servingSize: 100,
    servingUnit: 'g',
    calories: 360,
    originalItem: { id: 'food-rice', name: 'Rice' },
  };

  describe('Weighed it cooked (#3534)', () => {
    it('logs the raw weight and the cooked weight eaten', () => {
      const screen = renderScreen({ item: riceItem, date: '2026-11-15' });
      expect(mockUseLastCookedFoodEntry).toHaveBeenLastCalledWith(
        'food-rice',
        true
      );
      fireEvent(
        screen.getByLabelText('Weighed it cooked'),
        'valueChange',
        true
      );
      fireEvent.changeText(
        screen.getByLabelText('Raw weight of batch (g)'),
        '200'
      );
      fireEvent.changeText(
        screen.getByLabelText('Cooked weight of batch (g)'),
        '500'
      );
      fireEvent.changeText(screen.getByLabelText('You ate (cooked, g)'), '300');
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            food_id: 'food-rice',
            quantity: 120,
            unit: 'g',
            cooked_quantity: 300,
          }),
        })
      );
    });

    const riceAdjustment = (servingSize: string, servingUnit: string) => ({
      name: 'Rice',
      brand: '',
      servingSize,
      servingUnit,
      calories: '360',
      protein: '7',
      carbs: '79',
      fat: '1',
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
    });

    const cookRice = (screen: ReturnType<typeof renderScreen>) => {
      fireEvent(
        screen.getByLabelText('Weighed it cooked'),
        'valueChange',
        true
      );
      fireEvent.changeText(
        screen.getByLabelText('Raw weight of batch (g)'),
        '200'
      );
      fireEvent.changeText(
        screen.getByLabelText('Cooked weight of batch (g)'),
        '500'
      );
      fireEvent.changeText(screen.getByLabelText('You ate (cooked, g)'), '300');
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');
    };

    const returnFromAdjust = (
      screen: ReturnType<typeof renderScreen>,
      adjustedValues: ReturnType<typeof riceAdjustment>
    ) =>
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={
              {
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: { item: riceItem, date: '2026-11-15', adjustedValues },
              } as any
            }
          />
        </SafeAreaProvider>
      );

    it('keeps the calculated raw quantity when nutrition is adjusted in the same unit', () => {
      const screen = renderScreen({ item: riceItem, date: '2026-11-15' });
      cookRice(screen);
      returnFromAdjust(screen, riceAdjustment('200', 'g'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('120');

      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            quantity: 120,
            unit: 'g',
            cooked_quantity: 300,
          }),
        })
      );
    });

    it('drops the calculated quantity when nutrition comes back in another unit', () => {
      const screen = renderScreen({ item: riceItem, date: '2026-11-15' });
      cookRice(screen);
      returnFromAdjust(screen, riceAdjustment('0.5', 'kg'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('0.5');

      fireEvent.press(screen.getByText('Add Food'));
      const payload = mockAddEntry.mock.calls[0][0].createEntryPayload;
      expect(payload).toEqual(
        expect.objectContaining({ quantity: 0.5, unit: 'kg' })
      );
      expect(payload).not.toHaveProperty('cooked_quantity');
    });

    it('drops the calculated quantity when only the unit changes', () => {
      const screen = renderScreen({ item: riceItem, date: '2026-11-15' });
      cookRice(screen);
      returnFromAdjust(screen, riceAdjustment('100', 'kg'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('100');

      fireEvent.press(screen.getByText('Add Food'));
      const payload = mockAddEntry.mock.calls[0][0].createEntryPayload;
      expect(payload).toEqual(
        expect.objectContaining({ quantity: 100, unit: 'kg' })
      );
      expect(payload).not.toHaveProperty('cooked_quantity');
    });

    it('sends no cooked weight while the switch is off', () => {
      const screen = renderScreen({ item: riceItem, date: '2026-11-15' });
      fireEvent.press(screen.getByText('Add Food'));
      expect(
        mockAddEntry.mock.calls[0][0].createEntryPayload
      ).not.toHaveProperty('cooked_quantity');
    });

    it('is not offered for a non-weight serving', () => {
      const screen = renderScreen({ item: baseLocalItem });
      expect(screen.queryByLabelText('Weighed it cooked')).toBeNull();
    });

    it('is not offered when picking a food for a meal', () => {
      const screen = renderScreen({
        item: riceItem,
        pickerMode: 'meal-builder',
      });
      expect(screen.queryByLabelText('Weighed it cooked')).toBeNull();
    });
  });

  describe('Quantity expressions (#3796)', () => {
    beforeAll(async () => {
      await initializeI18n('en');
    });

    describe('in-app number pad', () => {
      let size: ReturnType<typeof mockWindowSize>;
      beforeEach(() => {
        size = mockWindowSize(360, 1);
        mockUseRealStepperInput = true;
      });
      afterEach(() => size.mockRestore());

      it('edits both operands on the food keypad and only saves after Add Food', () => {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        expect(input.props.showSoftInputOnFocus).toBe(false);
        const press = (key: string) =>
          fireEvent.press(screen.getByLabelText(key));
        for (const key of [
          '2',
          '.',
          '5',
          'Plus',
          '1',
          '.',
          '.',
          '2',
          'Backspace',
          '5',
        ])
          press(key);
        expect(input.props.value).toBe('2.5+1.5');
        press('Done');
        expect(input.props.value).toBe('4');
        expect(mockAddEntry).not.toHaveBeenCalled();
        expect(screen.queryByLabelText('Backspace')).toBeNull();
        fireEvent.press(screen.getByText('Add Food'));
        expect(mockAddEntry.mock.calls[0][0].createEntryPayload.quantity).toBe(
          4
        );
      });

      it('keeps the first Android operand when the stepper buttons disappear', () => {
        const platform = jest.replaceProperty(Platform, 'OS', 'android');
        try {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent(input, 'focus');
          fireEvent.press(screen.getByLabelText('Plus'));
          // Android selects all on the next layout when this native flag is set.
          expect(input.props.selectTextOnFocus).toBe(false);
          expect(input.props.selection).toEqual({ start: 2, end: 2 });
          fireEvent.press(screen.getByLabelText('3'));
          expect(input.props.value).toBe('1+3');
        } finally {
          platform.restore();
        }
      });

      it('closes the pad when the cooked weight locks the quantity', () => {
        const screen = renderScreen({ item: riceItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        expect(screen.getByLabelText('Backspace')).toBeTruthy();
        fireEvent(
          screen.getByLabelText('Weighed it cooked'),
          'valueChange',
          true
        );
        expect(input.props.editable).toBe(false);
        expect(screen.queryByLabelText('Backspace')).toBeNull();
        expect(mockAddEntry).not.toHaveBeenCalled();
      });

      it('keeps the native operator bar at accessibility sizes', () => {
        size.mockReturnValue({
          width: 360,
          height: 800,
          scale: 3,
          fontScale: 2,
        });
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        expect(input.props.showSoftInputOnFocus).not.toBe(false);
        expect(screen.getByText('Done')).toBeTruthy();
        expect(screen.queryByLabelText('Backspace')).toBeNull();
      });

      it('continues at the caret after native paste and selection in one frame', () => {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        act(() => {
          fireEvent.changeText(input, '25');
          fireEvent(input, 'selectionChange', {
            nativeEvent: { selection: { start: 2, end: 2 } },
          });
          fireEvent.press(screen.getByLabelText('0'));
        });
        expect(input.props.value).toBe('250');
      });

      it('confirms the final digit even when Done is pressed in the same frame', () => {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        fireEvent.press(screen.getByLabelText('Plus'));
        fireEvent.press(screen.getByLabelText('2'));
        expect(input.props.value).toBe('1+2');
        act(() => {
          fireEvent.press(screen.getByLabelText('3'));
          fireEvent.press(screen.getByLabelText('Done'));
        });
        expect(input.props.value).toBe('24');
        expect(mockAddEntry).not.toHaveBeenCalled();
      });

      it('keeps the caret when a pasted decimal point becomes a comma', async () => {
        await i18n.changeLanguage('de');
        try {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent(input, 'focus');
          act(() => {
            fireEvent.changeText(input, '75.5');
            fireEvent(input, 'selectionChange', {
              nativeEvent: { selection: { start: 4, end: 4 } },
            });
          });
          expect(input.props.value).toBe('75,5');
          fireEvent.press(screen.getByLabelText('6'));
          expect(input.props.value).toBe('75,56');
        } finally {
          await act(() => i18n.changeLanguage('en'));
        }
      });

      it('updates a mounted quantity when the app language changes', async () => {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent.changeText(input, '75.5');
        expect(input.props.value).toBe('75.5');
        try {
          await act(() => i18n.changeLanguage('de'));
          expect(input.props.value).toBe('75,5');
        } finally {
          await act(() => i18n.changeLanguage('en'));
        }
      });

      it('uses the German decimal key for both saved amounts and new operands', async () => {
        await i18n.changeLanguage('de');
        try {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent.changeText(input, '75.5');
          expect(input.props.value).toBe('75,5');
          fireEvent(input, 'focus');
          for (const key of [
            catalogText('de', 'foodEntryAdd.quantity.chips.plus'),
            '2',
            ',',
            '5',
          ]) {
            fireEvent.press(screen.getByLabelText(key));
          }
          expect(input.props.value).toBe('75,5+2,5');
          fireEvent.press(
            screen.getByLabelText(catalogText('de', 'common.done'))
          );
          expect(input.props.value).toBe('78');
          expect(mockAddEntry).not.toHaveBeenCalled();
        } finally {
          await act(() => i18n.changeLanguage('en'));
        }
      });

      it.each([
        ['(100+50', 'Close parenthesis', '(100+50)'],
        ['1*', 'Open parenthesis', '1*('],
        ['(100', 'Close parenthesis', '(100)'],
      ])(
        'continues %s when pressed after refocusing',
        (draft, key, expected) => {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent(input, 'focus');
          fireEvent.changeText(input, draft);
          fireEvent.press(screen.getByLabelText('Hide keyboard'));
          fireEvent(input, 'blur');
          fireEvent(input, 'focus');
          fireEvent.press(screen.getByLabelText(key));
          expect(input.props.value).toBe(expected);
        }
      );

      it('keeps the unfinished calculation when hiding the keypad', () => {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        fireEvent.press(screen.getByLabelText('Multiply'));
        fireEvent.press(screen.getByLabelText('Open parenthesis'));
        fireEvent.press(screen.getByLabelText('Hide keyboard'));
        expect(input.props.value).toBe('1*(');
        expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(
          true
        );
        expect(mockAddEntry).not.toHaveBeenCalled();
      });
    });

    it('dismisses the native keyboard when resizing back to the number pad', () => {
      const window = Dimensions.get('window');
      const screen = Dimensions.get('screen');
      const portrait = { width: 360, height: 800, scale: 3, fontScale: 1 };
      const dismiss = jest.spyOn(Keyboard, 'dismiss');
      try {
        mockUseRealStepperInput = true;
        act(() =>
          Dimensions.set({
            window: { ...portrait, width: 800, height: 360 },
            screen,
          })
        );
        const form = renderScreen({ item: baseLocalItem });
        const input = form.getByTestId('quantity-input');
        fireEvent(input, 'focus');
        fireEvent.changeText(input, '17');
        expect(form.getByText('Done')).toBeTruthy();
        dismiss.mockClear();
        act(() => Dimensions.set({ window: portrait, screen }));
        expect(input.props.showSoftInputOnFocus).toBe(false);
        expect(form.queryByText('Done')).toBeNull();
        expect(dismiss).toHaveBeenCalled();
        expect(input.props.value).toBe('17');
      } finally {
        dismiss.mockRestore();
        act(() => Dimensions.set({ window, screen }));
      }
    });

    it('evaluates an arithmetic expression typed into the quantity field', () => {
      mockUseRealStepperInput = true;
      const screen = renderScreen({ item: baseLocalItem });
      fireEvent.changeText(screen.getByTestId('quantity-input'), '1 + 1/2');
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            quantity: 1.5,
            unit: 'cup',
          }),
        })
      );
    });

    it('evaluates a fractional expression', () => {
      mockUseRealStepperInput = true;
      const screen = renderScreen({ item: baseLocalItem });
      fireEvent.changeText(screen.getByTestId('quantity-input'), '2/3');
      fireEvent.press(screen.getByText('Add Food'));
      const payload = mockAddEntry.mock.calls[0][0].createEntryPayload;
      expect(payload.quantity).toBeCloseTo(2 / 3, 10);
    });

    it('blocks submit and keeps an invalid expression on blur', () => {
      mockUseRealStepperInput = true;
      const screen = renderScreen({ item: baseLocalItem });
      fireEvent.changeText(screen.getByTestId('quantity-input'), '1 +');
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(true);
      fireEvent(screen.getByTestId('quantity-input'), 'blur');
      expect(screen.getByTestId('quantity-input').props.value).toBe('1 +');
      expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(true);
    });

    it('raises the operator chips on focus and appends the pressed operator', () => {
      mockUseRealStepperInput = true;
      const screen = renderScreen({ item: baseLocalItem });
      expect(screen.queryByTestId('quantity-operator-chips')).toBeNull();
      fireEvent(screen.getByTestId('quantity-input'), 'focus');
      expect(screen.getByTestId('quantity-operator-chips')).toBeTruthy();
      fireEvent.press(screen.getByLabelText('Plus'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('1+');
      fireEvent.press(screen.getByLabelText('Divide'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('1+/');
    });

    it.each([
      ['2 + 3/2', '3.5'],
      ['250/3', '83.3333'],
      ['123456789012+0', '123456789012+0'],
      ['999999.9+0', '999999.9+0'],
      ['1,5', '1,5'],
      ['1 / 100000000', '1 / 100000000'],
      ['1 +', '1 +'],
    ])(
      'closes the keyboard without saving when confirming quantity %s',
      (entered, expected) => {
        mockUseRealStepperInput = true;
        const dismiss = jest
          .spyOn(Keyboard, 'dismiss')
          .mockImplementation(() => {});
        try {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent(input, 'focus');
          fireEvent.changeText(input, entered);

          fireEvent.press(screen.getByText('Done'));

          expect(dismiss).toHaveBeenCalledTimes(1);
          expect(screen.queryByTestId('quantity-operator-chips')).toBeNull();
          expect(screen.getByTestId('quantity-input').props.value).toBe(
            expected
          );
          expect(mockAddEntry).not.toHaveBeenCalled();
          expect(screen.UNSAFE_getByType(FooterSaveBar).props.disabled).toBe(
            entered === '1 +'
          );
        } finally {
          dismiss.mockRestore();
        }
      }
    );

    it.each([
      ['1,5 + 2', '3,5', 3.5],
      ['250/3', '83,3333', 83.3333],
    ])(
      'confirms and saves %s with a decimal comma',
      async (entered, expected, quantity) => {
        mockUseRealStepperInput = true;
        await i18n.changeLanguage('de');
        try {
          const screen = renderScreen({ item: baseLocalItem });
          const input = screen.getByTestId('quantity-input');
          fireEvent(input, 'focus');
          fireEvent.changeText(input, entered);
          fireEvent.press(screen.getByText(catalogText('de', 'common.done')));
          expect(screen.getByTestId('quantity-input').props.value).toBe(
            expected
          );
          expect(mockAddEntry).not.toHaveBeenCalled();
          fireEvent.press(
            screen.getByText(catalogText('de', 'foodEntryAdd.actions.addFood'))
          );
          expect(mockAddEntry).toHaveBeenCalledWith(
            expect.objectContaining({
              createEntryPayload: expect.objectContaining({ quantity }),
            })
          );
        } finally {
          await act(() => i18n.changeLanguage('en'));
        }
      }
    );

    it('dismisses Android Done without saving the entered food', () => {
      mockUseRealStepperInput = true;
      const platform = jest.replaceProperty(Platform, 'OS', 'android');
      const dismiss = jest
        .spyOn(Keyboard, 'dismiss')
        .mockImplementation(() => {});
      try {
        const screen = renderScreen({ item: baseLocalItem });
        const input = screen.getByTestId('quantity-input');
        expect(input.props.returnKeyType).toBe('done');
        fireEvent(input, 'focus');
        fireEvent.changeText(input, '2 + 3/2');
        expect(screen.getByTestId('quantity-operator-chips')).toBeTruthy();

        fireEvent(input, 'submitEditing', { nativeEvent: { text: '2 + 3/2' } });

        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('quantity-operator-chips')).toBeNull();
        expect(screen.getByTestId('quantity-input').props.value).toBe('3.5');
        expect(mockAddEntry).not.toHaveBeenCalled();

        fireEvent(screen.getByTestId('quantity-input'), 'focus');
        expect(screen.getByTestId('quantity-operator-chips')).toBeTruthy();
      } finally {
        dismiss.mockRestore();
        platform.restore();
      }
    });

    it('still parses a plain number (regression)', () => {
      mockUseRealStepperInput = true;
      const screen = renderScreen({ item: baseLocalItem });
      fireEvent.changeText(screen.getByTestId('quantity-input'), '1.5');
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            quantity: 1.5,
            unit: 'cup',
          }),
        })
      );
    });

    it("keeps an expression when the chosen unit's equivalents load (not clearing it)", () => {
      mockUseRealStepperInput = true;
      mockUseFoodVariants.mockReturnValue({
        variants: undefined,
        isLoading: true,
        isError: false,
      });
      const params = {
        item: { ...baseLocalItem, servingSize: 1, servingUnit: 'kg' },
        recipeImportTarget: {
          draftKey: 'draft',
          ingredientId: 'rice',
          quantity: 1,
          unit: 'kg',
        },
      };
      const screen = renderScreen(params);
      // Seed the expression while the default variant (kg) is active.
      fireEvent.changeText(screen.getByTestId('quantity-input'), '1/2');
      // A g twin of the kg unit arrives; kg stays selected, so the
      // expression must survive rather than be cleared.
      const nutrition = { calories: 100, protein: 15, carbs: 6, fat: 0 };
      mockUseFoodVariants.mockReturnValue({
        variants: [
          {
            id: 'grams',
            food_id: 'food-1',
            serving_size: 1000,
            serving_unit: 'g',
            ...nutrition,
          },
          {
            id: 'variant-1',
            food_id: 'food-1',
            serving_size: 1,
            serving_unit: 'kg',
            ...nutrition,
          },
        ],
        isLoading: false,
        isError: false,
      });
      screen.rerender(
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodEntryAddScreen
            navigation={navigation}
            route={{ key: 'FoodEntryAdd-key', name: 'FoodEntryAdd', params }}
          />
        </SafeAreaProvider>
      );
      expect(screen.getByDisplayValue('1/2')).toBeTruthy();
    });
  });

  describe('photo at log time', () => {
    const SWITCH_LABEL = "Also use as this food's photo";
    const pickedPhoto = {
      order: ['__new__0'],
      newUris: ['file:///plate.jpg'],
    };

    const renderWithPhoto = (params: any) => {
      const screen = renderScreen({ date: '2026-04-23', ...params });
      fireEvent.press(screen.getByText('Pick test photo'));
      return screen;
    };

    it.each([
      ['on for an external food with no picture', baseExternalItem, true],
      [
        'off for an external food with a provider picture',
        { ...baseExternalItem, image_url: 'https://provider.example/pack.jpg' },
        false,
      ],
      ['on for a local food with no picture', baseLocalItem, true],
      [
        'off for a local food with a picture',
        { ...baseLocalItem, images: ['/uploads/foods/food-1/a.jpg'] },
        false,
      ],
    ])('starts the food-photo switch %s', (_name, item, expected) => {
      const screen = renderWithPhoto({ item });
      expect(screen.getByLabelText(SWITCH_LABEL).props.value).toBe(expected);
    });

    it('hides the switch until a photo is picked', () => {
      const screen = renderScreen({ item: baseExternalItem });
      expect(screen.queryByLabelText(SWITCH_LABEL)).toBeNull();
    });

    it("hides the switch for someone else's food and shows it when the owner is unknown", () => {
      const theirs = renderWithPhoto({
        item: { ...baseLocalItem, userId: 'someone-else' },
      });
      expect(theirs.queryByLabelText(SWITCH_LABEL)).toBeNull();
      theirs.unmount();

      const mine = renderWithPhoto({
        item: { ...baseLocalItem, userId: 'owner' },
      });
      expect(mine.getByLabelText(SWITCH_LABEL)).toBeTruthy();
      mine.unmount();

      const unknown = renderWithPhoto({ item: baseLocalItem });
      expect(unknown.getByLabelText(SWITCH_LABEL)).toBeTruthy();
    });

    it('offers no photo control in a picker mode or for a meal', () => {
      const picker = renderScreen({
        item: baseLocalItem,
        pickerMode: 'meal-builder',
      });
      expect(picker.queryByText('Pick test photo')).toBeNull();
      picker.unmount();

      const meal = renderScreen({ item: baseMealItem });
      expect(meal.queryByText('Pick test photo')).toBeNull();
    });

    it('logs without photo fields when none was picked', () => {
      const screen = renderScreen({ item: baseLocalItem, date: '2026-04-23' });
      fireEvent.press(screen.getByText('Add Food'));
      const input = mockAddEntry.mock.calls[0][0];
      expect(input).not.toHaveProperty('entryImages');
      expect(input).not.toHaveProperty('alsoSetFoodImages');
    });

    it('sends the photo and the switch value, including one the user flipped', () => {
      const screen = renderWithPhoto({ item: baseLocalItem });
      fireEvent(screen.getByLabelText(SWITCH_LABEL), 'valueChange', false);
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          entryImages: pickedPhoto,
          alsoSetFoodImages: false,
        })
      );
    });

    it("sends the photo for someone else's food without touching the food", () => {
      const screen = renderWithPhoto({
        item: { ...baseLocalItem, userId: 'someone-else' },
      });
      fireEvent.press(screen.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          entryImages: pickedPhoto,
          alsoSetFoodImages: false,
        })
      );
    });

    it('carries the photo and a flipped switch across a barcode source switch', () => {
      const barcodeLookup: BarcodeLookupContext = {
        barcode: '1234567890123',
        providerId: 'local',
      };
      const screen = renderWithPhoto({ item: baseLocalItem, barcodeLookup });
      fireEvent(screen.getByLabelText(SWITCH_LABEL), 'valueChange', false);

      const props = mockBarcodeSources.mock.lastCall?.[0] as {
        onSelect: (item: FoodInfoItem, context: BarcodeLookupContext) => void;
      };
      props.onSelect(baseExternalItem as FoodInfoItem, barcodeLookup);

      const carried = mockNavigation.replace.mock.lastCall?.[1];
      expect(carried).toEqual(
        expect.objectContaining({
          entryPhotos: [{ kind: 'new', uri: 'file:///plate.jpg', id: 'new-1' }],
          foodPhotoChoice: false,
        })
      );

      screen.unmount();
      const next = renderScreen({ date: '2026-04-23', ...carried });
      expect(next.getByLabelText(SWITCH_LABEL).props.value).toBe(false);
      fireEvent.press(next.getByText('Add Food'));
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          entryImages: pickedPhoto,
          alsoSetFoodImages: false,
        })
      );
    });

    it('sends the photo when a local food is logged with a unit it is converted to', async () => {
      mockUseFoodVariants.mockReturnValue({
        variants: [
          {
            id: 'variant-1',
            food_id: 'food-1',
            serving_size: 100,
            serving_unit: 'g',
            calories: 200,
            protein: 20,
            carbs: 10,
            fat: 5,
          },
        ] as any,
        isLoading: false,
        isError: false,
      });
      mockCreateVariant.mockResolvedValue({
        id: 'variant-oz',
        food_id: 'food-1',
        serving_size: 1,
        serving_unit: 'oz',
      });
      const screen = renderWithPhoto({
        item: { ...baseLocalItem, servingSize: 100, servingUnit: 'g' },
        mealTypeId: 'meal-1',
      });
      fireEvent.press(screen.getByText('oz'));

      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() =>
        expect(mockAddEntry).toHaveBeenCalledWith(
          expect.objectContaining({
            createEntryPayload: expect.objectContaining({
              variant_id: 'variant-oz',
            }),
            entryImages: pickedPhoto,
            alsoSetFoodImages: true,
          })
        )
      );
    });

    it('sends the photo when an external food is saved with a converted unit', async () => {
      const screen = renderWithPhoto({
        item: baseExternalItem,
        adjustedValues: {
          name: 'Protein Bar',
          brand: 'Remote Brand',
          servingSize: '1',
          servingUnit: 'oz',
          calories: '120',
          protein: '10',
          carbs: '8',
          fat: '4',
        },
        adjustedUnitSelection: {
          kind: 'draft',
          variant: {
            serving_size: 1,
            serving_unit: 'oz',
            calories: 120,
            protein: 10,
            carbs: 8,
            fat: 4,
          },
        },
      });
      await waitFor(() => expect(navigation.setParams).toHaveBeenCalled());

      fireEvent.press(screen.getByText('Add Food'));

      await waitFor(() =>
        expect(mockAddEntryAsync).toHaveBeenCalledWith(
          expect.objectContaining({
            saveThenCreateVariantPayload: expect.anything(),
            entryImages: pickedPhoto,
            alsoSetFoodImages: true,
          })
        )
      );
    });
  });

  describe('starting quantity setting (#3929)', () => {
    // As the app builds one from search, recents or the library: the food's default
    // variant is the one carried as `variantId`.
    const food = {
      ...baseLocalItem,
      variantId: 'ref',
      servingSize: 100,
      servingUnit: 'g',
      originalItem: {
        id: 'food-1',
        name: 'Greek Yogurt',
        default_variant: { id: 'ref' },
      },
    };
    const reference = {
      id: 'ref',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      protein: 15,
      carbs: 6,
      fat: 0,
    };
    const cup = {
      id: 'cup',
      food_id: 'food-1',
      serving_size: 1,
      serving_unit: 'cup',
      calories: 240,
      protein: 4,
      carbs: 30,
      fat: 8,
    };
    const slice = {
      id: 'slice',
      food_id: 'food-1',
      serving_size: 2,
      serving_unit: 'slice (30 g)',
      calories: 60,
      protein: 9,
      carbs: 4,
      fat: 0,
    };
    const useVariants = (list: unknown[]) =>
      mockUseFoodVariants.mockReturnValue({
        variants: list as any,
        isLoading: false,
        isError: false,
      });
    const quantity = (screen: ReturnType<typeof renderScreen>) =>
      screen.getByTestId('quantity-input').props.value;
    const addDisabled = (screen: ReturnType<typeof renderScreen>) =>
      screen.UNSAFE_getByType(FooterSaveBar).props.disabled;

    beforeEach(() => {
      mockQuantityMode = 'current';
      mockUseLastLoggedPortion.mockReturnValue({ data: null });
    });
    afterEach(() => {
      mockQuantityMode = 'current';
    });

    it('starts from the serving size by default', () => {
      useVariants([reference, slice]);
      const screen = renderScreen({ item: food });
      expect(quantity(screen)).toBe('100');
      expect(addDisabled(screen)).toBe(false);
    });

    describe('blank', () => {
      beforeEach(() => {
        mockQuantityMode = 'blank';
      });

      it('leaves the amount empty and Add disabled until one is typed', () => {
        useVariants([reference, slice]);
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('');
        expect(addDisabled(screen)).toBe(true);

        fireEvent.changeText(screen.getByTestId('quantity-input'), '40');
        expect(quantity(screen)).toBe('40');
        expect(addDisabled(screen)).toBe(false);
      });

      it('keeps an empty amount empty on blur', () => {
        useVariants([reference]);
        const screen = renderScreen({ item: food });
        fireEvent(screen.getByTestId('quantity-input'), 'blur');
        expect(quantity(screen)).toBe('');
        expect(addDisabled(screen)).toBe(true);
      });

      it('still raises a typed zero to the minimum on blur', () => {
        useVariants([reference]);
        const screen = renderScreen({ item: food });
        fireEvent.changeText(screen.getByTestId('quantity-input'), '0');
        fireEvent(screen.getByTestId('quantity-input'), 'blur');
        expect(quantity(screen)).not.toBe('0');
      });

      it('keeps the amount a person typed while the units were still loading', () => {
        useVariants([]);
        const screen = renderScreen({ item: food });
        fireEvent.changeText(screen.getByTestId('quantity-input'), '55');
        useVariants([reference]);
        screen.rerender(
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: { item: food },
              }}
            />
          </SafeAreaProvider>
        );
        expect(quantity(screen)).toBe('55');
      });

      it('keeps an empty amount empty when a duplicate default unit is remapped', () => {
        // The default variant repeats an earlier row (same size and unit), so the picker
        // maps the selection onto that earlier row; there is no amount to convert.
        useVariants([{ ...reference, id: 'dup-first' }, reference]);
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('');
        fireEvent(screen.getByTestId('quantity-input'), 'blur');
        expect(quantity(screen)).toBe('');
        expect(addDisabled(screen)).toBe(true);
      });

      it('keeps an entry being edited at its own amount', () => {
        useVariants([reference]);
        const screen = renderScreen({
          item: {
            ...food,
            variantId: 'ref',
            originalItem: { id: 'food-1', name: 'Greek Yogurt', quantity: 250 },
          },
        });
        expect(quantity(screen)).toBe('250');
        expect(addDisabled(screen)).toBe(false);
      });

      it('does not blank a saved meal', () => {
        const screen = renderScreen({ item: baseMealItem });
        expect(addDisabled(screen)).toBe(false);
      });
    });

    describe('serving', () => {
      beforeEach(() => {
        mockQuantityMode = 'serving';
      });

      it('keeps a unit that was chosen on purpose (not the default variant)', () => {
        useVariants([reference, slice]);
        const screen = renderScreen({ item: { ...food, variantId: 'slice' } });
        // The slice was handed in as the chosen variant: it is not replaced and
        // its own size is not overwritten by the setting.
        expect(quantity(screen)).toBe('2');
      });

      it('starts from the labelled serving and its size', () => {
        useVariants([reference, slice]);
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('2');
      });

      it('starts as usual when the food has no labelled serving', () => {
        useVariants([reference, cup].slice(0, 1));
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('100');
      });

      it('leaves an entry being edited alone', () => {
        useVariants([reference, slice]);
        const screen = renderScreen({
          item: {
            ...food,
            variantId: 'ref',
            originalItem: { id: 'food-1', name: 'Greek Yogurt', quantity: 250 },
          },
        });
        expect(quantity(screen)).toBe('250');
      });
    });

    describe('last used', () => {
      beforeEach(() => {
        mockQuantityMode = 'last_used';
      });

      it('reads the last amount only for a saved food being added', () => {
        useVariants([reference, cup]);
        renderScreen({ item: food });
        expect(mockUseLastLoggedPortion).toHaveBeenCalledWith('food-1', true);
      });

      it('does not read it for a food being edited or for another mode', () => {
        useVariants([reference]);
        renderScreen({
          item: {
            ...food,
            variantId: 'ref',
            originalItem: { id: 'food-1', name: 'Greek Yogurt', quantity: 250 },
          },
        });
        expect(mockUseLastLoggedPortion).toHaveBeenLastCalledWith(
          'food-1',
          false
        );
        mockQuantityMode = 'current';
        renderScreen({ item: food });
        expect(mockUseLastLoggedPortion).toHaveBeenLastCalledWith(
          'food-1',
          false
        );
      });

      it('starts from the last amount in the unit it was logged in', () => {
        useVariants([reference, cup]);
        mockUseLastLoggedPortion.mockReturnValue({
          data: { quantity: 3, unit: 'cup', variant_id: 'cup' },
        });
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('3');
      });

      it('starts as usual when nothing was logged before', () => {
        useVariants([reference, cup]);
        const screen = renderScreen({ item: food });
        expect(quantity(screen)).toBe('100');
      });

      it('never replaces a unit the person picked while the last amount was loading', () => {
        useVariants([reference, cup]);
        const screen = renderScreen({ item: food });
        // The person picks cup before the last-portion answer has arrived.
        fireEvent.press(screen.getByText('1 cup (240 kcal)'));
        expect(quantity(screen)).toBe('1');

        mockUseLastLoggedPortion.mockReturnValue({
          data: { quantity: 5, unit: 'g', variant_id: 'ref' },
        });
        screen.rerender(
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: { item: food },
              }}
            />
          </SafeAreaProvider>
        );
        expect(quantity(screen)).toBe('1');
      });

      it('never replaces a unit chosen on the Adjust nutrition screen', () => {
        useVariants([reference, cup]);
        const screen = renderScreen({ item: food });
        const adjusted = {
          name: 'Greek Yogurt',
          brand: 'Sparky',
          servingSize: '1',
          servingUnit: 'cup',
          calories: '240',
          protein: '4',
          carbs: '30',
          fat: '8',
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
        };
        const params = {
          item: food,
          adjustedValues: adjusted,
          adjustedUnitSelection: { kind: 'existing', variant: cup },
        };
        const rerender = () =>
          screen.rerender(
            <SafeAreaProvider initialMetrics={{ insets, frame }}>
              <FoodEntryAddScreen
                navigation={navigation}
                route={{
                  key: 'FoodEntryAdd-key',
                  name: 'FoodEntryAdd',
                  params,
                }}
              />
            </SafeAreaProvider>
          );
        // Back from Adjust nutrition with cup, then the last-portion answer arrives late.
        rerender();
        expect(quantity(screen)).toBe('1');
        mockUseLastLoggedPortion.mockReturnValue({
          data: { quantity: 200, unit: 'g', variant_id: 'ref' },
        });
        rerender();
        expect(quantity(screen)).toBe('1');
      });

      it('never replaces an amount the person has typed', () => {
        useVariants([reference, cup]);
        const screen = renderScreen({ item: food });
        fireEvent.changeText(screen.getByTestId('quantity-input'), '7');
        mockUseLastLoggedPortion.mockReturnValue({
          data: { quantity: 3, unit: 'cup', variant_id: 'cup' },
        });
        screen.rerender(
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodEntryAddScreen
              navigation={navigation}
              route={{
                key: 'FoodEntryAdd-key',
                name: 'FoodEntryAdd',
                params: { item: food },
              }}
            />
          </SafeAreaProvider>
        );
        expect(quantity(screen)).toBe('7');
      });
    });
  });

  describe('a typed unit (#4161, #1940)', () => {
    const per100g = {
      id: 'variant-1',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 100,
      protein: 2,
      carbs: 4,
      fat: 6,
    };
    const savedJar = {
      ...per100g,
      id: 'jar',
      serving_size: 1,
      serving_unit: 'Jar (500 g)',
      calories: 500,
      protein: 10,
      carbs: 20,
      fat: 30,
    };
    const localItem = {
      ...baseLocalItem,
      servingSize: 100,
      servingUnit: 'g',
    };

    beforeEach(() => {
      mockTypedUnit = 'Jar';
      mockUseFoodVariants.mockReturnValue({
        variants: [per100g],
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });
      mockCreateVariant.mockResolvedValue(savedJar);
    });

    const addJar = async (screen: ReturnType<typeof renderScreen>) => {
      fireEvent.press(screen.getByText('Use "Jar"'));
      expect(screen.getByText('How much is 1 Jar?')).toBeTruthy();
      fireEvent.changeText(screen.getByLabelText('Portion amount'), '500');
      await act(async () => {
        fireEvent.press(screen.getByText('Save'));
      });
      expect(screen.queryByText('How much is 1 Jar?')).toBeNull();
    };
    const pressAdd = async (screen: ReturnType<typeof renderScreen>) => {
      await act(async () => {
        screen.UNSAFE_getByType(FooterSaveBar).props.onPress();
      });
    };

    it('saves it on your own food at once and logs one of it', async () => {
      const screen = renderScreen({ item: localItem });
      await addJar(screen);

      expect(mockCreateVariant).toHaveBeenCalledWith(
        expect.objectContaining({
          food_id: 'food-1',
          serving_size: 1,
          serving_unit: 'Jar (500 g)',
          calories: 500,
        })
      );
      await pressAdd(screen);
      expect(mockAddEntry).toHaveBeenCalledWith(
        expect.objectContaining({
          createEntryPayload: expect.objectContaining({
            variant_id: 'jar',
            unit: 'Jar (500 g)',
            quantity: 1,
          }),
        })
      );
    });

    it('saves it with a provider food only when the food is logged', async () => {
      const screen = renderScreen({
        item: {
          ...baseExternalItem,
          servingSize: 100,
          servingUnit: 'g',
          calories: 100,
          externalVariants: [
            {
              serving_size: 100,
              serving_unit: 'g',
              calories: 100,
              protein: 2,
              carbs: 4,
              fat: 6,
            },
          ],
        },
      });
      await addJar(screen);
      expect(mockCreateVariant).not.toHaveBeenCalled();
      expect(mockSaveFoodAsync).not.toHaveBeenCalled();

      await pressAdd(screen);
      expect(mockAddEntryAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          saveFoodPayload: expect.objectContaining({
            serving_size: 100,
            serving_unit: 'g',
            calories: 100,
          }),
          saveThenCreateVariantPayload: expect.objectContaining({
            serving_size: 1,
            serving_unit: 'Jar (500 g)',
            calories: 500,
            fat: 30,
          }),
          createEntryPayload: expect.objectContaining({ quantity: 1 }),
        })
      );
    });

    it('hands the new unit to the meal builder', async () => {
      const screen = renderScreen({
        item: localItem,
        pickerMode: 'meal-builder',
      });
      await addJar(screen);
      await pressAdd(screen);
      expect(mockSetPendingMealIngredientSelection).toHaveBeenCalledWith(
        expect.objectContaining({
          ingredient: expect.objectContaining({
            variant_id: 'jar',
            unit: 'Jar (500 g)',
            quantity: 1,
          }),
        })
      );
    });

    it("offers none on someone else's food", () => {
      const screen = renderScreen({
        item: { ...localItem, userId: 'someone-else' },
      });
      expect(screen.queryByText('Use "Jar"')).toBeNull();
    });
  });

  describe('logging saved meals by weight (g / oz)', () => {
    const chiliMeal = {
      id: 'meal-chili',
      name: 'Homemade Chili',
      description: null,
      notes: null,
      is_public: false,
      serving_size: 1,
      serving_unit: 'serving',
      total_servings: 4,
      images: [],
      foods: [
        {
          id: 'mf-1',
          food_id: 'beef-1',
          variant_id: 'v-beef',
          food_name: 'Ground Beef',
          quantity: 500,
          unit: 'g',
          serving_size: 100,
          serving_unit: 'g',
          calories: 250,
          protein: 26,
          carbs: 0,
          fat: 15,
        },
        {
          id: 'mf-2',
          food_id: 'broth-1',
          variant_id: 'v-broth',
          food_name: 'Broth',
          quantity: 200,
          unit: 'ml',
          serving_size: 100,
          serving_unit: 'ml',
          calories: 10,
          protein: 1,
          carbs: 1,
          fat: 0,
        },
      ],
    };

    it('switches a serving-based meal to grams, auto-sums ingredients, and submits entry_total_servings', () => {
      const screen = renderScreen({
        item: mealToFoodInfo(
          chiliMeal as unknown as Parameters<typeof mealToFoodInfo>[0]
        ),
      });

      fireEvent.press(screen.getByText('g'));

      const batchInput = screen.getByLabelText('Total dish weight (g)');
      expect(batchInput.props.value).toBe('700');
      expect(screen.getByTestId('quantity-input').props.value).toBe('175');

      fireEvent.changeText(screen.getByTestId('quantity-input'), '350');
      fireEvent.press(screen.getByText('Add Meal'));

      expect(mockAddMeal).toHaveBeenCalledWith(
        expect.objectContaining({
          meal_template_id: 'meal-chili',
          unit: 'g',
          quantity: 350,
          entry_total_servings: 700,
          foods: expect.arrayContaining([
            expect.objectContaining({ food_id: 'beef-1', quantity: 500 }),
            expect.objectContaining({ food_id: 'broth-1', quantity: 200 }),
          ]),
        })
      );
    });

    it('lets the user override total dish weight, retains it across unit switches, and resets back to the ingredient sum', () => {
      const screen = renderScreen({
        item: mealToFoodInfo(
          chiliMeal as unknown as Parameters<typeof mealToFoodInfo>[0]
        ),
      });

      fireEvent.press(screen.getByText('g'));

      const batchInput = screen.getByLabelText('Total dish weight (g)');
      expect(batchInput.props.value).toBe('700');

      fireEvent.changeText(batchInput, '620');
      fireEvent.changeText(screen.getByTestId('quantity-input'), '310');
      expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
        '620'
      );

      // Switching through serving and back to g preserves the custom 620 g batch and 310 g portion.
      fireEvent.press(screen.getByText('serving'));
      expect(screen.getByTestId('quantity-input').props.value).toBe('2');

      fireEvent.press(screen.getByText('g'));
      expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
        '620'
      );
      expect(screen.getByTestId('quantity-input').props.value).toBe('310');

      fireEvent.press(screen.getByText('Use ingredient sum (700 g)'));
      expect(screen.getByLabelText('Total dish weight (g)').props.value).toBe(
        '700'
      );
    });

    it('keeps a 1 g portion positive when switched to oz so Add Meal stays enabled', () => {
      const screen = renderScreen({
        item: mealToFoodInfo(
          chiliMeal as unknown as Parameters<typeof mealToFoodInfo>[0]
        ),
      });

      fireEvent.press(screen.getByText('g'));
      fireEvent.changeText(screen.getByTestId('quantity-input'), '1');
      fireEvent.press(screen.getByText('oz'));

      expect(
        Number(screen.getByTestId('quantity-input').props.value)
      ).toBeGreaterThan(0);
      fireEvent.press(screen.getByText('Add Meal'));
      expect(mockAddMeal).toHaveBeenCalledWith(
        expect.objectContaining({
          unit: 'oz',
        })
      );
    });

    it('clears quantity instead of inflating servings when switching from grams to serving with an empty batch weight', () => {
      const screen = renderScreen({
        item: mealToFoodInfo(
          chiliMeal as unknown as Parameters<typeof mealToFoodInfo>[0]
        ),
      });

      fireEvent.press(screen.getByText('g'));
      fireEvent.changeText(screen.getByTestId('quantity-input'), '350');
      fireEvent.changeText(screen.getByLabelText('Total dish weight (g)'), '');
      fireEvent.press(screen.getByText('serving'));

      expect(screen.getByTestId('quantity-input').props.value).toBe('');
      fireEvent.press(screen.getByText('Add Meal'));
      expect(mockAddMeal).not.toHaveBeenCalled();
    });
  });
});
