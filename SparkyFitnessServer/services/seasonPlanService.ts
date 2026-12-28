import {
  arrangeSeason,
  buildRacePlan,
  buildSeasonPlan,
  levelAfterPrograms,
  levelFromFiveK,
  RACE_DISTANCES,
  RACE_KM,
  RACE_PACE,
  racePaceFromFiveK,
  todayInZone,
  seasonToEdit,
  type ChangeSeasonBlocksBody,
  type CreateSeasonPlanBody,
  type RaceDistance,
  type PlannedSeason,
  type SeasonBlock,
  type SeasonBlockDraft,
  type SeasonBlockResponse,
  type SeasonBlocksInput,
  type SeasonPlan,
  type SeasonPlanResponse,
  type StartSeasonBlockBody,
  type StartSeasonBlockResponse,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { getLatestFitnessTest } from '../models/fitnessTestRepository.js';
import { getRunGoals } from '../models/runGoalRepository.js';
import {
  deleteSeason,
  getRotatingPlans,
  getSeason,
  replaceSeason,
  replaceWaitingBlocks,
  skipBlock,
  startBlock,
  whileLatestStart,
  type BlockProgram,
} from '../models/seasonPlanRepository.js';
import { loadUserTimezone } from '../utils/timezoneLoader.js';
import workoutPlanTemplateService from './workoutPlanTemplateService.js';

/** The season cannot be planned: too little time, or too few days. */
export class SeasonNotPossibleError extends Error {
  constructor(readonly plan: SeasonPlan) {
    super(
      plan.problem === 'tooFewDays'
        ? 'Pick at least two days to run.'
        : `There is not enough time before the race: at least ${plan.minWeeks} weeks are needed.`
    );
    this.name = 'SeasonNotPossibleError';
  }
}

/** The blocks the person chose do not fit before the race. */
export class SeasonBlocksDoNotFitError extends Error {
  constructor() {
    super('These blocks do not fit before the race.');
    this.name = 'SeasonBlocksDoNotFitError';
  }
}

/** The block is not the next one waiting, so the season changed meanwhile. */
export class SeasonBlockChangedError extends Error {
  constructor() {
    super('Your season plan has changed since.');
    this.name = 'SeasonBlockChangedError';
  }
}

const todayFor = async (userId: string): Promise<string> =>
  todayInZone(await loadUserTimezone(userId));

const uniqueDays = (days: readonly number[]): number[] =>
  [...new Set(days)].sort((a, b) => a - b);

/** The race a distance in kilometres stands for, within a tenth. */
const raceOfLength = (km: number | null | undefined): RaceDistance | null =>
  km
    ? (RACE_DISTANCES.find((d) => Math.abs(RACE_KM[d] - km) < 0.11) ?? null)
    : null;

/** A block sets lifting days only when it is clear on which plan. */
async function liftingPlanFor(
  userId: string,
  today: string
): Promise<SeasonPlanResponse['lifting_plan']> {
  const plans = await getRotatingPlans(userId, today);
  return plans.length === 1 ? (plans[0] ?? null) : null;
}

async function getSeasonPlan(userId: string): Promise<SeasonPlanResponse> {
  const today = await todayFor(userId);
  const [season, goals, test, lifting_plan] = await Promise.all([
    getSeason(userId),
    getRunGoals(userId),
    getLatestFitnessTest(userId),
    liftingPlanFor(userId, today),
  ]);
  const upcoming = goals?.race_date && goals.race_date > today ? goals : null;
  return {
    season,
    defaults: {
      race_date: upcoming?.race_date ?? null,
      race_distance: raceOfLength(upcoming?.race_distance_km),
      level: test ? levelFromFiveK(test.paces.equivalent5kSeconds) : null,
    },
    lifting_plan,
  };
}

const toDrafts = (blocks: SeasonBlocksInput): SeasonBlockDraft[] =>
  blocks.map((block) => ({
    programId: block.program_id,
    startDay: block.start_date,
    runDays: uniqueDays(block.run_days),
    ...(block.lifting_days && { liftingDays: uniqueDays(block.lifting_days) }),
  }));

/**
 * What a request would plan, as of the person's today. Saves nothing. Blocks
 * the person chose take the place of the suggested ones.
 */
async function previewSeasonPlan(
  userId: string,
  body: CreateSeasonPlanBody
): Promise<SeasonPlan> {
  const today = await todayFor(userId);
  const plan = buildSeasonPlan({
    distance: body.race_distance,
    level: body.level,
    raceDay: body.race_date,
    today,
    runDays: body.run_days,
  });
  if (plan.problem || !body.blocks) return plan;
  const blocks = arrangeSeason(toDrafts(body.blocks), {
    distance: body.race_distance,
    level: body.level,
    raceDay: body.race_date,
    from: today,
  });
  if (!blocks) throw new SeasonBlocksDoNotFitError();
  return { ...plan, blocks };
}

/** Plans the season, in place of the one there is, and counts down to its race. */
async function createSeasonPlan(
  userId: string,
  body: CreateSeasonPlanBody
): Promise<SeasonPlanResponse> {
  const plan = await previewSeasonPlan(userId, body);
  if (plan.problem) throw new SeasonNotPossibleError(plan);
  // The season and the race it leads to are saved together.
  await replaceSeason(
    userId,
    {
      distance: body.race_distance,
      level: body.level,
      blocks: plan.blocks,
      liftingDays: uniqueDays(body.lifting_days ?? []),
    },
    {
      race_date: body.race_date,
      race_distance_km: RACE_KM[body.race_distance],
    }
  );
  return getSeasonPlan(userId);
}

/** The person's choice of blocks still to come, on the calendar. */
function arrangeWaiting(
  season: PlannedSeason,
  blocks: SeasonBlocksInput,
  today: string
): SeasonBlock[] {
  const arranged = arrangeSeason(
    toDrafts(blocks),
    seasonToEdit(season, today).frame
  );
  if (!arranged) throw new SeasonBlocksDoNotFitError();
  return arranged;
}

/** What `changeSeasonBlocks` would save. Saves nothing. */
async function previewSeasonBlocks(
  userId: string,
  body: ChangeSeasonBlocksBody
): Promise<SeasonBlock[]> {
  const season = await getSeason(userId);
  const waiting = season?.blocks.filter((b) => b.status === 'waiting') ?? [];
  if (!season || waiting.map((b) => b.id).join() !== body.waiting.join()) {
    throw new SeasonBlockChangedError();
  }
  return arrangeWaiting(season, body.blocks, await todayFor(userId));
}

/** Changes the blocks still to come: their programs, days and number. */
async function changeSeasonBlocks(
  userId: string,
  body: ChangeSeasonBlocksBody
): Promise<SeasonPlanResponse> {
  const today = await todayFor(userId);
  const changed = await replaceWaitingBlocks(userId, body.waiting, (season) =>
    arrangeWaiting(season, body.blocks, today)
  );
  if (!changed) throw new SeasonBlockChangedError();
  return getSeasonPlan(userId);
}

async function skipSeasonBlock(
  userId: string,
  id: string
): Promise<SeasonPlanResponse> {
  if (!(await skipBlock(userId, id))) throw new SeasonBlockChangedError();
  return getSeasonPlan(userId);
}

async function deleteSeasonPlan(userId: string): Promise<SeasonPlanResponse> {
  await deleteSeason(userId);
  return getSeasonPlan(userId);
}

const DEFAULT_TITLES: NonNullable<StartSeasonBlockBody['titles']> = {
  plan: 'Race plan',
  easy: 'Easy run',
  long: 'Long run',
  tempo: 'Tempo run',
  intervals: 'Intervals',
  shakeout: 'Shake-out run',
  race: 'Race day',
};

/** The run program a block turns into on the day it starts. */
function programFor(
  block: SeasonBlockResponse,
  season: PlannedSeason,
  {
    today,
    titles = DEFAULT_TITLES,
    fiveKSeconds,
  }: {
    today: string;
    titles?: StartSeasonBlockBody['titles'];
    fiveKSeconds: number | null;
  }
): BlockProgram {
  const schedule = {
    enabled: true,
    next_index: 0,
    start_date: null,
    // A block started after its last day has no day left to aim for.
    end_date: block.end_date > today ? block.end_date : null,
    run_days: block.run_days,
  };
  if (block.kind === 'program') {
    return {
      program: { ...schedule, program_id: block.program_id ?? undefined },
    };
  }
  const distance = season.race_distance;
  // The longer runs of the blocks before it are a better start, but no reason
  // to expect a faster race: that takes a test.
  const level = levelAfterPrograms(
    season.level,
    season.blocks.flatMap((b) =>
      b.status === 'started' && b.program_id ? [b.program_id] : []
    )
  );
  const pace =
    fiveKSeconds === null
      ? null
      : racePaceFromFiveK(fiveKSeconds, RACE_KM[distance]);
  const plan = buildRacePlan({
    distance,
    level,
    raceDay: season.race_date,
    today,
    runDays: block.run_days,
    racePaceSecondsPerKm: pace ?? RACE_PACE[season.level],
    titles,
  });
  return {
    custom: { name: titles.plan, activity: 'run', workouts: plan.workouts },
    program: {
      ...schedule,
      start_date: plan.startDay > today ? plan.startDay : null,
      end_date: plan.endDay,
      run_days: plan.runDays,
    },
  };
}

/** Puts the rotating plan on the block's lifting days. */
async function applyLiftingDays(
  userId: string,
  days: readonly number[],
  today: string
): Promise<StartSeasonBlockResponse['lifting']> {
  if (days.length === 0) return 'unchanged';
  try {
    const plan = await liftingPlanFor(userId, today);
    if (!plan || uniqueDays(plan.training_days).join() === days.join()) {
      return 'unchanged';
    }
    await workoutPlanTemplateService.updateWorkoutPlanTemplate(
      userId,
      plan.id,
      { training_days: [...days] }
    );
    return 'changed';
  } catch (error) {
    // The program has started; the days can still be set by hand.
    log('error', '[Season Plan] Could not change the lifting days:', error);
    return 'failed';
  }
}

/** Starts the next block, in place of the program being followed. */
async function startSeasonBlock(
  userId: string,
  id: string,
  body: StartSeasonBlockBody
): Promise<StartSeasonBlockResponse> {
  const today = await todayFor(userId);
  const season = await getSeason(userId);
  if (!season || season.race_date < today) throw new SeasonBlockChangedError();
  const test = await getLatestFitnessTest(userId);
  const block = await startBlock(userId, id, (waiting, stored) =>
    programFor(waiting, stored, {
      today,
      titles: body.titles,
      fiveKSeconds: test?.paces.equivalent5kSeconds ?? null,
    })
  );
  if (!block) throw new SeasonBlockChangedError();
  // Under the season lock, and not when a later start came first and has set
  // days of its own, which these must not overwrite. The start has committed,
  // so a failure here, the guard's included, undoes nothing.
  let lifting: StartSeasonBlockResponse['lifting'];
  try {
    lifting =
      (await whileLatestStart(userId, block.id, () =>
        applyLiftingDays(userId, block.lifting_days, today)
      )) ?? 'unchanged';
  } catch (error) {
    log('error', '[Season Plan] Could not change the lifting days:', error);
    lifting = 'failed';
  }
  return { ...(await getSeasonPlan(userId)), lifting };
}

export {
  getSeasonPlan,
  previewSeasonPlan,
  previewSeasonBlocks,
  createSeasonPlan,
  changeSeasonBlocks,
  skipSeasonBlock,
  deleteSeasonPlan,
  startSeasonBlock,
};
export default {
  getSeasonPlan,
  previewSeasonPlan,
  previewSeasonBlocks,
  createSeasonPlan,
  changeSeasonBlocks,
  skipSeasonBlock,
  deleteSeasonPlan,
  startSeasonBlock,
};
