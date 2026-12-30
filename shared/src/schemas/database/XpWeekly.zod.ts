import { z } from 'zod';

/** `public.xp_weekly` (see the Achievements migration). */
export const xpWeeklySchema = z.object({
  user_id: z.string(),
  week_start: z.string(),
  quests: z.unknown(),
  active_days: z.number(),
  streak_weeks: z.number(),
  streak_passes: z.number(),
  streak_towards_pass: z.number(),
  used_pass: z.boolean(),
  rules_version: z.number(),
  updated_at: z.coerce.date(),
});

export const xpWeeklyInitializerSchema = z.object({
  user_id: z.string(),
  week_start: z.string(),
  quests: z.unknown().optional(),
  active_days: z.number().optional(),
  streak_weeks: z.number().optional(),
  streak_passes: z.number().optional(),
  streak_towards_pass: z.number().optional(),
  used_pass: z.boolean().optional(),
  rules_version: z.number(),
  updated_at: z.coerce.date().optional(),
});

export const xpWeeklyMutatorSchema = xpWeeklyInitializerSchema.partial();

export type XpWeekly = z.infer<typeof xpWeeklySchema>;
export type XpWeeklyInitializer = z.infer<typeof xpWeeklyInitializerSchema>;
export type XpWeeklyMutator = z.infer<typeof xpWeeklyMutatorSchema>;
