import { z } from 'zod';
import { runDayStringSchema } from './RunProgram.api.zod.ts';

export const raceDistanceSchema = z.enum(['5k', '10k', 'half', 'marathon']);
export const raceLevelSchema = z.enum([
  'new',
  'some',
  'regular',
  'experienced',
]);
const weekdays = z.array(z.number().int().min(0).max(6)).max(7);

export const seasonBlockSchema = z.object({
  id: z.string(),
  kind: z.enum(['program', 'race']),
  /** The built-in program; null for the race block. */
  program_id: z.string().nullable(),
  start_date: runDayStringSchema,
  end_date: runDayStringSchema,
  run_days: weekdays,
  /** Set on the rotating lifting plan when the block starts; empty leaves it. */
  lifting_days: weekdays,
  status: z.enum(['waiting', 'started', 'skipped']),
  /** The program it was started as, `custom:<id>` for the race block. */
  started_program_id: z.string().nullable(),
});
export type SeasonBlockResponse = z.infer<typeof seasonBlockSchema>;

export const seasonSchema = z.object({
  race_date: runDayStringSchema,
  race_distance: raceDistanceSchema,
  /** How much the person ran when they made the plan. */
  level: raceLevelSchema,
  /** First to last; the race block closes it. */
  blocks: z.array(seasonBlockSchema),
});
export type Season = z.infer<typeof seasonSchema>;

/** Response of GET /api/v2/season-plan and of every change but a start. */
export const seasonPlanResponseSchema = z.object({
  season: seasonSchema.nullable(),
  /** What to start the form from. */
  defaults: z.object({
    /** The race in the running goals, when it is still to come. */
    race_date: runDayStringSchema.nullable(),
    race_distance: raceDistanceSchema.nullable(),
    /** From the latest fitness test. */
    level: raceLevelSchema.nullable(),
  }),
  /** The one active rotating plan whose days a block sets, or null. */
  lifting_plan: z
    .object({ id: z.string(), name: z.string(), training_days: weekdays })
    .nullable(),
});
export type SeasonPlanResponse = z.infer<typeof seasonPlanResponseSchema>;

/** Makes the season, replacing the one there is. */
export const createSeasonPlanBodySchema = z.object({
  race_date: runDayStringSchema,
  race_distance: raceDistanceSchema,
  level: raceLevelSchema,
  /** The race's weekday is always added. */
  run_days: weekdays,
  lifting_days: weekdays.optional(),
});
export type CreateSeasonPlanBody = z.infer<typeof createSeasonPlanBodySchema>;

/** Changes the days of a block that has not started. */
export const updateSeasonBlockBodySchema = z
  .object({
    run_days: weekdays.min(2).optional(),
    lifting_days: weekdays.optional(),
  })
  .refine((body) => body.run_days || body.lifting_days, {
    message: 'Nothing to change.',
  });
export type UpdateSeasonBlockBody = z.infer<typeof updateSeasonBlockBodySchema>;

const title = z.string().trim().min(1).max(40);
export const startSeasonBlockBodySchema = z.object({
  /** Names for the race block's workouts, in the person's language. */
  titles: z
    .object({
      plan: z.string().trim().min(1).max(60),
      easy: title,
      long: title,
      tempo: title,
      intervals: title,
      shakeout: title,
      race: title,
    })
    .optional(),
});
export type StartSeasonBlockBody = z.infer<typeof startSeasonBlockBodySchema>;

export const startSeasonBlockResponseSchema = seasonPlanResponseSchema.extend({
  /** `failed`: the program started, but the lifting plan's days did not change. */
  lifting: z.enum(['changed', 'unchanged', 'failed']),
});
export type StartSeasonBlockResponse = z.infer<
  typeof startSeasonBlockResponseSchema
>;
