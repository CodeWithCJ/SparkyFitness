import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  activityStreamPace,
  type ActivitySport,
  type ActivityStreamMetric,
  type ActivityStreamPoint,
  type ActivityStreams,
} from '@workspace/shared';
import SegmentedControl from '../SegmentedControl';
import ActivityMetricChart, {
  type ActivityMetricSeries,
} from './ActivityMetricChart';
import { distanceTickDigits } from '../charts/chartFormatting';
import { formatLocalizedNumber } from '../../localization';
import { formatPace } from '../../utils/gpsRecording';
import {
  FEET_PER_METER,
  bpmText,
  spmText,
} from '../../utils/cardioSessionStats';
import {
  activityChartOverlay,
  type ActivityChartXAxis,
} from '../../utils/activityChartOverlays';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';

interface ActivityTelemetryChartsProps {
  streams: ActivityStreams;
  sport: ActivitySport;
  distanceUnit: 'km' | 'miles';
  /** Metres in one display unit of distance. */
  unitMeters: number;
  /** Charts to draw, in order; each must be in `streams.available`; overlays are offered from the same list. */
  metrics: readonly ActivityStreamMetric[];
  /** Best pace in seconds per unit, from the pace windows the splits use. */
  bestPaceSeconds: number | null;
}

interface MetricDescriptor extends Omit<ActivityMetricSeries, 'values'> {
  read: (point: ActivityStreamPoint) => number | null;
  summary: string[];
}

/**
 * The session's telemetry charts (pace, heart rate, elevation, cadence,
 * power) on one shared x axis, time or distance. Any chart can lay a second
 * metric over itself; the choice is remembered per sport.
 */
