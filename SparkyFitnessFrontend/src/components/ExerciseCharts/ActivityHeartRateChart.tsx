import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import ZoomableChart from '@/components/ZoomableChart';
import { ChartDataPoint } from '@/types/reports';
import { usePreferences } from '@/contexts/PreferencesContext';
import { formatTimeWithPreference } from '@/utils/timeFormatters';
import { axisLabelValue } from '@/utils/chartUtils';
import { useResolvedHeartRateZones } from '@/hooks/Settings/useHeartRateZones';
import { HeartRateZoneLegend } from '@/components/HeartRateZoneLegend';
import { zoneEdgeLines, zoneGradientStops } from '@workspace/shared';
import { zoneStroke } from '@/utils/heartRateZoneBands';
import type { HeartRateSummary } from '@/utils/activityReportUtil';

interface ActivityHeartRateChartProps {
  data: ChartDataPoint[];
  xAxisMode: string;
  getXAxisDataKey: () => string;
  getXAxisLabel: () => string;
  distanceUnit: string;
  /** Optional pre-downsampling Min/Avg/Max summary (for 50-point sampled provider metrics). */
  hrSummary?: HeartRateSummary | null;
}

export const ActivityHeartRateChart = ({
  data,
  xAxisMode,
  getXAxisDataKey,
  distanceUnit,
  hrSummary = null,
}: ActivityHeartRateChartProps) => {
  const { t } = useTranslation();
  const { timeFormat, timezone } = usePreferences();
  const { resolved, isDefault, displayZones, bands } =
    useResolvedHeartRateZones(timezone);

  // Dotted zone lines follow the person's own zones, in each zone's color
  const edges = useMemo(() => zoneEdgeLines(bands), [bands]);
  const hrStats = useMemo(() => {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let count = 0;
    for (const point of data) {
      const value = Number(point.heartRate);
      if (!Number.isFinite(value) || value <= 0) continue;
      if (value < min) min = value;
      if (value > max) max = value;
      sum += value;
      count += 1;
    }
    if (count === 0) return null;
    return {
      rawMin: min,
      rawMax: max,
      min: Math.round(min),
      max: Math.round(max),
      avg: Math.round(sum / count),
    };
  }, [data]);
  const displaySummary = hrSummary ?? hrStats;
  const gradientStops = useMemo(() => {
    if (!hrStats) return [];
    return zoneGradientStops(hrStats.rawMin, hrStats.rawMax, bands);
  }, [hrStats, bands]);

  return (
    <ZoomableChart title={t('reports.activityReport.heartRateBpm')}>
      {(isMaximized, zoomLevel) => (
        <Card className={`mb-8 ${isMaximized ? 'h-full flex flex-col' : ''}`}>
          <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 pb-2">
            <div className="space-y-1">
              <CardTitle className="text-sm font-semibold">
                {t('reports.activityReport.heartRateBpm', 'Heart Rate (bpm)')}
              </CardTitle>
              {displaySummary && (
                <div
                  className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground"
                  data-testid="activity-hr-summary"
                >
                  <span>
                    {t('reports.activityReport.minHrValue', {
                      defaultValue: 'Min {{bpm}} bpm',
                      bpm: displaySummary.min,
                    })}
                  </span>
                  <span>
                    {t('reports.activityReport.avgHrValue', {
                      defaultValue: 'Avg {{bpm}} bpm',
                      bpm: displaySummary.avg,
                    })}
                  </span>
                  <span>
                    {t('reports.activityReport.maxHrValue', {
                      defaultValue: 'Max {{bpm}} bpm',
                      bpm: displaySummary.max,
                    })}
                  </span>
                </div>
              )}
            </div>
            <HeartRateZoneLegend
              resolved={resolved}
              displayZones={displayZones}
              isDefault={isDefault}
            />
          </CardHeader>
          <CardContent
            className={`grow ${isMaximized ? 'min-h-0 h-full' : ''}`}
          >
            <ResponsiveContainer
              width={`${100 * zoomLevel}%`}
              height={isMaximized ? '100%' : 300 * zoomLevel}
              minWidth={0}
              minHeight={0}
              debounce={100}
            >
              <LineChart
                data={data}
                margin={{ top: 8, right: 8, left: 0, bottom: 0 }}
              >
                <defs>
                  <linearGradient
                    id="activityHrZoneGrad"
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    {gradientStops.map((stop, i) => (
                      <stop
                        key={`${stop.offset}-${i}`}
                        offset={stop.offset}
                        stopColor={stop.color}
                      />
                    ))}
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  opacity={0.2}
                />
                <XAxis
                  dataKey={getXAxisDataKey()}
                  tick={{ fontSize: 10 }}
                  minTickGap={24}
                  tickFormatter={(value) => {
                    if (xAxisMode === 'activityDuration')
                      return `${Number(value).toFixed(0)} ${t('common.min', 'min')}`;
                    if (xAxisMode === 'distance')
                      return `${Number(value).toFixed(1)} ${distanceUnit === 'km' ? 'km' : 'mi'}`;
                    if (xAxisMode === 'timeOfDay')
                      return formatTimeWithPreference(
                        new Date(axisLabelValue(value)),
                        timeFormat
                      );
                    return String(value);
                  }}
                  interval="preserveStartEnd"
                />
                <YAxis
                  width={36}
                  tick={{ fontSize: 10 }}
                  allowDecimals={false}
                  domain={[
                    (min: number) =>
                      Math.max(0, Math.floor(min / 10) * 10 - 10),
                    (max: number) => Math.ceil(max / 10) * 10 + 10,
                  ]}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'hsl(var(--background))',
                    borderColor: 'hsl(var(--border))',
                  }}
                  labelFormatter={(value) => {
                    if (xAxisMode === 'timeOfDay')
                      return formatTimeWithPreference(
                        new Date(axisLabelValue(value)),
                        timeFormat
                      );
                    if (xAxisMode === 'activityDuration')
                      return `${Number(value).toFixed(0)} ${t('common.min', 'min')}`;
                    if (xAxisMode === 'distance')
                      return `${Number(value).toFixed(2)} ${distanceUnit === 'km' ? 'km' : 'mi'}`;
                    return String(value);
                  }}
                />
                {edges.map((edge) => (
                  <ReferenceLine
                    key={edge.bpm}
                    y={edge.bpm}
                    stroke={edge.color}
                    strokeDasharray="2 5"
                    strokeWidth={1.5}
                    strokeOpacity={0.8}
                  />
                ))}
                <Line
                  type="monotone"
                  dataKey="heartRate"
                  stroke={zoneStroke(gradientStops, 'activityHrZoneGrad')}
                  name={t('reports.activityReport.heartRateBpm')}
                  dot={false}
                  strokeWidth={2.5}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}
    </ZoomableChart>
  );
};
