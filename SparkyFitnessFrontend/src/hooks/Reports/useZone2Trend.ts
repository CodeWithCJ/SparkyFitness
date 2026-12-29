import { useQuery } from '@tanstack/react-query';
import type { WeekStart } from '@workspace/shared';
import { reportKeys } from '@/api/keys/reports';
import { loadZone2Trend } from '@/api/Reports/exerciseStatsService';

/** Under the report keys, so exercise changes refresh the trend too. */
export const zone2TrendKey = [...reportKeys.all, 'zone2Trend'];

/** How much of each week's running was in Zone 2, over the last 12 weeks. */
export const useZone2Trend = (
  today: string,
  weekStartsOn: WeekStart,
  userId?: string
) =>
  useQuery({
    queryKey: [...zone2TrendKey, today, weekStartsOn, userId],
    queryFn: () => loadZone2Trend(weekStartsOn, userId),
  });
