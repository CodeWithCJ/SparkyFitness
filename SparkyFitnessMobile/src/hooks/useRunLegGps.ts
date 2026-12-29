import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { addLog } from '../services/LogService';
import {
  acceptFix,
  haversineMeters,
  type RecordedPoint,
} from '../utils/gpsRecording';

export interface RunLegGps {
  /** Metres covered in this leg so far. */
  meters: number;
  /** Location is off or was not allowed; the leg is ended by hand. */
  unavailable: boolean;
}

/**
 * Measures one run leg by GPS and calls `onReached` once it covers
 * `targetMeters`. Foreground only: the workout screen keeps the phone awake,
 * and nothing is stored, so a restarted leg counts from zero. `legKey` null
 * means no leg is being measured.
 */
export function useRunLegGps(
  legKey: string | null,
  targetMeters: number,
  onReached: () => void
): RunLegGps {
  const [measured, setMeasured] = useState({ key: '', meters: 0 });
  const [unavailable, setUnavailable] = useState(false);
  const reached = useRef(onReached);
  useEffect(() => {
    reached.current = onReached;
  });

  useEffect(() => {
    if (legKey == null || !(targetMeters > 0)) return;
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    let previous: RecordedPoint | undefined;
    let total = 0;
    let done = false;

    const start = async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (!permission.granted) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      const watching = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 1000,
          distanceInterval: 0,
        },
        ({ coords, timestamp }) => {
          const point = acceptFix(
            previous,
            {
              t: timestamp,
              lat: coords.latitude,
              lon: coords.longitude,
              alt: coords.altitude,
              hacc: coords.accuracy,
              speed: coords.speed,
            },
            0,
            'run'
          );
          if (!point || cancelled) return;
          if (previous) total += haversineMeters(previous, point);
          previous = point;
          setMeasured({ key: legKey, meters: total });
          if (!done && total >= targetMeters) {
            done = true;
            reached.current();
          }
        }
      );
      if (cancelled) watching.remove();
      else subscription = watching;
    };

    start().catch((error: unknown) => {
      if (cancelled) return;
      setUnavailable(true);
      void addLog(
        `[RunLegGps] Could not watch position: ${String(error)}`,
        'ERROR'
      );
    });
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [legKey, targetMeters]);

  return {
    meters: measured.key === legKey ? measured.meters : 0,
    unavailable,
  };
}
