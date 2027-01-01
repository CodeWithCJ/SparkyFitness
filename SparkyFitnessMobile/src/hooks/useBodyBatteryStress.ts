import { useQuery } from '@tanstack/react-query';
import {
  buildBodyBatteryStressDay,
  dayToUtcRange,
  isValidTimeZone,
} from '@workspace/shared';
import { useMemo } from 'react';

import { fetchBodyBatteryStress } from '../services/api/healthSamplesApi';
import { useDailySummary } from './useDailySummary';
import { useDeviceTimezone } from './useDeviceClock';
import { usePreferences } from './usePreferences';
import { bodyBatteryStressQueryKey } from './queryKeys';
import { useRefetchOnFocus } from './useRefetchOnFocus';

/**
 * One day's Body Battery and stress from the watch, or null when no device sent
 * either. The server files readings by day in the profile time zone, so the
 * day's edges and `timeZone` for its clock labels are that zone's.
 */
export function useBodyBatteryStress(date: string, enabled = true) {
  const { preferences } = usePreferences({ enabled });
  const profileZone = preferences?.timezone;
  // Read through the clock hook, so a changed device zone moves the day.
  const deviceZone = useDeviceTimezone();
  const timeZone =
    profileZone && isValidTimeZone(profileZone) ? profileZone : deviceZone;
  const { data, refetch } = useQuery({
    queryKey: bodyBatteryStressQueryKey(date),
    queryFn: () => fetchBodyBatteryStress(date),
    enabled,
  });
  useRefetchOnFocus(refetch, enabled);
  const { summary } = useDailySummary({ date, enabled });
  const sessions = summary?.exerciseEntries;

  const day = useMemo(() => {
    if (!data) return null;
    const { start, end } = dayToUtcRange(date, timeZone);
    return buildBodyBatteryStressDay(
      { ...data, sessions },
      {
        day: date,
        timeZone,
        startMs: start.getTime(),
        endMs: end.getTime(),
      }
    );
  }, [data, sessions, date, timeZone]);

  return { day, timeZone };
}
