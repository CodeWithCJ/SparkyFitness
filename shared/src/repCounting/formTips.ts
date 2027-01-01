import { median } from '../utils/baselineBand.ts';
import type { CameraGuide } from './guide.ts';
import type { CountedRep } from './repCounter.ts';

export type DepthTip = 'shallower' | 'same' | 'deeper';
export type SpeedTip = 'faster' | 'same' | 'slower' | 'slowing';

/** Plain comparisons with the person's own guide. Never a score. */
export interface FormTips {
  depth: DepthTip;
  speed: SpeedTip;
}

export function compareWithGuide(
  reps: readonly CountedRep[],
  guide: CameraGuide
): FormTips | null {
  if (reps.length < 2) return null;
  const usualSwing = guide.range.high - guide.range.low;
  const swing = median(reps.map((rep) => rep.swing)) / usualSwing;
  const times = reps.map((rep) => rep.endMs - rep.startMs);
  // The guide holds the time from one rep to the next, pauses included.
  const middles = reps.map((rep) => (rep.startMs + rep.endMs) / 2);
  const pace =
    median(middles.slice(1).map((middle, i) => middle - middles[i]!)) /
    guide.repMs;
  const slowing =
    reps.length >= 5 &&
    median(times.slice(-2)) > median(times.slice(0, -2)) * 1.3;
  const slowMotionGuide =
    guide.form !== undefined && guide.form.timing === null;
  return {
    depth: swing < 0.85 ? 'shallower' : swing > 1.15 ? 'deeper' : 'same',
    speed: slowing
      ? 'slowing'
      : slowMotionGuide
        ? 'same'
        : pace > 1.35
          ? 'slower'
          : pace < 0.7
            ? 'faster'
            : 'same',
  };
}
