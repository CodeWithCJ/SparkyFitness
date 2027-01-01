import { z } from 'zod';

/** Which part of a recorded activity is kept. Both ends are instants. */
export const trimActivityRequestSchema = z
  .object({
    keep_from: z.string().datetime({ offset: true }),
    keep_to: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine((body) => Date.parse(body.keep_to) > Date.parse(body.keep_from), {
    message: 'keep_to must be after keep_from',
    path: ['keep_to'],
  });
export type TrimActivityRequest = z.infer<typeof trimActivityRequestSchema>;

export const trimTrackPointSchema = z.object({
  t: z.string(),
  lat: z.number().optional(),
  lon: z.number().optional(),
  dist: z.number().optional(),
  speed: z.number().optional(),
});

export const activityTrimStateResponseSchema = z.object({
  /** False for a run with only totals: there is nothing to cut. */
  can_trim: z.boolean(),
  trimmed: z.boolean(),
  keep_from: z.string().nullable(),
  keep_to: z.string().nullable(),
  /** The whole recording, also when a trim is applied. */
  points: z.array(trimTrackPointSchema),
  /** The recorded totals, before any trim. */
  distance_km: z.number().nullable(),
  duration_minutes: z.number().nullable(),
  suggestion: z
    .object({ at: z.string(), reason: z.enum(['too_fast', 'stopped']) })
    .nullable(),
});
export type ActivityTrimState = z.infer<typeof activityTrimStateResponseSchema>;
