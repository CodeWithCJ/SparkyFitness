import type { BodyPart, Vec3 } from './bodyPose.ts';
import type { RepJoint } from './types.ts';

/** How both apps build the 3D figure: tapered limbs between body points. */
export interface FigureSegment {
  from: BodyPart;
  to: BodyPart;
  fromRadius: number;
  toRadius: number;
}

const segment = (
  from: BodyPart,
  to: BodyPart,
  fromRadius: number,
  toRadius: number
): FigureSegment => ({ from, to, fromRadius, toRadius });

export const FIGURE_SEGMENTS: readonly FigureSegment[] = [
  segment('pelvis', 'chest', 0.11, 0.1),
  segment('chest', 'neck', 0.13, 0.08),
  segment('neck', 'head', 0.05, 0.045),
  ...(['left', 'right'] as const).flatMap((side) => [
    segment('neck', `${side}Shoulder`, 0.055, 0.06),
    segment(`${side}Shoulder`, `${side}Elbow`, 0.058, 0.042),
    segment(`${side}Elbow`, `${side}Wrist`, 0.043, 0.028),
    segment('pelvis', `${side}Hip`, 0.11, 0.095),
    segment(`${side}Hip`, `${side}Knee`, 0.09, 0.057),
    segment(`${side}Knee`, `${side}Ankle`, 0.056, 0.036),
    segment(`${side}Ankle`, `${side}Toe`, 0.04, 0.032),
  ]),
];

export const FIGURE_HEAD_RADIUS = 0.1;

/** The body points to colour for the joint being counted. */
export const JOINT_PARTS: Record<RepJoint, readonly BodyPart[]> = {
  knee: ['leftKnee', 'rightKnee'],
  elbow: ['leftElbow', 'rightElbow'],
  shoulder: ['leftShoulder', 'rightShoulder'],
  hip: ['leftHip', 'rightHip'],
};

/** A camera circling the figure: `yaw` 0 is the front. */
export function figureCamera(yaw: number): { position: Vec3; target: Vec3 } {
  const distance = 3.2;
  return {
    position: [distance * Math.sin(yaw), 1.15, distance * Math.cos(yaw)],
    target: [0, 0.8, 0],
  };
}
