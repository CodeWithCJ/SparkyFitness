import { z } from 'zod';

export const injuryCheckinsIdSchema = z.string();

export const injuryCheckinsSchema = z.object({
  id: injuryCheckinsIdSchema,
  user_id: z.string(),
  injury_id: z.string(),
  moment: z.string(),
  pain: z.number(),
  entry_date: z.coerce.date(),
  checked_at: z.coerce.date(),
  exercise_entry_id: z.string().nullable(),
});

export const injuryCheckinsInitializerSchema = injuryCheckinsSchema.partial({
  id: true,
  checked_at: true,
  exercise_entry_id: true,
});

export const injuryCheckinsMutatorSchema = injuryCheckinsSchema.partial();

export type InjuryCheckinsId = z.infer<typeof injuryCheckinsIdSchema>;
export type InjuryCheckins = z.infer<typeof injuryCheckinsSchema>;
export type InjuryCheckinsInitializer = z.infer<
  typeof injuryCheckinsInitializerSchema
>;
export type InjuryCheckinsMutator = z.infer<typeof injuryCheckinsMutatorSchema>;
