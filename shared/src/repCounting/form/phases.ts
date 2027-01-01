import { median } from '../../utils/baselineBand.ts';
import { createSmoother } from '../poseSignal.ts';
import type { FormPhase } from './types.ts';

const BOTTOM_THRESHOLD = 0.15;
const TOP_THRESHOLD = 0.85;
const DEAD_BAND = 0.02;
const RANGE_MEMORY = 5;
const MIN_SPAN = 0.08;
/** Lighter than the rep counter's, so the live phase keeps up with the body. */
const PHASE_SMOOTHING_MS = 40;
/**
 * How far a short but real rep travels, in body lengths: the hips in a squat
 * (starts at the top), the hands in a deadlift (starts at the bottom). It only
 * stands in until the first rep shows the person's own range. It is kept on the
 * short side: a longer rep stretches the range as it goes, while a guess that
 * is too long would keep the first rep from ever reaching its far end.
 */
const FIRST_REP_SPAN = { top: 0.34, bottom: 0.32 } as const;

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
  const smoother = createSmoother(PHASE_SMOOTHING_MS);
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

      let { low, high } = learnedRange();
      const learnedSpan = high - low;
      if (startEnd === 'top' && lows.length === 0) {
        low = Math.min(low, high - FIRST_REP_SPAN.top);
      } else if (startEnd === 'bottom' && highs.length === 0) {
        high = Math.max(high, low + FIRST_REP_SPAN.bottom);
      }
      const span = high - low;
      const height =
        span < MIN_SPAN
          ? startEnd === 'top'
            ? 1
            : 0
          : Math.max(0, Math.min(1, (smoothed - low) / span));
      if (learnedSpan < MIN_SPAN) {
        return { phase: startEnd, height, ready: false };
      }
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
