import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';

export interface FormHeightPoint {
  timeMs: number;
  height: number;
}

interface Props {
  points: readonly FormHeightPoint[];
  width?: number;
  height?: number;
  depthGoal?: number | null;
  strokeColor?: string;
}

/**
 * Compact height sparkline for live form feedback and post-set summary.
 * Renders normalized movement height (0..1) over time with an optional
 * horizontal target depth line.
 */
function FormHeightGraph({
  points,
  width = 160,
  height = 56,
  depthGoal,
  strokeColor = '#60a5fa',
}: Props) {
  if (points.length < 2) {
    return <View style={[styles.placeholder, { width, height }]} />;
  }

  const firstMs = points[0]!.timeMs;
  const lastMs = points[points.length - 1]!.timeMs;
  const spanMs = Math.max(1, lastMs - firstMs);
  const padY = 4;
  const usableHeight = Math.max(1, height - padY * 2);

  const coords = points
    .map((pt) => {
      const x = ((pt.timeMs - firstMs) / spanMs) * width;
      const clampedH = Math.max(0, Math.min(1, pt.height));
      const y = padY + (1 - clampedH) * usableHeight;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const goalY =
    depthGoal !== null && depthGoal !== undefined
      ? padY + (1 - Math.max(0, Math.min(1, depthGoal))) * usableHeight
      : null;

  return (
    <Svg width={width} height={height}>
      {goalY !== null && (
        <Line
          x1={0}
          y1={goalY}
          x2={width}
          y2={goalY}
          stroke="#94a3b8"
          strokeOpacity={0.6}
          strokeWidth={1}
          strokeDasharray="4 4"
        />
      )}
      <Polyline
        points={coords}
        fill="none"
        stroke={strokeColor}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
});

export default memo(FormHeightGraph);
