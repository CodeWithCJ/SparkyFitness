/**
 * Power curve (mean-maximal power): the best average power a ride held for
 * each length of time, as cycling apps chart it. Read from the stored track's
 * `power` readings.
 */

/** Window lengths in seconds, shortest first: 5 s up to an hour. */
export const POWER_CURVE_DURATIONS = [
  5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600,
] as const;

/** One stored trackpoint; only the time and power are read. */
export interface PowerSample {
  /** ISO 8601 instant. */
  t: string;
  /** Watts. */
  power?: number | null;
}

/**
 * A gap up to this long between readings is held at the earlier reading, as
 * smart recording spaces samples a few seconds apart. A longer gap is a pause
 * (auto-pause, a stop) and no window spans it.
 */
const MAX_HOLD_SECONDS = 10;
/** Readings above this are sensor spikes, not efforts; treated as missing. */
const MAX_PLAUSIBLE_WATTS = 2500;

/**
 * The track as runs of one reading per second. A missing or implausible
 * reading, or a pause, ends a run, so no window averages across a dropout.
 */
function secondRuns(track: readonly PowerSample[]): number[][] {
  const samples = track
    .map((sample) => ({
      t: Date.parse(sample.t),
      watts:
        typeof sample.power === 'number' &&
        Number.isFinite(sample.power) &&
        sample.power >= 0 &&
        sample.power <= MAX_PLAUSIBLE_WATTS
          ? sample.power
          : null,
    }))
    .filter((sample) => Number.isFinite(sample.t))
    .sort((a, b) => a.t - b.t);

  const runs: number[][] = [];
  let run: number[] = [];
  let carry = 0;
  const end = () => {
    if (run.length > 0) runs.push(run);
    run = [];
    carry = 0;
  };
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i] as { t: number; watts: number | null };
    if (sample.watts == null) {
      end();
      continue;
    }
    const next = samples[i + 1];
    const gap = next ? (next.t - sample.t) / 1000 : 1;
    if (gap <= 0) continue; // a repeated instant; the later one counts
    if (gap > MAX_HOLD_SECONDS) {
      run.push(sample.watts);
      carry = 0;
      end();
      continue;
    }
    // Carry the rounding remainder to the next gap so the bins add up to the
    // elapsed time instead of drifting with fractional timestamps.
    const seconds = Math.round(gap + carry);
    carry = gap + carry - seconds;
    for (let s = 0; s < seconds; s++) run.push(sample.watts);
  }
  end();
  return runs;
}

/**
 * Best average power (watts) for each duration in `durations`, lined up with
 * it; null where no stretch of the ride without a pause or dropout is that
 * long. Null for every duration when the track has no power.
 */
export function powerCurve(
  track: readonly PowerSample[],
  durations: readonly number[] = POWER_CURVE_DURATIONS
): (number | null)[] {
  const runs = secondRuns(track);
  return durations.map((duration) => {
    let best: number | null = null;
    for (const run of runs) {
      if (run.length < duration) continue;
      let sum = 0;
      for (let i = 0; i < run.length; i++) {
        sum += run[i] as number;
        if (i >= duration) sum -= run[i - duration] as number;
        if (i >= duration - 1 && (best == null || sum / duration > best)) {
          best = sum / duration;
        }
      }
    }
    return best == null ? null : Math.round(best);
  });
}

/** Whether a track has any power readings to build a curve from. */
export function trackHasPower(track: readonly PowerSample[]): boolean {
  return track.some(
    (sample) => typeof sample.power === 'number' && sample.power > 0
  );
}
