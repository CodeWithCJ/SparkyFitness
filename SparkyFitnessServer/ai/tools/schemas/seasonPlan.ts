import { z } from 'zod';
import {
  changeSeasonBlocksBodySchema,
  RACE_DISTANCES,
  RACE_LEVELS,
  raceDistanceSchema,
  raceLevelSchema,
  runDayStringSchema,
  seasonBlocksInputSchema,
} from '@workspace/shared';
import { nullFrom, withDayNote } from './common.js';
import { confirmedSchema, weekdaySchema } from './runProgram.js';

export const SEASON_PLAN_ACTIONS = [
  'get_season_plan',
  'preview_season_plan',
  'create_season_plan',
  'change_season_blocks',
  'start_season_block',
  'skip_season_block',
] as const;

const raceWords = nullFrom('race', 'race plan');
/** The race plan's block has no program, which a client may say in words. */
const blocksSchema = z.preprocess(
  (value) =>
    Array.isArray(value)
      ? value.map((block: unknown) =>
          block && typeof block === 'object'
            ? {
                ...block,
                program_id: raceWords(
                  'program_id' in block ? block.program_id : undefined
                ),
              }
            : block
        )
      : value,
  seasonBlocksInputSchema
);

const days = z.array(weekdaySchema).max(7);
const seasonFields = {
  race_date: runDayStringSchema,
  race_distance: raceDistanceSchema,
  level: raceLevelSchema,
  run_days: days.min(1),
  lifting_days: days.optional(),
  blocks: blocksSchema.optional(),
};

export const planSeasonSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('get_season_plan') }).strict(),
  z
    .object({ action: z.literal('preview_season_plan'), ...seasonFields })
    .strict(),
  z
    .object({
      action: z.literal('create_season_plan'),
      ...seasonFields,
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('change_season_blocks'),
      ...changeSeasonBlocksBodySchema.shape,
      blocks: blocksSchema,
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('skip_season_block'),
      block_id: z.string().uuid(),
      confirmed: confirmedSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('start_season_block'),
      block_id: z.string().uuid(),
      confirmed: confirmedSchema,
    })
    .strict(),
]);
export type PlanSeasonInput = z.infer<typeof planSeasonSchema>;

// Flat published schema (all fields optional) — real validation is the strict
// union above inside the handler.
export const planSeasonInput = z.object({
  action: z.enum(SEASON_PLAN_ACTIONS).optional(),
  race_date: z
    .string()
    .optional()
    .describe(withDayNote('Race day, YYYY-MM-DD.')),
  race_distance: z.enum(RACE_DISTANCES).optional(),
  level: z
    .enum(RACE_LEVELS)
    .optional()
    .describe(
      'How much the user runs now: new (hardly at all), some (30 minutes at a time), regular (every week, up to 10K), experienced (longer distances).'
    ),
  run_days: z
    .array(z.union([z.string(), z.number()]))
    .optional()
    .describe(
      'Weekdays to run on, as names like "tue" or 0 (Sunday) to 6. The weekday of the race is always added.'
    ),
  lifting_days: z
    .array(z.union([z.string(), z.number()]))
    .optional()
    .describe(
      'Weekdays to lift on. Set on the one active rotating workout plan when a block starts; leave out to keep the plan as it is.'
    ),
  blocks: z
    .array(
      z.object({
        program_id: z
          .string()
          .nullable()
          .optional()
          .describe(
            'A built-in program id, e.g. zone2Base; "race" for the race plan, the last block.'
          ),
        start_date: z.string().describe('First day, YYYY-MM-DD.'),
        run_days: z
          .array(z.number())
          .describe('0 (Sunday) to 6, at least two.'),
        lifting_days: z.array(z.number()).optional(),
      })
    )
    .optional()
    .describe(
      'Only when the user wants other blocks than the suggested ones: all of them, first to last, the race plan last. Start from a preview, or from get_season_plan for a saved season, and change what they asked for.'
    ),
  waiting: z
    .array(z.string())
    .optional()
    .describe(
      'For change_season_blocks: the block_id of every waiting block, in order, as get_season_plan gave them.'
    ),
  block_id: z.string().optional(),
  confirmed: z.boolean().optional(),
});
