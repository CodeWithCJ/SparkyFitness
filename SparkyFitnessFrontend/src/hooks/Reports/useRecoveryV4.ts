import { useQuery } from '@tanstack/react-query';
import { morningNeedsSevenNightFallback } from '@workspace/shared';
import { reportKeys } from '@/api/keys/reports';
import {
  getLatestAppleHealthNight,
  getRecoveryV4,
} from '@/api/Reports/recoveryV4Api';

export type { RecoveryMeasurements } from '@/api/Reports/recoveryV4Api';

export function useRecoveryV4(
  end: string,
  days: 7 | 30 | 90,
  userId: string | null | undefined,
  enabled: boolean,
  { watchMorning = false, hasWeeklyScore = false } = {}
) {
  return useQuery({
    queryKey: [
      ...reportKeys.dailyScoresAll,
      'morningRecovery',
      end,
      days,
      { userId },
    ],
    queryFn: () => getRecoveryV4(end, days, userId),
    enabled,
    refetchInterval: (query) => {
      const current = query.state.data?.rows.find((row) => row.date === end);
      if (!watchMorning || current?.morning?.state !== 'provisional') {
        return false;
      }
      if (
        hasWeeklyScore &&
        current.score == null &&
        (query.state.status === 'error' ||
          morningNeedsSevenNightFallback(current, current.score))
      ) {
        return false;
      }
      return 300_000;
    },
  });
}

export function useAppleHealthNight(
  start: string,
  end: string,
  userId: string | null | undefined,
  enabled: boolean
) {
  return useQuery({
    queryKey: [
      ...reportKeys.dailyScoresAll,
      'latestAppleHealthNight',
      start,
      end,
      { userId },
    ],
    enabled,
    queryFn: ({ signal }) =>
      getLatestAppleHealthNight(start, end, userId, signal),
  });
}
