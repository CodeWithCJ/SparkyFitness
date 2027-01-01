import { Fragment, memo } from 'react';
import { thinGraphPoints } from '@workspace/shared';
import { StyleSheet, View } from 'react-native';
import { useCSSVariable } from 'uniwind';
import Svg, { Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';

export interface FormHeightPoint {
  timeMs: number;
  height: number;
  speed?: number | null;
  /** The rep that finished at this point. */
  rep?: number;
}

interface Props {
  points: readonly FormHeightPoint[];
  width?: number;
  height?: number;
  depthGoal?: number | null;
  strokeColor?: string;
  /** On a replay, where playback is; the whole set is drawn around it. */
  cursorMs?: number;
  /** Rep marks to number, in place of the ones the points carry. */
  marks?: readonly number[];
  /** Stretches where the joint was not clear. */
  unclear?: readonly { fromMs: number; toMs: number }[];
}

/**
 * Compact height sparkline for live form feedback and post-set summary.
 * Renders normalized movement height (0..1) over time with an optional
 * horizontal target depth line.
 */
function FormHeightGraph({
  points: allPoints,
  width = 160,
  height = 56,
  depthGoal,
  strokeColor = '#60a5fa',
  cursorMs,
  marks,
  unclear,
}: Props) {
  const cursorColor = useCSSVariable('--color-text-primary') as string;
  const points = thinGraphPoints(allPoints);
  if (points.length < 2) {
    return <View style={[styles.placeholder, { width, height }]} />;
  }

  const firstMs = points[0]!.timeMs;
  const lastMs = points[points.length - 1]!.timeMs;
  const spanMs = Math.max(1, lastMs - firstMs);
  const padY = 4;
  // With speeds, the bottom third is a strip: up above its line, down below.
  const fastest = Math.max(0, ...points.map((p) => Math.abs(p.speed ?? 0)));
  const strip = fastest > 0 && height >= 56 ? height / 3 : 0;
  const usableHeight = Math.max(1, height - strip - padY * 2);
  const zeroY = height - strip / 2;
  const xAt = (timeMs: number) => ((timeMs - firstMs) / spanMs) * width;

  const toCoords = (line: typeof points) =>
    line
      .map((pt) => {
        const clampedH = Math.max(0, Math.min(1, pt.height));
        const y = padY + (1 - clampedH) * usableHeight;
        return `${xAt(pt.timeMs).toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  const coords = toCoords(points);
  // On a replay the whole set is faint, and what has played is drawn over it.
  const played =
    cursorMs === undefined
      ? null
      : toCoords(points.filter((pt) => pt.timeMs <= cursorMs));

  const goalY =
    depthGoal !== null && depthGoal !== undefined
      ? padY + (1 - Math.max(0, Math.min(1, depthGoal))) * usableHeight
      : null;

  return (
    <Svg width={width} height={height}>
      {unclear?.map((range) => (
        <Rect
          key={`unclear-${range.fromMs}`}
          x={xAt(range.fromMs)}
          y={0}
          width={Math.max(0, xAt(range.toMs) - xAt(range.fromMs))}
          height={height}
          fill="#f59e0b"
          opacity={0.18}
        />
      ))}
      {strip > 0 &&
        points.map((pt, index) => {
          const size = (Math.abs(pt.speed ?? 0) / fastest) * (strip / 2);
          if (size < 0.5) return null;
          return (
            <Rect
              key={index}
              x={xAt(pt.timeMs)}
              y={(pt.speed ?? 0) > 0 ? zeroY - size : zeroY}
              width={2}
              height={size}
              fill={(pt.speed ?? 0) > 0 ? '#62f08a' : '#f472b6'}
            />
          );
        })}
      {(
        marks?.map((timeMs, i) => ({ timeMs, rep: i + 1 })) ??
        points.flatMap((pt) =>
          pt.rep ? [{ timeMs: pt.timeMs, rep: pt.rep }] : []
        )
      ).map((mark) => (
        <Fragment key={mark.rep}>
          <Line
            x1={xAt(mark.timeMs)}
            y1={0}
            x2={xAt(mark.timeMs)}
            y2={height}
            stroke="#94a3b8"
            strokeOpacity={0.5}
            strokeWidth={1}
          />
          <SvgText
            x={xAt(mark.timeMs) - 3}
            y={10}
            fontSize={9}
            textAnchor="end"
            fill="#94a3b8"
          >
            {mark.rep}
          </SvgText>
        </Fragment>
      ))}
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
      {cursorMs !== undefined && (
        <Line
          x1={xAt(Math.min(lastMs, Math.max(firstMs, cursorMs)))}
          y1={0}
          x2={xAt(Math.min(lastMs, Math.max(firstMs, cursorMs)))}
          y2={height}
          stroke={cursorColor}
          strokeWidth={2}
        />
      )}
      <Polyline
        points={coords}
        strokeOpacity={played === null ? 1 : 0.3}
        fill="none"
        stroke={strokeColor}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {played !== null && (
        <Polyline
          points={played}
          fill="none"
          stroke={strokeColor}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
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
