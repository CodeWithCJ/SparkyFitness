import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  listCustomRunPrograms: vi.fn(),
  createCustomRunProgram: vi.fn(),
  updateCustomRunProgram: vi.fn(),
  deleteCustomRunProgram: vi.fn(),
  getRunProgram: vi.fn(),
  upsertRunProgram: vi.fn(),
  upsertRunGoals: vi.fn(),
  getRunGoalsWithProgress: vi.fn(),
}));
vi.mock('../models/runProgramRepository.js', () => ({
  ...mocks,
  adjustRunProgram: vi.fn(),
  CustomRunProgramLimitError: class extends Error {},
  CustomRunProgramStaleError: class extends Error {},
  InvalidRunProgramScheduleError: class extends Error {},
  UnknownRunProgramError: class extends Error {},
}));
vi.mock('../models/runGoalRepository.js', () => ({
  upsertRunGoals: mocks.upsertRunGoals,
  InvalidRunGoalsError: class extends Error {},
}));
vi.mock('../services/runGoalService.js', () => ({
  getRunGoalsWithProgress: mocks.getRunGoalsWithProgress,
}));
vi.mock('../models/fitnessTestRepository.js', () => ({
  listFitnessTests: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import type { CustomRunProgramInput } from '@workspace/shared';
import {
  CustomRunProgramLimitError,
  CustomRunProgramStaleError,
  UnknownRunProgramError,
} from '../models/runProgramRepository.js';
import { InvalidRunGoalsError } from '../models/runGoalRepository.js';
import { buildRunProgramTools } from '../ai/tools/runProgramTools.js';
import { normalizeToolArguments } from '../ai/tools/normalizeToolArguments.js';
import { getChatApprovalSummary } from '../ai/chatApprovalSummary.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

const tool = buildRunProgramTools('user-1', 'UTC').sparky_manage_run_program;
const run = (args: Record<string, unknown>) =>
  (tool.execute as (a: unknown, o: unknown) => Promise<string>)(args, toolOpts);

const ID = '11111111-1111-4111-8111-111111111111';
const VERSION = '2026-10-10T08:00:00.123Z';
const row = (input: CustomRunProgramInput) => ({
  id: ID,
  ...input,
  created_at: VERSION,
  updated_at: VERSION,
});
const easy = (title: string, seconds: number) => ({
  title,
  plan: {
    style: 'runWalk' as const,
    steps: [{ kind: 'work' as const, seconds }],
  },
});
const saved = row({
  name: 'Hills',
  activity: 'run',
  workouts: [easy('One', 600), easy('Two', 1200), easy('Three', 1800)],
});
const hills = {
  title: 'Week 1: hills',
  style: 'fastEasy',
  steps: [
    { kind: 'warmup', minutes: 10 },
    {
      repeat: 6,
      steps: [
        { kind: 'work', seconds: 45, effort: 'hill' },
        { kind: 'recovery', minutes: 1.5 },
      ],
    },
    { kind: 'work', distance_m: 1000, pace: '4:50-5:10' },
    { kind: 'work', distance_mi: 1, heart_rate: '130-145' },
    { kind: 'cooldown', minutes: 5 },
  ],
};
const create = {
  action: 'create_own_run_program',
  name: 'Hill block',
  workouts: [hills],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.listCustomRunPrograms.mockResolvedValue([saved]);
  mocks.getRunProgram.mockResolvedValue(null);
  mocks.createCustomRunProgram.mockImplementation(async (_u, input) =>
    row(input)
  );
  mocks.updateCustomRunProgram.mockImplementation(async (_u, _id, input) =>
    row(input)
  );
  mocks.deleteCustomRunProgram.mockResolvedValue(true);
});

describe("the person's own run programs", () => {
  it('refuses repeats that unroll past the step limit', async () => {
    const steps = Array.from({ length: 10 }, () => ({
      kind: 'work',
      seconds: 30,
    }));
    const big = { ...hills, steps: [{ repeat: 30, steps }] };
    expect(await run({ ...create, workouts: [big] })).toContain('Error [');
    expect(mocks.createCustomRunProgram).not.toHaveBeenCalled();
  });

  it('shows a new program first and saves it after a yes', async () => {
    const preview = await run(create);
    expect(preview).toContain(
      '1. Week 1: hills, 43 min: warmup 10:00 min, 6x(work 0:45 min hill, recovery 1:30 min), work 1000 m pace 4:50-5:10/km, work 1 mi heart rate 130-145, cooldown 5:00 min'
    );
    expect(preview).toContain('Nothing was changed');
    expect(mocks.createCustomRunProgram).not.toHaveBeenCalled();

    expect(await run({ ...create, confirmed: true })).toContain(
      `program_id custom:${ID}`
    );
    const input = mocks.createCustomRunProgram.mock.calls[0]?.[1];
    expect(input).toMatchObject({ name: 'Hill block', activity: 'run' });
    const { style, steps } = input.workouts[0].plan;
    expect(style).toBe('fastEasy');
    expect(steps).toHaveLength(16);
    expect(steps[13]).toEqual({
      kind: 'work',
      meters: 1000,
      seconds: 300,
      pace: { minSecondsPerKm: 290, maxSecondsPerKm: 310 },
    });
    expect(steps[14]).toMatchObject({ meters: 1609, unit: 'mi' });
  });

  it('refuses steps the app could not follow', async () => {
    const bad = (step: object) =>
      run({ ...create, workouts: [{ steps: [step] }], confirmed: true });
    for (const step of [
      { kind: 'work' },
      { kind: 'work', minutes: 5, distance_m: 400 },
      { kind: 'warmup', minutes: 5, pace: '6:00-6:30' },
      { kind: 'work', minutes: 5, pace: '6:30-6:00' },
      { kind: 'work', minutes: 5, incline: 4 },
    ]) {
      expect(await bad(step), JSON.stringify(step)).toContain(
        'Error [VALIDATION'
      );
    }
    expect(mocks.createCustomRunProgram).not.toHaveBeenCalled();
  });

  it('says when no more programs can be kept', async () => {
    mocks.createCustomRunProgram.mockRejectedValue(
      new CustomRunProgramLimitError()
    );
    expect(await run({ ...create, confirmed: true })).toContain(
      'Nothing was saved'
    );
  });

  it('lists them and shows one with its version', async () => {
    expect(await run({ action: 'list_own_run_programs' })).toContain(
      `Hills (program_id custom:${ID}): 3 workouts`
    );
    expect(
      await run({ action: 'get_own_run_program', program_id: `custom:${ID}` })
    ).toContain(`program_version ${VERSION}`);
    mocks.listCustomRunPrograms.mockResolvedValue([]);
    expect(
      await run({ action: 'get_own_run_program', program_id: ID })
    ).toContain('no program of their own');
  });

  it('changes, removes and adds single workouts by the number shown', async () => {
    const update = {
      action: 'update_own_run_program',
      program_id: `custom:${ID}`,
      program_version: VERSION,
      edits: [
        // No workout removes it, for a client that cannot send null.
        { number: 1 },
        {
          number: 2,
          workout: { title: 'New', steps: [{ kind: 'work', minutes: 25 }] },
        },
        {
          number: 4,
          workout: { title: 'Four', steps: [{ kind: 'work', minutes: 30 }] },
        },
      ],
    };
    mocks.getRunProgram.mockResolvedValue({ program_id: `custom:${ID}` });
    expect(await run(update)).toContain('their copy changes too');
    expect(mocks.updateCustomRunProgram).not.toHaveBeenCalled();
    await run({ ...update, confirmed: true });
    const input = mocks.updateCustomRunProgram.mock.calls[0]?.[2];
    expect(input.workouts.map((w: { title: string }) => w.title)).toEqual([
      'New',
      'Three',
      'Four',
    ]);
    // Untouched workouts go back exactly as they were.
    expect(input.workouts[1]).toEqual(saved.workouts[2]);

    expect(
      await run({ ...update, edits: [{ number: 5, workout: null }] })
    ).toContain('has 3 workouts');
    expect(
      await run({ ...update, program_version: 'older', confirmed: true })
    ).toContain('saved since it was read');
    expect(mocks.updateCustomRunProgram).toHaveBeenCalledTimes(1);
  });

  it('does not overwrite a program saved while the change was being made', async () => {
    mocks.updateCustomRunProgram.mockRejectedValue(
      new CustomRunProgramStaleError()
    );
    const edit = {
      action: 'update_own_run_program',
      program_id: `custom:${ID}`,
      program_version: VERSION,
      edits: [{ number: 1 }],
      confirmed: true,
    };
    expect(await run(edit)).toContain('saved since it was read');
    // The version the person read goes to the save, which checks it under the lock.
    expect(mocks.updateCustomRunProgram.mock.calls.at(-1)?.[4]).toBe(VERSION);
  });

  it('deletes one only when confirmed', async () => {
    const remove = { action: 'delete_own_run_program', program_id: ID };
    expect(await run(remove)).toContain('cannot be undone');
    expect(mocks.deleteCustomRunProgram).not.toHaveBeenCalled();
    expect(await run({ ...remove, confirmed: true })).toContain(
      '"Hills" was deleted'
    );
  });

  it('names the program on the approval card', async () => {
    const summary = (action: string) =>
      getChatApprovalSummary(
        'sparky_manage_run_program',
        { action, program_id: `custom:${ID}` },
        'user-1'
      );
    expect(await summary('delete_own_run_program')).toEqual({
      text: 'Run program: Hills',
      kind: 'delete',
    });
    expect(await summary('update_own_run_program')).toEqual({
      text: 'Run program: Hills',
      kind: 'change',
    });
    expect(
      await getChatApprovalSummary(
        'sparky_manage_run_program',
        { action: 'set_running_goals', race_date: null },
        'user-1'
      )
    ).toEqual({ text: 'Clear the race in your running goals', kind: 'change' });
  });

  it('names a clear and a new value together on the approval card', async () => {
    expect(
      await getChatApprovalSummary(
        'sparky_manage_run_program',
        {
          action: 'set_running_goals',
          race_date: 'none',
          weekly_distance_km: 50,
        },
        'user-1'
      )
    ).toEqual({
      text: 'Change your running goals: weekly distance 50 km, clear the race',
      kind: 'change',
    });
  });

  it('says so when a program to start does not exist', async () => {
    mocks.upsertRunProgram.mockRejectedValue(new UnknownRunProgramError());
    expect(
      await run({
        action: 'start_run_program',
        program_id: `custom:${ID}`,
        confirmed: true,
      })
    ).toContain('no such program');
  });
});

describe('running goals', () => {
  const goals = {
    goals: {
      weekly_distance_km: 40,
      race_name: 'City Half',
      race_date: '2027-05-02',
      race_distance_km: 21.0975,
      updated_at: VERSION,
    },
    progress: {
      week_start: '2026-10-12',
      week_end: '2026-10-18',
      week_distance_km: 12,
      run_count: 2,
      weekly_percent: 30,
      days_left_in_week: 4,
      daily_needed_km: 7,
      race_days_left: 200,
    },
  };
  beforeEach(() => mocks.getRunGoalsWithProgress.mockResolvedValue(goals));

  it('reads them', async () => {
    const text = await run({ action: 'get_running_goals' });
    expect(text).toContain('Weekly distance: 40 km');
    expect(text).toContain('12 km in 2 runs, 30% of the target');
    expect(text).toContain(
      'Race: City Half, 21.1 km, on 2027-05-02 (200 days left)'
    );
  });

  it('changes only the fields given, when confirmed', async () => {
    const set = { action: 'set_running_goals', race_date: '2027-05-09' };
    expect(await run(set)).toContain('race day 2027-05-09');
    expect(mocks.upsertRunGoals).not.toHaveBeenCalled();
    await run({ ...set, confirmed: true });
    expect(mocks.upsertRunGoals).toHaveBeenCalledWith(
      'user-1',
      { race_date: '2027-05-09' },
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      'user-1'
    );
    expect(await run({ action: 'set_running_goals' })).toContain('Error [');
  });

  it('clears the whole race with its day', async () => {
    await run({
      action: 'set_running_goals',
      race_date: null,
      confirmed: true,
    });
    expect(mocks.upsertRunGoals).toHaveBeenCalledWith(
      'user-1',
      { race_date: null, race_name: null, race_distance_km: null },
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      'user-1'
    );
  });

  it('takes "none" for null and leaves a blank alone', async () => {
    const set = { action: 'set_running_goals', confirmed: true };
    await run({ ...set, race_date: 'none', weekly_distance_km: '' });
    expect(mocks.upsertRunGoals.mock.calls[0]?.[1]).toEqual({
      race_date: null,
      race_name: null,
      race_distance_km: null,
    });
    expect(await run({ ...set, race_date: '' })).toContain('Error [');
    expect(mocks.upsertRunGoals).toHaveBeenCalledTimes(1);
  });

  it('clears the race with none once the normalizer has dropped the nulls', async () => {
    const normalized = normalizeToolArguments('sparky_manage_run_program', {
      action: 'set_running_goals',
      race_date: 'none',
      race_name: null,
      confirmed: true,
    });
    expect(normalized).toEqual({
      action: 'set_running_goals',
      race_date: 'none',
      confirmed: true,
    });
    await run(normalized as Record<string, unknown>);
    expect(mocks.upsertRunGoals.mock.calls[0]?.[1]).toEqual({
      race_date: null,
      race_name: null,
      race_distance_km: null,
    });
  });

  it('says when a race has no day', async () => {
    mocks.upsertRunGoals.mockRejectedValue(
      new InvalidRunGoalsError('A race name or distance needs a race day.')
    );
    expect(
      await run({
        action: 'set_running_goals',
        race_name: 'City Half',
        confirmed: true,
      })
    ).toContain('needs a race day');
  });
});
