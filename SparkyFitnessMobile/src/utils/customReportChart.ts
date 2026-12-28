import {
  customReportTrend,
  daysBetween,
  type CustomReportConfig,
  type CustomReportRow,
} from '@workspace/shared';

/** A chart row's key for a series; prefixed so no series id can clash with `x` or `date`. */
export const seriesKey = (id: string): string => `s_${id}`;
/** The fitted trend line of a series, under a prefix apart from `seriesKey`. */
export const trendKey = (id: string): string => `t_${id}`;

export type CustomReportAxis = 'left' | 'right';

/**
 * One bucket: `x` is the days after the first bucket, so a calendar bucket with no data
 * keeps its width, and every other key is a series or trend key. Numbers only, which is
 * what the chart's key types need; the bucket's date is `CustomReportChartPlan.dates`.
 */
export interface CustomReportChartRow {
  x: number;
  [key: string]: number | null;
}

export interface CustomReportAxisPlan {
  /** Chart row keys read on this axis: the series and their trend lines. */
  keys: string[];
  /** Explicit bounds, so a bar or an area always starts at zero. */
  domain: [number, number];
}

export interface CustomReportChartPlan {
  rows: CustomReportChartRow[];
  /** The first day of each row's bucket, in the rows' order. */
  dates: string[];
  left: CustomReportAxisPlan | null;
  right: CustomReportAxisPlan | null;
}

/** Share of the span added above and below a line series so it does not touch the frame. */
const DOMAIN_PADDING_RATIO = 0.08;

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Bounds for one axis. A bar or an area is read against zero, so its axis includes it;
 * lines get a little room. A flat series gets a span so the axis never collapses.
 */
export function customReportAxisDomain(
  values: readonly number[],
  includeZero: boolean
): [number, number] {
  if (values.length === 0) return [0, 1];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (includeZero) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  if (min === max) {
    const room = Math.abs(min) * 0.1 || 1;
    return [min - room, max + room];
  }
  const pad = (max - min) * DOMAIN_PADDING_RATIO;
  return [
    includeZero && min === 0 ? 0 : min - pad,
    includeZero && max === 0 ? 0 : max + pad,
  ];
}

/**
 * Lays a report's table out for the chart: one row per bucket on a day-offset x axis,
 * a key per series, a key per fitted trend line, and the bounds of each axis. A bucket
 * with no value is null, a gap, never a zero.
 */
export function buildCustomReportChartPlan(
  config: Pick<CustomReportConfig, 'bucket' | 'series'>,
  rows: readonly CustomReportRow[]
): CustomReportChartPlan {
  const first = rows[0]?.date;
  const trends = new Map(
    config.series
      .filter((series) => series.trend)
      .map((series) => [
        series.id,
        customReportTrend(rows, series.id, config.bucket),
      ])
  );

  const chartRows: CustomReportChartRow[] = rows.map((row) => {
    const out: CustomReportChartRow = {
      x: first === undefined ? 0 : daysBetween(first, row.date),
    };
    for (const series of config.series) {
      const value = row.values[series.id];
      out[seriesKey(series.id)] = isNumber(value) ? value : null;
      const trend = trends.get(series.id);
      if (trend) out[trendKey(series.id)] = trend.fitted[row.date] ?? null;
    }
    return out;
  });

  const planAxis = (axis: CustomReportAxis): CustomReportAxisPlan | null => {
    const onAxis = config.series.filter((series) => series.axis === axis);
    if (onAxis.length === 0) return null;
    const keys = onAxis.flatMap((series) => [
      seriesKey(series.id),
      ...(trends.get(series.id) ? [trendKey(series.id)] : []),
    ]);
    const values = chartRows.flatMap((row) =>
      keys.map((key) => row[key]).filter(isNumber)
    );
    const includeZero = onAxis.some(
      (series) => series.chart === 'bar' || series.chart === 'area'
    );
    return { keys, domain: customReportAxisDomain(values, includeZero) };
  };

  return {
    rows: chartRows,
    dates: rows.map((row) => row.date),
    left: planAxis('left'),
    right: planAxis('right'),
  };
}
