import {
  addDays,
  clampEmaAlpha,
  computeDailyWeightTrend,
  computeWeightTrend,
  DEFAULT_WEIGHT_TREND_EMA_ALPHA,
  exponentialMovingAverage,
  isWeightTrendMethod,
  trailingMean,
} from '@workspace/shared';

const START = '2026-01-01';
const series = (weights: number[]) =>
  weights.map((weight, i) => ({ date: addDays(START, i), weight }));

describe('trailingMean', () => {
  it('averages the last N values, fewer at the start', () => {
    expect(trailingMean([2, 4, 6, 8], 2)).toEqual([2, 3, 5, 7]);
    expect(trailingMean([10], 7)).toEqual([10]);
    expect(trailingMean([], 7)).toEqual([]);
  });

  it('matches a plain loop exactly over a long series', () => {
    const values = Array.from(
      { length: 400 },
      (_, i) => 80 + Math.sin(i) * 1.3
    );
    const expected = values.map((_, i) => {
      const from = Math.max(0, i - 6);
      let sum = 0;
      for (let j = from; j <= i; j++) sum += values[j]!;
      return sum / (i - from + 1);
    });
    expect(trailingMean(values, 7)).toEqual(expected);
  });
});

describe('exponentialMovingAverage', () => {
  it('starts at the first value and moves a share of the way to each new one', () => {
    const out = exponentialMovingAverage([80, 78], 0.25);
    expect(out[0]).toBe(80);
    expect(out[1]).toBeCloseTo(79.5, 10);
  });

  it('closes the gap after a step by (1 - alpha) each day', () => {
    const out = exponentialMovingAverage(
      [...Array<number>(10).fill(80), ...Array<number>(6).fill(78)],
      0.25
    );
    for (let k = 1; k <= 6; k++) {
      expect(out[9 + k]).toBeCloseTo(78 + 2 * 0.75 ** k, 9);
    }
  });

  it('stays put on a flat series and handles an empty one', () => {
    expect(exponentialMovingAverage([5, 5, 5], 0.4)).toEqual([5, 5, 5]);
    expect(exponentialMovingAverage([], 0.4)).toEqual([]);
  });
});

describe('clampEmaAlpha / isWeightTrendMethod', () => {
  it('keeps a value inside 0.05 to 0.5 and falls back to the default', () => {
    expect(clampEmaAlpha(0.2)).toBe(0.2);
    expect(clampEmaAlpha(0.01)).toBe(0.05);
    expect(clampEmaAlpha(0.9)).toBe(0.5);
    expect(clampEmaAlpha(Number.NaN)).toBe(DEFAULT_WEIGHT_TREND_EMA_ALPHA);
    expect(clampEmaAlpha(null)).toBe(DEFAULT_WEIGHT_TREND_EMA_ALPHA);
    expect(clampEmaAlpha(undefined)).toBe(DEFAULT_WEIGHT_TREND_EMA_ALPHA);
  });

  it('knows the two methods', () => {
    expect(isWeightTrendMethod('sma')).toBe(true);
    expect(isWeightTrendMethod('ema')).toBe(true);
    expect(isWeightTrendMethod('kalman')).toBe(false);
  });
});

describe('weight trend with a smoothing option', () => {
  // The long-standing behaviour, written out so a change to the default cannot slip by.
  function referenceSma(weights: number[]): number[] {
    return weights.map((_, i) => {
      const from = Math.max(0, i - 6);
      let sum = 0;
      for (let j = from; j <= i; j++) sum += weights[j]!;
      return sum / (i - from + 1);
    });
  }
  const noisy = Array.from(
    { length: 120 },
    (_, i) => 90 - i * 0.05 + ((i * 7) % 5) * 0.3
  );

  it('defaults to the 7-day average, unchanged', () => {
    const expected = referenceSma(noisy);
    expect(computeWeightTrend(series(noisy)).map((p) => p.trend)).toEqual(
      expected
    );
    expect(
      computeWeightTrend(series(noisy), { method: 'sma' }).map((p) => p.trend)
    ).toEqual(expected);
    expect(computeDailyWeightTrend(series(noisy)).map((p) => p.trend)).toEqual(
      expected
    );
  });

  it('interpolates a gap before smoothing, as it always has', () => {
    const trend = computeWeightTrend([
      { date: START, weight: 80 },
      { date: addDays(START, 4), weight: 84 },
    ]);
    expect(trend[1]!.trend).toBe(82);
  });

  it('smooths with an exponential average when asked', () => {
    const step = [...Array<number>(10).fill(80), ...Array<number>(6).fill(78)];
    const trend = computeWeightTrend(series(step), {
      method: 'ema',
      alpha: 0.25,
    });
    expect(trend[trend.length - 1]!.trend).toBeCloseTo(78 + 2 * 0.75 ** 6, 9);
    expect(trend).toHaveLength(step.length);
  });

  it('uses the default alpha when none is given, and clamps a wild one', () => {
    const step = [80, 80, 78];
    const byDefault = computeWeightTrend(series(step), { method: 'ema' });
    const explicit = computeWeightTrend(series(step), {
      method: 'ema',
      alpha: DEFAULT_WEIGHT_TREND_EMA_ALPHA,
    });
    expect(byDefault).toEqual(explicit);
    const wild = computeWeightTrend(series(step), { method: 'ema', alpha: 5 });
    expect(wild[2]!.trend).toBeCloseTo(80 + 0.5 * (78 - 80), 9);
  });

  it('copes with gaps in the weigh-ins by interpolating first', () => {
    const sparse = [
      { date: START, weight: 90 },
      { date: addDays(START, 14), weight: 88 },
      { date: addDays(START, 28), weight: 86 },
    ];
    const daily = computeDailyWeightTrend(sparse, { method: 'ema' });
    expect(daily).toHaveLength(29);
    for (let i = 1; i < daily.length; i++) {
      expect(daily[i]!.trend).toBeLessThanOrEqual(daily[i - 1]!.trend);
    }
  });
});
