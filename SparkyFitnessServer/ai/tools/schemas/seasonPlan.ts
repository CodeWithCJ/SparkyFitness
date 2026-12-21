import { z } from 'zod';
import {
  RACE_DISTANCES,
  RACE_LEVELS,
  raceDistanceSchema,
  raceLevelSchema,
  runDayStringSchema,
} from '@workspace/shared';
import { withDayNote } from './common.js';
import { confirmedSchema, weekdaySchema } from './runProgram.js';

export const SEASON_PLAN_ACTIONS = [
  'get_season_plan',
  'preview_season_plan',
  'create_season_plan',
  'start_season_block',
] as const;

const days = z.array(weekdaySchema).max(7);
const seasonFields = {
  race_date: runDayStringSchema,
  race_distance: raceDistanceSchema,
  level: raceLevelSchema,
  run_days: days.min(1),
  lifting_days: days.optional(),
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
  block_id: z.string().optional(),
  confirmed: z.boolean().optional(),
});
