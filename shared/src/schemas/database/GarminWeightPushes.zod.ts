import { z } from 'zod';

// The weigh-in last sent to Garmin Connect, one row per user per day.
export const garminWeightPushesSchema = z.object({
  user_id: z.string(),
  entry_date: z.string(),
  weight_kg: z.number(),
  body_fat_percentage: z.number().nullable(),
  pushed_at: z.coerce.date(),
});

export const garminWeightPushesInitializerSchema = garminWeightPushesSchema
  .omit({ pushed_at: true, body_fat_percentage: true })
  .extend({
    body_fat_percentage: z.number().nullable().optional(),
    pushed_at: z.coerce.date().optional(),
  });

export type GarminWeightPushes = z.infer<typeof garminWeightPushesSchema>;
export type GarminWeightPushesInitializer = z.infer<
  typeof garminWeightPushesInitializerSchema
>;
