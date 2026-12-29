/**
 * Reading a stored trackpoint series against elapsed time: what running and
 * cycling power share. Every function is pure and tolerates missing readings.
 */

/** A reading held until the next one, but never across a gap longer than this. */
export const MAX_HOLD_SECONDS = 30;
/** Rolling window the normalized power average runs over. */
export const NORMALIZED_POWER_WINDOW_SECONDS = 30;

/** A stored trackpoint: its instant and whichever sensor fields are read. */
export type SeriesPoint<K extends string> = { t: string } & Partial<
  Record<K, number | null>
>;

export interface Timed {
  /** Seconds from an arbitrary origin. */
  at: number;
  value: number;
  /** Seconds this reading is held for. */
  weight: number;
}

/**
 * Finite readings of one field, each with the time it covers. Zero is a real
 * reading for power (standing still, coasting a downhill) and is kept; for the
 * other fields zero means the sensor had nothing, so it is dropped.
 */
export function timedSeries<K extends string>(
  points: readonly SeriesPoint<K>[],
  field: K
): Timed[] {
  // Each reading is held until the next valid reading of the same field, not
  // the next trackpoint: a sensor series can be sparser than the route.
  const valid = points
    .map((point) => {
      const raw: number | null | undefined = point[field];
      return { at: Date.parse(point.t) / 1000, raw };
    })
    .filter((p) => Number.isFinite(p.at))
    .sort((a, b) => a.at - b.at)
    .filter(
      (p): p is { at: number; raw: number } =>
        typeof p.raw === 'number' &&
        Number.isFinite(p.raw) &&
        (field === 'power' ? p.raw >= 0 : p.raw > 0)
    );
  const out: Timed[] = [];
  for (let i = 0; i < valid.length; i += 1) {
    const { at, raw } = valid[i]!;
    const next = valid[i + 1];
    const gap = next ? next.at - at : 1;
    out.push({
      at,
      value: raw,
      weight: Math.min(Math.max(gap, 0), MAX_HOLD_SECONDS),
    });
  }
  return out;
}

export function weightedMean(series: readonly Timed[]): number | null {
  let total = 0;
  let seconds = 0;
  for (const s of series) {
    total += s.value * s.weight;
    seconds += s.weight;
  }
  return seconds > 0 ? total / seconds : null;
}

/**
 * The series as one value per elapsed second, each reading held until the
 * next. A pause or dropout (a gap longer than MAX_HOLD_SECONDS) starts a new
 * segment, so a window never spans it. Fractional spacing is resampled against
 * elapsed time rather than rounded per interval.
 */
export function perSecondSegments(series: readonly Timed[]): number[][] {
  const groups: Timed[][] = [];
  let current: Timed[] = [];
  for (const s of series) {
    const prev = current[current.length - 1];
    if (prev && s.at - prev.at > MAX_HOLD_SECONDS) {
      groups.push(current);
      current = [];
    }
    current.push(s);
  }
  if (current.length > 0) groups.push(current);
  return groups.map((group) => {
    const start = group[0]!.at;
    const last = group[group.length - 1]!;
    const total = Math.floor(last.at + last.weight - start + 1e-9);
    const out: number[] = [];
    let index = 0;
    for (let k = 0; k < total; k += 1) {
      const lo = start + k;
      const hi = lo + 1;
      while (
        index < group.length - 1 &&
        group[index]!.at + group[index]!.weight <= lo + 1e-9
      ) {
        index += 1;
      }
      // Average the readings over the second by how long each one covers it.
      let sum = 0;
      let covered = 0;
      for (
        let j = index;
        j < group.length && group[j]!.at < hi - 1e-9;
        j += 1
      ) {
        const from = Math.max(group[j]!.at, lo);
        const to = Math.min(group[j]!.at + group[j]!.weight, hi);
        if (to > from) {
          sum += (to - from) * group[j]!.value;
          covered += to - from;
        }
      }
      out.push(covered > 0 ? sum / covered : group[index]!.value);
    }
    return out;
  });
}

export const round = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * Normalized power: a 30 second rolling average, each value raised to the
 * fourth power, averaged, and rooted. It weights surges more than a plain
 * mean, so a hilly or interval effort scores above its average power.
 * Null with under 30 seconds of power.
 */
export function normalizedPower(
  points: readonly { t: string; power?: number | null }[]
): number | null {
  const window = NORMALIZED_POWER_WINDOW_SECONDS;
  let fourth = 0;
  let count = 0;
  for (const seconds of perSecondSegments(timedSeries(points, 'power'))) {
    if (seconds.length < window) continue;
    let sum = seconds.slice(0, window).reduce((a, b) => a + b, 0);
    for (let i = window; i <= seconds.length; i += 1) {
      fourth += (sum / window) ** 4;
      count += 1;
      if (i < seconds.length) sum += seconds[i]! - seconds[i - window]!;
    }
  }
  return count > 0 ? (fourth / count) ** 0.25 : null;
}

/** Seconds of the series spent in each of `count` zones. */
export function secondsInZones(
  series: readonly Timed[],
  zoneIndex: (value: number) => number,
  count: number
): number[] {
  const seconds = new Array<number>(count).fill(0);
  for (const s of series) {
    const zone = zoneIndex(s.value);
    seconds[zone] = (seconds[zone] ?? 0) + s.weight;
  }
  return seconds.map((value) => Math.round(value));
}
