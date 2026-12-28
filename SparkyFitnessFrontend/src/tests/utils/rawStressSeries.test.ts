import { isManualSeriesRow, stressChartPoints } from '@/utils/rawStressSeries';

// The PostgreSQL array literal Garmin syncs store: a JS array of
// {"time", "stress_level"} objects written into a text column.
const series = (day: string, levels: number[]) =>
  `{${levels
    .map(
      (level, i) =>
        `"{\\"time\\":\\"${day}T0${i}:00:00+00:00\\",\\"stress_level\\":${level}}"`
    )
    .join(',')}}`;

// #3848: before the fix, saving the check-in's "Raw Stress Data" field stored
// a manual copy of the series it showed, and the chart drew those readings twice.
describe('stressChartPoints', () => {
  it('draws a day once when a manual copy sits next to the synced series', () => {
    const day = series('2026-11-20', [30, 32]);
    const points = stressChartPoints([
      { entry_date: '2026-11-20', source: 'garmin', value: day },
      { entry_date: '2026-11-20', source: 'manual', value: day },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([30, 32]);
  });

  it('draws a copy saved on another day (through Use last) only once', () => {
    const day = series('2026-11-20', [30, 32]);
    const points = stressChartPoints([
      { entry_date: '2026-11-22', source: 'manual', value: day },
      { entry_date: '2026-11-20', source: 'garmin', value: day },
    ]);

    expect(points).toHaveLength(2);
  });

  it('keeps the synced reading when a copy holds a different value at the same time', () => {
    const points = stressChartPoints([
      {
        entry_date: '2026-11-20',
        source: 'manual',
        value: series('2026-11-20', [99]),
      },
      {
        entry_date: '2026-11-20',
        source: 'garmin',
        value: series('2026-11-20', [30]),
      },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([30]);
  });

  it('keeps a manual series on a day no synced row covers', () => {
    const points = stressChartPoints([
      {
        entry_date: '2026-11-20',
        source: 'garmin',
        value: series('2026-11-20', [30]),
      },
      {
        entry_date: '2026-11-21',
        source: 'manual',
        value: series('2026-11-21', [40]),
      },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([30, 40]);
  });

  it('draws the readings oldest first when the rows arrive newest day first', () => {
    // The server sends the rows newest day first; a day held only by a manual
    // series must still land in its own place on the axis.
    const points = stressChartPoints([
      {
        entry_date: '2026-11-22',
        source: 'garmin',
        value: series('2026-11-22', [22, 23]),
      },
      {
        entry_date: '2026-11-21',
        source: 'manual',
        value: series('2026-11-21', [21]),
      },
      {
        entry_date: '2026-11-20',
        source: 'garmin',
        value: series('2026-11-20', [20]),
      },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([20, 21, 22, 23]);
  });

  it('draws the same instant once when a copy writes its time another way', () => {
    const points = stressChartPoints([
      {
        entry_date: '2026-11-20',
        source: 'garmin',
        value: '[{"time":"2026-11-20T01:00:00+00:00","stress_level":30}]',
      },
      {
        entry_date: '2026-11-20',
        source: 'manual',
        value: '[{"time":"2026-11-20T01:00:00.000Z","stress_level":99}]',
      },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([30]);
  });

  it('keeps a reading without a readable time, after the timed ones', () => {
    const points = stressChartPoints([
      {
        entry_date: '2026-11-20',
        source: 'garmin',
        value:
          '[{"time":"not a time","stress_level":5},' +
          '{"time":"2026-11-20T01:00:00+00:00","stress_level":30}]',
      },
    ]);

    expect(points.map((p) => p.stress_level)).toEqual([30, 5]);
  });
});

describe('isManualSeriesRow', () => {
  it('reads a row without a source as manual, the table default', () => {
    expect(isManualSeriesRow({})).toBe(true);
    expect(isManualSeriesRow({ source: null })).toBe(true);
    expect(isManualSeriesRow({ source: 'manual' })).toBe(true);
    expect(isManualSeriesRow({ source: 'garmin' })).toBe(false);
  });
});
