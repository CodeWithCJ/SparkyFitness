import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Location from 'expo-location';
import { useQuery } from '@tanstack/react-query';
import {
  heatPaceAdjustment,
  type HeatPaceAdjustment,
  type WeatherConditionsResponse,
} from '@workspace/shared';
import { fetchWeatherConditions } from '../services/api/weatherApi';
import { addLog } from '../services/LogService';
import { getLastKnownPosition } from '../services/location/deviceLocation';
import { weatherConditionsQueryKey } from './queryKeys';
import { useRefetchOnForeground } from './useRefetchOnForeground';

export interface HeatConditions {
  temperatureCelsius: number;
  dewPointCelsius: number;
  adjustment: HeatPaceAdjustment;
}

/** The forecast is hourly, so a reading this recent is still the current one. */
const STALE_MS = 15 * 60 * 1000;

type Place = { lat: number; lon: number };

/**
 * The phone's last known place when location access was already given. Null
 * when there is none to read (access off, or no position); undefined when the
 * read itself failed, which says nothing about the place.
 */
export async function readLastKnownPlace(): Promise<Place | null | undefined> {
  try {
    const permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const last = await getLastKnownPosition();
    return last ? { lat: last.latitude, lon: last.longitude } : null;
  } catch (error) {
    addLog(`[Heat] Could not read the last known place: ${error}`, 'DEBUG');
    return undefined;
  }
}

/** The forecast is rounded to two decimals, so only a real move counts. */
const samePlace = (a: Place, b: Place) =>
  a.lat.toFixed(2) === b.lat.toFixed(2) &&
  a.lon.toFixed(2) === b.lon.toFixed(2);

/**
 * The phone's last known place, read only when location access was already
 * given (never asks for it). Null until known, or when there is none.
 */
function useLastKnownPlace(enabled: boolean) {
  const [place, setPlace] = useState<Place | null>(null);
  // A place kept from before a disable is not today's: drop it as the flag
  // flips, so it is unknown until the fresh read lands.
  const [wasEnabled, setWasEnabled] = useState(enabled);
  if (wasEnabled !== enabled) {
    setWasEnabled(enabled);
    if (!enabled) setPlace(null);
  }
  const accept = useCallback((next: Place | null | undefined) => {
    if (next === undefined) return;
    // No place to read (access revoked): drop the old one and its forecast.
    if (next === null) {
      setPlace(null);
      return;
    }
    setPlace((current) =>
      current && samePlace(current, next) ? current : next
    );
  }, []);
  // Only the newest read counts; a disable invalidates any read in flight.
  const generation = useRef(0);
  const refresh = useCallback(() => {
    const id = ++generation.current;
    return readLastKnownPlace().then((next) => {
      if (id === generation.current) accept(next);
    });
  }, [accept]);
  useEffect(() => {
    if (!enabled) return;
    const counter = generation;
    const id = ++counter.current;
    void readLastKnownPlace().then((next) => {
      if (id === counter.current) accept(next);
    });
    return () => {
      counter.current++;
    };
  }, [enabled, accept]);
  return { place: enabled ? place : null, refresh };
}

/**
 * The current hour's heat and humidity where the phone last was, and how much
 * the shared chart slows pace for it. Null while unknown, with no place or no
 * weather provider, or when the hour lacks a temperature or a dew point.
 */
export function useHeatConditions(enabled: boolean): HeatConditions | null {
  const { place, refresh } = useLastKnownPlace(enabled);
  const query = useQuery({
    queryKey: weatherConditionsQueryKey(place?.lat ?? 0, place?.lon ?? 0),
    queryFn: (): Promise<WeatherConditionsResponse> =>
      place
        ? fetchWeatherConditions(place.lat, place.lon)
        : Promise.resolve({ configured: false }),
    enabled: enabled && place !== null,
    staleTime: STALE_MS,
    // The setup screen can stay open for hours: keep the reading current.
    refetchInterval: STALE_MS,
    retry: false,
  });
  const { refetch } = query;
  // The phone may have moved while setup stayed open: read the place again,
  // then the forecast for it.
  const refreshAll = useCallback(() => {
    void refresh();
    if (place !== null) void refetch();
  }, [refresh, refetch, place]);
  useRefetchOnForeground(refreshAll, enabled);
  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => void refresh(), STALE_MS);
    return () => clearInterval(timer);
  }, [enabled, refresh]);
  // A failed refresh keeps the last good reading; it must not keep steering Start.
  const data = query.isError ? undefined : query.data;
  const heat = useMemo((): HeatConditions | null => {
    if (!data || !data.configured) return null;
    const hour = data.hours[0];
    if (
      !hour ||
      hour.temperatureCelsius === null ||
      hour.dewPointCelsius === null
    ) {
      return null;
    }
    const adjustment = heatPaceAdjustment(
      hour.temperatureCelsius,
      hour.dewPointCelsius
    );
    if (!adjustment) return null;
    return {
      temperatureCelsius: hour.temperatureCelsius,
      dewPointCelsius: hour.dewPointCelsius,
      adjustment,
    };
  }, [data]);
  return enabled ? heat : null;
}
