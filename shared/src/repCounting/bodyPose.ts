import {
  MIN_LANDMARK_VISIBILITY,
  hasPerson,
  type PoseFrame,
  type PoseLandmark,
} from './types.ts';

/**
 * Turns tracked points into a body with fixed limb lengths for the 3D figure.
 * Metres, y up, feet on the floor. The hips are turned to face +z, so the
 * figure faces the viewer whatever angle the video was filmed from.
 */
export type Vec3 = [number, number, number];

export const BODY_PARTS = [
  'pelvis',
  'chest',
  'neck',
  'head',
  'leftShoulder',
  'rightShoulder',
  'leftElbow',
  'rightElbow',
  'leftWrist',
  'rightWrist',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
  'leftToe',
  'rightToe',
] as const;
export type BodyPart = (typeof BODY_PARTS)[number];

export interface BodyPose {
  points: Record<BodyPart, Vec3>;
  /** Parts the camera could not see well; draw these grey. */
  unclear: BodyPart[];
}

const LENGTH = {
  spine: 0.26,
  chestToNeck: 0.22,
  neckToHead: 0.16,
  shoulderHalf: 0.18,
  hipHalf: 0.095,
  upperArm: 0.29,
  forearm: 0.25,
  thigh: 0.42,
  shin: 0.41,
  foot: 0.17,
} as const;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const mid = (a: Vec3, b: Vec3): Vec3 => scale(add(a, b), 0.5);
const unit = (a: Vec3, fallback: Vec3): Vec3 => {
  const size = Math.hypot(...a);
  return size > 1e-6 ? scale(a, 1 / size) : fallback;
};

/** MediaPipe world points are y down and z away from the camera's side. */
const toBody = (p: PoseLandmark): Vec3 => [p.x, -p.y, -p.z];

/** Turns points about the upright axis so the left hip ends up on +x. */
function facingFront(leftHip: Vec3, rightHip: Vec3): (p: Vec3) => Vec3 {
  const [x, , z] = sub(leftHip, rightHip);
  const size = Math.hypot(x, z);
  if (size < 1e-6) return (p) => p;
  const cos = x / size;
  const sin = z / size;
  return (p) => [p[0] * cos + p[2] * sin, p[1], p[2] * cos - p[0] * sin];
}

const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];

/** A standing body, used until a person has been seen. */
export function restingBodyPose(): BodyPose {
  const points = onFloor(buildPoints((_from, _to, fallback) => fallback));
  return { points, unclear: [] };
}

type Direction = (from: number, to: number, fallback: Vec3) => Vec3;

function buildPoints(
  direction: Direction,
  torso: { up: Vec3; hips: Vec3; shoulders: Vec3 } = {
    up: UP,
    hips: [1, 0, 0],
    shoulders: [1, 0, 0],
  }
): Record<BodyPart, Vec3> {
  const pelvis: Vec3 = [0, 0, 0];
  const chest = add(pelvis, scale(torso.up, LENGTH.spine));
  const neck = add(chest, scale(torso.up, LENGTH.chestToNeck));
  const head = add(neck, scale(torso.up, LENGTH.neckToHead));
  const leftShoulder = add(neck, scale(torso.shoulders, LENGTH.shoulderHalf));
  const rightShoulder = add(neck, scale(torso.shoulders, -LENGTH.shoulderHalf));
  const leftHip = add(pelvis, scale(torso.hips, LENGTH.hipHalf));
  const rightHip = add(pelvis, scale(torso.hips, -LENGTH.hipHalf));
  const limb = (
    start: Vec3,
    from: number,
    to: number,
    length: number,
    fallback: Vec3 = DOWN
  ) => add(start, scale(direction(from, to, fallback), length));
  const leftElbow = limb(leftShoulder, 11, 13, LENGTH.upperArm);
  const rightElbow = limb(rightShoulder, 12, 14, LENGTH.upperArm);
  const leftKnee = limb(leftHip, 23, 25, LENGTH.thigh);
  const rightKnee = limb(rightHip, 24, 26, LENGTH.thigh);
  const leftAnkle = limb(leftKnee, 25, 27, LENGTH.shin);
  const rightAnkle = limb(rightKnee, 26, 28, LENGTH.shin);
  return {
    pelvis,
    chest,
    neck,
    head,
    leftShoulder,
    rightShoulder,
    leftElbow,
    rightElbow,
    leftWrist: limb(leftElbow, 13, 15, LENGTH.forearm),
    rightWrist: limb(rightElbow, 14, 16, LENGTH.forearm),
    leftHip,
    rightHip,
    leftKnee,
    rightKnee,
    leftAnkle,
    rightAnkle,
    leftToe: limb(leftAnkle, 27, 31, LENGTH.foot, [0, 0, 1]),
    rightToe: limb(rightAnkle, 28, 32, LENGTH.foot, [0, 0, 1]),
  };
}

