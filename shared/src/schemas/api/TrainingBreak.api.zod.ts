import { z } from 'zod';
import { runDayStringSchema } from './RunProgram.api.zod.ts';

/**
 * Time off from training: /api/v2/training-breaks. Owner-only, because the
 * reason can be health data. Other people's views only ever get the dates
 * (`timeOffDaysSchema` in `RunProgram.api.zod.ts`).
 */
export const TRAINING_BREAK_REASONS = ['sick', 'away', 'break'] as const;
export const trainingBreakReasonSchema = z.enum(TRAINING_BREAK_REASONS);
export type TrainingBreakReason = z.infer<typeof trainingBreakReasonSchema>;

export const trainingBreakActivitySchema = z.enum(['none', 'easy']);
export type TrainingBreakActivity = z.infer<typeof trainingBreakActivitySchema>;

export const trainingBreakReturnChoiceSchema = z.enum(['ease', 'skip']);
export type TrainingBreakReturnChoice = z.infer<
  typeof trainingBreakReturnChoiceSchema
>;

export const trainingBreakSchema = z.object({
  id: z.string(),
  reason: trainingBreakReasonSchema,
  start_date: runDayStringSchema,
  /** The last day off, or null while the person is not sure. */
  end_date: runDayStringSchema.nullable(),
  /** What the person means to do meanwhile; always `none` while sick. */
  activity: trainingBreakActivitySchema,
  /** The last day the person said they are still off. */
  checked_on: runDayStringSchema.nullable(),
  /** The day the person said they feel better, after being sick. */
  cleared_on: runDayStringSchema.nullable(),
  /** What the person chose for the way back, and the day they did. */
  return_choice: trainingBreakReturnChoiceSchema.nullable(),
  resolved_on: runDayStringSchema.nullable(),
  /** The run program eased for the way back, and the place where it is done. */
  return_program_id: z.string().nullable(),
  return_run_target: z.number().int().min(0).nullable(),
});
export type TrainingBreak = z.infer<typeof trainingBreakSchema>;

export const trainingBreakLiftKindSchema = z.enum([
  'none',
  'oneSetFewer',
  'halfSets',
]);

export const trainingBreakReturnPlanSchema = z.object({
  /** How long the time off was, breaks that ran into each other together. */
  days: z.number().int(),
  runs: z.object({
    /** How many of the next workouts change; 0 is carry on. */
    count: z.number().int(),
    /** Change to their running time, 0 or negative. */
    percent: z.number(),
    /** Whether their hard stretches become easy ones. */
    easy_only: z.boolean(),
  }),
  lifts: z.object({
    kind: trainingBreakLiftKindSchema,
    /** Share of the usual weight. */
    load_factor: z.number(),
    /** Days after the last day off the lighter sessions last. */
    days: z.number().int(),
  }),
});
export type TrainingBreakReturnPlan = z.infer<
  typeof trainingBreakReturnPlanSchema
>;

/** Lighter strength sessions on the way back, while they last. */
export const liftReturnEaseSchema = z.object({
  kind: z.enum(['oneSetFewer', 'halfSets']),
  load_factor: z.number(),
  until: runDayStringSchema,
});
export type LiftReturnEase = z.infer<typeof liftReturnEaseSchema>;

export const trainingBreakStatusSchema = z.object({
  phase: z.enum([
    'none',
    'planned',
    'off',
    /** Sick time is over by date: ask whether they feel better. */
    'askBetter',
    /** Back, and not yet decided how. */
    'choose',
    /** On the way back, with the lighter sessions. */
    'returning',
  ]),
  break_id: z.string().nullable(),
  /** Other offers to ease the plan stay hidden. */
  quiet: z.boolean(),
  /** No end date, and it is time to ask again. */
  check_due: z.boolean(),
  /** The first day back, when it is known. */
  back_on: runDayStringSchema.nullable(),
  plan: trainingBreakReturnPlanSchema.nullable(),
  lift_ease: liftReturnEaseSchema.nullable(),
  /** The day the last way back was decided, which also settles the older offer to ease after a break. */
  handled_on: runDayStringSchema.nullable(),
});
export type TrainingBreakStatus = z.infer<typeof trainingBreakStatusSchema>;

export const trainingBreaksResponseSchema = z.object({
  today: runDayStringSchema,
  /** Current, planned and recent time off, oldest first. */
  breaks: z.array(trainingBreakSchema),
  status: trainingBreakStatusSchema,
  /**
   * The last workout day, when someone who trains regularly has been quiet for
   * days: the app may ask once whether this is a break. Null otherwise.
   */
  ask_break_for: runDayStringSchema.nullable(),
});
export type TrainingBreaksResponse = z.infer<
  typeof trainingBreaksResponseSchema
>;

const datesInOrder = (body: {
  start_date?: string;
  end_date?: string | null;
}) => !body.start_date || !body.end_date || body.end_date >= body.start_date;
const restWhileSick = (body: {
  reason?: TrainingBreakReason;
  activity?: TrainingBreakActivity;
}) => body.reason !== 'sick' || body.activity !== 'easy';

export const createTrainingBreakBodySchema = z
  .object({
    reason: trainingBreakReasonSchema,
    start_date: runDayStringSchema,
    end_date: runDayStringSchema.nullable(),
    activity: trainingBreakActivitySchema.default('none'),
  })
  .strict()
  .refine(datesInOrder, { path: ['end_date'] })
  .refine(restWhileSick, { path: ['activity'] });
export type CreateTrainingBreakBody = z.input<
  typeof createTrainingBreakBodySchema
>;

/** Only the fields sent change. */
export const updateTrainingBreakBodySchema = z
  .object({
    reason: trainingBreakReasonSchema.optional(),
    start_date: runDayStringSchema.optional(),
    end_date: runDayStringSchema.nullable().optional(),
    activity: trainingBreakActivitySchema.optional(),
  })
  .strict()
  .refine(datesInOrder, { path: ['end_date'] })
  .refine(restWhileSick, { path: ['activity'] });
export type UpdateTrainingBreakBody = z.infer<
  typeof updateTrainingBreakBodySchema
>;

/** The answer to "still off?" and to "feeling better?". */
export const trainingBreakCheckInBodySchema = z
  .object({ still_off: z.boolean() })
  .strict();

export const trainingBreakReturnBodySchema = z
  .object({ choice: trainingBreakReturnChoiceSchema })
  .strict();

/** Codes on a refused change. */
export const TRAINING_BREAK_ERROR_CODES = {
  overlap: 'TRAINING_BREAK_OVERLAP',
  dates: 'TRAINING_BREAK_DATES',
} as const;
