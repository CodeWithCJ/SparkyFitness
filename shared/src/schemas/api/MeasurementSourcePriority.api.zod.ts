import { z } from 'zod';
import { isUserOriginatedSource } from '../../constants/exercise.ts';
import { measurementSourceKey } from '../../utils/measurementSourcePriority.ts';

/** Far above the number of sources one person connects; bounds the stored list. */
export const MAX_MEASUREMENT_SOURCES = 50;

export const MAX_MEASUREMENT_SOURCE_LENGTH = 100;

/** `PUT /user-preferences/measurement-source-priority`. An empty list turns ranking off. */
export const updateMeasurementSourcePrioritySchema = z
  .object({
    source_priority: z
      .array(z.string().trim().min(1).max(MAX_MEASUREMENT_SOURCE_LENGTH))
      .max(MAX_MEASUREMENT_SOURCES)
      .refine(
        (sources) =>
          new Set(sources.map(measurementSourceKey)).size === sources.length,
        { message: 'A source can be listed only once.' }
      )
      .refine((sources) => !sources.some(isUserOriginatedSource), {
        message: 'Manual entries always come first and are not ranked.',
      }),
  })
  .strict();

export const measurementSourcePriorityResponseSchema = z.object({
  /** Highest first; empty while the last write wins. */
  source_priority: z.array(z.string()),
  /** Synced sources that have sent a body measurement or daily Active Calories, kept or not. */
  available_sources: z.array(z.string()),
});

export type UpdateMeasurementSourcePriorityBody = z.infer<
  typeof updateMeasurementSourcePrioritySchema
>;
export type MeasurementSourcePriorityResponse = z.infer<
  typeof measurementSourcePriorityResponseSchema
>;
