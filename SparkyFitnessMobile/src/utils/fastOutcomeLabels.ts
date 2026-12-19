import type { TFunction } from 'i18next';
import type { FastingEndReason, FastingOutcome } from '@workspace/shared';

/** Translated names for how a fast ended and why (#2521), one literal key each. */
export function fastOutcomeLabels(t: TFunction): {
  outcomes: Record<FastingOutcome, string>;
  reasons: Record<FastingEndReason, string>;
} {
  return {
    outcomes: {
      completed: t('fastingOutcome.outcomes.completed', {
        defaultValue: 'Completed as planned',
      }),
      ended_early: t('fastingOutcome.outcomes.endedEarly', {
        defaultValue: 'Ended early',
      }),
      extended: t('fastingOutcome.outcomes.extended', {
        defaultValue: 'Extended beyond target',
      }),
      interrupted: t('fastingOutcome.outcomes.interrupted', {
        defaultValue: 'Interrupted accidentally',
      }),
      manual: t('fastingOutcome.outcomes.manual', {
        defaultValue: 'Ended manually, no target',
      }),
    },
    reasons: {
      target_reached: t('fastingOutcome.reasons.targetReached', {
        defaultValue: 'Planned meal / target reached',
      }),
      hunger: t('fastingOutcome.reasons.hunger', { defaultValue: 'Hunger' }),
      cravings: t('fastingOutcome.reasons.cravings', {
        defaultValue: 'Cravings',
      }),
      social: t('fastingOutcome.reasons.social', {
        defaultValue: 'Social / family event',
      }),
      work: t('fastingOutcome.reasons.work', {
        defaultValue: 'Work / schedule',
      }),
      travel: t('fastingOutcome.reasons.travel', { defaultValue: 'Travel' }),
      exercise: t('fastingOutcome.reasons.exercise', {
        defaultValue: 'Exercise / recovery',
      }),
      felt_unwell: t('fastingOutcome.reasons.feltUnwell', {
        defaultValue: 'Felt unwell',
      }),
      medication: t('fastingOutcome.reasons.medication', {
        defaultValue: 'Medication / medical reason',
      }),
      consumed_calories: t('fastingOutcome.reasons.consumedCalories', {
        defaultValue: 'Accidentally consumed calories',
      }),
      forgot: t('fastingOutcome.reasons.forgot', {
        defaultValue: 'Forgot I was fasting',
      }),
      chose_to_end: t('fastingOutcome.reasons.choseToEnd', {
        defaultValue: 'Chose to end early',
      }),
      sleep_schedule: t('fastingOutcome.reasons.sleepSchedule', {
        defaultValue: 'Sleep / shift schedule',
      }),
      other: t('fastingOutcome.reasons.other', { defaultValue: 'Other' }),
    },
  };
}
