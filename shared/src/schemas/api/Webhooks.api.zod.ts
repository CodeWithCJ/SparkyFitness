import { z } from 'zod';

export const WORKOUT_EVENT_TYPES = [
  'workout.started',
  'workout.set.started',
  'workout.set.completed',
  'workout.rest.started',
  'workout.rest.completed',
  'workout.completed',
] as const;

export const WORKOUT_EVENT_MAX_AGE_MS = 15_000;

export const liveWorkoutEventSchema = z
  .object({
    event: z.enum(WORKOUT_EVENT_TYPES),
    occurredAt: z.number().int().positive(),
    sessionId: z.string().trim().min(1).max(128),
    setId: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

export type LiveWorkoutEvent = z.infer<typeof liveWorkoutEventSchema>;

export const WEBHOOK_EVENT_TYPES = [
  'food.logged',
  'exercise.logged',
  'water.logged',
  'checkin.logged',
  'fasting.completed',
  ...WORKOUT_EVENT_TYPES,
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
