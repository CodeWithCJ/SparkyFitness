import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { CartesianChart } from 'victory-native';
import { useCSSVariable } from 'uniwind';
import { CHART_LABEL_FONT_SIZE, useChartFont } from '../charts/chartFormatting';
import LineSeriesMark from '../charts/LineSeriesMark';
import { formatLocalizedNumber } from '../../localization';
import {
  powerCurveTicks,
  powerDurationLabel,
} from '../../utils/powerCurveFormat';

export interface PowerCurveSeries {
  label: string;
  color: string;
  /** Watts per duration, lined up with `durations`; null where none. */
  values: readonly (number | null)[];
}

interface PowerCurveChartProps {
  durations: readonly number[];
  /** Drawn in order; the first is the main line. */
  series: readonly [PowerCurveSeries, PowerCurveSeries];
  testID?: string;
}

/**
 * Best power against effort length. The durations are spaced evenly rather
 * than on a time scale, as cycling apps draw this curve, so the short efforts
 * are not squeezed into the left edge.
 */
const PowerCurveChart: React.FC<PowerCurveChartProps> = ({
  durations,
  series,
  testID = 'power-curve-chart',
}) => {
  const { t } = useTranslation();
  const font = useChartFont(CHART_LABEL_FONT_SIZE);
  const textMuted = useCSSVariable('--color-text-muted') as string;
  const [main, other] = series;
  const [width, setWidth] = useState(0);
  const ticks = powerCurveTicks(durations.length, width);
  const data = useMemo(
    () =>
      durations.map((_, index) => ({
        x: index,
        main: main.values[index] ?? null,
        other: other.values[index] ?? null,
      })),
    [durations, main.values, other.values]
  );

  return (
    <View testID={testID}>
      <View className="flex-row mb-2">
        {[main, other].map((s) => (
          <View key={s.label} className="flex-row items-center mr-4">
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: s.color,
                marginRight: 6,
              }}
            />
            <Text className="text-text-secondary text-xs">{s.label}</Text>
          </View>
        ))}
      </View>
      <View
        style={{ height: 170 }}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        accessible
        accessibilityLabel={durations
          .map(
            (seconds, i) =>
              `${powerDurationLabel(t, seconds)}: ${
                main.values[i] == null
                  ? '–'
                  : t('powerCurve.watts', {
                      defaultValue: '{{value}} W',
                      value: formatLocalizedNumber(main.values[i] as number),
                    })
              }`
          )
          .join(', ')}
      >
        <CartesianChart
          data={data}
          xKey="x"
          yKeys={['main', 'other']}
          // Without this the range stops at the last labelled duration and the
          // longest efforts fall off the chart.
          domain={{ x: [0, durations.length - 1] }}
          domainPadding={{ left: 8, right: 8, top: 10, bottom: 4 }}
          xAxis={{
            font,
            tickCount: ticks.length,
            tickValues: ticks,
            labelColor: textMuted,
            formatXLabel: (value: number) => {
              const seconds = durations[Math.round(value)];
              return seconds == null ? '' : powerDurationLabel(t, seconds);
            },
          }}
          yAxis={[
            {
              font,
              tickCount: 4,
              labelColor: textMuted,
              formatYLabel: (value: number | null) =>
                value == null ? '' : formatLocalizedNumber(Math.round(value)),
            },
          ]}
        >
          {({ points }) => (
            <>
              <LineSeriesMark
                points={points.other.filter((p) => p.y != null)}
                color={other.color}
                strokeWidth={2}
                curveType="linear"
              />
              <LineSeriesMark
                points={points.main.filter((p) => p.y != null)}
                color={main.color}
                strokeWidth={2}
                curveType="linear"
              />
            </>
          )}
        </CartesianChart>
      </View>
      <Text className="text-text-muted text-xs text-center mt-1">
        {t('powerCurve.axis', {
          defaultValue: 'Watts held for each length of effort',
        })}
      </Text>
    </View>
  );
};

export default PowerCurveChart;
