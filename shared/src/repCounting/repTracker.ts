/** Share of the movement range that must be crossed, in both directions. */
export const REP_LOW_CROSSING = 0.35;
export const REP_HIGH_CROSSING = 0.65;
export const MIN_REP_MS = 500;
export const MAX_REP_MS = 12_000;

/** How many recent turning points the range is learned from. */
const RANGE_MEMORY = 5;
/** Movement this close to the start still belongs to the rest before a rep. */
const NEAR_START = 0.15;

export interface MovementRange {
  /** Joint angle at the most bent point, in degrees. */
  low: number;
  /** Joint angle at the straightest point. */
  high: number;
}

export interface TrackedMovement {
  kind: 'rep' | 'short' | 'tooFast';
  startMs: number;
  endMs: number;
  /** Degrees between the start and the furthest point. */
  swing: number;
}

export interface RepTrackerOptions {
  startsAt: 'straight' | 'either';
  startsBent?: true;
  minSwing: number;
  /** A known range (from a saved guide), so the first rep is judged fairly. */
  range?: MovementRange;
}

const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/**
 * Finds reps in one joint's movement, looking only at the past. The range is
 * learned from the last few turning points, so one odd movement (setting up, a
 * stumble) stops mattering after a few reps, and a rep is a trip across the
 * middle of that range and back.
 */
export function createRepTracker(options: RepTrackerOptions) {
  const highs: number[] = options.range ? [options.range.high] : [];
  const lows: number[] = options.range ? [options.range.low] : [];
  let straightStart: boolean | null = options.startsBent
    ? false
    : options.startsAt === 'straight'
      ? true
      : null;
  let everReady = false;

  // Movement since the last turning point.
  let runMax = -Infinity;
  let runMin = Infinity;
  let runMaxMs = 0;
  let runMinMs = 0;
  let direction: 'up' | 'down' | null = null;

  let phase: 'start' | 'far' | null = null;
  let leftStartMs = 0;
  let startAngle = 0;
  let farAngle = 0;
  /** Furthest progress on a trip that has not crossed yet. */
  let peak = 0;
  let dip = 1;

  const range = (): MovementRange => ({
    high: highs.length < 3 ? Math.max(runMax, ...highs) : median(highs),
    low: lows.length < 3 ? Math.min(runMin, ...lows) : median(lows),
  });

  const remember = (list: number[], value: number) => {
    list.push(value);
    if (list.length > RANGE_MEMORY) list.shift();
  };

  const followTurns = (timeMs: number, angle: number) => {
    if (angle >= runMax - 2) runMaxMs = timeMs;
    if (angle <= runMin + 2) runMinMs = timeMs;
    runMax = Math.max(runMax, angle);
    runMin = Math.min(runMin, angle);
    const known = range();
    const turn = Math.max(
      options.minSwing * 0.6,
      0.3 * Math.max(0, known.high - known.low)
    );
    if (direction !== 'down' && angle < runMax - turn) {
      if (direction === 'up') remember(highs, runMax);
      else if (highs.length === 0) remember(highs, runMax);
      direction = 'down';
      runMin = angle;
      runMinMs = timeMs;
    } else if (direction !== 'up' && angle > runMin + turn) {
      if (direction === 'down') remember(lows, runMin);
      else if (lows.length === 0) remember(lows, runMin);
      direction = 'up';
      runMax = angle;
      runMaxMs = timeMs;
    }
  };

  return {
    range,

    /** Whether reps start with the joint straight; null until known. */
    startsStraight: (): boolean | null => straightStart,

    /** Both arms of one person start the same way, so one can tell the other. */
    setStartsStraight(value: boolean): void {
      straightStart ??= value;
    },

    /** Forget the half-done rep (after a pause) but keep the learned range. */
    dropProgress(): void {
      phase = null;
      direction = null;
      runMax = -Infinity;
      runMin = Infinity;
    },

    update(timeMs: number, angle: number): TrackedMovement | null {
      followTurns(timeMs, angle);
      const { low, high } = range();
      const size = high - low;
      if (size < options.minSwing) return null;

      if (straightStart === null) {
        // Nothing has moved yet, so neither end came first.
        if (runMax - runMin < size * NEAR_START) return null;
        // The side the person was on before the first movement.
        straightStart = runMaxMs < runMinMs;
      }
      const isStraightStart = straightStart;
      const progressOf = (value: number) =>
        isStraightStart ? (high - value) / size : (value - low) / size;
      const progress = progressOf(angle);

      if (phase === null) {
        if (progress <= REP_LOW_CROSSING) {
          phase = 'start';
          startAngle = angle;
          leftStartMs = timeMs;
          peak = progress;
        } else if (!everReady && progress >= REP_HIGH_CROSSING) {
          // The range became known during the first trip out: it began when
          // the joint left its starting end.
          const startedMs = isStraightStart ? runMaxMs : runMinMs;
          if (startedMs < timeMs) {
            phase = 'far';
            startAngle = isStraightStart ? high : low;
            leftStartMs = startedMs;
            farAngle = angle;
            dip = progress;
          }
        }
        everReady = true;
        return null;
      }

      if (phase === 'start') {
        if (progress <= NEAR_START) {
          const returned = peak;
          const startedMs = leftStartMs;
          leftStartMs = timeMs;
          startAngle = angle;
          peak = progress;
          if (returned > REP_LOW_CROSSING && timeMs - startedMs >= MIN_REP_MS) {
            return {
              kind: 'short',
              startMs: startedMs,
              endMs: timeMs,
              swing: returned * size,
            };
          }
          return null;
        }
        peak = Math.max(peak, progress);
        if (progress >= REP_HIGH_CROSSING) {
          phase = 'far';
          farAngle = angle;
          dip = progress;
        }
        return null;
      }

      farAngle = isStraightStart
        ? Math.min(farAngle, angle)
        : Math.max(farAngle, angle);
      if (progress <= REP_LOW_CROSSING) {
        const movement: TrackedMovement = {
          kind: timeMs - leftStartMs < MIN_REP_MS ? 'tooFast' : 'rep',
          startMs: leftStartMs,
          endMs: timeMs,
          swing: Math.abs(startAngle - farAngle),
        };
        phase = 'start';
        startAngle = angle;
        leftStartMs = timeMs;
        peak = progress;
        return movement;
      }
      dip = Math.min(dip, progress);
      if (progress >= 1 - NEAR_START) {
        // Came part of the way back, then went out again.
        const partial = dip < REP_HIGH_CROSSING;
        const missing = 1 - dip;
        dip = progress;
        if (partial) {
          return {
            kind: 'short',
            startMs: leftStartMs,
            endMs: timeMs,
            swing: missing * size,
          };
        }
      }
      return null;
    },
  };
}

export type RepTracker = ReturnType<typeof createRepTracker>;
