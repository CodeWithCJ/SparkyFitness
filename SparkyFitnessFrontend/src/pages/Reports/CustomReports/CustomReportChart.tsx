import React from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  customReportMarkDay,
  customReportTrend,
  type CustomReportConfig,
  type CustomReportRow,
  type MedicationDoseMark,
} from '@workspace/shared';
import { MedicationMarkLines } from '@/components/MedicationMarkLines';
import { YearBoundaryLines } from '@/components/YearBoundaryLines';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  createDateTickFormatter,
  getTimeAwareMaxBarSize,
  getTimeXAxisProps,
  prepareTimeChartData,
} from '@/utils/chartUtils';
import { placeMedicationMarks } from '@/utils/medicationMarks';
import { CustomReportMarkList } from './CustomReportMedicationMarks';
import { useMarkLabel } from '@/hooks/Reports/useMarkLabel';
import { seriesColor, seriesKey, trendKey } from './customReportPalette';

interface ChartRow {
  date: string;
  [key: string]: number | string | null;
}

interface CustomReportChartProps {
  config: CustomReportConfig;
  rows: readonly CustomReportRow[];
  /** The unit text of each series by id, empty for a formula. */
  unitById: Readonly<Record<string, string>>;
  /** Days a chosen medication started, changed dose or stopped. */
  medicationMarks?: readonly MedicationDoseMark[];
}

const NO_MARKS: readonly MedicationDoseMark[] = [];

/** Round an axis bound outward to two significant figures, so ticks read as clean numbers. */
const roundBound = (value: number, direction: 'down' | 'up'): number => {
  if (value === 0 || !Number.isFinite(value)) return value;
  const step = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 1);
  return direction === 'down'
    ? Math.floor(value / step) * step
    : Math.ceil(value / step) * step;
};

const formatNumber = (value: number): string =>
  value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/**
 * A report's series on one time axis, each on the left or right scale as the person
 * chose, as a line, bars or an area. A bucket with no value is a gap, never a zero.
 */
