/** What the day and week cards count from a day's diary, on web and app. */
import {
  isPlannedEntryRow,
  isUserOriginatedSource,
} from '../constants/exercise.ts';
import type {
  ExerciseEntryResponse,
  ExerciseSessionResponse,
} from '../schemas/api/ExerciseEntries.api.zod.ts';
import { mergeLinkedSessions } from '../utils/linkedWorkout.ts';

const LOOSE_STRENGTH_MODALITIES = [
  'reps_only',
  'bodyweight_reps',
  'weight_duration',
  'weight_distance',
];
const STRENGTH_CATEGORIES = [
  'strength',
  'powerlifting',
  'olympic weightlifting',
  'strongman',
];

/** A lifting entry logged on its own in the app, outside a grouped session. */
const isLooseStrength = (entry: ExerciseEntryResponse): boolean => {
  if (!isUserOriginatedSource(entry.source)) return false;
  const modality = entry.exercise_snapshot?.modality ?? '';
  if (LOOSE_STRENGTH_MODALITIES.includes(modality)) return true;
  if (modality !== 'weight_reps') return false;
  const category = entry.exercise_snapshot?.category?.toLowerCase() ?? '';
  return (
    STRENGTH_CATEGORIES.includes(category) ||
    (entry.sets ?? []).some(
      (set) => Number(set.reps) > 0 || Number(set.weight) > 0
    )
  );
};

/** A plan's prefill that nobody has edited or started: not a workout yet. */
const isPlanned = (session: ExerciseSessionResponse): boolean =>
  session.type === 'preset'
    ? // A started set leaves the status 'planned' until one is completed.
      session.status === 'planned' &&
      !session.edited &&
      !session.exercises.some(
        (e) => e.edited || (e.sets ?? []).some((set) => set.started_at)
      )
    : isPlannedEntryRow({
        source: session.source,
        edited: session.edited ?? false,
        sets: session.sets ?? null,
        session: null,
      });

/**
 * A day's workouts and exercise time. A linked pair counts once, lifts logged
 * one by one are one workout, and untouched plan rows and the device's
 * "Active Calories" row count for nothing.
 */
export function summarizeShareWorkouts(
  sessions: readonly ExerciseSessionResponse[]
): { workouts: number; minutes: number } {
  let workouts = 0;
  let minutes = 0;
  let looseStrength = false;
  const done = sessions.filter(
    (s) =>
      !isPlanned(s) &&
      !(s.type !== 'preset' && s.exercise_snapshot?.name === 'Active Calories')
  );
  for (const { session, linked } of mergeLinkedSessions(done)) {
    if (linked) {
      workouts += 1;
      minutes += linked.stats.duration_minutes;
    } else if (session.type === 'preset') {
      workouts += 1;
      minutes += session.total_duration_minutes;
    } else {
      if (isLooseStrength(session)) looseStrength = true;
      else workouts += 1;
      minutes += session.duration_minutes ?? 0;
    }
  }
  return { workouts: workouts + (looseStrength ? 1 : 0), minutes };
}

/** A session's average heart rate, weighted by each exercise's length. */
export function averageSessionHeartRate(
  exercises: readonly {
    avg_heart_rate?: number | null;
    duration_minutes?: number | string | null;
  }[]
): number | null {
  const withHr = exercises.filter((e) => Number(e.avg_heart_rate) > 0);
  if (!withHr.length) return null;
  const weights = withHr.map((e) => Number(e.duration_minutes) || 0);
  // With any exercise of no recorded length, fall back to a plain mean.
  const weighted = weights.every((w) => w > 0);
  const total = weighted ? weights.reduce((a, b) => a + b, 0) : withHr.length;
  return (
    withHr.reduce(
      (sum, e, i) =>
        sum + Number(e.avg_heart_rate) * (weighted ? weights[i]! : 1),
      0
    ) / total
  );
}
