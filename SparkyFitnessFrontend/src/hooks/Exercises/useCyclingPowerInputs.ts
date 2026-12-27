import { useQuery } from '@tanstack/react-query';
import {
  CYCLING_FTP_ESTIMATE_DAYS,
  estimateCyclingFtp,
  todayInZone,
} from '@workspace/shared';
import { dailyProgressKeys } from '@/api/keys/diary';
import { reportKeys } from '@/api/keys/reports';
import { getPowerCurve } from '@/api/Reports/exerciseStatsService';
import { getWeightOnOrBefore } from '@/api/CheckIn/checkInService';
import { usePreferences } from '@/contexts/PreferencesContext';

/** The threshold power estimate from the last 90 days of rides. */
export const useCyclingFtpEstimate = () => {
  const { timezone } = usePreferences();
  const { data } = useQuery({
    queryKey: [...reportKeys.all, 'powerCurve', todayInZone(timezone)],
    queryFn: () => getPowerCurve(CYCLING_FTP_ESTIMATE_DAYS),
  });
  return estimateCyclingFtp(data);
};

/** The last weight (kg) on or before a day; null when there is none. */
export const useWeightOnDay = (day: string) => {
  const { data } = useQuery({
    queryKey: [
      ...dailyProgressKeys.measurements.mostRecent('weight'),
      'onOrBefore',
      day,
    ],
    queryFn: () => getWeightOnOrBefore(day),
    enabled: !!day,
  });
  return data ?? null;
};
