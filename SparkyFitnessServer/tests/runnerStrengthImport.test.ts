import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getRunProgramFixture, runPlan } from './helpers/runnerStrength.js';
import { getRunGoals } from '../models/runGoalRepository.js';
import { getRunProgram } from '../models/runProgramRepository.js';
import { importWorkoutProgram } from '../services/workoutProgramService.js';
import { loadRunnerSchedule } from '../services/runnerStrengthService.js';
import { importWorkoutSplit } from '../services/workoutSplitService.js';
import workoutPlanTemplateService from '../services/workoutPlanTemplateService.js';
import workoutPresetService from '../services/workoutPresetService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/runGoalRepository.js', () => ({ getRunGoals: vi.fn() }));
vi.mock('../models/runProgramRepository.js', () => ({
  getRunProgram: vi.fn(),
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: {
    getUserPreferences: vi.fn(async () => ({ first_day_of_week: 1 })),
  },
}));
vi.mock('../utils/timezoneLoader.js', async (original) => ({
  ...(await original<typeof import('../utils/timezoneLoader.js')>()),
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));
vi.mock('../services/workoutProgramService.js', () => ({
  importWorkoutProgram: vi.fn(),
  WorkoutProgramExercisesUnavailableError: class extends Error {},
}));
vi.mock('../services/workoutPlanTemplateService.js', () => ({
  default: { deleteWorkoutPlanTemplate: vi.fn() },
}));
vi.mock('../services/workoutPresetService.js', () => ({
  default: { deleteWorkoutPreset: vi.fn() },
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const importProgram = vi.mocked(importWorkoutProgram);

const goals = (raceDate: string | null) =>
  ({ race_date: raceDate }) as Awaited<ReturnType<typeof getRunGoals>>;

const request = {
  planName: 'Runner',
  sessionNames: { runner_a: 'Strength A', runner_b: 'Strength B' },
  activate: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date('2027-01-04T12:00:00Z'), toFake: ['Date'] });
  vi.mocked(getRunGoals).mockResolvedValue(goals(null));
  vi.mocked(getRunProgram).mockResolvedValue(null);
  let plan = 0;
  importProgram.mockImplementation(async (_user, program) => {
    plan += 1;
    return {
      planId: plan,
      presetIds: Object.fromEntries(
        program.presets.map((p, i) => [p.key, plan * 10 + i])
      ),
      addedExerciseCount: plan === 1 ? 10 : 0,
    };
  });
  return () => vi.useRealTimers();
});

describe('loadRunnerSchedule', () => {
  it('works around the runs of the program', async () => {
    // Tuesday tempo, Thursday easy, Sunday long.
    vi.mocked(getRunProgram).mockResolvedValue(
      getRunProgramFixture({
        run_days: [0, 2, 4],
        plans: [runPlan(40, 'tempo'), runPlan(30), runPlan(90)],
        weeks: 6,
      })
    );
    const schedule = await loadRunnerSchedule(USER_ID);
    expect(schedule.hasRunDays).toBe(true);
    expect(schedule.week).toEqual({ easy: [4], hard: [2], long: [0] });
    expect(schedule.trainingDays).toEqual([2, 4]);
  });

  it('suggests spaced days without a program that is on', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(
      getRunProgramFixture({
        run_days: [0, 2, 4],
        plans: [runPlan(30)],
        weeks: 6,
        enabled: false,
        end_date: '2027-06-01',
      })
    );
    const schedule = await loadRunnerSchedule(USER_ID);
    expect(schedule).toMatchObject({
      hasRunDays: false,
      trainingDays: [1, 4],
      raceDay: null,
    });
  });

  it('takes the race from the goals, else the program', async () => {
    vi.mocked(getRunProgram).mockResolvedValue(
      getRunProgramFixture({
        run_days: [0, 2, 4],
        plans: [runPlan(30)],
        weeks: 6,
        end_date: '2027-06-01',
      })
    );
    expect((await loadRunnerSchedule(USER_ID)).raceDay).toBe('2027-06-01');
    vi.mocked(getRunGoals).mockResolvedValue(goals('2027-05-01'));
    expect((await loadRunnerSchedule(USER_ID)).raceDay).toBe('2027-05-01');
    // A race that is over does not hide the coming one.
    vi.mocked(getRunGoals).mockResolvedValue(goals('2026-05-01'));
    expect((await loadRunnerSchedule(USER_ID)).raceDay).toBe('2027-06-01');
  });
});

