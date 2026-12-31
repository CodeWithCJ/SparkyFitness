import { z } from 'zod';
import { formReferenceSchema } from '../../repCounting/form/reference.ts';

/** A person's saved movement guides (#2758). Small numbers, never video. */

export const movementGuideSourceSchema = z.enum(['camera', 'watch']);
export const movementGuideViewSchema = z.enum([
  'front',
  'side',
  'diagonal',
  'wrist',
]);

const reps = z.number().int().min(1).max(1000);

export const cameraGuideSchema = z.strictObject({
  kind: z.literal('camera'),
  version: z.literal(1),
  joint: z.enum(['knee', 'elbow', 'shoulder', 'hip']),
  sideRule: z.enum(['together', 'eachSide', 'pair']),
  startsAt: z.enum(['straight', 'either']),
  minSwing: z.number().min(1).max(180),
  view: z.enum(['front', 'side', 'diagonal']),
  range: z.strictObject({
    low: z.number().min(0).max(180),
    high: z.number().min(0).max(180),
  }),
  repMs: z.number().int().min(100).max(60_000),
  reps,
  form: formReferenceSchema.optional(),
});

export const watchGuideSchema = z.strictObject({
  kind: z.literal('watch'),
  version: z.literal(1),
  periodMs: z.number().int().min(100).max(60_000),
  reps,
});

export const saveMovementGuideBodySchema = z
  .strictObject({
    exercise_id: z.uuid(),
    source: movementGuideSourceSchema,
    view: movementGuideViewSchema,
    guide: z.discriminatedUnion('kind', [cameraGuideSchema, watchGuideSchema]),
  })
  .superRefine((value, ctx) => {
    const viewMatches =
      value.guide.kind === 'watch'
        ? value.view === 'wrist'
        : value.view === value.guide.view;
    if (value.source !== value.guide.kind || !viewMatches) {
      ctx.addIssue({
        code: 'custom',
        path: ['guide'],
        message: 'source and view must match the guide',
      });
    }
  });

export const movementGuideResponseSchema = z.object({
  id: z.uuid(),
  exercise_id: z.uuid(),
  source: movementGuideSourceSchema,
  view: movementGuideViewSchema,
  guide: z.discriminatedUnion('kind', [cameraGuideSchema, watchGuideSchema]),
  reps_taught: z.number().int(),
  updated_at: z.string(),
});

export const movementGuideListResponseSchema = z.object({
  guides: z.array(movementGuideResponseSchema),
});

export type SaveMovementGuideBody = z.infer<typeof saveMovementGuideBodySchema>;
export type MovementGuideResponse = z.infer<typeof movementGuideResponseSchema>;
export type MovementGuideListResponse = z.infer<
  typeof movementGuideListResponseSchema
>;
