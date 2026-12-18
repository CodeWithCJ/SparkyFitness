import { z } from 'zod';

export const userWebhooksSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  name: z.string(),
  url: z.string(),
  secret: z.string().nullable(),
  events: z.array(z.string()),
  enabled: z.boolean(),
  last_triggered_at: z.date().nullable(),
  last_status: z.number().nullable(),
  last_error: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type UserWebhooks = z.infer<typeof userWebhooksSchema>;
