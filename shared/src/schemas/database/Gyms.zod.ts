import { z } from 'zod';

export const gymsIdSchema = z.string();

export const gymsSchema = z.object({
  id: gymsIdSchema,
  user_id: z.string(),
  name: z.string(),
  equipment: z.array(z.string()),
  features: z.array(z.string()),
  max_dumbbell_kg: z.coerce.number().nullable(),
  is_default: z.boolean(),
  sort_order: z.number().int(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const gymsInitializerSchema = gymsSchema.partial().extend({
  user_id: z.string(),
  name: z.string(),
});

export const gymsMutatorSchema = gymsInitializerSchema.partial();

export type Gyms = z.infer<typeof gymsSchema>;
export type GymsInitializer = z.infer<typeof gymsInitializerSchema>;
export type GymsMutator = z.infer<typeof gymsMutatorSchema>;
