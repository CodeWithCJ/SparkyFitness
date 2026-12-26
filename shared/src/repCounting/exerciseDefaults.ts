import type { RepJoint, SideRule } from './types.ts';

export const REP_EXERCISES = [
  'squat',
  'pushUp',
  'lunge',
  'curl',
  'shoulderPress',
] as const;
export type RepExercise = (typeof REP_EXERCISES)[number];

/** `diagonal` is halfway between the front and the side. */
export type CameraView = 'front' | 'side' | 'diagonal';

export interface RepExerciseDefaults {
  joint: RepJoint;
  /** The angle the position check suggests. */
  view: CameraView;
  sideRule: SideRule;
  /**
   * Where a rep starts: with the joint straight, or wherever the person was
   * when they began (a press can start at the shoulders or overhead).
   */
  startsAt: 'straight' | 'either';
  /** Degrees the joint must move before anything can be a rep. */
  minSwing: number;
}

export const REP_EXERCISE_DEFAULTS: Record<RepExercise, RepExerciseDefaults> = {
  squat: {
    joint: 'knee',
    view: 'diagonal',
    sideRule: 'together',
    startsAt: 'straight',
    minSwing: 30,
  },
  pushUp: {
    joint: 'elbow',
    view: 'diagonal',
    sideRule: 'together',
    startsAt: 'straight',
    minSwing: 30,
  },
  lunge: {
    joint: 'knee',
    view: 'side',
    // The back knee can stay bent, so the two knees must not be averaged.
    sideRule: 'eachSide',
    startsAt: 'straight',
    minSwing: 30,
  },
  curl: {
    joint: 'elbow',
    view: 'diagonal',
    sideRule: 'eachSide',
    startsAt: 'straight',
    minSwing: 30,
  },
  shoulderPress: {
    joint: 'elbow',
    view: 'front',
    sideRule: 'eachSide',
    startsAt: 'either',
    minSwing: 30,
  },
};

const NAME_RULES: readonly [RepExercise, RegExp, RegExp?][] = [
  ['pushUp', /\b(push|press)[\s-]?ups?\b/],
  ['lunge', /\b(lunges?|split squats?|step[\s-]?ups?)\b/],
  ['squat', /\bsquats?\b/],
  ['curl', /\bcurls?\b/, /\b(leg|hamstring|nordic|wrist)\b/],
  [
    'shoulderPress',
    /\b(shoulder|overhead|military|arnold|push) press\b/,
    /\bleg\b/,
  ],
];

/**
 * Which of the supported camera exercises a name looks like, or null. A guess
 * to set the joint; the person can change it on the review screen.
 */
export function guessRepExercise(name: string): RepExercise | null {
  const lower = name.toLowerCase();
  const rule = NAME_RULES.find(
    ([, yes, no]) => yes.test(lower) && !no?.test(lower)
  );
  return rule ? rule[0] : null;
}

const WRIST_STAYS_STILL =
  /\b(leg (press(es)?|extensions?|curls?|raises?)|hamstring curls?|calf|push[\s-]?ups?|press[\s-]?ups?|planks?|crunch(es)?|sit[\s-]?ups?|hip thrusts?|glute bridges?|ankle|neck|hold|walk|run|cycling|bike)\b/;

/** False where the wrist barely moves, so a watch must not guess a number. */
export function watchCanCount(name: string): boolean {
  return !WRIST_STAYS_STILL.test(name.toLowerCase());
}
