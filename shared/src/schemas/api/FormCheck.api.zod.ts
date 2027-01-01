import { z } from 'zod';
import { FORM_CHECK_IDS } from '../../repCounting/form/types.ts';

export const FORM_CHECK_PROVIDER_NAME = 'SparkyFitness';
export const FORM_CHECK_DETAIL_TYPE = 'form_check';
export const FORM_CHECK_MAX_BYTES = 64_000;

export const formCheckRepResultSchema = z.strictObject({
  lower_ms: z.number().int().min(1).max(60_000).nullable(),
  lift_ms: z.number().int().min(1).max(60_000).nullable(),
  depth: z.number().min(0).max(1).nullable(),
  speed_vs_first: z.number().min(0).max(20).nullable(),
  off: z.array(z.enum(FORM_CHECK_IDS)).max(FORM_CHECK_IDS.length),
});

export const formCheckCueSchema = z.strictObject({
  rep: z.number().int().min(1).max(500),
  id: z.enum(FORM_CHECK_IDS),
});

export const formCheckSetResultSchema = z.strictObject({
  set_id: z.number().int().nullable(),
  set_number: z.number().int().min(1).max(200),
  reference: z.enum(['guide', 'library', 'first_reps', 'none']),
  reps: z.array(formCheckRepResultSchema).max(200),
  cues: z.array(formCheckCueSchema).max(200),
});

export const formCheckExerciseResultSchema = z.strictObject({
  exercise_entry_id: z.string().min(1).max(64),
  exercise: z.string().min(1).max(40),
  view: z.enum(['front', 'side', 'diagonal']),
  sets: z.array(formCheckSetResultSchema).max(50),
});

export const formCheckDetailDataSchema = z
  .strictObject({
    version: z.literal(1),
    exercises: z.array(formCheckExerciseResultSchema).max(50),
  })
  .superRefine((value, ctx) => {
    if (JSON.stringify(value).length > FORM_CHECK_MAX_BYTES) {
      ctx.addIssue({
        code: 'custom',
        message: 'form_check detail_data exceeds maximum size',
      });
    }
  });

export type FormCheckRepResult = z.infer<typeof formCheckRepResultSchema>;
export type FormCheckCueRecord = z.infer<typeof formCheckCueSchema>;
export type FormCheckSetResult = z.infer<typeof formCheckSetResultSchema>;
export type FormCheckExerciseResult = z.infer<
  typeof formCheckExerciseResultSchema
>;
export type FormCheckDetailData = z.infer<typeof formCheckDetailDataSchema>;
