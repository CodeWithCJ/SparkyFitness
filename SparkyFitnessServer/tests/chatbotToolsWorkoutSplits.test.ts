import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/workoutSplitService.js', () => {
  class UnknownWorkoutSplitError extends Error {}
  class WorkoutSplitExercisesUnavailableError extends Error {
    missingExerciseIds: string[];
    constructor(ids: string[]) {
      super('Some exercises could not be added from the exercise database.');
      this.missingExerciseIds = ids;
    }
  }
  return {
    importWorkoutSplit: vi.fn(),
    UnknownWorkoutSplitError,
    WorkoutSplitExercisesUnavailableError,
  };
});
vi.mock('../services/runnerStrengthService.js', () => ({
  loadRunnerSchedule: vi.fn(),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import { WORKOUT_SPLITS } from '@workspace/shared';
import {
  importWorkoutSplit,
  WorkoutSplitExercisesUnavailableError,
} from '../services/workoutSplitService.js';
import { loadRunnerSchedule } from '../services/runnerStrengthService.js';
import { buildWorkoutSplitTools } from '../ai/tools/workoutSplitTools.js';
import { isToolCallAllowedReadOnly } from '../ai/mcp/toolAccess.js';
import { toolOpts } from './helpers/toolExecutionOptions.js';

const tool = buildWorkoutSplitTools(
  'user-1',
  'UTC'
).sparky_manage_workout_splits;
const run = (args: Record<string, unknown>) =>
  (tool.execute as (a: unknown, o: unknown) => Promise<string>)(args, toolOpts);

beforeEach(() => vi.clearAllMocks());

describe('sparky_manage_workout_splits', () => {
  it('lists every program by default', async () => {
    const text = await run({ action: 'list_workout_splits' });
    expect(text).toContain(`Workout programs (${WORKOUT_SPLITS.length})`);
    expect(text).toContain('linear_5x5');
  });

  it('filters by venue, also listing the smaller ones', async () => {
    const home = await run({ action: 'list_workout_splits', venue: 'home' });
    expect(home).toContain('full_body_3_home');
    expect(home).not.toContain('body_part_5');

    const garage = await run({
      action: 'list_workout_splits',
      venue: 'garage',
    });
    expect(garage).toContain('linear_5x5');
    expect(garage).toContain('push_pull_legs_3_home');
  });

  it('says so when nothing matches', async () => {
    expect(
      await run({
        action: 'list_workout_splits',
        venue: 'home',
        goal: 'strength',
      })
    ).toContain('No program matches');
  });

  it('shows the sessions, targets and progression of one program', async () => {
    const text = await run({
      action: 'get_workout_split',
      split_id: 'linear_5x5',
    });
    expect(text).toContain('## Workout a');
    expect(text).toContain('Barbell Squat: 5 x 5 (adds 5 kg each session)');
    expect(text).toContain('Standing Military Press: 5 x 5');
  });

  it('describes a timed hold in seconds', async () => {
    const text = await run({
      action: 'get_workout_split',
      split_id: 'full_body_3_garage',
    });
    expect(text).toContain('Plank: 3 x 30 s hold');
  });

  it('reports an unknown program', async () => {
    expect(
      await run({ action: 'get_workout_split', split_id: 'nope' })
    ).toContain('nope');
  });

  it('asks for confirmation before adding and changes nothing', async () => {
    const text = await run({
      action: 'import_workout_split',
      split_id: 'linear_5x5',
    });
    expect(text).toContain('Confirm with the user first');
    expect(text).toContain('check with a doctor');
    expect(text).toContain('without making it their active plan');
    expect(importWorkoutSplit).not.toHaveBeenCalled();
  });

  it('adds the program once confirmed, with readable names', async () => {
    vi.mocked(importWorkoutSplit).mockResolvedValue({
      planId: 7,
      presetIds: { workout_a: 1, workout_b: 2 },
      addedExerciseCount: 5,
    });

    const text = await run({
      action: 'import_workout_split',
      split_id: 'linear_5x5',
      plan_name: 'My 5x5',
      activate: true,
      confirmed: true,
    });

    expect(importWorkoutSplit).toHaveBeenCalledWith('user-1', 'linear_5x5', {
      planName: 'My 5x5',
      sessionNames: { workout_a: 'Workout a', workout_b: 'Workout b' },
      activate: true,
    });
    expect(text).toContain('Added "My 5x5"');
    expect(text).toContain('now the active plan');
  });

  it('names the exercises that could not be added', async () => {
    vi.mocked(importWorkoutSplit).mockRejectedValue(
      new WorkoutSplitExercisesUnavailableError(['Barbell_Squat'])
    );
    const text = await run({
      action: 'import_workout_split',
      split_id: 'linear_5x5',
      confirmed: true,
    });
    expect(text).toContain('Nothing was added');
    expect(text).toContain('Barbell_Squat');
  });

  it('recommends the closest programs and says where they differ', async () => {
    const text = await run({
      action: 'recommend_workout_split',
      goal: 'strength',
      level: 'beginner',
      days_per_week: 5,
      venue: 'home',
    });
    expect(text).toContain('Closest programs');
    expect(text).toContain('_home');
    expect(text).toContain('differs');
    expect(text).toContain('a different goal');
  });

  it('says a recommendation matches everything when it does', async () => {
    const text = await run({
      action: 'recommend_workout_split',
      goal: 'strength',
      level: 'beginner',
      days_per_week: 3,
      venue: 'garage',
    });
    expect(text).toContain('1. linear_5x5');
    expect(text).toContain('linear_5x5');
    expect(text).toContain('matches everything asked');
  });

  it('fits the program to session length and focus when adding it', async () => {
    vi.mocked(importWorkoutSplit).mockResolvedValue({
      planId: 9,
      presetIds: {},
      addedExerciseCount: 0,
    });
    await run({
      action: 'import_workout_split',
      split_id: 'push_pull_legs_3',
      session_minutes: 40,
      focus: 'shoulders',
      venue: 'gym',
      confirmed: true,
    });
    expect(importWorkoutSplit).toHaveBeenCalledWith(
      'user-1',
      'push_pull_legs_3',
      expect.objectContaining({
        trainer: { venue: 'gym', sessionMinutes: 40, focus: 'shoulders' },
      })
    );
  });

  it('mentions the fitting when asking for confirmation', async () => {
    const text = await run({
      action: 'import_workout_split',
      split_id: 'push_pull_legs_3',
      session_minutes: 40,
      focus: 'core',
    });
    expect(text).toContain('40-minute sessions');
    expect(text).toContain('extra core work');
    expect(importWorkoutSplit).not.toHaveBeenCalled();
  });

  it('refuses to fit a program to a venue that cannot do it', async () => {
    const text = await run({
      action: 'import_workout_split',
      split_id: 'push_pull_legs_3',
      session_minutes: 40,
      venue: 'home',
      confirmed: true,
    });
    expect(text).toContain('needs more equipment');
    expect(importWorkoutSplit).not.toHaveBeenCalled();
  });

  it('is read-only over MCP except for adding a program', () => {
    const allowed = (action: string) =>
      isToolCallAllowedReadOnly('sparky_manage_workout_splits', { action });
    expect(allowed('list_workout_splits')).toBe(true);
    expect(allowed('get_workout_split')).toBe(true);
    expect(allowed('recommend_workout_split')).toBe(true);
    expect(allowed('import_workout_split')).toBe(false);
  });
});

describe('the program for runners', () => {
  it('is recommended for running with two days, and not otherwise', async () => {
    const ask = (goal: string, days: number) =>
      run({
        action: 'recommend_workout_split',
        goal,
        level: 'beginner',
        days_per_week: days,
        venue: 'gym',
      });
    expect(await ask('running', 2)).toContain('1. runner_strength_2 ');
    expect(await ask('muscle', 3)).not.toContain('runner_strength');
    expect(await ask('muscle', 2)).toContain('at least 3');
  });

  it('shows the jumps as body weight only', async () => {
    const text = await run({
      action: 'get_workout_split',
      split_id: 'runner_strength_2',
    });
    expect(text).toContain('Fast Skipping: 3 x 10 (body weight only');
    expect(text).toContain('Side Bridge: 2 x 30 s each side hold');
  });

  it('says the dates and days before adding, then adds without a fit', async () => {
    vi.mocked(loadRunnerSchedule).mockResolvedValue({
      hasRunDays: true,
      trainingDays: [2, 4],
      raceDay: '2027-01-20',
      start: '2027-01-28',
      afterRace: true,
      phases: [
        { kind: 'learn', start: '2027-01-28', end: '2027-02-17' },
        { kind: 'build', start: '2027-02-18', end: null },
      ],
      week: { easy: [4], hard: [2], long: [0] },
    });
    const args = {
      action: 'import_workout_split',
      split_id: 'runner_strength_2',
      session_minutes: 40,
      focus: 'core',
    };
    const text = await run(args);
    expect(text).toContain('2 dated workout plans');
    expect(text).toContain('Tuesday and Thursday');
    expect(text).toContain('starts after it');
    expect(importWorkoutSplit).not.toHaveBeenCalled();

    vi.mocked(importWorkoutSplit).mockResolvedValue({
      planId: 7,
      presetIds: { 'learn:runner_a': 1 },
      addedExerciseCount: 10,
    });
    await run({ ...args, confirmed: true });
    expect(importWorkoutSplit).toHaveBeenCalledWith(
      'user-1',
      'runner_strength_2',
      expect.objectContaining({
        trainer: undefined,
        runner: { newToLifting: true },
      })
    );
  });
});
