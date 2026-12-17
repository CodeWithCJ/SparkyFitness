import { z } from 'zod';

/**
 * The bar or plate-loaded machine a person uses for an exercise, for the
 * plate calculator. One row per person and exercise; exactly one of
 * `bar_id` (a `plate_bars` id) and `gym_machine_id` is set.
 */
export const exerciseEquipmentLinksSchema = z.object({
  user_id: z.string(),
  exercise_id: z.string(),
  bar_id: z.string().nullable(),
  gym_machine_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const exerciseEquipmentLinksInitializerSchema = z.object({
  user_id: z.string(),
  exercise_id: z.string(),
  bar_id: z.string().optional().nullable(),
  gym_machine_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const exerciseEquipmentLinksMutatorSchema =
  exerciseEquipmentLinksInitializerSchema.partial();

export type ExerciseEquipmentLinks = z.infer<
  typeof exerciseEquipmentLinksSchema
>;
export type ExerciseEquipmentLinksInitializer = z.infer<
  typeof exerciseEquipmentLinksInitializerSchema
>;
export type ExerciseEquipmentLinksMutator = z.infer<
  typeof exerciseEquipmentLinksMutatorSchema
>;
