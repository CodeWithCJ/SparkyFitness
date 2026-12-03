import { useQuery } from '@tanstack/react-query';
import { fetchStrengthVolume } from '../services/api/reportsApi';
import { isValidTimeZone } from '@workspace/shared';
import { useTodayInZone } from './useDeviceClock';
import { usePreferences } from './usePreferences';
import { strengthVolumeQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * Weekly hard sets per muscle (this week against last) and the deload
 * suggestion. A fixed window on the server, so it does not follow the range
 * control; refreshed on focus because a workout logged elsewhere changes it.
 */
export function useStrengthVolume() {
  // The server works out the weeks in the account's zone (UTC when unset).
  const { preferences } = usePreferences();
  const timezone =
    preferences?.timezone && isValidTimeZone(preferences.timezone)
      ? preferences.timezone
      : 'UTC';
  const today = useTodayInZone(timezone);
  const query = useQuery({
    queryKey: strengthVolumeQueryKey(today),
    queryFn: fetchStrengthVolume,
  });
  useRefetchOnFocus(query.refetch);

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
  };
}
