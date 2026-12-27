import { useQuery } from '@tanstack/react-query';
import type { InsightsResponse } from '@workspace/shared';
import { fetchInsights } from '../services/api/insightsApi';
import { insightsQueryKey } from './queryKeys';
import { useMobileFeatures } from './useMobileFeatures';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** `data` stays undefined on an older server, so Compare reads as it did. */
export function useInsights(): { data: InsightsResponse | undefined } {
  // Part of the key, so turning a feature off drops its findings at once.
  const { isEnabled } = useMobileFeatures();
  const query = useQuery({
    queryKey: insightsQueryKey(isEnabled('routines'), isEnabled('mindfulness')),
    queryFn: fetchInsights,
  });
  // The app's default staleTime is Infinity, so follow new logs on focus.
  useRefetchOnFocus(() => void query.refetch(), true);
  return { data: query.data };
}
