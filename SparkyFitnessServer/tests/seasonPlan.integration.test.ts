import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addDays,
  findProgram,
  todayInZone,
  type SeasonPlanResponse,
} from '@workspace/shared';
import { endPool, getSystemClient } from '../db/poolManager.js';
import { getRunGoals } from '../models/runGoalRepository.js';
import {
  getRunProgram,
  listCustomRunPrograms,
  upsertRunProgram,
} from '../models/runProgramRepository.js';
import seasonPlanService, {
  SeasonBlockChangedError,
  SeasonBlocksDoNotFitError,
  SeasonNotPossibleError,
} from '../services/seasonPlanService.js';

/**
 * A season from planning to its race block on a real database: the blocks, the
 * run program and the lifting plan's days change together with the block.
 * Runs only against a database named *_test, like the other integration tests.
 */
async function dbReachable(): Promise<boolean> {
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (
    !process.env.SPARKY_FITNESS_DB_HOST ||
    !process.env.SPARKY_FITNESS_APP_DB_USER
  )
    return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_APP_DB_USER,
    password: process.env.SPARKY_FITNESS_APP_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  try {
    await probe.connect();
    await probe.query('SELECT id FROM public.training_blocks LIMIT 0');
    return true;
  } catch (error) {
    // CI needs the suite to run, so a database that cannot be used fails it.
    if (process.env.REQUIRE_TEST_DB === '1') throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await dbReachable();
const OWNER = '00000000-0000-4000-b509-000000000001';
const TODAY = todayInZone('UTC');
const RACE = addDays(TODAY, 30 * 7 - 1);
const body = {
  race_date: RACE,
  race_distance: 'half' as const,
  level: 'some' as const,
  run_days: [0, 2, 4, 6],
  lifting_days: [3, 1],
};

describe.runIf(RUN)('season plan', () => {
  let sys: pg.PoolClient;
  const clear = () =>
    sys.query('DELETE FROM public."user" WHERE id = $1', [OWNER]);
  const trainingDays = async () =>
    (
      await sys.query(
        'SELECT training_days FROM workout_plan_templates WHERE user_id = $1',
        [OWNER]
      )
    ).rows[0].training_days;

  beforeAll(async () => {
    sys = await getSystemClient();
    await clear();
    await sys.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [OWNER, 'season-plan@example.test']
    );
    await sys.query(
      `INSERT INTO workout_plan_templates
         (user_id, plan_name, start_date, is_active, schedule_type, training_days)
       VALUES ($1, 'Rotation', $2, TRUE, 'sequential', '{5}')`,
      [OWNER, TODAY]
    );
  });
  afterAll(async () => {
    await clear();
    sys.release();
    await endPool();
  });

  const waiting = ({ season }: SeasonPlanResponse) =>
    season!.blocks.filter((b) => b.status === 'waiting');

  it('refuses a race that is too close and saves nothing', async () => {
    await expect(
      seasonPlanService.createSeasonPlan(OWNER, {
        ...body,
        race_date: addDays(TODAY, 40),
      })
    ).rejects.toThrow(SeasonNotPossibleError);
    const { season, lifting_plan } =
      await seasonPlanService.getSeasonPlan(OWNER);
    expect(season).toBeNull();
    expect(lifting_plan).toMatchObject({
      name: 'Rotation',
      training_days: [5],
    });
  });

  it('plans, edits, starts and finishes a season', async () => {
    let plan = await seasonPlanService.createSeasonPlan(OWNER, body);
    expect(plan.season).toMatchObject({
      race_date: RACE,
      race_distance: 'half',
      level: 'some',
    });
    expect(await getRunGoals(OWNER)).toMatchObject({
      race_date: RACE,
      // Stored to two decimals, and still read back as a half below.
      race_distance_km: 21.1,
    });
    expect(plan.defaults).toMatchObject({
      race_date: RACE,
      race_distance: 'half',
    });
    const [first, second, race] = plan.season!.blocks;
    expect([first, second, race].map((b) => b!.program_id)).toEqual([
      'zone2Base4',
      'fiveToTenK',
      null,
    ]);
    // Planning starts nothing.
    expect(await getRunProgram(OWNER)).toBeNull();
    expect(await trainingDays()).toEqual([5]);

    // Only the next one can be started.
    await expect(
      seasonPlanService.startSeasonBlock(OWNER, second!.id, {})
    ).rejects.toThrow(SeasonBlockChangedError);

    // Two taps at once start it once.
    const starts = await Promise.allSettled([
      seasonPlanService.startSeasonBlock(OWNER, first!.id, {}),
      seasonPlanService.startSeasonBlock(OWNER, first!.id, {}),
    ]);
    expect(starts.map((s) => s.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(await getRunProgram(OWNER)).toMatchObject({
      program_id: 'zone2Base4',
      enabled: true,
      next_index: 0,
      run_days: first!.run_days,
      end_date: first!.end_date,
    });
    expect(await trainingDays()).toEqual([1, 3]);

    // What is still to come can change, but not from an outdated view.
    const blocks = [
      {
        program_id: 'fiveToTenK',
        start_date: second!.start_date,
        run_days: [6, 2],
        lifting_days: [5],
      },
      {
        program_id: null,
        start_date: race!.start_date,
        run_days: race!.run_days,
      },
    ];
    await expect(
      seasonPlanService.changeSeasonBlocks(OWNER, {
        waiting: [first!.id, second!.id, race!.id],
        blocks,
      })
    ).rejects.toThrow(SeasonBlockChangedError);
    await expect(
      seasonPlanService.changeSeasonBlocks(OWNER, {
        waiting: [second!.id, race!.id],
        blocks: [{ ...blocks[0]!, program_id: 'marathon' }, blocks[1]!],
      })
    ).rejects.toThrow(SeasonBlocksDoNotFitError);
    plan = await seasonPlanService.changeSeasonBlocks(OWNER, {
      waiting: [second!.id, race!.id],
      blocks,
    });
    expect(plan.season!.blocks[0]).toMatchObject({
      id: first!.id,
      status: 'started',
    });
    const [changed, raceBlock] = waiting(plan);
    expect(changed).toMatchObject({
      program_id: 'fiveToTenK',
      run_days: [2, 6],
      lifting_days: [5],
    });
    expect(raceBlock).toMatchObject({
      lifting_days: [1, 3],
      end_date: RACE,
    });
    expect(raceBlock!.start_date > changed!.end_date).toBe(true);
    expect(plan.season).toMatchObject({
      race_date: RACE,
      race_distance: 'half',
      level: 'some',
    });

    plan = await seasonPlanService.skipSeasonBlock(OWNER, changed!.id);
    expect(waiting(plan).map((b) => b.id)).toEqual([raceBlock!.id]);
    await expect(
      seasonPlanService.skipSeasonBlock(OWNER, raceBlock!.id)
    ).rejects.toThrow(SeasonBlockChangedError);

    // A program that was finished earlier does not count as progress here.
    await upsertRunProgram(OWNER, { program_id: 'walkFit', enabled: true });
    const started = await seasonPlanService.startSeasonBlock(
      OWNER,
      raceBlock!.id,
      {
        titles: {
          plan: 'Halbmarathon',
          easy: 'Locker',
          long: 'Lang',
          tempo: 'Tempo',
          intervals: 'Intervalle',
          shakeout: 'Auflockern',
          race: 'Renntag',
        },
      }
    );
    expect(started.lifting).toBe('unchanged');
    expect(await trainingDays()).toEqual([1, 3]);
    const program = await getRunProgram(OWNER);
    expect(program).toMatchObject({
      name: 'Halbmarathon',
      program_id: started.season!.blocks[2]!.started_program_id,
      end_date: RACE,
      run_days: raceBlock!.run_days,
    });
    expect(program!.workouts!.at(-1)!.title).toBe('Renntag');
    expect(await listCustomRunPrograms(OWNER)).toHaveLength(1);

    plan = await seasonPlanService.deleteSeasonPlan(OWNER);
    expect(plan.season).toBeNull();
    expect(await getRunProgram(OWNER)).toMatchObject({ enabled: true });
    expect(findProgram('zone2Base4')).toBeDefined();
  });

  it('starts nothing when the program cannot be saved', async () => {
    await sys.query(
      `INSERT INTO custom_run_programs (user_id, name, activity, workouts)
       SELECT $1, 'Mine ' || n, 'run', '[]'::jsonb FROM generate_series(1, 30) n`,
      [OWNER]
    );
    const plan = await seasonPlanService.createSeasonPlan(OWNER, {
      ...body,
      race_date: addDays(TODAY, 12 * 7 - 1),
    });
    expect(plan.season!.blocks).toHaveLength(1);
    const before = await getRunProgram(OWNER);
    await expect(
      seasonPlanService.startSeasonBlock(OWNER, plan.season!.blocks[0]!.id, {})
    ).rejects.toThrow();
    expect(await getRunProgram(OWNER)).toEqual(before);
    expect(waiting(await seasonPlanService.getSeasonPlan(OWNER))).toHaveLength(
      1
    );
  });
});
