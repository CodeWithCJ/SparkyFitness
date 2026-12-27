import { z } from 'zod';

/** `public.social_follows` (see the Social migration). */
export const socialFollowsSchema = z.object({
  follower_id: z.string(),
  followee_id: z.string(),
  status: z.string(),
  created_at: z.coerce.date(),
  accepted_at: z.coerce.date().nullable(),
});

export const socialFollowsInitializerSchema = z.object({
  follower_id: z.string(),
  followee_id: z.string(),
  status: z.string().optional(),
  created_at: z.coerce.date().optional(),
  accepted_at: z.coerce.date().optional().nullable(),
});

export const socialFollowsMutatorSchema =
  socialFollowsInitializerSchema.partial();

export type SocialFollows = z.infer<typeof socialFollowsSchema>;
export type SocialFollowsInitializer = z.infer<
  typeof socialFollowsInitializerSchema
>;
export type SocialFollowsMutator = z.infer<typeof socialFollowsMutatorSchema>;
