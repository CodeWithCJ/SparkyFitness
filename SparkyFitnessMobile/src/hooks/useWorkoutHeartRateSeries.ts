import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  addDays,
  buildWorkoutHeartRateSeries,
  type ExerciseEntryResponse,
  type WorkoutHeartRatePoint,
} from '@workspace/shared';
import { fetchHeartRateSamples } from '../services/api/exerciseStatsApi';
import { heartRateSamplesQueryKey } from './queryKeys';
import { usePreferences } from './usePreferences';
import { getDeviceTimezone } from '../utils/dateUtils';

type SeriesExercise = Pick<
  ExerciseEntryResponse,
  | 'id'
  | 'avg_heart_rate'
  | 'entry_date'
  | 'entry_time'
  | 'record_timezone'
  | 'duration_minutes'
>;

/**
 * Heart rate over a whole workout, joined from the readings of its exercise
 * entries (they are stored per exercise).
 *
 * The day's readings are only fetched when an exercise carries an average
 * heart rate, so a workout logged without a watch costs no request. The query
 * key is the cardio session screen's, so both share one download. Empty while
 * loading, after a failure, or when only the average was stored.
 */
export function useWorkoutHeartRateSeries(
  exercises: readonly SeriesExercise[],
  entryDate: string
): WorkoutHeartRatePoint[] {
  const { preferences } = usePreferences();
  const timezone = preferences?.timezone || getDeviceTimezone();
  const enabled =
    entryDate !== '' &&
    exercises.some((exercise) => (exercise.avg_heart_rate ?? 0) > 0);
  const sampleEnd = enabled ? addDays(entryDate, 1) : '';
  const { data: samples } = useQuery({
    queryKey: heartRateSamplesQueryKey(entryDate, sampleEnd),
    queryFn: () => fetchHeartRateSamples(entryDate, sampleEnd),
    enabled,
  });

  return useMemo(() => {
    if (!enabled || !samples) return [];
    // Exercises can share readings where their times meet; keep each once.
    const byTime = new Map<number, WorkoutHeartRatePoint>();
    for (const exercise of exercises) {
      if ((exercise.avg_heart_rate ?? 0) <= 0) continue;
      for (const point of buildWorkoutHeartRateSeries(
        samples,
        exercise.id,
        exercise,
        timezone
      )) {
        if (!byTime.has(point.timestamp)) byTime.set(point.timestamp, point);
      }
    }
    const points = [...byTime.values()].sort(
      (a, b) => a.timestamp - b.timestamp
    );
    const start = points[0]?.timestamp ?? 0;
    return points.map((point) => ({
      ...point,
      elapsedMinutes: (point.timestamp - start) / 60_000,
    }));
  }, [enabled, samples, exercises, timezone]);
}
