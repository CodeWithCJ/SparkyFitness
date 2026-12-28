import { tool } from 'ai';
import {
  seasonStatus,
  todayInZone,
  type SeasonBlock,
  type SeasonPlan,
  type SeasonPlanResponse,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  CustomRunProgramLimitError,
  getRunProgram,
} from '../../models/runProgramRepository.js';
import {
  changeSeasonBlocks,
  createSeasonPlan,
  getSeasonPlan,
  previewSeasonBlocks,
  previewSeasonPlan,
  SeasonBlockChangedError,
  SeasonBlocksDoNotFitError,
  SeasonNotPossibleError,
  skipSeasonBlock,
  startSeasonBlock,
} from '../../services/seasonPlanService.js';
import { normalizeActionArgs } from './dates.js';
import { ERRORS, formatZodError } from './errors.js';
import { formatConfirmation } from './formatting.js';
import {
  planSeasonInput,
  planSeasonSchema,
  SEASON_PLAN_ACTIONS,
  type PlanSeasonInput,
} from './schemas/seasonPlan.js';

const VALID_ACTIONS = [...SEASON_PLAN_ACTIONS];

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayList = (days: readonly number[]) =>
  days.map((day) => WEEKDAY_NAMES[day]).join(', ');

const blockLine = (block: SeasonBlock): string =>
  `- ${block.programId ?? 'race plan'}: ${block.startDay} to ${block.endDay} (${block.weeks} weeks), runs on ${dayList(block.runDays)}${
    block.liftingDays?.length ? `, lifts on ${dayList(block.liftingDays)}` : ''
  }`;

/**
 * A block without lifting days of its own takes the season's when it is saved,
 * so the preview shows those.
 */
function describePreview(
  plan: SeasonPlan,
  liftingDays: readonly number[] = []
): string {
  const inherited = [...new Set(liftingDays)].sort((a, b) => a - b);
  if (plan.problem === 'tooFewDays') {
    return 'Not possible: at least two days to run are needed.';
  }
  if (plan.problem === 'tooShort') {
    return `Not enough time: ${plan.weeksLeft} whole weeks are left and at least ${plan.minWeeks} are needed. The earliest race day is ${plan.earliestRaceDay}.`;
  }
  return [
    'Blocks, first to last:',
    ...plan.blocks.map((block) =>
      blockLine({ ...block, liftingDays: block.liftingDays ?? inherited })
    ),
  ].join('\n');
}

async function describeSeason(
  userId: string,
  today: string,
  { season, lifting_plan }: SeasonPlanResponse
): Promise<string> {
  if (!season) return 'The user has no season plan.';
  const program = await getRunProgram(userId);
  const status = seasonStatus(
    season.blocks,
    program && {
      program_id: program.program_id,
      next_index: program.next_index,
      total: program.workouts?.length ?? 0,
    },
    today
  );
  const lines = [
    `# Season to a ${season.race_distance} race on ${season.race_date}`,
    ...season.blocks.map(
      (block) =>
        `- ${block.program_id ?? 'race plan'} (block_id ${block.id}): ${block.status}, ${block.start_date} to ${block.end_date}, runs on ${dayList(block.run_days)}${
          block.lifting_days.length > 0
            ? `, lifts on ${dayList(block.lifting_days)}`
            : ''
        }`
    ),
  ];
  if (status.over) lines.push('Race day has passed.');
  else if (status.next) {
    lines.push(
      status.ready
        ? `It is time to start the next block: ${status.next.id}.`
        : `The next block is planned for ${status.next.start_date}.`
    );
  }
  if (!lifting_plan && season.blocks.some((b) => b.lifting_days.length > 0)) {
    lines.push(
      'There is not exactly one active rotating workout plan, so lifting days are not set when a block starts.'
    );
  }
  return lines.join('\n');
}

