import React from 'react';
import { ActivityIndicator } from 'react-native';
import { QueryClient } from '@tanstack/react-query';
const mockIdentityClient = new QueryClient();
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual<typeof import('@tanstack/react-query')>(
    '@tanstack/react-query'
  ),
  useQueryClient: () => mockIdentityClient,
  // A row reads its other units through useQuery; this suite is about the
  // screen, so it answers with no units rather than needing a provider.
  useQuery: jest.fn(() => ({ data: undefined })),
}));
jest.mock('../../src/hooks/useRecipeImport', () => ({
  ...jest.requireActual<typeof import('../../src/hooks/useRecipeImport')>(
    '../../src/hooks/useRecipeImport'
  ),
  useRecipeImportAccess: () => 'owner-server',
}));
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import FoodSearchScreen from '../../src/screens/FoodSearchScreen';
import { fetchExternalFoodDetails } from '../../src/services/api/externalFoodSearchApi';
import { ApiError } from '../../src/services/api/errors';
import {
  useExternalFoodSearch,
  useExternalProviders,
  useAllProvidersSearch,
  useFoodSearch,
  useFoods,
  useFavorites,
  useMealSearch,
  useMeals,
  usePreferences,
  useRecentMeals,
  useServerConnection,
  useTopMeals,
} from '../../src/hooks';
import { useNativeIOSHeadersActive } from '../../src/services/nativeTabBarPreference';
import type { RootStackScreenProps } from '../../src/types/navigation';
import type { Meal } from '../../src/types/meals';
import type { FoodItem } from '../../src/types/foods';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import {
  findHeaderItemByAccessibilityLabel,
  findHeaderMenuAction,
  pressHeaderMenuAction,
} from './helpers/nativeHeaderTestUtils';

jest.mock('../../src/services/nativeTabBarPreference', () => ({
  ...jest.requireActual<
    typeof import('../../src/services/nativeTabBarPreference')
  >('../../src/services/nativeTabBarPreference'),
  useNativeIOSHeadersActive: jest.fn(() => true),
}));

jest.mock('../../src/hooks', () => ({
  useExternalFoodSearch: jest.fn(),
  useExternalProviders: jest.fn(),
  useAllProvidersSearch: jest.fn(),
  useFoodSearch: jest.fn(),
  useFoods: jest.fn(),
  useFavorites: jest.fn(),
  useMealSearch: jest.fn(),
  useMeals: jest.fn(),
  usePreferences: jest.fn(),
  useRecentMeals: jest.fn(),
  useServerConnection: jest.fn(),
  useTopMeals: jest.fn(),
  useProfile: jest.fn(() => ({ profile: { id: 'user-1' }, isLoading: false })),
  useDebounce: (value: unknown) => value,
}));

jest.mock('../../src/services/api/externalFoodSearchApi', () => ({
  fetchExternalFoodDetails: jest.fn(),
}));

jest.mock('uniwind', () => ({
  useCSSVariable: (keys: string | string[]) =>
    Array.isArray(keys) ? keys.map(() => '#111827') : '#111827',
  // Reached only above one provider, where the online section header becomes a
  // BottomSheetPicker trigger and the sheet chrome asks for the theme.
  useUniwind: () => ({ theme: 'light' }),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name, accessibilityLabel }: any) => (
      <View testID={`icon-${name}`} accessibilityLabel={accessibilityLabel} />
    ),
  };
});

const mockFetchExternalFoodDetails =
  fetchExternalFoodDetails as jest.MockedFunction<
    typeof fetchExternalFoodDetails
  >;
const mockToastShow = Toast.show as jest.MockedFunction<typeof Toast.show>;
const mockUseExternalFoodSearch = useExternalFoodSearch as jest.MockedFunction<
  typeof useExternalFoodSearch
>;
const mockUseExternalProviders = useExternalProviders as jest.MockedFunction<
  typeof useExternalProviders
>;
const mockUseAllProvidersSearch = useAllProvidersSearch as jest.MockedFunction<
  typeof useAllProvidersSearch
>;
const mockUseFoodSearch = useFoodSearch as jest.MockedFunction<
  typeof useFoodSearch
>;
const mockUseFoods = useFoods as jest.MockedFunction<typeof useFoods>;
const mockUseFavorites = useFavorites as jest.MockedFunction<
  typeof useFavorites
>;
const mockUseMealSearch = useMealSearch as jest.MockedFunction<
  typeof useMealSearch
>;
const mockUseMeals = useMeals as jest.MockedFunction<typeof useMeals>;
const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;
const mockUseRecentMeals = useRecentMeals as jest.MockedFunction<
  typeof useRecentMeals
>;
const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseTopMeals = useTopMeals as jest.MockedFunction<typeof useTopMeals>;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function buildMeal(): Meal {
  return {
    id: 'meal-1',
    user_id: 'user-1',
    name: 'Lunch Bowl',
    description: null,
    is_public: false,
    serving_size: 1,
    serving_unit: 'serving',
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-04-01T00:00:00.000Z',
    foods: [
      {
        id: 'meal-food-1',
        food_id: 'food-1',
        variant_id: 'variant-1',
        quantity: 1,
        unit: 'serving',
        food_name: 'Chicken',
        brand: null,
        serving_size: 1,
        serving_unit: 'serving',
        calories: 300,
        protein: 30,
        carbs: 20,
        fat: 10,
      },
    ],
  };
}

function buildFood(overrides: Partial<FoodItem> = {}): FoodItem {
  return {
    id: 'food-1',
    name: 'Grilled Chicken',
    brand: 'House',
    default_variant: {
      id: 'variant-1',
      serving_size: 100,
      serving_unit: 'g',
      calories: 200,
      protein: 30,
      carbs: 0,
      fat: 8,
    },
    ...overrides,
  } as unknown as FoodItem;
}

