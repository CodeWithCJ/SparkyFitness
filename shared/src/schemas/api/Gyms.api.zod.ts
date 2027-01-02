import { z } from 'zod';
import { GYM_EQUIPMENT, GYM_FEATURES } from '../../utils/gymFit.ts';

/** `/api/v2/gyms`: the places a person trains and what each one has. */

// Column size in gyms.
export const GYM_NAME_MAX = 80;
export const GYM_MAX_DUMBBELL_KG = 500;
export const GYMS_PER_USER_MAX = 30;

const nameSchema = z.string().trim().min(1).max(GYM_NAME_MAX);
const equipmentSchema = z
  .array(z.enum(GYM_EQUIPMENT))
  .transform((items) => [...new Set(items)]);
const featuresSchema = z
  .array(z.enum(GYM_FEATURES))
  .transform((items) => [...new Set(items)]);
const maxDumbbellSchema = z
  .number()
  .positive()
  .max(GYM_MAX_DUMBBELL_KG)
  .nullable();

export const createGymBodySchema = z
  .object({
    name: nameSchema,
    equipment: equipmentSchema.default([]),
    features: featuresSchema.default([]),
    max_dumbbell_kg: maxDumbbellSchema.optional(),
    /** The first gym is the default whatever this says. */
    is_default: z.boolean().optional(),
  })
  .strict();
export type CreateGymBody = z.input<typeof createGymBodySchema>;

export const updateGymBodySchema = z
  .object({
    name: nameSchema.optional(),
    equipment: equipmentSchema.optional(),
    features: featuresSchema.optional(),
    max_dumbbell_kg: maxDumbbellSchema.optional(),
    /** Only `true`: the default moves by choosing another gym. */
    is_default: z.literal(true).optional(),
  })
  .strict();
export type UpdateGymBody = z.input<typeof updateGymBodySchema>;

export const gymResponseSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  equipment: z.array(z.string()),
  features: z.array(z.string()),
  max_dumbbell_kg: z.number().nullable(),
  is_default: z.boolean(),
  sort_order: z.number().int(),
  created_at: z.string(),
  updated_at: z.string(),
});
export type GymResponse = z.infer<typeof gymResponseSchema>;

export const gymListResponseSchema = z.array(gymResponseSchema);
export type GymListResponse = z.infer<typeof gymListResponseSchema>;