const ActivityTelemetryCharts: React.FC<ActivityTelemetryChartsProps> = ({
  streams,
  sport,
  distanceUnit,
  unitMeters,
  metrics,
  bestPaceSeconds,
}) => {
  const { t } = useTranslation();
  const overlays = useAppPreferencesStore((s) => s.activityChartOverlays);
  const setOverlay = useAppPreferencesStore((s) => s.setActivityChartOverlay);
  const storedXAxis = useAppPreferencesStore((s) => s.activityChartXAxis);
  const setXAxis = useAppPreferencesStore((s) => s.setActivityChartXAxis);
  const [picking, setPicking] = useState<ActivityStreamMetric | null>(null);
  const [
    paceColor,
    heartRateColor,
    elevationColor,
    cadenceColor,
    powerColor,
    textMuted,
  ] = useCSSVariable([
    '--color-accent-primary',
    '--color-heart-rate',
    '--color-cat-green',
    '--color-cat-violet',
    '--color-cat-amber',
    '--color-text-muted',
  ]) as [string, string, string, string, string, string];

  const hasDistance = useMemo(
    () =>
      streams.points.filter((point) => point.distanceMeters != null).length >=
        2 && streams.points.some((point) => (point.distanceMeters ?? 0) > 0),
    [streams.points]
  );
  const xAxis: ActivityChartXAxis = hasDistance ? storedXAxis : 'time';

  // Distance mode leaves out readings with no distance; x must be known.
  const points = useMemo(
    () =>
      xAxis === 'distance'
        ? streams.points.filter((point) => point.distanceMeters != null)
        : streams.points,
    [streams.points, xAxis]
  );
  const x = useMemo(
    () =>
      points.map((point) =>
        xAxis === 'distance'
          ? (point.distanceMeters ?? 0) / unitMeters
          : point.elapsedSeconds / 60
      ),
    [points, xAxis, unitMeters]
  );
  const distanceDigits = useMemo(
    () =>
      x.length >= 2 ? distanceTickDigits(Math.max(...x) - Math.min(...x)) : 1,
    [x]
  );
  const formatX = (value: number) =>
    xAxis === 'distance'
      ? formatLocalizedNumber(value, { maximumFractionDigits: distanceDigits })
      : formatLocalizedNumber(Math.round(value));
  const xAxisCaption =
    xAxis === 'distance'
      ? distanceUnit === 'miles'
        ? t('exerciseStatistics.cardio.milesAxis', {
            defaultValue: 'Miles from start',
          })
        : t('exerciseStatistics.cardio.kilometersAxis', {
            defaultValue: 'Kilometers from start',
          })
      : t('exerciseStatistics.cardio.minutesAxis', {
          defaultValue: 'Minutes from start',
        });

  // Elevation is stored in metres; shown in feet with the miles setting, as
  // the elevation gain stat is.
  const inFeet = distanceUnit === 'miles';
  const elevationValue = (meters: number) =>
    inFeet ? meters * FEET_PER_METER : meters;
  const elevationText = (meters: number) => {
    const value = formatLocalizedNumber(Math.round(elevationValue(meters)));
    return inFeet
      ? t('exerciseStatistics.cardio.feet', {
          defaultValue: '{{value}} ft',
          value,
        })
      : t('exerciseStatistics.cardio.meters', {
          defaultValue: '{{value}} m',
          value,
        });
  };
  const wattsText = (watts: number) =>
    t('exerciseStatistics.cardio.watts', {
      defaultValue: '{{value}} W',
      value: formatLocalizedNumber(Math.round(watts)),
    });
  const average = (value: string) =>
    t('exerciseStatistics.cardio.average', {
      defaultValue: 'Avg {{value}}',
      value,
    });
  const peak = (value: string) =>
    t('exerciseStatistics.cardio.peak', {
      defaultValue: 'Max {{value}}',
      value,
    });
  const wholeNumber = (value: number) =>
    formatLocalizedNumber(Math.round(value));
  const paceUnitLabel =
    distanceUnit === 'miles'
      ? t('exerciseStatistics.cardio.perMile', { defaultValue: '/mi' })
      : t('exerciseStatistics.cardio.perKm', { defaultValue: '/km' });
  const { heartRate, elevation, cadence, power } = streams.ranges;

  const descriptors: Record<ActivityStreamMetric, MetricDescriptor> = {
    pace: {
      label: t('exerciseStatistics.cardio.pace', { defaultValue: 'Pace' }),
      color: paceColor,
      inverted: true,
      read: (point) => activityStreamPace(point.speed, unitMeters),
      formatValue: formatPace,
      summary:
        bestPaceSeconds != null
          ? [
              t('exerciseStatistics.cardio.bestPace', {
                defaultValue: 'Best {{value}}',
                value: `${formatPace(bestPaceSeconds)} ${paceUnitLabel}`,
              }),
            ]
          : [],
    },
    heartRate: {
      label: t('exerciseStatistics.cardio.heartRate', {
        defaultValue: 'Heart Rate',
      }),
      color: heartRateColor,
      read: (point) => point.heartRate,
      formatValue: wholeNumber,
      summary: heartRate
        ? [
            average(bpmText(t, heartRate.average)),
            peak(bpmText(t, heartRate.max)),
          ]
        : [],
    },
    elevation: {
      label: t('exerciseStatistics.cardio.elevation', {
        defaultValue: 'Elevation',
      }),
      color: elevationColor,
      filled: true,
      read: (point) =>
        point.elevation == null ? null : elevationValue(point.elevation),
      formatValue: wholeNumber,
      summary: elevation
        ? [
            t('exerciseStatistics.cardio.lowest', {
              defaultValue: 'Low {{value}}',
              value: elevationText(elevation.min),
            }),
            t('exerciseStatistics.cardio.highest', {
              defaultValue: 'High {{value}}',
              value: elevationText(elevation.max),
            }),
          ]
        : [],
    },
    cadence: {
      label: t('exerciseStatistics.cardio.cadenceChart', {
        defaultValue: 'Cadence',
      }),
      color: cadenceColor,
      read: (point) => point.cadence,
      formatValue: wholeNumber,
      summary: cadence
        ? [average(spmText(t, cadence.average)), peak(spmText(t, cadence.max))]
        : [],
    },
    power: {
      label: t('exerciseStatistics.cardio.power', { defaultValue: 'Power' }),
      color: powerColor,
      read: (point) => point.power,
      formatValue: wholeNumber,
      summary: power
        ? [average(wattsText(power.average)), peak(wattsText(power.max))]
        : [],
    },
  };

  const series = (metric: ActivityStreamMetric): ActivityMetricSeries => {
    const { read, summary: _summary, ...rest } = descriptors[metric];
    return { ...rest, values: points.map(read) };
  };

  return (
    <View>
      {hasDistance ? (
        <View className="mb-4" testID="activity-chart-x-axis">
          <SegmentedControl
            segments={[
              {
                key: 'time',
                label: t('exerciseStatistics.cardio.xAxisTime', {
                  defaultValue: 'Time',
                }),
              },
              {
                key: 'distance',
                label: t('exerciseStatistics.cardio.xAxisDistance', {
                  defaultValue: 'Distance',
                }),
              },
            ]}
            activeKey={xAxis}
            onSelect={setXAxis}
          />
        </View>
      ) : null}
      {metrics.map((metric) => {
        const descriptor = descriptors[metric];
        const overlay = activityChartOverlay(
          overlays,
          sport,
          metric,
          metrics
        );
        const choices = metrics.filter(
          (candidate) => candidate !== metric
        );
        return (
          <View
            key={metric}
            className="bg-surface rounded-xl p-4 mb-4 shadow-sm"
            testID={`activity-chart-${metric}`}
          >
            <View className="flex-row items-center justify-between mb-3">
              <Text className="text-text-primary text-base font-bold">
                {descriptor.label}
              </Text>
              {choices.length > 0 ? (
                <TouchableOpacity
                  onPress={() =>
                    setPicking((current) =>
                      current === metric ? null : metric
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    'exerciseStatistics.cardio.overlayA11y',
                    {
                      defaultValue:
                        'Lay another metric over the {{metric}} chart',
                      metric: descriptor.label,
                    }
                  )}
                  testID={`overlay-button-${metric}`}
                >
                  <Text className="text-text-link text-sm">
                    {overlay
                      ? t('exerciseStatistics.cardio.overlayWith', {
                          defaultValue: 'Overlay: {{metric}}',
                          metric: descriptors[overlay].label,
                        })
                      : t('exerciseStatistics.cardio.addOverlay', {
                          defaultValue: 'Add overlay',
                        })}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {picking === metric ? (
              <View className="flex-row flex-wrap mb-3">
                {[null, ...choices].map((choice) => {
                  const selected = choice === overlay;
                  return (
                    <TouchableOpacity
                      key={choice ?? 'none'}
                      onPress={() => {
                        setOverlay(sport, metric, choice);
                        setPicking(null);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      testID={`overlay-choice-${metric}-${choice ?? 'none'}`}
                      className={`flex-row items-center rounded-full px-3 py-1.5 mr-2 mb-2 ${
                        selected ? 'bg-raised' : 'border border-border-subtle'
                      }`}
                    >
                      {choice ? (
                        <View
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: 4,
                            backgroundColor: descriptors[choice].color,
                            marginRight: 6,
                          }}
                        />
                      ) : null}
                      <Text className="text-text-primary text-sm">
                        {choice
                          ? descriptors[choice].label
                          : t('exerciseStatistics.cardio.overlayNone', {
                              defaultValue: 'None',
                            })}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
            {descriptor.summary.length > 0 ? (
              <View className="flex-row mb-2">
                {descriptor.summary.map((text) => (
                  <Text key={text} className="text-text-secondary text-sm mr-4">
                    {text}
                  </Text>
                ))}
              </View>
            ) : null}
            <ActivityMetricChart
              x={x}
              formatX={formatX}
              xAxisCaption={xAxisCaption}
              labelColor={textMuted}
              primary={series(metric)}
              overlay={overlay ? series(overlay) : null}
            />
          </View>
        );
      })}
    </View>
  );
};

export default ActivityTelemetryCharts;
