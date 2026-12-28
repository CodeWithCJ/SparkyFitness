import { z } from 'zod';

export const measurementSourcesSeenSchema = z.object({
  user_id: z.string(),
  source: z.string(),
});

export type MeasurementSourcesSeen = z.infer<
  typeof measurementSourcesSeenSchema
>;
