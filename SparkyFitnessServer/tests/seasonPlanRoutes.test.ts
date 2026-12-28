import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import type { PlannedSeason } from '@workspace/shared';

const repo = vi.hoisted(() => ({
  getSeason: vi.fn(),
  replaceSeason: vi.fn(),
  deleteSeason: vi.fn(),
  replaceWaitingBlocks: vi.fn(),
  skipBlock: vi.fn(),
  startBlock: vi.fn(),
  whileLatestStart: vi.fn(),
  getRotatingPlans: vi.fn(),
}));
const mocks = vi.hoisted(() => ({
  getRunGoals: vi.fn(),
  getLatestFitnessTest: vi.fn(),
  updateWorkoutPlanTemplate: vi.fn(),
}));
vi.mock('../models/seasonPlanRepository.js', () => repo);
vi.mock('../models/runGoalRepository.js', () => ({
  getRunGoals: mocks.getRunGoals,
}));
vi.mock('../models/fitnessTestRepository.js', () => ({
  getLatestFitnessTest: mocks.getLatestFitnessTest,
}));
vi.mock('../models/runProgramRepository.js', () => ({
  CustomRunProgramLimitError: class extends Error {},
  getRunProgram: vi.fn(async () => null),
}));
vi.mock('../services/workoutPlanTemplateService.js', () => ({
  default: { updateWorkoutPlanTemplate: mocks.updateWorkoutPlanTemplate },
}));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('@workspace/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@workspace/shared')>()),
  todayInZone: () => '2026-01-05',
}));

import seasonPlanRoutes from '../routes/v2/seasonPlanRoutes.js';
import { CustomRunProgramLimitError } from '../models/runProgramRepository.js';
import { planSeasonInput } from '../ai/tools/schemas/seasonPlan.js';
import { buildSeasonPlanTools } from '../ai/tools/seasonPlanTools.js';

let actingAs = 'owner';
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.userId = 'owner';
  req.authenticatedUserId = actingAs;
  req.originalUserId = actingAs;
  next();
});
app.use('/season', seasonPlanRoutes);

const ID = '11111111-1111-4111-8111-111111111111';
const RACE_ID = '22222222-2222-4222-8222-222222222222';
const season: PlannedSeason = {
  race_date: '2026-05-10',
  race_distance: '10k',
  level: 'some',
  blocks: [
    {
      id: ID,
      kind: 'program',
      program_id: 'fiveToTenK',
      start_date: '2026-01-05',
      end_date: '2026-03-01',
      run_days: [0, 2, 4],
      lifting_days: [1, 3],
      status: 'waiting',
      started_program_id: null,
    },
    {
      id: RACE_ID,
      kind: 'race',
      program_id: null,
      start_date: '2026-03-02',
      end_date: '2026-05-10',
      run_days: [0, 2, 4],
      lifting_days: [],
      status: 'waiting',
      started_program_id: null,
    },
  ],
};
const body = {
  race_date: '2026-05-10',
  race_distance: '10k',
  level: 'some',
  run_days: [2, 4],
  lifting_days: [3, 1, 3],
};

/** Three runs a week and a week later than planned, before the race plan. */
const chosen = [
  {
    program_id: 'fiveToTenK',
    start_date: '2026-01-12',
    run_days: [4, 0, 2],
    lifting_days: [5],
  },
  { program_id: null, start_date: '2026-03-02', run_days: [0, 2, 4] },
];

/** Starts the block at `index` for real, as far as its program. */
const startAt = (index: number, stored = season) =>
  repo.startBlock.mockImplementation(async (_user, _id, programFor) => {
    started = programFor(stored.blocks[index], stored);
    return stored.blocks[index];
  });
let started: {
  custom?: { name: string; workouts: { title?: string }[] };
  program: Record<string, unknown>;
};

beforeEach(() => {
  vi.clearAllMocks();
  actingAs = 'owner';
  repo.getSeason.mockResolvedValue(season);
  repo.getRotatingPlans.mockResolvedValue([
    { id: '7', name: 'Gym', training_days: [5] },
  ]);
  repo.whileLatestStart.mockImplementation(async (_user, _id, work) => work());
  mocks.getRunGoals.mockResolvedValue(null);
  mocks.getLatestFitnessTest.mockResolvedValue(null);
  mocks.updateWorkoutPlanTemplate.mockResolvedValue({});
});

