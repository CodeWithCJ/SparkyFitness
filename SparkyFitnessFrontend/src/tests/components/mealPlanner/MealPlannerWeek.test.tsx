import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MealPlannerEntry } from '@workspace/shared';
import { MealPlannerWeek } from '@/components/mealPlanner/MealPlannerWeek';
import * as api from '@/api/Foods/mealPlannerService';

jest.mock('@/api/Foods/mealPlannerService', () => ({
  fetchMealPlanner: jest.fn(),
  addMealPlannerEntry: jest.fn(),
  updateMealPlannerEntry: jest.fn(),
  deleteMealPlannerEntry: jest.fn(),
  logMealPlannerEntry: jest.fn(),
  logMealPlannerDay: jest.fn(),
  copyMealPlanner: jest.fn(),
  fillMealPlanner: jest.fn(),
  shopForMealPlanner: jest.fn(),
}));

let actingOnBehalf = false;
jest.mock('@/contexts/ActiveUserContext', () => ({
  useActiveUser: () => ({
    activeUserId: 'u1',
    isActingOnBehalf: actingOnBehalf,
  }),
}));
jest.mock('@/contexts/PreferencesContext', () => ({
  usePreferences: () => ({
    timezone: 'UTC',
    firstDayOfWeek: 1,
    energyUnit: 'kcal',
    convertEnergy: (value: number) => value,
  }),
}));
jest.mock('@/hooks/Diary/useMealTypes', () => ({
  useMealTypes: () => ({
    data: [
      { id: 'mt-b', name: 'Breakfast', sort_order: 1 },
      { id: 'mt-d', name: 'Dinner', sort_order: 3 },
    ],
  }),
}));
jest.mock('@/hooks/Goals/useGoals', () => ({
  useDailyGoalsRange: () => ({ data: {} }),
}));
jest.mock('@/hooks/Foods/useMealplanTemplate', () => ({
  useMealPlanTemplates: () => ({ data: [] }),
}));

const entry = (overrides: Partial<MealPlannerEntry>): MealPlannerEntry => ({
  id: 'e1',
  plan_date: '2026-11-30',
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

function renderWeek() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MealPlannerWeek />
    </QueryClientProvider>
  );
}

describe('MealPlannerWeek', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    actingOnBehalf = false;
    jest.useFakeTimers({ now: new Date('2026-12-02T12:00:00Z') });
  });
  afterEach(() => jest.useRealTimers());

  it('loads the week that holds today and shows its lines', async () => {
    jest.mocked(api.fetchMealPlanner).mockResolvedValue({
      entries: [
        entry({}),
        entry({
          id: 'e2',
          kind: 'note',
          meal_id: null,
          name: null,
          note: 'Eating out',
          meal_type_id: 'mt-b',
          nutrition: null,
        }),
      ],
    });
    renderWeek();
    expect(await screen.findByText('Lasagne')).toBeTruthy();
    expect(screen.getByText('Eating out')).toBeTruthy();
    // Weeks start on Monday: 30 Nov to 6 Dec.
    expect(api.fetchMealPlanner).toHaveBeenCalledWith(
      '2026-11-30',
      '2026-12-06'
    );
    expect(screen.getByText('600 kcal planned')).toBeTruthy();
  });

  it('logs a line and copies last week', async () => {
    jest
      .mocked(api.fetchMealPlanner)
      .mockResolvedValue({ entries: [entry({})] });
    jest
      .mocked(api.logMealPlannerEntry)
      .mockResolvedValue(entry({ logged: true }));
    jest.mocked(api.copyMealPlanner).mockResolvedValue({ entries: [] });
    renderWeek();
    await screen.findByText('Lasagne');
    fireEvent.click(screen.getByText('Log'));
    await waitFor(() =>
      expect(api.logMealPlannerEntry).toHaveBeenCalledWith('e1')
    );
    fireEvent.click(screen.getByText('Copy last week'));
    await waitFor(() =>
      expect(api.copyMealPlanner).toHaveBeenCalledWith({
        from_start: '2026-11-23',
        to_start: '2026-11-30',
        days: 7,
      })
    );
  });

  it('hides the shopping list action while acting on behalf', async () => {
    actingOnBehalf = true;
    jest
      .mocked(api.fetchMealPlanner)
      .mockResolvedValue({ entries: [entry({})] });
    renderWeek();
    await screen.findByText('Lasagne');
    expect(screen.queryByText('Add week to shopping list')).toBeNull();
  });
});
