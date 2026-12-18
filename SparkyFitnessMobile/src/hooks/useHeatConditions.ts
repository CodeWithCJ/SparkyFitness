import { useEffect, useMemo, useState } from 'react';
import * as Location from 'expo-location';
import { useQuery } from '@tanstack/react-query';
import {
  heatPaceAdjustment,
  type HeatPaceAdjustment,
  type WeatherConditionsResponse,
} from '@workspace/shared';
import { fetchWeatherConditions } from '../services/api/weatherApi';
import { addLog } from '../services/LogService';
import { weatherConditionsQueryKey } from './queryKeys';
import { useRefetchOnForeground } from './useRefetchOnForeground';

export interface HeatConditions {
  temperatureCelsius: number;
  dewPointCelsius: number;
  adjustment: HeatPaceAdjustment;
}

/** The forecast is hourly, so a reading this recent is still the current one. */
const STALE_MS = 15 * 60 * 1000;

/**
 * The phone's last known place, read only when location access was already
 * given (never asks for it). Null until known, or when there is none.
 */
function useLastKnownPlace(enabled: boolean) {
  const [place, setPlace] = useState<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void (async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) return;
      const last = await Location.getLastKnownPositionAsync();
      if (!last || !active) return;
      setPlace({ lat: last.coords.latitude, lon: last.coords.longitude });
    })().catch((error: unknown) => {
      addLog(`[Heat] Could not read the last known place: ${error}`, 'DEBUG');
    });
    return () => {
      active = false;
    };
  }, [enabled]);
  return enabled ? place : null;
}

/**
 * The current hour's heat and humidity where the phone last was, and how much
 * the shared chart slows pace for it. Null while unknown, with no place or no
 * weather provider, or when the hour lacks a temperature or a dew point.
 */
export function useHeatConditions(enabled: boolean): HeatConditions | null {
  const place = useLastKnownPlace(enabled);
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
  useRefetchOnForeground(query.refetch, enabled && place !== null);
  const data = query.data;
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
