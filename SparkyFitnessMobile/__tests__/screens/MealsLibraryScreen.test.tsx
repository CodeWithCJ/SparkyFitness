import { mockRecipeBook } from './helpers/recipeBookFeatures';
import React from 'react';
import { Platform } from 'react-native';
import { render, fireEvent } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import MealsLibraryScreen from '../../src/screens/MealsLibraryScreen';
import type { Meal } from '../../src/types/meals';
import { useMealSearch, useMeals, useServerConnection } from '../../src/hooks';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import { pressHeaderMenuAction } from './helpers/nativeHeaderTestUtils';

jest.mock('../../src/hooks', () => ({
  useMeals: jest.fn(),
  useMealSearch: jest.fn(),
  useServerConnection: jest.fn(),
  useProfile: jest.fn(() => ({ profile: undefined, isLoading: false })),
  useFavorites: jest.fn(() => ({
    favoriteFoods: [],
    favoriteMeals: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

const mockUseMeals = useMeals as jest.MockedFunction<typeof useMeals>;
const mockUseMealSearch = useMealSearch as jest.MockedFunction<
  typeof useMealSearch
>;
const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;

const mockNavigation = {
  navigate: jest.fn(),
  goBack: jest.fn(),
  setOptions: jest.fn(),
} as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
}));

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function createMeal(id: string, name: string, calories: number): Meal {
  return {
    id,
    user_id: 'user-1',
    name,
    description: null,
    notes: null,
    is_public: false,
    serving_size: 1,
    serving_unit: 'serving',
    total_servings: 1,
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-04-01T00:00:00.000Z',
    foods: [
      {
        id: `meal-food-${id}`,
        food_id: `food-${id}`,
        variant_id: `variant-${id}`,
        quantity: 1,
        unit: 'serving',
        food_name: `${name} food`,
        brand: null,
        serving_size: 1,
        serving_unit: 'serving',
        calories,
        protein: 1,
        carbs: 2,
        fat: 3,
      },
    ],
  };
}

describe('MealsLibraryScreen', () => {
  const navigation = mockNavigation;

  const route = {
    key: 'MealsLibrary-key',
    name: 'MealsLibrary' as const,
    params: undefined,
  };

  const renderScreen = () =>
    render(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <MealsLibraryScreen navigation={navigation} route={route} />
      </SafeAreaProvider>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockUseServerConnection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseMeals.mockReturnValue({
      meals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseMealSearch.mockReturnValue({
      searchResults: [],
      isSearching: false,
      isSearchActive: false,
      isSearchError: false,
      refetch: jest.fn(),
    });
  });

  it('filters by quick, high protein and tag chips', () => {
    const quick = {
      ...createMeal('meal-q', 'Quick Salad', 300),
      prep_minutes: 5,
      cook_minutes: 10,
      tags: ['Lunch'],
    };
    const shake = createMeal('meal-s', 'Protein Shake', 200);
    // 40 g protein is 160 of 200 kcal: high protein.
    shake.foods[0].protein = 40;
    const stew = {
      ...createMeal('meal-t', 'Slow Stew', 600),
      prep_minutes: 20,
      cook_minutes: 180,
      tags: ['dinner'],
    };
    mockUseMeals.mockReturnValue({
      meals: [quick, shake, stew],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Quick (20 min or less)'));
    expect(screen.getByText('Quick Salad')).toBeTruthy();
    expect(screen.queryByText('Slow Stew')).toBeNull();

    fireEvent.press(screen.getByText('High protein'));
    expect(screen.getByText('Protein Shake')).toBeTruthy();
    expect(screen.queryByText('Quick Salad')).toBeNull();

    fireEvent.press(screen.getByText('dinner'));
    expect(screen.getByText('Slow Stew')).toBeTruthy();
    expect(screen.queryByText('Protein Shake')).toBeNull();

    fireEvent.press(screen.getByText('All'));
    expect(screen.getByText('Quick Salad')).toBeTruthy();
    expect(screen.getByText('Slow Stew')).toBeTruthy();
  });

  it('keeps saved meals and Mealie available without the recipe controls or metadata', () => {
    mockRecipeBook.enabled = false;
    const meal = {
      ...createMeal('meal-1', 'Salad', 200),
      tags: ['Summer'],
      prep_minutes: 15,
    };
    mockUseMeals.mockReturnValue({
      meals: [meal],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    const screen = renderScreen();
    expect(screen.queryByText('Quick (20 min or less)')).toBeNull();
    expect(screen.queryByText(/Summer|15 min/)).toBeNull();
    expect(screen.queryByText('Link, text or photo')).toBeNull();
    expect(screen.getByText('Import Mealie ingredients')).toBeTruthy();
    fireEvent.press(screen.getByText('Salad'));
    expect(navigation.navigate).toHaveBeenCalledWith('MealDetail', {
      mealId: meal.id,
      initialMeal: meal,
    });
  });

  it('opens the visible recipe ingredient import entry', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Import Mealie ingredients'));
    expect(navigation.navigate).toHaveBeenCalledWith('RecipeImport');
  });

  it('lists meals and navigates to MealDetail when a meal is pressed', () => {
    mockUseMeals.mockReturnValue({
      meals: [
        createMeal('meal-1', 'Overnight Oats', 350),
        createMeal('meal-2', 'Protein Shake', 220),
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    if (Platform.OS === 'ios') {
      // On iOS the "Meals" title is provided by the native stack header
      // (configured in App.tsx via createStackScreenOptions), not inline.
      expect(screen.queryByText('Meals')).toBeNull();
    } else {
      expect(screen.getByText('Meals')).toBeTruthy();
    }
    expect(screen.getByText('Overnight Oats')).toBeTruthy();
    expect(screen.getByText('Protein Shake')).toBeTruthy();

    fireEvent.press(screen.getByText('Overnight Oats'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'MealDetail',
      expect.objectContaining({
        mealId: 'meal-1',
        initialMeal: expect.objectContaining({ name: 'Overnight Oats' }),
      })
    );
  });

  it('renders search results when meal search is active', () => {
    mockUseMeals.mockReturnValue({
      meals: [createMeal('meal-1', 'Overnight Oats', 350)],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseMealSearch.mockReturnValue({
      searchResults: [createMeal('meal-2', 'Protein Shake', 220)],
      isSearching: false,
      isSearchActive: true,
      isSearchError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    expect(screen.getByText('Protein Shake')).toBeTruthy();
    expect(screen.queryByText('Overnight Oats')).toBeNull();
  });

  it('persists an ownership filter chosen from the header menu and filters the list', () => {
    mockUseMeals.mockReturnValue({
      meals: [
        createMeal('meal-1', 'Overnight Oats', 350),
        { ...createMeal('meal-2', 'Community Chili', 400), is_public: true },
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();
    expect(screen.getByText('Overnight Oats')).toBeTruthy();

    pressHeaderMenuAction(navigation, 'Public');

    expect(useAppPreferencesStore.getState().mealsLibraryOwnershipFilter).toBe(
      'public'
    );
    expect(screen.getByText('Community Chili')).toBeTruthy();
    expect(screen.queryByText('Overnight Oats')).toBeNull();
  });

  it('shows the meals kept on the phone while the server cannot be reached', () => {
    mockUseServerConnection.mockReturnValue({
      status: 'unreachable',
      isConnected: false,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    } as any);
    mockUseMeals.mockReturnValue({
      meals: [
        {
          id: 'meal-1',
          name: 'Overnight Oats',
          user_id: 'user-1',
          is_public: false,
          foods: [],
        },
      ],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);

    const screen = renderScreen();

    expect(screen.getByText('Overnight Oats')).toBeTruthy();
    expect(screen.queryByText("Can't reach your server")).toBeNull();
    expect(mockUseMeals).toHaveBeenCalledWith({ enabled: true });
    // The Mealie import needs the server.
    expect(screen.queryByText('Import Mealie ingredients')).toBeNull();
  });

  it('shows the no-server state', () => {
    mockUseServerConnection.mockReturnValue({
      status: 'notConfigured',
      isConnected: false,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    expect(screen.getByText('No server configured')).toBeTruthy();
    fireEvent.press(screen.getByText('Go to Settings'));
    expect(navigation.navigate).toHaveBeenCalledWith('Tabs', {
      screen: 'Settings',
    });
  });
});
