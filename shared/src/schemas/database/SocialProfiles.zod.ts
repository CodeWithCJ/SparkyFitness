import { z } from 'zod';

/** `public.social_profiles` (see the Social migration). */
export const socialProfilesSchema = z.object({
  user_id: z.string(),
  handle: z.string(),
  display_name: z.string(),
  bio: z.string().nullable(),
  default_audience: z.string(),
  open_follow: z.boolean(),
  hide_nutrition: z.boolean(),
  accepted_rules_at: z.coerce.date(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});

export const socialProfilesInitializerSchema = z.object({
  user_id: z.string(),
  handle: z.string(),
  display_name: z.string(),
  bio: z.string().optional().nullable(),
  default_audience: z.string().optional(),
  open_follow: z.boolean().optional(),
  hide_nutrition: z.boolean().optional(),
  accepted_rules_at: z.coerce.date().optional(),
  created_at: z.coerce.date().optional(),
  updated_at: z.coerce.date().optional(),
});

export const socialProfilesMutatorSchema =
  socialProfilesInitializerSchema.partial();

export type SocialProfiles = z.infer<typeof socialProfilesSchema>;
export type SocialProfilesInitializer = z.infer<
  typeof socialProfilesInitializerSchema
>;
export type SocialProfilesMutator = z.infer<typeof socialProfilesMutatorSchema>;
