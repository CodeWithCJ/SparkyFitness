import { z } from 'zod';

export const WEBHOOK_EVENT_TYPES = [
  'food.logged',
  'exercise.logged',
  'water.logged',
  'checkin.logged',
  'fasting.completed',
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

export const createWebhookSchema = z.object({
  name: z.string().trim().min(1).max(100),
  url: z.string().trim().url().max(1000),
  secret: z.string().max(256).nullable().optional(),
  events: z.array(z.enum(WEBHOOK_EVENT_TYPES)).min(1),
  enabled: z.boolean().optional().default(true),
});

export const updateWebhookSchema = createWebhookSchema.partial();

export type CreateWebhookInput = z.infer<typeof createWebhookSchema>;
export type UpdateWebhookInput = z.infer<typeof updateWebhookSchema>;
