import { z } from 'zod';

/** `public.xp_profile` (see the Achievements migration). */
export const xpProfileSchema = z.object({
  user_id: z.string(),
  started_at: z.coerce.date(),
  start_day: z.string().nullable(),
  total_xp: z.number(),
  last_seen_level: z.number(),
  badge_progress: z.unknown(),
  rescore_from: z.string().nullable(),
  rescore_reason: z.string().nullable(),
  updated_at: z.coerce.date(),
});

export const xpProfileInitializerSchema = z.object({
  user_id: z.string(),
  started_at: z.coerce.date().optional(),
  start_day: z.string().nullable().optional(),
  total_xp: z.number().optional(),
  last_seen_level: z.number().optional(),
  badge_progress: z.unknown().optional(),
  rescore_from: z.string().nullable().optional(),
  rescore_reason: z.string().nullable().optional(),
  updated_at: z.coerce.date().optional(),
});

export const xpProfileMutatorSchema = xpProfileInitializerSchema.partial();

export type XpProfile = z.infer<typeof xpProfileSchema>;
export type XpProfileInitializer = z.infer<typeof xpProfileInitializerSchema>;
export type XpProfileMutator = z.infer<typeof xpProfileMutatorSchema>;
