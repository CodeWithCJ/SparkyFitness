import { useMemo } from 'react';
import { zone2TargetBand, type HeartRateBand } from '@workspace/shared';
import { useHeartRateZones } from './useHeartRateZones';

/**
 * The person's Zone 2 heart-rate range, from their own zones (a maximum or
 * resting rate they set, the zone method they chose). Null until zones are
 * known, and for percent-of-maximum zones built on the fixed fallback maximum.
 */
export function useZone2HeartRateBand(enabled = true): HeartRateBand | null {
  const { zones } = useHeartRateZones(enabled);
  const resolved = zones?.resolved;
  return useMemo(() => {
    if (!resolved) return null;
    return zone2TargetBand({
      maxHrSource: resolved.max_hr_source,
      effectiveMethod: resolved.effective_method,
      maxHr: resolved.max_hr,
      zones: resolved.zones.map((zone) => ({
        zone: zone.zone,
        lowerBpm: zone.lower_bpm,
        upperBpm: zone.upper_bpm,
      })),
    });
  }, [resolved]);
}
