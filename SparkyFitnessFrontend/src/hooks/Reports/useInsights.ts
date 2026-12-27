import { useQuery } from '@tanstack/react-query';
import { reportKeys } from '@/api/keys/reports';
import { getInsights } from '@/api/Reports/insightsApi';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { useAuth } from '@/hooks/useAuth';

// Short enough that coming back to the tab after logging something refetches.
const INSIGHTS_STALE_MS = 60_000;

/** `enabled` is false while acting on behalf: the findings are owner-only. */
export const useInsights = (enabled: boolean) => {
  const userId = useAuth().user?.activeUserId;
  // Part of the key, so turning a feature off drops its findings at once.
  const { isShown } = useWebFeatures();
  return useQuery({
    queryKey: reportKeys.insights(
      isShown('routines'),
      isShown('mindfulness'),
      userId
    ),
    queryFn: getInsights,
    enabled,
    staleTime: INSIGHTS_STALE_MS,
  });
};
