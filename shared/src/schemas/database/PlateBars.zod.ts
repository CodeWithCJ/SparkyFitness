import { z } from 'zod';

/**
 * One bar of a person's plate inventory. `id` is the inventory's own bar id
 * (`preset-<kind>` for the standard bars, otherwise made by the app), unique
 * per person, so the key is (user_id, id).
 */
export const plateBarsSchema = z.object({
  user_id: z.string(),
  id: z.string(),
  name: z.string().nullable(),
  kind: z.enum(['barbell', 'womens', 'ez', 'trap', 'other']),
  weight: z.coerce.number(),
  position: z.number(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const plateBarsInitializerSchema = z.object({
  user_id: z.string(),
  id: z.string(),
  name: z.string().optional().nullable(),
  kind: z.enum(['barbell', 'womens', 'ez', 'trap', 'other']),
  weight: z.coerce.number(),
  position: z.number().optional().default(0),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const plateBarsMutatorSchema = plateBarsInitializerSchema.partial();

export type PlateBars = z.infer<typeof plateBarsSchema>;
export type PlateBarsInitializer = z.infer<typeof plateBarsInitializerSchema>;
export type PlateBarsMutator = z.infer<typeof plateBarsMutatorSchema>;
