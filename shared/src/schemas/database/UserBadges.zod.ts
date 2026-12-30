import { z } from 'zod';

/** `public.user_badges` (see the Achievements migration). */
export const userBadgesSchema = z.object({
  user_id: z.string(),
  badge: z.string(),
  tier: z.number(),
  source: z.enum(['live', 'event', 'early_supporter']),
  year: z.number().nullable(),
  earned_on: z.string(),
  awarded_at: z.coerce.date(),
  seen_at: z.coerce.date().nullable(),
});

export const userBadgesInitializerSchema = z.object({
  user_id: z.string(),
  badge: z.string(),
  tier: z.number().optional(),
  source: z.enum(['live', 'event', 'early_supporter']).optional(),
  year: z.number().nullable().optional(),
  earned_on: z.string(),
  awarded_at: z.coerce.date().optional(),
  seen_at: z.coerce.date().nullable().optional(),
});

export const userBadgesMutatorSchema = userBadgesInitializerSchema.partial();

export type UserBadges = z.infer<typeof userBadgesSchema>;
export type UserBadgesInitializer = z.infer<typeof userBadgesInitializerSchema>;
export type UserBadgesMutator = z.infer<typeof userBadgesMutatorSchema>;
