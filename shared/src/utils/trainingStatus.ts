import { addDays } from './timezone.ts';
import type { FitnessFatiguePoint, FormStatus } from './fitnessFatigue.ts';

/**
 * A one-word read of where training is heading, in the spirit of a sports
 * watch's training status: how the fitness curve moved over four weeks, how
 * this week compares, and which way VO2 max went. Descriptive only: it says
 * what the numbers did, never that something is wrong, and every status has a
 * plain cause a person can recognise (a lighter week, a break, a hard block).
 */
export type TrainingStatus =
  | 'noData'
  | 'learning'
  /** Fitness steady or rising and VO2 max rising. */
  | 'productive'
  /** Fitness rising; VO2 max steady, falling a little, or not measured. */
  | 'building'
  /** Fitness about where it was four weeks ago. */
  | 'maintaining'
  /** A lighter stretch: fresh against fitness, fitness holding. */
  | 'recovery'
  /** This week well above the usual. */
  | 'highLoad'
  /** VO2 max down while training holds steady. */
  | 'unproductive'
  /** Fitness well down after weeks of lighter training. */
  | 'detraining';

export type Vo2MaxTrend = 'up' | 'flat' | 'down';

export interface TrainingStatusResult {
  status: TrainingStatus;
  /** Change in fitness over `TRAINING_STATUS_WINDOW_DAYS`, in percent. */
  fitnessChangePercent: number | null;
  /** Change in VO2 max between the window's halves; null without readings. */
  vo2MaxChange: number | null;
  vo2MaxTrend: Vo2MaxTrend | null;
}

/** Days the fitness and VO2 max changes are measured over. */
export const TRAINING_STATUS_WINDOW_DAYS = 28;
/** Fitness under this (load points) is too little training to read a trend. */
const MIN_FITNESS = 1;
/** Fitness up this share or more over the window is rising. */
const RISING_SHARE = 0.05;
/** Fitness down this share or more over the window is detraining. */
const DETRAINING_SHARE = -0.25;
/** Fatigue this far above fitness (form / fitness) is a much heavier week. */
const HIGH_LOAD_FORM_SHARE = -0.3;
/** VO2 max moving less than this (ml/kg/min) is steady. */
const VO2_MAX_STEP = 0.5;

const mean = (values: readonly number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;

/**
 * Which way VO2 max went over the window ending `today`: the average reading
 * of its second half against its first. Null unless both halves have one.
 */
export function vo2MaxTrend(
  readings: readonly { day: string; value: number }[],
  today: string
): { trend: Vo2MaxTrend; change: number } | null {
  const start = addDays(today, -(TRAINING_STATUS_WINDOW_DAYS - 1));
  const middle = addDays(today, -(TRAINING_STATUS_WINDOW_DAYS / 2 - 1));
  const inWindow = readings.filter(
    (r) => r.day >= start && r.day <= today && Number.isFinite(r.value)
  );
  const first = inWindow.filter((r) => r.day < middle).map((r) => r.value);
  const second = inWindow.filter((r) => r.day >= middle).map((r) => r.value);
  if (first.length === 0 || second.length === 0) return null;
  const change = mean(second) - mean(first);
  return {
    change: Math.round(change * 10) / 10,
    trend:
      change >= VO2_MAX_STEP ? 'up' : change <= -VO2_MAX_STEP ? 'down' : 'flat',
  };
}

/**
 * Training status from the fitness / fatigue curve (`computeFitnessFatigue`,
 * oldest first, last point today) and VO2 max readings. The checks run in
 * order and the first that fits wins:
 *
 * 1. Not enough history: `noData` or `learning`, as the curve says.
 * 2. Fitness down a quarter or more in four weeks: `detraining`.
 * 3. Fatigue well above fitness: `highLoad`.
 * 4. Fresh against fitness: `recovery`.
 * 5. VO2 max down while fitness holds: `unproductive`.
 * 6. VO2 max up while fitness holds or rises: `productive`.
 * 7. Fitness up 5 % or more: `building`.
 * 8. Otherwise `maintaining`.
 */
export function computeTrainingStatus(
  points: readonly FitnessFatiguePoint[],
  formStatus: FormStatus,
  vo2MaxReadings: readonly { day: string; value: number }[]
): TrainingStatusResult {
  const today = points[points.length - 1];
  const vo2 = today ? vo2MaxTrend(vo2MaxReadings, today.day) : null;
  const result = (
    status: TrainingStatus,
    fitnessChangePercent: number | null = null
  ): TrainingStatusResult => ({
    status,
    fitnessChangePercent,
    vo2MaxChange: vo2?.change ?? null,
    vo2MaxTrend: vo2?.trend ?? null,
  });

  if (!today || formStatus === 'noData') return result('noData');
  if (formStatus === 'learning') return result('learning');
  const before = points[points.length - 1 - TRAINING_STATUS_WINDOW_DAYS];
  if (!before) return result('learning');
  if (today.fitness < MIN_FITNESS && before.fitness < MIN_FITNESS) {
    return result('noData');
  }

  const share =
    (today.fitness - before.fitness) / Math.max(before.fitness, MIN_FITNESS);
  // A baseline under MIN_FITNESS is clamped for the status rules, so the
  // percentage would not match the real change; withhold it then.
  const percent =
    before.fitness >= MIN_FITNESS ? Math.round(share * 100) : null;
  const formShare = today.fitness > 0 ? today.form / today.fitness : 0;

  if (share <= DETRAINING_SHARE) return result('detraining', percent);
  if (formShare < HIGH_LOAD_FORM_SHARE) return result('highLoad', percent);
  if (formStatus === 'fresh') return result('recovery', percent);
  if (vo2?.trend === 'down' && share > -RISING_SHARE) {
    return result('unproductive', percent);
  }
  if (vo2?.trend === 'up' && share > -RISING_SHARE) {
    return result('productive', percent);
  }
  if (share >= RISING_SHARE) return result('building', percent);
  return result('maintaining', percent);
}
