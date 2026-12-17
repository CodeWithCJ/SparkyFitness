import { useQuery } from '@tanstack/react-query';
import { fetchPowerCurve } from '../services/api/exerciseStatsApi';
import { isValidTimeZone } from '@workspace/shared';
import { useTodayInZone } from './useDeviceClock';
import { usePreferences } from './usePreferences';
import { powerCurveQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/** The recent window the power curve is compared over. */
export const POWER_CURVE_DAYS = 90;

/**
 * The best average power per duration over the person's rides with power,
 * worked out on the server: the last 90 days and every ride. Refreshed on
 * focus because a ride synced elsewhere can set a new best.
 */
export function usePowerCurve(enabled = true) {
  // The server works out the recent window in the account's zone (UTC when unset).
  const { preferences } = usePreferences();
  const timezone =
    preferences?.timezone && isValidTimeZone(preferences.timezone)
      ? preferences.timezone
      : 'UTC';
  const today = useTodayInZone(timezone);
  const query = useQuery({
    queryKey: powerCurveQueryKey(today, POWER_CURVE_DAYS),
    queryFn: () => fetchPowerCurve(POWER_CURVE_DAYS),
    enabled,
  });
  useRefetchOnFocus(query.refetch, enabled);

  return {
    data: query.data,
    isLoading: query.isLoading,
    isError: query.isError,
    refetch: query.refetch,
  };
}
