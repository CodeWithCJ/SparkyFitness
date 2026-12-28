import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { buildPaceByZone, paceByZoneStartDay } from '@workspace/shared';
import { reportKeys } from '@/api/keys/reports';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';
import { fetchActivityWindow } from './useRunningTrends';

/** Calendar months of running shown on the card, the current one included. */
const PACE_BY_ZONE_MONTHS = 4;

/**
 * Monthly average running pace in heart rate zones 2 and 3, the same figures
 * as the mobile Cardio view. Null until the runs and the zones have loaded.
 */
export const usePaceByZone = (
  today: string,
  timezone: string,
  userId?: string,
  enabled = true
) => {
  const startDate = paceByZoneStartDay(today, PACE_BY_ZONE_MONTHS);
  const { resolved, isDefault } = useResolvedHeartRateZones(timezone);
  const { data } = useQuery({
    // Under the report keys, so a created, edited or deleted run refreshes it.
    queryKey: [...reportKeys.all, 'paceByZone', startDate, today, userId],
    queryFn: () => fetchActivityWindow(startDate, today, userId),
    // The card is only drawn in the cardio view, with zones of the user's own.
    enabled: enabled && !isDefault,
  });
  return useMemo(
    () =>
      data && !isDefault
        ? buildPaceByZone(data, resolved.floors, {
            today,
            months: PACE_BY_ZONE_MONTHS,
            zones: [2, 3],
          })
        : null,
    [data, isDefault, resolved.floors, today]
  );
};
