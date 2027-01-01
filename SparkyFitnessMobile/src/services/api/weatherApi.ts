import {
  weatherConditionsResponseSchema,
  type WeatherConditionsResponse,
} from '@workspace/shared';
import { apiFetch } from './apiClient';
import { ApiError } from './errors';

const SERVICE = 'Weather API';

/**
 * The weather now and for the next 12 hours at a place, through the person's
 * weather provider. A server from before this route (404) reads as no
 * provider, so the app shows nothing.
 */
export const fetchWeatherConditions = async (
  lat: number,
  lon: number,
  /** Hours ahead; also asks for wind and rain. Older servers ignore it. */
  hours?: number
): Promise<WeatherConditionsResponse> => {
  const search = new URLSearchParams({
    lat: lat.toFixed(2),
    lon: lon.toFixed(2),
    ...(hours === undefined ? {} : { hours: String(hours) }),
  }).toString();
  try {
    const body = await apiFetch<unknown>({
      endpoint: `/api/v2/weather/conditions?${search}`,
      serviceName: SERVICE,
      operation: 'fetch weather conditions',
    });
    return weatherConditionsResponseSchema.parse(body);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 404) {
      return { configured: false };
    }
    throw error;
  }
};
