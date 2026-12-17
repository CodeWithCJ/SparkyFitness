import { z } from 'zod';

/** An exercise's saved bar or plate-loaded machine, as the API answers it. */
export const exerciseEquipmentLinkSchema = z.object({
  exercise_id: z.string(),
  bar_id: z.string().nullable(),
  gym_machine_id: z.string().nullable(),
});
export type ExerciseEquipmentLink = z.infer<typeof exerciseEquipmentLinkSchema>;

export const getExerciseEquipmentLinksResponseSchema = z.object({
  links: z.array(exerciseEquipmentLinkSchema),
});
export type GetExerciseEquipmentLinksResponse = z.infer<
  typeof getExerciseEquipmentLinksResponseSchema
>;

/**
 * Links an exercise to one of the person's bars (a plate inventory bar id) or
 * plate-loaded machines; replaces any earlier link.
 */
export const setExerciseEquipmentLinkBodySchema = z.union([
  z.strictObject({ bar_id: z.string().min(1).max(64) }),
  z.strictObject({ gym_machine_id: z.uuid() }),
]);
export type SetExerciseEquipmentLinkBody = z.infer<
  typeof setExerciseEquipmentLinkBodySchema
>;

export const exerciseEquipmentLinkParamsSchema = z.object({
  exerciseId: z.uuid(),
});