const externalItem = {
  id: 'ext-1',
  name: 'Cheddar Cheese',
  brand: 'FatSecret Brand',
  source: 'fatsecret',
  serving_size: 100,
  serving_unit: 'g',
  calories: 400,
  protein: 25,
  carbs: 1,
  fat: 33,
} as any;

const fatSecretProvider = {
  providers: [
    { id: 'p1', provider_type: 'fatsecret', provider_name: 'FatSecret' },
  ],
  isLoading: false,
  isError: false,
  refetch: jest.fn(),
} as any;

function activeExternalSearch(overrides: Record<string, unknown> = {}) {
  return {
    searchResults: [],
    isSearching: false,
    isSearchActive: true,
    isSearchError: false,
    searchErrorMessage: null,
    isProviderSupported: true,
    fetchNextPage: jest.fn(),
    hasNextPage: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    ...overrides,
  } as any;
}

describe('FoodSearchScreen', () => {
  const navigation = {
    setOptions: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
    isFocused: jest.fn(() => true),
    goBack: jest.fn(),
    navigate: jest.fn(),
  } as any;
  const route = {
    key: 'FoodSearch-key',
    name: 'FoodSearch' as const,
    params: undefined,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIdentityClient.clear();
    mockIdentityClient.setQueryData(['userProfile'], { id: 'user-1' });
    mockIdentityClient.setQueryData(['serverConfigs'], {
      activeConfig: { id: 'server-1', url: 'https://example.test' },
    });
    jest.mocked(useNativeIOSHeadersActive).mockReturnValue(true);
    __resetAppPreferencesStoreForTests();
    mockUseServerConnection.mockReturnValue({ isConnected: true } as any);
    mockUsePreferences.mockReturnValue({ preferences: {} } as any);
    mockUseFoods.mockReturnValue({
      recentFoods: [],
      topFoods: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [],
      favoriteMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseFoodSearch.mockReturnValue({
      searchResults: [],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);
    mockUseMeals.mockReturnValue({
      meals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseTopMeals.mockReturnValue({
      topMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseMealSearch.mockReturnValue({
      searchResults: [],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    mockUseExternalProviders.mockReturnValue({
      providers: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseExternalFoodSearch.mockReturnValue(activeExternalSearch());
    mockUseAllProvidersSearch.mockReturnValue({
      providerResults: [],
      isSearchActive: false,
      anyLoading: false,
    } as any);
  });

  // Type a query so the screen enters search mode and renders the result sections.
  function renderSearching(
    routeOverride: RootStackScreenProps<'FoodSearch'>['route'] = route,
    term = 'chicken'
  ) {
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodSearchScreen navigation={navigation} route={routeOverride} />
      </SafeAreaProvider>
    );
    fireEvent.changeText(screen.getByPlaceholderText('Search foods...'), term);
    return screen;
  }

  it('renders local foods, saved meals, and the online provider together in one search', () => {
    mockUseFoodSearch.mockReturnValue({
      searchResults: [buildFood()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );

    const screen = renderSearching();

    expect(screen.getByText('Your Foods')).toBeTruthy();
    expect(screen.getByText('Grilled Chicken')).toBeTruthy();
    expect(screen.getByText('Your Meals')).toBeTruthy();
    expect(screen.getByText('Lunch Bowl')).toBeTruthy();
    // The single default provider's results stream in under the External
    // Results header, with the provider name shown as the switchable source.
    expect(screen.getByText('Online Results')).toBeTruthy();
    expect(screen.getByText('FatSecret')).toBeTruthy();
    expect(screen.getByText('Cheddar Cheese')).toBeTruthy();
  });

  it('floats favorited foods to the top of Your Foods, and does so above the local cap', () => {
    // Eight results with the favorite ranked LAST by relevance. The local cap
    // (6) only bites when an online section also renders, so switch one on.
    // Ordering has to happen before the slice: order after it and the favorite,
    // sitting outside the cap, could never float up at all.
    const foods = Array.from({ length: 8 }, (_, i) =>
      buildFood({ id: `food-${i + 1}`, name: `Result ${i + 1} Food` })
    );
    const favorite = foods[7];

    mockUseFoodSearch.mockReturnValue({
      searchResults: foods,
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [
        { ...favorite, favorited_at: '2026-07-01T00:00:00.000Z' },
      ],
      favoriteMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );

    const screen = renderSearching();

    // The favorite is rendered first, ahead of the relevance-ordered rest.
    const rendered = screen
      .getAllByText(/^Result \d Food$/)
      .map((node) => node.props.children);
    expect(rendered[0]).toBe('Result 8 Food');
    expect(rendered.slice(1)).toEqual([
      'Result 1 Food',
      'Result 2 Food',
      'Result 3 Food',
      'Result 4 Food',
      'Result 5 Food',
    ]);
    // It took a slot inside the cap, so the last non-favorite is pushed out.
    expect(screen.queryByText('Result 6 Food')).toBeNull();
  });

  it('floats favorited meals to the top of Your Meals without moving them out of the section', () => {
    const plain = { ...buildMeal(), id: 'meal-1', name: 'Alpha Meal' };
    const favorite = { ...buildMeal(), id: 'meal-2', name: 'Zeta Meal' };

    mockUseMealSearch.mockReturnValue({
      searchResults: [plain, favorite],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [],
      favoriteMeals: [
        { ...favorite, favorited_at: '2026-07-01T00:00:00.000Z' },
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);

    const screen = renderSearching();

    // Still under Your Meals — floated, not lifted into a group of its own.
    expect(screen.getByText('Your Meals')).toBeTruthy();
    const rendered = screen
      .getAllByText(/^(Alpha|Zeta) Meal$/)
      .map((node) => node.props.children);
    expect(rendered).toEqual(['Zeta Meal', 'Alpha Meal']);
  });

  it('marks favorited rows with a star in search results, where the FAVORITES header is gone', () => {
    // Once a query is typed there is no FAVORITES header, so ordering is the
    // only cue that an item is starred — and ordering is invisible unless you
    // already know the relevance order. The star is the signal; assert it lands
    // on exactly the favorited food and meal, and on nothing else.
    const plainFood = buildFood({ id: 'food-1', name: 'Plain Food' });
    const favFood = buildFood({ id: 'food-2', name: 'Starred Food' });
    const plainMeal = { ...buildMeal(), id: 'meal-1', name: 'Plain Meal' };
    const favMeal = { ...buildMeal(), id: 'meal-2', name: 'Starred Meal' };

    mockUseFoodSearch.mockReturnValue({
      searchResults: [plainFood, favFood],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);
    mockUseMealSearch.mockReturnValue({
      searchResults: [plainMeal, favMeal],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [{ ...favFood, favorited_at: '2026-07-01T00:00:00.000Z' }],
      favoriteMeals: [{ ...favMeal, favorited_at: '2026-07-01T00:00:00.000Z' }],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);

    const screen = renderSearching();

    // One star for the favorited food, one for the favorited meal — and none on
    // the two plain rows.
    expect(screen.getAllByLabelText('Favorite')).toHaveLength(2);
    expect(screen.getByText('Starred Food')).toBeTruthy();
    expect(screen.getByText('Starred Meal')).toBeTruthy();
  });

  it('renders verified badge for verified local foods in search results', () => {
    mockUseFoodSearch.mockReturnValue({
      searchResults: [buildFood({ provider_verified: true })],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);

    const screen = renderSearching();

    expect(screen.getByText('Grilled Chicken')).toBeTruthy();
    expect(screen.getByTestId('verified-badge')).toBeTruthy();
  });

  it('renders local provider portion units in search result rows', () => {
    mockUseFoodSearch.mockReturnValue({
      searchResults: [
        buildFood({
          default_variant: {
            id: 'variant-whole',
            serving_size: 1,
            serving_unit: 'whole',
            serving_description: '1 whole (20 g)',
            calories: 12,
            protein: 0,
            carbs: 3,
            fat: 0,
          },
        }),
      ],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);

    const screen = renderSearching();

    expect(screen.getByText('1 whole')).toBeTruthy();
  });

  it('forwards an optional mealTypeId param through to FoodEntryAdd', () => {
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const withMealTypeRoute = {
      key: 'FoodSearch-key',
      name: 'FoodSearch' as const,
      params: { date: '2026-01-01', mealTypeId: 'custom-pw' },
    };
    const screen = renderSearching(withMealTypeRoute);

    fireEvent.press(screen.getByText('Lunch Bowl'));

    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        mealTypeId: 'custom-pw',
      })
    );
  });

  it('opens FoodEntryAdd when a saved-meal result is tapped', () => {
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const screen = renderSearching();

    fireEvent.press(screen.getByText('Lunch Bowl'));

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

  it('keeps foods and meals unified and forwards the target in meal-plan mode', () => {
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    const mealPlanTarget = {
      dayOfWeek: 3,
      mealTypeId: 'lunch',
      mealTypeName: 'Lunch',
    };
    const mealPlanRoute = {
      key: 'FoodSearch-key',
      name: 'FoodSearch' as const,
      params: { pickerMode: 'meal-plan' as const, mealPlanTarget },
    };

    const screen = renderSearching(mealPlanRoute);

    expect(screen.getByText('Your Meals')).toBeTruthy();
    fireEvent.press(screen.getByText('Lunch Bowl'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        pickerMode: 'meal-plan',
        returnDepth: 2,
        mealPlanTarget,
      })
    );
  });

  // The Favorites section lives on the LANDING, so the meal-builder test below
  // (which types a query) never sees it — that gap is exactly how favorited
  // meals stayed visible in builder mode.
  function renderLanding(routeOverride: typeof route = route) {
    return render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodSearchScreen navigation={navigation} route={routeOverride} />
      </SafeAreaProvider>
    );
  }

  const builderRoute = {
    key: 'FoodSearch-key',
    name: 'FoodSearch' as const,
    params: { pickerMode: 'meal-builder' as const },
  };

  function favoriteOneFoodAndOneMeal() {
    mockUseFavorites.mockReturnValue({
      favoriteFoods: [
        {
          ...buildFood({ id: 'food-1', name: 'Starred Food' }),
          favorited_at: '2026-07-01T00:00:00.000Z',
        },
      ],
      favoriteMeals: [
        {
          ...buildMeal(),
          id: 'meal-1',
          name: 'Starred Meal',
          favorited_at: '2026-07-02T00:00:00.000Z',
        },
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
  }

  it('withholds favorited MEALS from the Favorites landing in meal-builder mode', () => {
    // This picker cannot emit a meal ingredient (handleMealBuilderAdd rejects a
    // 'meal' source), and recent/top meals + meal search are already disabled
    // here. Without this, Favorites is the one surface that offers a meal and
    // then refuses it two screens later. Favorited FOODS must still show.
    favoriteOneFoodAndOneMeal();

    const screen = renderLanding(builderRoute);

    expect(screen.queryByText('Starred Meal')).toBeNull();
    expect(screen.getByText('Starred Food')).toBeTruthy();
  });

  it('shows favorited meals in meal-builder mode when sub-meals are offered', () => {
    favoriteOneFoodAndOneMeal();

    const screen = renderLanding({
      ...builderRoute,
      params: { pickerMode: 'meal-builder' as const, subMeals: {} },
    } as typeof route);

    expect(screen.getByText('Starred Meal')).toBeTruthy();
    expect(screen.getByText('Starred Food')).toBeTruthy();
  });

  it('keeps meals out of a recipe import picker even with sub-meals set', () => {
    favoriteOneFoodAndOneMeal();

    const screen = renderLanding({
      ...builderRoute,
      params: {
        pickerMode: 'meal-builder' as const,
        subMeals: {},
        recipeImportTarget: { kind: 'recipe', ingredientIndex: 0 },
      },
    } as unknown as typeof route);

    expect(screen.queryByText('Starred Meal')).toBeNull();
  });

  it('takes the meal being edited out of every section', () => {
    favoriteOneFoodAndOneMeal();
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const screen = renderLanding({
      ...builderRoute,
      params: {
        pickerMode: 'meal-builder' as const,
        subMeals: { excludeMealId: 'meal-1' },
      },
    } as typeof route);

    expect(screen.queryByText('Starred Meal')).toBeNull();
    expect(screen.getByText('Starred Food')).toBeTruthy();
  });

  it('shows favorited meals on the Favorites landing outside meal-builder mode', () => {
    // The control for the test above: the gate is scoped to builder mode, not a
    // blanket "favorites cannot hold meals".
    favoriteOneFoodAndOneMeal();

    const screen = renderLanding();

    expect(screen.getByText('Starred Meal')).toBeTruthy();
    expect(screen.getByText('Starred Food')).toBeTruthy();
  });

  it('does not show saved meals in meal-builder mode', () => {
    mockUseMealSearch.mockReturnValue({
      searchResults: [buildMeal()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const builderRoute = {
      key: 'FoodSearch-key',
      name: 'FoodSearch' as const,
      params: { pickerMode: 'meal-builder' as const },
    };
    const screen = renderSearching(builderRoute);

    expect(screen.queryByText('Your Meals')).toBeNull();
    expect(screen.queryByText('Lunch Bowl')).toBeNull();
  });

  it('shows saved meals in meal-builder mode when sub-meals are offered', () => {
    mockUseMealSearch.mockReturnValue({
      searchResults: [
        buildMeal(),
        { ...buildMeal(), id: 'meal-2', name: 'Soup' },
      ],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const screen = renderSearching({
      key: 'FoodSearch-key',
      name: 'FoodSearch' as const,
      params: {
        pickerMode: 'meal-builder' as const,
        subMeals: { excludeMealId: 'meal-1' },
      },
    } as typeof route);

    expect(screen.getByText('Your Meals')).toBeTruthy();
    expect(screen.getByText('Soup')).toBeTruthy();
    expect(screen.queryByText('Lunch Bowl')).toBeNull();
  });

  it.each([
    'blur-success',
    'blur-failure',
    'unmount',
    'query-replacement',
    'close',
  ] as const)('ignores abandoned external detail %s', async (departure) => {
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );
    let finish: (value: typeof externalItem) => void = () => {};
    let fail: (error: Error) => void = () => {};
    mockFetchExternalFoodDetails.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        })
    );
    const screen = renderSearching();
    fireEvent.press(screen.getByText('Cheddar Cheese'));
    expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(1);
    if (departure.startsWith('blur'))
      act(() => {
        for (const [event, listener] of navigation.addListener.mock.calls)
          if (event === 'blur') listener();
      });
    else if (departure === 'unmount') screen.unmount();
    else if (departure === 'close')
      act(() =>
        findHeaderItemByAccessibilityLabel(navigation, 'Close')?.onPress?.()
      );
    else
      fireEvent.changeText(
        screen.getByPlaceholderText('Search foods...'),
        'new search'
      );
    await act(async () => {
      if (departure === 'blur-failure') fail(new Error('obsolete'));
      else finish(externalItem);
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
    expect(mockToastShow).not.toHaveBeenCalled();
  });

  it.each(
    ['clear', 'profile', 'server'].flatMap((change) =>
      [false, true].flatMap((recipe) =>
        ['success', 'error'].map((outcome) => ({ change, recipe, outcome }))
      )
    )
  )(
    'discards $outcome details after identity $change before owner rerender (recipe=$recipe)',
    async ({ change, recipe, outcome }) => {
      mockUseExternalProviders.mockReturnValue(fatSecretProvider);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({ searchResults: [externalItem] })
      );
      let finish: (
        value: Awaited<ReturnType<typeof fetchExternalFoodDetails>>
      ) => void = () => {};
      let fail: (error: Error) => void = () => {};
      mockFetchExternalFoodDetails.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = resolve;
            fail = reject;
          })
      );
      const target = {
        draftKey: 'recipe-draft',
        ingredientId: 'cheese',
        quantity: 600,
        unit: 'g',
      };
      const screen = renderSearching(
        recipe
          ? {
              ...route,
              params: {
                pickerMode: 'meal-builder',
                recipeImportTarget: target,
              },
            }
          : route
      );
      fireEvent.press(screen.getByText('Cheddar Cheese'));
      expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(1);
      // Real native identity-cache events; the mocked owner props deliberately stay A.
      act(() => {
        if (change === 'clear') mockIdentityClient.clear();
        else if (change === 'profile')
          mockIdentityClient.setQueryData(['userProfile'], { id: 'user-2' });
        else
          mockIdentityClient.setQueryData(['serverConfigs'], {
            activeConfig: { id: 'server-2', url: 'https://other.example.test' },
          });
      });
      expect(navigation.isFocused()).toBe(true);
      await act(async () => {
        if (outcome === 'success') finish(externalItem);
        else fail(new Error('obsolete owner response'));
      });
      expect(navigation.navigate).not.toHaveBeenCalled();
      expect(mockToastShow).not.toHaveBeenCalled();
      screen.unmount();
      expect(mockIdentityClient.getQueryCache().hasListeners()).toBe(false);
    }
  );
  it.each(
    [false, true].flatMap((recipe) =>
      ['success', 'error'].map((outcome) => ({ recipe, outcome }))
    )
  )(
    'retains current $outcome details after same-owner refetch (recipe=$recipe)',
    async ({ recipe, outcome }) => {
      mockUseExternalProviders.mockReturnValue(fatSecretProvider);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({
          searchResults: [
            { ...externalItem, image_url: 'https://example.test/cheddar.jpg' },
          ],
        })
      );
      let finish: (
        value: Awaited<ReturnType<typeof fetchExternalFoodDetails>>
      ) => void = () => {};
      let fail: (error: Error) => void = () => {};
      mockFetchExternalFoodDetails.mockImplementationOnce(
        () =>
          new Promise((resolve, reject) => {
            finish = resolve;
            fail = reject;
          })
      );
      const target = {
        draftKey: 'recipe-draft',
        ingredientId: 'cheese',
        quantity: 600,
        unit: 'g',
      };
      const screen = renderSearching(
        recipe
          ? {
              ...route,
              params: {
                pickerMode: 'meal-builder',
                recipeImportTarget: target,
              },
            }
          : route
      );
      fireEvent.press(screen.getByText('Cheddar Cheese'));
      act(() => {
        mockIdentityClient.setQueryData(['userProfile'], {
          id: 'user-1',
          name: 'Updated profile',
        });
        mockIdentityClient.setQueryData(['serverConfigs'], {
          activeConfig: {
            id: 'server-1',
            url: 'https://example.test',
            name: 'Updated server label',
          },
        });
      });
      await act(async () => {
        if (outcome === 'success') finish(externalItem);
        else fail(new Error('current provider failure'));
      });
      if (outcome === 'success') {
        expect(mockToastShow).not.toHaveBeenCalled();
        expect(navigation.navigate).toHaveBeenCalledWith(
          'FoodEntryAdd',
          expect.objectContaining({
            item: expect.objectContaining({
              servingSize: 100,
              servingUnit: 'g',
              image_url: 'https://example.test/cheddar.jpg',
            }),
            ...(recipe ? { recipeImportTarget: target } : {}),
          })
        );
      } else {
        expect(mockToastShow).toHaveBeenCalledTimes(1);
        expect(navigation.navigate).toHaveBeenCalledTimes(recipe ? 0 : 1);
      }
      screen.unmount();
      expect(mockIdentityClient.getQueryCache().hasListeners()).toBe(false);
    }
  );
  it.each(['success', 'error'])(
    'releases same-scope detail loading after reauthentication and ignores old %s',
    async (outcome) => {
      mockUseExternalProviders.mockReturnValue(fatSecretProvider);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({ searchResults: [externalItem] })
      );
      let finishOld: (
        value: Awaited<ReturnType<typeof fetchExternalFoodDetails>>
      ) => void = () => {};
      let failOld: (error: Error) => void = () => {};
      mockFetchExternalFoodDetails
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finishOld = resolve;
              failOld = reject;
            })
        )
        .mockResolvedValueOnce(externalItem);
      const screen = renderSearching();
      fireEvent.press(screen.getByText('Cheddar Cheese'));
      expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(1);
      act(() => {
        mockIdentityClient.clear();
        mockIdentityClient.setQueryData(['userProfile'], { id: 'user-1' });
        mockIdentityClient.setQueryData(['serverConfigs'], {
          activeConfig: { id: 'server-1', url: 'https://example.test' },
        });
      });
      // No blur/prop change; the textual owner/request scope remains exactly A.
      fireEvent.press(screen.getByText('Cheddar Cheese'));
      await waitFor(() =>
        expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(2)
      );
      await waitFor(() => expect(navigation.navigate).toHaveBeenCalledTimes(1));
      await act(async () => {
        if (outcome === 'success') finishOld(externalItem);
        else failOld(new Error('obsolete previous session'));
      });
      expect(navigation.navigate).toHaveBeenCalledTimes(1);
      expect(mockToastShow).not.toHaveBeenCalled();
      screen.unmount();
      expect(mockIdentityClient.getQueryCache().hasListeners()).toBe(false);
    }
  );
  it('releases detail loading on a search-scope change and accepts only the new request', async () => {
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );
    let finishOld: (value: typeof externalItem) => void = () => {};
    mockFetchExternalFoodDetails
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          })
      )
      .mockResolvedValueOnce(externalItem);
    const screen = renderSearching();
    fireEvent.press(screen.getByText('Cheddar Cheese'));
    expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(1);
    fireEvent.changeText(
      screen.getByPlaceholderText('Search foods...'),
      'new search'
    );
    fireEvent.press(screen.getByText('Cheddar Cheese'));
    await waitFor(() =>
      expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(2)
    );
    await waitFor(() => expect(navigation.navigate).toHaveBeenCalledTimes(1));
    await act(async () => finishOld(externalItem));
    expect(navigation.navigate).toHaveBeenCalledTimes(1);
  });
  it.each(
    ['before-return', 'after-return'].flatMap((completion) =>
      ['original', 'other'].flatMap((nextRow) =>
        ['success', 'error'].map((outcome) => ({
          completion,
          nextRow,
          outcome,
        }))
      )
    )
  )(
    'clears stale detail loading on A→B→A and enables the $nextRow row ($completion, $outcome)',
    async ({ completion, nextRow, outcome }) => {
      const otherItem = { ...externalItem, id: 'ext-2', name: 'Other cheese' };
      mockUseExternalProviders.mockReturnValue(fatSecretProvider);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({ searchResults: [externalItem, otherItem] })
      );
      let finishOld!: (
        food: Awaited<ReturnType<typeof fetchExternalFoodDetails>>
      ) => void;
      let failOld!: (error: Error) => void;
      mockFetchExternalFoodDetails
        .mockImplementationOnce(
          () =>
            new Promise((resolve, reject) => {
              finishOld = resolve;
              failOld = reject;
            })
        )
        .mockResolvedValueOnce(
          nextRow === 'original' ? externalItem : otherItem
        );
      const completeOld = () =>
        act(async () => {
          if (outcome === 'success') finishOld(externalItem);
          else failOld(new Error('obsolete detail failure'));
        });
      const screen = renderSearching(route, 'chicken');
      fireEvent.press(screen.getByText('Cheddar Cheese'));
      expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(1);
      expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(1);
      fireEvent.changeText(
        screen.getByPlaceholderText('Search foods...'),
        'new search'
      );
      if (completion === 'before-return') await completeOld();
      fireEvent.changeText(
        screen.getByPlaceholderText('Search foods...'),
        'chicken'
      );
      expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
      expect(navigation.navigate).not.toHaveBeenCalled();
      expect(mockToastShow).not.toHaveBeenCalled();
      fireEvent.press(
        screen.getByText(
          nextRow === 'original' ? 'Cheddar Cheese' : 'Other cheese'
        )
      );
      await waitFor(() =>
        expect(mockFetchExternalFoodDetails).toHaveBeenCalledTimes(2)
      );
      await waitFor(() => expect(navigation.navigate).toHaveBeenCalledTimes(1));
      if (completion === 'after-return') await completeOld();
      expect(navigation.navigate).toHaveBeenCalledTimes(1);
      expect(mockToastShow).not.toHaveBeenCalled();
      expect(screen.UNSAFE_queryAllByType(ActivityIndicator)).toHaveLength(0);
    }
  );
  it('passes a local food without a default serving to the recipe picker without inventing a unit', () => {
    const food = buildFood({ name: 'Rice without a default serving' });
    const projection = {
      ...food,
      default_variant: {
        id: null,
        serving_size: null,
        serving_unit: null,
        calories: null,
        protein: null,
        carbs: null,
        fat: null,
      },
    } as unknown as FoodItem;
    mockUseFoodSearch.mockReturnValue({
      searchResults: [projection],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });
    const target = {
      draftKey: 'recipe-draft',
      ingredientId: 'rice',
      quantity: 0.6,
      unit: 'kg',
    };
    const screen = renderSearching({
      ...route,
      params: { pickerMode: 'meal-builder', recipeImportTarget: target },
    });
    fireEvent.press(screen.getByText('Rice without a default serving'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        item: expect.objectContaining({
          id: food.id,
          source: 'local',
          servingUnit: null,
          variantId: null,
        }),
        recipeImportTarget: target,
      })
    );
  });

  it('opens a current recipe detail with the chosen serving and retained provider photo and target', async () => {
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({
        searchResults: [
          { ...externalItem, image_url: 'https://example.test/cheddar.jpg' },
        ],
      })
    );
    mockFetchExternalFoodDetails.mockResolvedValue(externalItem);
    const target = {
      draftKey: 'recipe-draft',
      ingredientId: 'cheese',
      quantity: 600,
      unit: 'g',
    };
    const screen = renderSearching({
      ...route,
      params: { pickerMode: 'meal-builder', recipeImportTarget: target },
    });
    fireEvent.press(screen.getByText('Cheddar Cheese'));
    await waitFor(() =>
      expect(navigation.navigate).toHaveBeenCalledWith(
        'FoodEntryAdd',
        expect.objectContaining({
          item: expect.objectContaining({
            servingSize: 100,
            servingUnit: 'g',
            image_url: 'https://example.test/cheddar.jpg',
          }),
          recipeImportTarget: target,
        })
      )
    );
  });
  it('forwards the tapped row serving to the detail fetch so the preview keeps it', async () => {
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );
    mockFetchExternalFoodDetails.mockResolvedValue(externalItem);

    const screen = renderSearching();

    fireEvent.press(screen.getByText('Cheddar Cheese'));

    await waitFor(() => {
      expect(mockFetchExternalFoodDetails).toHaveBeenCalledWith(
        'fatsecret',
        'ext-1',
        'p1',
        expect.objectContaining({ serving_size: 100, serving_unit: 'g' })
      );
    });
  });

  describe.each([true, false])(
    'selection actions with native header %s',
    (nativeHeader) => {
      it.each([
        { pickerMode: undefined, recipe: false, newFood: true, newMeal: true },
        {
          pickerMode: 'meal-builder',
          recipe: false,
          newFood: true,
          newMeal: false,
        },
        {
          pickerMode: 'meal-plan',
          recipe: false,
          newFood: true,
          newMeal: false,
        },
        {
          pickerMode: 'container-link',
          recipe: false,
          newFood: true,
          newMeal: false,
        },
        {
          pickerMode: 'action-tag',
          recipe: false,
          newFood: true,
          newMeal: false,
        },
        {
          pickerMode: 'meal-builder',
          recipe: true,
          newFood: false,
          newMeal: false,
        },
        { pickerMode: undefined, recipe: true, newFood: false, newMeal: false },
      ] as const)(
        'offers only actions that return to the caller: %j',
        ({ pickerMode, recipe, newFood, newMeal }) => {
          jest.mocked(useNativeIOSHeadersActive).mockReturnValue(nativeHeader);
          const target = {
            draftKey: 'recipe-draft',
            ingredientId: 'chicken',
            quantity: 200,
            unit: 'g',
          };
          mockUseFoodSearch.mockReturnValue({
            searchResults: [buildFood()],
            isSearching: false,
            isSearchActive: true,
            isSearchError: false,
          } as ReturnType<typeof useFoodSearch>);
          const screen = renderSearching({
            ...route,
            params: {
              pickerMode,
              ...(recipe ? { recipeImportTarget: target } : {}),
            },
          });
          if (!nativeHeader)
            fireEvent.press(screen.getByLabelText('More options'));
          const offered = (label: string) =>
            nativeHeader
              ? !!findHeaderMenuAction(navigation, label)
              : !!screen.queryByText(label);
          expect(offered('New Food')).toBe(newFood);
          expect(offered('New Meal')).toBe(newMeal);
          if (recipe) {
            fireEvent.press(screen.getByText('Grilled Chicken'));
            expect(navigation.navigate).toHaveBeenCalledWith(
              'FoodEntryAdd',
              expect.objectContaining({
                recipeImportTarget: target,
                pickerMode: 'meal-builder',
                returnDepth: 2,
              })
            );
          }
        }
      );
    }
  );

  it('persists an ownership filter chosen from the native overflow menu', () => {
    renderSearching();

    pressHeaderMenuAction(navigation, 'Mine');

    expect(useAppPreferencesStore.getState().foodSearchOwnershipFilter).toBe(
      'mine'
    );
  });

  it('checkmarks the active filter and badges the native menu button', () => {
    useAppPreferencesStore.setState({ foodSearchOwnershipFilter: 'mine' });

    renderSearching();

    expect(findHeaderMenuAction(navigation, 'Mine')?.state).toBe('on');
    expect(findHeaderMenuAction(navigation, 'All')?.state).toBe('off');
    const button = findHeaderItemByAccessibilityLabel(
      navigation,
      'More options, filtered to Mine'
    );
    // Dot badge: bullet glyph with foreground matched to background.
    expect(button?.badge?.value).toBe('•');
  });

  it('names the filter and offers Show All when it empties the search results', () => {
    useAppPreferencesStore.setState({ foodSearchOwnershipFilter: 'mine' });
    // The result belongs to no known owner, so the Mine filter hides it.
    mockUseFoodSearch.mockReturnValue({
      searchResults: [buildFood()],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
    } as any);

    const screen = renderSearching();

    expect(
      screen.getByText('No saved foods or meals found in Mine')
    ).toBeTruthy();

    fireEvent.press(screen.getByText('Show All'));

    expect(useAppPreferencesStore.getState().foodSearchOwnershipFilter).toBe(
      'all'
    );
    expect(screen.getByText('Grilled Chicken')).toBeTruthy();
  });

  it('suppresses online results and disables the provider queries under Mine', () => {
    useAppPreferencesStore.setState({ foodSearchOwnershipFilter: 'mine' });
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );

    const screen = renderSearching();

    // Online rows never mix into a Mine/Family view: provider results are
    // public catalog data, so the section is withheld even though the hook
    // (mocked here) still reports results.
    expect(screen.queryByText('Online Results')).toBeNull();
    expect(screen.queryByText('Cheddar Cheese')).toBeNull();
    // The queries themselves are disabled too, not just hidden.
    expect(mockUseExternalFoodSearch).toHaveBeenLastCalledWith(
      'chicken',
      'fatsecret',
      expect.objectContaining({ enabled: false })
    );
    expect(mockUseAllProvidersSearch).toHaveBeenLastCalledWith(
      'chicken',
      expect.anything(),
      expect.objectContaining({ enabled: false })
    );
  });

  it('keeps online results visible under the Public filter', () => {
    useAppPreferencesStore.setState({ foodSearchOwnershipFilter: 'public' });
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );

    const screen = renderSearching();

    expect(screen.getByText('Online Results')).toBeTruthy();
    expect(screen.getByText('Cheddar Cheese')).toBeTruthy();
  });

  it('names the filter and offers Show All when it empties the landing', () => {
    useAppPreferencesStore.setState({ foodSearchOwnershipFilter: 'family' });

    const screen = renderLanding();

    expect(screen.getByText('No foods in Family')).toBeTruthy();

    fireEvent.press(screen.getByText('Show All'));

    expect(useAppPreferencesStore.getState().foodSearchOwnershipFilter).toBe(
      'all'
    );
    expect(screen.getByText('Search for a food or meal to log')).toBeTruthy();
  });

  it('toasts the error but still opens partial info when an online detail fetch fails', async () => {
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    mockUseExternalFoodSearch.mockReturnValue(
      activeExternalSearch({ searchResults: [externalItem] })
    );
    mockFetchExternalFoodDetails.mockRejectedValue(
      new ApiError(
        'Bad Gateway',
        502,
        JSON.stringify({ error: 'FatSecret down' })
      )
    );

    const screen = renderSearching();

    fireEvent.press(screen.getByText('Cheddar Cheese'));

    await waitFor(() => {
      expect(mockToastShow).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'error', text2: 'FatSecret down' })
      );
    });
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodEntryAdd',
      expect.objectContaining({
        item: expect.objectContaining({ id: 'ext-1', source: 'external' }),
      })
    );
  });

  it('retries the meals queries as well as foods from the landing error state', () => {
    // An outage fails foods and meals together, so a retry that only refetches
    // foods would clear the error screen and leave the meals half empty.
    const refetchFoods = jest.fn();
    const refetchRecentMeals = jest.fn();
    const refetchTopMeals = jest.fn();
    mockUseFoods.mockReturnValue({
      recentFoods: [],
      topFoods: [],
      isLoading: false,
      isError: true,
      refetch: refetchFoods,
    } as any);
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [],
      isLoading: false,
      isError: true,
      refetch: refetchRecentMeals,
    } as any);
    mockUseTopMeals.mockReturnValue({
      topMeals: [],
      isLoading: false,
      isError: true,
      refetch: refetchTopMeals,
    } as any);

    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodSearchScreen navigation={navigation} route={route} />
      </SafeAreaProvider>
    );

    fireEvent.press(screen.getByText('Retry'));

    expect(refetchFoods).toHaveBeenCalled();
    expect(refetchRecentMeals).toHaveBeenCalled();
    expect(refetchTopMeals).toHaveBeenCalled();
  });

  it('forwards mealTypeId through to the barcode scanner (FoodScan)', () => {
    const withMealTypeRoute = {
      key: 'FoodSearch-key',
      name: 'FoodSearch' as const,
      params: { date: '2026-01-01', mealTypeId: 'custom-pw' },
    };
    // Landing render (empty query) shows the Scan Food button.
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodSearchScreen navigation={navigation} route={withMealTypeRoute} />
      </SafeAreaProvider>
    );
    const scanButton = screen.getByLabelText('Scan Food');
    fireEvent.press(scanButton);
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodScan',
      expect.objectContaining({
        date: '2026-01-01',
        mealTypeId: 'custom-pw',
      })
    );
  });

  it('hands the recipe import ingredient to the barcode scanner', () => {
    const recipeImportTarget = {
      draftKey: 'recipe-draft',
      ingredientId: 'rice',
      quantity: 0.6,
      unit: 'kg',
    };
    const screen = renderLanding({
      ...route,
      params: { pickerMode: 'meal-builder', recipeImportTarget },
    } as unknown as typeof route);
    fireEvent.press(screen.getByLabelText('Scan Food'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodScan',
      expect.objectContaining({
        pickerMode: 'meal-builder',
        returnDepth: 2,
        recipeImportTarget,
      })
    );
  });

  it('does not forward the food-search provider to the barcode scanner', () => {
    // A provider is actively selected in food search (no saved default, so the
    // screen falls back to providers[0] — the "First Available" case). The
    // barcode scanner must not inherit it: the server has to be left free to
    // resolve default_barcode_provider_id, or an explicit Barcode Scanning
    // preference gets silently overridden by Default Food Source.
    mockUseExternalProviders.mockReturnValue(fatSecretProvider);
    const screen = render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <FoodSearchScreen navigation={navigation} route={route} />
      </SafeAreaProvider>
    );
    fireEvent.press(screen.getByLabelText('Scan Food'));

    // Positive control: the screen really has settled on FatSecret for online
    // search. Without this the absence check below could pass simply because no
    // provider was selected yet.
    expect(mockUseExternalFoodSearch).toHaveBeenLastCalledWith(
      expect.anything(),
      'fatsecret',
      expect.objectContaining({ providerId: 'p1' })
    );

    const scanCall = navigation.navigate.mock.calls.find(
      ([screenName]: [string]) => screenName === 'FoodScan'
    );
    expect(scanCall).toBeDefined();
    expect(scanCall[1]).not.toHaveProperty('providerId');
  });

  describe('with the server unreachable', () => {
    it('reads the foods kept on the phone, and nothing that needs the server', () => {
      mockUseServerConnection.mockReturnValue({
        isConnected: false,
        status: 'unreachable',
      } as any);

      renderSearching(route);

      // The saved foods, their recent lists and the preferences are read
      // from the phone through the API clients.
      expect(mockUseFoodSearch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ enabled: true })
      );
      expect(mockUseFoods).toHaveBeenCalledWith({ enabled: true });
      // Favourites and meals have no saved copy yet.
      expect(mockUseFavorites).toHaveBeenCalledWith({ enabled: false });
    });

    it('lists a food kept on the phone that matches the search, with the offline strip', () => {
      mockUseServerConnection.mockReturnValue({
        isConnected: false,
        status: 'unreachable',
      } as any);
      mockUseFoodSearch.mockReturnValue({
        searchResults: [buildFood()],
        isSearching: false,
        isSearchActive: true,
        isSearchError: false,
      } as any);

      const screen = renderSearching(route);

      expect(screen.getByText('Grilled Chicken')).toBeTruthy();
      expect(
        screen.queryByText('Connect to a server to search foods')
      ).toBeNull();
      expect(
        screen.getByText('Offline: showing data saved on this phone')
      ).toBeTruthy();
    });

    it('says nothing saved was found, instead of asking for a server, when the search finds nothing', () => {
      mockUseServerConnection.mockReturnValue({
        isConnected: false,
        status: 'unreachable',
      } as any);

      const screen = renderSearching(route, 'celsius');

      expect(screen.getByText('No saved foods or meals found')).toBeTruthy();
      expect(
        screen.queryByText('Connect to a server to search foods')
      ).toBeNull();
    });

    it('does not read anything while no server is set up', () => {
      mockUseServerConnection.mockReturnValue({
        isConnected: false,
        status: 'notConfigured',
      } as any);

      renderSearching(route);

      expect(mockUseFoods).toHaveBeenCalledWith({ enabled: false });
    });
  });

  describe('persisted "All Providers" default', () => {
    const twoProviders = {
      providers: [
        { id: 'p1', provider_type: 'fatsecret', provider_name: 'FatSecret' },
        {
          id: 'p2',
          provider_type: 'openfoodfacts',
          provider_name: 'OpenFoodFacts',
        },
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any;

    function activeAllProvidersSearch() {
      return {
        providerResults: [
          {
            provider: twoProviders.providers[0],
            items: [externalItem],
            totalCount: 1,
            isLoading: false,
            isError: false,
            refetch: jest.fn(),
          },
        ],
        isSearchActive: true,
        anyLoading: false,
      } as any;
    }

    it('opens search in All Providers when the preference is on', () => {
      mockUsePreferences.mockReturnValue({
        preferences: {
          food_search_all_providers_default: true,
          default_food_data_provider_id: 'p1',
        },
      } as any);
      mockUseExternalProviders.mockReturnValue(twoProviders);
      mockUseAllProvidersSearch.mockReturnValue(activeAllProvidersSearch());

      const screen = renderSearching();

      // The online section header names the active source. Asserted through the
      // trigger's accessibility label rather than the bare text, which also
      // appears as an option inside the provider sheet.
      expect(
        screen.getByLabelText('Provider All Providers, tap to change')
      ).toBeTruthy();
    });

    it('opens on the stored single provider when the preference is off', () => {
      mockUsePreferences.mockReturnValue({
        preferences: {
          food_search_all_providers_default: false,
          default_food_data_provider_id: 'p2',
        },
      } as any);
      mockUseExternalProviders.mockReturnValue(twoProviders);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({ searchResults: [externalItem] })
      );

      const screen = renderSearching();

      expect(
        screen.queryByLabelText('Provider All Providers, tap to change')
      ).toBeNull();
      expect(
        screen.getByLabelText('Provider OpenFoodFacts, tap to change')
      ).toBeTruthy();
    });

    it('degrades to the single provider when only one is active', () => {
      // "All Providers" is not offered below two providers, so the stored
      // preference must fall through instead of stranding the selector on a
      // sentinel with no matching option.
      mockUsePreferences.mockReturnValue({
        preferences: {
          food_search_all_providers_default: true,
          default_food_data_provider_id: 'p1',
        },
      } as any);
      mockUseExternalProviders.mockReturnValue(fatSecretProvider);
      mockUseExternalFoodSearch.mockReturnValue(
        activeExternalSearch({ searchResults: [externalItem] })
      );

      const screen = renderSearching();

      expect(screen.queryByText('All Providers')).toBeNull();
      expect(screen.getByText('FatSecret')).toBeTruthy();
    });
  });
});
