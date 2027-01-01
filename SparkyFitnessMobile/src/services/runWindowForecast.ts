import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  RUN_WINDOW_FORECAST_HOURS,
  weatherConditionsResponseSchema,
  type WeatherConditionsResponse,
} from '@workspace/shared';
import { z } from 'zod';
import { readLastKnownPlace } from '../hooks/useHeatConditions';
import type { RunWindowArea } from '../stores/appPreferencesStore';
import { fetchWeatherConditions } from './api/weatherApi';
import { getActiveServerConfig } from './storage';

const CACHE_KEY = '@RunWindow:forecast';
/** The forecast is hourly; an answer this young is not asked for again. */
export const RUN_WINDOW_FORECAST_MAX_AGE_MS = 60 * 60 * 1000;

const cacheSchema = z.object({
  /** Which server, place and typed area the answer is for. */
  key: z.string(),
  fetchedAt: z.number(),
  lat: z.number(),
  lon: z.number(),
  response: weatherConditionsResponseSchema,
});

export interface RunWindowForecast {
  place: { lat: number; lon: number };
  response: WeatherConditionsResponse;
}

async function readCache(key: string) {
  try {
    const parsed = cacheSchema.safeParse(
      JSON.parse((await AsyncStorage.getItem(CACHE_KEY)) ?? 'null')
    );
    if (!parsed.success || parsed.data.key !== key) return null;
    const age = Date.now() - parsed.data.fetchedAt;
    return age >= 0 && age < RUN_WINDOW_FORECAST_MAX_AGE_MS
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

/**
 * The forecast where the phone last was, else at the home area typed in,
 * kept for an hour. Null with no place to ask about. Never asks for location
 * access.
 */
export async function loadRunWindowForecast(
  area: RunWindowArea | null
): Promise<RunWindowForecast | null> {
  const server = await getActiveServerConfig();
  const key = `${server?.id ?? ''}|${area ? `${area.lat},${area.lon}` : ''}`;
  const kept = await readCache(key);
  if (kept) {
    return { place: { lat: kept.lat, lon: kept.lon }, response: kept.response };
  }
  const place = (await readLastKnownPlace()) ?? area;
  if (!place) return null;
  const { lat, lon } = place;
  const response = await fetchWeatherConditions(
    lat,
    lon,
    RUN_WINDOW_FORECAST_HOURS
  );
  // "No provider" and "no answer" are asked again: either can change at once.
  if (response.configured && response.hours.length > 0) {
    try {
      await AsyncStorage.setItem(
        CACHE_KEY,
        JSON.stringify({ key, fetchedAt: Date.now(), lat, lon, response })
      );
    } catch {
      // Kept in memory by the query anyway.
    }
  }
  return { place: { lat, lon }, response };
}
