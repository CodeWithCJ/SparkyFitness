/**
 * Injury and pain tracking: the areas a person can log, the pain scale and the
 * warning signs. Ids only; labels live in each app's locale files. Separate from
 * the symptom body map, whose stored region ids are too coarse for an injury.
 *
 * Nothing here diagnoses or clears anyone to train.
 */

export const INJURY_AREAS = [
  'neck',
  'shoulder',
  'elbow',
  'wrist',
  'hand',
  'upperBack',
  'lowerBack',
  'chest',
  'abdomen',
  'hip',
  'groin',
  'glute',
  'quadriceps',
  'hamstring',
  'knee',
  'shin',
  'calf',
  'achilles',
  'ankle',
  'foot',
  'other',
] as const;
export type InjuryArea = (typeof INJURY_AREAS)[number];

export const INJURY_SIDES = ['left', 'right', 'both', 'none'] as const;
export type InjurySide = (typeof INJURY_SIDES)[number];

/** Areas on the midline, which have no left or right. */
const MIDLINE_AREAS: readonly InjuryArea[] = [
  'neck',
  'upperBack',
  'lowerBack',
  'chest',
  'abdomen',
];

export function injuryAreaHasSide(area: InjuryArea): boolean {
  return !MIDLINE_AREAS.includes(area);
}

export const PAIN_MIN = 0;
export const PAIN_MAX = 10;
export const PAIN_LEVELS: readonly number[] = Array.from(
  { length: PAIN_MAX - PAIN_MIN + 1 },
  (_, index) => PAIN_MIN + index
);

export const CHECKIN_MOMENTS = [
  'during',
  'after',
  'nextMorning',
  'other',
] as const;
export type CheckinMoment = (typeof CHECKIN_MOMENTS)[number];

/** Signs that need a doctor, shown before anything about training. */
export const INJURY_WARNING_SIGNS = [
  'fever',
  'suddenSwelling',
  'numbness',
  'bonePain',
  'cannotBearWeight',
] as const;
export type InjuryWarningSign = (typeof INJURY_WARNING_SIGNS)[number];

export interface InjuryStatus {
  recovered_on: string | null;
}

/** An injury is open until it is marked recovered. */
export function isInjuryOpen(injury: InjuryStatus): boolean {
  return injury.recovered_on === null;
}
