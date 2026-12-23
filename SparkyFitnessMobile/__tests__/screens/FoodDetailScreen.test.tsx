import React from 'react';
import { Alert } from 'react-native';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  pressAction,
  pressActionByAccessibilityLabel,
  findHeaderItemByAccessibilityLabel,
} from './helpers/nativeHeaderTestUtils';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { FoodHealthScore } from '@workspace/shared';
import FoodDetailScreen from '../../src/screens/FoodDetailScreen';
import { fetchFoodHealthScore } from '../../src/services/api/foodsApi';
import {
  scoreFoodForServing,
  type FoodInfoItem,
} from '../../src/types/foodInfo';
import type { FoodVariantDetail } from '../../src/types/foods';
import {
  useDeleteFood,
  useDeleteFoodVariant,
  useFavorites,
  useFoodVariants,
  usePreferences,
  useProfile,
  useServerConnection,
  useSetDefaultFoodVariant,
  useToggleFavorite,
} from '../../src/hooks';

jest.mock('../../src/hooks', () => ({
  useNutrientDisplayPreferences: jest.fn(() => ({ preferences: [] })),
  useDeleteFood: jest.fn(),
  useDeleteFoodVariant: jest.fn(() => ({
    deleteVariant: jest.fn(),
    isPending: false,
  })),
  useFoodVariants: jest.fn(),
  useSetDefaultFoodVariant: jest.fn(() => ({
    setDefaultVariant: jest.fn(),
    isPending: false,
  })),
  useProfile: jest.fn(),
  useRefetchOnFocus: jest.fn(),
  useServerConnection: jest.fn(),
  useUpdateFood: jest.fn(() => ({ updateFood: jest.fn(), isPending: false })),
  usePreferences: jest.fn(() => ({
    preferences: undefined,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useCustomNutrients: jest.fn(() => ({
    customNutrients: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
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

let mockNutriScoreOn = false;
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => key === 'nutriScore' && mockNutriScoreOn,
  }),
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
  // The delete ActionSheet's backdrop reads the theme through useUniwind.
  useUniwind: () => ({ theme: 'light', hasAdaptiveThemes: false }),
}));

jest.mock('../../src/services/api/foodsApi', () => ({
  updateFood: jest.fn(),
  fetchFoodHealthScore: jest.fn(),
  getFoodDeletionImpact: jest.fn().mockResolvedValue({
    foodEntriesCount: 0,
    mealFoodsCount: 0,
    mealPlansCount: 0,
    mealPlanTemplateAssignmentsCount: 0,
    totalReferences: 0,
    otherUserReferences: 0,
  }),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: any) => <View testID={`icon-${props.name}`} />,
  };
});

jest.mock('../../src/components/BottomSheetPicker', () => {
  const React = require('react');
  const { View, Text, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: ({ options, onSelect, renderTrigger, value }: any) => (
      <View>
        {renderTrigger?.({
          onPress: () => {},
          selectedOption: options.find((option: any) => option.value === value),
        })}
        {options.map((option: any) => (
          <Pressable key={option.value} onPress={() => onSelect(option.value)}>
            <Text>{option.label}</Text>
          </Pressable>
        ))}
      </View>
    ),
  };
});

const mockNavigation = {
  setOptions: jest.fn(),
  goBack: jest.fn(),
  navigate: jest.fn(),
  setParams: jest.fn(),
} as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const mockUseFoodVariants = useFoodVariants as jest.MockedFunction<
  typeof useFoodVariants
>;
const mockUseDeleteFood = useDeleteFood as jest.MockedFunction<
  typeof useDeleteFood
>;
const mockUseProfile = useProfile as jest.MockedFunction<typeof useProfile>;
const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseFavorites = useFavorites as jest.MockedFunction<
  typeof useFavorites
>;
const mockUseToggleFavorite = useToggleFavorite as jest.MockedFunction<
  typeof useToggleFavorite
>;
const mockUseSetDefaultFoodVariant =
  useSetDefaultFoodVariant as jest.MockedFunction<
    typeof useSetDefaultFoodVariant
  >;
const mockUseDeleteFoodVariant = useDeleteFoodVariant as jest.MockedFunction<
  typeof useDeleteFoodVariant
>;
const mockBuildDeleteOptions = jest.fn(() => [
  {
    mode: 'hide' as const,
    label: 'Hide from search',
    description: 'Keeps everything as it is.',
    destructive: false,
    onSelect: jest.fn(),
  },
]);

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

describe('FoodDetailScreen', () => {
  const navigation = mockNavigation;

  const baseItem = {
    id: 'food-1',
    name: 'Greek Yogurt',
    brand: 'Sparky',
    userId: 'user-1',
    sharedWithPublic: false,
    servingSize: 1,
    servingUnit: 'cup',
    calories: 100,
    protein: 15,
    carbs: 6,
    fat: 0,
    customNutrients: null,
    variantId: 'variant-1',
    source: 'local' as const,
    originalItem: {
      id: 'food-1',
      name: 'Greek Yogurt',
    },
  };

  const buildRoute = (itemOverrides: Record<string, unknown> = {}) => ({
    key: 'FoodDetail-key',
    name: 'FoodDetail' as const,
    params: {
      item: {
        ...baseItem,
        ...itemOverrides,
      },
    },
  });

  const buildRouteWithParams = (
    paramsOverrides: Record<string, unknown> = {},
    itemOverrides: Record<string, unknown> = {}
  ) => ({
    key: 'FoodDetail-key',
    name: 'FoodDetail' as const,
    params: {
      item: {
        ...baseItem,
        ...itemOverrides,
      },
      ...paramsOverrides,
    },
  });

  let queryClient: QueryClient;

  const renderScreen = (itemOverrides: Record<string, unknown> = {}) =>
    render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodDetailScreen
            navigation={navigation}
            route={buildRoute(itemOverrides) as any}
          />
        </SafeAreaProvider>
      </QueryClientProvider>
    );

  const renderScreenWithParams = (
    paramsOverrides: Record<string, unknown> = {},
    itemOverrides: Record<string, unknown> = {}
  ) =>
    render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <FoodDetailScreen
            navigation={navigation}
            route={buildRouteWithParams(paramsOverrides, itemOverrides) as any}
          />
        </SafeAreaProvider>
      </QueryClientProvider>
    );

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });
    jest.clearAllMocks();
    mockUseProfile.mockReturnValue({
      profile: { id: 'user-1' } as any,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseServerConnection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [],
      favoriteMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseToggleFavorite.mockReturnValue({
      toggleFavorite: jest.fn(),
      isPending: false,
    });
    mockUseDeleteFood.mockReturnValue({
      buildDeleteOptions: mockBuildDeleteOptions,
      invalidateCaches: jest.fn(),
      isPending: false,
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
        {
          id: 'variant-2',
          food_id: 'food-1',
          serving_size: 2,
          serving_unit: 'cup',
          calories: 200,
          protein: 30,
          carbs: 12,
          fat: 0,
        },
      ] as any,
      isLoading: false,
      isError: false,
    });
  });

  it('updates the displayed nutrition when the selected serving changes and logs the selected variant', async () => {
    const screen = renderScreen();

    expect(screen.getByText('Greek Yogurt')).toBeTruthy();
    expect(screen.getByText('100')).toBeTruthy();

    fireEvent.press(screen.getAllByText('2 cup (200 kcal)')[0]);

    await waitFor(() => {
      expect(screen.getByText('200')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('Log Food'));

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        item: expect.objectContaining({
          id: 'food-1',
          variantId: 'variant-2',
          calories: 200,
          servingSize: 2,
          servingUnit: 'cup',
        }),
      })
    );
  });

  it('opens the edit form for owned foods using the selected variant values', async () => {
    const screen = renderScreen();

    fireEvent.press(screen.getAllByText('2 cup (200 kcal)')[0]);
    pressAction(screen, navigation, 'Edit');

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodForm',
      expect.objectContaining({
        mode: 'edit-food',
        foodId: 'food-1',
        variantId: 'variant-2',
        initialValues: expect.objectContaining({
          name: 'Greek Yogurt',
          brand: 'Sparky',
          servingSize: '2',
          servingUnit: 'cup',
          calories: '200',
        }),
      })
    );
  });

  it('shows the food from the phone while the server cannot be reached, without actions that need the server', () => {
    mockUseServerConnection.mockReturnValue({
      status: 'unreachable',
      isConnected: false,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    } as any);

    const screen = renderScreen();

    expect(screen.queryByText("Can't reach your server")).toBeNull();
    // The servings kept on the phone are asked for; editing and deleting are not.
    expect(mockUseFoodVariants).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ enabled: true })
    );
    expect(screen.queryByText('Delete Food')).toBeNull();
  });

  it('hides edit and delete actions for public foods owned by another user', () => {
    const screen = renderScreen({
      userId: 'user-2',
      sharedWithPublic: true,
    });

    expect(screen.queryByText('Edit')).toBeNull();
    expect(screen.queryByText('Delete Food')).toBeNull();
  });

  it('opens the delete options sheet instead of deleting outright', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Delete Food'));

    // The button presents Hide / Delete / Delete-including-history; it must
    // never delete on a single tap the way the old confirm dialog did.
    expect(screen.getByText('Delete food')).toBeTruthy();
  });

  it('toggles the food favorite from the header star', () => {
    const toggleFavorite = jest.fn();
    mockUseToggleFavorite.mockReturnValue({ toggleFavorite, isPending: false });

    const screen = renderScreen();

    // Not yet starred: the action offers to add.
    expect(
      findHeaderItemByAccessibilityLabel(navigation, 'Add to favorites')
    ).toBeDefined();

    pressActionByAccessibilityLabel(screen, navigation, 'Add to favorites');
    expect(toggleFavorite).toHaveBeenCalledWith({
      type: 'food',
      id: 'food-1',
      isFavorite: false,
    });
  });

  it('shows the starred state when the food is a favorite', () => {
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [{ id: 'food-1' }],
      favoriteMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);

    renderScreen();

    expect(
      findHeaderItemByAccessibilityLabel(navigation, 'Remove from favorites')
    ).toBeDefined();
  });

  it('offers no favorite star for external (unsaved) foods', () => {
    renderScreen({ source: 'external' });

    expect(
      findHeaderItemByAccessibilityLabel(navigation, 'Add to favorites')
    ).toBeUndefined();
  });

  it('keeps the detail view on the simple serving picker', async () => {
    const screen = renderScreen();

    expect(screen.queryByText('Create Draft Unit')).toBeNull();
    fireEvent.press(screen.getAllByText('2 cup (200 kcal)')[0]);

    await waitFor(() => {
      expect(screen.getByText('200')).toBeTruthy();
    });
  });

  it('shows the Barcode row with the current value for owned foods', () => {
    const screen = renderScreen({ barcode: '3017620422003' });

    expect(screen.getByText('Barcode')).toBeTruthy();
    expect(screen.getByText('3017620422003')).toBeTruthy();
  });

  it('shows "Not set" on the Barcode row when no barcode is stored', () => {
    const screen = renderScreen({ barcode: null });

    expect(screen.getByText('Barcode')).toBeTruthy();
    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('hides the Barcode row for foods the user does not own', () => {
    const screen = renderScreen({
      userId: 'user-2',
      sharedWithPublic: true,
      barcode: '3017620422003',
    });

    expect(screen.queryByText('Barcode')).toBeNull();
  });

  it('navigates to EditBarcode with the current barcode and returnKey on tap', () => {
    const screen = renderScreen({ barcode: '3017620422003' });

    fireEvent.press(screen.getByText('Barcode'));

    expect(navigation.navigate).toHaveBeenCalledWith('EditBarcode', {
      foodId: 'food-1',
      foodName: 'Greek Yogurt',
      currentBarcode: '3017620422003',
      returnKey: 'FoodDetail-key',
    });
  });

  it('merges updatedBarcode and clears the param', async () => {
    const screen = renderScreenWithParams(
      { updatedBarcode: '0012345678905' },
      { barcode: null }
    );

    await waitFor(() => {
      expect(screen.getByText('0012345678905')).toBeTruthy();
    });
    expect(navigation.setParams).toHaveBeenCalledWith({
      updatedBarcode: undefined,
    });
  });

  it('clears the stored barcode when updatedBarcode is null', async () => {
    const screen = renderScreenWithParams(
      { updatedBarcode: null },
      { barcode: '3017620422003' }
    );

    await waitFor(() => {
      expect(screen.getByText('Not set')).toBeTruthy();
    });
    expect(screen.queryByText('3017620422003')).toBeNull();
  });

  it('adopts the returned selected variant after editing', async () => {
    const screen = renderScreenWithParams({
      updatedItem: {
        ...baseItem,
        servingSize: 2,
        servingUnit: 'cup',
        calories: 200,
        protein: 30,
        carbs: 12,
        fat: 0,
        variantId: 'variant-2',
      },
      updatedSelectedVariantId: 'variant-2',
    });

    await waitFor(() => {
      expect(screen.getByText('200')).toBeTruthy();
    });

    expect(screen.getAllByText('2 cup (200 kcal)')[0]).toBeTruthy();
    expect(navigation.setParams).toHaveBeenCalledWith({
      updatedItem: undefined,
      updatedSelectedVariantId: undefined,
    });
  });

  describe('Nutri-Score and front-of-pack warnings', () => {
    const healthScore = {
      nutri_score: { grade: 'd', score: 12, source: 'computed' },
      warnings: {
        brazil: ['added_sugars', 'sodium'],
        chile: ['calories'],
        mexico: [],
      },
    };
    const withPreferences = (preferences: Record<string, unknown>) =>
      (usePreferences as jest.Mock).mockReturnValue({
        preferences,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });

    afterEach(() => {
      mockNutriScoreOn = false;
    });

    it('hides the badge and the warnings while Nutri-Score and the region are off', () => {
      withPreferences({});
      const screen = renderScreen({ healthScore });

      expect(screen.queryByTestId('nutri-score-badge')).toBeNull();
      expect(screen.queryByTestId('front-of-pack-warnings-brazil')).toBeNull();
    });

    it('shows the badge once the Nutri-Score feature is on', () => {
      mockNutriScoreOn = true;
      withPreferences({});
      const screen = renderScreen({ healthScore });

      expect(screen.getByTestId('nutri-score-badge')).toBeTruthy();
      expect(screen.queryByTestId('front-of-pack-warnings-brazil')).toBeNull();
    });

    it('shows the warnings of the chosen region only', () => {
      withPreferences({ front_of_pack_region: 'brazil' });
      const screen = renderScreen({ healthScore });

      expect(screen.queryByTestId('nutri-score-badge')).toBeNull();
      expect(screen.getByText('High in added sugar')).toBeTruthy();
      expect(screen.getByText('High in sodium')).toBeTruthy();
      expect(screen.queryByText('High in calories')).toBeNull();
    });

    it('renders nothing for a region with no warnings', () => {
      withPreferences({ front_of_pack_region: 'mexico' });
      const screen = renderScreen({ healthScore });

      expect(screen.queryByTestId('front-of-pack-warnings-mexico')).toBeNull();
    });
  });

  it('sets a non-default serving as default and deletes a non-default serving', async () => {
    const setDefaultVariant = jest.fn().mockResolvedValue({});
    const deleteVariant = jest.fn().mockResolvedValue({ message: 'deleted' });
    mockUseSetDefaultFoodVariant.mockReturnValue({
      setDefaultVariant,
      isPending: false,
    });
    mockUseDeleteFoodVariant.mockReturnValue({
      deleteVariant,
      isPending: false,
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
          is_default: true,
        },
        {
          id: 'variant-2',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 60,
          protein: 10,
          carbs: 4,
          fat: 0,
          is_default: false,
        },
      ],
      isLoading: false,
      isError: false,
    });

    const alertSpy = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _message, buttons) => {
        const deleteButton = buttons?.find(
          (button) => button.style === 'destructive'
        );
        deleteButton?.onPress?.();
      });

    const screen = renderScreen();

    expect(screen.getByText('Default')).toBeTruthy();
    expect(
      screen.getByText(
        'Switch to another serving to change the default or delete it.'
      )
    ).toBeTruthy();
    expect(screen.queryByText('Set as default')).toBeNull();

    // Switch to the non-default serving in the picker
    fireEvent.press(screen.getByText('100 g (60 kcal)'));

    await waitFor(() => {
      expect(screen.getByText('Set as default')).toBeTruthy();
      expect(screen.getByText('Delete serving')).toBeTruthy();
    });

    fireEvent.press(screen.getByText('Set as default'));
    await waitFor(() => {
      expect(setDefaultVariant).toHaveBeenCalledWith({
        foodId: 'food-1',
        variantId: 'variant-2',
      });
    });

    fireEvent.press(screen.getByText('Delete serving'));
    await waitFor(() => {
      expect(deleteVariant).toHaveBeenCalledWith({
        foodId: 'food-1',
        variantId: 'variant-2',
      });
    });

    alertSpy.mockRestore();
  });

  describe('health score after a default-serving change', () => {
    const computedGrade: FoodHealthScore = {
      nutri_score: { grade: 'd', score: 12, source: 'computed' },
      warnings: { brazil: [], chile: [], mexico: [] },
    };
    const newDefault: FoodVariantDetail = {
      id: 'variant-2',
      food_id: 'food-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 60,
      protein: 10,
      carbs: 4,
      fat: 0,
      saturated_fat: 0,
      sugars: 4,
      sodium: 40,
      is_default: false,
    };
    const mockFetchFoodHealthScore =
      fetchFoodHealthScore as jest.MockedFunction<typeof fetchFoodHealthScore>;

    const providerGrade: FoodHealthScore = {
      nutri_score: { grade: 'a', score: null, source: 'provider' },
      warnings: { brazil: [], chile: [], mexico: [] },
    };

    const pressSetDefault = async (
      shownScore = computedGrade,
      setDefaultVariant = jest.fn().mockResolvedValue({})
    ) => {
      mockNutriScoreOn = true;
      mockUseSetDefaultFoodVariant.mockReturnValue({
        setDefaultVariant,
        isPending: false,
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
            is_default: true,
          },
          newDefault,
        ],
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      });
      const screen = renderScreen({ healthScore: shownScore });
      fireEvent.press(screen.getByText('100 g (60 kcal)'));
      fireEvent.press(await screen.findByText('Set as default'));
      return screen;
    };

    const setNewDefault = async (
      shownScore = computedGrade,
      setDefaultVariant = jest.fn().mockResolvedValue({})
    ) => {
      const screen = await pressSetDefault(shownScore, setDefaultVariant);
      await waitFor(() =>
        expect(mockFetchFoodHealthScore).toHaveBeenCalledWith('food-1')
      );
      return screen;
    };

    const showSavedEdit = (
      screen: Awaited<ReturnType<typeof pressSetDefault>>,
      healthScore: FoodHealthScore
    ) =>
      screen.rerender(
        <QueryClientProvider client={queryClient}>
          <SafeAreaProvider initialMetrics={{ insets, frame }}>
            <FoodDetailScreen
              navigation={navigation}
              route={
                buildRouteWithParams({
                  updatedItem: { ...baseItem, healthScore },
                }) as any
              }
            />
          </SafeAreaProvider>
        </QueryClientProvider>
      );

    afterEach(() => {
      mockNutriScoreOn = false;
    });

    it('shows the score the server holds after the save', async () => {
      mockFetchFoodHealthScore.mockResolvedValue(providerGrade);

      const screen = await setNewDefault();

      expect(
        await screen.findByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
    });

    it('estimates the score on the phone when the server score cannot be read', async () => {
      mockFetchFoodHealthScore.mockResolvedValue(undefined);
      const estimate = scoreFoodForServing(
        { ...baseItem, healthScore: computedGrade } as FoodInfoItem,
        newDefault
      ).nutri_score;

      const screen = await setNewDefault();

      expect(estimate?.grade).not.toBe(computedGrade.nutri_score?.grade);
      expect(
        await screen.findByLabelText(
          `Nutri-Score ${estimate?.grade.toUpperCase()} (calculated from nutrients)`
        )
      ).toBeTruthy();
    });

    it('does not carry the provider grade into the estimate for a new default', async () => {
      mockFetchFoodHealthScore.mockResolvedValue(undefined);

      const screen = await setNewDefault(providerGrade);

      expect(
        await screen.findByLabelText(/calculated from nutrients/)
      ).toBeTruthy();
      expect(
        screen.queryByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeNull();
    });

    it('ignores the score of a default change a later one superseded', async () => {
      let answerFirst: (score: FoodHealthScore) => void = () => {};
      mockFetchFoodHealthScore
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerFirst = resolve;
          })
        )
        .mockResolvedValueOnce(providerGrade);

      const screen = await setNewDefault();
      fireEvent.press(await screen.findByText('Set as default'));
      expect(
        await screen.findByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
      await act(async () => {
        answerFirst(computedGrade);
      });

      expect(
        screen.getByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
      expect(screen.queryByLabelText(/Nutri-Score D/)).toBeNull();
    });

    it('keeps the score of a default change when a later attempt fails', async () => {
      let answerFirst: (score: FoodHealthScore) => void = () => {};
      mockFetchFoodHealthScore.mockReturnValueOnce(
        new Promise((resolve) => {
          answerFirst = resolve;
        })
      );
      const setDefaultVariant = jest
        .fn()
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('offline'));

      const screen = await setNewDefault(computedGrade, setDefaultVariant);
      fireEvent.press(await screen.findByText('Set as default'));
      await waitFor(() => expect(setDefaultVariant).toHaveBeenCalledTimes(2));
      await act(async () => {
        answerFirst(providerGrade);
      });

      expect(
        await screen.findByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
    });

    it('keeps the score a saved edit returned over an older default change read', async () => {
      let answerDefaultChange: (score: FoodHealthScore) => void = () => {};
      mockFetchFoodHealthScore.mockReturnValueOnce(
        new Promise((resolve) => {
          answerDefaultChange = resolve;
        })
      );

      const screen = await setNewDefault(computedGrade);
      showSavedEdit(screen, providerGrade);
      expect(
        await screen.findByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
      await act(async () => {
        answerDefaultChange(computedGrade);
      });

      expect(
        screen.getByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
    });

    it('keeps the score of an edit saved while the default change was pending', async () => {
      let finishDefaultChange: () => void = () => {};
      const setDefaultVariant = jest.fn().mockReturnValueOnce(
        new Promise<object>((resolve) => {
          finishDefaultChange = () => resolve({});
        })
      );
      mockFetchFoodHealthScore.mockResolvedValue(undefined);

      const screen = await pressSetDefault(computedGrade, setDefaultVariant);
      await waitFor(() => expect(setDefaultVariant).toHaveBeenCalled());
      showSavedEdit(screen, providerGrade);
      expect(
        await screen.findByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
      await act(async () => {
        finishDefaultChange();
      });
      await waitFor(() =>
        expect(mockFetchFoodHealthScore).toHaveBeenCalledWith('food-1')
      );

      expect(
        screen.getByLabelText('Nutri-Score A (from Open Food Facts)')
      ).toBeTruthy();
    });
  });

  it('hides serving management actions when user does not own the food', () => {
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
          is_default: true,
        },
        {
          id: 'variant-2',
          food_id: 'food-1',
          serving_size: 100,
          serving_unit: 'g',
          calories: 60,
          protein: 10,
          carbs: 4,
          fat: 0,
          is_default: false,
        },
      ],
      isLoading: false,
      isError: false,
    });

    const screen = renderScreen({ userId: 'other-user' });
    fireEvent.press(screen.getByText('100 g (60 kcal)'));

    expect(screen.queryByText('Set as default')).toBeNull();
    expect(screen.queryByText('Delete serving')).toBeNull();
  });
});
