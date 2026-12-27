import {
  DEFAULT_ASPECT_RATIO,
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  POSE_LANDMARK,
  hasPerson,
  type BodySide,
  type PoseFrame,
  type RepJoint,
  type SideRule,
} from './types.ts';

/** Where the body is and how big it looks, in picture heights. */
export interface BodyAnchor {
  timeMs: number;
  x: number;
  y: number;
  size: number;
}

export function readBodyAnchor(
  frame: PoseFrame,
  aspectRatio: number = DEFAULT_ASPECT_RATIO
): BodyAnchor | null {
  if (!hasPerson(frame)) return null;
  const at = (id: number) => ({
    x: frame.landmarks[id]!.x * aspectRatio,
    y: frame.landmarks[id]!.y,
  });
  const ls = at(POSE_LANDMARK.leftShoulder);
  const rs = at(POSE_LANDMARK.rightShoulder);
  const lh = at(POSE_LANDMARK.leftHip);
  const rh = at(POSE_LANDMARK.rightHip);
  const length = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  // The longest of several bones, since any one can point at the camera.
  const size = Math.max(
    length(ls, lh),
    length(rs, rh),
    length(ls, rs),
    length(lh, at(POSE_LANDMARK.leftKnee)),
    length(rh, at(POSE_LANDMARK.rightKnee))
  );
  if (!(size > 0)) return null;
  return {
    timeMs: frame.timeMs,
    x: (ls.x + rs.x + lh.x + rh.x) / 4,
    y: (ls.y + rs.y + lh.y + rh.y) / 4,
    size,
  };
}

const sizeRatio = (a: BodyAnchor, b: BodyAnchor) =>
  Math.max(a.size, b.size) / Math.min(a.size, b.size);

/** True when the body moved further than one person can between two frames. */
export function isPersonJump(before: BodyAnchor, after: BodyAnchor): boolean {
  const size = Math.max(before.size, after.size);
  const seconds = Math.max(0, after.timeMs - before.timeMs) / 1000;
  const allowed = size * (0.5 + 1.5 * seconds);
  return (
    Math.hypot(after.x - before.x, after.y - before.y) > allowed ||
    sizeRatio(before, after) > 1.8 + seconds
  );
}

/** True when a body stands where the followed person stood, at a similar size. */
export function isSamePlace(before: BodyAnchor, after: BodyAnchor): boolean {
  return (
    Math.abs(after.x - before.x) <= before.size &&
    sizeRatio(before, after) <= 1.6
  );
}

export const FRAMING_REASONS = [
  'no_person',
  'person_changed',
  'cut_off',
  'joint_hidden',
  'too_close',
  'too_far',
  'tilted',
] as const;
export type FramingReason = (typeof FRAMING_REASONS)[number];
export type PictureEdge = 'left' | 'right' | 'top' | 'bottom';

export interface FramingOptions {
  joint: RepJoint;
  sideRule?: SideRule;
  aspectRatio?: number;
  minVisibility?: number;
  /** Phone lean in degrees from its sensors; any upright or flat hold is fine. */
  deviceRollDegrees?: number;
  /** The person already chosen, to notice a jump to someone else. */
  previous?: BodyAnchor | null;
}

export interface FramingResult {
  ok: boolean;
  /** Most important first. */
  reasons: FramingReason[];
  /** Edges of the picture that cut off a needed point. */
  cutOffEdges: PictureEdge[];
  anchor: BodyAnchor | null;
}

const EDGE_MARGIN = 0.01;
const TOO_CLOSE_EXTENT = 0.97;
const TOO_FAR_EXTENT = 0.3;
const MAX_TILT_DEGREES = 12;

function edgesCutting(frame: PoseFrame, ids: readonly number[]): PictureEdge[] {
  const edges = new Set<PictureEdge>();
  for (const id of ids) {
    const { x, y } = frame.landmarks[id]!;
    if (x < EDGE_MARGIN) edges.add('left');
    if (x > 1 - EDGE_MARGIN) edges.add('right');
    if (y < EDGE_MARGIN) edges.add('top');
    if (y > 1 - EDGE_MARGIN) edges.add('bottom');
  }
  return [...edges];
}

/** Whether this frame is good enough to count from. Codes only; apps word them. */
export function checkFraming(
  frame: PoseFrame,
  options: FramingOptions
): FramingResult {
  const reasons: FramingReason[] = [];
  const roll = options.deviceRollDegrees;
  // Distance to the nearest quarter turn, so portrait and landscape both pass.
  const tilted =
    roll !== undefined &&
    Math.abs(roll - Math.round(roll / 90) * 90) > MAX_TILT_DEGREES;
  const anchor = readBodyAnchor(frame, options.aspectRatio);
  if (anchor === null) {
    reasons.push('no_person');
    if (tilted) reasons.push('tilted');
    return { ok: false, reasons, cutOffEdges: [], anchor: null };
  }
  if (options.previous && isPersonJump(options.previous, anchor)) {
    reasons.push('person_changed');
  }

  const minVisibility = options.minVisibility ?? MIN_LANDMARK_VISIBILITY;
  const sides = (['left', 'right'] as const).map((side: BodySide) => {
    const ids = JOINT_LANDMARKS[options.joint][side];
    const edges = edgesCutting(frame, ids);
    const seen = ids.every(
      (id) => frame.landmarks[id]!.visibility >= minVisibility
    );
    return { edges, seen, clear: seen && edges.length === 0 };
  });
  // Counting each arm or leg needs both; otherwise one clear side is enough.
  const needBoth = options.sideRule === 'pair';
  const enough = needBoth
    ? sides.every((side) => side.clear)
    : sides.some((side) => side.clear);
  let cutOffEdges: PictureEdge[] = [];
  if (!enough) {
    const failing = sides.filter((side) => !side.clear);
    cutOffEdges = [...new Set(failing.flatMap((side) => side.edges))];
    reasons.push(cutOffEdges.length > 0 ? 'cut_off' : 'joint_hidden');
  }

  const xs = frame.landmarks.map((point) => point.x);
  const ys = frame.landmarks.map((point) => point.y);
  const extent = Math.max(
    Math.max(...xs) - Math.min(...xs),
    Math.max(...ys) - Math.min(...ys)
  );
  if (extent > TOO_CLOSE_EXTENT) reasons.push('too_close');
  if (extent < TOO_FAR_EXTENT) reasons.push('too_far');
  if (tilted) reasons.push('tilted');
  return { ok: reasons.length === 0, reasons, cutOffEdges, anchor };
}
