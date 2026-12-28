import { z } from 'zod';
import { trainingConflictKindSchema } from './TrainingCalendar.api.zod.ts';

/** 0 = Sunday. */
const weekday = z.number().int().min(0).max(6);

/** One lifting day that changes: moved to another weekday, or dropped. */
export const trainingWeekMoveSchema = z.object({
  from: weekday,
  to: weekday.nullable(),
});
export type TrainingWeekMove = z.infer<typeof trainingWeekMoveSchema>;

export const trainingWeekChangeSchema = trainingWeekMoveSchema.extend({
  /** The clash this change clears; null when it only makes room for another. */
  reason: trainingConflictKindSchema.nullable(),
});
export type TrainingWeekChange = z.infer<typeof trainingWeekChangeSchema>;

export const trainingWeekDaySchema = z.object({
  dayOfWeek: weekday,
  /** Lifting on this weekday; `fromPlan` marks the plan being looked at. */
  sessions: z.array(z.object({ label: z.string(), fromPlan: z.boolean() })),
  /** The most demanding run that falls on this weekday in the weeks ahead. */
  run: z.enum(['longRun', 'hardRun', 'run']).nullable(),
});
export type TrainingWeekDay = z.infer<typeof trainingWeekDaySchema>;

/** Clashes in the weeks looked at. */
const clashCounts = {
  warnings: z.number().int().min(0),
  suggestions: z.number().int().min(0),
};

export const trainingWeekOptionSchema = z.object({
  changes: z.array(trainingWeekChangeSchema).min(1),
  week: z.array(trainingWeekDaySchema).length(7),
  ...clashCounts,
});
export type TrainingWeekOption = z.infer<typeof trainingWeekOptionSchema>;

export const trainingWeekSuggestionSchema = z.object({
  planId: z.string(),
  planName: z.string(),
  scheduleType: z.enum(['weekly', 'sequential']),
  /**
   * `better`: there is something to offer. `clear`: nothing clashes.
   * `noBetter`: something clashes and no other lifting days help.
   * `noTrainingDays`: a rotating plan that has no days to move yet.
   */
  state: z.enum(['better', 'clear', 'noBetter', 'noTrainingDays']),
  current: z.object({
    week: z.array(trainingWeekDaySchema).length(7),
    ...clashCounts,
  }),
  /** The same amount of lifting on better days. */
  move: trainingWeekOptionSchema.nullable(),
  /** One lifting day fewer, only when that does better than any move. */
  fewer: trainingWeekOptionSchema.nullable(),
  /** Nothing helps on the lifting side and a run is part of a clash. */
  runDaysMayHelp: z.boolean(),
});
export type TrainingWeekSuggestion = z.infer<
  typeof trainingWeekSuggestionSchema
>;

const planId = z.union([
  z.string().regex(/^\d{1,10}$/),
  z.number().int().positive(),
]);

/** Body of POST /api/v2/training-planner/suggest. */
export const suggestTrainingWeekBodySchema = z.object({
  /** Leave out for the first active plan that can be improved. */
  planId: planId.optional(),
});
export type SuggestTrainingWeekBody = z.infer<
  typeof suggestTrainingWeekBodySchema
>;

export const suggestTrainingWeekResponseSchema = z.object({
  /** Null when no lifting plan is running. */
  suggestion: trainingWeekSuggestionSchema
    .extend({ updatedAt: z.string() })
    .nullable(),
});
export type SuggestTrainingWeekResponse = z.infer<
  typeof suggestTrainingWeekResponseSchema
>;

/**
 * Body of POST /api/v2/training-planner/apply and /undo. `updatedAt` is the
 * plan's own, from the suggestion or from the apply being undone, and `moves`
 * are the changes that were shown; an undo sends the same ones.
 */
export const applyTrainingWeekBodySchema = z.object({
  planId,
  updatedAt: z.string().datetime({ offset: true }),
  moves: z.array(trainingWeekMoveSchema).min(1).max(7),
});
export type ApplyTrainingWeekBody = z.infer<typeof applyTrainingWeekBodySchema>;

export const applyTrainingWeekResponseSchema = z.object({
  planId: z.string(),
  updatedAt: z.string(),
  /** The plan was saved but its diary entries could not all be rewritten. */
  regenerationFailed: z.boolean(),
});
export type ApplyTrainingWeekResponse = z.infer<
  typeof applyTrainingWeekResponseSchema
>;
