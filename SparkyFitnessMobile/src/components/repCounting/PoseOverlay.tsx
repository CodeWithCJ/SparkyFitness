import { Fragment, memo } from 'react';
import Svg, { Circle, Line, Text as SvgText } from 'react-native-svg';
import {
  formOverlay,
  jointOverlay,
  poseSkeleton,
  type FormCheckId,
  type FormView,
  type PoseLandmark,
  type RepJoint,
} from '@workspace/shared';

interface Props {
  landmarks: PoseLandmark[];
  joint: RepJoint;
  width: number;
  height: number;
  offChecks?: readonly FormCheckId[];
  /** Set to draw the straight lines and numbered markers for this angle. */
  guides?: FormView;
  /** Numbers the joints listed beside the picture, seen from this angle. */
  jointGuides?: FormView;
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
function PoseOverlay({
  landmarks,
  joint,
  width,
  height,
  offChecks,
  guides,
  jointGuides,
}: Props) {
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
  const overlay = guides
    ? formOverlay(landmarks, guides, width / Math.max(1, height))
    : null;
  const markers =
    overlay?.markers ??
    (jointGuides ? jointOverlay(landmarks, joint, jointGuides) : []);
  return (
    <Svg width={width} height={height} pointerEvents="none">
      {overlay?.lines.map((line) => (
        <Line
          key={line.key}
          x1={line.x1 * width}
          y1={line.y1 * height}
          x2={line.x2 * width}
          y2={line.y2 * height}
          stroke={line.key === 'centre' ? 'white' : '#62f08a'}
          strokeOpacity={0.85}
          strokeWidth={1.5}
          strokeDasharray={line.key === 'centre' ? '2 5' : undefined}
        />
      ))}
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
      {markers.map((marker) => {
        // Out to its own side of the body, with a line back to the joint, so
        // the numbers stay apart when the person is small in the picture.
        const centre = overlay?.lines.find((line) => line.key === 'centre');
        const out = marker.x < (centre?.x1 ?? 0.5) ? -1 : 1;
        const reach = Math.max(28, width * 0.1);
        const x = Math.max(
          9,
          Math.min(width - 9, marker.x * width + out * reach)
        );
        const y = Math.max(9, marker.y * height - 8);
        return (
          <Fragment key={marker.id}>
            <Line
              x1={marker.x * width}
              y1={marker.y * height}
              x2={x}
              y2={y}
              stroke="#62f08a"
              strokeWidth={1}
            />
            <Circle cx={x} cy={y} r={9} fill="#62f08a" />
            <SvgText
              x={x}
              y={y + 4}
              fontSize={12}
              fontWeight="bold"
              textAnchor="middle"
              fill="#101722"
            >
              {marker.number}
            </SvgText>
          </Fragment>
        );
      })}
    </Svg>
  );
}

export default memo(PoseOverlay);