export function CustomReportChart({
  config,
  rows,
  unitById,
  medicationMarks = NO_MARKS,
}: CustomReportChartProps) {
  const { chartScaleMode, firstDayOfWeek, formatDateInUserTimezone } =
    usePreferences();
  const markLabel = useMarkLabel();
  const placedMarks = React.useMemo(
    () =>
      placeMedicationMarks(medicationMarks, (day) =>
        customReportMarkDay(day, rows, config.bucket, firstDayOfWeek)
      ),
    [medicationMarks, rows, config.bucket, firstDayOfWeek]
  );

  const chartRows = React.useMemo(() => {
    const trends = new Map(
      config.series
        .filter((series) => series.trend)
        .map((series) => [
          series.id,
          customReportTrend(rows, series.id, config.bucket),
        ])
    );
    const flat: ChartRow[] = rows.map((row) => {
      const out: ChartRow = { date: row.date };
      for (const series of config.series) {
        out[seriesKey(series.id)] = row.values[series.id] ?? null;
        const trend = trends.get(series.id);
        if (trend) out[trendKey(series.id)] = trend.fitted[row.date] ?? null;
      }
      return out;
    });
    return prepareTimeChartData(flat, chartScaleMode);
  }, [rows, config.series, config.bucket, chartScaleMode]);

  const dateLabel = createDateTickFormatter(
    formatDateInUserTimezone,
    'MMM dd, yyyy'
  );
  const hasRight = config.series.some((s) => s.axis === 'right');
  const needsZero = (axis: 'left' | 'right') =>
    config.series.some(
      (s) => s.axis === axis && (s.chart === 'bar' || s.chart === 'area')
    );
  const domainFor = (axis: 'left' | 'right') =>
    needsZero(axis)
      ? ([
          (min: number) => roundBound(Math.min(0, min), 'down'),
          (max: number) => roundBound(Math.max(0, max), 'up'),
        ] as [(min: number) => number, (max: number) => number])
      : (['auto', 'auto'] as [string, string]);

  interface TooltipProps {
    active?: boolean;
    payload?: readonly { payload?: ChartRow }[];
  }
  const renderTooltip = ({ active, payload }: TooltipProps) => {
    const row = payload?.[0]?.payload;
    if (!active || !row) return null;
    return (
      <div className="rounded-md border bg-background p-2 text-xs shadow-md space-y-1">
        <div className="font-semibold">{dateLabel(row.date)}</div>
        {config.series.map((series) => {
          const value = row[seriesKey(series.id)];
          if (typeof value !== 'number') return null;
          const unit = unitById[series.id];
          return (
            <div key={series.id} className="flex justify-between gap-4">
              <span className="flex items-center gap-1.5">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: seriesColor(series.color) }}
                />
                {series.label}
              </span>
              <span className="font-medium">
                {formatNumber(value)}
                {unit ? ` ${unit}` : ''}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-2">
      <div className="h-80 min-w-0" data-testid="custom-report-chart">
        <ResponsiveContainer
          width="100%"
          height="100%"
          minWidth={0}
          minHeight={0}
          debounce={100}
        >
          <ComposedChart data={chartRows}>
            <CartesianGrid strokeDasharray="3 3" />
            <YearBoundaryLines points={chartRows} mode={chartScaleMode} />
            <MedicationMarkLines
              points={chartRows}
              marks={placedMarks}
              mode={chartScaleMode}
              labelOf={markLabel}
            />
            <XAxis
              {...getTimeXAxisProps({
                chartScaleMode,
                formatDate: formatDateInUserTimezone,
              })}
            />
            <YAxis
              yAxisId="left"
              domain={domainFor('left')}
              tickFormatter={(value) => formatNumber(value)}
              width={56}
            />
            {hasRight && (
              <YAxis
                yAxisId="right"
                orientation="right"
                domain={domainFor('right')}
                tickFormatter={(value) => formatNumber(value)}
                width={56}
              />
            )}
            <Tooltip content={renderTooltip} />
            {config.series.map((series) => {
              const common = {
                yAxisId: series.axis,
                dataKey: seriesKey(series.id),
                name: series.label,
                stroke: seriesColor(series.color),
                isAnimationActive: false,
              } as const;
              if (series.chart === 'bar') {
                return (
                  <Bar
                    key={series.id}
                    {...common}
                    fill={seriesColor(series.color)}
                    maxBarSize={getTimeAwareMaxBarSize(chartScaleMode) ?? 28}
                  />
                );
              }
              const showDot =
                series.showMarkers !== undefined
                  ? series.showMarkers
                  : rows.length <= 40;
              if (series.chart === 'area') {
                return (
                  <Area
                    key={series.id}
                    {...common}
                    fill={seriesColor(series.color)}
                    fillOpacity={0.2}
                    dot={showDot}
                    connectNulls={false}
                    type="monotone"
                  />
                );
              }
              if (series.chart === 'scatter') {
                return (
                  <Line
                    key={series.id}
                    {...common}
                    stroke="transparent"
                    strokeWidth={0}
                    dot={{
                      r: 3.5,
                      fill: seriesColor(series.color),
                      strokeWidth: 0,
                    }}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                  />
                );
              }
              return (
                <Line
                  key={series.id}
                  {...common}
                  type={
                    series.chart === 'smooth'
                      ? 'monotone'
                      : series.chart === 'step'
                        ? 'stepAfter'
                        : 'linear'
                  }
                  strokeWidth={2}
                  dot={showDot}
                  connectNulls={false}
                />
              );
            })}
            {config.series
              .filter((series) => series.trend)
              .map((series) => (
                <Line
                  key={`${series.id}-trend`}
                  yAxisId={series.axis}
                  dataKey={trendKey(series.id)}
                  name={`${series.label} (trend)`}
                  stroke={seriesColor(series.color)}
                  strokeWidth={1.5}
                  strokeDasharray="6 4"
                  dot={false}
                  connectNulls
                  legendType="none"
                  activeDot={false}
                  isAnimationActive={false}
                />
              ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <CustomReportMarkList marks={medicationMarks} />
    </div>
  );
}
