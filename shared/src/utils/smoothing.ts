// Smoothing methods for noisy daily series, such as body weight.
//
// Both methods work on a gap-free series (one value per calendar day), so a
// caller interpolates missing days first. The weight trend does exactly that.

/** The ways a weight trend can be smoothed. `sma` is the long-standing default. */
export const WEIGHT_TREND_METHODS = ['sma', 'ema'] as const;
export type WeightTrendMethod = (typeof WEIGHT_TREND_METHODS)[number];

export const DEFAULT_WEIGHT_TREND_METHOD: WeightTrendMethod = 'sma';

/** Days in the trailing average used by the `sma` method. */
export const WEIGHT_TREND_SMA_WINDOW_DAYS = 7;

/**
 * Share of each new day's weight blended into the `ema` trend. 0.25 reacts about
 * as fast as the 7-day average without its sharp edges; The Hacker's Diet uses
 * 0.1, which lags about like a 20-day average and reads slow for daily weighers.
 */
export const DEFAULT_WEIGHT_TREND_EMA_ALPHA = 0.25;
export const MIN_WEIGHT_TREND_EMA_ALPHA = 0.05;
export const MAX_WEIGHT_TREND_EMA_ALPHA = 0.5;

export function isWeightTrendMethod(
  value: unknown
): value is WeightTrendMethod {
  return (WEIGHT_TREND_METHODS as readonly unknown[]).includes(value);
}

/** Keeps a stored or typed alpha inside the supported range; anything else is the default. */
export function clampEmaAlpha(alpha: number | null | undefined): number {
  if (alpha == null || !Number.isFinite(alpha)) {
    return DEFAULT_WEIGHT_TREND_EMA_ALPHA;
  }
  return Math.min(
    MAX_WEIGHT_TREND_EMA_ALPHA,
    Math.max(MIN_WEIGHT_TREND_EMA_ALPHA, alpha)
  );
}

/**
 * Mean of the last `window` values at each position (fewer at the start). Each
 * window is summed afresh rather than slid along, so the result is exactly what
 * a plain loop gives and never drifts by a floating-point hair over a long series.
 */
export function trailingMean(
  values: readonly number[],
  window: number
): number[] {
  const size = Math.max(1, Math.floor(window));
  return values.map((_, i) => {
    const from = Math.max(0, i - size + 1);
    let sum = 0;
    for (let j = from; j <= i; j++) sum += values[j]!;
    return sum / (i - from + 1);
  });
}

/**
 * Exponentially weighted moving average: `T[n] = T[n-1] + alpha * (W[n] - T[n-1])`,
 * seeded with the first value. Recent days count most and no day ever drops out
 * abruptly, so a single odd weigh-in fades instead of stepping the line twice.
 */
export function exponentialMovingAverage(
  values: readonly number[],
  alpha: number
): number[] {
  const a = clampEmaAlpha(alpha);
  const out: number[] = new Array<number>(values.length);
  for (let i = 0; i < values.length; i++) {
    out[i] =
      i === 0 ? values[0]! : out[i - 1]! + a * (values[i]! - out[i - 1]!);
  }
  return out;
}
