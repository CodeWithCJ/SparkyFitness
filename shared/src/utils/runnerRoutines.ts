import {
  workoutSplitHold,
  workoutSplitLift,
  type WorkoutSplitExercise,
} from './workoutSplits.ts';

/**
 * Short mobility and strength routines for runners. Pure data: the app owns
 * the names and notes (translation keys are the routine and exercise ids), and
 * adding a routine makes one workout preset on the server.
 *
 * Kept apart from `WORKOUT_SPLITS` so the program finder never recommends one.
 * They are mobility and strength work only: do not describe them as preventing
 * injury, the evidence does not support that.
 */

export const RUNNER_ROUTINE_IDS = [
  'before_run',
  'after_run',
  'strength_balance',
] as const;

export type RunnerRoutineId = (typeof RUNNER_ROUTINE_IDS)[number];

export type RunnerRoutineExercise = WorkoutSplitExercise & {
  /** Rest after each set, in seconds. */
  restSeconds: number;
};

export interface RunnerRoutine {
  id: RunnerRoutineId;
  /** Roughly how long it takes, as shown to the person. */
  minutes: number;
  exercises: RunnerRoutineExercise[];
}

const rest = (
  exercise: WorkoutSplitExercise,
  restSeconds: number
): RunnerRoutineExercise => ({ ...exercise, restSeconds });

/** A hold or a timed drill, progressed by hand. */
const timed = (
  exerciseId: string,
  sets: number,
  seconds: number,
  restSeconds: number
): RunnerRoutineExercise =>
  rest(workoutSplitHold(exerciseId, sets, seconds), restSeconds);

/** Counted in reps, with no automatic progression. */
const reps = (
  exerciseId: string,
  sets: number,
  count: number,
  restSeconds: number
): RunnerRoutineExercise =>
  rest(
    {
      ...workoutSplitLift(exerciseId, sets, count, { linear: true }),
      progressionMode: 'manual',
      incrementKg: 0,
    },
    restSeconds
  );

export const RUNNER_ROUTINES: readonly RunnerRoutine[] = [
  {
    id: 'before_run',
    minutes: 5,
    exercises: [
      // One set per leg.
      timed('Front_Leg_Raises', 2, 30, 5),
      reps('Bodyweight_Walking_Lunge', 2, 20, 15),
      timed('Ankle_Circles', 2, 30, 5),
      timed('High_Knees', 2, 30, 15),
    ],
  },
  {
    id: 'after_run',
    minutes: 8,
    // Two rounds of each side: odd sets one side, even sets the other.
    exercises: [
      timed('Calf_Stretch_Hands_Against_Wall', 4, 30, 5),
      timed('Seated_Floor_Hamstring_Stretch', 4, 30, 5),
      timed('On_Your_Side_Quad_Stretch', 4, 30, 5),
      timed('Kneeling_Hip_Flexor', 4, 30, 5),
    ],
  },
  {
    id: 'strength_balance',
    minutes: 15,
    exercises: [
      reps('Butt_Lift_Bridge', 3, 12, 30),
      // One set per side, twice.
      timed('Side_Bridge', 4, 30, 15),
      reps('Standing_Dumbbell_Calf_Raise', 3, 15, 30),
      // The dataset has no single-leg balance hold; the knee raise at the top
      // of this step-up is the balance work.
      reps('Step-up_with_Knee_Raise', 3, 20, 45),
    ],
  },
];

export function getRunnerRoutine(id: string): RunnerRoutine | undefined {
  return RUNNER_ROUTINES.find((routine) => routine.id === id);
}

export function runnerRoutineExerciseIds(routine: RunnerRoutine): string[] {
  return routine.exercises.map((exercise) => exercise.exerciseId);
}

/**
 * Whether a preset holding these free-exercise-db ids is this routine: the same
 * exercises, in any order. Sets, reps and the name may have been changed; a
 * preset with an exercise added or removed counts as the person's own workout.
 */
export function isRunnerRoutineExerciseList(
  routine: RunnerRoutine,
  exerciseIds: readonly (string | null)[]
): boolean {
  if (exerciseIds.length !== routine.exercises.length) return false;
  const held = new Set(exerciseIds);
  return routine.exercises.every((exercise) => held.has(exercise.exerciseId));
}
