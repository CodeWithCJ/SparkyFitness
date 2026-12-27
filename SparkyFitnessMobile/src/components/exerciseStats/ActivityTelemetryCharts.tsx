import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { View, Text, TouchableOpacity } from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  activityStreamPace,
  averageGradeAdjustedSpeed,
  heartRateDrift,
  type ActivitySport,
  type ActivityStreamMetric,
  type ActivityStreamPoint,
  type ActivityStreams,
} from '@workspace/shared';
import SegmentedControl from '../SegmentedControl';
import ActivityMetricChart, {
  type ActivityChartBand,
  type ActivityMetricSeries,
} from './ActivityMetricChart';
import { distanceTickDigits } from '../charts/chartFormatting';
import { formatLocalizedNumber } from '../../localization';
import { formatClock, formatPace } from '../../utils/gpsRecording';
import {
  formatSpeedNumber,
  speedFromPace,
  speedUnitLabel,
} from '../../utils/rideSpeed';
import { lapAtTime, lapBands, type LapRow } from '../../utils/activityLaps';
import {
  FEET_PER_METER,
  bpmText,
  cadenceText,
} from '../../utils/cardioSessionStats';
import {
  activityChartOverlay,
  type ActivityChartXAxis,
} from '../../utils/activityChartOverlays';
import { useAppPreferencesStore } from '../../stores/appPreferencesStore';
import { useHeartRateZoneBands } from '../../hooks/useHeartRateZoneBands';

/** Slower than this share of the usual pace is walking, left out of drift. */
const DRIFT_MIN_PACE_SHARE = 0.75;

interface ActivityTelemetryChartsProps {
  streams: ActivityStreams;
  sport: ActivitySport;
  distanceUnit: 'km' | 'miles';
  /** Metres in one display unit of distance. */
  unitMeters: number;
  /** Charts to draw, in order; each must be in `streams.available`; overlays are offered from the same list. */
  metrics: readonly ActivityStreamMetric[];
  /** Metrics an overlay may draw, when wider than the charts drawn (grade-adjusted pace is an overlay only); defaults to `metrics`. */
  overlayMetrics?: readonly ActivityStreamMetric[];
  /** Best pace in seconds per unit, from the pace windows the splits use. */
  bestPaceSeconds: number | null;
  /** The workout's laps, shaded behind the charts. */
  laps: readonly LapRow[];
  /** The lap picked in the laps table, shaded more strongly. */
  selectedLap: number | null;
  /** The position under the finger while scrubbing, for the route map. */
  onScrub?: (position: { lat: number; lon: number } | null) => void;
}

interface MetricDescriptor extends Omit<ActivityMetricSeries, 'values'> {
  read: (point: ActivityStreamPoint) => number | null;
  summary: string[];
  /** A sentence under the summary, explaining a figure in it. */
  note?: string;
  /** One reading (in the chart's own units) with its unit, for the scrub line. */
  reading: (value: number) => string;
}

/**
 * The session's telemetry charts (pace, heart rate, elevation, cadence,
 * power) on one shared x axis, time or distance. Any chart can lay a second
 * metric over itself; the choice is remembered per sport. Press and hold on
 * any chart to read every chart at that moment; the laps are shaded behind.
 */
