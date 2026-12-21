import { isValidTimeZone, todayInZone } from '@workspace/shared';
import { usePreferences } from './usePreferences';

/** Today in the account's timezone, the day the server goes by. */
export function useAccountToday(): string {
  const { preferences } = usePreferences();
  return todayInZone(
    preferences?.timezone && isValidTimeZone(preferences.timezone)
      ? preferences.timezone
      : 'UTC'
  );
}
