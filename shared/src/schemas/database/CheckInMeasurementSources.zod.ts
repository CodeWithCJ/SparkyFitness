import { z } from 'zod';

export const checkInMeasurementSourcesSchema = z.object({
  check_in_measurement_id: z.string(),
  user_id: z.string(),
  field: z.string(),
  source: z.string(),
  recorded_at: z.date(),
});

export type CheckInMeasurementSources = z.infer<
  typeof checkInMeasurementSourcesSchema
>;
