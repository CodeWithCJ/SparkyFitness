import { useEffect, useRef, useState } from 'react';
import * as Location from 'expo-location';
import * as LocationNext from 'expo-location/next';
import { addLog } from '../services/LogService';
import { usesFrameworkLocation } from '../services/location/deviceLocation';
import {
  acceptFix,
  haversineMeters,
  type RawFix,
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
  // The latest target, read when a fix comes in: editing the distance of a leg
  // under way keeps what was measured.
  const target = useRef(targetMeters);
  useEffect(() => {
    reached.current = onReached;
    target.current = targetMeters;
  });
  const measuring = targetMeters > 0;

  useEffect(() => {
    if (legKey == null || !measuring) return;
    let cancelled = false;
    let stop: (() => void) | null = null;
    let previous: RecordedPoint | undefined;
    let total = 0;
    let done = false;

    const take = (fix: RawFix) => {
      const point = acceptFix(previous, fix, 0, 'run');
      if (!point || cancelled) return;
      if (previous) total += haversineMeters(previous, point);
      previous = point;
      setMeasured({ key: legKey, meters: total });
      if (!done && total >= target.current) {
        done = true;
        reached.current();
      }
    };
    const fail = (error: unknown) => {
      if (cancelled) return;
      setUnavailable(true);
      void addLog(
        `[RunLegGps] Could not watch position: ${String(error)}`,
        'ERROR'
      );
    };

    /** Returns how to stop watching. */
    const watch = async (): Promise<() => void> => {
      // Phones without Google Play Services use Android's own provider, as
      // run recording does.
      if (usesFrameworkLocation()) {
        const handle = LocationNext.Location.watchPosition({
          profile: LocationNext.LocationProfile.FITNESS,
          onPosition: (position) =>
            take({
              t: position.timestamp,
              lat: position.coordinates.latitude,
              lon: position.coordinates.longitude,
              alt: position.altitude,
              hacc: position.horizontalAccuracy,
              speed: position.speed,
            }),
          onError: (error) => fail(`${error.code} ${error.message}`),
        });
        return () => handle.dispose();
      }
      const handle = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 1000,
          distanceInterval: 0,
        },
        ({ coords, timestamp }) =>
          take({
            t: timestamp,
            lat: coords.latitude,
            lon: coords.longitude,
            alt: coords.altitude,
            hacc: coords.accuracy,
            speed: coords.speed,
          })
      );
      return () => handle.remove();
    };

    const start = async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (!permission.granted) {
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      const stopWatching = await watch();
      if (cancelled) stopWatching();
      else stop = stopWatching;
    };

    start().catch(fail);
    return () => {
      cancelled = true;
      stop?.();
    };
  }, [legKey, measuring]);

  return {
    meters: measured.key === legKey ? measured.meters : 0,
    unavailable,
  };
}
