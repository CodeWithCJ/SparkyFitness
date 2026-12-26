import { median } from '../utils/baselineBand.ts';
import { BODY_PARTS, buildBodyPose, type BodyPose } from './bodyPose.ts';
import type { PoseFrame } from './types.ts';

/** Most frames kept for one rep; longer reps are thinned. */
export const REPLAY_MAX_FRAMES = 40;

/**
 * One rep of the 3D figure, kept with a guide so it can be played again.
 * Each frame is x, y, z in centimetres for every entry of `BODY_PARTS`.
 */
export interface GuideReplay {
  stepMs: number;
  frames: number[][];
  /** Indexes into `BODY_PARTS` that were hidden at some point. */
  unclear?: number[];
}

/**
 * The most ordinary rep: the stretch between two marks whose length is closest
 * to the usual one. Undefined when too little of it was tracked.
 */
export function buildGuideReplay(
  frames: readonly PoseFrame[],
  marksMs: readonly number[]
): GuideReplay | undefined {
  const marks = [...marksMs].sort((a, b) => a - b);
  const gaps = marks.slice(1).map((mark, i) => mark - marks[i]!);
  if (gaps.length === 0) return undefined;
  const usual = median(gaps);
  let best = 0;
  gaps.forEach((gap, i) => {
    if (Math.abs(gap - usual) < Math.abs(gaps[best]! - usual)) best = i;
  });
  const rep = frames.filter(
    (f) => f.timeMs >= marks[best]! && f.timeMs < marks[best + 1]!
  );
  const poses: BodyPose[] = [];
  for (const frame of rep) {
    const pose = buildBodyPose(frame, poses.at(-1) ?? null);
    if (pose) poses.push(pose);
  }
  if (poses.length < 2) return undefined;
  const count = Math.min(poses.length, REPLAY_MAX_FRAMES);
  const stepMs = Math.round(gaps[best]! / count);
  const unclear = BODY_PARTS.flatMap((part, i) =>
    poses.some((pose) => pose.unclear.includes(part)) ? [i] : []
  );
  return {
    ...(unclear.length > 0 && { unclear }),
    stepMs: Math.min(1000, Math.max(20, stepMs)),
    frames: Array.from({ length: count }, (_, i) => {
      const pose = poses[Math.floor((i * poses.length) / count)]!;
      return BODY_PARTS.flatMap((part) =>
        pose.points[part].map((metres) => Math.round(metres * 100))
      );
    }),
  };
}

/** The figure `elapsedMs` into the replay, which loops. */
export function replayPose(replay: GuideReplay, elapsedMs: number): BodyPose {
  const index = Math.floor(elapsedMs / replay.stepMs) % replay.frames.length;
  const frame = replay.frames[index]!;
  const points = {} as BodyPose['points'];
  BODY_PARTS.forEach((part, i) => {
    points[part] = [
      frame[i * 3]! / 100,
      frame[i * 3 + 1]! / 100,
      frame[i * 3 + 2]! / 100,
    ];
  });
  return {
    points,
    unclear: (replay.unclear ?? []).map((i) => BODY_PARTS[i]!),
  };
}
