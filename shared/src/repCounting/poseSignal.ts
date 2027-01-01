import {
  DEFAULT_ASPECT_RATIO,
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  hasPerson,
  type BodySide,
  type PoseFrame,
  type PoseLandmark,
  type RepJoint,
} from './types.ts';

export interface JointReading {
  /** Bend in degrees: about 180 when straight. */
  angle: number;
  /** The least visible of the three points. */
  visibility: number;
}

function angleBetween(
  a: PoseLandmark,
  joint: PoseLandmark,
  b: PoseLandmark,
  xScale: number
): number | null {
  const u = [(a.x - joint.x) * xScale, a.y - joint.y, a.z - joint.z] as const;
  const v = [(b.x - joint.x) * xScale, b.y - joint.y, b.z - joint.z] as const;
  const size = Math.hypot(...u) * Math.hypot(...v);
  if (!(size > 0)) return null;
  const cos = (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / size;
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI;
}

/** The bend of one joint in one frame, or null when nobody is in the frame. */
export function readJoint(
  frame: PoseFrame,
  joint: RepJoint,
  side: BodySide,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): JointReading | null {
  if (!hasPerson(frame)) return null;
  const ids = JOINT_LANDMARKS[joint][side];
  const world = frame.worldLandmarks;
  const useWorld = world !== undefined && world.length >= 33;
  const points = useWorld
    ? world
    : // Picture depth is too rough to use, so without world points the angle is
      // the flat one seen by the camera.
      frame.landmarks.map((point) => ({ ...point, z: 0 }));
  const angle = angleBetween(
    points[ids[0]]!,
    points[ids[1]]!,
    points[ids[2]]!,
    useWorld ? 1 : aspectRatio
  );
  if (angle === null || !Number.isFinite(angle)) return null;
  const visibility = Math.min(
    ...ids.map((id) => frame.landmarks[id]!.visibility)
  );
  return { angle, visibility };
}

const SMOOTHING_MS = 120;
/** A gap longer than this starts the smoothing again. */
const SMOOTHING_GAP_MS = 500;

/** Middle of the last three readings, then a short moving average. Past only. */
export function createSmoother(
  smoothingMs: number = SMOOTHING_MS
): (timeMs: number, value: number) => number {
  let recent: number[] = [];
  let smoothed = 0;
  let lastMs: number | null = null;
  return (timeMs, value) => {
    if (lastMs === null || timeMs - lastMs > SMOOTHING_GAP_MS) {
      recent = [value];
      smoothed = value;
      lastMs = timeMs;
      return value;
    }
    recent = [...recent.slice(-2), value];
    const middle =
      recent.length < 3 ? value : [...recent].sort((a, b) => a - b)[1]!;
    const weight = 1 - Math.exp(-(timeMs - lastMs) / smoothingMs);
    smoothed += weight * (middle - smoothed);
    lastMs = timeMs;
    return smoothed;
  };
}

export type SignalSource = BodySide | 'both';

export interface PoseSignalSample {
  /** Smoothed bend of each side; null while that side is hidden. */
  left: number | null;
  right: number | null;
  /** The one signal to follow when both sides move together. */
  combined: number | null;
  source: SignalSource | null;
}

export interface PoseSignalOptions {
  joint: RepJoint;
  aspectRatio?: number;
  minVisibility?: number;
}

/** How long another choice must be the better one before the signal moves. */
const SOURCE_SWITCH_MS = 700;
/** Sooner when the followed side is gone, so a loss is not mistaken for a pause. */
const SOURCE_LOST_MS = 250;

/**
 * Turns frames into joint movement. Both sides are averaged while both are
 * clear, otherwise the clearer one is used. The choice changes only when the
 * better side stays better, so a flicker cannot look like movement.
 */
export function createPoseSignal(options: PoseSignalOptions) {
  const minVisibility = options.minVisibility ?? MIN_LANDMARK_VISIBILITY;
  const smooth = { left: createSmoother(), right: createSmoother() };
  let source: SignalSource | null = null;
  let wanted: SignalSource | null = null;
  let wantedSinceMs = 0;

  const read = (frame: PoseFrame, side: BodySide): number | null => {
    const reading = readJoint(frame, options.joint, side, options.aspectRatio);
    if (reading === null || reading.visibility < minVisibility) return null;
    return smooth[side](frame.timeMs, reading.angle);
  };

  return {
    update(frame: PoseFrame): PoseSignalSample {
      const left = read(frame, 'left');
      const right = read(frame, 'right');
      const best: SignalSource | null =
        left !== null && right !== null
          ? 'both'
          : left !== null
            ? 'left'
            : right !== null
              ? 'right'
              : null;
      if (best !== wanted) {
        wanted = best;
        wantedSinceMs = frame.timeMs;
      }
      const lost =
        (source !== 'right' && left === null) ||
        (source !== 'left' && right === null);
      const waitMs = lost ? SOURCE_LOST_MS : SOURCE_SWITCH_MS;
      if (
        best !== null &&
        (source === null || frame.timeMs - wantedSinceMs >= waitMs)
      ) {
        source = best;
      }
      let combined: number | null = null;
      if (source === 'left') combined = left;
      else if (source === 'right') combined = right;
      else if (left !== null && right !== null) combined = (left + right) / 2;
      return { left, right, combined, source };
    },
  };
}
