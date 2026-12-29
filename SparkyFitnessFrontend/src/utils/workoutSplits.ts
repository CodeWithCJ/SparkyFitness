import type { TFunction } from 'i18next';
import type {
  RunnerDaysNote,
  RunnerPhaseKind,
  TrainerFocus,
  WorkoutSplitExercise,
  WorkoutSplitGoal,
  WorkoutSplitLevel,
  WorkoutSplitVenue,
} from '@workspace/shared';
import {
  WORKOUT_SPLIT_COPY,
  WORKOUT_SPLIT_SESSION_NAMES,
} from '@/constants/workoutSplitCopy';

/** A built-in split's name; an unknown id reads as itself. */
export const splitName = (t: TFunction, id: string): string =>
  t(`workoutSplits.splits.${id}.name`, WORKOUT_SPLIT_COPY[id]?.name ?? id);

export const splitDescription = (t: TFunction, id: string): string =>
  t(
    `workoutSplits.splits.${id}.description`,
    WORKOUT_SPLIT_COPY[id]?.description ?? ''
  );

/** A session's name, such as "Push A". */
export const sessionName = (t: TFunction, id: string): string =>
  t(`workoutSplits.sessions.${id}`, WORKOUT_SPLIT_SESSION_NAMES[id] ?? id);

export const levelLabel = (t: TFunction, level: WorkoutSplitLevel): string =>
  level === 'beginner'
    ? t('workoutSplits.level.beginner', 'Beginner')
    : t('workoutSplits.level.intermediate', 'Intermediate');

export const goalLabel = (t: TFunction, goal: WorkoutSplitGoal): string => {
  switch (goal) {
    case 'muscle':
      return t('workoutSplits.goal.muscle', 'Build muscle');
    case 'strength':
      return t('workoutSplits.goal.strength', 'Gain strength');
    case 'running':
      return t('workoutSplits.goal.running', 'Strength for running');
  }
};

export const venueLabel = (t: TFunction, venue: WorkoutSplitVenue): string => {
  switch (venue) {
    case 'home':
      return t('workoutSplits.venue.home', 'At home');
    case 'garage':
      return t('workoutSplits.venue.garage', 'Garage gym');
    case 'gym':
      return t('workoutSplits.venue.gym', 'Gym');
  }
};

/** A free-exercise-db id as a readable name ("Barbell_Squat" is "Barbell Squat"); the library has the real name once the split is imported. */
export const exerciseLabel = (exerciseId: string): string =>
  exerciseId.replace(/_/g, ' ');

/** "3 x 8-12" for a rep range, "5 x 5" for fixed reps, "3 x 30 s" for a hold. */
export const exerciseTarget = (
  t: TFunction,
  exercise: WorkoutSplitExercise
): string => {
  if (exercise.durationSeconds !== undefined) {
    const hold = { sets: exercise.sets, seconds: exercise.durationSeconds };
    return exercise.eachSide
      ? t(
          'workoutSplits.target.holdEachSide',
          '{{sets}} x {{seconds}} s each side',
          hold
        )
      : t('workoutSplits.target.hold', '{{sets}} x {{seconds}} s', hold);
  }
  const reps =
    exercise.repGoal !== undefined
      ? `${exercise.reps}-${exercise.repGoal}`
      : String(exercise.reps);
  const target = { sets: exercise.sets, reps };
  return exercise.eachSide
    ? t(
        'workoutSplits.target.repsEachSide',
        '{{sets}} x {{reps}} each side',
        target
      )
    : t('workoutSplits.target.reps', '{{sets}} x {{reps}}', target);
};

export const focusLabel = (t: TFunction, focus: TrainerFocus): string => {
  switch (focus) {
    case 'core':
      return t('workoutSplits.focus.core', 'Core');
    case 'chest':
      return t('workoutSplits.focus.chest', 'Chest');
    case 'arms':
      return t('workoutSplits.focus.arms', 'Arms');
    case 'shoulders':
      return t('workoutSplits.focus.shoulders', 'Shoulders');
    case 'legs':
      return t('workoutSplits.focus.legs', 'Legs');
  }
};

/** The days suggested beside someone's runs, in words. */
export const runnerDaysText = (t: TFunction, note: RunnerDaysNote): string => {
  switch (note) {
    case 'fit':
      return t(
        'workoutSplits.runner.daysFit',
        'Picked to suit your runs: never on your long run or the day before it.'
      );
    case 'one':
      return t(
        'workoutSplits.runner.daysOne',
        'Only one session fits beside your runs, so one is suggested.'
      );
    case 'none':
      return t(
        'workoutSplits.runner.daysNone',
        'No session fits beside your runs. Pick the days that suit you best.'
      );
    case 'noRuns':
      return t(
        'workoutSplits.runner.daysNoRuns',
        'You have no run days set, so these are just well apart. Pick days that are not before a hard or long run.'
      );
  }
};

/** The parts of a runner's program; saved with the plans it makes. */
export const runnerPhaseTexts = (
  t: TFunction
): Record<RunnerPhaseKind, { name: string; note: string }> => ({
  learn: {
    name: t('workoutSplits.runner.phase.learn.name', 'First weeks'),
    note: t(
      'workoutSplits.runner.phase.learn.note',
      'Light sets of 8 to learn the lifts. Every set should feel easy.'
    ),
  },
  build: {
    name: t('workoutSplits.runner.phase.build.name', 'Full program'),
    note: t(
      'workoutSplits.runner.phase.build.note',
      'Heavy for few reps. Stop each set with about 2 reps left.'
    ),
  },
  taper: {
    name: t('workoutSplits.runner.phase.taper.name', 'Before the race'),
    note: t(
      'workoutSplits.runner.phase.taper.note',
      'One session a week with half the sets.'
    ),
  },
});
