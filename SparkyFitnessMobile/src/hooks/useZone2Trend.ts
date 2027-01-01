import { useQuery } from '@tanstack/react-query';
import { toWeekStart } from '@workspace/shared';
import { fetchZone2Trend } from '../services/api/exerciseStatsApi';
import { useToday } from './useDeviceClock';
import { zone2TrendQueryKey } from './queryKeys';
import { usePreferences } from './usePreferences';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * How much of each week's running was in heart rate zone 2, over the last 12
 * weeks, worked out on the server. A server older than the route answers with
 * an error and the card stays hidden.
 */
export function useZone2Trend(enabled = true) {
  const { preferences } = usePreferences();
  const weekStartsOn = toWeekStart(preferences?.first_day_of_week);
  const today = useToday();
  const query = useQuery({
    queryKey: zone2TrendQueryKey(today, weekStartsOn),
    queryFn: () => fetchZone2Trend(weekStartsOn),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);
  return { data: query.data };
}
