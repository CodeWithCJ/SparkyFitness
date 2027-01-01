import { createRepCounter, type RepCounterOptions } from '../repCounter.ts';
import {
  DEFAULT_ASPECT_RATIO,
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  POSE_LANDMARK,
  hasPerson,
  type BodySide,
  type PoseFrame,
  type PoseLandmark,
  type RepJoint,
} from '../types.ts';
import { readJoint } from '../poseSignal.ts';
import type { FormView } from './types.ts';

/**
 * Numbers for every movement that has no written form checks. They come from
 * the angle at the joint being counted, so they work standing, seated or lying.
 * All are estimates; none says whether a rep was good.
 */

export const JOINT_READING_IDS = [
  'leftJoint',
  'rightJoint',
  'joint',
  'upperArm',
  'elbowBend',
  'hipBend',
  'kneeBend',
  'lean',
] as const;
export type JointReadingId = (typeof JOINT_READING_IDS)[number];

/** The second angle worth seeing beside each counted joint. */
const EXTRA: Record<RepJoint, { id: JointReadingId; joint: RepJoint }> = {
  elbow: { id: 'upperArm', joint: 'shoulder' },
  shoulder: { id: 'elbowBend', joint: 'elbow' },
  knee: { id: 'hipBend', joint: 'hip' },
  hip: { id: 'kneeBend', joint: 'knee' },
};

/** The order numbers the markers. From the side only one arm or leg shows. */
export function jointReadingIds(
  joint: RepJoint,
  view: FormView
): readonly JointReadingId[] {
  const main: JointReadingId[] =
    view === 'side' ? ['joint'] : ['leftJoint', 'rightJoint'];
  // From in front, lean is mostly guessed depth, so it is left out.
  return view === 'front'
    ? [...main, EXTRA[joint].id]
    : [...main, EXTRA[joint].id, 'lean'];
}

export interface JointAngleReading {
  id: JointReadingId;
  /** Degrees. Null when the body part is hidden. */
  value: number | null;
}

export interface JointRep {
  rep: number;
  /** How far the joint moved, in degrees. */
  range: number | null;
  /** Bending the joint, or raising the arm at the shoulder. */
  bendingMs: number;
  /** Straightening it, or lowering the arm. */
  straighteningMs: number;
  /** Not moving. */
  heldMs: number;
  /** Degrees a second. */
  peakSpeed: number | null;
  averageSpeed: number | null;
  /** Average speed as a share of rep 1. */
  speedVsFirst: number | null;
}

export interface JointReadingsSnapshot {
  timeMs: number;
  /** Degrees a second; positive while bending (raising, at the shoulder). */
  speed: number | null;
  /** 0 straight (or arm down) to 180; drives the graph. */
  bend: number | null;
  readings: JointAngleReading[];
  reps: readonly JointRep[];
}

export interface JointReadingsOptions {
  joint: RepJoint;
  view: FormView;
  aspectRatio?: number;
}

const SPEED_WINDOW_MS = 250;
/** Slower than this, in degrees a second, counts as holding still. */
export const STILL_JOINT_SPEED = 15;

const SIDES: readonly BodySide[] = ['left', 'right'];

/** The angle as a person would say it: 0 is a straight limb, or an arm down. */
function angleOf(
  frame: PoseFrame,
  joint: RepJoint,
  side: BodySide,
  aspectRatio: number
): { value: number; visibility: number } | null {
  const read = readJoint(frame, joint, side, aspectRatio);
  if (!read || read.visibility < MIN_LANDMARK_VISIBILITY) return null;
  return {
    value: joint === 'shoulder' ? read.angle : 180 - read.angle,
    visibility: read.visibility,
  };
}

/** The side of the body the camera sees better. */
function clearerSide(frame: PoseFrame, joint: RepJoint): BodySide {
  const seen = (side: BodySide) =>
    hasPerson(frame)
      ? Math.min(
          ...JOINT_LANDMARKS[joint][side].map(
            (id) => frame.landmarks[id]!.visibility
          )
        )
      : 0;
  return seen('right') > seen('left') ? 'right' : 'left';
}

const mean = (values: number[]) =>
  values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;

