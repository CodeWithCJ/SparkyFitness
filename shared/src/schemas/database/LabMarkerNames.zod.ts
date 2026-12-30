import { z } from 'zod';

export const labMarkerNamesIdSchema = z.string();

export const labMarkerNamesSchema = z.object({
  id: labMarkerNamesIdSchema,
  user_id: z.string(),
  marker_key: z.string(),
  display_name: z.string(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const labMarkerNamesInitializerSchema = z.object({
  id: labMarkerNamesIdSchema.optional(),
  user_id: z.string(),
  marker_key: z.string(),
  display_name: z.string(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const labMarkerNamesMutatorSchema =
  labMarkerNamesInitializerSchema.partial();

export type LabMarkerNames = z.infer<typeof labMarkerNamesSchema>;
export type LabMarkerNamesInitializer = z.infer<
  typeof labMarkerNamesInitializerSchema
>;
export type LabMarkerNamesMutator = z.infer<typeof labMarkerNamesMutatorSchema>;