describe('season plan routes', () => {
  it('fills the form from the race in the goals and the last test', async () => {
    mocks.getRunGoals.mockResolvedValue({
      race_date: '2026-05-10',
      race_distance_km: 21.1,
      race_name: 'City',
    });
    mocks.getLatestFitnessTest.mockResolvedValue({
      paces: { equivalent5kSeconds: 30 * 60 },
    });
    const res = await request(app).get('/season');
    expect(res.body.defaults).toEqual({
      race_date: '2026-05-10',
      race_distance: 'half',
      level: 'some',
    });
    mocks.getRunGoals.mockResolvedValue({
      race_date: '2026-01-04',
      race_distance_km: 15,
    });
    expect((await request(app).get('/season')).body.defaults).toMatchObject({
      race_date: null,
      race_distance: null,
    });
  });

  it('names no lifting plan when there are two', async () => {
    repo.getRotatingPlans.mockResolvedValue([
      { id: '7', name: 'A', training_days: [] },
      { id: '8', name: 'B', training_days: [] },
    ]);
    expect((await request(app).get('/season')).body.lifting_plan).toBeNull();
  });

  it('works the blocks out itself and sets the race', async () => {
    const res = await request(app).post('/season').send(body);
    expect(res.status).toBe(200);
    expect(repo.replaceSeason).toHaveBeenCalledWith(
      'owner',
      expect.objectContaining({
        liftingDays: [1, 3],
        blocks: [
          expect.objectContaining({ programId: 'zone2Base' }),
          expect.objectContaining({ kind: 'race', endDay: '2026-05-10' }),
        ],
      }),
      // Saved in the same transaction as the season, which also decides
      // whether the race name stays.
      { race_date: '2026-05-10', race_distance_km: 10 }
    );
  });

  it('saves the blocks the person chose, without overlap', async () => {
    const res = await request(app)
      .post('/season')
      .send({ ...body, blocks: chosen });
    expect(res.status).toBe(200);
    expect(repo.replaceSeason.mock.lastCall![1].blocks).toEqual([
      expect.objectContaining({
        programId: 'fiveToTenK',
        startDay: '2026-01-12',
        endDay: '2026-03-08',
        runDays: [0, 2, 4],
        liftingDays: [5],
      }),
      expect.objectContaining({ kind: 'race', startDay: '2026-03-09' }),
    ]);
  });

  it('changes the blocks still to come, or says they do not fit', async () => {
    let saved: unknown;
    repo.replaceWaitingBlocks.mockImplementation(
      async (_user, _waiting, blocksFor) => {
        saved = blocksFor(season);
        return true;
      }
    );
    const put = (blocks: object[]) =>
      request(app)
        .put('/season/blocks')
        .send({ waiting: [ID, RACE_ID], blocks });
    expect((await put(chosen)).status).toBe(200);
    expect(saved).toHaveLength(2);
    const long = { ...chosen[0], program_id: 'marathon' };
    const res = await put([long, chosen[1]!]);
    expect(res.status).toBe(400);
    expect(res.body.problem).toBe('tooShort');
  });

  it('says how much time a race needs', async () => {
    const res = await request(app)
      .post('/season')
      .send({ ...body, race_date: '2026-02-01' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      problem: 'tooShort',
      min_weeks: 8,
      earliest_race_date: '2026-03-01',
    });
    expect(repo.replaceSeason).not.toHaveBeenCalled();
  });

  it('starts a program block and sets the lifting days', async () => {
    startAt(0);
    const res = await request(app).post(`/season/blocks/${ID}/start`).send({});
    expect(res.body.lifting).toBe('changed');
    expect(started).toEqual({
      program: {
        program_id: 'fiveToTenK',
        enabled: true,
        next_index: 0,
        start_date: null,
        end_date: '2026-03-01',
        run_days: [0, 2, 4],
      },
    });
    expect(mocks.updateWorkoutPlanTemplate).toHaveBeenCalledWith('owner', '7', {
      training_days: [1, 3],
    });
  });

  it('leaves the lifting days alone when a later block started first', async () => {
    startAt(0);
    repo.whileLatestStart.mockResolvedValue(null);
    const res = await request(app).post(`/season/blocks/${ID}/start`).send({});
    expect(res.status).toBe(200);
    expect(res.body.lifting).toBe('unchanged');
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
  });

  it('still says the block started when the guard itself fails', async () => {
    startAt(0);
    repo.whileLatestStart.mockRejectedValue(new Error('no connection'));
    const res = await request(app).post(`/season/blocks/${ID}/start`).send({});
    expect(res.status).toBe(200);
    expect(res.body.lifting).toBe('failed');
  });

  it('still says the block started when the lifting days fail', async () => {
    startAt(0);
    mocks.updateWorkoutPlanTemplate.mockRejectedValue(new Error('no'));
    const res = await request(app).post(`/season/blocks/${ID}/start`).send({});
    expect(res.status).toBe(200);
    expect(res.body.lifting).toBe('failed');
  });

  it('builds the race plan in the names sent, up to race day', async () => {
    startAt(1);
    const titles = {
      plan: 'Wettkampf',
      easy: 'E',
      long: 'L',
      tempo: 'T',
      intervals: 'I',
      shakeout: 'S',
      race: 'R',
    };
    const res = await request(app)
      .post(`/season/blocks/${RACE_ID}/start`)
      .send({ titles });
    expect(res.body.lifting).toBe('unchanged');
    expect(started.custom).toMatchObject({ name: 'Wettkampf' });
    expect(started.custom!.workouts.at(-1)!.title).toBe('R');
    expect(started.program).toMatchObject({ end_date: '2026-05-10' });
    expect(mocks.updateWorkoutPlanTemplate).not.toHaveBeenCalled();
  });

  it('refuses a block that is not next, and a season that is over', async () => {
    repo.startBlock.mockResolvedValue(null);
    repo.skipBlock.mockResolvedValue(false);
    repo.replaceWaitingBlocks.mockResolvedValue(false);
    const base = `/season/blocks/${ID}`;
    expect((await request(app).post(`${base}/start`)).status).toBe(409);
    expect((await request(app).post(`${base}/skip`)).status).toBe(409);
    expect(
      (
        await request(app)
          .put('/season/blocks')
          .send({ waiting: [ID, RACE_ID], blocks: chosen })
      ).status
    ).toBe(409);
    repo.startBlock.mockClear();
    repo.getSeason.mockResolvedValue({ ...season, race_date: '2026-01-04' });
    expect((await request(app).post(`${base}/start`)).status).toBe(409);
    expect(repo.startBlock).not.toHaveBeenCalled();
  });

  it('says when no more programs of their own fit', async () => {
    repo.startBlock.mockRejectedValue(new CustomRunProgramLimitError());
    const res = await request(app).post(`/season/blocks/${RACE_ID}/start`);
    expect(res.status).toBe(400);
  });

  it('checks what is sent', async () => {
    expect((await request(app).post('/season').send({})).status).toBe(400);
    expect((await request(app).post('/season/blocks/x/start')).status).toBe(
      404
    );
    const [first, race] = chosen;
    for (const blocks of [
      [],
      [first],
      [race, first],
      [race, race],
      [{ ...first, program_id: 'nope' }, race],
      [{ ...first, run_days: [1] }, race],
      [{ ...first, run_days: [1, 7] }, race],
    ]) {
      const res = await request(app)
        .put('/season/blocks')
        .send({ waiting: [ID], blocks });
      expect(res.status).toBe(400);
      expect(
        (
          await request(app)
            .post('/season')
            .send({ ...body, blocks })
        ).status
      ).toBe(400);
    }
    expect(repo.replaceWaitingBlocks).not.toHaveBeenCalled();
  });

  it('is for the person themselves only', async () => {
    actingAs = 'someone-else';
    expect((await request(app).get('/season')).status).toBe(403);
    expect((await request(app).post('/season').send(body)).status).toBe(403);
  });
});

