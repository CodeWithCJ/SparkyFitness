import {
  addDays,
  applyTrainerOptions,
  daysBetween,
  getWorkoutSplit,
  runnerPhaseDays,
  runnerPhaseSessions,
  WORKOUT_PROGRAM_FILE_FORMAT,
  WORKOUT_PROGRAM_FILE_VERSION,
  WORKOUT_SPLIT_EXERCISE_SOURCE,
  splitFitsVenue,
  type ImportWorkoutSplitRequest,
  type ImportWorkoutSplitResponse,
  type RunnerImportOptions,
  type RunnerPhase,
  type RunnerPhaseKind,
  type WorkoutProgramFile,
  type WorkoutProgramPreset,
  type WorkoutSplit,
  type WorkoutSplitExercise,
  workoutSplitExerciseIds,
} from '@workspace/shared';
import { log } from '../config/logging.js';
import { describeError, ValidationError } from '../utils/errors.js';
import { loadRunnerSchedule } from './runnerStrengthService.js';
import workoutPlanTemplateService from './workoutPlanTemplateService.js';
import {
  importWorkoutProgram,
  WorkoutProgramExercisesUnavailableError,
} from './workoutProgramService.js';
import workoutPresetService from './workoutPresetService.js';

const WORKING_SET = 'Working Set';
/** The longest plan name a workout program file allows. */
const PLAN_NAME_MAX = 120;

export class UnknownWorkoutSplitError extends Error {
  constructor(splitId: string) {
    super(`Unknown workout split "${splitId}".`);
    this.name = 'UnknownWorkoutSplitError';
  }
}

/** Some of the split's exercises could not be added; nothing was created. */
export { WorkoutProgramExercisesUnavailableError as WorkoutSplitExercisesUnavailableError };

function assertSessionNames(
  split: WorkoutSplit,
  sessionNames: Record<string, string>
): void {
  const missing = split.sessions
    .map((session) => session.id)
    .filter((id) => !sessionNames[id]);
  if (missing.length > 0) {
    throw new ValidationError(
      `Missing a name for session ${missing.join(', ')}.`
    );
  }
}

export function presetExercise(
  exercise: WorkoutSplitExercise
): WorkoutProgramPreset['exercises'][number] {
  const timed = exercise.durationSeconds !== undefined;
  // The progression engine compares the SUM of reps with a rep goal, but a
  // catalog range (3 x 8-12) or a fixed prescription (5 x 5) is met per set.
  // fixed mode judges every set against the goal, so those go there with the
  // top of the range (or the prescribed reps) as the per-set goal.
  const perSet =
    !timed &&
    (exercise.progressionMode === 'fixed' ||
      (exercise.progressionMode === 'rep_goal' &&
        exercise.repGoal !== undefined));
  return {
    exercise: exercise.exerciseId,
    supersetGroup: exercise.supersetGroup ?? null,
    progressionMode: perSet ? 'fixed' : exercise.progressionMode,
    repGoal: timed
      ? null
      : perSet
        ? (exercise.repGoal ?? exercise.reps)
        : (exercise.repGoal ?? null),
    incrementType: 'weight',
    // Kept null for a hold: the schema wants a positive value when it is set.
    incrementValue: exercise.incrementKg > 0 ? exercise.incrementKg : null,
    sets: Array.from({ length: exercise.sets }, (_, index) => ({
      setNumber: index + 1,
      setType: WORKING_SET,
      reps: timed ? null : exercise.reps,
      weight: null,
      duration: exercise.durationSeconds ?? null,
      restTime: exercise.restSeconds ?? null,
      // Each side is a hold or lift done on both sides, so say it on the set.
      notes: exercise.eachSide ? 'Each side' : null,
    })),
  };
}

/**
 * A split as a workout program file: its exercises by free-exercise-db id
 * (the catalog has no names, so the id stands in), one preset per session
 * and a sequential, prompt-mode plan running them from session 1.
 */
function splitAsProgram(
  split: WorkoutSplit,
  request: ImportWorkoutSplitRequest
): WorkoutProgramFile {
  return {
    format: WORKOUT_PROGRAM_FILE_FORMAT,
    version: WORKOUT_PROGRAM_FILE_VERSION,
    exercises: workoutSplitExerciseIds(split).map((exerciseId) => ({
      key: exerciseId,
      name: exerciseId.replace(/_/g, ' '),
      source: WORKOUT_SPLIT_EXERCISE_SOURCE,
      sourceId: exerciseId,
    })),
    presets: split.sessions.map((session) => ({
      key: session.id,
      name: `${request.planName}: ${request.sessionNames[session.id]}`,
      description: null,
      workoutFormat: 'standard',
      exercises: session.exercises.map(presetExercise),
    })),
    plan: {
      name: request.planName,
      description: null,
      scheduleType: 'sequential',
      entryMode: 'prompt',
      sessions: split.sessions.map((session, index) => ({
        // The repository stores a session index of 0 as null.
        sessionIndex: index + 1,
        sessionName: request.sessionNames[session.id],
        preset: session.id,
      })),
    },
  };
}

const ENGLISH_PHASES: NonNullable<RunnerImportOptions['phases']> = {
  learn: {
    name: 'first weeks',
    note: 'Light sets of 8 to learn the lifts. Every set should feel easy.',
  },
  build: {
    name: 'full program',
    note: 'Heavy for few reps. Stop each set with about 2 reps left.',
  },
  taper: {
    name: 'before the race',
    note: 'One session a week with half the sets. None in race week.',
  },
};

/** Days a plan may span: the longest range a plan with an end date can have. */
const MAX_PLAN_SPAN_DAYS = 366;

