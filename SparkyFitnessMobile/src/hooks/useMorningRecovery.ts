import { useQuery } from '@tanstack/react-query';
import { isValidTimeZone } from '@workspace/shared';
import { fetchMorningRecovery } from '../services/api/reportsApi';
import { useTodayInZone } from './useDeviceClock';
import { usePreferences } from './usePreferences';
import { morningRecoveryQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';
import { useRefetchOnForeground } from './useRefetchOnForeground';

const MORNING_REFRESH_MS = 5 * 60 * 1000;

export function useMorningRecovery(
  date?: string,
  days: 7 | 30 = 7,
  enabled = true
) {
  const { preferences } = usePreferences();
  const timeZone =
    preferences?.timezone && isValidTimeZone(preferences.timezone)
      ? preferences.timezone
      : 'UTC';
  const today = useTodayInZone(timeZone);
  const end = date ?? today;
  const isFuture = end > today;
  const canLoad = enabled && !isFuture;
  const query = useQuery({
    queryKey: morningRecoveryQueryKey(end, days),
    queryFn: ({ signal }) => fetchMorningRecovery(end, days, signal),
    enabled: canLoad,
    refetchInterval: (current) =>
      days === 7 &&
      end === today &&
      current.state.data?.find((row) => row.date === end)?.morning.state ===
        'provisional'
        ? MORNING_REFRESH_MS
        : false,
  });
  useRefetchOnFocus(query.refetch, canLoad);
  useRefetchOnForeground(query.refetch, canLoad && query.data !== null);

  return {
    rows: query.data ?? undefined,
    dataUpdatedAt: query.dataUpdatedAt,
    isFuture,
    isUnsupported: query.data === null,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
