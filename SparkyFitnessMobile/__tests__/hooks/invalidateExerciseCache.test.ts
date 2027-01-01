import { invalidateExerciseCache } from '../../src/hooks/invalidateExerciseCache';
import {
  dailySummaryQueryKey,
  dailySummaryRangeQueryKey,
  exerciseHistoryQueryKey,
  exerciseStatsQueryKeyRoot,
  mobilitySessionsRootQueryKey,
  muscleRecoveryQueryKey,
  suggestedExercisesQueryKey,
  workoutSessionQueryKeyRoot,
} from '../../src/hooks/queryKeys';
import { createTestQueryClient, type QueryClient } from './queryTestUtils';

describe('invalidateExerciseCache', () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    queryClient = createTestQueryClient();
  });

  afterEach(() => {
    queryClient.clear();
  });

  test('invalidates workoutSession reads by prefix so a completion screen holding a no-HR snapshot refetches', () => {
    const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
    const testDate = '2026-09-22';

    invalidateExerciseCache(queryClient, testDate);

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [...workoutSessionQueryKeyRoot],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: dailySummaryQueryKey(testDate),
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [...exerciseHistoryQueryKey],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [...suggestedExercisesQueryKey],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: [...exerciseStatsQueryKeyRoot],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: mobilitySessionsRootQueryKey,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: muscleRecoveryQueryKey,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['activeWorkoutPlan'],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['workoutPlanTemplates'],
    });

    invalidateSpy.mockRestore();
  });

  test("marks every cached daily-summary range stale, since a workout changes that day's budget", () => {
    const weekKey = dailySummaryRangeQueryKey('2026-09-16', '2026-09-22');
    const monthKey = dailySummaryRangeQueryKey('2026-08-24', '2026-09-22');
    queryClient.setQueryData(weekKey, { days: [] });
    queryClient.setQueryData(monthKey, { days: [] });

    invalidateExerciseCache(queryClient, '2026-09-22');

    expect(queryClient.getQueryState(weekKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(monthKey)?.isInvalidated).toBe(true);
  });
});
