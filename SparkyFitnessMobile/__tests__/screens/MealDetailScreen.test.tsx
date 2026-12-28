import { mockRecipeBook } from './helpers/recipeBookFeatures';
import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import MealDetailScreen from '../../src/screens/MealDetailScreen';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';
import {
  useDeleteMeal,
  useFavorites,
  useMeal,
  useProfile,
  useServerConnection,
  useToggleFavorite,
} from '../../src/hooks';
import { useRecipeImportAccess } from '../../src/hooks/useRecipeImport';
import { useNfcSupport } from '../../src/hooks/useNfcSupport';
import {
  fetchRecipeSource,
  syncRecipeNutrition,
} from '../../src/services/api/recipeImportApi';
import type { RecipeImportSource } from '@workspace/shared';
import type { Meal } from '../../src/types/meals';

jest.mock('../../src/hooks/useRecipeImport', () => ({
  ...jest.requireActual<typeof import('../../src/hooks/useRecipeImport')>(
    '../../src/hooks/useRecipeImport'
  ),
  useRecipeImportAccess: jest.fn(() => null),
}));

jest.mock('../../src/hooks/useNfcSupport', () => ({
  useNfcSupport: jest.fn(),
}));
jest.mock('../../src/hooks/useActionTags', () => ({
  useActionTagsQuery: () => ({ tags: [] }),
}));
jest.mock('../../src/services/api/recipeImportApi', () => ({
  fetchRecipeSource: jest.fn(),
  syncRecipeNutrition: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useNutrientDisplayPreferences: jest.fn(() => ({ preferences: [] })),
  useDeleteMeal: jest.fn(),
  useMeal: jest.fn(),
  useProfile: jest.fn(),
  useServerConnection: jest.fn(),
  useUpdateMeal: jest.fn(() => ({ updateMeal: jest.fn(), isPending: false })),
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

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

jest.mock('../../src/components/NutritionMacroCard', () => {
  const { Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ calories, heading }: any) => (
      <View>
        {heading ? <Text>{heading}</Text> : null}
        <Text>{Math.round(calories)} calories</Text>
      </View>
    ),
  };
});

const mockNavigation = {
  goBack: jest.fn(),
  navigate: jest.fn(),
  push: jest.fn(),
  setOptions: jest.fn(),
} as any;
const mockUseFocusEffect = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => mockUseFocusEffect(callback),
}));

const mockUseDeleteMeal = useDeleteMeal as jest.MockedFunction<
  typeof useDeleteMeal
>;
const mockUseMeal = useMeal as jest.MockedFunction<typeof useMeal>;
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
const mockConfirmAndDelete = jest.fn();

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function buildMeal(overrides: Partial<Meal> = {}): Meal {
  return {
    id: 'meal-1',
    user_id: 'user-1',
    name: 'Lunch Bowl',
    description: 'Chicken and rice',
    is_public: false,
    serving_size: 2,
    serving_unit: 'servings',
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-04-01T00:00:00.000Z',
    foods: [
      {
        id: 'meal-food-1',
        food_id: 'food-1',
        variant_id: 'variant-1',
        quantity: 2,
        unit: 'serving',
        food_name: 'Chicken',
        brand: null,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 200,
        protein: 30,
        carbs: 0,
        fat: 6,
      },
    ],
    ...overrides,
  };
}

