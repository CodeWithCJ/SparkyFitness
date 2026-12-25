import { z } from 'zod';

/** `public.social_post_attachments` (see the Social migration). */
export const socialPostAttachmentsSchema = z.object({
  id: z.string(),
  post_id: z.string(),
  position: z.number(),
  kind: z.string(),
  snapshot: z.unknown(),
  created_at: z.coerce.date(),
});

export const socialPostAttachmentsInitializerSchema = z.object({
  id: z.string().optional(),
  post_id: z.string(),
  position: z.number().optional(),
  kind: z.string(),
  snapshot: z.unknown(),
  created_at: z.coerce.date().optional(),
});

export const socialPostAttachmentsMutatorSchema =
  socialPostAttachmentsInitializerSchema.partial();

export type SocialPostAttachments = z.infer<typeof socialPostAttachmentsSchema>;
export type SocialPostAttachmentsInitializer = z.infer<
  typeof socialPostAttachmentsInitializerSchema
>;
export type SocialPostAttachmentsMutator = z.infer<
  typeof socialPostAttachmentsMutatorSchema
>;
