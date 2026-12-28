import { renderHook } from '@testing-library/react';
import type { GroupedExerciseEntry } from '@/types/exercises';
import { useDailyExerciseStats } from '@/hooks/Diary/useDailyProgress';

const mockState: { entries: GroupedExerciseEntry[] } = { entries: [] };

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

jest.mock('@tanstack/react-query', () => ({
  useQuery: ({
    select,
  }: {
    select?: (data: GroupedExerciseEntry[]) => unknown;
  }) => ({
    data: select ? select(mockState.entries) : undefined,
  }),
}));

const makeIndividual = (
  overrides: Record<string, unknown> = {}
): GroupedExerciseEntry =>
  ({
    type: 'individual',
    id: 'entry-1',
    calories_burned: 300,
    calories_applied: null,
    steps: 0,
    exercise_snapshot: { name: 'Running', category: 'Cardio' },
    ...overrides,
  }) as unknown as GroupedExerciseEntry;

describe('useDailyExerciseStats', () => {
  beforeEach(() => {
    mockState.entries = [];
  });

  it('does not add calories the server marked as not counted, but keeps steps', () => {
    mockState.entries = [
      makeIndividual({ id: 'counted', calories_burned: 300, steps: 50 }),
      makeIndividual({
        id: 'suppressed',
        calories_burned: 250,
        steps: 20,
        calorie_counted: false,
        deduplicated_by: 'garmin-1',
      }),
      makeIndividual({
        id: 'active',
        calories_burned: 400,
        exercise_snapshot: { name: 'Active Calories', category: 'Cardio' },
      }),
    ];

    const { result } = renderHook(() => useDailyExerciseStats('2026-12-18'));

    expect(result.current.data).toEqual(
      expect.objectContaining({
        activeCalories: 400,
        otherCalories: 300,
        activitySteps: 70,
      })
    );
  });

  it('skips suppressed preset exercises while keeping their steps', () => {
    mockState.entries = [
      makeIndividual({
        id: 'preset-1',
        type: 'preset',
        total_duration_minutes: 30,
        exercises: [
          makeIndividual({
            id: 'child-counted',
            calories_burned: 100,
            steps: 30,
          }),
          makeIndividual({
            id: 'child-suppressed',
            calories_burned: 120,
            steps: 10,
            calorie_counted: false,
          }),
        ],
      }),
    ];

    const { result } = renderHook(() => useDailyExerciseStats('2026-12-18'));

    expect(result.current.data).toEqual(
      expect.objectContaining({
        otherCalories: 100,
        activitySteps: 40,
      })
    );
  });
});
