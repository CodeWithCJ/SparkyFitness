import { memo } from 'react';
import Svg, { Circle, Line } from 'react-native-svg';
import {
  JOINT_LANDMARKS,
  MIN_LANDMARK_VISIBILITY,
  type PoseLandmark,
  type RepJoint,
} from '@workspace/shared';

const BONES: readonly (readonly [number, number])[] = [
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
const DOTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];

interface Props {
  landmarks: PoseLandmark[];
  joint: RepJoint;
  width: number;
  height: number;
}

/** Body dots over the camera picture. Colors sit on video, so they are fixed. */
function PoseOverlay({ landmarks, joint, width, height }: Props) {
  if (landmarks.length < 33) return null;
  const seen = (i: number) =>
    landmarks[i].visibility >= MIN_LANDMARK_VISIBILITY;
  const counted = [
    JOINT_LANDMARKS[joint].left[1],
    JOINT_LANDMARKS[joint].right[1],
  ];
  return (
    <Svg width={width} height={height} pointerEvents="none">
      {BONES.filter(([a, b]) => seen(a) && seen(b)).map(([a, b]) => (
        <Line
          key={`${a}-${b}`}
          x1={landmarks[a].x * width}
          y1={landmarks[a].y * height}
          x2={landmarks[b].x * width}
          y2={landmarks[b].y * height}
          stroke="white"
          strokeWidth={3}
          strokeOpacity={0.85}
        />
      ))}
      {DOTS.filter(seen).map((i) => (
        <Circle
          key={i}
          cx={landmarks[i].x * width}
          cy={landmarks[i].y * height}
          r={counted.includes(i) ? 9 : 6}
          fill={counted.includes(i) ? '#3b7bff' : 'white'}
          stroke="#17263f"
          strokeWidth={2}
        />
      ))}
    </Svg>
  );
}

export default memo(PoseOverlay);