const LANDMARK_PART: Partial<Record<number, BodyPart>> = {
  13: 'leftElbow',
  14: 'rightElbow',
  15: 'leftWrist',
  16: 'rightWrist',
  25: 'leftKnee',
  26: 'rightKnee',
  27: 'leftAnkle',
  28: 'rightAnkle',
};

const ROOT_PART: Partial<Record<number, BodyPart>> = {
  11: 'leftShoulder',
  12: 'rightShoulder',
  23: 'leftHip',
  24: 'rightHip',
};

const TOE_PART: Partial<Record<number, BodyPart>> = {
  31: 'leftToe',
  32: 'rightToe',
};

/** Stands the figure's lower foot on the floor. */
function onFloor(points: Record<BodyPart, Vec3>): Record<BodyPart, Vec3> {
  const floor = Math.min(...BODY_PARTS.map((part) => points[part][1]));
  const moved = { ...points };
  for (const part of BODY_PARTS) {
    moved[part] = sub(points[part], [0, floor, 0]);
  }
  return moved;
}

/**
 * The figure for one frame. `previous` smooths the movement and keeps a hidden
 * limb where it was. Returns null until a frame has world points.
 */
export function buildBodyPose(
  frame: PoseFrame,
  previous: BodyPose | null = null,
  smoothing = 0.5
): BodyPose | null {
  const world = frame.worldLandmarks;
  if (!hasPerson(frame) || !world || world.length < 33) {
    // The held figure is a memory, not something seen now.
    return (
      previous && {
        ...previous,
        unclear: BODY_PARTS.filter((part) =>
          Object.values(LANDMARK_PART).includes(part)
        ),
      }
    );
  }
  const turn = facingFront(toBody(world[23]!), toBody(world[24]!));
  const at = (i: number) => turn(toBody(world[i]!));
  // Directions are smoothed, not points, so limbs keep their length.
  const settle = (before: Vec3 | null, now: Vec3): Vec3 =>
    before
      ? unit(add(scale(before, smoothing), scale(now, 1 - smoothing)), now)
      : now;
  const between = (from: BodyPart, to: BodyPart): Vec3 | null =>
    previous && unit(sub(previous.points[to], previous.points[from]), DOWN);
  const hips = settle(
    between('rightHip', 'leftHip'),
    unit(sub(at(23), at(24)), [1, 0, 0])
  );
  const shoulders = settle(
    between('rightShoulder', 'leftShoulder'),
    unit(sub(at(11), at(12)), [1, 0, 0])
  );
  const up = settle(
    between('pelvis', 'chest'),
    unit(sub(mid(at(11), at(12)), mid(at(23), at(24))), UP)
  );
  const unclear = new Set<BodyPart>();
  const points = onFloor(
    buildPoints(
      (from, to, fallback) => {
        // A limb is only as good as both its ends.
        const seen = [from, to].every(
          (i) => frame.landmarks[i]!.visibility >= MIN_LANDMARK_VISIBILITY
        );
        const part = LANDMARK_PART[to];
        if (!seen && part) unclear.add(part);
        const startPart = LANDMARK_PART[from] ?? ROOT_PART[from];
        const endPart = part ?? TOE_PART[to];
        const before =
          startPart && endPart ? between(startPart, endPart) : null;
        if (!seen && before) return before;
        return settle(before, unit(sub(at(to), at(from)), fallback));
      },
      { up, hips, shoulders }
    )
  );
  return { points, unclear: [...unclear] };
}
