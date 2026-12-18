import { hasVitalWarning, type Readiness } from './readiness.ts';
import type { ProgramWorkout } from './runPrograms.ts';
import { canEaseWorkout } from './runProgramAdjust.ts';
import { LOAD_OFFER_COOLDOWN_HOURS } from './runProgramLoad.ts';

/** How much shorter today's workout gets when readiness is low. */
export const READINESS_LOW_EASE_PERCENT = 20;
/** How much shorter when readiness is moderate and a watch vital is poor. */
export const READINESS_VITAL_EASE_PERCENT = 10;

export interface ReadinessSuggestion {
  /** Change to the running in the next `count` workouts (negative eases). */
  percent: number;
  count: number;
}

/**
 * Whether every work step of a workout is tagged easy effort, so making it
 * shorter would not lower the strain much. An untagged work step, or one of
 * any other effort (Zone 2 included), does not count as easy.
 */
export function isAllEasyWorkout(workout: ProgramWorkout): boolean {
  const work = workout.plan.steps.filter((step) => step.kind === 'work');
  return work.length > 0 && work.every((step) => step.effort === 'easy');
}

/**
 * When today's readiness is poor, making today's program workout shorter is
 * the safer way to carry on: low readiness eases it by 20%, moderate readiness
 * with a raised resting heart rate or a low HRV by 10%. Never harder.
 *
 * Null unless the next workout is due today, when readiness rests on training
 * form alone (the load offer already speaks for that), for a workout that is
 * all easy running, for one with no work step that easing could shorten,
 * for a finished or unstarted program, or when the plan was
 * changed in the last three days (the same cooldown as the load offer).
 */
export function suggestFromReadiness(input: {
  readiness: Pick<Readiness, 'level' | 'factors'>;
  /** The workout the program has next. */
  workout: ProgramWorkout | null | undefined;
  /** Whether that workout is due today. */
  dueToday: boolean;
  next: number;
  total: number;
  /** When the plan was last changed, as an ISO instant. */
  lastAdjustedAt?: string | null;
  nowMs: number;
}): ReadinessSuggestion | null {
  const { readiness, workout, dueToday, next, total, lastAdjustedAt, nowMs } =
    input;
  if (!dueToday || !workout) return null;
  if (next <= 0 || next >= total) return null;
  const { factors } = readiness;
  if (
    factors.sleep === undefined &&
    factors.hrv === undefined &&
    factors.restingHeartRate === undefined
  ) {
    return null;
  }
  let percent: number;
  if (readiness.level === 'low') {
    percent = READINESS_LOW_EASE_PERCENT;
  } else if (readiness.level === 'moderate' && hasVitalWarning(factors)) {
    percent = READINESS_VITAL_EASE_PERCENT;
  } else {
    return null;
  }
  if (isAllEasyWorkout(workout)) return null;
  if (!canEaseWorkout(workout, -percent)) return null;
  if (lastAdjustedAt) {
    const at = Date.parse(lastAdjustedAt);
    if (
      Number.isFinite(at) &&
      nowMs - at < LOAD_OFFER_COOLDOWN_HOURS * 3_600_000
    ) {
      return null;
    }
  }
  return { percent: -percent, count: 1 };
}