const ActivityTelemetryCharts: React.FC<ActivityTelemetryChartsProps> = ({
  streams,
  sport,
  distanceUnit,
  unitMeters,
  metrics,
  overlayMetrics = metrics,
  bestPaceSeconds,
  laps,
  selectedLap,
  onScrub,
}) => {
  const { t } = useTranslation();
  const zoneBands = useHeartRateZoneBands();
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
    gradeAdjustedColor,
    textMuted,
    textSecondary,
  ] = useCSSVariable([
    '--color-accent-primary',
    '--color-heart-rate',
    '--color-cat-green',
    '--color-cat-violet',
    '--color-cat-amber',
    '--color-cat-teal',
    '--color-text-muted',
    '--color-text-secondary',
  ]) as [string, string, string, string, string, string, string, string];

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
  const bands = useMemo<ActivityChartBand[]>(
    () =>
      lapBands(
        laps,
        streams.startTime,
        points.map((point) => point.elapsedSeconds),
        x
      ).map((band) => ({ ...band, selected: band.index === selectedLap })),
    [laps, streams.startTime, points, x, selectedLap]
  );

  // One reading under the finger for every chart; it belongs to the points it
  // was picked on, so switching the x axis drops it.
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [scrubPoints, setScrubPoints] = useState(points);
  if (scrubPoints !== points) {
    setScrubPoints(points);
    setScrubIndex(null);
  }
  // The reset above clears the crosshairs; tell the route map too, after the
  // commit rather than by updating the parent during render.
  const lastPointsRef = useRef(points);
  useEffect(() => {
    if (lastPointsRef.current === points) return;
    lastPointsRef.current = points;
    onScrub?.(null);
  }, [points, onScrub]);
  const handleScrub = useCallback(
    (index: number | null) => {
      setScrubIndex(index);
      const point = index != null ? points[index] : undefined;
      onScrub?.(
        point && point.lat != null && point.lon != null
          ? { lat: point.lat, lon: point.lon }
          : null
      );
    },
    [points, onScrub]
  );
  const scrubPoint = scrubIndex != null ? points[scrubIndex] : undefined;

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
  const minimum = (value: string) =>
    t('exerciseStatistics.cardio.minimum', {
      defaultValue: 'Min {{value}}',
      value,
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
  // An elevation already in the display unit (the chart's values).
  const elevationDisplayText = (value: number) => {
    const text = wholeNumber(value);
    return inFeet
      ? t('exerciseStatistics.cardio.feet', {
          defaultValue: '{{value}} ft',
          value: text,
        })
      : t('exerciseStatistics.cardio.meters', {
          defaultValue: '{{value}} m',
          value: text,
        });
  };
  const paceUnitLabel =
    distanceUnit === 'miles'
      ? t('exerciseStatistics.cardio.perMile', { defaultValue: '/mi' })
      : t('exerciseStatistics.cardio.perKm', { defaultValue: '/km' });
  const { heartRate, elevation, cadence, power } = streams.ranges;
  // A ride reads as speed: the same series, the other way up.
  const isRide = sport === 'cycling';
  const speedUnit = speedUnitLabel(t, distanceUnit);
  const speedReading = (value: number) =>
    `${formatSpeedNumber(value)} ${speedUnit}`;

  const gradeAdjustedSeconds = useMemo(
    () =>
      streams.available.includes('gradeAdjustedPace')
        ? activityStreamPace(
            averageGradeAdjustedSpeed(streams.points),
            unitMeters
          )
        : null,
    [streams.available, streams.points, unitMeters]
  );
  // Drift is measured against power on a ride that has it, else against
  // pace (grade-adjusted where there is one, so hills do not read as drift).
  const driftAgainstPower =
    sport === 'cycling' && streams.available.includes('power');
  const drift = useMemo(
    () =>
      streams.available.includes('heartRate')
        ? heartRateDrift(
            streams.points,
            (point) =>
              driftAgainstPower
                ? point.power
                : (point.gradeAdjustedSpeed ?? point.speed),
            // Walking warm-ups, cool-downs and walk breaks are not the steady
            // effort drift is about. Power swings too much to judge that way.
            { minShareOfMedian: driftAgainstPower ? 0 : DRIFT_MIN_PACE_SHARE }
          )
        : null,
    [streams.available, streams.points, driftAgainstPower]
  );
  const driftText = drift
    ? formatLocalizedNumber(drift.percent, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })
    : null;

  const descriptors: Record<ActivityStreamMetric, MetricDescriptor> = {
    pace: {
      label: isRide
        ? t('exerciseStatistics.cardio.speed', { defaultValue: 'Speed' })
        : t('exerciseStatistics.cardio.pace', { defaultValue: 'Pace' }),
      color: paceColor,
      inverted: !isRide,
      read: (point) => {
        const pace = activityStreamPace(point.speed, unitMeters);
        return isRide ? speedFromPace(pace) : pace;
      },
      unit: isRide ? 'speed' : 'pace',
      formatValue: isRide ? formatSpeedNumber : formatPace,
      reading: isRide
        ? speedReading
        : (value) => `${formatPace(value)} ${paceUnitLabel}`,
      summary: [
        ...(bestPaceSeconds != null
          ? [
              t('exerciseStatistics.cardio.bestPace', {
                defaultValue: 'Best {{value}}',
                value: isRide
                  ? speedReading(speedFromPace(bestPaceSeconds) ?? 0)
                  : `${formatPace(bestPaceSeconds)} ${paceUnitLabel}`,
              }),
            ]
          : []),
        ...(gradeAdjustedSeconds != null
          ? [
              t('exerciseStatistics.cardio.gradeAdjustedSummary', {
                defaultValue: 'GAP {{value}}',
                value: `${formatPace(gradeAdjustedSeconds)} ${paceUnitLabel}`,
              }),
            ]
          : []),
      ],
      note:
        gradeAdjustedSeconds != null
          ? t('exerciseStatistics.cardio.gradeAdjustedNote', {
              defaultValue:
                'GAP is grade-adjusted pace: the pace on flat ground that would take the same effort.',
            })
          : undefined,
    },
    gradeAdjustedPace: {
      label: t('exerciseStatistics.cardio.gradeAdjustedPace', {
        defaultValue: 'Grade-adjusted pace',
      }),
      color: gradeAdjustedColor,
      inverted: true,
      unit: 'pace',
      read: (point) => activityStreamPace(point.gradeAdjustedSpeed, unitMeters),
      formatValue: formatPace,
      reading: (value) => `${formatPace(value)} ${paceUnitLabel}`,
      summary: [],
    },
    heartRate: {
      label: t('exerciseStatistics.cardio.heartRate', {
        defaultValue: 'Heart Rate',
      }),
      color: heartRateColor,
      // Colored by the person's own zones, as on the other heart rate charts.
      zoneBands,
      read: (point) => point.heartRate,
      formatValue: wholeNumber,
      reading: (value) => bpmText(t, value),
      summary: [
        ...(heartRate
          ? [
              minimum(bpmText(t, heartRate.min)),
              average(bpmText(t, heartRate.average)),
              peak(bpmText(t, heartRate.max)),
            ]
          : []),
        ...(driftText != null
          ? [
              t('exerciseStatistics.cardio.drift', {
                defaultValue: 'Drift {{value}}%',
                value: driftText,
              }),
            ]
          : []),
      ],
      note:
        driftText != null
          ? driftAgainstPower
            ? t('exerciseStatistics.cardio.driftNotePower', {
                defaultValue:
                  'Drift: how much heart rate crept up against power from the first half to the second. Under 5% on a steady effort is a sign of good endurance.',
              })
            : t('exerciseStatistics.cardio.driftNotePace', {
                defaultValue:
                  'Drift: how much heart rate crept up against pace from the first half to the second. Under 5% on a steady effort is a sign of good endurance.',
              })
          : undefined,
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
      reading: elevationDisplayText,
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
      reading: (value) => cadenceText(t, value, isRide),
      summary: cadence
        ? [
            average(cadenceText(t, cadence.average, isRide)),
            peak(cadenceText(t, cadence.max, isRide)),
          ]
        : [],
    },
    power: {
      label: t('exerciseStatistics.cardio.power', { defaultValue: 'Power' }),
      color: powerColor,
      read: (point) => point.power,
      formatValue: wholeNumber,
      reading: wattsText,
      summary: power
        ? [average(wattsText(power.average)), peak(wattsText(power.max))]
        : [],
    },
  };

  const series = (metric: ActivityStreamMetric): ActivityMetricSeries => {
    const {
      read,
      summary: _summary,
      note: _note,
      reading: _reading,
      ...rest
    } = descriptors[metric];
    return { ...rest, values: points.map(read) };
  };

  // While scrubbing, each chart's summary line gives way to the moment under
  // the finger: where it is, which lap, and the chart's readings.
  const scrubLap =
    scrubPoint && streams.startTime != null
      ? lapAtTime(laps, streams.startTime + scrubPoint.elapsedSeconds * 1000)
      : null;
  const scrubWhere = scrubPoint
    ? xAxis === 'distance' && scrubPoint.distanceMeters != null
      ? `${formatLocalizedNumber(scrubPoint.distanceMeters / unitMeters, {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} ${
          distanceUnit === 'miles'
            ? t('exerciseStatistics.cardio.unitMi', { defaultValue: 'mi' })
            : t('exerciseStatistics.cardio.unitKm', { defaultValue: 'km' })
        }`
      : formatClock(scrubPoint.elapsedSeconds)
    : null;
  const scrubLine = (
    metric: ActivityStreamMetric,
    overlay: ActivityStreamMetric | null
  ): string[] => {
    if (!scrubPoint || scrubWhere == null) return [];
    const readingOf = (key: ActivityStreamMetric) => {
      const value = descriptors[key].read(scrubPoint);
      return value == null ? '–' : descriptors[key].reading(value);
    };
    return [
      scrubWhere,
      ...(scrubLap
        ? [
            t('exerciseStatistics.cardio.lapNumber', {
              defaultValue: 'Lap {{lap}}',
              lap: scrubLap.index,
            }),
          ]
        : []),
      readingOf(metric),
      ...(overlay ? [readingOf(overlay)] : []),
    ];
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
          overlayMetrics
        );
        const choices = overlayMetrics.filter(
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
            {scrubPoint ? (
              <View
                className="flex-row flex-wrap mb-2"
                testID={`activity-chart-readout-${metric}`}
              >
                {scrubLine(metric, overlay).map((text, i) => (
                  <Text
                    key={`${i}-${text}`}
                    className={`text-sm mr-4 ${
                      i === 0
                        ? 'text-text-primary font-semibold'
                        : 'text-text-secondary'
                    }`}
                  >
                    {text}
                  </Text>
                ))}
              </View>
            ) : descriptor.summary.length > 0 ? (
              <View
                className="mb-2"
                testID={`activity-chart-summary-${metric}`}
              >
                <View className="flex-row flex-wrap">
                  {descriptor.summary.map((text, i) => (
                    <Text
                      key={`${i}-${text}`}
                      className="text-text-secondary text-sm mr-4"
                    >
                      {text}
                    </Text>
                  ))}
                </View>
                {descriptor.note ? (
                  <Text className="text-text-muted text-xs mt-1">
                    {descriptor.note}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <ActivityMetricChart
              x={x}
              formatX={formatX}
              xAxisCaption={xAxisCaption}
              labelColor={textMuted}
              primary={series(metric)}
              overlay={overlay ? series(overlay) : null}
              bands={bands}
              markColor={textSecondary}
              selectedIndex={scrubIndex}
              onSelectIndex={handleScrub}
            />
          </View>
        );
      })}
    </View>
  );
};

// Memoised so a map marker moving on the screen does not redraw the charts.
export default React.memo(ActivityTelemetryCharts);
