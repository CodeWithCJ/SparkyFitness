import type { FormReference } from './reference.ts';

export const FORM_EXERCISES = ['squat', 'deadlift'] as const;
export type FormExercise = (typeof FORM_EXERCISES)[number];

export type FormView = 'front' | 'side' | 'diagonal';
export type FormPhase = 'bottom' | 'lift' | 'top' | 'lower';

export const FORM_CHECK_IDS = [
  'hands',
  'shoulders',
  'hips',
  'knees',
  'depth',
  'lean',
  'heels',
  'straight',
  'slowing',
] as const;
export type FormCheckId = (typeof FORM_CHECK_IDS)[number];

export type CheckState = 'ok' | 'off' | 'unclear';
export type DepthGoal = 'usual' | 'parallel' | 'deeper';
export type ReferenceSource = 'guide' | 'library' | 'first_reps' | 'none';

export interface FormCheckStatus {
  id: FormCheckId;
  value: number | null;
  state: CheckState;
}

export interface FormCue {
  rep: number;
  id: FormCheckId;
  amount: number;
}

export interface FormRepResult {
  rep: number;
  lowerMs: number | null;
  liftMs: number | null;
  liftSpeed: number | null;
  depth: number | null;
  speedVsFirst: number | null;
  checks: Partial<Record<FormCheckId, number>>;
  off: FormCheckId[];
  offAmounts: Partial<Record<FormCheckId, number>>;
}

export interface FormSummary {
  steadyUntilRep: number;
  offReps: { rep: number; check: FormCheckId; amount: number }[];
  lastRepSpeedChange: number | null;
  unclearChecks: FormCheckId[];
}

export interface FormSnapshot {
  phase: FormPhase;
  height: number;
  checks: FormCheckStatus[];
  latestCue: FormCue | null;
  finishedReps: FormRepResult[];
  referenceSource: ReferenceSource;
  cameraMoved: boolean;
}

export interface FormSetResult {
  exercise: FormExercise;
  view: FormView;
  referenceSource: ReferenceSource;
  cameraMoved: boolean;
  reps: FormRepResult[];
  cues: FormCue[];
  summary: FormSummary;
}

export interface FormReferenceInput {
  source: Exclude<ReferenceSource, 'first_reps' | 'none'>;
  value: FormReference;
}

export interface FormEngineOptions {
  exercise: FormExercise;
  view: FormView;
  aspectRatio?: number;
  references?: readonly FormReferenceInput[];
  disabledChecks?: readonly FormCheckId[];
  depthGoal?: DepthGoal;
  wideStance?: boolean;
}

export interface CheckSpec {
  views: readonly FormView[];
  /** 'high_off' fails above limit; 'low_off' fails below limit. */
  direction: 'high_off' | 'low_off';
  /** Starting general limit before a personal reference, or null if reference-only. */
  generalLimit: number | null;
  /** Minimum tolerance around a personal usual value. */
  tolerance: number;
  /** Live checks require 200 ms continuous fault; end checks are decided at rep end. */
  timing: 'live' | 'end';
  /** Rationale for the starting limit. */
  comment: string;
}

export interface FormExerciseSpec {
  heightSource: 'hips' | 'wrists';
  /** Where a rep begins and returns to. */
  startEnd: 'top' | 'bottom';
  checks: Partial<Record<FormCheckId, CheckSpec>>;
}

export const FORM_CHECK_PRIORITY: readonly FormCheckId[] = [
  'hands',
  'knees',
  'hips',
  'lean',
  'heels',
  'straight',
  'depth',
  'shoulders',
  'slowing',
];

