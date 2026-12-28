import { useQuery } from '@tanstack/react-query';
import { reportKeys } from '@/api/keys/reports';
import { getInsights } from '@/api/Reports/insightsApi';
import { useWebFeatures } from '@/hooks/Settings/useWebFeatures';
import { usePreferences } from '@/contexts/PreferencesContext';
import { useAuth } from '@/hooks/useAuth';
import { useToday } from '@/hooks/useToday';

// Short enough that coming back to the tab after logging something refetches.
const INSIGHTS_STALE_MS = 60_000;

/** `enabled` is false while acting on behalf: the findings are owner-only. */
export const useInsights = (enabled: boolean) => {
  const userId = useAuth().user?.activeUserId;
  // Part of the key, so turning a feature off drops its findings at once.
  const { isShown } = useWebFeatures();
  // The 90 days end yesterday, so the key moves with the calendar day, also
  // when the page stays open past midnight.
  const { timezone } = usePreferences();
  const today = useToday(timezone);
  return useQuery({
    queryKey: reportKeys.insights(
      isShown('routines'),
      isShown('mindfulness'),
      today,
      userId
    ),
    queryFn: getInsights,
    enabled,
    staleTime: INSIGHTS_STALE_MS,
  });
};
