/**
 * A person's usual value of a nightly measurement (HRV, resting heart rate,
 * respiration, skin temperature) and how much it normally moves, used to judge
 * last night against their own history rather than a population norm.
 *
 * The method follows HRV-guided training practice (Plews, Buchheit, Javaloyes):
 * a centre built over several weeks and a normal band of half a standard
 * deviation either side, the "smallest worthwhile change". The centre is the
 * median, so one noisy night does not move it.
 */

/** Nights of history the band needs before it is trusted. */
export const BAND_MIN_NIGHTS = 14;
/** Half-width of the normal band, in standard deviations. */
export const BAND_HALF_WIDTH_SD = 0.5;

export interface BaselineStats {
  /** Median of the values. */
  median: number;
  /** Sample standard deviation; null with fewer than two values. */
  spread: number | null;
  nights: number;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

/** Sample standard deviation; null with fewer than two values. */
export function sampleStandardDeviation(
  values: readonly number[]
): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** Median, spread and count of the finite values; null when there are none. */
export function baselineStats(values: readonly number[]): BaselineStats | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  return {
    median: median(finite),
    spread: sampleStandardDeviation(finite),
    nights: finite.length,
  };
}
