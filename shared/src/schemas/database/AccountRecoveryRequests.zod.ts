import { z } from 'zod';

export const accountRecoveryRequestsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  contact_user_id: z.string(),
  status: z.enum(['waiting', 'cancelled', 'completed']),
  available_at: z.date(),
  created_at: z.date(),
  resolved_at: z.date().nullable(),
});

export type AccountRecoveryRequests = z.infer<
  typeof accountRecoveryRequestsSchema
>;
