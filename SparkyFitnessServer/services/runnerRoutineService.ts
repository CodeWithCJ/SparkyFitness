import {
  getRunnerRoutine,
  isRunnerRoutineExerciseList,
  runnerRoutineExerciseIds,
  RUNNER_ROUTINES,
  WORKOUT_PROGRAM_FILE_FORMAT,
  WORKOUT_PROGRAM_FILE_VERSION,
  WORKOUT_SPLIT_EXERCISE_SOURCE,
  type AddRunnerRoutineRequest,
  type AddRunnerRoutineResponse,
  type RunnerRoutine,
  type RunnerRoutinesResponse,
  type WorkoutProgramFile,
} from '@workspace/shared';
import workoutPresetRepository from '../models/workoutPresetRepository.js';
import { importWorkoutProgram } from './workoutProgramService.js';
import { presetExercise } from './workoutSplitService.js';

export class UnknownRunnerRoutineError extends Error {
  constructor(routineId: string) {
    super(`Unknown runner routine "${routineId}".`);
    this.name = 'UnknownRunnerRoutineError';
  }
}

export async function listRunnerRoutines(
  userId: string
): Promise<RunnerRoutinesResponse> {
  const presets = await workoutPresetRepository.getOwnPresetSourceIds(
    userId,
    WORKOUT_SPLIT_EXERCISE_SOURCE
  );
  return {
    routines: RUNNER_ROUTINES.map((routine) => ({
      id: routine.id,
      presetId:
        presets.find((preset) =>
          isRunnerRoutineExerciseList(routine, preset.sourceIds)
        )?.id ?? null,
    })),
  };
}

/** A routine as a workout program file holding one preset and no plan. */
function routineAsProgram(
  routine: RunnerRoutine,
  request: AddRunnerRoutineRequest
): WorkoutProgramFile {
  return {
    format: WORKOUT_PROGRAM_FILE_FORMAT,
    version: WORKOUT_PROGRAM_FILE_VERSION,
    exercises: runnerRoutineExerciseIds(routine).map((exerciseId) => ({
      key: exerciseId,
      name: exerciseId.replace(/_/g, ' '),
      source: WORKOUT_SPLIT_EXERCISE_SOURCE,
      sourceId: exerciseId,
    })),
    presets: [
      {
        key: routine.id,
        name: request.name,
        description: request.description ?? null,
        workoutFormat: 'standard',
        exercises: routine.exercises.map((exercise) => {
          const built = presetExercise(exercise);
          const notes = request.exerciseNotes[exercise.exerciseId] ?? null;
          return {
            ...built,
            sets: built.sets.map((set) => ({
              ...set,
              restTime: exercise.restSeconds,
              notes,
            })),
          };
        }),
      },
    ],
    plan: null,
  };
}

// Adds in flight, so a double press cannot make the same preset twice.
const pending = new Map<string, Promise<AddRunnerRoutineResponse>>();

async function addOnce(
  userId: string,
  routine: RunnerRoutine,
  request: AddRunnerRoutineRequest
): Promise<AddRunnerRoutineResponse> {
  const { routines } = await listRunnerRoutines(userId);
  const existing = routines.find(({ id }) => id === routine.id)?.presetId;
  if (existing !== null && existing !== undefined) {
    return { presetId: existing, created: false, addedExerciseCount: 0 };
  }
  const result = await importWorkoutProgram(
    userId,
    routineAsProgram(routine, request),
    { activate: false, allowCustomExercises: false }
  );
  return {
    presetId: result.presetIds[routine.id],
    created: true,
    addedExerciseCount: result.addedExerciseCount,
  };
}

/**
 * Makes the person's own preset for a routine, or hands back the one they
 * already have. An exercise the database cannot supply fails before anything
 * is created.
 */
export function addRunnerRoutine(
  userId: string,
  routineId: string,
  request: AddRunnerRoutineRequest
): Promise<AddRunnerRoutineResponse> {
  const routine = getRunnerRoutine(routineId);
  if (!routine) {
    return Promise.reject(new UnknownRunnerRoutineError(routineId));
  }
  const key = `${userId}:${routine.id}`;
  let adding = pending.get(key);
  if (!adding) {
    adding = addOnce(userId, routine, request).finally(() =>
      pending.delete(key)
    );
    pending.set(key, adding);
  }
  return adding;
}
