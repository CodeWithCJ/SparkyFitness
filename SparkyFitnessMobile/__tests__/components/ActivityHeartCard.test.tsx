import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderAsync, screen } from '@testing-library/react-native';
import { addDays } from '@workspace/shared';
import ActivityHeartCard from '../../src/components/dashboard/cards/activityHeart/ActivityHeartCard';
import { Trend } from '../../src/components/dashboard/cards/AdditionCard';
import { dailySummaryQueryKey } from '../../src/hooks/queryKeys';
import { initializeI18n } from '../../src/localization/i18n';
import type { DailySummaryRawData } from '../../src/services/dailySummaryService';

jest.mock('../../src/hooks/useRefetchOnFocus');
jest.mock('../../src/components/dashboard/cards/AdditionCard', () => ({
  ...jest.requireActual('../../src/components/dashboard/cards/AdditionCard'),
  Trend: jest.fn(() => null),
}));

const date = '2026-12-30';

function exercise(
  day: string,
  name: string,
  calories: number,
  minutes: number
): DailySummaryRawData['exerciseEntries'][number] {
  return {
    type: 'individual',
    id: name,
    entry_date: day,
    exercise_id: name,
    name: null,
    duration_minutes: minutes,
    calories_burned: calories,
    distance: null,
    avg_heart_rate: null,
    notes: null,
    source: null,
    superset_group: null,
    sets: [],
    exercise_snapshot: {
      id: name,
      name,
      category: 'Cardio',
      calories_per_hour: 0,
      source: 'system',
      images: [],
    },
    activity_details: [],
  };
}

it('excludes all-day watch calories from the heart and its seven-day trend', async () => {
  await initializeI18n('en');
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } },
  });
  const workoutDay = addDays(date, -1);

  for (let offset = -6; offset <= 0; offset++) {
    const day = addDays(date, offset);
    const raw: DailySummaryRawData = {
      goals: {
        calories: 1800,
        protein: 0,
        carbs: 0,
        fat: 0,
        dietary_fiber: 0,
        target_exercise_calories_burned: 400,
      },
      foodEntries: [],
      exerciseEntries:
        day === workoutDay
          ? [
              exercise(day, 'Active Calories', 600, 0),
              exercise(day, 'Running', 200, 30),
            ]
          : day === date
            ? [exercise(day, 'Active Calories', 600, 0)]
            : [],
      waterIntake: { water_ml: 0 },
      stepCalories: 0,
    };
    client.setQueryData(dailySummaryQueryKey(day), raw);
  }

  await renderAsync(
    <QueryClientProvider client={client}>
      <ActivityHeartCard
        instanceId="activity-heart"
        date={date}
        size={{ columnSpan: 2, rowSpan: 3 }}
        isConnected
        settings={{
          showTitle: true,
          steps: false,
          exerciseMinutes: false,
          exerciseCalories: true,
          outer: 'exerciseCalories',
          history: true,
        }}
      />
    </QueryClientProvider>
  );

  expect(screen.getByText('0 kcal')).toBeOnTheScreen();
  expect(jest.mocked(Trend).mock.lastCall?.[0].series[0]?.values).toEqual([
    null,
    null,
    null,
    null,
    null,
    200,
    0,
  ]);
});
