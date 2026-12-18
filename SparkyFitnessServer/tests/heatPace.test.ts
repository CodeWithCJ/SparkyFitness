import { describe, expect, it } from 'vitest';
import {
  adjustPaceBandForHeat,
  adjustPlanPaceForHeat,
  dewPointFromHumidity,
  heatPaceAdjustment,
  type IntervalPlan,
} from '@workspace/shared';

// °C for a given °F, so each case reads as the chart's sum.
const c = (f: number) => ((f - 32) * 5) / 9;

describe('heatPaceAdjustment', () => {
  it.each([
    [100, 0],
    [101, 0.5],
    [110, 0.5],
    [111, 1],
    [120, 1],
    [130, 2],
    [140, 3],
    [150, 4.5],
    [160, 6],
    [170, 8],
    [180, 10],
  ])('a sum of %i °F slows pace by %d%%', (sumF, percent) => {
    // Split the sum between temperature and dew point.
    expect(heatPaceAdjustment(c(sumF - 50), c(50))).toEqual({
      kind: 'adjust',
      percent,
      sumF,
    });
  });

  it('says no pace targets above 180', () => {
    expect(heatPaceAdjustment(c(100), c(81))).toEqual({
      kind: 'noPaceTargets',
      sumF: 181,
    });
  });

  it('converts from Celsius: 29 °C and dew point 21 °C is about 154 °F, 6%', () => {
    expect(heatPaceAdjustment(29, 21)).toEqual({
      kind: 'adjust',
      percent: 6,
      sumF: 154,
    });
  });

  it('is null for values that are not numbers', () => {
    expect(heatPaceAdjustment(Number.NaN, 10)).toBeNull();
    expect(heatPaceAdjustment(10, Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('dewPointFromHumidity', () => {
  it('follows the Magnus formula', () => {
    expect(dewPointFromHumidity(30, 50)).toBeCloseTo(18.4, 1);
    expect(dewPointFromHumidity(20, 100)).toBe(20);
  });

  it('is null for an impossible humidity', () => {
    expect(dewPointFromHumidity(20, 0)).toBeNull();
    expect(dewPointFromHumidity(20, 101)).toBeNull();
  });
});

describe('adjustPaceBandForHeat', () => {
  it('slows both edges', () => {
    expect(
      adjustPaceBandForHeat({ minSecondsPerKm: 300, maxSecondsPerKm: 330 }, 4)
    ).toEqual({ minSecondsPerKm: 312, maxSecondsPerKm: 343 });
  });

  it('keeps the band at 0% and drops one slowed past the slowest pace', () => {
    const band = { minSecondsPerKm: 300, maxSecondsPerKm: 330 };
    expect(adjustPaceBandForHeat(band, 0)).toEqual(band);
    expect(
      adjustPaceBandForHeat(
        { minSecondsPerKm: 1100, maxSecondsPerKm: 1150 },
        10
      )
    ).toBeNull();
  });
});

describe('adjustPlanPaceForHeat', () => {
  const plan: IntervalPlan = {
    style: 'fastEasy',
    steps: [
      {
        kind: 'warmup',
        seconds: 600,
        pace: { minSecondsPerKm: 360, maxSecondsPerKm: 400 },
      },
      {
        kind: 'work',
        seconds: 300,
        effort: 'tempo',
        pace: { minSecondsPerKm: 270, maxSecondsPerKm: 290 },
        heartRate: { minBpm: 160, maxBpm: 175 },
      },
      {
        kind: 'work',
        seconds: 900,
        effort: 'zone2',
        pace: { minSecondsPerKm: 400, maxSecondsPerKm: 440 },
        heartRate: { minBpm: 130, maxBpm: 145 },
      },
      { kind: 'cooldown', seconds: 300 },
    ],
  };

  it('slows every pace range but never a heart-rate range or a Zone 2 step', () => {
    const adjusted = adjustPlanPaceForHeat(plan, {
      kind: 'adjust',
      percent: 10,
      sumF: 175,
    });
    expect(adjusted.steps[0].pace).toEqual({
      minSecondsPerKm: 396,
      maxSecondsPerKm: 440,
    });
    expect(adjusted.steps[1].pace).toEqual({
      minSecondsPerKm: 297,
      maxSecondsPerKm: 319,
    });
    expect(adjusted.steps[1].heartRate).toEqual(plan.steps[1].heartRate);
    expect(adjusted.steps[2]).toEqual(plan.steps[2]);
    expect(adjusted.steps[3]).toEqual(plan.steps[3]);
  });

  it('leaves the plan alone at 0% and drops pace ranges when too hot', () => {
    expect(
      adjustPlanPaceForHeat(plan, { kind: 'adjust', percent: 0, sumF: 90 })
    ).toBe(plan);
    const hot = adjustPlanPaceForHeat(plan, {
      kind: 'noPaceTargets',
      sumF: 185,
    });
    expect(hot.steps[0].pace).toBeUndefined();
    expect(hot.steps[1].pace).toBeUndefined();
    expect(hot.steps[1].heartRate).toEqual(plan.steps[1].heartRate);
    expect(hot.steps[2].pace).toBeUndefined();
    expect(hot.steps[2].heartRate).toEqual(plan.steps[2].heartRate);
    expect(hot.steps[3]).toEqual(plan.steps[3]);
  });
});
