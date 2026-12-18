import { useCallback, useEffect, useMemo, useState } from 'react';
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
  const refresh = useCallback(async () => {
    try {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted) return;
      const last = await Location.getLastKnownPositionAsync();
      if (!last) return;
      const lat = last.coords.latitude;
      const lon = last.coords.longitude;
      // The forecast is rounded to two decimals, so only a real move counts.
      setPlace((current) =>
        current &&
        current.lat.toFixed(2) === lat.toFixed(2) &&
        current.lon.toFixed(2) === lon.toFixed(2)
          ? current
          : { lat, lon }
      );
    } catch (error) {
      addLog(`[Heat] Could not read the last known place: ${error}`, 'DEBUG');
    }
  }, []);
  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);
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
    void refetch();
  }, [refresh, refetch]);
  useRefetchOnForeground(refreshAll, enabled && place !== null);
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
