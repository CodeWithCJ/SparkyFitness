import { z } from 'zod';
import { runDayStringSchema, type TrainingWeekMove } from '@workspace/shared';
import { nullFrom, withDayNote } from './common.js';
import { confirmedSchema, weekdaySchema } from './runProgram.js';

export const TRAINING_PLANNER_ACTIONS = [
  'suggest_training_week',
  'apply_training_week',
  'undo_training_week',
  'get_training_calendar',
] as const;

const planIdSchema = z.coerce.number().int().positive();

export const trainingWeekMovesSchema = z
  .array(
    z
      .object({
        from: weekdaySchema,
        to: z.preprocess(nullFrom('drop'), weekdaySchema.nullable()),
      })
      .strict()
  )
  .min(1)
  .max(7);

const changeFields = {
  plan_id: planIdSchema,
  plan_version: z.string().datetime({ offset: true }),
  moves: trainingWeekMovesSchema,
  confirmed: confirmedSchema,
};

export const planTrainingWeekSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('suggest_training_week'),
      plan_id: planIdSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('apply_training_week'),
      ...changeFields,
    })
    .strict(),
  z
    .object({
      action: z.literal('undo_training_week'),
      ...changeFields,
    })
    .strict(),
  z
    .object({
      action: z.literal('get_training_calendar'),
      start_date: runDayStringSchema.optional(),
      end_date: runDayStringSchema.optional(),
    })
    .strict(),
]);
export type PlanTrainingWeekInput = z.infer<typeof planTrainingWeekSchema>;

// Flat published schema (all fields optional) — real validation is the strict
// union above inside the handler.
export const planTrainingWeekInput = z.object({
  action: z.enum(TRAINING_PLANNER_ACTIONS).optional(),
  plan_id: z.union([z.string(), z.number()]).optional(),
  plan_version: z
    .string()
    .optional()
    .describe(
      'Copied unchanged from the suggestion, or from the answer to the change being undone.'
    ),
  moves: z
    .array(
      z.object({
        from: z.union([z.string(), z.number()]),
        to: z.union([z.string(), z.number()]).nullable().optional(),
      })
    )
    .optional()
    .describe(
      'The changes exactly as suggested: weekdays as names like "fri" or 0 (Sunday) to 6. "to" is null, or "drop", for a day that is dropped.'
    ),
  start_date: z
    .string()
    .optional()
    .describe(withDayNote('First day of the calendar (YYYY-MM-DD)')),
  end_date: z
    .string()
    .optional()
    .describe(withDayNote('Last day of the calendar (YYYY-MM-DD)')),
  confirmed: z.boolean().optional(),
});

export const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** "Fri to Sun, drop Wed": also the text of the chat's approval card. */
export function describeTrainingWeekMoves(
  moves: readonly TrainingWeekMove[]
): string {
  return moves
    .map((m) =>
      m.to === null
        ? `drop ${WEEKDAY_NAMES[m.from]}`
        : `${WEEKDAY_NAMES[m.from]} to ${WEEKDAY_NAMES[m.to]}`
    )
    .join(', ');
}
