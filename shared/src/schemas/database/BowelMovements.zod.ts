import { z } from 'zod';

export const bowelMovementsIdSchema = z.string();

export const bowelMovementsSchema = z.object({
  id: bowelMovementsIdSchema,
  user_id: z.string(),
  entry_date: z.string(),
  occurred_at: z.coerce.date(),
  bristol_type: z.number().nullable(),
  amount: z.string().nullable(),
  colour: z.string().nullable(),
  urgency: z.number().nullable(),
  pain: z.number().nullable(),
  straining: z.number(),
  incomplete: z.boolean(),
  blood: z.boolean(),
  mucus: z.boolean(),
  duration_seconds: z.number().nullable(),
  notes: z.string().nullable(),
  client_id: z.string().nullable(),
  source_symptom_entry_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const bowelMovementsInitializerSchema = z.object({
  id: bowelMovementsIdSchema.optional(),
  user_id: z.string(),
  entry_date: z.string(),
  occurred_at: z.coerce.date().optional(),
  bristol_type: z.number().optional().nullable(),
  amount: z.string().optional().nullable(),
  colour: z.string().optional().nullable(),
  urgency: z.number().optional().nullable(),
  pain: z.number().optional().nullable(),
  straining: z.number().optional(),
  incomplete: z.boolean().optional(),
  blood: z.boolean().optional(),
  mucus: z.boolean().optional(),
  duration_seconds: z.number().optional().nullable(),
  notes: z.string().optional().nullable(),
  client_id: z.string().optional().nullable(),
  source_symptom_entry_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const bowelMovementsMutatorSchema =
  bowelMovementsInitializerSchema.partial();

export type BowelMovements = z.infer<typeof bowelMovementsSchema>;
export type BowelMovementsInitializer = z.infer<
  typeof bowelMovementsInitializerSchema
>;
export type BowelMovementsMutator = z.infer<typeof bowelMovementsMutatorSchema>;
