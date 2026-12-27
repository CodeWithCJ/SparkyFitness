import { describe, expect, it } from 'vitest';
import {
  COOK_TIMER_MAX_SECONDS,
  durationInStepText,
  formatTimerClock,
  stepTimerSeconds,
  timerSecondsLeft,
} from '@workspace/shared';

describe('durationInStepText', () => {
  it.each([
    ['Bake for 20 minutes.', 1200],
    ['Simmer 20-25 mins until thick', 1200],
    ['Rest 1.5 hours', 5400],
    ['Boil for 30 seconds', 30],
    ['Cook 10 to 12 min', 600],
    ['Chill 2 hrs', 7200],
  ])('reads %s', (text, seconds) => {
    expect(durationInStepText(text)).toBe(seconds);
  });

  it('ignores steps without a duration', () => {
    expect(durationInStepText('Preheat the oven to 180 C')).toBeNull();
    expect(durationInStepText('Cut into 2 cm pieces')).toBeNull();
    expect(durationInStepText('Season to taste')).toBeNull();
  });

  it('refuses a timer longer than a day', () => {
    expect(durationInStepText('Ferment for 72 hours')).toBeNull();
  });
});

describe('stepTimerSeconds', () => {
  it('prefers the saved timer, capped at a day', () => {
    expect(
      stepTimerSeconds({ text: 'Bake 20 minutes', timer_seconds: 900 })
    ).toBe(900);
    expect(stepTimerSeconds({ text: 'x', timer_seconds: 10 * 24 * 3600 })).toBe(
      COOK_TIMER_MAX_SECONDS
    );
  });
  it('falls back to the text', () => {
    expect(
      stepTimerSeconds({ text: 'Bake 20 minutes', timer_seconds: null })
    ).toBe(1200);
  });
});

describe('timer clock', () => {
  it('formats minutes and hours', () => {
    expect(formatTimerClock(245)).toBe('4:05');
    expect(formatTimerClock(3729)).toBe('1:02:09');
    expect(formatTimerClock(-5)).toBe('0:00');
  });
  it('counts down to zero', () => {
    expect(timerSecondsLeft(10_000, 8_500)).toBe(2);
    expect(timerSecondsLeft(10_000, 12_000)).toBe(0);
  });
});
