import { z } from 'zod';

/** The furthest ahead a request may ask for. */
export const WEATHER_CONDITIONS_MAX_HOURS_AHEAD = 36;

/** Query of GET /api/v2/weather/conditions: a place, in decimal degrees. */
export const weatherConditionsQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  /**
   * How many hours after the current one to return. Asking also adds the
   * wind, rain chance and weather code to each hour.
   */
  hours: z.coerce
    .number()
    .int()
    .min(1)
    .max(WEATHER_CONDITIONS_MAX_HOURS_AHEAD)
    .optional(),
});
export type WeatherConditionsQuery = z.infer<
  typeof weatherConditionsQuerySchema
>;

/** One forecast hour; any value the provider did not give is null. */
export const weatherConditionsHourSchema = z.object({
  /** ISO instant the hour starts (UTC). */
  time: z.string(),
  temperatureCelsius: z.number().nullable(),
  /** From the provider, else worked out from temperature and humidity. */
  dewPointCelsius: z.number().nullable(),
  humidityPercent: z.number().nullable(),
  // Only when `hours` was asked for. Null when the provider did not say; an
  // older server leaves all three out.
  windSpeedMps: z.number().nullable().optional(),
  /** Chance of rain or snow, 0 to 100. */
  precipitationProbability: z.number().nullable().optional(),
  /** WMO weather interpretation code. */
  weatherCode: z.number().nullable().optional(),
});
export type WeatherConditionsHour = z.infer<typeof weatherConditionsHourSchema>;

/**
 * Response of GET /api/v2/weather/conditions. `configured: false` when the
 * person has no weather provider (nothing was looked up); otherwise the
 * current hour first and up to the next 12 hours (or as many as were asked
 * for), or `hours: []` when the provider could not answer.
 */
export const weatherConditionsResponseSchema = z.discriminatedUnion(
  'configured',
  [
    z.object({ configured: z.literal(false) }),
    z.object({
      configured: z.literal(true),
      hours: z
        .array(weatherConditionsHourSchema)
        .max(WEATHER_CONDITIONS_MAX_HOURS_AHEAD + 1),
    }),
  ]
);
export type WeatherConditionsResponse = z.infer<
  typeof weatherConditionsResponseSchema
>;