describe('sparky_plan_season', () => {
  const call = async (args: object): Promise<string> =>
    String(
      await buildSeasonPlanTools('owner', 'UTC').sparky_plan_season.execute?.(
        args as never,
        { toolCallId: 't', messages: [] } as never
      )
    );
  const create = {
    ...body,
    action: 'create_season_plan',
    run_days: ['tue', 'Thu'],
  };

  it('reads the season and says what is due', async () => {
    const text = await call({});
    expect(text).toContain('fiveToTenK');
    expect(text).toContain('lifts on Mon, Wed');
    expect(text).toContain(`time to start the next block: ${ID}`);
  });
  it('saves nothing until the person agreed', async () => {
    const preview = await call(create);
    expect(preview).toContain('zone2Base: 2026-01-05 to');
    expect(preview).toContain('runs on Sun, Tue, Thu');
    // The season's lifting days show, as every block takes them when saved.
    expect(preview).toContain('lifts on Mon, Wed');
    expect(preview).toContain('Nothing was saved');
    expect(repo.replaceSeason).not.toHaveBeenCalled();
    expect(await call({ ...create, confirmed: true })).toContain(
      'Season planned'
    );
    expect(repo.replaceSeason).toHaveBeenCalled();
  });
  it("previews blocks of the person's choice", async () => {
    const preview = { ...create, action: 'preview_season_plan' };
    expect(await call({ ...preview, blocks: chosen })).toContain(
      'fiveToTenK: 2026-01-12 to 2026-03-08'
    );
    expect(
      await call({
        ...preview,
        blocks: [{ ...chosen[0], program_id: 'marathon' }, chosen[1]],
      })
    ).toContain('do not fit');
  });
  it('takes the race plan from a client that cannot send null', async () => {
    const [first, race] = chosen;
    const { program_id: _none, ...left } = race!;
    for (const block of [
      left,
      ...['', 'null', 'race', 'Race plan', 'race_plan'].map((program_id) => ({
        ...left,
        program_id,
      })),
    ]) {
      const args = { ...create, blocks: [first, block] };
      // Both the published schema, which MCP checks first, and the strict one.
      expect(planSeasonInput.safeParse(args).success).toBe(true);
      expect(await call(args), JSON.stringify(block)).toContain('- race plan:');
    }
    // A program left out anywhere else is still a mistake.
    expect(
      await call({ ...create, blocks: [{ ...first, program_id: '' }, race] })
    ).toContain('The race plan has to be the last block');
  });
  it('says when there is too little time', async () => {
    const text = await call({
      ...create,
      race_date: '2026-02-01',
      confirmed: true,
    });
    expect(text).toContain('earliest race day is 2026-03-01');
  });
  it('changes a saved season only when confirmed', async () => {
    const change = {
      action: 'change_season_blocks',
      waiting: [ID, RACE_ID],
      blocks: chosen,
    };
    const preview = await call(change);
    expect(preview).toContain('fiveToTenK: 2026-01-12 to 2026-03-08');
    expect(preview).toContain('lifts on Fri');
    expect(preview).toContain('Nothing was saved');
    expect(repo.replaceWaitingBlocks).not.toHaveBeenCalled();
    repo.replaceWaitingBlocks.mockResolvedValue(true);
    expect(await call({ ...change, confirmed: true })).toContain(
      'The season was changed'
    );
    expect(repo.replaceWaitingBlocks).toHaveBeenCalledWith(
      'owner',
      [ID, RACE_ID],
      expect.any(Function)
    );
    // Blocks left out would be lost, so an incomplete list is refused.
    expect(await call({ ...change, waiting: [ID] })).toContain(
      'Call get_season_plan again'
    );
  });
  it('skips a block only when confirmed', async () => {
    const skip = { action: 'skip_season_block', block_id: ID };
    expect(await call(skip)).toContain('Nothing was changed');
    expect(repo.skipBlock).not.toHaveBeenCalled();
    repo.skipBlock.mockResolvedValue(true);
    expect(await call({ ...skip, confirmed: true })).toContain('was skipped');
    repo.skipBlock.mockResolvedValue(false);
    expect(await call({ ...skip, confirmed: true })).toContain(
      'the race plan cannot be skipped'
    );
  });
  it('starts a block only when confirmed', async () => {
    const start = { action: 'start_season_block', block_id: ID };
    expect(await call(start)).toContain('Nothing was changed');
    expect(repo.startBlock).not.toHaveBeenCalled();
    startAt(0);
    expect(await call({ ...start, confirmed: true })).toContain(
      'lifting days were changed too'
    );
    repo.startBlock.mockResolvedValue(null);
    expect(await call({ ...start, confirmed: true })).toContain(
      'Call get_season_plan again'
    );
  });
});
