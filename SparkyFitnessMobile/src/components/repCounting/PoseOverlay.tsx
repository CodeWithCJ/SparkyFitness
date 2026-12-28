import { memo } from 'react';
import Svg, { Circle, Line } from 'react-native-svg';
import {
  poseSkeleton,
  type PoseLandmark,
  type RepJoint,
} from '@workspace/shared';

interface Props {
  landmarks: PoseLandmark[];
  joint: RepJoint;
  width: number;
  height: number;
}

/** Radius of each kind of dot, and its colour. Both sit on video. */
const DOT = {
  joint: { r: 5.5, fill: '#62f08a' },
  counted: { r: 7.5, fill: '#3b7bff' },
  middle: { r: 3.5, fill: '#62f08a' },
};

/** Body dots over the camera picture. Colors sit on video, so they are fixed. */
function PoseOverlay({ landmarks, joint, width, height }: Props) {
  const { lines, dots } = poseSkeleton(landmarks, joint);
  if (dots.length === 0) return null;
  return (
    <Svg width={width} height={height} pointerEvents="none">
      {lines.map(({ key, from, to }) => (
        <Line
          key={key}
          x1={from.x * width}
          y1={from.y * height}
          x2={to.x * width}
          y2={to.y * height}
          stroke="white"
          strokeWidth={3}
          strokeLinecap="round"
          strokeDasharray="0.1 8"
        />
      ))}
      {dots.map(({ key, x, y, kind }) => (
        <Circle
          key={key}
          cx={x * width}
          cy={y * height}
          r={DOT[kind].r}
          fill={DOT[kind].fill}
          stroke="#101722"
          strokeOpacity={0.75}
          strokeWidth={3.5}
        />
      ))}
    </Svg>
  );
}

export default memo(PoseOverlay);
