import { z } from 'zod';

/** A person's saved movement guides (#2758). Small numbers, never video. */

/** One rep of the 3D figure: 18 body points, x, y, z in centimetres. */
const replaySchema = z.strictObject({
  stepMs: z.number().int().min(20).max(1000),
  frames: z
    .array(z.array(z.number().int().min(-300).max(300)).length(54))
    .min(2)
    .max(40),
  unclear: z.array(z.number().int().min(0).max(17)).max(18).optional(),
});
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
  replay: replaySchema.optional(),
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
