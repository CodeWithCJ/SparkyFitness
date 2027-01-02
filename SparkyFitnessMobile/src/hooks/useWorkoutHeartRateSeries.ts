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
 * The stored heart rate readings around a workout's day. Readings are kept by
 * day in the account's timezone and a workout by its day where it was recorded,
 * so after travel its readings can be stored under the day before or after.
 */
export function useWorkoutDayHeartRateSamples(
  entryDate: string,
  enabled: boolean
) {
  const active = enabled && entryDate !== '';
  const start = active ? addDays(entryDate, -1) : '';
  const end = active ? addDays(entryDate, 1) : '';
  return useQuery({
    queryKey: heartRateSamplesQueryKey(start, end),
    queryFn: () => fetchHeartRateSamples(start, end),
    enabled: active,
  });
}

/**
 * Heart rate over a whole workout, joined from the readings of its exercise
 * entries (they are stored per exercise).
 *
 * The day's readings are only fetched when an exercise carries an average
 * heart rate, so a workout logged without a watch costs no request. The cardio
 * session screen uses the same query, so both share one download. Empty while
 * loading, after a failure, or when only the average was stored.
 */
export function useWorkoutHeartRateSeries(
  exercises: readonly SeriesExercise[],
  entryDate: string
): WorkoutHeartRatePoint[] {
  const { preferences } = usePreferences();
  const timezone = preferences?.timezone || getDeviceTimezone();
  const enabled = exercises.some(
    (exercise) => (exercise.avg_heart_rate ?? 0) > 0
  );
  const { data: samples } = useWorkoutDayHeartRateSamples(entryDate, enabled);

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
