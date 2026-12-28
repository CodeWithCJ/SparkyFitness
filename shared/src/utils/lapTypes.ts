/**
 * What a lap was for, as a structured workout labels it on the watch. The
 * running pace of a run is read from its `active` laps only, so the walking of
 * a warm-up, a recovery or a cool-down does not slow it.
 */
export const LAP_TYPES = [
  'warmup',
  'active',
  'recovery',
  'rest',
  'cooldown',
] as const;
export type LapType = (typeof LAP_TYPES)[number];

const PROVIDER_LAP_TYPES: Readonly<Record<string, LapType>> = {
  warmup: 'warmup',
  active: 'active',
  interval: 'active',
  recovery: 'recovery',
  rest: 'rest',
  cooldown: 'cooldown',
};

/**
 * A provider's name for a lap's kind (Garmin Connect `WARMUP`, FIT `warmup`),
 * or null for one that is missing or not known.
 */
export function lapTypeFromProvider(value: unknown): LapType | null {
  if (typeof value !== 'string') return null;
  const key = value.toLowerCase().replace(/[\s_-]/g, '');
  const own = Object.prototype.hasOwnProperty.call(PROVIDER_LAP_TYPES, key);
  return (own ? PROVIDER_LAP_TYPES[key] : undefined) ?? null;
}

export interface TypedLap {
  lap_type?: string | null;
  distance_meters?: number | string | null;
  duration_seconds?: number | string | null;
  avg_heart_rate?: number | string | null;
}

export interface RunningPart {
  distanceMeters: number;
  seconds: number;
  /** Average over the active laps by time; null when one has no heart rate. */
  avgHeartRate: number | null;
  /** True when a warm-up, recovery, rest or cool-down lap was left out. */
  leavesOutLaps: boolean;
}

/**
 * The running part of a run: its active laps added up. Null when a lap has no
 * kind (the walking cannot be told apart) or no active lap has a distance and
 * a time.
 */
export function runningPartOfLaps(
  laps: readonly TypedLap[]
): RunningPart | null {
  let distanceMeters = 0;
  let seconds = 0;
  let leavesOutLaps = false;
  let beats: number | null = 0;
  for (const lap of laps) {
    if (!lap.lap_type) return null;
    if (lap.lap_type !== 'active') {
      leavesOutLaps = true;
      continue;
    }
    const distance = Number(lap.distance_meters ?? 0);
    const duration = Number(lap.duration_seconds ?? 0);
    // Both or neither: a lap with one of them would skew the pace.
    if (!(distance > 0) || !(duration > 0)) continue;
    distanceMeters += distance;
    seconds += duration;
    const heartRate = Number(lap.avg_heart_rate ?? 0);
    beats =
      beats !== null && heartRate > 0 ? beats + heartRate * duration : null;
  }
  return distanceMeters > 0
    ? {
        distanceMeters,
        seconds,
        avgHeartRate: beats === null ? null : beats / seconds,
        leavesOutLaps,
      }
    : null;
}
