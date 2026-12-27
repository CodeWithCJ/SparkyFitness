import { z } from 'zod';

// How much water this app has added to Garmin Connect's hydration total, one
// row per user per day.
export const garminWaterPushesSchema = z.object({
  user_id: z.string(),
  entry_date: z.string(),
  water_ml: z.number(),
  pushed_at: z.coerce.date(),
});

export const garminWaterPushesInitializerSchema = garminWaterPushesSchema
  .omit({ pushed_at: true })
  .extend({ pushed_at: z.coerce.date().optional() });

export type GarminWaterPushes = z.infer<typeof garminWaterPushesSchema>;
export type GarminWaterPushesInitializer = z.infer<
  typeof garminWaterPushesInitializerSchema
>;
