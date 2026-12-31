import { median } from '../../utils/baselineBand.ts';
import { createSmoother } from '../poseSignal.ts';
import type { FormPhase } from './types.ts';

const BOTTOM_THRESHOLD = 0.15;
const TOP_THRESHOLD = 0.85;
const DEAD_BAND = 0.02;
const RANGE_MEMORY = 5;
const MIN_SPAN = 0.08;

export interface PhaseSample {
  phase: FormPhase;
  /** Normalized height in [0, 1] between learned low and high. */
  height: number;
  /** True once a meaningful movement range has been seen. */
  ready: boolean;
}

/**
 * Tracks smoothed height (0 = lowest, 1 = highest) and movement phase
 * using past frames only. Turning-point memory keeps one odd frame from
 * permanently stretching the range.
 */
export function createPhaseTracker(startEnd: 'top' | 'bottom') {
  const smoother = createSmoother();
  const highs: number[] = [];
  const lows: number[] = [];
  let runMax = -Infinity;
  let runMin = Infinity;
  let direction: 'up' | 'down' | null = null;
  let prevHeight: number | null = null;
  let phase: FormPhase = startEnd;

  const remember = (list: number[], value: number) => {
    list.push(value);
    if (list.length > RANGE_MEMORY) list.shift();
  };

  const learnedRange = () => {
    const high = highs.length < 2 ? Math.max(runMax, ...highs) : median(highs);
    const low = lows.length < 2 ? Math.min(runMin, ...lows) : median(lows);
    return { low, high };
  };

  return {
    update(timeMs: number, rawHeight: number): PhaseSample {
      const smoothed = smoother(timeMs, rawHeight);
      runMax = Math.max(runMax, smoothed);
      runMin = Math.min(runMin, smoothed);
      const known = learnedRange();
      const turn = Math.max(
        MIN_SPAN * 0.5,
        0.25 * Math.max(0, known.high - known.low)
      );

      if (direction !== 'down' && smoothed < runMax - turn) {
        if (direction === 'up' || highs.length === 0) remember(highs, runMax);
        direction = 'down';
        runMin = smoothed;
      } else if (direction !== 'up' && smoothed > runMin + turn) {
        if (direction === 'down' || lows.length === 0) remember(lows, runMin);
        direction = 'up';
        runMax = smoothed;
      }

      const { low, high } = learnedRange();
      const span = high - low;
      if (span < MIN_SPAN) {
        return {
          phase: startEnd,
          height: startEnd === 'top' ? 1 : 0,
          ready: false,
        };
      }
      const height = Math.max(0, Math.min(1, (smoothed - low) / span));
      if (height < BOTTOM_THRESHOLD) {
        phase = 'bottom';
      } else if (height > TOP_THRESHOLD) {
        phase = 'top';
      } else if (prevHeight !== null) {
        const delta = height - prevHeight;
        if (delta > DEAD_BAND) phase = 'lift';
        else if (delta < -DEAD_BAND) phase = 'lower';
        else if (phase === 'bottom') phase = 'lift';
        else if (phase === 'top') phase = 'lower';
      }
      prevHeight = height;
      return { phase, height, ready: true };
    },
  };
}
