import {
  checkInMeasurementsMutatorSchema,
  checkInMeasurementsSchema,
} from '../database/CheckInMeasurements.zod.ts';
import { z } from 'zod';

export const checkInMeasurementsResponseSchema = checkInMeasurementsSchema
  .extend({
    entry_date: z.string(),
    updated_at: z.string(),
    // Widen from base schema's .nullable() to .nullish() — the server
    // should always return these, but defensive against any code path
    // that omits a column entirely.
    weight: z.number().nullish(),
    neck: z.number().nullish(),
    waist: z.number().nullish(),
    hips: z.number().nullish(),
    steps: z.number().nullish(),
    height: z.number().nullish(),
    body_fat_percentage: z.number().nullish(),
    muscle_mass_kg: z.number().nullish(),
    bone_mass_kg: z.number().nullish(),
    body_water_percentage: z.number().nullish(),
    body_water_mass_kg: z.number().nullish(),
    bmr: z.number().nullish(),
    // Whole beats per minute, matching the column's CHECK (25 to 250)
    resting_heart_rate: z.number().int().min(25).max(250).nullish(),
    // The source of each value, by column name. A column left out, or null for
    // the whole row, means the source is unknown.
    sources: z.record(z.string(), z.string()).nullish(),
  })
  .omit({
    created_at: true,
  });

export const recentCheckInMeasurementsSchema = z.object({
  weight: z.number().nullish(),
  neck: z.number().nullish(),
  waist: z.number().nullish(),
  hips: z.number().nullish(),
  steps: z.number().nullish(),
  height: z.number().nullish(),
  body_fat_percentage: z.number().nullish(),
  muscle_mass_kg: z.number().nullish(),
  bone_mass_kg: z.number().nullish(),
  body_water_percentage: z.number().nullish(),
  bmr: z.number().nullish(),
  resting_heart_rate: z.number().nullish(),
});

export const updateCheckInMeasurementsRequestSchema =
  checkInMeasurementsMutatorSchema
    .extend({
      entry_date: z.string(),
    })
    .omit({
      body_water_mass_kg: true,
      created_at: true,
      updated_at: true,
    });

/** `GET /measurements/first-measurement-day`: the earliest day with a check-in or custom measurement. */
export const firstMeasurementDayResponseSchema = z.object({
  day: z.string().nullable(),
});

export type FirstMeasurementDayResponse = z.infer<
  typeof firstMeasurementDayResponseSchema
>;
export type RecentCheckInMeasurementsResponse = z.infer<
  typeof recentCheckInMeasurementsSchema
>;
export type CheckInMeasurementsResponse = z.infer<
  typeof checkInMeasurementsResponseSchema
>;
export type UpdateCheckInMeasurementsRequest = z.infer<
  typeof updateCheckInMeasurementsRequestSchema
>;
