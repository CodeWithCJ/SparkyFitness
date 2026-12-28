import { z } from 'zod';

/** Query of GET /api/v2/weather/conditions: a place, in decimal degrees. */
export const weatherConditionsQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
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
});
export type WeatherConditionsHour = z.infer<typeof weatherConditionsHourSchema>;

/**
 * Response of GET /api/v2/weather/conditions. `configured: false` when the
 * person has no weather provider (nothing was looked up); otherwise the
 * current hour first and up to the next 12 hours, or `hours: []` when the
 * provider could not answer.
 */
export const weatherConditionsResponseSchema = z.discriminatedUnion(
  'configured',
  [
    z.object({ configured: z.literal(false) }),
    z.object({
      configured: z.literal(true),
      hours: z.array(weatherConditionsHourSchema).max(13),
    }),
  ]
);
export type WeatherConditionsResponse = z.infer<
  typeof weatherConditionsResponseSchema
>;
