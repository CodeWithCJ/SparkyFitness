import { useQuery } from '@tanstack/react-query';
import type { WeekStart } from '@workspace/shared';
import { loadZone2Trend } from '@/api/Reports/exerciseStatsService';

/** How much of each week's running was in Zone 2, over the last 12 weeks. */
export const useZone2Trend = (
  today: string,
  weekStartsOn: WeekStart,
  userId?: string
) =>
  useQuery({
    queryKey: ['zone2Trend', today, weekStartsOn, userId],
    queryFn: () => loadZone2Trend(weekStartsOn, userId),
  });
