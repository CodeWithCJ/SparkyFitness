import { z } from 'zod';

/** `public.social_comments` (see the Social migration). */
export const socialCommentsSchema = z.object({
  id: z.string(),
  post_id: z.string(),
  user_id: z.string(),
  parent_id: z.string().nullable(),
  client_id: z.string().nullable(),
  body: z.string(),
  edited_at: z.coerce.date().nullable(),
  hidden_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
});

export const socialCommentsInitializerSchema = z.object({
  id: z.string().optional(),
  post_id: z.string(),
  user_id: z.string(),
  parent_id: z.string().optional().nullable(),
  client_id: z.string().optional().nullable(),
  body: z.string().optional(),
  edited_at: z.coerce.date().optional().nullable(),
  hidden_at: z.coerce.date().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialCommentsMutatorSchema =
  socialCommentsInitializerSchema.partial();

export type SocialComments = z.infer<typeof socialCommentsSchema>;
export type SocialCommentsInitializer = z.infer<
  typeof socialCommentsInitializerSchema
>;
export type SocialCommentsMutator = z.infer<typeof socialCommentsMutatorSchema>;
