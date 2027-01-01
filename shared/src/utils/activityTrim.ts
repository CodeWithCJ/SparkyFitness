import {
  deriveGpsTrackMetrics,
  PAUSE_GAP_SECONDS,
  type ActivityTrackSample,
} from './activityStreams.ts';

/** Faster than a person runs for half a minute, in metres a second. */
const TOO_FAST_MPS = 6.5;
const TOO_FAST_WINDOW_SECONDS = 30;
/** A tail that sits still at least this long is suggested for cutting. */
const STOPPED_SECONDS = 300;
const STOPPED_RADIUS_METERS = 40;
/** A trim has to leave at least this much to be an activity. */
export const MIN_TRIMMED_SECONDS = 60;

export interface TrimWindow {
  keep_from: string;
  keep_to: string;
}

export interface TrackTotals {
  /** Distance covered between samples, pauses left out. */
  meters: number;
  /** Time between samples, pauses left out. */
  activeSeconds: number;
  /** Time from the first sample to the last. */
  elapsedSeconds: number;
}

export interface TrimSuggestion {
  at: string;
  reason: 'too_fast' | 'stopped';
}

export interface TrimRatios {
  distance: number;
  time: number;
}

export function isInTrimWindow(t: string, window: TrimWindow): boolean {
  const ms = Date.parse(t);
  return ms >= Date.parse(window.keep_from) && ms <= Date.parse(window.keep_to);
}

export function trimTrack<T extends { t: string }>(
  points: readonly T[],
  window: TrimWindow
): T[] {
  return points.filter((point) => isInTrimWindow(point.t, window));
}

/** Totals of a track, or of the part of it inside `window`. */
export function trackTotals(
  points: readonly ActivityTrackSample[],
  window?: TrimWindow
): TrackTotals {
  // Distances are filled in over the whole track, so a part of it measures the
  // same here as it does inside the whole.
  const filled = deriveGpsTrackMetrics(points);
  const kept = window ? trimTrack(filled, window) : filled;
  let meters = 0;
  let activeSeconds = 0;
  for (let i = 1; i < kept.length; i++) {
    const previous = kept[i - 1]!;
    const current = kept[i]!;
    const seconds = (Date.parse(current.t) - Date.parse(previous.t)) / 1000;
    if (!(seconds > 0) || seconds > PAUSE_GAP_SECONDS) continue;
    activeSeconds += seconds;
    const step = (current.dist ?? NaN) - (previous.dist ?? NaN);
    if (step > 0) meters += step;
  }
  const first = kept[0];
  const last = kept[kept.length - 1];
  return {
    meters,
    activeSeconds,
    elapsedSeconds:
      first && last ? (Date.parse(last.t) - Date.parse(first.t)) / 1000 : 0,
  };
}

/** How much of the recorded distance and time a window keeps, 0 to 1. */
export function trimRatios(
  points: readonly ActivityTrackSample[],
  window: TrimWindow
): TrimRatios {
  const full = trackTotals(points);
  const kept = trackTotals(points, window);
  const ratio = (part: number, whole: number) =>
    whole > 0 ? Math.min(1, part / whole) : 1;
  return {
    distance: ratio(kept.meters, full.meters),
    // A track with no measured active span (every gap too long) scales by the
    // wall-clock span instead of keeping the whole time.
    time:
      full.activeSeconds > 0
        ? ratio(kept.activeSeconds, full.activeSeconds)
        : ratio(kept.elapsedSeconds, full.elapsedSeconds),
  };
}

