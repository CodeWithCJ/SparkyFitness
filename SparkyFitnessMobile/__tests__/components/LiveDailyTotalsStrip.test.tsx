import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import LiveDailyTotalsStrip from '../../src/components/LiveDailyTotalsStrip';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import { useDailySummary } from '../../src/hooks/useDailySummary';
import type { DailySummary } from '../../src/types/dailySummary';

jest.mock('../../src/hooks/useDailySummary', () => ({
  useDailySummary: jest.fn(),
}));

const mockedUseDailySummary = useDailySummary as jest.MockedFunction<
  typeof useDailySummary
>;

function buildSummary(overrides: Partial<DailySummary> = {}): DailySummary {
  return {
    date: '2026-12-04',
    calorieGoal: 2000,
    caloriesConsumed: 1000,
    caloriesBurned: 0,
    activeCalories: 0,
    otherExerciseCalories: 0,
    netCalories: 1000,
    remainingCalories: 1000,
    protein: { consumed: 80, goal: 150 },
    carbs: { consumed: 100, goal: 220 },
    fat: { consumed: 30, goal: 70 },
    fiber: { consumed: 12, goal: 30 },
    stepCalories: 0,
    exerciseMinutes: 0,
    exerciseMinutesGoal: 0,
    exerciseCaloriesGoal: 0,
    stepsGoal: 0,
    waterConsumed: 0,
    waterGoal: 2500,
    waterFromFood: 0,
    waterManual: null,
    foodEntries: [],
    supplementTotals: {
      calories: 0,
      protein: 0,
      carbs: 0,
      fat: 0,
      dietary_fiber: 0,
      custom_nutrients: {},
    },
    exerciseEntries: [],
    calorieBalance: {
      eaten: 1000,
      burned: 0,
      remaining: 1000,
      goal: 2000,
      net: 1000,
      progress: 50,
      bmr: 0,
      bmrSource: 'formula',
      exerciseSource: 'none',
      tdeeProjection: null,
    },
    goals: {} as DailySummary['goals'],
    customNutrientTotals: {},
    customNutrientGoals: {},
    ...overrides,
  };
}

describe('LiveDailyTotalsStrip', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    mockedUseDailySummary.mockReturnValue({
      summary: buildSummary(),
      dataUpdatedAt: 1,
      isLoading: false,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });
  });

  it('renders live consumed totals and updates with delta', () => {
    const { getByTestId, getByText } = render(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 350, protein: 30, carbs: 25, fat: 12, fiber: 4 }}
      />
    );

    expect(getByTestId('live-daily-totals-strip')).toBeTruthy();
    expect(getByTestId('live-daily-totals-calories').props.children).toEqual(
      expect.arrayContaining(['1,350'])
    );
    expect(getByText('110/150g')).toBeTruthy();
    expect(getByText('125/220g')).toBeTruthy();
    expect(getByText('42/70g')).toBeTruthy();
    expect(getByText('16/30g')).toBeTruthy();
  });

  it('toggles between Consumed and Remaining modes on press', () => {
    const { getByTestId, getByText } = render(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 350, protein: 30, carbs: 25, fat: 12, fiber: 4 }}
      />
    );

    fireEvent.press(getByTestId('live-daily-totals-strip'));

    expect(useAppPreferencesStore.getState().liveDailyTotalsDisplayMode).toBe(
      'remaining'
    );
    expect(getByText('Remaining')).toBeTruthy();
    expect(getByText('40g left')).toBeTruthy();
    expect(getByText('95g left')).toBeTruthy();
    expect(getByText('28g left')).toBeTruthy();
    expect(getByText('14g left')).toBeTruthy();
  });

  it('uses net carbs when showNetCarbs is enabled', () => {
    const { getByText } = render(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 0, protein: 0, carbs: 20, fat: 0, fiber: 5 }}
        showNetCarbs
      />
    );

    expect(getByText('Net Carbs')).toBeTruthy();
    // 100 + 20 carbs = 120; 12 + 5 fiber = 17 => 103g net carbs
    expect(getByText('103/220g')).toBeTruthy();
  });

  it('returns null when disabled via prop or store preference', () => {
    const { queryByTestId, rerender } = render(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 100 }}
        enabled={false}
      />
    );
    expect(queryByTestId('live-daily-totals-strip')).toBeNull();

    act(() => {
      useAppPreferencesStore.getState().setLiveDailyTotalsEnabled(false);
    });
    rerender(
      <LiveDailyTotalsStrip date="2026-12-04" delta={{ calories: 100 }} />
    );
    expect(queryByTestId('live-daily-totals-strip')).toBeNull();
  });

  it('renders loading indicator while daily summary is loading', () => {
    mockedUseDailySummary.mockReturnValue({
      summary: undefined,
      dataUpdatedAt: 0,
      isLoading: true,
      isError: false,
      error: null,
      refetch: jest.fn(),
    });

    const { getByTestId } = render(
      <LiveDailyTotalsStrip date="2026-12-04" delta={{ calories: 100 }} />
    );
    expect(getByTestId('live-daily-totals-loading')).toBeTruthy();
  });
});
