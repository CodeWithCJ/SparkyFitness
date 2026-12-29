import { describe, expect, it } from 'vitest';
import {
  advanceBreath,
  breathingPatternCaption,
  BUILTIN_BREATHING_PATTERNS,
  formatBreathTiming,
  isValidBreathTiming,
  resolveBreathingPattern,
  startBreath,
  type BreathTiming,
} from '@workspace/shared';

const timing = (
  inhale: number,
  hold_in: number,
  exhale: number,
  hold_out: number
): BreathTiming => ({ inhale, hold_in, exhale, hold_out });

/** The phase shown in each second, and the cycles counted after them. */
const run = (pattern: BreathTiming, seconds: number) => {
  let state = startBreath(pattern);
  const phases: string[] = [];
  for (let i = 0; i < seconds; i += 1) {
    phases.push(state.phase);
    state = advanceBreath(pattern, state);
  }
  return { phases, state };
};

describe('breathing patterns', () => {
  it('paces 4-6 without holds and starts over after ten seconds', () => {
    const { phases, state } = run(
      BUILTIN_BREATHING_PATTERNS.extended_exhale,
      10
    );
    expect(phases).toEqual([
      ...Array<string>(4).fill('inhale'),
      ...Array<string>(6).fill('exhale'),
    ]);
    expect(state).toEqual({ phase: 'inhale', secondsLeft: 4, cycles: 1 });
  });

  it('keeps one-second steps and a lone second hold', () => {
    const { phases, state } = run(timing(1, 0, 1, 1), 6);
    expect(phases).toEqual([
      'inhale',
      'exhale',
      'hold_out',
      'inhale',
      'exhale',
      'hold_out',
    ]);
    expect(state.cycles).toBe(2);
  });

  it('writes the usual short form', () => {
    expect(formatBreathTiming(timing(4, 0, 6, 0))).toBe('4-6');
    expect(formatBreathTiming(timing(4, 7, 8, 0))).toBe('4-7-8');
    expect(formatBreathTiming(timing(4, 0, 6, 2))).toBe('4-0-6-2');
  });

  it('does not repeat a timing the name already has', () => {
    expect(breathingPatternCaption('Evening', timing(4, 0, 6, 0))).toBe(
      'Evening 4-6'
    );
    expect(breathingPatternCaption('4-7-8 Relax', timing(4, 7, 8, 0))).toBe(
      '4-7-8 Relax'
    );
  });

  it('adds the timing when the name holds a longer one that starts the same', () => {
    expect(breathingPatternCaption('Evening 4-6-2', timing(4, 0, 6, 0))).toBe(
      'Evening 4-6-2 4-6'
    );
    expect(breathingPatternCaption('14-6', timing(4, 0, 6, 0))).toBe(
      '14-6 4-6'
    );
  });

  it('needs whole seconds, and an inhale and exhale', () => {
    expect(isValidBreathTiming(timing(4, 0, 6, 0))).toBe(true);
    expect(isValidBreathTiming(timing(0, 0, 6, 0))).toBe(false);
    expect(isValidBreathTiming(timing(4, 0, 61, 0))).toBe(false);
    expect(isValidBreathTiming(timing(4.5, 0, 6, 0))).toBe(false);
    expect(isValidBreathTiming(timing(NaN, 0, 6, 0))).toBe(false);
  });

  it('resolves built-in, saved, typed and deleted choices', () => {
    const custom = timing(3, 1, 5, 2);
    const saved = [{ id: 'a', name: 'Evening', ...timing(4, 0, 7, 0) }];
    expect(resolveBreathingPattern('relax', saved, custom).key).toBe('relax');
    expect(resolveBreathingPattern('a', saved, custom)).toEqual({
      key: 'custom',
      name: 'Evening',
      ...timing(4, 0, 7, 0),
    });
    expect(resolveBreathingPattern('custom', saved, custom)).toEqual({
      key: 'custom',
      name: null,
      ...custom,
    });
    expect(resolveBreathingPattern('gone', saved, custom).key).toBe('box');
  });
});