function suggestTooFast(
  points: readonly ActivityTrackSample[]
): TrimSuggestion | null {
  // Moving and fast seconds from each point to the end, so a window is judged
  // without walking the rest of the track again.
  const speedBetween = (a: ActivityTrackSample, b: ActivityTrackSample) => {
    const seconds = (Date.parse(b.t) - Date.parse(a.t)) / 1000;
    return seconds > 0 ? ((b.dist ?? 0) - (a.dist ?? 0)) / seconds : 0;
  };
  const fastFrom: number[] = new Array(points.length + 1).fill(0);
  const movingFrom: number[] = new Array(points.length + 1).fill(0);
  for (let j = points.length - 1; j >= 1; j--) {
    fastFrom[j] = fastFrom[j + 1]!;
    movingFrom[j] = movingFrom[j + 1]!;
    const seconds =
      (Date.parse(points[j]!.t) - Date.parse(points[j - 1]!.t)) / 1000;
    if (!(seconds > 0) || seconds > PAUSE_GAP_SECONDS) continue;
    const speed = speedBetween(points[j - 1]!, points[j]!);
    if (speed > 0.5) movingFrom[j] = movingFrom[j]! + seconds;
    if (speed > TOO_FAST_MPS) fastFrom[j] = fastFrom[j]! + seconds;
  }
  let end = 0;
  for (let i = 0; i < points.length; i++) {
    const startMs = Date.parse(points[i]!.t);
    while (
      end < points.length - 1 &&
      Date.parse(points[end]!.t) - startMs < TOO_FAST_WINDOW_SECONDS * 1000
    ) {
      end++;
    }
    const spanSeconds = (Date.parse(points[end]!.t) - startMs) / 1000;
    if (
      spanSeconds < TOO_FAST_WINDOW_SECONDS ||
      spanSeconds > PAUSE_GAP_SECONDS ||
      speedBetween(points[i]!, points[end]!) <= TOO_FAST_MPS
    ) {
      continue;
    }
    // The window starts while still on foot: walk up to the first fast step.
    let cut = i;
    while (
      cut < end &&
      speedBetween(points[cut]!, points[cut + 1]!) <= TOO_FAST_MPS
    ) {
      cut++;
    }
    // Only a drive that makes up most of what follows: a fast finish in the
    // middle of a run is not a reason to cut the rest of it.
    const fast = fastFrom[cut + 1]!;
    const moving = movingFrom[cut + 1]!;
    if (fast >= moving / 2) return { at: points[cut]!.t, reason: 'too_fast' };
  }
  return null;
}

function suggestStopped(
  allPoints: readonly ActivityTrackSample[]
): TrimSuggestion | null {
  // Samples without a position say nothing about where the person was.
  const points = allPoints.filter(
    (point) => point.lat !== undefined && point.lon !== undefined
  );
  const last = points[points.length - 1];
  if (!last) return null;
  const metresFromLast = (point: ActivityTrackSample) => {
    const north = (point.lat! - last.lat!) * 111_320;
    const east =
      (point.lon! - last.lon!) *
      111_320 *
      Math.cos((last.lat! * Math.PI) / 180);
    return Math.hypot(north, east);
  };
  let start = points.length - 1;
  while (
    start > 0 &&
    metresFromLast(points[start - 1]!) <= STOPPED_RADIUS_METERS
  ) {
    start--;
  }
  const cutMs = Date.parse(points[start]!.t);
  // Samples without a position can still show the person moving on again.
  const resumed = allPoints.some(
    (point) =>
      point.lat === undefined &&
      Date.parse(point.t) > cutMs &&
      (point.speed ?? 0) > 0.5
  );
  if (resumed) return null;
  const seconds = (Date.parse(last.t) - cutMs) / 1000;
  return seconds >= STOPPED_SECONDS
    ? { at: points[start]!.t, reason: 'stopped' }
    : null;
}

/**
 * Where a forgotten recording probably ended. A suggestion only: nothing is
 * cut until the person saves. `onFoot` turns on the too-fast rule, which would
 * be wrong for a ride.
 */
export function suggestTrimEnd(
  points: readonly ActivityTrackSample[],
  onFoot: boolean
): TrimSuggestion | null {
  const filled = deriveGpsTrackMetrics(points);
  const suggestion =
    (onFoot ? suggestTooFast(filled) : null) ?? suggestStopped(filled);
  const first = filled[0];
  if (!suggestion || !first) return null;
  const kept = (Date.parse(suggestion.at) - Date.parse(first.t)) / 1000;
  return kept >= MIN_TRIMMED_SECONDS ? suggestion : null;
}
