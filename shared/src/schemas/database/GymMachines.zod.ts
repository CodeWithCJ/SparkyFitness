import { z } from 'zod';

export const gymMachinesIdSchema = z.string();

export const gymMachinesSchema = z.object({
  id: gymMachinesIdSchema,
  user_id: z.string(),
  name: z.string(),
  label: z.string().nullable(),
  brand: z.string().nullable(),
  notes: z.string().nullable(),
  image_url: z.string().nullable(),
  plate_loaded: z.boolean(),
  base_weight_kg: z.coerce.number().nullable(),
  weight_horns: z.number(),
  weight_stack: z.unknown().nullable(),
  gym_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const gymMachinesInitializerSchema = z.object({
  id: gymMachinesIdSchema.optional(),
  user_id: z.string(),
  name: z.string(),
  label: z.string().optional().nullable(),
  brand: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
  image_url: z.string().optional().nullable(),
  plate_loaded: z.boolean().optional(),
  base_weight_kg: z.coerce.number().optional().nullable(),
  weight_horns: z.number().optional(),
  weight_stack: z.unknown().optional().nullable(),
  gym_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const gymMachinesMutatorSchema = gymMachinesInitializerSchema.partial();

export type GymMachines = z.infer<typeof gymMachinesSchema>;
export type GymMachinesInitializer = z.infer<
  typeof gymMachinesInitializerSchema
>;
export type GymMachinesMutator = z.infer<typeof gymMachinesMutatorSchema>;