function torsoLean(frame: PoseFrame): number | null {
  const world = hasPerson(frame) ? (frame.worldLandmarks ?? []) : [];
  const middle = (left: number, right: number) => {
    const points = [world[left], world[right]].filter(
      (p): p is PoseLandmark =>
        p !== undefined && p.visibility >= MIN_LANDMARK_VISIBILITY
    );
    if (points.length === 0) return null;
    return {
      x: mean(points.map((p) => p.x))!,
      y: mean(points.map((p) => p.y))!,
      z: mean(points.map((p) => p.z))!,
    };
  };
  const shoulder = middle(
    POSE_LANDMARK.leftShoulder,
    POSE_LANDMARK.rightShoulder
  );
  const hip = middle(POSE_LANDMARK.leftHip, POSE_LANDMARK.rightHip);
  if (!shoulder || !hip) return null;
  const angle = Math.atan2(
    Math.hypot(shoulder.x - hip.x, shoulder.z - hip.z),
    hip.y - shoulder.y
  );
  return (angle * 180) / Math.PI;
}

export function createJointReadingsTracker(options: JointReadingsOptions) {
  const { joint, view } = options;
  const aspectRatio = options.aspectRatio ?? DEFAULT_ASPECT_RATIO;
  const ids = jointReadingIds(joint, view);
  let history: { timeMs: number; bend: number }[] = [];
  let lastTimeMs: number | null = null;
  let reps: readonly JointRep[] = [];
  let counted = 0;
  let bendingMs = 0;
  let straighteningMs = 0;
  let heldMs = 0;
  let speeds: number[] = [];
  let low: number | null = null;
  let high: number | null = null;

  const startRep = () => {
    bendingMs = 0;
    straighteningMs = 0;
    heldMs = 0;
    speeds = [];
    low = null;
    high = null;
  };

  /** `count` is the rep counter's total after this frame. */
  const update = (frame: PoseFrame, count: number): JointReadingsSnapshot => {
    const both = SIDES.map((side) => angleOf(frame, joint, side, aspectRatio));
    const clearer = clearerSide(frame, joint);
    const one = both[clearer === 'left' ? 0 : 1] ?? null;
    const bend =
      view === 'side'
        ? (one?.value ?? null)
        : mean(both.flatMap((side) => (side ? [side.value] : [])));

    let speed: number | null = null;
    if (bend === null) {
      history = [];
    } else {
      history.push({ timeMs: frame.timeMs, bend });
      while (
        history.length > 2 &&
        frame.timeMs - history[1]!.timeMs >= SPEED_WINDOW_MS
      ) {
        history.shift();
      }
      const from = history[0]!;
      const span = frame.timeMs - from.timeMs;
      if (span >= SPEED_WINDOW_MS / 2) {
        speed = ((bend - from.bend) * 1000) / span;
      }
      low = low === null ? bend : Math.min(low, bend);
      high = high === null ? bend : Math.max(high, bend);
    }

    const elapsed =
      lastTimeMs === null
        ? 0
        : Math.min(500, Math.max(0, frame.timeMs - lastTimeMs));
    lastTimeMs = frame.timeMs;
    if (speed !== null) {
      if (Math.abs(speed) < STILL_JOINT_SPEED) heldMs += elapsed;
      else {
        if (speed > 0) bendingMs += elapsed;
        else straighteningMs += elapsed;
        speeds.push(Math.abs(speed));
      }
    }

    if (count > counted) {
      counted = count;
      const averageSpeed = mean(speeds);
      const first = reps[0]?.averageSpeed ?? averageSpeed;
      reps = [
        ...reps,
        {
          rep: count,
          range: low === null || high === null ? null : Math.round(high - low),
          bendingMs,
          straighteningMs,
          heldMs,
          peakSpeed: speeds.length > 0 ? Math.max(...speeds) : null,
          averageSpeed,
          speedVsFirst: averageSpeed && first ? averageSpeed / first : null,
        },
      ];
      startRep();
    }

    const value = (id: JointReadingId): number | null => {
      if (id === 'leftJoint') return both[0]?.value ?? null;
      if (id === 'rightJoint') return both[1]?.value ?? null;
      if (id === 'joint') return one?.value ?? null;
      if (id === 'lean') return torsoLean(frame);
      const extra = EXTRA[joint].joint;
      const side = clearerSide(frame, extra);
      return angleOf(frame, extra, side, aspectRatio)?.value ?? null;
    };

    return {
      timeMs: frame.timeMs,
      speed,
      bend,
      readings: ids.map((id) => {
        const degrees = value(id);
        return { id, value: degrees === null ? null : Math.round(degrees) };
      }),
      reps,
    };
  };

  return { update };
}

