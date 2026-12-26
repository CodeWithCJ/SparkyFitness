import { median } from '../utils/baselineBand.ts';
import { readJoint } from './poseSignal.ts';
import { buildGuideReplay, type GuideReplay } from './replay.ts';
import type { MovementRange } from './repTracker.ts';
import type { RepExerciseDefaults, CameraView } from './exerciseDefaults.ts';
import {
  MIN_LANDMARK_VISIBILITY,
  type BodySide,
  type PoseFrame,
  type RepJoint,
  type SideRule,
} from './types.ts';

/** Fewer clear reps than this and a video teaches nothing. */
export const MIN_GUIDE_REPS = 5;

export interface CameraGuide {
  kind: 'camera';
  version: 1;
  joint: RepJoint;
  sideRule: SideRule;
  startsAt: RepExerciseDefaults['startsAt'];
  minSwing: number;
  view: CameraView;
  /** The person's own usual bend, in degrees. */
  range: MovementRange;
  /** Usual time for one rep. */
  repMs: number;
  reps: number;
  /** One rep of the figure, to play again. Older guides have none. */
  replay?: GuideReplay;
}

export interface WatchGuide {
  kind: 'watch';
  version: 1;
  /** Usual time for one rep. */
  periodMs: number;
  reps: number;
}

export type MovementGuide = CameraGuide | WatchGuide;

export interface BuildGuideOptions {
  joint: RepJoint;
  sideRule: SideRule;
  startsAt: RepExerciseDefaults['startsAt'];
  minSwing: number;
  view: CameraView;
  aspectRatio?: number;
  /** The side picked on the review screen. */
  side?: BodySide | 'clearer';
}

/** The bend over time for one side, or the clearer one. Hidden frames are left out. */
export function jointSeries(
  frames: readonly PoseFrame[],
  joint: RepJoint,
  side: BodySide | 'clearer',
  aspectRatio?: number
): { timeMs: number; angle: number }[] {
  const series: { timeMs: number; angle: number }[] = [];
  for (const frame of frames) {
    const sides: BodySide[] = side === 'clearer' ? ['left', 'right'] : [side];
    const readings = sides
      .map((s) => readJoint(frame, joint, s, aspectRatio))
      .filter(
        (r): r is NonNullable<typeof r> =>
          r !== null && r.visibility >= MIN_LANDMARK_VISIBILITY
      )
      .sort((a, b) => b.visibility - a.visibility);
    if (readings[0]) {
      series.push({ timeMs: frame.timeMs, angle: readings[0].angle });
    }
  }
  return series;
}

export type GuideProblem = 'too_few_reps' | 'movement_too_small';

export type BuildGuideResult =
  { ok: true; guide: CameraGuide } | { ok: false; problem: GuideProblem };

/**
 * Learns a person's own range and speed from the reps they marked. `marksMs`
 * is one time inside each rep, as corrected on the review screen.
 */
export function buildCameraGuide(
  frames: readonly PoseFrame[],
  marksMs: readonly number[],
  options: BuildGuideOptions
): BuildGuideResult {
  const marks = [...marksMs].sort((a, b) => a - b);
  if (marks.length < MIN_GUIDE_REPS) {
    return { ok: false, problem: 'too_few_reps' };
  }
  const series = jointSeries(
    frames,
    options.joint,
    options.side ?? 'clearer',
    options.aspectRatio
  );
  const gaps = marks.slice(1).map((mark, i) => mark - marks[i]!);
  const usualGap = median(gaps);
  const lows: number[] = [];
  const highs: number[] = [];
  marks.forEach((mark, i) => {
    const from = i === 0 ? mark - usualGap / 2 : (marks[i - 1]! + mark) / 2;
    const to =
      i === marks.length - 1 ? mark + usualGap / 2 : (mark + marks[i + 1]!) / 2;
    const angles = series
      .filter((p) => p.timeMs >= from && p.timeMs <= to)
      .map((p) => p.angle);
    if (angles.length < 3) return;
    lows.push(Math.min(...angles));
    highs.push(Math.max(...angles));
  });
  if (lows.length < MIN_GUIDE_REPS) {
    return { ok: false, problem: 'too_few_reps' };
  }
  const range = { low: median(lows), high: median(highs) };
  if (range.high - range.low < options.minSwing) {
    return { ok: false, problem: 'movement_too_small' };
  }
  return {
    ok: true,
    guide: {
      kind: 'camera',
      version: 1,
      joint: options.joint,
      sideRule: options.sideRule,
      startsAt: options.startsAt,
      minSwing: options.minSwing,
      view: options.view,
      range: {
        low: Math.round(range.low),
        high: Math.round(range.high),
      },
      repMs: Math.round(usualGap),
      reps: marks.length,
      replay: buildGuideReplay(frames, marks),
    },
  };
}