/**
 * The phases as plan date ranges. A phase longer than a plan can span, such as
 * a build phase before a race years away, is cut into plans that follow each
 * other, numbered from the second.
 */
function runnerPlanRanges(
  phases: readonly RunnerPhase[]
): (RunnerPhase & { part: number })[] {
  return phases.flatMap((phase) => {
    const parts: (RunnerPhase & { part: number })[] = [];
    let start = phase.start;
    while (
      phase.end !== null &&
      daysBetween(start, phase.end) + 1 > MAX_PLAN_SPAN_DAYS
    ) {
      const end = addDays(start, MAX_PLAN_SPAN_DAYS - 1);
      parts.push({ ...phase, start, end, part: parts.length + 1 });
      start = addDays(end, 1);
    }
    parts.push({ ...phase, start, part: parts.length + 1 });
    return parts;
  });
}

/** The plan name a phase gets, kept within what a plan file allows. */
function phasePlanName(
  planName: string,
  phaseName: string,
  part = 1
): string {
  const suffix = `: ${phaseName}${part > 1 ? ` ${part}` : ''}`;
  return `${planName.slice(0, PLAN_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
}

/** Takes back the phases already made when a later one fails. */
async function removePhases(
  userId: string,
  phases: readonly { planId: number | null; presetIds: number[] }[]
): Promise<void> {
  for (const { planId, presetIds } of phases) {
    try {
      if (planId !== null) {
        await workoutPlanTemplateService.deleteWorkoutPlanTemplate(
          userId,
          planId
        );
      }
      for (const presetId of presetIds) {
        await workoutPresetService.deleteWorkoutPreset(userId, presetId);
      }
    } catch (error) {
      log(
        'error',
        `Runner strength import: could not remove plan ${planId} after a failure: ${describeError(error)}`
      );
    }
  }
}

/**
 * Adds a runner's program as one dated plan per phase, each with its own
 * presets, so the lighter first weeks and the easing off before a race happen
 * by themselves. The dates come from the person's race day and the days, unless
 * they picked some, from their run program.
 */
async function importRunnerStrength(
  userId: string,
  split: WorkoutSplit,
  request: ImportWorkoutSplitRequest
): Promise<ImportWorkoutSplitResponse> {
  const schedule = await loadRunnerSchedule(userId);
  const trainingDays = request.trainingDays ?? schedule.trainingDays;
  const text = request.runner?.phases ?? ENGLISH_PHASES;
  // Every phase's file lists the whole program's exercises, so an exercise the
  // database cannot supply fails the first phase, before anything is created.
  const { exercises } = splitAsProgram(split, request);

  const made: { planId: number | null; presetIds: number[] }[] = [];
  const presetIds: Record<string, number> = {};
  let addedExerciseCount = 0;
  try {
    for (const { kind, start, end, part } of runnerPlanRanges(schedule.phases)) {
      const phase: RunnerPhaseKind = kind;
      const program = splitAsProgram(
        {
          ...split,
          sessions: runnerPhaseSessions(
            split,
            phase,
            schedule.phases,
            request.runner?.newToLifting ?? true,
            runnerPhaseDays('build', trainingDays, schedule.week)
          ),
        },
        {
          ...request,
          planName: phasePlanName(
            request.planName,
            text[phase].name,
            part
          ),
        }
      );
      const result = await importWorkoutProgram(
        userId,
        {
          ...program,
          exercises,
          plan: program.plan && {
            ...program.plan,
            description: text[phase].note ?? null,
          },
        },
        {
          activate: request.activate,
          allowCustomExercises: false,
          trainingDays: runnerPhaseDays(phase, trainingDays, schedule.week),
          startDate: start,
          endDate: end,
        }
      );
      made.push({
        planId: result.planId,
        presetIds: Object.values(result.presetIds),
      });
      addedExerciseCount += result.addedExerciseCount;
      for (const [session, id] of Object.entries(result.presetIds)) {
        // The first plan of a phase that was cut into several.
        presetIds[`${phase}:${session}`] ??= id;
      }
    }
  } catch (error) {
    await removePhases(userId, made);
    throw error;
  }
  return {
    planId: made[0]?.planId as number,
    presetIds,
    addedExerciseCount,
  };
}

/**
 * Makes the person's own copy of a built-in split: its exercises are added to
 * the library from free-exercise-db, each session becomes a preset and the
 * sessions become a sequential plan. It goes through the workout program
 * import, with no custom fallback: an exercise the database cannot supply
 * fails the import before anything is created.
 */
export async function importWorkoutSplit(
  userId: string,
  splitId: string,
  request: ImportWorkoutSplitRequest
): Promise<ImportWorkoutSplitResponse> {
  const catalogSplit = getWorkoutSplit(splitId);
  if (!catalogSplit) throw new UnknownWorkoutSplitError(splitId);
  if (request.trainer && !splitFitsVenue(catalogSplit, request.trainer.venue)) {
    throw new ValidationError(
      'This program needs more equipment than where the person trains has.'
    );
  }
  // Rebuilt here from the answers, so a client cannot send its own exercises.
  const split = request.trainer
    ? applyTrainerOptions(catalogSplit, request.trainer)
    : catalogSplit;
  assertSessionNames(split, request.sessionNames);
  if (split.goal === 'running') {
    return importRunnerStrength(userId, split, request);
  }

  const result = await importWorkoutProgram(
    userId,
    splitAsProgram(split, request),
    {
      activate: request.activate,
      allowCustomExercises: false,
      ...(request.trainingDays ? { trainingDays: request.trainingDays } : {}),
    }
  );
  return {
    planId: result.planId as number,
    presetIds: result.presetIds,
    addedExerciseCount: result.addedExerciseCount,
  };
}
