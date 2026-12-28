import {
  CUSTOM_REPORT_METRIC_KEYS,
  CUSTOM_REPORT_SERIES_ID_PATTERN,
  type CustomReportSeries,
} from '@workspace/shared';
import {
  MAX_REPORT_SERIES,
  checkReportDraft,
  formulaProblem,
  newFormulaSeries,
  newDataSeries,
  nextSeriesColor,
  uniqueSeriesId,
  withSeriesSource,
} from '../../src/utils/customReportDraft';

const weight = (): CustomReportSeries =>
  newDataSeries({ kind: 'metric', metric: 'weight' }, 'Weight', []);

describe('uniqueSeriesId', () => {
  it('keeps a free base name', () => {
    expect(uniqueSeriesId('resting_heart_rate', new Set())).toBe(
      'resting_heart_rate'
    );
  });

  it('numbers a taken name and stays inside the id length', () => {
    const taken = new Set(['body_battery_charged', 'body_battery_charged_2']);
    const id = uniqueSeriesId('body_battery_charged', taken);
    expect(id).toBe('body_battery_charged_3');
    expect(id.length).toBeLessThanOrEqual(24);
  });

  it('never returns the name of a formula function', () => {
    const id = uniqueSeriesId('round', new Set());
    expect(id).not.toBe('round');
    expect(CUSTOM_REPORT_SERIES_ID_PATTERN.test(id)).toBe(true);
  });

  it('repairs a name that cannot start an id', () => {
    expect(
      CUSTOM_REPORT_SERIES_ID_PATTERN.test(uniqueSeriesId('7 days', new Set()))
    ).toBe(true);
  });

  it('gives every metric a valid id', () => {
    for (const metric of CUSTOM_REPORT_METRIC_KEYS) {
      const series = newDataSeries({ kind: 'metric', metric }, metric, []);
      expect(CUSTOM_REPORT_SERIES_ID_PATTERN.test(series.id)).toBe(true);
    }
  });
});

describe('new series', () => {
  it('puts the first series on the left in the first colour', () => {
    const series = weight();
    expect(series).toMatchObject({ axis: 'left', color: 0, chart: 'line' });
  });

  it('puts a metric with another unit on the right axis', () => {
    const second = newDataSeries({ kind: 'metric', metric: 'mood' }, 'Mood', [
      weight(),
    ]);
    expect(second.axis).toBe('right');
  });

  it('keeps a metric with the same unit on the left axis', () => {
    const second = newDataSeries(
      { kind: 'metric', metric: 'bodyFat' },
      'Body fat',
      [newDataSeries({ kind: 'metric', metric: 'bodyFat' }, 'Body fat', [])]
    );
    expect(second.axis).toBe('left');
    expect(second.id).toBe('body_fat_2');
  });

  it('picks the lowest unused colour, then wraps', () => {
    const a = { ...weight(), color: 0 };
    const b = { ...weight(), id: 'b', color: 2 };
    expect(nextSeriesColor([a, b])).toBe(1);
    const all = Array.from({ length: 8 }, (_, i) => ({ ...a, color: i }));
    expect(nextSeriesColor(all)).toBe(0);
  });

  it("puts one of the person's own measurements on the axis its unit needs", () => {
    const source = (categoryId: string) =>
      ({ kind: 'category', categoryId }) as const;
    const units = { a: 'L/min', b: 'L/min', c: 'points' };
    const a = newDataSeries(source('a'), 'Peak flow', [], units);
    expect(a).toMatchObject({ id: 'peak_flow', axis: 'left' });
    expect(newDataSeries(source('b'), 'Peak flow', [a], units)).toMatchObject({
      id: 'peak_flow_2',
      axis: 'left',
    });
    expect(newDataSeries(source('c'), 'Pain', [a], units).axis).toBe('right');
  });

  it('builds an empty formula series', () => {
    const formula = newFormulaSeries('Formula', [weight()]);
    expect(formula.source).toEqual({ kind: 'formula', expression: '' });
    expect(formula.color).toBe(1);
  });

  it('swaps a metric but keeps the id and settings', () => {
    const series = {
      ...weight(),
      axis: 'right' as const,
      chart: 'bar' as const,
    };
    const swapped = withSeriesSource(
      series,
      { kind: 'metric', metric: 'mood' },
      'Mood'
    );
    expect(swapped).toMatchObject({
      id: 'weight',
      axis: 'right',
      chart: 'bar',
      label: 'Mood',
      source: { kind: 'metric', metric: 'mood' },
    });
  });

  it('offers at most six series', () => {
    expect(MAX_REPORT_SERIES).toBe(6);
  });
});

describe('checkReportDraft', () => {
  it('accepts a report the server schema accepts', () => {
    const result = checkReportDraft('Weight', 'week', [weight()]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.body.config).toMatchObject({ version: 1, bucket: 'week' });
    }
  });

  it('rejects a blank name and no series', () => {
    expect(checkReportDraft('  ', 'day', [weight()]).ok).toBe(false);
    expect(checkReportDraft('Weight', 'day', []).ok).toBe(false);
  });

  it('rejects a formula that does not read, with its message', () => {
    const formula: CustomReportSeries = {
      ...newFormulaSeries('Ratio', [weight()]),
      source: { kind: 'formula', expression: 'weight / (' },
    };
    const result = checkReportDraft('Ratio', 'day', [weight(), formula]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message.length).toBeGreaterThan(0);
  });

  it('sends back what the editor does not show', () => {
    const base = {
      version: 1 as const,
      bucket: 'day' as const,
      series: [weight()],
      placements: ['nutrition' as const],
    };
    const result = checkReportDraft('Weight', 'month', [weight()], base);
    expect(result.ok && result.body.config.placements).toEqual(['nutrition']);
    expect(result.ok && result.body.config.bucket).toBe('month');
  });
});

describe('formulaProblem', () => {
  it('is quiet for an empty formula', () => {
    expect(formulaProblem('', [weight()])).toBeNull();
  });

  it('is quiet for a formula that reads', () => {
    expect(formulaProblem('weight * 2', [weight()])).toBeNull();
  });

  it('can name any metric directly', () => {
    expect(formulaProblem('resting_heart_rate / 2', [weight()])).toBeNull();
  });

  it('explains a formula that does not read', () => {
    expect(formulaProblem('weight / (', [weight()])).not.toBeNull();
  });

  it('wants at least one metric', () => {
    expect(formulaProblem('2 + 2', [weight()])).toEqual({ kind: 'noMetric' });
  });
});
