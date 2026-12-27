import {
  addDays,
  COACH_COMPARE_QUESTIONS,
  COACH_COMPARE_REPEAT_DAYS,
  compareWindow,
  isClearCompareLink,
  isCoachCompareQuestionId,
  isCompareQuestionShown,
  timingOf,
  type CoachCompareQuestionId,
  type CompareResult,
  type FeatureKey,
} from '@workspace/shared';
import aiCoachRepository from '../models/aiCoachRepository.js';
import compareService from './compareService.js';
import { log } from '../config/logging.js';

export type CompareLinkSign = NonNullable<CompareResult['sign']>;

/** One clear link the patterns coach may bring up. */
export interface CoachCompareLink {
  questionId: CoachCompareQuestionId;
  sign: CompareLinkSign;
  /** Missing for a yes/no habit, which Compare answers with a difference. */
  strength?: CompareResult['strength'];
  days: number;
  p: number;
}

/** What was found, in English, for the AI and the saved text. The apps' fixed
 * texts open with the same sentence; a test compares them. */
export const COMPARE_FINDINGS: Record<
  CoachCompareQuestionId,
  Record<CompareLinkSign, string>
> = {
  sleep_energy: {
    positive:
      'After nights you slept longer than usual, your energy tended to be higher',
    negative:
      'After nights you slept longer than usual, your energy tended to be lower',
  },
  sleep_mood: {
    positive:
      'After nights you slept longer than usual, your mood tended to be better',
    negative:
      'After nights you slept longer than usual, your mood tended to be lower',
  },
  meditation_mood: {
    positive: 'On days you meditated, your mood tended to be better',
    negative: 'On days you meditated, your mood tended to be lower',
  },
  caffeine_sleep: {
    positive:
      'On days with more caffeine than usual, you tended to sleep longer that night',
    negative:
      'On days with more caffeine than usual, you tended to sleep less that night',
  },
  steps_sleep: {
    positive:
      'On days with more steps than usual, you tended to sleep longer that night',
    negative:
      'On days with more steps than usual, you tended to sleep less that night',
  },
  training_hrv: {
    positive:
      'After days with a higher training load than usual, your overnight HRV tended to be higher',
    negative:
      'After days with a higher training load than usual, your overnight HRV tended to be lower',
  },
  training_calories: {
    positive: 'On days you trained longer than usual, you tended to eat more',
    negative: 'On days you trained longer than usual, you tended to eat less',
  },
};

/** The facts a message about this link may quote. */
export function compareLinkFacts(
  link: CoachCompareLink
): Record<string, number | string> {
  return {
    finding: COMPARE_FINDINGS[link.questionId][link.sign],
    ...(link.strength ? { link_strength: link.strength } : {}),
    days_compared: link.days,
  };
}

async function askCompare(
  userId: string,
  questionId: CoachCompareQuestionId,
  today: string
): Promise<CompareResult | null> {
  const { a, b, choice } = COACH_COMPARE_QUESTIONS[questionId];
  const { startDate, endDate } = compareWindow('90d', 'day', today);
  try {
    const { result } = await compareService.getCompare(userId, {
      a,
      b,
      mode: 'day',
      timing: timingOf(choice).timing,
      start: startDate,
      end: endDate,
    });
    return result;
  } catch (error) {
    log('warn', `Coach patterns: question ${questionId} failed`, error);
    return null;
  }
}

/**
 * Puts the switched-on questions to Compare and returns the clearest link
 * worth a message, or null to stay quiet. A link already told within
 * `COACH_COMPARE_REPEAT_DAYS` is skipped, unless it has turned round since.
 * Questions run one after the other: this is a background job, and each one
 * reads months of data.
 */
export async function findCoachCompareLink(
  userId: string,
  coachId: string,
  ruleIds: readonly string[],
  today: string,
  isShown: (feature: FeatureKey) => boolean
): Promise<CoachCompareLink | null> {
  const questionIds = ruleIds
    .filter(isCoachCompareQuestionId)
    .filter((id) =>
      isCompareQuestionShown(COACH_COMPARE_QUESTIONS[id], isShown)
    );
  if (questionIds.length === 0) return null;

  let told: Map<string, string>;
  try {
    told = await aiCoachRepository.getLastSignsByRule(
      userId,
      coachId,
      addDays(today, -COACH_COMPARE_REPEAT_DAYS)
    );
  } catch (error) {
    // Without the history a link could be repeated, and an error here would
    // cost the other coaches their messages too.
    log('warn', 'Coach patterns: message history lookup failed', error);
    return null;
  }
  let clearest: CoachCompareLink | null = null;
  for (const questionId of questionIds) {
    const result = await askCompare(userId, questionId, today);
    if (!result || !isClearCompareLink(result, questionIds.length)) continue;
    const { sign, p, strength, n } = result;
    if (sign === undefined || p === undefined) continue;
    if (told.get(questionId) === sign) continue;
    if (clearest && clearest.p <= p) continue;
    clearest = {
      questionId,
      sign,
      p,
      days: n,
      ...(strength ? { strength } : {}),
    };
  }
  return clearest;
}
