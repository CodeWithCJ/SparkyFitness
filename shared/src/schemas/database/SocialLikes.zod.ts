import { z } from 'zod';

/** `public.social_likes` (see the Social migration). */
export const socialLikesSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  post_id: z.string(),
  comment_id: z.string().nullable(),
  created_at: z.coerce.date(),
});

export const socialLikesInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  post_id: z.string(),
  comment_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialLikesMutatorSchema = socialLikesInitializerSchema.partial();

export type SocialLikes = z.infer<typeof socialLikesSchema>;
export type SocialLikesInitializer = z.infer<
  typeof socialLikesInitializerSchema
>;
export type SocialLikesMutator = z.infer<typeof socialLikesMutatorSchema>;