export function buildSeasonPlanTools(userId: string, tz: string) {
  return {
    sparky_plan_season: tool({
      description: `Plans a running season that leads up to a race: blocks of training worked back from race day (built-in run programs, then a race plan), each with its run days and lifting days. Nothing starts by itself; the user starts each block when the one before it ends.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'get_season_plan' — the season, which block is next and whether it is time to start it.
- action: 'preview_season_plan' (fields: race_date, race_distance, level, run_days, lifting_days?, blocks?) — shows the blocks and saves nothing. Says so when there is not enough time. Pass blocks to try other programs, first days or more blocks than it suggests, e.g. zone2Base (3 runs a week) for zone2Base4 (4), or a program in the free weeks before the first one.
- action: 'create_season_plan' (same fields, confirmed) — saves it in place of any season there is, progress in it included, and sets the race in the running goals. Starts nothing. Needs confirmed=true after the user has seen a preview and agreed.
- action: 'change_season_blocks' (fields: waiting, blocks, confirmed) — changes a saved season: programs, first days, days, one block more or less. Blocks started or skipped stay. Call get_season_plan first; pass every waiting block's id in waiting and ALL blocks still to come in blocks, with their run and lifting days, changed only where the user asked. Without confirmed it shows the result and saves nothing; needs confirmed=true after the user has agreed. Use this rather than create_season_plan for a season that exists, unless the race itself changes.
- action: 'skip_season_block' (fields: block_id, confirmed) — passes over the next block; the race plan cannot be skipped. It cannot be undone. Needs confirmed=true after the user has agreed.
- action: 'start_season_block' (fields: block_id, confirmed) — starts the next block. It REPLACES the run program the user is following. Needs confirmed=true after the user has agreed.

Ask how much they run now rather than guessing the level, and never argue for a race that is too close.`,
      inputSchema: planSeasonInput,
      execute: async (rawArgs) => {
        const parsed = planSeasonSchema.safeParse(
          normalizeActionArgs(
            rawArgs,
            tz,
            VALID_ACTIONS,
            () => 'get_season_plan'
          )
        );
        if (!parsed.success) return formatZodError(parsed.error);
        const args: PlanSeasonInput = parsed.data;
        const today = todayInZone(tz);
        try {
          if (args.action === 'get_season_plan') {
            return await describeSeason(
              userId,
              today,
              await getSeasonPlan(userId)
            );
          }
          if (args.action === 'start_season_block') {
            if (args.confirmed !== true) {
              return 'Starting this block replaces the run program the user is following. Confirm with the user first. If they agree, call this action again with confirmed=true. Nothing was changed.';
            }
            const result = await startSeasonBlock(userId, args.block_id, {});
            return formatConfirmation(
              `The block has started.${
                result.lifting === 'changed'
                  ? ' The lifting days were changed too.'
                  : result.lifting === 'failed'
                    ? ' The lifting days could not be changed; the user can set them in their workout plan.'
                    : ''
              }`
            );
          }
          if (args.action === 'change_season_blocks') {
            const change = { waiting: args.waiting, blocks: args.blocks };
            if (args.confirmed !== true) {
              const blocks = await previewSeasonBlocks(userId, change);
              // A block that names none keeps the days the last waiting block
              // had, as it will when saved.
              const kept =
                (await getSeasonPlan(userId)).season?.blocks
                  .filter((b) => b.status === 'waiting')
                  .at(-1)?.lifting_days ?? [];
              const lines = blocks.map((block) =>
                blockLine({ ...block, liftingDays: block.liftingDays ?? kept })
              );
              return `Blocks still to come, first to last:\n${lines.join('\n')}\nNothing was saved. If the user agrees, call this action again with confirmed=true.`;
            }
            return formatConfirmation(
              `The season was changed.\n${await describeSeason(
                userId,
                today,
                await changeSeasonBlocks(userId, change)
              )}`
            );
          }
          if (args.action === 'skip_season_block') {
            if (args.confirmed !== true) {
              return 'Skipping a block cannot be undone. Confirm with the user first. If they agree, call this action again with confirmed=true. Nothing was changed.';
            }
            return formatConfirmation(
              `The block was skipped.\n${await describeSeason(
                userId,
                today,
                await skipSeasonBlock(userId, args.block_id)
              )}`
            );
          }
          const body = {
            race_date: args.race_date,
            race_distance: args.race_distance,
            level: args.level,
            run_days: args.run_days,
            lifting_days: args.lifting_days,
            blocks: args.blocks,
          };
          if (
            args.action === 'preview_season_plan' ||
            args.confirmed !== true
          ) {
            return `${describePreview(await previewSeasonPlan(userId, body), body.lifting_days)}\nNothing was saved.`;
          }
          return formatConfirmation(
            `Season planned.\n${await describeSeason(
              userId,
              today,
              await createSeasonPlan(userId, body)
            )}`
          );
        } catch (error) {
          if (error instanceof SeasonNotPossibleError) {
            return ERRORS.VALIDATION(describePreview(error.plan));
          }
          if (error instanceof SeasonBlocksDoNotFitError) {
            return ERRORS.VALIDATION(
              'These blocks do not fit before the race. Nothing was saved. Start one sooner or leave one out.'
            );
          }
          if (error instanceof SeasonBlockChangedError) {
            return ERRORS.VALIDATION(
              'That is not possible with the season as it is now: only the next block can be started or skipped, the race plan cannot be skipped, and a change needs every waiting block. Nothing was changed. Call get_season_plan again.'
            );
          }
          if (error instanceof CustomRunProgramLimitError) {
            return ERRORS.VALIDATION(
              'The user has the most saved run programs they can keep, so the race plan was not made. They can delete one first.'
            );
          }
          log('error', '[Season Plan Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
