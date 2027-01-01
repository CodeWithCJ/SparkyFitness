import { createRepCounter } from './repCounter.ts';
import { jointSeries } from './guide.ts';
import type { RepExerciseDefaults } from './exerciseDefaults.ts';
import type { MovementRange } from './repTracker.ts';
import { readJoint } from './poseSignal.ts';
import {
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  type BodySide,
  type PoseFrame,
} from './types.ts';

/** What the review screens (web and app) draw for a recording. */
export interface RecordingAnalysis {
  durationMs: number;
  /** One time inside each rep found. */
  marksMs: number[];
  /** 0 to 1 movement for the graph, 1 at the most bent. */
  graph: { timeMs: number; value: number }[];
  /** Stretches where the joint was not clear. */
  unclear: { fromMs: number; toMs: number }[];
  /** Share of frames with the joint clearly seen. */
  seenShare: number;
}

export interface AnalyzeOptions extends Pick<
  RepExerciseDefaults,
  'joint' | 'sideRule' | 'startsAt' | 'startsBent' | 'minSwing'
> {
  side?: BodySide | 'clearer';
  aspectRatio?: number;
  range?: MovementRange;
}

/** With one side picked, only that side is allowed to make reps. */
export function onlySide(
  frames: readonly PoseFrame[],
  joint: AnalyzeOptions['joint'],
  side: NonNullable<AnalyzeOptions['side']>
): readonly PoseFrame[] {
  if (side === 'clearer') return frames;
  const hidden: readonly number[] =
    JOINT_LANDMARKS[joint][side === 'left' ? 'right' : 'left'];
  return frames.map((frame) => ({
    ...frame,
    landmarks: frame.landmarks.map((point, i) =>
      hidden.includes(i) ? { ...point, visibility: 0 } : point
    ),
  }));
}

export function analyzeRecording(
  frames: readonly PoseFrame[],
  options: AnalyzeOptions
): RecordingAnalysis {
  const durationMs = frames.at(-1)?.timeMs ?? 0;
  const side = options.side ?? 'clearer';
  const counter = createRepCounter({
    ...options,
    sideRule: side === 'clearer' ? options.sideRule : 'together',
    autoStart: true,
    acceptJumps: true,
  });
  for (const frame of onlySide(frames, options.joint, side)) {
    counter.update(frame);
  }
  const marksMs = counter
    .finish()
    .reps.map((rep) => Math.round((rep.startMs + rep.endMs) / 2));

  const series = jointSeries(frames, options.joint, side, options.aspectRatio);
  const angles = series.map((p) => p.angle);
  const low = Math.min(...angles);
  const span = Math.max(Math.max(...angles) - low, 1);
  const graph = series.map((p) => ({
    timeMs: p.timeMs,
    value: 1 - (p.angle - low) / span,
  }));

  const sides: BodySide[] = side === 'clearer' ? ['left', 'right'] : [side];
  const unclear: { fromMs: number; toMs: number }[] = [];
  let from: number | null = null;
  let seen = 0;
  for (const frame of frames) {
    const clear = sides.some((s) => {
      const reading = readJoint(frame, options.joint, s, options.aspectRatio);
      return reading !== null && reading.visibility >= MIN_LANDMARK_VISIBILITY;
    });
    if (clear) {
      seen += 1;
      if (from !== null && frame.timeMs - from >= 500) {
        unclear.push({ fromMs: from, toMs: frame.timeMs });
      }
      from = null;
    } else {
      from ??= frame.timeMs;
    }
  }
  if (from !== null && durationMs - from >= 500) {
    unclear.push({ fromMs: from, toMs: durationMs });
  }
  return {
    durationMs,
    marksMs,
    graph,
    unclear,
    seenShare: frames.length > 0 ? seen / frames.length : 0,
  };
}

/** The mark an "Add rep" or "Remove rep" press at `timeMs` acts on. */
export function nearestMark(
  marksMs: readonly number[],
  timeMs: number
): number | null {
  return marksMs.reduce<number | null>(
    (best, mark) =>
      best === null || Math.abs(mark - timeMs) < Math.abs(best - timeMs)
        ? mark
        : best,
    null
  );
}

export function addMark(marksMs: readonly number[], timeMs: number): number[] {
  const near = nearestMark(marksMs, timeMs);
  if (near !== null && Math.abs(near - timeMs) < 600) return [...marksMs];
  return [...marksMs, Math.round(timeMs)].sort((a, b) => a - b);
}

export function removeMark(
  marksMs: readonly number[],
  timeMs: number
): number[] {
  const near = nearestMark(marksMs, timeMs);
  return marksMs.filter((mark) => mark !== near);
}
