import { z } from 'zod';

/** `public.xp_daily` (see the Achievements migration). */
export const xpDailySchema = z.object({
  user_id: z.string(),
  day: z.string(),
  xp: z.number(),
  quest_xp: z.number(),
  detail: z.unknown(),
  facts: z.unknown(),
  rules_version: z.number(),
  updated_at: z.coerce.date(),
});

export const xpDailyInitializerSchema = z.object({
  user_id: z.string(),
  day: z.string(),
  xp: z.number().optional(),
  quest_xp: z.number().optional(),
  detail: z.unknown().optional(),
  facts: z.unknown().optional(),
  rules_version: z.number(),
  updated_at: z.coerce.date().optional(),
});

export const xpDailyMutatorSchema = xpDailyInitializerSchema.partial();

export type XpDaily = z.infer<typeof xpDailySchema>;
export type XpDailyInitializer = z.infer<typeof xpDailyInitializerSchema>;
export type XpDailyMutator = z.infer<typeof xpDailyMutatorSchema>;
