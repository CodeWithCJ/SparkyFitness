import { z } from 'zod';
import { findProgram } from '../../utils/runPrograms.ts';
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
export type PlannedSeason = z.infer<typeof seasonSchema>;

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

/**
 * The blocks the person chose, first to last, the race plan at the end. How
 * long each takes follows from its program; the server moves one that would
 * overlap and refuses what does not fit before the race.
 */
export const seasonBlocksInputSchema = z
  .array(
    z.object({
      /** A built-in program; null for the race plan. */
      program_id: z
        .string()
        .refine((id) => findProgram(id) !== null, 'Unknown program.')
        .nullable(),
      start_date: runDayStringSchema,
      run_days: weekdays.min(2),
      /** Left out, the block takes the season's. */
      lifting_days: weekdays.optional(),
    })
  )
  .min(1)
  .max(12)
  .refine(
    (blocks) =>
      blocks.every(
        (b, i) => (b.program_id === null) === (i === blocks.length - 1)
      ),
    'The race plan has to be the last block, and the only one.'
  );
export type SeasonBlocksInput = z.infer<typeof seasonBlocksInputSchema>;

/** Makes the season, replacing the one there is. */
export const createSeasonPlanBodySchema = z.object({
  race_date: runDayStringSchema,
  race_distance: raceDistanceSchema,
  level: raceLevelSchema,
  /** The race's weekday is always added. */
  run_days: weekdays,
  lifting_days: weekdays.optional(),
  /** Left out, the server plans them. */
  blocks: seasonBlocksInputSchema.optional(),
});
export type CreateSeasonPlanBody = z.infer<typeof createSeasonPlanBodySchema>;

/** Changes the blocks still to come; the ones started or skipped stay. */
export const changeSeasonBlocksBodySchema = z.object({
  /** The waiting blocks this change was made from, so none is lost or redone. */
  waiting: z.array(z.string().uuid()).min(1).max(12),
  blocks: seasonBlocksInputSchema,
});
export type ChangeSeasonBlocksBody = z.infer<
  typeof changeSeasonBlocksBodySchema
>;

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