describe('MealDetailScreen', () => {
  const meal = buildMeal();
  const navigation = mockNavigation;
  const route = {
    key: 'MealDetail-key',
    name: 'MealDetail' as const,
    params: {
      mealId: meal.id,
      initialMeal: meal,
    },
  };

  let queryClient: QueryClient;

  const renderScreen = () =>
    render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <MealDetailScreen navigation={navigation} route={route} />
        </SafeAreaProvider>
      </QueryClientProvider>
    );

  // On iOS the Edit action lives in the native header, applied via
  // navigation.setOptions({ unstable_headerRightItems }); pull it back out to
  // assert on the native item config.
  const getHeaderRightItems = () =>
    (navigation.setOptions as jest.Mock).mock.calls.at(-1)?.[0]
      ?.unstable_headerRightItems;

  beforeEach(async () => {
    await act(async () => {
      await initializeI18n('en');
      await i18n.changeLanguage('en');
    });
    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
        },
      },
    });
    jest.clearAllMocks();
    jest.mocked(useRecipeImportAccess).mockReturnValue(null);
    jest.mocked(useNfcSupport).mockReturnValue({
      supported: false,
      enabled: false,
      isLoading: false,
      refetch: jest.fn(),
    });
    mockUseServerConnection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseProfile.mockReturnValue({
      profile: { id: 'user-1' } as any,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseMeal.mockReturnValue({
      meal,
      isLoading: false,
      isError: false,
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
    mockUseDeleteMeal.mockReturnValue({
      confirmAndDelete: mockConfirmAndDelete,
      isPending: false,
    });
  });

  it.each([
    { owner: true, scope: 'server:user-1', nfc: true, sourceVisible: true },
    { owner: true, scope: 'server:user-1', nfc: false, sourceVisible: true },
    { owner: false, scope: 'server:user-2', nfc: true, sourceVisible: false },
    { owner: true, scope: null, nfc: true, sourceVisible: false },
  ])(
    'keeps source ownership separate from NFC availability: %j',
    async ({ owner, scope, nfc, sourceVisible }) => {
      jest.mocked(useRecipeImportAccess).mockReturnValue(scope);
      jest.mocked(useNfcSupport).mockReturnValue({
        supported: nfc,
        enabled: nfc,
        isLoading: false,
        refetch: jest.fn(),
      });
      if (!owner) {
        mockUseMeal.mockReturnValue({
          meal: buildMeal({ user_id: 'another-user' }),
          isLoading: false,
          isError: false,
          refetch: jest.fn(),
        });
      }
      const source: RecipeImportSource = {
        providerId: 'provider',
        recipeId: 'recipe',
        recipeSlug: 'rice',
        name: 'Original rice recipe',
        recipeServings: 4,
        sourceFingerprint: 'a'.repeat(64),
        ingredients: [],
        mappings: [],
        syncWarnings: [],
        syncEligible: true,
        lastSyncedAt: null,
        mealId: 'meal-1',
      };
      jest.mocked(fetchRecipeSource).mockResolvedValue(source);
      const screen = renderScreen();

      if (sourceVisible) {
        expect(await screen.findByText('Mealie source')).toBeTruthy();
        expect(fetchRecipeSource).toHaveBeenCalledWith('meal-1');
        expect(screen.getByText('Sync nutrition to Mealie')).toBeTruthy();
      } else {
        expect(screen.queryByText('Mealie source')).toBeNull();
        expect(fetchRecipeSource).not.toHaveBeenCalled();
      }
      expect(syncRecipeNutrition).not.toHaveBeenCalled();
      if (nfc) {
        fireEvent.press(screen.getByText('Add NFC tag'));
        expect(navigation.navigate).toHaveBeenCalledWith('ActionTagForm', {
          presetAction: {
            type: 'meal',
            meal_template_id: 'meal-1',
            quantity: 2,
            unit: 'servings',
            meal: { mode: 'auto' },
          },
        });
        await waitFor(() => expect(syncRecipeNutrition).not.toHaveBeenCalled());
      } else {
        expect(screen.queryByText('Add NFC tag')).toBeNull();
      }
    }
  );

  it('keeps the meal and hides the recipe and cooking action', () => {
    mockRecipeBook.enabled = false;
    mockUseMeal.mockReturnValue({
      meal: buildMeal({
        recipe_steps: [{ text: 'Chop', section: null, timer_seconds: null }],
      }),
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen();
    expect(screen.getByText('Lunch Bowl')).toBeTruthy();
    expect(screen.queryByText('Start cooking')).toBeNull();
    expect(screen.queryByText('Chop')).toBeNull();
  });

  it('shows the meal from the phone while the server cannot be reached, without delete', () => {
    mockUseServerConnection.mockReturnValue({
      status: 'unreachable',
      isConnected: false,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    } as any);

    const screen = renderScreen();

    expect(screen.getByText('Lunch Bowl')).toBeTruthy();
    expect(screen.queryByText("Can't reach your server")).toBeNull();
    expect(mockUseMeal).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ enabled: true })
    );
    expect(screen.queryByText('Delete Meal')).toBeNull();
  });

  it('shows owner edit and delete actions', () => {
    const screen = renderScreen();

    expect(screen.getByText('Lunch Bowl')).toBeTruthy();
    expect(screen.getByText('Per serving')).toBeTruthy();
    expect(screen.getByText('Delete Meal')).toBeTruthy();

    const headerRightItems = getHeaderRightItems();
    expect(headerRightItems).toBeTruthy();
    // Favorite star first (accent button), then the owner-gated Edit action.
    expect(headerRightItems()).toEqual([
      expect.objectContaining({
        type: 'button',
        identifier: 'meal-detail-favorite',
        accessibilityLabel: 'Add to favorites',
        sharesBackground: true,
      }),
      expect.objectContaining({
        type: 'button',
        identifier: 'meal-detail-share',
        sharesBackground: true,
      }),
      expect.objectContaining({
        type: 'button',
        label: 'Edit',
        identifier: 'meal-detail-edit',
        sharesBackground: true,
      }),
    ]);
  });

  it('logs the meal from the detail screen', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Log Meal'));

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        item: expect.objectContaining({
          id: 'meal-1',
          name: 'Lunch Bowl',
          source: 'meal',
        }),
      })
    );
  });

  it('allows adjusting an ingredient quantity and logs with customized foods', () => {
    const screen = renderScreen();

    // Tap on ingredient to open modal
    fireEvent.press(screen.getByText('Chicken'));

    // Modal is open, update quantity
    const input = screen.getByDisplayValue('2');
    fireEvent.changeText(input, '3');
    fireEvent.press(screen.getByText('Apply'));

    // Tap Log Meal
    fireEvent.press(screen.getByText('Log Meal'));

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        customizedFoods: [
          expect.objectContaining({
            food_name: 'Chicken',
            quantity: 3,
          }),
        ],
      })
    );
    // The item keeps the saved ingredients, which Reset returns to.
    const params = (navigation.navigate as jest.Mock).mock.calls[0][1];
    expect(params.item.originalItem.foods).toEqual([
      expect.objectContaining({ food_name: 'Chicken', quantity: 2 }),
    ]);
  });

  it('allows resetting customized foods back to template', () => {
    const screen = renderScreen();

    // Adjust ingredient
    fireEvent.press(screen.getByText('Chicken'));
    fireEvent.changeText(screen.getByDisplayValue('2'), '4');
    fireEvent.press(screen.getByText('Apply'));

    // Reset button should now be visible
    expect(screen.getByText('Reset')).toBeTruthy();
    fireEvent.press(screen.getByText('Reset'));

    // Tap Log Meal
    fireEvent.press(screen.getByText('Log Meal'));

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.not.objectContaining({
        customizedFoods: expect.anything(),
      })
    );
  });

  it('navigates to food search when Add Food is pressed', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Add Food'));

    expect(navigation.push).toHaveBeenCalledWith('FoodSearch', {
      pickerMode: 'meal-builder',
    });
  });

  it('opens a prefilled meal plan form from the detail screen', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Plan Meal'));

    expect(navigation.navigate).toHaveBeenCalledWith('MealPlanForm', {
      initialMeal: meal,
    });
  });

  it('opens MealAdd in edit mode for owners', () => {
    renderScreen();

    // [0] is the favorite star, [1] is the share toggle, [2] is the edit action.
    const editItem = getHeaderRightItems()()[2];
    editItem.onPress();

    expect(navigation.navigate).toHaveBeenCalledWith('MealAdd', {
      mode: 'edit',
      mealId: 'meal-1',
      initialMeal: meal,
    });
  });

  it('hides edit and delete but keeps the favorite star for non-owners', () => {
    mockUseProfile.mockReturnValue({
      profile: { id: 'user-2' } as any,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    // A non-owner can still favorite an accessible meal (access is verified
    // server-side on add), so the star remains while Edit/Delete drop out.
    expect(getHeaderRightItems()()).toEqual([
      expect.objectContaining({ identifier: 'meal-detail-favorite' }),
    ]);
    expect(screen.queryByText('Delete Meal')).toBeNull();
    expect(screen.getByText('Log Meal')).toBeTruthy();
    expect(screen.getByText('Plan Meal')).toBeTruthy();
  });

  it('triggers delete confirmation from the delete action', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Delete Meal'));

    expect(mockConfirmAndDelete).toHaveBeenCalledTimes(1);
  });

  it('toggles the meal favorite from the header star', () => {
    const toggleFavorite = jest.fn();
    mockUseToggleFavorite.mockReturnValue({ toggleFavorite, isPending: false });

    renderScreen();

    const favItem = getHeaderRightItems()().find(
      (item: { identifier?: string }) =>
        item.identifier === 'meal-detail-favorite'
    );
    expect(favItem?.accessibilityLabel).toBe('Add to favorites');

    favItem.onPress();
    expect(toggleFavorite).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'meal', id: 'meal-1', isFavorite: false })
    );
  });

  it('keeps food content literal and uses the localized fallback for missing food names', async () => {
    const localizedMeal = buildMeal({
      foods: [
        {
          ...meal.foods[0],
          food_name: null,
          brand: 'Dragon Brand',
        } as any,
      ],
    });
    mockUseMeal.mockReturnValue({
      meal: localizedMeal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen();

    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(screen.getByText(/^Produkt/)).toBeTruthy();
    expect(screen.queryByText('Food')).toBeNull();
    expect(screen.getByText('Dragon Brand', { exact: false })).toBeTruthy();

    screen.unmount();
    const literalMeal = buildMeal({
      foods: [
        {
          ...meal.foods[0],
          food_name: 'Dragon Custom Food',
          brand: 'Dragon Brand',
        } as any,
      ],
    });
    mockUseMeal.mockReturnValue({
      meal: literalMeal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const literal = renderScreen();
    expect(
      literal.getByText('Dragon Custom Food', { exact: false })
    ).toBeTruthy();
    expect(literal.getByText('Dragon Brand', { exact: false })).toBeTruthy();
    expect(literal.queryByText('Food')).toBeNull();
    literal.unmount();
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  it('shows the starred state when the meal is a favorite', () => {
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [],
      favoriteMeals: [{ id: 'meal-1' }],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);

    renderScreen();

    const favItem = getHeaderRightItems()().find(
      (item: { identifier?: string }) =>
        item.identifier === 'meal-detail-favorite'
    );
    expect(favItem?.accessibilityLabel).toBe('Remove from favorites');
  });

  // Regression: the makes-summary must use i18next count pluralization for
  // application-owned servings/ingredients labels instead of a manual
  // `count === 1 ? singular : plural` ternary. PL requires one/few/many/other.
  const renderWithMakes = async (
    lang: 'en' | 'pl',
    servings: number,
    foodCount: number
  ) => {
    const foods = Array.from(
      { length: foodCount },
      (_, i) =>
        ({
          ...meal.foods[0],
          id: `mf-${i}`,
          food_id: `f-${i}`,
          variant_id: `v-${i}`,
          food_name: `Food ${i + 1}`,
        }) as any
    );
    const localizedMeal = buildMeal({
      total_servings: servings,
      serving_size: servings,
      foods,
    });
    mockUseMeal.mockReturnValue({
      meal: localizedMeal,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen();
    await act(async () => {
      await i18n.changeLanguage(lang);
    });
    return screen;
  };

  describe('makes-summary pluralization (real catalogs)', () => {
    it('EN: 1 serving / 1 ingredient (singular)', async () => {
      const screen = await renderWithMakes('en', 1, 1);
      expect(
        screen.getByText('Makes 1 serving · 1 ingredient', { exact: false })
      ).toBeTruthy();
      screen.unmount();
    });

    it('EN: 2 servings / 2 ingredients (plural)', async () => {
      const screen = await renderWithMakes('en', 2, 2);
      expect(
        screen.getByText('Makes 2 servings · 2 ingredients', { exact: false })
      ).toBeTruthy();
      screen.unmount();
    });

    const expectMakesPl = (
      screen: Awaited<ReturnType<typeof renderWithMakes>>,
      count: number,
      form: 'one' | 'few' | 'many'
    ) => {
      expect(
        screen.getByText(
          `${count} ${catalogText('pl', `mealDetail.servingsLabel_${form}`)}`,
          { exact: false }
        )
      ).toBeTruthy();
      expect(
        screen.getByText(
          `${count} ${catalogText('pl', `mealDetail.ingredientsLabel_${form}`)}`,
          { exact: false }
        )
      ).toBeTruthy();
    };

    it('PL: 1 porcja / 1 składnik (one)', async () => {
      const screen = await renderWithMakes('pl', 1, 1);
      expectMakesPl(screen, 1, 'one');
      screen.unmount();
    });

    it('PL: 2 porcje / 2 składniki (few)', async () => {
      const screen = await renderWithMakes('pl', 2, 2);
      expectMakesPl(screen, 2, 'few');
      screen.unmount();
    });

    it('PL: 3 porcje / 3 składniki (few)', async () => {
      const screen = await renderWithMakes('pl', 3, 3);
      expectMakesPl(screen, 3, 'few');
      screen.unmount();
    });

    it('PL: 5 porcji / 5 składników (many)', async () => {
      const screen = await renderWithMakes('pl', 5, 5);
      expectMakesPl(screen, 5, 'many');
      screen.unmount();
    });

    it('PL: 12 porcji / 12 składników (many)', async () => {
      const screen = await renderWithMakes('pl', 12, 12);
      expectMakesPl(screen, 12, 'many');
      screen.unmount();
    });

    it('PL: 22 porcje / 22 składniki (few)', async () => {
      const screen = await renderWithMakes('pl', 22, 22);
      expectMakesPl(screen, 22, 'few');
      screen.unmount();
    });

    it('PL: 25 porcji / 25 składników (many)', async () => {
      const screen = await renderWithMakes('pl', 25, 25);
      expectMakesPl(screen, 25, 'many');
      screen.unmount();
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    });
  });
});
