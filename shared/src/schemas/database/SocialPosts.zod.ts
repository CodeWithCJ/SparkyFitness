import { z } from 'zod';

/** `public.social_posts` (see the Social migration). */
export const socialPostsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  client_id: z.string().nullable(),
  audience: z.string(),
  body: z.string(),
  place_name: z.string().nullable(),
  place_latitude: z.number().nullable(),
  place_longitude: z.number().nullable(),
  is_repost: z.boolean(),
  repost_of: z.string().nullable(),
  edited_at: z.coerce.date().nullable(),
  hidden_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
});

export const socialPostsInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  client_id: z.string().optional().nullable(),
  audience: z.string(),
  body: z.string().optional(),
  place_name: z.string().optional().nullable(),
  place_latitude: z.number().optional().nullable(),
  place_longitude: z.number().optional().nullable(),
  is_repost: z.boolean().optional(),
  repost_of: z.string().optional().nullable(),
  edited_at: z.coerce.date().optional().nullable(),
  hidden_at: z.coerce.date().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialPostsMutatorSchema = socialPostsInitializerSchema.partial();

export type SocialPosts = z.infer<typeof socialPostsSchema>;
export type SocialPostsInitializer = z.infer<
  typeof socialPostsInitializerSchema
>;
export type SocialPostsMutator = z.infer<typeof socialPostsMutatorSchema>;
