import { z } from 'zod';

/** `public.social_notifications` (see the Social migration). */
export const socialNotificationsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  actor_id: z.string(),
  type: z.string(),
  post_id: z.string().nullable(),
  comment_id: z.string().nullable(),
  read_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
});

export const socialNotificationsInitializerSchema = z.object({
  id: z.string().optional(),
  user_id: z.string(),
  actor_id: z.string(),
  type: z.string(),
  post_id: z.string().optional().nullable(),
  comment_id: z.string().optional().nullable(),
  read_at: z.coerce.date().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialNotificationsMutatorSchema =
  socialNotificationsInitializerSchema.partial();

export type SocialNotifications = z.infer<typeof socialNotificationsSchema>;
export type SocialNotificationsInitializer = z.infer<
  typeof socialNotificationsInitializerSchema
>;
export type SocialNotificationsMutator = z.infer<
  typeof socialNotificationsMutatorSchema
>;
