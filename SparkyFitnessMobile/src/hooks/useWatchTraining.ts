import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchDailyWatchMetrics } from '../services/api/measurementsApi';
import { addDays } from '../utils/dateUtils';
import {
  WATCH_TRAINING_DAYS,
  watchTrainingSummary,
} from '../utils/watchTraining';
import { watchTrainingQueryKey } from './queryKeys';
import { useToday } from './useDeviceClock';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * The watch's own training figures (recovery time, endurance and hill score,
 * intensity minutes) over the last four weeks. A fixed window ending today,
 * refreshed on focus because a sync can land while the screen is in the
 * background. `summary` is null when the account has none of them.
 */
export function useWatchTraining(enabled = true) {
  const today = useToday();
  const startDate = addDays(today, -(WATCH_TRAINING_DAYS - 1));
  const query = useQuery({
    queryKey: watchTrainingQueryKey(startDate, today),
    queryFn: () => fetchDailyWatchMetrics(startDate, today),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  const summary = useMemo(
    () => (query.data ? watchTrainingSummary(query.data, today) : null),
    [query.data, today]
  );
  return {
    summary,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
