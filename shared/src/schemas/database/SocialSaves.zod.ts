import { z } from 'zod';

/** `public.social_saves` (see the Social migration). */
export const socialSavesSchema = z.object({
  user_id: z.string(),
  post_id: z.string(),
  created_at: z.coerce.date(),
});

export const socialSavesInitializerSchema = z.object({
  user_id: z.string(),
  post_id: z.string(),
  created_at: z.coerce.date().optional(),
});

export const socialSavesMutatorSchema = socialSavesInitializerSchema.partial();

export type SocialSaves = z.infer<typeof socialSavesSchema>;
export type SocialSavesInitializer = z.infer<
  typeof socialSavesInitializerSchema
>;
export type SocialSavesMutator = z.infer<typeof socialSavesMutatorSchema>;
