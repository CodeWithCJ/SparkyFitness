import { z } from 'zod';

/** `public.award_events` (see the Achievements migration). */
export const awardEventsSchema = z.object({
  id: z.string(),
  active: z.boolean(),
  title: z.string(),
  description: z.string(),
  starts: z.coerce.date(),
  ends: z.coerce.date(),
  goal: z.string(),
  target: z.number(),
  icon: z.string(),
  color: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const awardEventsInitializerSchema = z.object({
  id: z.string(),
  active: z.boolean().optional(),
  title: z.string(),
  description: z.string(),
  starts: z.coerce.date(),
  ends: z.coerce.date(),
  goal: z.string(),
  target: z.number(),
  icon: z.string(),
  color: z.string(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const awardEventsMutatorSchema = awardEventsInitializerSchema.partial();

export type AwardEvents = z.infer<typeof awardEventsSchema>;
export type AwardEventsInitializer = z.infer<
  typeof awardEventsInitializerSchema
>;
export type AwardEventsMutator = z.infer<typeof awardEventsMutatorSchema>;
