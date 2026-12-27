import { z } from 'zod';

/** `public.social_reports` (see the Social migration). */
export const socialReportsSchema = z.object({
  id: z.string(),
  reporter_id: z.string(),
  target_user_id: z.string(),
  post_id: z.string().nullable(),
  comment_id: z.string().nullable(),
  reason: z.string(),
  details: z.string().nullable(),
  content_excerpt: z.string().nullable(),
  status: z.string(),
  resolved_by: z.string().nullable(),
  resolved_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
});

export const socialReportsInitializerSchema = z.object({
  id: z.string().optional(),
  reporter_id: z.string(),
  target_user_id: z.string(),
  post_id: z.string().optional().nullable(),
  comment_id: z.string().optional().nullable(),
  reason: z.string(),
  details: z.string().optional().nullable(),
  content_excerpt: z.string().optional().nullable(),
  status: z.string().optional(),
  resolved_by: z.string().optional().nullable(),
  resolved_at: z.coerce.date().optional().nullable(),
  created_at: z.coerce.date().optional(),
});

export const socialReportsMutatorSchema =
  socialReportsInitializerSchema.partial();

export type SocialReports = z.infer<typeof socialReportsSchema>;
export type SocialReportsInitializer = z.infer<
  typeof socialReportsInitializerSchema
>;
export type SocialReportsMutator = z.infer<typeof socialReportsMutatorSchema>;