export const FORM_EXERCISE_SPECS: Record<FormExercise, FormExerciseSpec> = {
  squat: {
    heightSource: 'hips',
    startEnd: 'top',
    checks: {
      shoulders: {
        views: ['front'],
        direction: 'high_off',
        // > 5 deg shoulder tilt flags clear bar/trunk asymmetry from front.
        generalLimit: 5,
        tolerance: 5,
        timing: 'live',
        comment: 'Shoulder line tilt in degrees relative to standing baseline.',
      },
      hips: {
        views: ['front'],
        direction: 'high_off',
        // > 6% of body scale hip shift relative to ankles flags lateral weight shift.
        generalLimit: 0.06,
        tolerance: 0.06,
        timing: 'live',
        comment: 'Hip-to-ankle horizontal offset divided by body scale.',
      },
      knees: {
        views: ['front'],
        direction: 'low_off',
        // Knee gap < 0.8 * ankle gap while bent flags knee valgus.
        generalLimit: 0.8,
        tolerance: 0.15,
        timing: 'live',
        comment: 'Knee gap divided by ankle gap while clearly bent.',
      },
      depth: {
        views: ['front', 'side', 'diagonal'],
        direction: 'low_off',
        // Depth is judged against a reference (15% drop) or an explicit depthGoal.
        generalLimit: null,
        tolerance: 0.15,
        timing: 'end',
        comment: 'Hip drop as a share of standing hip height.',
      },
      lean: {
        views: ['side'],
        direction: 'high_off',
        // > 60 deg forward trunk lean from vertical in a standard squat.
        generalLimit: 60,
        tolerance: 12,
        timing: 'live',
        comment: 'Trunk angle from vertical in degrees, largest in the rep.',
      },
      heels: {
        views: ['side'],
        direction: 'high_off',
        // > 15 deg foot angle change from standing indicates heel lift.
        generalLimit: 15,
        tolerance: 15,
        timing: 'live',
        comment: 'Foot angle change in degrees from standing baseline.',
      },
      straight: {
        views: ['side'],
        direction: 'low_off',
        // < 150 deg without a standing baseline (or > 15 deg below standing baseline).
        generalLimit: 150,
        tolerance: 15,
        timing: 'end',
        comment: 'Minimum of knee and hip angle at the top of the rep.',
      },
      slowing: {
        views: ['front', 'side', 'diagonal'],
        direction: 'low_off',
        // > 30% slower than rep 1 of this set (speed ratio < 0.7).
        generalLimit: 0.7,
        tolerance: 0.3,
        timing: 'end',
        comment: 'Lift speed relative to rep 1 of this set.',
      },
    },
  },
  deadlift: {
    heightSource: 'wrists',
    startEnd: 'bottom',
    checks: {
      hands: {
        views: ['front'],
        direction: 'high_off',
        // > 4 deg wrist line tilt flags uneven bar pull.
        generalLimit: 4,
        tolerance: 4,
        timing: 'live',
        comment: 'Wrist line tilt in degrees while holding the bar.',
      },
      shoulders: {
        views: ['front'],
        direction: 'high_off',
        // > 5 deg shoulder line tilt flags uneven pull.
        generalLimit: 5,
        tolerance: 5,
        timing: 'live',
        comment: 'Shoulder line tilt in degrees relative to standing baseline.',
      },
      hips: {
        views: ['front'],
        direction: 'high_off',
        // > 6% of body scale hip shift relative to ankles.
        generalLimit: 0.06,
        tolerance: 0.06,
        timing: 'live',
        comment: 'Hip-to-ankle horizontal offset divided by body scale.',
      },
      lean: {
        views: ['side'],
        direction: 'high_off',
        // Deadlift trunk angle varies by anthropometry; judge only against a reference.
        generalLimit: null,
        tolerance: 12,
        timing: 'live',
        comment: 'Trunk angle from vertical in degrees; reference-only.',
      },
      straight: {
        views: ['side'],
        direction: 'low_off',
        // < 150 deg without a standing baseline (or > 15 deg below standing baseline).
        generalLimit: 150,
        tolerance: 15,
        timing: 'end',
        comment: 'Minimum of knee and hip angle at lockout.',
      },
      slowing: {
        views: ['front', 'side', 'diagonal'],
        direction: 'low_off',
        // > 30% slower than rep 1 of this set.
        generalLimit: 0.7,
        tolerance: 0.3,
        timing: 'end',
        comment: 'Lift speed relative to rep 1 of this set.',
      },
    },
  },
};
