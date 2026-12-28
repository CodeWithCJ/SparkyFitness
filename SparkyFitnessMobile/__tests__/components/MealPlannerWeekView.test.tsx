import '../hooks/queryTestUtils';
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { MealPlannerEntry } from '@workspace/shared';
import MealPlannerWeekView from '../../src/components/mealPlanner/MealPlannerWeekView';
import {
  copyMealPlanner,
  fetchMealPlanner,
  logMealPlannerEntry,
} from '../../src/services/api/mealPlannerApi';

jest.mock('../../src/services/api/mealPlannerApi', () => ({
  fetchMealPlanner: jest.fn(),
  addMealPlannerEntry: jest.fn(),
  deleteMealPlannerEntry: jest.fn(),
  logMealPlannerEntry: jest.fn(),
  logMealPlannerDay: jest.fn(),
  copyMealPlanner: jest.fn(),
  fillMealPlanner: jest.fn(),
  shopForMealPlanner: jest.fn(),
}));
jest.mock('../../src/hooks', () => ({
  useMealTypes: () => ({
    mealTypes: [
      { id: 'mt-b', name: 'Breakfast', sort_order: 1, is_visible: true },
      { id: 'mt-d', name: 'Dinner', sort_order: 3, is_visible: true },
    ],
  }),
  useMealPlans: () => ({ mealPlans: [] }),
}));
jest.mock('../../src/hooks/useGoals', () => ({
  useAdjustedDailyGoal: () => ({ adjustedGoal: { calories: 2000 } }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: () => ({ preferences: { first_day_of_week: 1 } }),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/utils/dateUtils', () => ({
  ...jest.requireActual('../../src/utils/dateUtils'),
  getTodayDate: () => '2026-12-02',
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useFocusEffect: jest.fn(),
}));
jest.mock('../../src/components/Icon', () => () => null);
jest.mock('../../src/components/ActionSheet', () => {
  const { forwardRef } = jest.requireActual('react');
  return forwardRef(() => null);
});

const entry = (overrides: Partial<MealPlannerEntry>): MealPlannerEntry => ({
  id: 'e1',
  plan_date: '2026-12-02',
  meal_type_id: 'mt-d',
  kind: 'meal',
  meal_id: 'm1',
  food_id: null,
  variant_id: null,
  quantity: null,
  unit: null,
  note: null,
  name: 'Lasagne',
  nutrition: { calories: 600, protein: 30, carbs: 50, fat: 20 },
  logged: false,
  logged_food_entry_id: null,
  logged_food_entry_meal_id: null,
  ...overrides,
});

const navigation = { navigate: jest.fn() };

function renderView() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <SafeAreaProvider
        initialMetrics={{
          insets: { top: 0, bottom: 0, left: 0, right: 0 },
          frame: { x: 0, y: 0, width: 390, height: 844 },
        }}
      >
        <MealPlannerWeekView navigation={navigation as never} />
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}

describe('MealPlannerWeekView', () => {
  beforeEach(() => jest.clearAllMocks());

  it('loads the week holding today and shows the day against its goal', async () => {
    jest.mocked(fetchMealPlanner).mockResolvedValue({ entries: [entry({})] });
    const screen = renderView();
    expect(await screen.findByText('Lasagne')).toBeTruthy();
    expect(fetchMealPlanner).toHaveBeenCalledWith('2026-11-30', '2026-12-06');
    expect(screen.getByText('600 of 2,000 kcal')).toBeTruthy();
  });

  it('logs a line and copies last week', async () => {
    jest.mocked(fetchMealPlanner).mockResolvedValue({ entries: [entry({})] });
    jest.mocked(logMealPlannerEntry).mockResolvedValue(entry({ logged: true }));
    jest.mocked(copyMealPlanner).mockResolvedValue({ entries: [] });
    const screen = renderView();
    await screen.findByText('Lasagne');
    fireEvent.press(screen.getByText('Log'));
    await waitFor(() => expect(logMealPlannerEntry).toHaveBeenCalledWith('e1'));
    fireEvent.press(screen.getByText('Copy last week'));
    await waitFor(() =>
      expect(copyMealPlanner).toHaveBeenCalledWith({
        from_start: '2026-11-23',
        to_start: '2026-11-30',
        days: 7,
      })
    );
  });

  it('opens the meal plan picker for the chosen meal', async () => {
    jest.mocked(fetchMealPlanner).mockResolvedValue({ entries: [] });
    const screen = renderView();
    fireEvent.press(await screen.findByLabelText('Add to Breakfast'));
    expect(navigation.navigate).toHaveBeenCalledWith('FoodSearch', {
      pickerMode: 'meal-plan',
      mealPlanTarget: {
        dayOfWeek: 3,
        mealTypeId: 'mt-b',
        mealTypeName: 'Breakfast',
      },
    });
  });
});
