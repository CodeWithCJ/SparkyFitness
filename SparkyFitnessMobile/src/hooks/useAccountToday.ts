import { isValidTimeZone } from '@workspace/shared';
import { useTodayInZone } from './useDeviceClock';
import { usePreferences } from './usePreferences';

/** Today in the account's timezone, the day the server goes by. */
export function useAccountToday(): string {
  const { preferences } = usePreferences();
  return useTodayInZone(
    preferences?.timezone && isValidTimeZone(preferences.timezone)
      ? preferences.timezone
      : 'UTC'
  );
}
