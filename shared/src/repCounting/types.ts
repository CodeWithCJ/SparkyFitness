/**
 * Body dots as MediaPipe Pose Landmarker returns them: 33 points in a fixed
 * order. `landmarks` are picture positions (0 to 1 across and down);
 * `worldLandmarks` are the same points in metres around the hips.
 */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  /** 0 to 1; how sure the tracker is that the point is in view. */
  visibility: number;
}

export interface PoseFrame {
  timeMs: number;
  /** Empty when nobody was found. */
  landmarks: PoseLandmark[];
  worldLandmarks?: PoseLandmark[];
}

export const POSE_LANDMARK_COUNT = 33;

export const POSE_LANDMARK = {
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
} as const;

export const REP_JOINTS = ['knee', 'elbow', 'shoulder', 'hip'] as const;
export type RepJoint = (typeof REP_JOINTS)[number];

export type BodySide = 'left' | 'right';

/** The three points whose angle is the joint's bend, the joint in the middle. */
export const JOINT_LANDMARKS: Record<
  RepJoint,
  Record<BodySide, readonly [number, number, number]>
> = {
  knee: { left: [23, 25, 27], right: [24, 26, 28] },
  elbow: { left: [11, 13, 15], right: [12, 14, 16] },
  shoulder: { left: [23, 11, 13], right: [24, 12, 14] },
  hip: { left: [11, 23, 25], right: [12, 24, 26] },
};

/**
 * - `together`: both sides move at once; one signal is followed.
 * - `eachSide`: every arm or leg movement counts, and sides that move at the
 *   same time count once.
 * - `pair`: one left and one right movement make one rep.
 */
export const SIDE_RULES = ['together', 'eachSide', 'pair'] as const;
export type SideRule = (typeof SIDE_RULES)[number];

/** Width over height of the picture, used when a frame has no world points. */
export const DEFAULT_ASPECT_RATIO = 9 / 16;

/** A point below this is treated as hidden. */
export const MIN_LANDMARK_VISIBILITY = 0.5;

export function hasPerson(frame: PoseFrame): boolean {
  return frame.landmarks.length >= POSE_LANDMARK_COUNT;
}
