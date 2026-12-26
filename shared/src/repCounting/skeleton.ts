import {
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  type PoseLandmark,
  type RepJoint,
} from './types.ts';

export interface SkeletonPoint {
  x: number;
  y: number;
}

export interface SkeletonDot extends SkeletonPoint {
  key: string;
  /** `middle` marks the neck and hips, worked out from the two sides. */
  kind: 'joint' | 'counted' | 'middle';
}

export interface SkeletonLine {
  key: string;
  from: SkeletonPoint;
  to: SkeletonPoint;
}

/** Shoulders, elbows, wrists, hips, knees, ankles and toes. */
const JOINTS = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];

const LIMBS: readonly (readonly [number, number])[] = [
  [11, 12],
  [23, 24],
  ...[0, 1].flatMap((side): [number, number][] => [
    [11 + side, 13 + side],
    [13 + side, 15 + side],
    [11 + side, 23 + side],
    [23 + side, 25 + side],
    [25 + side, 27 + side],
    [27 + side, 31 + side],
  ]),
];

/**
 * What to draw over a person, in the same 0 to 1 picture coordinates as the
 * landmarks. A part the camera cannot see well is left out.
 */
export function poseSkeleton(
  landmarks: readonly PoseLandmark[],
  joint: RepJoint
): { lines: SkeletonLine[]; dots: SkeletonDot[] } {
  if (landmarks.length < 33) return { lines: [], dots: [] };
  const seen = (i: number) =>
    landmarks[i]!.visibility >= MIN_LANDMARK_VISIBILITY;
  const at = (i: number) => ({ x: landmarks[i]!.x, y: landmarks[i]!.y });
  const middle = (a: number, b: number) =>
    seen(a) && seen(b)
      ? { x: (at(a).x + at(b).x) / 2, y: (at(a).y + at(b).y) / 2 }
      : null;
  const counted = [
    JOINT_LANDMARKS[joint].left[1],
    JOINT_LANDMARKS[joint].right[1],
  ];
  const neck = middle(11, 12);
  const hips = middle(23, 24);

  const lines: SkeletonLine[] = LIMBS.filter(
    ([a, b]) => seen(a) && seen(b)
  ).map(([a, b]) => ({ key: `${a}-${b}`, from: at(a), to: at(b) }));
  if (neck && hips) lines.push({ key: 'spine', from: neck, to: hips });

  const dots: SkeletonDot[] = JOINTS.filter(seen).map((i) => ({
    key: String(i),
    ...at(i),
    kind: counted.includes(i) ? 'counted' : 'joint',
  }));
  if (neck) dots.push({ key: 'neck', ...neck, kind: 'middle' });
  if (hips) dots.push({ key: 'hips', ...hips, kind: 'middle' });
  return { lines, dots };
}
