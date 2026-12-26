import { z } from 'zod';

export const accountSecurityEventsSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  actor_user_id: z.string().nullable(),
  event_type: z.string(),
  details: z.unknown(),
  event_day: z.string(),
  created_at: z.date(),
});

export type AccountSecurityEvents = z.infer<typeof accountSecurityEventsSchema>;