describe('importing a runner program', () => {
  it('adds a dated plan for each phase up to the race', async () => {
    vi.mocked(getRunGoals).mockResolvedValue(goals('2027-04-18'));
    const result = await importWorkoutSplit(
      USER_ID,
      'runner_strength_2',
      request
    );

    const calls = importProgram.mock.calls;
    expect(
      calls.map(([, program, options]) => [
        program.plan?.name,
        options.startDate,
        options.endDate,
        options.trainingDays,
        options.activate,
      ])
    ).toEqual([
      ['Runner: first weeks', '2027-01-04', '2027-01-24', [1, 4], true],
      ['Runner: full program', '2027-01-25', '2027-03-27', [1, 4], true],
      ['Runner: before the race', '2027-03-28', '2027-04-11', [1], true],
    ]);
    expect(result.planId).toBe(1);
    expect(result.addedExerciseCount).toBe(10);
    expect(Object.keys(result.presetIds)).toHaveLength(6);
    // An exercise that cannot be added must fail the first phase already.
    expect(calls[0][1].exercises).toEqual(calls[1][1].exercises);
    expect(calls[0][1].exercises).toHaveLength(10);
  });

  it('keeps the days the person picked and their answer on lifting', async () => {
    await importWorkoutSplit(USER_ID, 'runner_strength_2_home', {
      ...request,
      trainingDays: [3, 5],
      runner: { newToLifting: false },
    });
    const [, learn, options] = importProgram.mock.calls[0];
    expect(options.trainingDays).toEqual([3, 5]);
    const jumps = learn.presets[0].exercises.find(
      (e) => e.exercise === 'Fast_Skipping'
    );
    expect(jumps).toMatchObject({
      progressionMode: 'manual',
      incrementValue: null,
    });
    expect(jumps?.sets).toHaveLength(2);
    expect(jumps?.sets.every((set) => set.weight === null)).toBe(true);
  });

  it('plans the rest on the first two lifts', async () => {
    await importWorkoutSplit(USER_ID, 'runner_strength_2', request);
    const [, build] = importProgram.mock.calls[1];
    expect(build.presets[0].exercises.map((e) => e.sets[0].restTime)).toEqual([
      150,
      150,
      null,
      null,
      null,
    ]);
  });

  it('takes back the phases already added when a later one fails', async () => {
    importProgram
      .mockResolvedValueOnce({
        planId: 1,
        presetIds: { runner_a: 10, runner_b: 11 },
        addedExerciseCount: 10,
      })
      .mockRejectedValueOnce(new Error('db error'));

    await expect(
      importWorkoutSplit(USER_ID, 'runner_strength_2', request)
    ).rejects.toThrow('db error');

    expect(
      workoutPlanTemplateService.deleteWorkoutPlanTemplate
    ).toHaveBeenCalledWith(USER_ID, 1);
    expect(
      vi.mocked(workoutPresetService.deleteWorkoutPreset).mock.calls
    ).toEqual([
      [USER_ID, 10],
      [USER_ID, 11],
    ]);
  });

  it('adds every other program as one plan, without dates', async () => {
    await importWorkoutSplit(USER_ID, 'linear_5x5', {
      ...request,
      sessionNames: { workout_a: 'A', workout_b: 'B' },
    });
    expect(importProgram).toHaveBeenCalledTimes(1);
    expect(importProgram.mock.calls[0][2]).toEqual({
      activate: true,
      allowCustomExercises: false,
    });
    expect(getRunProgram).not.toHaveBeenCalled();
  });
});
