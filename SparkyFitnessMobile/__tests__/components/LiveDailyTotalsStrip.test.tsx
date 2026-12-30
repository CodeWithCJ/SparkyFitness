import React from 'react';
import { Dimensions, TouchableOpacity } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import LiveDailyTotalsStrip from '../../src/components/LiveDailyTotalsStrip';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import {
  buildDailySummary,
  loadDailySummaryRawData,
} from '../../src/services/dailySummaryService';
import type { DailySummary } from '../../src/types/dailySummary';

jest.mock('../../src/services/dailySummaryService', () => ({
  loadDailySummaryRawData: jest.fn(),
  buildDailySummary: jest.fn(),
}));

const mockedLoadRaw = loadDailySummaryRawData as jest.MockedFunction<
  typeof loadDailySummaryRawData
>;
const mockedBuildSummary = buildDailySummary as jest.MockedFunction<
  typeof buildDailySummary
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

function renderStrip(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );
}

describe('LiveDailyTotalsStrip', () => {
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    mockedLoadRaw.mockResolvedValue({} as never);
    mockedBuildSummary.mockReturnValue(buildSummary());
  });

  it('renders live consumed totals and updates with delta', async () => {
    const { getByTestId, getByText, findByTestId } = renderStrip(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 350, protein: 30, carbs: 25, fat: 12, fiber: 4 }}
      />
    );

    expect(await findByTestId('live-daily-totals-strip')).toBeTruthy();
    expect(getByTestId('live-daily-totals-calories').props.children).toEqual(
      expect.arrayContaining(['1,350'])
    );
    expect(getByText('110/150g')).toBeTruthy();
    expect(getByText('125/220g')).toBeTruthy();
    expect(getByText('42/70g')).toBeTruthy();
    expect(getByText('16/30g')).toBeTruthy();
  });

  it.each([
    { fontScale: 1, expectedWidth: 'flex-1' },
    { fontScale: 3.2, expectedWidth: 'w-1/2' },
  ])(
    'keeps totals and macros readable at font scale $fontScale',
    async ({ fontScale, expectedWidth }) => {
      const dimensions = { width: 360, height: 800, scale: 3, fontScale };
      const getDimensions = jest
        .spyOn(Dimensions, 'get')
        .mockReturnValue(dimensions);
      try {
        const { findByTestId, getByTestId, UNSAFE_getByType } = renderStrip(
          <LiveDailyTotalsStrip
            date="2026-12-04"
            delta={{ calories: 350 }}
            className="-mx-4 -mt-4 mb-4"
          />
        );

        await findByTestId('live-daily-totals-strip');
        expect(UNSAFE_getByType(TouchableOpacity).props.className).toContain(
          '-mx-4 -mt-4 mb-4'
        );
        const secondaryCalories = getByTestId(
          'live-daily-totals-secondary-calories'
        );
        expect(secondaryCalories.parent?.parent?.props.className).toContain(
          'flex-wrap'
        );
        expect(secondaryCalories).toHaveTextContent('650 left');

        const carbs = getByTestId('live-daily-totals-macro-carbs');
        expect(carbs.props.className).toContain(expectedWidth);
        expect(
          within(carbs).getByText('Carbs').props.numberOfLines
        ).toBeUndefined();
        expect(
          within(carbs).getByText('100/220g').props.numberOfLines
        ).toBeUndefined();
      } finally {
        getDimensions.mockRestore();
      }
    }
  );

  it('toggles between Consumed and Remaining modes on press', async () => {
    const { findByTestId, getByTestId, getByText } = renderStrip(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 350, protein: 30, carbs: 25, fat: 12, fiber: 4 }}
      />
    );

    await findByTestId('live-daily-totals-strip');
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

  it('uses net carbs when showNetCarbs is enabled', async () => {
    const { findByText, getByText } = renderStrip(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 0, protein: 0, carbs: 20, fat: 0, fiber: 5 }}
        showNetCarbs
      />
    );

    expect(await findByText('Net Carbs')).toBeTruthy();
    // 100 + 20 carbs = 120; 12 + 5 fiber = 17 => 103g net carbs
    // 220 carbs goal - 30 fiber goal = 190g net carbs goal
    expect(getByText('103/190g')).toBeTruthy();
  });

  it('returns null when disabled via prop or store preference', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const { queryByTestId, rerender, toJSON } = render(
      <QueryClientProvider client={queryClient}>
        <LiveDailyTotalsStrip
          date="2026-12-04"
          delta={{ calories: 100 }}
          enabled={false}
        />
      </QueryClientProvider>
    );
    expect(queryByTestId('live-daily-totals-strip')).toBeNull();

    act(() => {
      useAppPreferencesStore.getState().setLiveDailyTotalsEnabled(false);
    });
    rerender(
      <QueryClientProvider client={queryClient}>
        <LiveDailyTotalsStrip
          date="2026-12-04"
          delta={{ calories: 100 }}
          className="-mx-4 -mt-4 mb-4"
        />
      </QueryClientProvider>
    );
    expect(queryByTestId('live-daily-totals-strip')).toBeNull();
    expect(toJSON()).toBeNull();
  });

  it('renders loading indicator while daily summary is loading', () => {
    mockedLoadRaw.mockReturnValue(new Promise(() => {}));

    const { getByTestId } = renderStrip(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 100 }}
        className="-mx-4 -mt-4 mb-4"
      />
    );
    expect(getByTestId('live-daily-totals-loading').props.className).toContain(
      '-mx-4 -mt-4 mb-4'
    );
  });

  it('shows macro remaining values even when calorie goal is zero', async () => {
    mockedBuildSummary.mockReturnValue(
      buildSummary({
        calorieGoal: 0,
        calorieBalance: {
          eaten: 500,
          burned: 0,
          remaining: -500,
          goal: 0,
          net: 500,
          progress: 0,
          bmr: 0,
          bmrSource: 'formula',
          exerciseSource: 'none',
          tdeeProjection: null,
        },
      })
    );
    act(() => {
      useAppPreferencesStore
        .getState()
        .setLiveDailyTotalsDisplayMode('remaining');
    });

    const { findByText, getByText } = renderStrip(
      <LiveDailyTotalsStrip
        date="2026-12-04"
        delta={{ calories: 100, protein: 20, carbs: 10, fat: 5, fiber: 3 }}
      />
    );

    expect(await findByText('50g left')).toBeTruthy();
    expect(getByText('110g left')).toBeTruthy();
    expect(getByText('35g left')).toBeTruthy();
    expect(getByText('15g left')).toBeTruthy();
  });
});
