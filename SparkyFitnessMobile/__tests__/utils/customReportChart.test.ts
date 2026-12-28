import type { CustomReportConfig, CustomReportRow } from '@workspace/shared';
import {
  buildCustomReportChartPlan,
  customReportAxisDomain,
  seriesKey,
  trendKey,
} from '../../src/utils/customReportChart';

type Series = CustomReportConfig['series'][number];

const series = (overrides: Partial<Series> & { id: string }): Series => ({
  label: overrides.id,
  source: { kind: 'metric', metric: 'steps' },
  axis: 'left',
  chart: 'line',
  color: 0,
  smoothing: 'none',
  ...overrides,
});

const rows: CustomReportRow[] = [
  { date: '2026-12-01', values: { a: 10, b: 1000 } },
  { date: '2026-12-02', values: { a: null, b: 1200 } },
  { date: '2026-12-04', values: { a: 30, b: null } },
  { date: '2026-12-05', values: { a: 40, b: 1500 } },
];

describe('customReportAxisDomain', () => {
  it('pads a line so it does not touch the frame', () => {
    const [min, max] = customReportAxisDomain([10, 30], false);
    expect(min).toBeLessThan(10);
    expect(max).toBeGreaterThan(30);
  });

  it('includes zero for bars and areas, and starts exactly at zero', () => {
    const [min, max] = customReportAxisDomain([10, 30], true);
    expect(min).toBe(0);
    expect(max).toBeGreaterThan(30);
  });

  it('gives a flat series a span, and an empty one a default', () => {
    const [min, max] = customReportAxisDomain([5, 5], false);
    expect(max).toBeGreaterThan(min);
    expect(customReportAxisDomain([], false)).toEqual([0, 1]);
  });
});

describe('buildCustomReportChartPlan', () => {
  it('places each bucket by its day offset and keeps gaps as null', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a' }), series({ id: 'b' })] },
      rows
    );
    expect(plan.rows.map((row) => row.x)).toEqual([0, 1, 3, 4]);
    expect(plan.dates).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(plan.rows[1]![seriesKey('a')]).toBeNull();
    expect(plan.rows[2]![seriesKey('b')]).toBeNull();
  });

  it('splits series between the left and right axes', () => {
    const plan = buildCustomReportChartPlan(
      {
        bucket: 'day',
        series: [series({ id: 'a' }), series({ id: 'b', axis: 'right' })],
      },
      rows
    );
    expect(plan.left?.keys).toEqual([seriesKey('a')]);
    expect(plan.right?.keys).toEqual([seriesKey('b')]);
    const [leftMin] = plan.left!.domain;
    const [rightMin] = plan.right!.domain;
    expect(leftMin).toBeLessThan(10);
    expect(rightMin).toBeGreaterThan(500);
  });

  it('has no right axis when no series asks for it', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a' })] },
      rows
    );
    expect(plan.right).toBeNull();
  });

  it('puts a bar series on an axis that starts at zero', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a', chart: 'bar' })] },
      rows
    );
    expect(plan.left?.domain[0]).toBe(0);
  });

  it('adds a fitted trend line to the series axis when asked', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a', trend: true })] },
      rows
    );
    expect(plan.left?.keys).toEqual([seriesKey('a'), trendKey('a')]);
    expect(typeof plan.rows[0]![trendKey('a')]).toBe('number');
  });

  it('draws no trend with fewer than three points', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a', trend: true })] },
      rows.slice(0, 2)
    );
    expect(plan.rows[0]![trendKey('a')]).toBeUndefined();
  });

  it('has no rows for an empty table', () => {
    const plan = buildCustomReportChartPlan(
      { bucket: 'day', series: [series({ id: 'a' })] },
      []
    );
    expect(plan.rows).toEqual([]);
  });
});
