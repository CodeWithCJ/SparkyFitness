import { z } from 'zod';

export const labMarkerAliasesIdSchema = z.string();

export const labMarkerAliasesSchema = z.object({
  id: labMarkerAliasesIdSchema,
  user_id: z.string(),
  alias_name: z.string().nullable(),
  alias_marker_key: z.string().nullable(),
  marker_key: z.string().nullable(),
  custom_marker_id: z.string().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
  created_by_user_id: z.string().nullable(),
  updated_by_user_id: z.string().nullable(),
});

export const labMarkerAliasesInitializerSchema = z.object({
  id: labMarkerAliasesIdSchema.optional(),
  user_id: z.string(),
  alias_name: z.string().optional().nullable(),
  alias_marker_key: z.string().optional().nullable(),
  marker_key: z.string().optional().nullable(),
  custom_marker_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
  created_by_user_id: z.string().optional().nullable(),
  updated_by_user_id: z.string().optional().nullable(),
});

export const labMarkerAliasesMutatorSchema =
  labMarkerAliasesInitializerSchema.partial();

export type LabMarkerAliases = z.infer<typeof labMarkerAliasesSchema>;
export type LabMarkerAliasesInitializer = z.infer<
  typeof labMarkerAliasesInitializerSchema
>;
export type LabMarkerAliasesMutator = z.infer<
  typeof labMarkerAliasesMutatorSchema
>;
