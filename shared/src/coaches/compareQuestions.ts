import type { CompareQuestion } from '../compare/question.ts';
import type { CompareResult } from '../compare/analyze.ts';
import { ALPHA } from '../compare/stats.ts';

/**
 * The questions the `patterns` coach puts to Compare once a week. Each id is
 * also the id of its rule in the catalog, so a person can switch single
 * questions off. Sleep is dated by the day the person woke, so "that night" is
 * the next day.
 */
export const COACH_COMPARE_QUESTIONS = {
  sleep_energy: { a: 'timeAsleep', b: 'energy', choice: 'sameDay' },
  sleep_mood: { a: 'timeAsleep', b: 'mood', choice: 'sameDay' },
  meditation_mood: { a: 'meditated', b: 'mood', choice: 'sameDay' },
  caffeine_sleep: { a: 'caffeine', b: 'timeAsleep', choice: 'nextDay' },
  steps_sleep: { a: 'steps', b: 'timeAsleep', choice: 'nextDay' },
  training_hrv: { a: 'trainingLoad', b: 'overnightHrv', choice: 'nextDay' },
  training_calories: { a: 'workoutMinutes', b: 'calories', choice: 'sameDay' },
} as const satisfies Record<string, CompareQuestion>;

export type CoachCompareQuestionId = keyof typeof COACH_COMPARE_QUESTIONS;

export const COACH_COMPARE_QUESTION_IDS = Object.keys(
  COACH_COMPARE_QUESTIONS
) as CoachCompareQuestionId[];

export function isCoachCompareQuestionId(
  id: string
): id is CoachCompareQuestionId {
  return Object.hasOwn(COACH_COMPARE_QUESTIONS, id);
}

/** The same finding is not repeated within this many days, which is also how
 * far back each question looks. */
export const COACH_COMPARE_REPEAT_DAYS = 90;

/**
 * Whether Compare's answer is clear enough for a coach to bring up unasked.
 * Compare answers one question the person chose; a coach asks several, and
 * each has its own chance of a link that is only luck. So its p value must
 * pass Compare's limit divided by the number of questions asked. A link that
 * weekends may explain, or that is stronger the other way round, is not clear.
 */
export function isClearCompareLink(
  result: CompareResult,
  questionsAsked: number
): boolean {
  return (
    result.status === 'ok' &&
    result.linked === true &&
    result.sign !== undefined &&
    result.p !== undefined &&
    result.p < ALPHA / Math.max(1, questionsAsked) &&
    result.checks.weekend !== 'mayBeWeekends' &&
    result.checks.direction !== 'strongerOtherWay'
  );
}
