import {
  REP_EXERCISE_DEFAULTS,
  guessRepExercise,
  type RepExercise,
  type RepExerciseDefaults,
} from './exerciseDefaults.ts';
import { formExerciseFor } from './form/exercise.ts';
import type { FormExercise } from './form/types.ts';

/**
 * What kind of movement an exercise is, chosen by a person so that camera
 * counting does not depend on the exercise's name or its language. Only the id
 * is stored (`exercises.movement_type`); everything else is a default here.
 */
export const MOVEMENT_TYPES = [
  'curl',
  'shoulderPress',
  'pushUp',
  'chestPress',
  'row',
  'pullUp',
  'tricepsExtension',
  'raise',
  'fly',
  'pullover',
  'squat',
  'lunge',
  'legPress',
  'legExtension',
  'legCurl',
  'jump',
  'deadlift',
  'hinge',
  'hipThrust',
  'legRaise',
  'crunch',
  'hipAbduction',
  'kickback',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export interface MovementProfile extends RepExerciseDefaults {
  /** Set only for the movements that have written form checks. */
  form?: FormExercise;
}

const profile = (
  joint: RepExerciseDefaults['joint'],
  view: RepExerciseDefaults['view'],
  extra: Partial<MovementProfile> = {}
): MovementProfile => ({
  joint,
  view,
  sideRule: 'together',
  startsAt: 'straight',
  minSwing: 30,
  ...extra,
});

const either = { startsAt: 'either' } as const;
const eachSide = { sideRule: 'eachSide' } as const;

export const MOVEMENT_PROFILES: Record<MovementType, MovementProfile> = {
  curl: REP_EXERCISE_DEFAULTS.curl,
  shoulderPress: REP_EXERCISE_DEFAULTS.shoulderPress,
  pushUp: REP_EXERCISE_DEFAULTS.pushUp,
  chestPress: profile('elbow', 'side'),
  row: profile('elbow', 'side'),
  pullUp: profile('elbow', 'front'),
  tricepsExtension: profile('elbow', 'side', either),
  raise: profile('shoulder', 'front'),
  fly: profile('shoulder', 'front', either),
  pullover: profile('shoulder', 'side', either),
  squat: { ...REP_EXERCISE_DEFAULTS.squat, form: 'squat' },
  lunge: REP_EXERCISE_DEFAULTS.lunge,
  legPress: profile('knee', 'side', either),
  legExtension: profile('knee', 'side', either),
  legCurl: profile('knee', 'side'),
  jump: profile('knee', 'side'),
  deadlift: { ...REP_EXERCISE_DEFAULTS.deadlift, form: 'deadlift' },
  hinge: profile('hip', 'side'),
  hipThrust: profile('hip', 'side', { ...either, startsBent: true }),
  legRaise: profile('hip', 'side'),
  crunch: profile('hip', 'side', { ...either, minSwing: 20 }),
  hipAbduction: profile('hip', 'front', eachSide),
  kickback: profile('hip', 'side', eachSide),
};

export function isMovementType(value: unknown): value is MovementType {
  return (MOVEMENT_TYPES as readonly unknown[]).includes(value);
}

export interface RepMovement {
  /** The chosen type, or null when it is left to the name. */
  movementType: MovementType | null;
  /** The camera exercise the name looks like. */
  exercise: RepExercise | null;
  defaults: RepExerciseDefaults;
  formExercise: FormExercise | null;
  /** False when neither a choice nor the name says what this is. */
  known: boolean;
}

/** The person's choice comes first; the name is the fallback. */
export function resolveRepMovement(
  name: string,
  movementType?: string | null
): RepMovement {
  const exercise = guessRepExercise(name);
  if (isMovementType(movementType)) {
    const { form, ...defaults } = MOVEMENT_PROFILES[movementType];
    return {
      movementType,
      exercise,
      defaults,
      formExercise: form ?? null,
      known: true,
    };
  }
  return {
    movementType: null,
    exercise,
    defaults: REP_EXERCISE_DEFAULTS[exercise ?? 'squat'],
    formExercise: formExerciseFor(name),
    known: exercise !== null,
  };
}
