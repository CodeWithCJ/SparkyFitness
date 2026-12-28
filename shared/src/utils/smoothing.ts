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
  const safeWindow = Number.isFinite(window) ? window : 1;
  const size = Math.max(1, Math.floor(safeWindow));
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

/**
 * Ordinary least-squares polynomial regression of degree `order` evaluated at each `xs[i]`.
 * Normalizes `xs` into `[-1, 1]` so high-order powers stay numerically stable across long
 * date ranges. Falls back to the mean if `xs` has zero span or the system is singular.
 */
export function polynomialFit(
  xs: readonly number[],
  ys: readonly number[],
  order: number
): number[] {
  const n = Math.min(xs.length, ys.length);
  if (n === 0) return [];
  if (n === 1) return [ys[0]!];

  let minX = Infinity;
  let maxX = -Infinity;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i]!;
    const y = ys[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      return new Array<number>(n).fill(NaN);
    }
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    sumY += y;
  }
  const span = maxX - minX;
  const meanY = sumY / n;
  if (span === 0) return new Array<number>(n).fill(meanY);

  const safeOrder = Number.isFinite(order) ? order : 1;
  const deg = Math.min(Math.max(1, Math.floor(safeOrder)), n - 1);
  const size = deg + 1;
  const us = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    us[i] = (2 * (xs[i]! - minX)) / span - 1;
  }

  // Build normal equations A * c = b.
  const A: number[][] = Array.from({ length: size }, () =>
    new Array<number>(size).fill(0)
  );
  const b = new Array<number>(size).fill(0);
  for (let i = 0; i < n; i++) {
    const u = us[i]!;
    const y = ys[i]!;
    let uPow = 1;
    const powers = new Array<number>(2 * deg + 1);
    for (let p = 0; p <= 2 * deg; p++) {
      powers[p] = uPow;
      uPow *= u;
    }
    for (let r = 0; r < size; r++) {
      b[r]! += y * powers[r]!;
      for (let c = 0; c < size; c++) {
        A[r]![c]! += powers[r + c]!;
      }
    }
  }

  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < size; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col]![col]!);
    for (let r = col + 1; r < size; r++) {
      const val = Math.abs(A[r]![col]!);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12 * Math.max(1, n))
      return new Array<number>(n).fill(meanY);
    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow]!, A[col]!];
      [b[col], b[pivotRow]] = [b[pivotRow]!, b[col]!];
    }
    const pivot = A[col]![col]!;
    for (let r = col + 1; r < size; r++) {
      const factor = A[r]![col]! / pivot;
      if (factor === 0) continue;
      for (let c = col; c < size; c++) {
        A[r]![c]! -= factor * A[col]![c]!;
      }
      b[r]! -= factor * b[col]!;
    }
  }

  const coeffs = new Array<number>(size).fill(0);
  for (let r = size - 1; r >= 0; r--) {
    let sum = b[r]!;
    for (let c = r + 1; c < size; c++) {
      sum -= A[r]![c]! * coeffs[c]!;
    }
    coeffs[r] = sum / A[r]![r]!;
  }

  return us.map((u) => {
    let acc = 0;
    let uPow = 1;
    for (let k = 0; k < size; k++) {
      acc += coeffs[k]! * uPow;
      uPow *= u;
    }
    return acc;
  });
}
