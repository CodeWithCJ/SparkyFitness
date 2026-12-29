import { z } from 'zod';
import {
  INSIGHT_METRIC_THINGS,
  INSIGHT_OUTCOMES,
} from '../../compare/insights.ts';
import { FEATURE_PLATFORMS } from '../../features/optionalFeatures.ts';
import { isDayString } from '../../utils/timezone.ts';

const dayString = z
  .string()
  .refine(isDayString, { message: 'Expected YYYY-MM-DD' });

export const insightsQuerySchema = z.object({
  platform: z
    .enum(FEATURE_PLATFORMS)
    .optional()
    .describe(
      'Whose feature switches apply. Without it, a feature on in either app is included.'
    ),
});
export type InsightsQuery = z.infer<typeof insightsQuerySchema>;

const thingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('metric'), key: z.enum(INSIGHT_METRIC_THINGS) }),
  z.object({
    kind: z.literal('routine'),
    id: z.string(),
    name: z.string(),
  }),
]);

const groupSchema = z.object({ count: z.number(), mean: z.number() });

const findingSchema = z.object({
  thing: thingSchema,
  outcome: z.enum(INSIGHT_OUTCOMES),
  timing: z.union([z.literal(0), z.literal(1)]),
  split: z.enum(['yesNo', 'halves']),
  with: groupSchema,
  without: groupSchema,
  difference: z.number(),
});

export const insightsResponseSchema = z.object({
  through: dayString.describe(
    'Last day included; today is left out until it is over'
  ),
  tested: z.number().describe('Pairs that had enough data to be tested'),
  findings: z.array(findingSchema),
  needed: z.array(
    z.object({
      thing: thingSchema,
      reason: z.enum(['days', 'with', 'without']),
      more: z.number(),
    })
  ),
});
export type InsightsResponse = z.infer<typeof insightsResponseSchema>;
