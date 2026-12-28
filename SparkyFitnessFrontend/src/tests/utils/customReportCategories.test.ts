import {
  buildCustomReportRows,
  customReportCategoriesUsed,
  customReportCategorySeriesId,
  customReportConfigSchema,
  customReportDailyToCsv,
  customReportDataQuerySchema,
  customReportFormulaVariables,
  customReportSeriesUnit,
  customReportSourceKey,
  customReportSourceOf,
  isCustomReportCategory,
  type CustomReportConfig,
} from '@workspace/shared';

const CAT = '7b0f3c52-1d3e-4c1f-8a51-5a1a53c0a111';
const UNITS = { energyUnit: 'kcal', weightUnit: 'kg' } as const;
const style = {
  axis: 'left',
  chart: 'line',
  color: 0,
  smoothing: 'none',
} as const;
const config: CustomReportConfig = {
  version: 1,
  bucket: 'week',
  series: [
    {
      ...style,
      id: 'peak_flow',
      label: 'Peak flow',
      source: { kind: 'category', categoryId: CAT },
    },
    {
      ...style,
      id: 'half',
      label: 'Half',
      source: { kind: 'formula', expression: 'peak_flow / 2' },
    },
  ],
};
const categories = {
  [CAT]: {
    unit: 'L/min',
    days: { '2026-11-02': 400, '2026-11-04': 440, '2026-11-09': 500 },
  },
};

describe('custom categories in a custom report', () => {
  it('averages a week and lets a formula use the series', () => {
    expect(customReportConfigSchema.safeParse(config).success).toBe(true);
    expect(customReportCategoriesUsed(config)).toEqual([CAT]);
    const rows = buildCustomReportRows(
      config,
      {},
      { firstDayOfWeek: 1, units: UNITS, categories }
    );
    expect(rows).toEqual([
      { date: '2026-11-02', values: { peak_flow: 420, half: 210 } },
      { date: '2026-11-09', values: { peak_flow: 500, half: 250 } },
    ]);
    expect(
      customReportSeriesUnit(config.series[0]!, UNITS, 'week', categories)
    ).toBe('L/min');
  });

  it('draws nothing for a category the server left out', () => {
    expect(
      buildCustomReportRows(config, {}, { firstDayOfWeek: 1, units: UNITS })
    ).toEqual([]);
  });

  it('takes only numbers in a unit that is certain', () => {
    const of = (measurement_type: string, data_type?: string | null) =>
      isCustomReportCategory({ measurement_type, data_type });
    expect(of('L/min', 'numeric')).toBe(true);
    expect(of('kg', null)).toBe(true);
    expect(of('note', 'text')).toBe(false);
    expect(of('yes', 'boolean')).toBe(false);
    for (const unit of ['lbs', 'st_lbs', 'Inches', 'ft_in'])
      expect(of(unit, 'numeric')).toBe(false);
  });

  it('names a series without taking over a metric, a function or a bad id', () => {
    expect(customReportCategorySeriesId('Peak flow (AM)')).toBe('peak_flow_am');
    expect(customReportCategorySeriesId('Weight')).toBe('weight_custom');
    expect(customReportCategorySeriesId('Max')).toBe('max_custom');
    expect(customReportCategorySeriesId('2 été')).toBe('ete');
    expect(customReportCategorySeriesId('血圧')).toBe('measurement');
    expect(customReportFormulaVariables(config).has('peak_flow')).toBe(true);
  });

  it('round-trips a picker value and refuses a bad id', () => {
    for (const source of [
      { kind: 'metric', metric: 'cuffPulse' },
      { kind: 'category', categoryId: CAT },
    ] as const)
      expect(customReportSourceOf(customReportSourceKey(source))).toEqual(
        source
      );
    const bad = JSON.parse(JSON.stringify(config)) as CustomReportConfig;
    bad.series[0]!.source = { kind: 'category', categoryId: 'nope' };
    expect(customReportConfigSchema.safeParse(bad).success).toBe(false);
  });

  it('exports a category and keeps a formula-like name as text', () => {
    const csv = customReportDailyToCsv([], {}, UNITS, [
      { ...categories[CAT]!, label: '=1+1' },
    ]);
    expect(csv.split('\n').slice(0, 2)).toEqual([
      "date,'=1+1 (L/min)",
      '2026-11-02,400',
    ]);
  });

  it('asks for metrics, categories or both, but not neither', () => {
    const range = { startDate: '2026-11-01', endDate: '2026-11-30' };
    const parse = (query: Record<string, string>) =>
      customReportDataQuerySchema.safeParse({ ...range, ...query });
    expect(parse({ categories: `${CAT},${CAT}` }).data).toEqual({
      ...range,
      metrics: [],
      categories: [CAT],
    });
    expect(parse({ metrics: 'cuffPulse' }).success).toBe(true);
    expect(parse({}).success).toBe(false);
    expect(parse({ metrics: '', categories: '' }).success).toBe(false);
    expect(parse({ categories: 'nope' }).success).toBe(false);
  });
});
