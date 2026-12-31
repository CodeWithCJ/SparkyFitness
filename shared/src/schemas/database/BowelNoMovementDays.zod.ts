import { z } from 'zod';

export const bowelNoMovementDaysIdSchema = z.string();

export const bowelNoMovementDaysSchema = z.object({
  id: bowelNoMovementDaysIdSchema,
  user_id: z.string(),
  entry_date: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const bowelNoMovementDaysInitializerSchema = z.object({
  id: bowelNoMovementDaysIdSchema.optional(),
  user_id: z.string(),
  entry_date: z.string(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const bowelNoMovementDaysMutatorSchema =
  bowelNoMovementDaysInitializerSchema.partial();

export type BowelNoMovementDays = z.infer<typeof bowelNoMovementDaysSchema>;
export type BowelNoMovementDaysInitializer = z.infer<
  typeof bowelNoMovementDaysInitializerSchema
>;
export type BowelNoMovementDaysMutator = z.infer<
  typeof bowelNoMovementDaysMutatorSchema
>;
