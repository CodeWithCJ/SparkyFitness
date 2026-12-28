/**
 * A finished workout as plain text to share or copy (#3693): its name and
 * time, then each exercise with its sets, such as "Set 1: 60 kg × 5".
 * Weights and distances are stored in kg and km and shown in the person's
 * units. Words come from the caller (shared has no translations).
 */
import type { PresetSessionResponse } from '../schemas/api/ExerciseEntries.api.zod.ts';
import { isWarmupSetType } from './dropSetCalculator.ts';
import {
  resolveExerciseModality,
  type ExerciseDistanceUnit,
} from '../constants/exercise.ts';
import {
  exerciseDistanceDecimals,
  exerciseDistanceFromKm,
  exerciseDistanceUnitLabel,
  ownDistanceUnit,
} from './exerciseUnits.ts';

const LB_PER_KG = 2.2046226218;
const MI_PER_KM = 0.621371192;

export interface WorkoutTextOptions {
  /** The line under the name, such as "Mon 16 Nov 2026 at 16:17". */
  subtitle?: string;
  weightUnit: 'kg' | 'lbs';
  distanceUnit: 'km' | 'miles';
  /** BCP 47 locale for numbers. */
  locale?: string;
  labels: {
    /** "Set 3" */
    set: (number: number) => string;
    /** "Warm-up" */
    warmup: string;
    /** "6 reps" */
    reps: (count: number) => string;
    weightUnit: string;
    distanceUnit: string;
  };
  /** A set's duration in seconds as text, such as "1:30" or "45s". */
  formatDurationSeconds: (seconds: number) => string;
}

type WorkoutTextSession = Pick<PresetSessionResponse, 'name' | 'notes'> & {
  exercises: Array<
    Pick<
      PresetSessionResponse['exercises'][number],
      'notes' | 'duration_minutes' | 'distance'
    > & {
      exercise_snapshot?: {
        name?: string | null;
        modality?: string | null;
        category?: string | null;
      } | null;
      sets?: Array<
        Pick<
          PresetSessionResponse['exercises'][number]['sets'][number],
          'set_type' | 'reps' | 'weight' | 'duration'
        > & { distance?: number | null }
      > | null;
    }
  >;
};

export function formatWorkoutAsText(
  session: WorkoutTextSession,
  options: WorkoutTextOptions
): string {
  const { labels } = options;
  const number = new Intl.NumberFormat(options.locale, {
    maximumFractionDigits: 1,
  });
  const weight = (kg: number) =>
    `${number.format(options.weightUnit === 'lbs' ? kg * LB_PER_KG : kg)} ${labels.weightUnit}`;
  // Short distances (a 20 m carry is 0.02 km) keep enough decimals to show.
  const shortNumber = new Intl.NumberFormat(options.locale, {
    maximumFractionDigits: 3,
  });
  const distance = (km: number, own: ExerciseDistanceUnit | null) => {
    if (own) {
      const ownNumber = new Intl.NumberFormat(options.locale, {
        maximumFractionDigits: exerciseDistanceDecimals(own),
      });
      return `${ownNumber.format(exerciseDistanceFromKm(km, own))} ${exerciseDistanceUnitLabel(own)}`;
    }
    const value = options.distanceUnit === 'miles' ? km * MI_PER_KM : km;
    const format = Math.abs(value) < 1 ? shortNumber : number;
    return `${format.format(value)} ${labels.distanceUnit}`;
  };

  const lines: string[] = [];
  if (session.name) lines.push(session.name);
  if (options.subtitle) lines.push(options.subtitle);
  if (session.notes) lines.push(session.notes);

  for (const exercise of session.exercises) {
    const exerciseLines: string[] = [];
    let workingSet = 0;
    let setShowedDistance = false;
    const modality = resolveExerciseModality(
      exercise.exercise_snapshot?.modality,
      exercise.exercise_snapshot?.category ?? null
    );
    const ownUnit = ownDistanceUnit(exercise.exercise_snapshot);
    for (const set of exercise.sets ?? []) {
      const parts: string[] = [];
      // Older timed holds keep their seconds in `reps`; only the `duration`
      // modality reads them that way, like the workout screens do.
      const isLegacyHold =
        modality === 'duration' && set.duration == null && set.reps != null;
      const seconds = isLegacyHold ? set.reps : set.duration;
      const hasWeight = set.weight != null && set.weight !== 0;
      const hasReps =
        modality !== 'duration' && set.reps != null && set.reps > 0;
      if (hasWeight && hasReps) {
        parts.push(`${weight(set.weight!)} × ${number.format(set.reps!)}`);
      } else if (hasReps) {
        parts.push(labels.reps(set.reps!));
      } else if (hasWeight) {
        parts.push(weight(set.weight!));
      }
      if (seconds != null && seconds > 0) {
        parts.push(options.formatDurationSeconds(seconds));
      }
      if (set.distance != null && set.distance > 0) {
        parts.push(distance(set.distance, ownUnit));
        setShowedDistance = true;
      }
      if (parts.length === 0) continue;
      const label = isWarmupSetType(set.set_type)
        ? labels.warmup
        : labels.set((workingSet += 1));
      exerciseLines.push(`${label}: ${parts.join(' · ')}`);
    }
    if (exerciseLines.length === 0) {
      // A cardio entry logged without sets: its own time and distance.
      const parts: string[] = [];
      if (exercise.duration_minutes != null && exercise.duration_minutes > 0) {
        parts.push(
          options.formatDurationSeconds(
            Math.round(exercise.duration_minutes * 60)
          )
        );
      }
      if (exercise.distance != null && exercise.distance > 0) {
        parts.push(distance(exercise.distance, ownUnit));
      }
      if (parts.length > 0) exerciseLines.push(parts.join(' · '));
    } else if (
      !setShowedDistance &&
      exercise.distance != null &&
      exercise.distance > 0
    ) {
      // Some imports keep the distance on the exercise only, not its sets.
      exerciseLines.push(distance(exercise.distance, ownUnit));
    }
    lines.push('');
    lines.push(exercise.exercise_snapshot?.name ?? '');
    if (exercise.notes) lines.push(`"${exercise.notes}"`);
    lines.push(...exerciseLines);
  }
  return lines.join('\n').trim();
}
