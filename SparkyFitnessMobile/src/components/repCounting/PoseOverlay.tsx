import { memo } from 'react';
import Svg, { Circle, Line } from 'react-native-svg';
import {
  poseSkeleton,
  type FormCheckId,
  type PoseLandmark,
  type RepJoint,
} from '@workspace/shared';

interface Props {
  landmarks: PoseLandmark[];
  joint: RepJoint;
  width: number;
  height: number;
  offChecks?: readonly FormCheckId[];
}

const CHECK_LINE_KEYS: Record<FormCheckId, readonly string[]> = {
  shoulders: ['11-12'],
  hips: ['23-24'],
  knees: ['23-25', '25-27', '24-26', '26-28'],
  straight: ['spine', '11-23', '12-24'],
  lean: ['spine', '11-23', '12-24'],
  depth: ['spine', '23-25', '24-26'],
  heels: ['27-31', '28-32'],
  hands: ['11-13', '13-15', '12-14', '14-16'],
  slowing: [],
};

const OFF_LINE_COLOR = '#f59e0b';

/** Radius of each kind of dot, and its colour. Both sit on video. */
const DOT = {
  joint: { r: 5.5, fill: '#62f08a' },
  counted: { r: 7.5, fill: '#3b7bff' },
  middle: { r: 3.5, fill: '#62f08a' },
};

/** Body dots over the camera picture. Colors sit on video, so they are fixed. */
function PoseOverlay({ landmarks, joint, width, height, offChecks }: Props) {
  const { lines, dots } = poseSkeleton(landmarks, joint);
  if (dots.length === 0) return null;
  const offKeys = new Set<string>();
  if (offChecks) {
    for (const check of offChecks) {
      for (const k of CHECK_LINE_KEYS[check] ?? []) {
        offKeys.add(k);
      }
    }
  }
  return (
    <Svg width={width} height={height} pointerEvents="none">
      {lines.map(({ key, from, to }) => {
        const isOff = offKeys.has(key);
        return (
          <Line
            key={key}
            x1={from.x * width}
            y1={from.y * height}
            x2={to.x * width}
            y2={to.y * height}
            stroke={isOff ? OFF_LINE_COLOR : 'white'}
            strokeWidth={isOff ? 4.5 : 3}
            strokeLinecap="round"
            strokeDasharray={isOff ? undefined : '0.1 8'}
          />
        );
      })}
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
