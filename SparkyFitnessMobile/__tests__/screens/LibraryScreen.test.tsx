import React from 'react';
import { mockWindowSize } from '../helpers/mockWindowSize';
import { RefreshControl } from 'react-native';
import CreateTile from '../../src/components/CreateTile';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LibraryScreen from '../../src/screens/LibraryScreen';
import {
  useFoods,
  useMeals,
  useMedications,
  useRecentMeals,
  useServerConnection,
  useSuggestedExercises,
} from '../../src/hooks';
import { fetchExercisesCount } from '../../src/services/api/exerciseApi';
import { fetchFoodsPage } from '../../src/services/api/foodsApi';
import { fetchWorkoutPresetsPage } from '../../src/services/api/workoutPresetsApi';

// Needs a navigator, which these tests render without.
jest.mock('../../src/hooks/useHideNativeHeaderOnScroll', () => ({
  useHideNativeHeaderOnScroll: jest.fn(),
}));

jest.mock('../../src/hooks', () => ({
  useFoods: jest.fn(),
  useMeals: jest.fn(),
  useMedications: jest.fn(() => ({
    data: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useRecentMeals: jest.fn(),
  useServerConnection: jest.fn(),
  useSuggestedExercises: jest.fn(),
  useWaterContainersQuery: jest.fn(() => ({
    containers: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useProfile: jest.fn(() => ({ profile: undefined, isLoading: false })),
  useFavorites: jest.fn(() => ({
    favoriteFoods: [],
    favoriteMeals: [],
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
}));

jest.mock('../../src/services/api/foodsApi', () => ({
  fetchFoodsPage: jest.fn(),
}));

jest.mock('../../src/services/api/exerciseApi', () => ({
  fetchExercisesCount: jest.fn(),
}));

jest.mock('../../src/services/api/workoutPresetsApi', () => ({
  fetchWorkoutPresetsPage: jest.fn(),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

let mockFeaturesOff = new Set<string>();
jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({
    isEnabled: (key: string) => !mockFeaturesOff.has(key),
  }),
}));

const mockUseFoods = useFoods as jest.MockedFunction<typeof useFoods>;
const mockUseMeals = useMeals as jest.MockedFunction<typeof useMeals>;
const mockUseMedications = jest.mocked(useMedications);
const mockUseRecentMeals = useRecentMeals as jest.MockedFunction<
  typeof useRecentMeals
>;
const mockUseServerConnection = useServerConnection as jest.MockedFunction<
  typeof useServerConnection
>;
const mockUseSuggestedExercises = useSuggestedExercises as jest.MockedFunction<
  typeof useSuggestedExercises
>;
const mockFetchFoodsPage = fetchFoodsPage as jest.MockedFunction<
  typeof fetchFoodsPage
>;
const mockFetchExercisesCount = fetchExercisesCount as jest.MockedFunction<
  typeof fetchExercisesCount
>;
const mockFetchWorkoutPresetsPage =
  fetchWorkoutPresetsPage as jest.MockedFunction<
    typeof fetchWorkoutPresetsPage
  >;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

type CountQueryName = 'foods' | 'exercises' | 'presets';

function createFood(id: string, name: string, calories: number) {
  return {
    id,
    name,
    brand: null,
    is_custom: false,
    default_variant: {
      id: `variant-${id}`,
      serving_size: 1,
      serving_unit: 'cup',
      calories,
      protein: 1,
      carbs: 2,
      fat: 3,
    },
  };
}

function createMeal(id: string, name: string, calories: number) {
  return {
    id,
    user_id: 'user-1',
    name,
    description: null,
    is_public: false,
    serving_size: 1,
    serving_unit: 'serving',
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

describe('LibraryScreen', () => {
  const navigation = {
    navigate: jest.fn(),
    addListener: jest.fn(() => jest.fn()),
  } as any;

  const route = {
    key: 'Library-key',
    name: 'Library' as const,
    params: undefined,
  };

  const renderScreen = ({
    fetchCounts = [],
  }: { fetchCounts?: CountQueryName[] } = {}) => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });

    if (!fetchCounts.includes('foods')) {
      queryClient.setQueryData(['foods', 'count'], 0);
    }
    if (!fetchCounts.includes('exercises')) {
      queryClient.setQueryData(['exercises', 'count'], 0);
    }
    if (!fetchCounts.includes('presets')) {
      queryClient.setQueryData(['workoutPresets', 'count'], 0);
    }

    return render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <LibraryScreen navigation={navigation} route={route} />
        </SafeAreaProvider>
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockFeaturesOff = new Set();
    mockUseServerConnection.mockReturnValue({
      isConnected: true,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseFoods.mockReturnValue({
      recentFoods: [],
      topFoods: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseMeals.mockReturnValue({
      meals: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseSuggestedExercises.mockReturnValue({
      recentExercises: [],
      topExercises: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockFetchFoodsPage.mockResolvedValue({
      foods: [],
      pagination: { page: 1, pageSize: 1, totalCount: 0, hasMore: false },
    });
    mockFetchExercisesCount.mockResolvedValue(0);
    mockFetchWorkoutPresetsPage.mockResolvedValue({
      presets: [],
      pagination: { page: 1, pageSize: 1, totalCount: 0, hasMore: false },
    });
  });

  it('shows meals, foods, and exercises totals', async () => {
    mockUseMeals.mockReturnValue({
      meals: [createMeal('m1', 'A', 100), createMeal('m2', 'B', 200)] as any,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockFetchFoodsPage.mockResolvedValue({
      foods: [],
      pagination: { page: 1, pageSize: 1, totalCount: 448, hasMore: true },
    });
    mockFetchExercisesCount.mockResolvedValue(17);

    const screen = renderScreen({ fetchCounts: ['foods', 'exercises'] });

    expect(screen.getByText('Meals')).toBeTruthy();
    expect(screen.getByText('Foods')).toBeTruthy();
    expect(screen.getByText('Exercises')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText('448')).toBeTruthy();
      expect(screen.getByText('17')).toBeTruthy();
    });
  });

  it('navigates to MealsLibrary when the Meals row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Meals'));
    expect(navigation.navigate).toHaveBeenCalledWith('MealsLibrary');
  });

  it('navigates to Routes when the Routes row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Routes'));
    expect(navigation.navigate).toHaveBeenCalledWith('Routes');
  });

  it('navigates to LabResults when the Lab results row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Lab results'));
    expect(navigation.navigate).toHaveBeenCalledWith('LabResults');
  });

  it('leaves out Lab results while it is turned off in Features', () => {
    mockFeaturesOff = new Set(['labResults']);
    const screen = renderScreen();
    expect(screen.queryByText('Lab results')).toBeNull();
    expect(screen.getByText('Routes')).toBeTruthy();
  });

  it('navigates to MealPlans when the Meal plans row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Meal plans'));
    expect(navigation.navigate).toHaveBeenCalledWith('MealPlans');
  });

  it('navigates to FoodsLibrary when the Foods row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Foods'));
    expect(navigation.navigate).toHaveBeenCalledWith('FoodsLibrary');
  });

  it('shows a single combined Recent list of up to 4 items mixing meals and foods', () => {
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [
        createMeal('m1', 'Breakfast Bowl', 350),
        createMeal('m2', 'Protein Plate', 420),
        createMeal('m3', 'Snack Box', 250),
        createMeal('m4', 'Dinner Combo', 600),
      ] as any,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseFoods.mockReturnValue({
      recentFoods: [
        createFood('1', 'Apple', 95),
        createFood('2', 'Banana', 105),
      ] as any,
      topFoods: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    expect(screen.getByText('Recently Logged')).toBeTruthy();
    // Interleaved: meal, food, meal, food → 4 items total.
    expect(screen.getByText('Breakfast Bowl')).toBeTruthy();
    expect(screen.getByText('Apple')).toBeTruthy();
    expect(screen.getByText('Protein Plate')).toBeTruthy();
    expect(screen.getByText('Banana')).toBeTruthy();
    // Beyond the 4-item cap.
    expect(screen.queryByText('Snack Box')).toBeNull();
    expect(screen.queryByText('Dinner Combo')).toBeNull();
  });

  it('navigates from a recent meal row to MealDetail', () => {
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [createMeal('m1', 'Breakfast Bowl', 350)] as any,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByText('Breakfast Bowl'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'MealDetail',
      expect.objectContaining({
        mealId: 'm1',
        initialMeal: expect.objectContaining({ name: 'Breakfast Bowl' }),
      })
    );
  });

  it('navigates from a recent food row to FoodDetail', () => {
    mockUseFoods.mockReturnValue({
      recentFoods: [createFood('1', 'Apple', 95)] as any,
      topFoods: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const screen = renderScreen();
    fireEvent.press(screen.getByText('Apple'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'FoodDetail',
      expect.objectContaining({
        item: expect.objectContaining({
          id: '1',
          name: 'Apple',
          source: 'local',
        }),
      })
    );
  });

  it('shows the empty state when there are no recent items', () => {
    const screen = renderScreen();
    expect(screen.getByText('No recent items yet')).toBeTruthy();
  });

  it('navigates to ExercisesLibrary when the Exercises browse row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Exercises'));
    expect(navigation.navigate).toHaveBeenCalledWith('ExercisesLibrary');
  });

  it('navigates to WorkoutPresetsLibrary when the Workout presets row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Workout presets'));
    expect(navigation.navigate).toHaveBeenCalledWith('WorkoutPresetsLibrary');
  });

  it('navigates to Reports when the Reports row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Reports'));
    expect(navigation.navigate).toHaveBeenCalledWith('Reports');
  });

  it('leaves Exercise statistics to the Reports hub', () => {
    const screen = renderScreen();
    expect(screen.queryByText('Exercise statistics')).toBeNull();
  });

  it('navigates to MedicationsList when the Medications row is pressed', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Medications'));
    expect(navigation.navigate).toHaveBeenCalledWith('MedicationsList');
  });

  describe('while Medications is turned off in Features', () => {
    /** The Browse row a label sits in. */
    const rowOf = (screen: ReturnType<typeof renderScreen>, label: string) => {
      let node = screen.getByText(label).parent;
      while (node && !String(node.props.className ?? '').includes('px-4 py-4'))
        node = node.parent;
      if (!node) throw new Error(`No row around ${label}`);
      return node;
    };

    it('leaves out the Medications row and does not count medications', () => {
      const on = renderScreen();
      expect(on.getByText('Medications')).toBeTruthy();
      expect(mockUseMedications).toHaveBeenLastCalledWith({ enabled: true });
      on.unmount();

      mockFeaturesOff = new Set(['medications']);
      const screen = renderScreen();
      expect(screen.queryByText('Medications')).toBeNull();
      expect(screen.getByText('Water containers')).toBeTruthy();
      expect(mockUseMedications).toHaveBeenLastCalledWith({ enabled: false });
    });

    it('draws no divider under the last row of a group', () => {
      const on = renderScreen();
      expect(rowOf(on, 'Water containers').props.className).not.toContain(
        'border-b'
      );
      expect(rowOf(on, 'Medications').props.className).toContain('border-b');
      expect(rowOf(on, 'Immunizations').props.className).not.toContain(
        'border-b'
      );
    });

    it('drops the Health group when all of its features are off', () => {
      mockFeaturesOff = new Set([
        'medications',
        'bloodPressure',
        'labResults',
        'immunizations',
        'injuries',
      ]);
      const screen = renderScreen();
      expect(screen.queryByText('Health')).toBeNull();
      expect(screen.getByText('Training')).toBeTruthy();
    });

    it('refetches medications on pull-to-refresh only while it is on', async () => {
      const refetchMedications = jest.fn();
      mockUseMedications.mockReturnValue({
        data: [],
        refetch: refetchMedications,
      } as unknown as ReturnType<typeof useMedications>);
      const pull = async (screen: ReturnType<typeof renderScreen>) => {
        await act(async () => {
          fireEvent(screen.UNSAFE_getByType(RefreshControl), 'refresh');
        });
      };

      const on = renderScreen();
      await pull(on);
      expect(refetchMedications).toHaveBeenCalledTimes(1);
      on.unmount();

      mockFeaturesOff = new Set(['medications']);
      const off = renderScreen();
      await pull(off);
      expect(
        mockUseFoods.mock.results.at(-1)?.value.refetch
      ).toHaveBeenCalled();
      expect(refetchMedications).toHaveBeenCalledTimes(1);
    });
  });

  it('navigates to WaterContainers when the Water containers row is pressed (#2115)', () => {
    const screen = renderScreen();
    fireEvent.press(screen.getByText('Water containers'));
    expect(navigation.navigate).toHaveBeenCalledWith('WaterContainers');
  });

  describe('create tiles', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });
    it.each([
      [320, 288, 1, 'w-[48%]'],
      [320, 288, 1.15, 'w-[48%]'],
      [360, 328, 1.12, 'w-[48%]'],
      [360, 328, 1.15, 'w-[48%]'],
      [360, 328, 1.35, 'w-full'],
      [360, 328, 3.2, 'w-full'],
      [402, 370, 3.571, 'w-full'],
      [1024, 288, 1.3, 'w-full'],
      [1024, 688, 1.3, 'w-[48%]'],
    ])(
      'fits at window %i, grid %i, scale %f',
      (width, gridWidth, fontScale, widthClass) => {
        mockWindowSize(width, fontScale);
        const screen = renderScreen();
        fireEvent(screen.getByTestId('library-create-grid'), 'layout', {
          nativeEvent: { layout: { width: gridWidth } },
        });
        const tiles = screen.UNSAFE_getAllByType(CreateTile);
        expect(tiles).toHaveLength(4);
        for (const tile of tiles)
          expect(tile.props.className).toContain(widthClass);
        for (const label of ['Workout preset', 'Exercise routine']) {
          const { numberOfLines, maxFontSizeMultiplier, allowFontScaling } =
            screen.getByText(label).props;
          expect(numberOfLines).toBeUndefined();
          expect(maxFontSizeMultiplier).toBeUndefined();
          expect(allowFontScaling).not.toBe(false);
        }
      }
    );
  });

  it('does not queue multiple create screens during the same navigation transition', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Meal'));
    fireEvent.press(screen.getByText('Workout preset'));

    expect(navigation.navigate).toHaveBeenCalledTimes(1);
    expect(navigation.navigate).toHaveBeenCalledWith('MealAdd');
  });

  it('shows the workout presets count from the API', async () => {
    mockFetchWorkoutPresetsPage.mockResolvedValue({
      presets: [],
      pagination: { page: 1, pageSize: 1, totalCount: 9, hasMore: true },
    });

    const screen = renderScreen({ fetchCounts: ['presets'] });

    await waitFor(() => expect(screen.getByText('9')).toBeTruthy());
  });

  it('renders recent exercises in the combined Recent list and navigates to ExerciseDetail on press', () => {
    const exercise = {
      id: 'ex-1',
      name: 'Bench Press',
      category: 'strength',
      equipment: ['barbell'],
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps'],
      calories_per_hour: 300,
      source: 'sparky',
      images: [],
    };
    mockUseSuggestedExercises.mockReturnValue({
      recentExercises: [exercise],
      topExercises: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    expect(screen.getByText('Recently Logged')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();

    fireEvent.press(screen.getByText('Bench Press'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      'ExerciseDetail',
      expect.objectContaining({ item: expect.objectContaining({ id: 'ex-1' }) })
    );
  });

  it('interleaves meals, foods, and exercises in the combined Recent list', () => {
    mockUseRecentMeals.mockReturnValue({
      recentMeals: [createMeal('m1', 'Breakfast Bowl', 350)] as any,
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });
    mockUseFoods.mockReturnValue({
      recentFoods: [createFood('1', 'Apple', 95)] as any,
      topFoods: [],
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
    mockUseSuggestedExercises.mockReturnValue({
      recentExercises: [
        {
          id: 'ex-1',
          name: 'Bench Press',
          category: 'strength',
          equipment: ['barbell'],
          primary_muscles: ['chest'],
          secondary_muscles: ['triceps'],
          calories_per_hour: 300,
          source: 'sparky',
          images: [],
        },
      ],
      topExercises: [],
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    });

    const screen = renderScreen();

    expect(screen.getByText('Breakfast Bowl')).toBeTruthy();
    expect(screen.getByText('Apple')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
  });

  it('navigates to FoodForm in create-food mode when the Food create tile is pressed', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Food'));
    expect(navigation.navigate).toHaveBeenCalledWith('FoodForm', {
      mode: 'create-food',
      pickerMode: 'library',
    });
  });

  it('navigates to ExerciseForm in create-exercise mode when the Exercise create tile is pressed', () => {
    const screen = renderScreen();

    fireEvent.press(screen.getByText('Exercise'));
    expect(navigation.navigate).toHaveBeenCalledWith('ExerciseForm', {
      mode: 'create-exercise',
    });
  });
  describe('while the server is unreachable', () => {
    beforeEach(() => {
      mockUseServerConnection.mockReturnValue({
        status: 'unreachable',
        isConnected: false,
        isLoading: false,
        isError: true,
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useServerConnection>);
    });

    it('offers what the phone has saved: workouts, exercises, foods and meals', () => {
      const screen = renderScreen();

      expect(screen.getByTestId('offline-library')).toBeTruthy();
      for (const key of ['workoutPresets', 'exercises', 'foods', 'meals']) {
        expect(screen.getByTestId(`offline-library-${key}`)).toBeTruthy();
      }
      // The rest of the Library needs the server.
      expect(screen.queryByText('Meal plans')).toBeNull();
      expect(screen.queryByText("Can't reach your server")).toBeNull();
    });

    it('opens the saved workout presets', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-workoutPresets'));
      expect(navigation.navigate).toHaveBeenCalledWith('WorkoutPresetsLibrary');
    });

    it('opens the saved exercises', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-exercises'));
      expect(navigation.navigate).toHaveBeenCalledWith('ExercisesLibrary');
    });

    it('opens the saved foods', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-foods'));
      expect(navigation.navigate).toHaveBeenCalledWith('FoodsLibrary');
    });

    it('opens the saved meals', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-meals'));
      expect(navigation.navigate).toHaveBeenCalledWith('MealsLibrary');
    });

    it('opens the training calendar', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-trainingCalendar'));
      expect(navigation.navigate).toHaveBeenCalledWith('TrainingCalendar');
    });

    it('opens the training programs', () => {
      const screen = renderScreen();

      fireEvent.press(screen.getByTestId('offline-library-runPrograms'));
      expect(navigation.navigate).toHaveBeenCalledWith('RunPrograms');
    });
  });
});
