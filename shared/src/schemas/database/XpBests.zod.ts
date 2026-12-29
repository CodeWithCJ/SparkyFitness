import { z } from 'zod';

/** `public.xp_bests` (see the Achievements migration). */
export const xpBestsSchema = z.object({
  user_id: z.string(),
  kind: z.enum(['lift', 'distance', 'pace']),
  item_key: z.string(),
  day: z.string(),
  value: z.number(),
  attempts: z.number(),
  name: z.string().nullable(),
});

export const xpBestsInitializerSchema = z.object({
  user_id: z.string(),
  kind: z.enum(['lift', 'distance', 'pace']),
  item_key: z.string(),
  day: z.string(),
  value: z.number(),
  attempts: z.number(),
  name: z.string().nullable().optional(),
});

export const xpBestsMutatorSchema = xpBestsInitializerSchema.partial();

export type XpBests = z.infer<typeof xpBestsSchema>;
export type XpBestsInitializer = z.infer<typeof xpBestsInitializerSchema>;
export type XpBestsMutator = z.infer<typeof xpBestsMutatorSchema>;
