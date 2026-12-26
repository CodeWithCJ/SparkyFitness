import { z } from 'zod';

export const accountInvitesSchema = z.object({
  id: z.string(),
  email: z.string(),
  token_hash: z.string(),
  email_sent: z.boolean(),
  created_by: z.string().nullable(),
  created_at: z.date(),
  expires_at: z.date(),
  accepted_at: z.date().nullable(),
  revoked_at: z.date().nullable(),
});

export type AccountInvites = z.infer<typeof accountInvitesSchema>;
