import { tool } from 'ai';
import {
  applyTrainerOptions,
  getWorkoutSplit,
  recommendWorkoutSplits,
  splitFitsVenue,
  TRAINER_DAYS_PER_WEEK,
  trainerFitsSessions,
  WORKOUT_SPLITS,
  runnerPlanRanges,
  workoutSplitExerciseIds,
  type RunnerPhaseKind,
  type WorkoutSplit,
  type WorkoutSplitExercise,
  type WorkoutSplitGoal,
  type WorkoutSplitVenue,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import {
  importWorkoutSplit,
  UnknownWorkoutSplitError,
  WorkoutSplitExercisesUnavailableError,
} from '../../services/workoutSplitService.js';
import { loadRunnerSchedule } from '../../services/runnerStrengthService.js';
import { ValidationError } from '../../utils/errors.js';
import { ERRORS, formatZodError } from './errors.js';
import { formatConfirmation } from './formatting.js';
import { normalizeActionArgs } from './dates.js';
import {
  manageWorkoutSplitsSchema,
  manageWorkoutSplitsInput,
  WORKOUT_SPLIT_ACTIONS,
  type ManageWorkoutSplitsInput,
} from './schemas/workoutSplits.js';

const VALID_ACTIONS = [...WORKOUT_SPLIT_ACTIONS];

const VENUE_NEEDS: Record<WorkoutSplitVenue, string> = {
  home: 'at home (dumbbells, a bench and a pull-up bar)',
  garage: 'garage gym (adds a barbell and squat rack)',
  gym: 'gym (adds machines and cables)',
};

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const PHASE_TEXT: Record<RunnerPhaseKind, string> = {
  learn: 'light sets of 8 to learn the lifts',
  build: 'the full program',
  taper: 'one half session a week before the race',
};

const GOAL_TEXT: Record<WorkoutSplitGoal, string> = {
  muscle: 'build muscle',
  strength: 'gain strength',
  running: 'strength for running',
};

/** "full_body_3_home" as "Full body 3 home": the catalog holds ids only. */
const humanize = (id: string): string => {
  const words = id.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A free-exercise-db id as a readable name ("Barbell_Squat" is "Barbell Squat"). */
const exerciseName = (exerciseId: string): string =>
  exerciseId.replace(/_/g, ' ');

function describeExercise(exercise: WorkoutSplitExercise): string {
  const name = exerciseName(exercise.exerciseId);
  const side = exercise.eachSide ? ' each side' : '';
  if (exercise.durationSeconds !== undefined) {
    return `${name}: ${exercise.sets} x ${exercise.durationSeconds} s${side} hold`;
  }
  const reps =
    exercise.repGoal !== undefined
      ? `${exercise.reps}-${exercise.repGoal}`
      : String(exercise.reps);
  if (exercise.jump) {
    return `${name}: ${exercise.sets} x ${reps} (body weight only, never add weight)`;
  }
  const progression =
    exercise.progressionMode === 'fixed'
      ? `adds ${exercise.incrementKg} kg each session`
      : `adds ${exercise.incrementKg} kg once every set reaches ${exercise.repGoal ?? exercise.reps} reps`;
  return `${name}: ${exercise.sets} x ${reps}${side} (${progression})`;
}

function summariseSplit(split: WorkoutSplit): string {
  const sessions = split.sessions
    .map((session) => humanize(session.id))
    .join(', ');
  return `- ${split.id} (${humanize(split.id)}): ${split.level}, ${GOAL_TEXT[split.goal]}, ${VENUE_NEEDS[split.venue]}, ${split.daysPerWeek} days a week, sessions in rotation: ${sessions}`;
}

function detailSplit(split: WorkoutSplit): string {
  const lines = [
    `# ${humanize(split.id)} (${split.id})`,
    `Level: ${split.level}. Goal: ${GOAL_TEXT[split.goal]}. Needs: ${VENUE_NEEDS[split.venue]}. ${split.daysPerWeek} days a week, doing the sessions in order and starting over.`,
  ];
  for (const session of split.sessions) {
    lines.push('', `## ${humanize(session.id)}`);
    for (const exercise of session.exercises) {
      lines.push(`- ${describeExercise(exercise)}`);
    }
  }
  lines.push(
    '',
    'Weights are entered by the user as they log their first workout. Weights are in kg.'
  );
  return lines.join('\n');
}

const confirmFirst = (what: string): string =>
  `${what} Confirm with the user first. If they agree, call this action again with the same fields and confirmed=true. Nothing was changed.`;

export function buildWorkoutSplitTools(userId: string, tz: string) {
  return {
    sparky_manage_workout_splits: tool({
      description: `Ready-made strength programs (splits) for people starting strength training: full body, linear 5x5, upper/lower, push/pull/legs and body part splits, and a short twice-a-week program for runners, for the gym, a garage gym or at home. Adding one puts its exercises in the user's library, a preset for each session and a sequential workout plan.

This tool takes a FLAT object with an "action" field. Do NOT nest fields under the action name.

Actions:
- action: 'list_workout_splits' (fields: venue? "home"|"garage"|"gym" (where the user trains; also lists the smaller venues), level? "beginner"|"intermediate", goal? "muscle"|"strength"|"running" (strength beside a running plan), days_per_week?) — lists the programs
- action: 'get_workout_split' (fields: split_id) — the sessions and exercises of one program
- action: 'recommend_workout_split' (fields: goal "muscle"|"strength"|"running", level "beginner"|"intermediate", days_per_week 3-6, or 2 for running, venue "home"|"garage"|"gym") — the closest programs, best first, saying where the days, goal or level differ
- action: 'import_workout_split' (fields: split_id, plan_name?, activate? (default false), session_minutes? 40|60|80 (60 is as written), focus? "core"|"chest"|"arms"|"shoulders"|"legs", venue? (where the user trains, with session_minutes or focus), new_to_lifting? (running programs only, default true: no jumps in the first three weeks), confirmed) — adds the program for the user, fitted to their session length and focus muscle if given

A running program is laid out by the server: days that suit the user's run program, three lighter weeks first, half the work once a week from three weeks before their race, and none in race week. session_minutes and focus do not apply to it. Never say it prevents injuries.

Adding needs confirmed=true after the user has agreed. Ask their goal, experience, where they train and how many days a week first, recommend a fitting program with recommend_workout_split, and remind them to check with a doctor or healthcare professional before starting a new workout program, especially with a medical condition or an injury.`,
      inputSchema: manageWorkoutSplitsInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          () => 'list_workout_splits'
        );
        const parsed = manageWorkoutSplitsSchema.safeParse(normalized);
        if (!parsed.success) return formatZodError(parsed.error);
        const args: ManageWorkoutSplitsInput = parsed.data;
        const splitId = 'split_id' in args ? args.split_id : '';
        try {
          if (args.action === 'list_workout_splits') {
            const matches = WORKOUT_SPLITS.filter(
              (split) =>
                (args.venue === undefined ||
                  splitFitsVenue(split, args.venue)) &&
                (args.level === undefined || split.level === args.level) &&
                (args.goal === undefined || split.goal === args.goal) &&
                (args.days_per_week === undefined ||
                  split.daysPerWeek === args.days_per_week)
            );
            if (matches.length === 0) {
              return 'No program matches those filters. Try fewer filters.';
            }
            return [
              `# Workout programs (${matches.length})`,
              ...matches.map(summariseSplit),
            ].join('\n');
          }

          if (args.action === 'recommend_workout_split') {
            if (
              args.goal !== 'running' &&
              args.days_per_week < TRAINER_DAYS_PER_WEEK[0]
            ) {
              return ERRORS.VALIDATION(
                `days_per_week must be at least ${TRAINER_DAYS_PER_WEEK[0]} for this goal. Only the running goal has a 2-day program.`
              );
            }
            const recs = recommendWorkoutSplits({
              goal: args.goal,
              level: args.level,
              daysPerWeek: args.days_per_week,
              venue: args.venue,
            });
            return [
              `# Closest programs for ${args.level} / ${GOAL_TEXT[args.goal]} / ${args.days_per_week} days a week / ${args.venue}`,
              ...recs.map((rec, i) => {
                const notes = [
                  rec.daysDifference !== 0
                    ? `${rec.split.daysPerWeek} days a week, not ${args.days_per_week}`
                    : null,
                  rec.matchesGoal ? null : 'a different goal',
                  rec.matchesLevel ? null : `a ${rec.split.level} program`,
                ].filter(Boolean);
                return `${i + 1}. ${summariseSplit(rec.split).slice(2)}${notes.length ? ` — differs: ${notes.join(', ')}` : ' — matches everything asked'}`;
              }),
            ].join('\n');
          }

          const split = getWorkoutSplit(args.split_id);
          if (!split) {
            return ERRORS.NOT_FOUND('workout program', args.split_id);
          }

          if (args.action === 'get_workout_split') {
            return detailSplit(split);
          }

          const planName = args.plan_name ?? humanize(split.id);
          const activate = args.activate ?? false;
          const forRunner = split.goal === 'running';
          const trainer = !trainerFitsSessions(split.goal)
            ? undefined
            : args.session_minutes !== undefined || args.focus !== undefined
              ? {
                  venue: args.venue ?? split.venue,
                  sessionMinutes: args.session_minutes,
                  focus: args.focus,
                }
              : undefined;
          // A runner's program is not fitted to a session length, but a venue
          // the user named is still checked.
          const venue = trainer?.venue ?? (forRunner ? args.venue : undefined);
          if (venue !== undefined && !splitFitsVenue(split, venue)) {
            return ERRORS.VALIDATION(
              `${humanize(split.id)} needs more equipment than "${venue}" has. Pick a program that fits where the user trains.`
            );
          }
          const program = trainer ? applyTrainerOptions(split, trainer) : split;
          if (args.confirmed !== true && forRunner) {
            const schedule = await loadRunnerSchedule(userId);
            const days = schedule.trainingDays
              .map((day) => WEEKDAYS[day])
              .join(' and ');
            // A phase longer than a year is made as several plans.
            const plans = runnerPlanRanges(schedule.phases).length;
            const phases = schedule.phases
              .map(
                (phase) =>
                  `${PHASE_TEXT[phase.kind]} from ${phase.start}${phase.end ? ` to ${phase.end}` : ''}`
              )
              .join(', then ');
            return confirmFirst(
              `This will add ${workoutSplitExerciseIds(split).length} exercises to the user's library (the ones they do not have yet) and ${plans} dated workout plans named after "${planName}" with ${plans * split.sessions.length} presets: ${phases}. Suggested days: ${days || 'none fit beside their runs'}${schedule.hasRunDays ? ', to suit their runs' : ' (no run days found)'}.${schedule.afterRace ? ` Their race on ${schedule.raceDay} is within three weeks, so it starts after it.` : ''} ${activate ? 'The plans will be active.' : 'The plans will not be active.'} Remind the user to check with a doctor or healthcare professional before starting a new workout program, especially with a medical condition or an injury.`
            );
          }
          if (args.confirmed !== true) {
            const lengthChangesProgram =
              trainer?.sessionMinutes !== undefined &&
              JSON.stringify(applyTrainerOptions(split, trainer)) !==
                JSON.stringify(
                  applyTrainerOptions(split, {
                    venue: trainer.venue,
                    focus: trainer.focus,
                  })
                );
            const fitted = trainer
              ? `${
                  trainer.sessionMinutes === undefined
                    ? ''
                    : lengthChangesProgram
                      ? `, fitted to ${trainer.sessionMinutes}-minute sessions`
                      : `, with no further adjustment for ${trainer.sessionMinutes}-minute sessions (the length changes nothing more for this program)`
                }${trainer.focus ? `, with extra ${trainer.focus} work` : ''}`
              : '';
            return confirmFirst(
              `This will add ${workoutSplitExerciseIds(program).length} exercises to the user's library (the ones they do not have yet), create ${program.sessions.length} workout presets and a sequential workout plan named "${planName}"${fitted}${activate ? ', and make it their active plan' : ', without making it their active plan'}. Remind the user to check with a doctor or healthcare professional before starting a new workout program, especially with a medical condition or an injury.`
            );
          }
          const result = await importWorkoutSplit(userId, split.id, {
            planName,
            sessionNames: Object.fromEntries(
              split.sessions.map((session) => [
                session.id,
                humanize(session.id),
              ])
            ),
            activate,
            trainer,
            ...(forRunner
              ? { runner: { newToLifting: args.new_to_lifting ?? true } }
              : {}),
          });
          if (forRunner) {
            return formatConfirmation(
              `Added "${planName}" as dated workout plans with ${result.createdPresetCount ?? Object.keys(result.presetIds).length} presets (first plan id ${result.planId})${activate ? ', now active' : ''}. ${result.addedExerciseCount} exercises were added to the library. The user sets their starting weights as they log their first workout.`
            );
          }
          return formatConfirmation(
            `Added "${planName}": ${split.sessions.length} presets and a sequential workout plan (id ${result.planId})${activate ? ', now the active plan' : ''}. ${result.addedExerciseCount} exercises were added to the library. The user sets their starting weights as they log their first workout.`
          );
        } catch (error) {
          if (error instanceof UnknownWorkoutSplitError) {
            return ERRORS.NOT_FOUND('workout program', splitId);
          }
          if (error instanceof ValidationError) {
            return ERRORS.VALIDATION(error.message);
          }
          if (error instanceof WorkoutSplitExercisesUnavailableError) {
            return ERRORS.VALIDATION(
              `${error.message} Nothing was added. Missing: ${error.missingExerciseIds.join(', ')}.`
            );
          }
          log('error', '[Workout Split Tool] Error:', error);
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
