import {
  heartRateZoneRange,
  type ResolvedHeartRateZones,
} from './heartRateZones.ts';

/** A lap with its clock times, as the API or the database returns them. */
export interface TimedLap {
  lap_type?: string | null;
  start_time: string | Date;
  end_time: string | Date;
}

/** Measured running time against zone 2, in milliseconds. */
export interface RunZone2Time {
  inZoneMs: number;
  aboveMs: number;
  belowMs: number;
}

/** Whole percents of the measured running time; they add up to 100. */
export interface Zone2Percents {
  inZonePercent: number;
  abovePercent: number;
  belowPercent: number;
}

export interface RunZone2Share extends Zone2Percents {
  lowerBpm: number;
  upperBpm: number;
}

/** Zone 2 as the zones stored with a run drew it (the watch's own bounds). */
export interface StoredZone2Bounds {
  lowerBpm: number;
  upperBpm: number;
  /** Where zone 3 starts. */
  aboveFloor: number;
}

/**
 * Zone 2's bounds from a run's stored zones, so the share agrees with the
 * zones chart drawn from them. Only occupied zones are stored, so zone 3 may be
 * missing; zone 2's upper bound then gives the floor above it. Null when zone 2
 * has no lower bound or nothing tells where it ends.
 */
export function storedZone2Bounds(
  rows: readonly {
    zone: number;
    lowerBpm: number | null;
    upperBpm: number | null;
  }[]
): StoredZone2Bounds | null {
  const two = rows.find((row) => row.zone === 2);
  const three = rows.find((row) => row.zone === 3);
  if (!two || two.lowerBpm === null) return null;
  const aboveFloor =
    three?.lowerBpm ?? (two.upperBpm === null ? null : two.upperBpm + 1);
  if (aboveFloor === null || aboveFloor <= two.lowerBpm) return null;
  return {
    lowerBpm: two.lowerBpm,
    upperBpm: two.upperBpm ?? aboveFloor - 1,
    aboveFloor,
  };
}
// The same cap as computeTimeInZones: a longer gap is not one reading held.
const MAX_GAP_MS = 60_000;
// Below this much of the running time with a heart rate, a share would describe
// the readings rather than the run.
const MIN_COVERAGE = 0.5;

/**
 * The person's zone 2, or null when percentage or reserve zones rest on the
 * typical max heart rate, which says nothing about the person.
 */
export function ownZone2Range(
  resolved: ResolvedHeartRateZones
): { lowerBpm: number; upperBpm: number } | null {
  if (
    resolved.maxHrSource === 'fallback' &&
    resolved.effectiveMethod !== 'custom'
  ) {
    return null;
  }
  return heartRateZoneRange(resolved, 2);
}

/** Null when there is no measured time. */
export function zone2Percents(time: RunZone2Time): Zone2Percents | null {
  const measured = time.inZoneMs + time.aboveMs + time.belowMs;
  if (!(measured > 0)) return null;
  const inZonePercent = Math.round((time.inZoneMs / measured) * 100);
  const abovePercent = Math.min(
    100 - inZonePercent,
    Math.round((time.aboveMs / measured) * 100)
  );
  return {
    inZonePercent,
    abovePercent,
    belowPercent: 100 - inZonePercent - abovePercent,
  };
}

/**
 * How much of a run's running, its active laps, was spent in heart rate zone 2.
 * The walking of a warm-up, recovery or cool-down is left out, so it cannot
 * make a hard run look easy. Null when a lap has no kind, when heart rate
 * covers less than half of the running, or without zones of the person's own.
 * A run's own stored zones, when it has them, take the place of the person's
 * current zones, so the line and the zones chart never show two different
 * Zone 2 ranges.
 */
export function zone2TimeOfRun(
  laps: readonly TimedLap[],
  samples: readonly { timestamp: number; bpm: number }[],
  resolved: ResolvedHeartRateZones | null,
  stored: StoredZone2Bounds | null = null
): RunZone2Time | null {
  let range: { lowerBpm: number; upperBpm: number } | null;
  let aboveFloor: number | undefined;
  if (stored) {
    range = { lowerBpm: stored.lowerBpm, upperBpm: stored.upperBpm };
    aboveFloor = stored.aboveFloor;
  } else {
    if (!resolved) return null;
    range = ownZone2Range(resolved);
    aboveFloor = resolved.floors[2];
  }
  if (!range || aboveFloor === undefined) return null;

  const windows: { start: number; end: number }[] = [];
  for (const lap of laps) {
    if (!lap.lap_type) return null;
    if (lap.lap_type !== 'active') continue;
    const start = new Date(lap.start_time).getTime();
    const end = new Date(lap.end_time).getTime();
    if (end > start) windows.push({ start, end });
  }
  const runningMs = windows.reduce((sum, w) => sum + w.end - w.start, 0);
  if (runningMs === 0) return null;

  const ordered = samples
    .filter((s) => Number.isFinite(s.timestamp) && s.bpm > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  let below = 0;
  let inZone = 0;
  let above = 0;
  ordered.forEach((sample, i) => {
    const next = ordered[i + 1];
    if (!next) return;
    const until = Math.min(next.timestamp, sample.timestamp + MAX_GAP_MS);
    let ms = 0;
    for (const w of windows) {
      ms += Math.max(
        0,
        Math.min(until, w.end) - Math.max(sample.timestamp, w.start)
      );
    }
    if (sample.bpm < range.lowerBpm) below += ms;
    else if (sample.bpm < aboveFloor) inZone += ms;
    else above += ms;
  });

  const measured = below + inZone + above;
  if (measured < runningMs * MIN_COVERAGE) return null;
  return { inZoneMs: inZone, aboveMs: above, belowMs: below };
}

/** `zone2TimeOfRun` as percents, with the zone 2 range they are against. */
export function zone2ShareOfRun(
  laps: readonly TimedLap[],
  samples: readonly { timestamp: number; bpm: number }[],
  resolved: ResolvedHeartRateZones | null,
  stored: StoredZone2Bounds | null = null
): RunZone2Share | null {
  const range = stored
    ? { lowerBpm: stored.lowerBpm, upperBpm: stored.upperBpm }
    : resolved && ownZone2Range(resolved);
  const time = zone2TimeOfRun(laps, samples, resolved, stored);
  const percents = time && zone2Percents(time);
  return range && percents ? { ...percents, ...range } : null;
}
