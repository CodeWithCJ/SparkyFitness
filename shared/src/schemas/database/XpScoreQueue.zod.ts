import { z } from 'zod';

/** `public.xp_score_queue` (see the Achievements migration). */
export const xpScoreQueueSchema = z.object({
  id: z.coerce.string(),
  user_id: z.string(),
  day: z.string(),
  queued_at: z.coerce.date(),
  claimed_until: z.coerce.date().nullable(),
});

export const xpScoreQueueInitializerSchema = z.object({
  id: z.coerce.string().optional(),
  user_id: z.string(),
  day: z.string(),
  queued_at: z.coerce.date().optional(),
  claimed_until: z.coerce.date().nullable().optional(),
});

export const xpScoreQueueMutatorSchema =
  xpScoreQueueInitializerSchema.partial();

export type XpScoreQueue = z.infer<typeof xpScoreQueueSchema>;
export type XpScoreQueueInitializer = z.infer<
  typeof xpScoreQueueInitializerSchema
>;
export type XpScoreQueueMutator = z.infer<typeof xpScoreQueueMutatorSchema>;
