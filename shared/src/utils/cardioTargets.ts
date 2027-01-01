/**
 * Targets of a cardio set (#4344): distance, time, pace and effort planned in
 * a workout preset or plan, and how a logged set compares with them. The
 * planned values are copied onto the set when the workout starts
 * (`exercise_entry_sets.planned`), so a later template edit does not change
 * what an old workout is compared with.
 *
 * Pace is stored in seconds per km and distance in km. Both are shown in the
 * exercise's unit; an exercise measured in metres shows pace in the account's
 * unit, since nobody reads a pace per metre.
 */
import {
  isCardioModality,
  type ExerciseModality,
} from '../constants/exercise.ts';
import {
  exerciseDistanceDecimals,
  exerciseDistanceFromKm,
  exerciseDistanceToKm,
  exerciseDistanceUnitLabel,
  type AccountDistanceUnit,
  type ExerciseDistanceUnit,
} from './exerciseUnits.ts';
import { formatRaceTime } from './raceTimePredictions.ts';

export const TARGET_RPE_MIN = 1;
export const TARGET_RPE_MAX = 10;
/** Slowest pace accepted, seconds per km (10 hours): a guard against typos. */
export const TARGET_PACE_MAX = 36000;

/** What a cardio set was planned to be. Absent and null both mean no target. */
export interface PlannedSetTargets {
  /** Seconds. */
  duration?: number | null;
  /** Km. */
  distance?: number | null;
  /** Seconds per km. */
  pace?: number | null;
  rpe?: number | null;
}

/** The target fields of a preset or plan set. */
export interface TemplateSetTargets {
  duration?: number | string | null;
  distance?: number | string | null;
  target_pace?: number | string | null;
  target_rpe?: number | string | null;
}

function positive(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A logged effort: zero is a real value, unlike a plan or a distance. */
function nonNegative(value: number | string | null | undefined): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** The unit an exercise's pace is shown per. */
export function cardioPaceUnit(
  exerciseUnit: ExerciseDistanceUnit,
  accountUnit: AccountDistanceUnit
): AccountDistanceUnit {
  return exerciseUnit === 'm' ? accountUnit : exerciseUnit;
}

/** A stored pace (seconds per km) per `unit`. */
export function paceFromSecondsPerKm(
  secondsPerKm: number,
  unit: AccountDistanceUnit
): number {
  return secondsPerKm * exerciseDistanceToKm(1, unit);
}

/** A pace typed per `unit`, back to seconds per km. */
export function paceToSecondsPerKm(
  secondsPerUnit: number,
  unit: AccountDistanceUnit
): number {
  return secondsPerUnit / exerciseDistanceToKm(1, unit);
}

/** Seconds per km of an effort, or null without both a time and a distance. */
export function setPaceSecondsPerKm(
  durationSeconds: number | null | undefined,
  distanceKm: number | null | undefined
): number | null {
  const duration = positive(durationSeconds);
  const distance = positive(distanceKm);
  return duration === null || distance === null ? null : duration / distance;
}

/**
 * The plan to store on a set started from a template set, or undefined when
 * there is none. Only cardio has one. A set without the `target_pace` key
 * came from a server that does not store plans and would refuse the field, so
 * it gives none either.
 */
export function plannedTargetsFromTemplate(
  set: TemplateSetTargets,
  modality: ExerciseModality
): PlannedSetTargets | undefined {
  if (!isCardioModality(modality) || set.target_pace === undefined) {
    return undefined;
  }
  const planned = {
    duration: positive(set.duration),
    distance: positive(set.distance),
    pace: positive(set.target_pace),
    rpe: positive(set.target_rpe),
  };
  return Object.values(planned).some((value) => value !== null)
    ? planned
    : undefined;
}

export type CardioTargetMetric = 'distance' | 'duration' | 'pace' | 'rpe';

export interface CardioTargetComparison {
  metric: CardioTargetMetric;
  planned: number;
  /** Null when the set has nothing logged for it. */
  actual: number | null;
}

/**
 * Each planned target next to what was logged, in display order. Pace is
 * worked out from the logged time and distance. Empty without a plan.
 */
export function comparePlannedTargets(
  planned: PlannedSetTargets | null | undefined,
  set: {
    duration?: number | null;
    distance?: number | null;
    rpe?: number | null;
  }
): CardioTargetComparison[] {
  if (!planned) return [];
  const rows: [
    CardioTargetMetric,
    number | null | undefined,
    number | null | undefined,
  ][] = [
    ['distance', planned.distance, positive(set.distance)],
    ['duration', planned.duration, positive(set.duration)],
    ['pace', planned.pace, setPaceSecondsPerKm(set.duration, set.distance)],
    ['rpe', planned.rpe, nonNegative(set.rpe)],
  ];
  return rows.flatMap(([metric, target, actual]) => {
    const value = positive(target);
    return value === null
      ? []
      : [{ metric, planned: value, actual: actual ?? null }];
  });
}

export interface CardioTargetFormat {
  exerciseUnit: ExerciseDistanceUnit;
  accountUnit: AccountDistanceUnit;
  /** Localizes a plain number; the default uses a point and no grouping. */
  formatNumber?: (value: number, maxDecimals: number) => string;
}

const plainNumber = (value: number, maxDecimals: number) =>
  String(parseFloat(value.toFixed(maxDecimals)));

/** `1.5 mi`, `12:00`, `8:00 /mi` or `8`: one target or logged value. */
export function formatCardioTarget(
  metric: CardioTargetMetric,
  value: number,
  { exerciseUnit, accountUnit, formatNumber = plainNumber }: CardioTargetFormat
): string {
  switch (metric) {
    case 'distance':
      return `${formatNumber(
        exerciseDistanceFromKm(value, exerciseUnit),
        exerciseDistanceDecimals(exerciseUnit)
      )} ${exerciseDistanceUnitLabel(exerciseUnit)}`;
    case 'duration':
      return formatRaceTime(value);
    case 'pace': {
      const unit = cardioPaceUnit(exerciseUnit, accountUnit);
      return `${formatRaceTime(paceFromSecondsPerKm(value, unit))} /${exerciseDistanceUnitLabel(unit)}`;
    }
    case 'rpe':
      return formatNumber(value, 1);
  }
}

/**
 * How far the logged value is from the plan, signed (`+0:12`, `-0.1 mi`,
 * `+1`). Null when nothing was logged, or when both read the same.
 */
export function formatCardioTargetDifference(
  { metric, planned, actual }: CardioTargetComparison,
  format: CardioTargetFormat
): string | null {
  if (actual === null) return null;
  const plannedText = formatCardioTarget(metric, planned, format);
  const actualText = formatCardioTarget(metric, actual, format);
  if (plannedText === actualText) return null;
  const sign = actual > planned ? '+' : '-';
  // Clock values are subtracted as shown, so 8:00 and 7:52 differ by 0:08.
  const paceUnit = cardioPaceUnit(format.exerciseUnit, format.accountUnit);
  const shown = (value: number) =>
    Math.round(
      metric === 'pace' ? paceFromSecondsPerKm(value, paceUnit) : value
    );
  if (metric === 'pace' || metric === 'duration') {
    return `${sign}${formatRaceTime(Math.abs(shown(actual) - shown(planned)))}`;
  }
  return `${sign}${formatCardioTarget(metric, Math.abs(actual - planned), format)}`;
}
