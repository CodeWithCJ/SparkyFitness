import { FASTING_OUTCOMES, type FastingEndReason } from '@workspace/shared';

/** English defaults for how a fast ended and why (#2521); the locale file overrides them. */
export const ENGLISH_FAST_OUTCOMES: Record<
  (typeof FASTING_OUTCOMES)[number],
  string
> = {
  completed: 'Completed as planned',
  ended_early: 'Ended early',
  extended: 'Extended beyond target',
  interrupted: 'Interrupted accidentally',
  manual: 'Ended manually, no target',
};

export const ENGLISH_FAST_REASONS: Record<FastingEndReason, string> = {
  target_reached: 'Planned meal / target reached',
  hunger: 'Hunger',
  cravings: 'Cravings',
  social: 'Social / family event',
  work: 'Work / schedule',
  travel: 'Travel',
  exercise: 'Exercise / recovery',
  felt_unwell: 'Felt unwell',
  medication: 'Medication / medical reason',
  consumed_calories: 'Accidentally consumed calories',
  forgot: 'Forgot I was fasting',
  chose_to_end: 'Chose to end early',
  sleep_schedule: 'Sleep / shift schedule',
  other: 'Other',
};
