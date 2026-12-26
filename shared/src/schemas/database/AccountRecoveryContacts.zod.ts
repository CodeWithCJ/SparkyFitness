import { z } from 'zod';

export const accountRecoveryContactsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  contact_user_id: z.string().nullable(),
  contact_email: z.string(),
  wait_days: z.number(),
  status: z.enum(['pending', 'accepted', 'active']),
  created_at: z.date(),
  accepted_at: z.date().nullable(),
});

export type AccountRecoveryContacts = z.infer<
  typeof accountRecoveryContactsSchema
>;
