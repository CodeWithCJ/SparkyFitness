import { z } from 'zod';

/** `public.social_post_photos` (see the Social migration). */
export const socialPostPhotosSchema = z.object({
  id: z.string(),
  post_id: z.string(),
  position: z.number(),
  file_name: z.string(),
  thumbnail_name: z.string(),
  width: z.number(),
  height: z.number(),
  alt_text: z.string().nullable(),
  attachment_id: z.string().nullable(),
  created_at: z.coerce.date(),
});

export const socialPostPhotosInitializerSchema = z.object({
  id: z.string().optional(),
  post_id: z.string(),
  position: z.number().optional(),
  file_name: z.string(),
  thumbnail_name: z.string(),
  width: z.number(),
  height: z.number(),
  alt_text: z.string().optional().nullable(),
  attachment_id: z.string().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialPostPhotosMutatorSchema =
  socialPostPhotosInitializerSchema.partial();

export type SocialPostPhotos = z.infer<typeof socialPostPhotosSchema>;
export type SocialPostPhotosInitializer = z.infer<
  typeof socialPostPhotosInitializerSchema
>;
export type SocialPostPhotosMutator = z.infer<
  typeof socialPostPhotosMutatorSchema
>;
