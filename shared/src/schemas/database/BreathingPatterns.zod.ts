import { z } from 'zod';

export const breathingPatternsIdSchema = z.string();

export const breathingPatternsSchema = z.object({
  id: breathingPatternsIdSchema,
  user_id: z.string(),
  name: z.string(),
  inhale: z.number(),
  hold_in: z.number(),
  exhale: z.number(),
  hold_out: z.number(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const breathingPatternsInitializerSchema = breathingPatternsSchema
  .partial({ id: true, hold_in: true, hold_out: true })
  .omit({ created_at: true, updated_at: true });

export const breathingPatternsMutatorSchema =
  breathingPatternsInitializerSchema.partial();

export type BreathingPatterns = z.infer<typeof breathingPatternsSchema>;
export type BreathingPatternsInitializer = z.infer<
  typeof breathingPatternsInitializerSchema
>;
export type BreathingPatternsMutator = z.infer<
  typeof breathingPatternsMutatorSchema
>;
