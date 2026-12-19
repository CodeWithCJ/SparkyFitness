import { describe, expect, it } from 'vitest';
import {
  computeReadiness,
  isAllEasyWorkout,
  suggestFromReadiness,
  type ProgramWorkout,
} from '@workspace/shared';

const intervals: ProgramWorkout = {
  week: 2,
  day: 1,
  plan: {
    style: 'runWalk',
    steps: [
      { kind: 'warmup', seconds: 300 },
      { kind: 'work', seconds: 180 },
      { kind: 'recovery', seconds: 90 },
      { kind: 'work', seconds: 180 },
      { kind: 'cooldown', seconds: 300 },
    ],
  },
};

const easyRun: ProgramWorkout = {
  week: 2,
  day: 2,
  plan: {
    style: 'fastEasy',
    steps: [
      { kind: 'work', seconds: 1500, effort: 'easy' },
      { kind: 'work', seconds: 600, effort: 'easy' },
    ],
  },
};

const nowMs = Date.parse('2026-10-13T12:00:00Z');
const base = {
  readiness: { level: 'low' as const, factors: { sleep: 40, form: 50 } },
  workout: intervals,
  dueToday: true,
  next: 5,
  total: 27,
  nowMs,
};

describe('suggestFromReadiness', () => {
  it('eases today by 20% when readiness is low', () => {
    expect(suggestFromReadiness(base)).toEqual({ percent: -20, count: 1 });
  });

  it('eases today by 10% when readiness is moderate with a poor watch vital', () => {
    expect(
      suggestFromReadiness({
        ...base,
        readiness: { level: 'moderate', factors: { form: 90, hrv: 30 } },
      })
    ).toEqual({ percent: -10, count: 1 });
  });

  it('stays quiet when readiness is moderate without a vital warning, or high', () => {
    expect(
      suggestFromReadiness({
        ...base,
        readiness: { level: 'moderate', factors: { form: 60, hrv: 55 } },
      })
    ).toBeNull();
    expect(
      suggestFromReadiness({
        ...base,
        readiness: { level: 'high', factors: { sleep: 95 } },
      })
    ).toBeNull();
    expect(
      suggestFromReadiness({
        ...base,
        readiness: { level: 'noData', factors: {} },
      })
    ).toBeNull();
  });

  it('needs sleep, HRV or resting heart rate, not training form alone', () => {
    expect(
      suggestFromReadiness({
        ...base,
        readiness: { level: 'low', factors: { form: 10 } },
      })
    ).toBeNull();
    expect(
      suggestFromReadiness({
        ...base,
        readiness: {
          level: 'low',
          factors: { form: 10, restingHeartRate: 30 },
        },
      })
    ).not.toBeNull();
  });

  it('only speaks when the next workout is due today', () => {
    expect(suggestFromReadiness({ ...base, dueToday: false })).toBeNull();
    expect(suggestFromReadiness({ ...base, workout: null })).toBeNull();
  });

  it('skips a workout that is all easy running', () => {
    expect(suggestFromReadiness({ ...base, workout: easyRun })).toBeNull();
  });

  it('does nothing before the first workout or after the last', () => {
    expect(suggestFromReadiness({ ...base, next: 0 })).toBeNull();
    expect(suggestFromReadiness({ ...base, next: 27 })).toBeNull();
  });

  it('waits three days after any plan change', () => {
    expect(
      suggestFromReadiness({ ...base, lastAdjustedAt: '2026-10-11T13:00:00Z' })
    ).toBeNull();
    expect(
      suggestFromReadiness({ ...base, lastAdjustedAt: '2026-10-10T11:00:00Z' })
    ).toEqual({ percent: -20, count: 1 });
    expect(
      suggestFromReadiness({ ...base, lastAdjustedAt: 'not a date' })
    ).not.toBeNull();
  });

  it('never suggests a harder workout', () => {
    for (const level of ['low', 'moderate', 'high', 'noData'] as const) {
      const offer = suggestFromReadiness({
        ...base,
        readiness: { level, factors: { sleep: 30, hrv: 20 } },
      });
      if (offer) expect(offer.percent).toBeLessThan(0);
    }
  });

  it('makes no offer when no work step is long enough to shorten', () => {
    const strides: ProgramWorkout = {
      week: 2,
      day: 3,
      plan: {
        style: 'fastEasy',
        steps: [
          { kind: 'work', seconds: 10, effort: 'tempo' },
          { kind: 'work', seconds: 15, effort: 'tempo' },
        ],
      },
    };
    expect(suggestFromReadiness({ ...base, workout: strides })).toBeNull();
  });

  it('works with a computed readiness', () => {
    const readiness = computeReadiness({
      fitnessFatigue: { points: [], today: null, status: 'noData' },
      restingHeartRate: {
        current: 80,
        recentNights: 7,
        baseline: 55,
        spread: 2,
        nights: 14,
      },
      sleepHours: 3,
      sleepNeedHours: 8,
    });
    expect(readiness.level).toBe('low');
    expect(readiness.sleep).toEqual({ hours: 3, needHours: 8 });
    expect(suggestFromReadiness({ ...base, readiness })).toEqual({
      percent: -20,
      count: 1,
    });
  });
});

describe('isAllEasyWorkout', () => {
  it('counts only easy work steps as easy, untagged and Zone 2 ones not', () => {
    expect(isAllEasyWorkout(easyRun)).toBe(true);
    expect(isAllEasyWorkout(intervals)).toBe(false);
    expect(
      isAllEasyWorkout({
        ...easyRun,
        plan: {
          ...easyRun.plan,
          steps: [
            { kind: 'work', seconds: 600, effort: 'easy' },
            { kind: 'work', seconds: 60, effort: 'stride' },
          ],
        },
      })
    ).toBe(false);
    expect(
      isAllEasyWorkout({
        ...easyRun,
        plan: {
          ...easyRun.plan,
          steps: [{ kind: 'work', seconds: 1800, effort: 'zone2' }],
        },
      })
    ).toBe(false);
  });
});