export type JointReadingsTracker = ReturnType<
  typeof createJointReadingsTracker
>;

export interface JointMarker {
  /** Matches the row of the same number beside the picture. */
  number: number;
  id: JointReadingId;
  /** Shares of the picture's width and height. */
  x: number;
  y: number;
}

/** Numbered dots on the joints whose angles are listed. */
export function jointOverlay(
  landmarks: readonly PoseLandmark[],
  joint: RepJoint,
  view: FormView
): JointMarker[] {
  const seen = (id: number) => {
    const point = landmarks[id];
    return point && point.visibility >= MIN_LANDMARK_VISIBILITY ? point : null;
  };
  const middleOf = (of: RepJoint, side: BodySide) =>
    seen(JOINT_LANDMARKS[of][side][1]);
  const either = (of: RepJoint) =>
    middleOf(of, 'left') ?? middleOf(of, 'right');
  // Half way down the side of the body, clear of the joints' own numbers.
  const midTorso = () => {
    const shoulder = seen(POSE_LANDMARK.leftShoulder);
    const hip = seen(POSE_LANDMARK.leftHip);
    return shoulder && hip
      ? { x: (shoulder.x + hip.x) / 2, y: (shoulder.y + hip.y) / 2 }
      : null;
  };
  return jointReadingIds(joint, view).flatMap((id, index) => {
    const point =
      id === 'leftJoint'
        ? middleOf(joint, 'left')
        : id === 'rightJoint'
          ? middleOf(joint, 'right')
          : id === 'joint'
            ? either(joint)
            : id === 'lean'
              ? midTorso()
              : either(EXTRA[joint].joint);
    return point ? [{ number: index + 1, id, x: point.x, y: point.y }] : [];
  });
}

export interface JointGraphPoint {
  timeMs: number;
  /** 0 to 1, for the graph. */
  height: number;
  speed: number | null;
  rep?: number;
}

export function jointGraphPoint(
  snapshot: JointReadingsSnapshot,
  previousReps: number
): JointGraphPoint {
  const done = snapshot.reps.length;
  return {
    timeMs: snapshot.timeMs,
    height: (snapshot.bend ?? 0) / 180,
    speed: snapshot.speed,
    ...(done > previousReps ? { rep: snapshot.reps[done - 1]!.rep } : {}),
  };
}

/** A mark sits inside its rep, so the rep ends half way to the next one. */
function repEndsFromMarks(
  marksMs: readonly number[],
  frames: readonly PoseFrame[]
): number[] {
  const last = frames.at(-1)?.timeMs ?? 0;
  let from = frames[0]?.timeMs ?? 0;
  return marksMs.map((mark, i) => {
    const next = marksMs[i + 1];
    const end =
      next === undefined
        ? Math.min(last, mark + (mark - from))
        : (mark + next) / 2;
    from = end;
    return end;
  });
}

/**
 * A whole recording worked through once, so a replay can show any moment by
 * looking it up, forwards or backwards.
 */
export function replayJointReadings(
  frames: readonly PoseFrame[],
  counterOptions: RepCounterOptions,
  view: FormView,
  /** The person's own rep marks, one inside each rep; replaces the count. */
  marksMs?: readonly number[] | null
): { snapshots: JointReadingsSnapshot[]; points: JointGraphPoint[] } {
  const counter = createRepCounter(counterOptions);
  counter.start({ ready: true });
  const tracker = createJointReadingsTracker({
    joint: counterOptions.joint,
    view,
    aspectRatio: counterOptions.aspectRatio,
  });
  const snapshots: JointReadingsSnapshot[] = [];
  const points: JointGraphPoint[] = [];
  let done = 0;
  const ends = marksMs ? repEndsFromMarks(marksMs, frames) : null;
  let passed = 0;
  for (const frame of frames) {
    const counted = counter.update(frame).count;
    while (ends && passed < ends.length && ends[passed]! <= frame.timeMs) {
      passed += 1;
    }
    const snapshot = tracker.update(frame, ends ? passed : counted);
    snapshots.push(snapshot);
    points.push(jointGraphPoint(snapshot, done));
    done = snapshot.reps.length;
  }
  return { snapshots, points };
}

/** The last frame at or before `timeMs`, or -1 before the first one. */
export function indexAtTime(
  items: readonly { timeMs: number }[],
  timeMs: number
): number {
  let low = 0;
  let high = items.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (items[mid]!.timeMs <= timeMs) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}
