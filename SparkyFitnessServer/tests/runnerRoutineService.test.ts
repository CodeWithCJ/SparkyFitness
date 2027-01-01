import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getRunnerRoutine,
  runnerRoutineExerciseIds,
  RUNNER_ROUTINES,
  WORKOUT_SPLITS,
  workoutSplitExerciseIds,
} from '@workspace/shared';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { importWorkoutProgram } from '../services/workoutProgramService.js';
import {
  addRunnerRoutine,
  listRunnerRoutines,
  UnknownRunnerRoutineError,
} from '../services/runnerRoutineService.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../models/workoutPresetRepository.js', () => ({
  default: { getOwnPresetSourceIds: vi.fn() },
}));
vi.mock('../services/workoutProgramService.js', () => ({
  importWorkoutProgram: vi.fn(),
  WorkoutProgramExercisesUnavailableError: class extends Error {},
}));

const USER_ID = '99999999-9999-4999-8999-999999999999';
const owned = vi.mocked(workoutPresetRepository.getOwnPresetSourceIds);
const importProgram = vi.mocked(importWorkoutProgram);
const afterRun = getRunnerRoutine('after_run')!;
const request = {
  name: 'After a run',
  exerciseNotes: { Kneeling_Hip_Flexor: 'Alternate sides.' },
};

describe('runner routines', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    owned.mockResolvedValue([]);
    importProgram.mockResolvedValue({
      planId: null,
      presetIds: { after_run: 12 },
      addedExerciseCount: 4,
    });
  });

  it('makes one preset with the rest and note on every set, and no plan', async () => {
    await expect(
      addRunnerRoutine(USER_ID, 'after_run', request)
    ).resolves.toEqual({
      presetId: 12,
      created: true,
      addedExerciseCount: 4,
    });
    const [, program, options] = importProgram.mock.calls[0];
    expect(program.plan).toBeNull();
    expect(options).toEqual({ activate: false, allowCustomExercises: false });
    const hip = program.presets[0].exercises[3];
    expect(hip.sets).toHaveLength(4);
    expect(hip.sets[0]).toMatchObject({
      duration: 30,
      reps: null,
      restTime: 5,
      notes: 'Alternate sides.',
    });
  });

  it('hands back a preset with the same exercises instead of adding again', async () => {
    owned.mockResolvedValue([
      { id: 3, sourceIds: [...runnerRoutineExerciseIds(afterRun)].reverse() },
    ]);
    await expect(
      addRunnerRoutine(USER_ID, 'after_run', request)
    ).resolves.toMatchObject({ presetId: 3, created: false });
    expect(importProgram).not.toHaveBeenCalled();
  });

  it('adds once for two presses at the same time', async () => {
    const [first, second] = await Promise.all([
      addRunnerRoutine(USER_ID, 'after_run', request),
      addRunnerRoutine(USER_ID, 'after_run', request),
    ]);
    expect(first).toBe(second);
    expect(importProgram).toHaveBeenCalledTimes(1);
  });

  it('does not count a preset with an extra or a non-database exercise', async () => {
    const ids = runnerRoutineExerciseIds(afterRun);
    owned.mockResolvedValue([
      { id: 1, sourceIds: [...ids, 'Plank'] },
      { id: 2, sourceIds: [...ids.slice(1), null] },
    ]);
    const { routines } = await listRunnerRoutines(USER_ID);
    expect(routines.map((routine) => routine.presetId)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it('refuses an unknown routine', async () => {
    await expect(addRunnerRoutine(USER_ID, 'nope', request)).rejects.toThrow(
      UnknownRunnerRoutineError
    );
  });

  it('keeps routines out of the program finder catalog', () => {
    const splitIds = WORKOUT_SPLITS.map((split) => split.id);
    for (const routine of RUNNER_ROUTINES) {
      expect(splitIds).not.toContain(routine.id);
      expect(
        WORKOUT_SPLITS.some(
          (split) =>
            workoutSplitExerciseIds(split).join() ===
            runnerRoutineExerciseIds(routine).join()
        )
      ).toBe(false);
    }
  });
});
