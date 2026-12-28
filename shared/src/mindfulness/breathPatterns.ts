/**
 * Breathing patterns for the web and mobile breathing guides (#3888): the shape
 * of one breath, the built-in patterns, and the second-by-second pacing. The
 * steps are ids only; each app words them.
 */

/** One breath, in whole seconds. A hold of 0 is skipped. */
export interface BreathTiming {
  inhale: number;
  /** Lungs full, after the inhale. */
  hold_in: number;
  exhale: number;
  /** Lungs empty, after the exhale. */
  hold_out: number;
}

export type BreathPhase = keyof BreathTiming;

export const BREATH_PHASES = [
  'inhale',
  'hold_in',
  'exhale',
  'hold_out',
] as const satisfies readonly BreathPhase[];

export const BREATH_PHASE_MAX_SECONDS = 60;
export const BREATHING_PATTERN_NAME_MAX = 60;
/** Saved patterns per person. */
export const BREATHING_PATTERNS_MAX = 30;

/** A breath needs an inhale and an exhale; only the holds can be left out. */
export function breathPhaseMinSeconds(phase: BreathPhase): number {
  return phase === 'inhale' || phase === 'exhale' ? 1 : 0;
}

export const BUILTIN_BREATHING_PATTERNS = {
  box: { inhale: 4, hold_in: 4, exhale: 4, hold_out: 4 },
  relax: { inhale: 4, hold_in: 7, exhale: 8, hold_out: 0 },
  coherence: { inhale: 5, hold_in: 0, exhale: 5, hold_out: 0 },
  extended_exhale: { inhale: 4, hold_in: 0, exhale: 6, hold_out: 0 },
} as const satisfies Record<string, BreathTiming>;

export type BuiltinBreathingPatternKey =
  keyof typeof BUILTIN_BREATHING_PATTERNS;

export const BUILTIN_BREATHING_PATTERN_KEYS = Object.keys(
  BUILTIN_BREATHING_PATTERNS
) as BuiltinBreathingPatternKey[];

export function isBuiltinBreathingPatternKey(
  key: string
): key is BuiltinBreathingPatternKey {
  return Object.hasOwn(BUILTIN_BREATHING_PATTERNS, key);
}

/** True when every step is a whole number of seconds inside its limits. */
export function isValidBreathTiming(timing: BreathTiming): boolean {
  return BREATH_PHASES.every((phase) => {
    const seconds = timing[phase];
    return (
      Number.isInteger(seconds) &&
      seconds >= breathPhaseMinSeconds(phase) &&
      seconds <= BREATH_PHASE_MAX_SECONDS
    );
  });
}

/**
 * The usual short form: "4-6" without holds, "4-7-8" with only the first hold,
 * and all four numbers as soon as there is a hold after the exhale.
 */
export function formatBreathTiming({
  inhale,
  hold_in,
  exhale,
  hold_out,
}: BreathTiming): string {
  if (hold_out > 0) return [inhale, hold_in, exhale, hold_out].join('-');
  return (hold_in > 0 ? [inhale, hold_in, exhale] : [inhale, exhale]).join('-');
}

/** Where a running breathing guide is. */
export interface BreathPacerState {
  phase: BreathPhase;
  secondsLeft: number;
  /** Full breaths finished so far. */
  cycles: number;
}

/** The start of a breath; pass `cycles` when resuming a paused run. */
export function startBreath(
  timing: BreathTiming,
  cycles = 0
): BreathPacerState {
  return { phase: 'inhale', secondsLeft: timing.inhale, cycles };
}

/** The state one second later. Pure, so it can run in a state updater. */
export function advanceBreath(
  timing: BreathTiming,
  state: BreathPacerState
): BreathPacerState {
  if (state.secondsLeft > 1) {
    return { ...state, secondsLeft: state.secondsLeft - 1 };
  }
  const next = BREATH_PHASES.slice(BREATH_PHASES.indexOf(state.phase) + 1).find(
    (phase) => timing[phase] > 0
  );
  return next
    ? { ...state, phase: next, secondsLeft: timing[next] }
    : startBreath(timing, state.cycles + 1);
}

/** What the pattern picker of a breathing guide has chosen: see `resolveBreathingPattern`. */
export const CUSTOM_BREATHING_PATTERN_KEY = 'custom';

/** The pattern a run uses and a session stores; `name` only for a saved one. */
export interface ResolvedBreathingPattern extends BreathTiming {
  key: string;
  name: string | null;
}

/**
 * The pattern behind the picker's choice: a built-in key, the id of a saved
 * pattern, or `custom` for the numbers being typed. A saved pattern that is
 * gone (deleted on another device) reads as box breathing.
 */
export function resolveBreathingPattern(
  choice: string,
  saved: readonly (BreathTiming & { id: string; name: string })[],
  custom: BreathTiming
): ResolvedBreathingPattern {
  if (choice === CUSTOM_BREATHING_PATTERN_KEY) {
    return { key: CUSTOM_BREATHING_PATTERN_KEY, name: null, ...custom };
  }
  const pattern = saved.find(({ id }) => id === choice);
  if (pattern) {
    const { name, inhale, hold_in, exhale, hold_out } = pattern;
    return {
      key: CUSTOM_BREATHING_PATTERN_KEY,
      name,
      inhale,
      hold_in,
      exhale,
      hold_out,
    };
  }
  const key = isBuiltinBreathingPatternKey(choice) ? choice : 'box';
  return { key, name: null, ...BUILTIN_BREATHING_PATTERNS[key] };
}

/** "Evening 4-6", or the name alone when it already spells the timing out. */
export function breathingPatternCaption(
  name: string,
  timing: BreathTiming
): string {
  const short = formatBreathTiming(timing);
  // Only the whole timing counts: "4-6" inside "4-6-2" is another timing.
  const spelledOut = new RegExp(`(^|[^\\d-])${short}($|[^\\d-])`);
  return spelledOut.test(name) ? name : `${name} ${short}`;
}
