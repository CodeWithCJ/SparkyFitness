import { z } from 'zod';

/** `public.social_blocks` (see the Social migration). */
export const socialBlocksSchema = z.object({
  user_id: z.string(),
  target_id: z.string(),
  kind: z.string(),
  created_at: z.coerce.date(),
});

export const socialBlocksInitializerSchema = z.object({
  user_id: z.string(),
  target_id: z.string(),
  kind: z.string(),
  created_at: z.coerce.date().optional(),
});

export const socialBlocksMutatorSchema =
  socialBlocksInitializerSchema.partial();

export type SocialBlocks = z.infer<typeof socialBlocksSchema>;
export type SocialBlocksInitializer = z.infer<
  typeof socialBlocksInitializerSchema
>;
export type SocialBlocksMutator = z.infer<typeof socialBlocksMutatorSchema>;
