import React, { useMemo } from 'react';
import { View, Text } from 'react-native';
import { CartesianChart } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import { formatLocalizedNumber } from '../../localization';
import type { PacePoint } from '../../utils/cardioSession';
import { formatPace } from '../../utils/gpsRecording';
import { formatSpeedNumber, speedFromPace } from '../../utils/rideSpeed';
import {
  useChartFont,
  CHART_LABEL_FONT_SIZE,
  computeNiceYAxisScale,
  distanceTickDigits,
} from '../charts/chartFormatting';
import LineSeriesMark from '../charts/LineSeriesMark';

const X_TICK_COUNT = 5;

interface PaceChartProps {
  data: readonly PacePoint[];
  /** Caption under the x axis, naming the distance unit. */
  xAxisCaption: string;
  /** A ride: the line is speed, not pace. */
  asSpeed?: boolean;
}

/**
 * Pace over distance. The line is drawn on negated pace so a faster stretch
 * sits higher on the chart, as in running apps; the axis labels undo it.
 */
const PaceChart: React.FC<PaceChartProps> = ({
  data,
  xAxisCaption,
  asSpeed = false,
}) => {
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const [lineColor, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];

  const points = useMemo(
    () =>
      data.map((point) => ({
        distance: point.distance,
        pace: asSpeed
          ? (speedFromPace(point.paceSeconds) ?? 0)
          : -point.paceSeconds,
      })),
    [data, asSpeed]
  );

  const yAxisScale = useMemo(() => {
    const values = points.map((point) => point.pace);
    return values.length > 0
      ? computeNiceYAxisScale(Math.min(...values), Math.max(...values))
      : undefined;
  }, [points]);

  const distanceDigits = useMemo(() => {
    if (data.length < 2) return 1;
    const distances = data.map((point) => point.distance);
    return distanceTickDigits(Math.max(...distances) - Math.min(...distances));
  }, [data]);

  return (
    <View>
      <View style={{ height: 180 }}>
        <CartesianChart
          data={points}
          xKey="distance"
          yKeys={['pace']}
          domain={
            yAxisScale ? { y: [yAxisScale.min, yAxisScale.max] } : undefined
          }
          domainPadding={{ top: 8, bottom: 8 }}
          xAxis={{
            font,
            tickCount: X_TICK_COUNT,
            labelColor: textMuted,
            formatXLabel: (value) =>
              formatLocalizedNumber(Number(value), {
                maximumFractionDigits: distanceDigits,
              }),
          }}
          yAxis={[
            {
              font,
              tickCount: yAxisScale?.tickValues.length ?? 5,
              tickValues: yAxisScale?.tickValues,
              labelColor: textMuted,
              formatYLabel: (value) =>
                asSpeed
                  ? formatSpeedNumber(Number(value))
                  : formatPace(-Number(value)),
            },
          ]}
        >
          {({ points: chartPoints }) => (
            <LineSeriesMark
              points={chartPoints.pace}
              color={lineColor}
              strokeWidth={2}
              curveType="linear"
            />
          )}
        </CartesianChart>
      </View>
      <Text className="text-text-muted text-xs text-center mt-1">
        {xAxisCaption}
      </Text>
    </View>
  );
};

export default PaceChart;
