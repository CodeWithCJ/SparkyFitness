import {
  bucketMetricSeries,
  bucketStartOf,
  buildCustomReportRows,
  customReportMetricsUsed,
  customReportConfigSchema,
  customReportDailyToCsv,
  customReportDataQuerySchema,
  customReportDisplayValue,
  customReportMetricMeta,
  customReportSeriesStats,
  customReportTrend,
  CUSTOM_REPORT_EXTRA_METRIC_KEYS,
  CUSTOM_REPORT_METRIC_KEYS,
  type CustomReportRow,
  customReportToCsv,
  customReportUnitLabel,
  polynomialFit,
  saveCustomReportBodySchema,
  type CustomReportConfig,
  type CustomReportDisplayUnits,
} from '@workspace/shared';

const UNITS: CustomReportDisplayUnits = {
  energyUnit: 'kcal',
  weightUnit: 'kg',
};
const MONDAY = 1;

function series(
  id: string,
  source: CustomReportConfig['series'][number]['source'],
  extra: Partial<CustomReportConfig['series'][number]> = {}
): CustomReportConfig['series'][number] {
  return {
    id,
    label: id,
    source,
    axis: 'left',
    chart: 'line',
    color: 0,
    smoothing: 'none',
    ...extra,
  };
}
const metric = (id: string, key: string, extra = {}) =>
  series(id, { kind: 'metric', metric: key as never }, extra);
const formula = (id: string, expression: string, extra = {}) =>
  series(id, { kind: 'formula', expression }, extra);

function config(
  bucket: CustomReportConfig['bucket'],
  ...list: CustomReportConfig['series']
): CustomReportConfig {
  return { version: 1, bucket, series: list };
}

describe('display values', () => {
  it('shows mood on 1-10, energy in the energy unit and weights in the weight unit', () => {
    expect(customReportDisplayValue('mood', 70, UNITS)).toBe(7);
    expect(customReportDisplayValue('calories', 2000, UNITS)).toBe(2000);
    expect(
      customReportDisplayValue('calories', 1000, { ...UNITS, energyUnit: 'kJ' })
    ).toBeCloseTo(4184, 6);
    expect(customReportDisplayValue('weight', 80, UNITS)).toBe(80);
    expect(
      customReportDisplayValue('weight', 45.359237, {
        ...UNITS,
        weightUnit: 'lbs',
      })
    ).toBeCloseTo(100, 6);
    expect(customReportDisplayValue('expenditure', 2500, UNITS)).toBe(2500);
    expect(customReportDisplayValue('steps', 9000, UNITS)).toBe(9000);
  });

  it('labels the unit as shown', () => {
    expect(customReportUnitLabel('mood', UNITS)).toBe('1-10');
    expect(
      customReportUnitLabel('calories', { ...UNITS, energyUnit: 'kJ' })
    ).toBe('kJ');
    expect(
      customReportUnitLabel('weight', { ...UNITS, weightUnit: 'lbs' })
    ).toBe('lbs');
    expect(customReportUnitLabel('protein', UNITS)).toBe('g');
  });
});

describe('buckets', () => {
  it('starts a week on the account first day and a month on the 1st', () => {
    // 2026-12-02 is a Wednesday.
    expect(bucketStartOf('2026-12-02', 'day', MONDAY)).toBe('2026-12-02');
    expect(bucketStartOf('2026-12-02', 'week', MONDAY)).toBe('2026-11-30');
    expect(bucketStartOf('2026-12-02', 'week', 0)).toBe('2026-11-29');
    expect(bucketStartOf('2026-12-02', 'month', MONDAY)).toBe('2026-12-01');
  });

  it('combines days by each metric rule: add up minutes, average a level, count yes days', () => {
    const days = {
      '2026-11-30': 30,
      '2026-12-01': 45,
      '2026-12-06': 0,
    };
    const sum = bucketMetricSeries(
      'workoutMinutes',
      days,
      'week',
      MONDAY,
      UNITS
    );
    expect([...sum]).toEqual([['2026-11-30', 75]]);
    const mean = bucketMetricSeries(
      'protein',
      { '2026-11-30': 100, '2026-12-01': 140 },
      'week',
      MONDAY,
      UNITS
    );
    expect(mean.get('2026-11-30')).toBe(120);
    const yes = bucketMetricSeries(
      'meditated',
      { '2026-11-30': 1, '2026-12-01': 0, '2026-12-02': 1 },
      'week',
      MONDAY,
      UNITS
    );
    expect(yes.get('2026-11-30')).toBe(2);
  });

  it('leaves a bucket out when none of its days has a value', () => {
    const out = bucketMetricSeries(
      'protein',
      { '2026-12-01': 100, '2026-12-20': 90 },
      'week',
      MONDAY,
      UNITS
    );
    expect([...out.keys()]).toEqual(['2026-11-30', '2026-12-14']);
  });

  it('converts to display units before combining, which gives the same answer', () => {
    const out = bucketMetricSeries(
      'mood',
      { '2026-12-01': 60, '2026-12-02': 80 },
      'week',
      MONDAY,
      UNITS
    );
    expect(out.get('2026-11-30')).toBe(7);
  });
});

describe('buildCustomReportRows', () => {
  it('has one row per bucket any metric series has a value in', () => {
    const rows = buildCustomReportRows(
      config('day', metric('p', 'protein'), metric('c', 'calories')),
      {
        protein: { '2026-12-01': 120, '2026-12-03': 100 },
        calories: { '2026-12-01': 2000, '2026-12-02': 2100 },
      },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows.map((r) => r.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
    ]);
    expect(rows[1]!.values).toEqual({ p: null, c: 2100 });
  });

  it('works a formula from each bucket own values, not from daily results', () => {
    // Monday: 100 g protein, 100 kg. Tuesday: 300 g protein, 100 kg.
    // Per day the ratios are 1 and 3, averaging 2. The week is 200 g over 100 kg, also 2,
    // so use unequal weights to tell the two apart: Tuesday's weight is 200 kg.
    const daily = {
      protein: { '2026-11-30': 100, '2026-12-01': 300 },
      weight: { '2026-11-30': 100, '2026-12-01': 200 },
    };
    const rows = buildCustomReportRows(
      config(
        'week',
        metric('protein', 'protein'),
        metric('weight', 'weight'),
        formula('ratio', 'protein / weight')
      ),
      daily,
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    // Week means: protein 200, weight 150 -> 1.3333. Mean of daily ratios would be (1 + 1.5) / 2 = 1.25.
    expect(rows).toHaveLength(1);
    expect(rows[0]!.values['ratio']).toBeCloseTo(200 / 150, 10);
    expect(rows[0]!.values['ratio']).not.toBeCloseTo(1.25, 3);
  });

  it('leaves a formula empty in a bucket where a series it reads has no value', () => {
    const rows = buildCustomReportRows(
      config(
        'day',
        metric('c', 'calories'),
        metric('e', 'expenditure'),
        formula('gap', 'c - e')
      ),
      {
        calories: { '2026-12-01': 2000, '2026-12-02': 2100 },
        expenditure: { '2026-12-02': 2500 },
      },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows[0]!.values['gap']).toBeNull();
    expect(rows[1]!.values['gap']).toBe(-400);
  });

  it('works formulas in the display units the person sees', () => {
    const rows = buildCustomReportRows(
      config('day', metric('c', 'calories'), formula('kj', 'c')),
      { calories: { '2026-12-01': 1000 } },
      { firstDayOfWeek: MONDAY, units: { ...UNITS, energyUnit: 'kJ' } }
    );
    expect(rows[0]!.values['kj']).toBeCloseTo(4184, 6);
  });

  it('leaves a formula that cannot be read empty instead of failing', () => {
    const rows = buildCustomReportRows(
      config('day', metric('c', 'calories'), formula('bad', 'c +')),
      { calories: { '2026-12-01': 1000 } },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows[0]!.values['bad']).toBeNull();
  });

  it('does not let a formula read another formula', () => {
    const rows = buildCustomReportRows(
      config(
        'day',
        metric('c', 'calories'),
        formula('one', 'c * 2'),
        formula('two', 'one + 1')
      ),
      { calories: { '2026-12-01': 1000 } },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows[0]!.values['one']).toBe(2000);
    expect(rows[0]!.values['two']).toBeNull();
  });

  it('smooths a series over the points it has, leaving the gaps empty', () => {
    const rows = buildCustomReportRows(
      config('day', metric('s', 'steps', { smoothing: 'sma' })),
      { steps: { '2026-12-01': 10, '2026-12-02': 20, '2026-12-04': 30 } },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows.map((r) => r.values['s'])).toEqual([10, 15, 20]);
    const ema = buildCustomReportRows(
      config('day', metric('s', 'steps', { smoothing: 'ema' })),
      { steps: { '2026-12-01': 10, '2026-12-02': 20 } },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(ema[1]!.values['s']).toBeCloseTo(12.5, 10);
  });

  it('yields no rows for no data', () => {
    expect(
      buildCustomReportRows(
        config('week', metric('p', 'protein')),
        {},
        { firstDayOfWeek: MONDAY, units: UNITS }
      )
    ).toEqual([]);
  });
});

describe('csv', () => {
  const cfg = config(
    'day',
    metric('p', 'protein', { label: 'Protein, g' }),
    metric('c', 'calories', { label: 'He said "hi"' })
  );
  it('writes a header and a row per bucket, quoting what needs it and leaving gaps empty', () => {
    const rows = buildCustomReportRows(
      cfg,
      {
        protein: { '2026-12-01': 120.123456 },
        calories: { '2026-12-02': 2000 },
      },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(customReportToCsv(cfg, rows)).toBe(
      [
        'date,"Protein, g","He said ""hi"""',
        '2026-12-01,120.1235,',
        '2026-12-02,,2000',
        '',
      ].join('\n')
    );
  });

  it('writes the daily values behind a report in display units', () => {
    expect(
      customReportDailyToCsv(
        ['mood', 'weight'],
        { mood: { '2026-12-01': 70 }, weight: { '2026-12-02': 80 } },
        UNITS
      )
    ).toBe(
      [
        'date,mood (1-10),weight (kg)',
        '2026-12-01,7,',
        '2026-12-02,,80',
        '',
      ].join('\n')
    );
  });
});

describe('customReportConfigSchema', () => {
  const ok = config(
    'week',
    metric('protein', 'protein'),
    metric('weight', 'weight'),
    formula('ratio', 'protein / weight')
  );

  it('accepts a valid report', () => {
    expect(customReportConfigSchema.safeParse(ok).success).toBe(true);
    expect(
      saveCustomReportBodySchema.safeParse({
        name: '  My report  ',
        config: ok,
      }).data?.name
    ).toBe('My report');
  });

  function issues(value: unknown): string[] {
    const result = customReportConfigSchema.safeParse(value);
    return result.success
      ? []
      : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
  }

  it('refuses a formula that does not read', () => {
    const bad = config('week', metric('a', 'protein'), formula('f', 'a +'));
    expect(issues(bad).join('|')).toContain('series.1.source.expression');
  });

  it('lets a formula name any metric, without that metric being a series', () => {
    const direct = config(
      'week',
      metric('a', 'protein'),
      formula('f', 'a + steps')
    );
    expect(issues(direct)).toEqual([]);
    expect(issues(config('day', formula('f', 'weight')))).toEqual([]);
    expect(
      issues(config('day', formula('f', 'resting_heart_rate * 2')))
    ).toEqual([]);
  });

  it('refuses a formula that reads something that is neither a metric nor a series', () => {
    const bad = config(
      'week',
      metric('a', 'protein'),
      formula('f', 'a + bitcoin')
    );
    expect(issues(bad).join('|')).toContain('is not one of your series');
  });

  it('refuses a formula that reads nothing', () => {
    expect(
      issues(config('day', metric('a', 'protein'), formula('f', '2 + 2'))).join(
        '|'
      )
    ).toContain('at least one metric');
    expect(issues(config('day', formula('f', '1')))).not.toEqual([]);
  });

  it('limits how many metrics a report can read through its formulas', () => {
    const many =
      'mood + energy + focus + steps + protein + fat + carbs + calories + caffeine + alcohol + weight + water + iron';
    expect(issues(config('day', formula('f', many))).join('|')).toContain(
      'at most 12 metrics'
    );
  });

  it('refuses a formula that reads another formula', () => {
    const bad = config(
      'day',
      metric('a', 'protein'),
      formula('f', 'a * 2'),
      formula('g', 'f + 1')
    );
    expect(issues(bad).join('|')).toContain('"f" is not one of your series');
  });

  it('refuses repeated ids, function names as ids, and badly formed ids', () => {
    expect(
      issues(
        config('day', metric('a', 'protein'), metric('a', 'calories'))
      ).join('|')
    ).toContain('Two series');
    expect(issues(config('day', metric('min', 'protein'))).join('|')).toContain(
      'name of a formula function'
    );
    expect(issues(config('day', metric('Protein', 'protein')))).not.toEqual([]);
    expect(issues(config('day', metric('1a', 'protein')))).not.toEqual([]);
    expect(issues(config('day', metric('a-b', 'protein')))).not.toEqual([]);
  });

  it('refuses an unknown metric, a bad bucket, too many or no series, and out-of-range values', () => {
    expect(issues(config('day', metric('a', 'bitcoin')))).not.toEqual([]);
    expect(issues({ ...ok, bucket: 'year' })).not.toEqual([]);
    expect(issues({ ...ok, series: [] })).not.toEqual([]);
    const many = Array.from({ length: 7 }, (_, i) =>
      metric(`m${i}`, 'protein')
    );
    expect(issues(config('day', ...many))).not.toEqual([]);
    expect(
      issues(config('day', metric('a', 'protein', { color: 8 })))
    ).not.toEqual([]);
    expect(
      issues(config('day', metric('a', 'protein', { axis: 'top' })))
    ).not.toEqual([]);
    expect(issues({ ...ok, version: 2 })).not.toEqual([]);
  });

  it('refuses a blank or oversized name', () => {
    expect(
      saveCustomReportBodySchema.safeParse({ name: '   ', config: ok }).success
    ).toBe(false);
    expect(
      saveCustomReportBodySchema.safeParse({ name: 'x'.repeat(81), config: ok })
        .success
    ).toBe(false);
  });
});

describe('customReportDataQuerySchema', () => {
  const base = { startDate: '2026-11-01', endDate: '2026-11-30' };
  it('reads a comma separated list once each', () => {
    const parsed = customReportDataQuerySchema.parse({
      ...base,
      metrics: 'protein, weight,protein,',
    });
    expect(parsed.metrics).toEqual(['protein', 'weight']);
  });
  it('refuses unknown or no metrics, too many, and a bad range', () => {
    expect(
      customReportDataQuerySchema.safeParse({ ...base, metrics: 'nope' })
        .success
    ).toBe(false);
    expect(
      customReportDataQuerySchema.safeParse({ ...base, metrics: '' }).success
    ).toBe(false);
    expect(
      customReportDataQuerySchema.safeParse({
        ...base,
        metrics:
          'mood,energy,focus,steps,protein,fat,carbs,calories,caffeine,alcohol,weight,water,iron',
      }).success
    ).toBe(false);
    expect(
      customReportDataQuerySchema.safeParse({
        metrics: 'steps',
        startDate: '2026-12-01',
        endDate: '2026-11-01',
      }).success
    ).toBe(false);
    expect(
      customReportDataQuerySchema.safeParse({
        metrics: 'steps',
        startDate: '2020-01-01',
        endDate: '2026-11-01',
      }).success
    ).toBe(false);
  });
});

describe('extra metrics', () => {
  it('lists every extra among the metrics a report can plot, once', () => {
    for (const key of CUSTOM_REPORT_EXTRA_METRIC_KEYS) {
      expect(CUSTOM_REPORT_METRIC_KEYS.filter((k) => k === key)).toHaveLength(
        1
      );
    }
  });

  it('gives each extra its stored unit and averages its days into a bucket', () => {
    expect(customReportMetricMeta('sodium')).toEqual({
      key: 'sodium',
      unit: 'mg',
      rule: 'mean',
    });
    expect(customReportMetricMeta('systolic').unit).toBe('mmHg');
    expect(customReportMetricMeta('bodyFat').unit).toBe('%');
    expect(customReportUnitLabel('water', UNITS)).toBe('ml');
    expect(customReportDisplayValue('sodium', 2300, UNITS)).toBe(2300);
  });

  it('accepts a saved report that plots an extra, and one with a trend flag', () => {
    const config = {
      version: 1,
      bucket: 'week',
      series: [
        {
          ...series('bp', { kind: 'metric', metric: 'systolic' }),
          trend: true,
        },
      ],
    };
    expect(customReportConfigSchema.safeParse(config).success).toBe(true);
    const without = {
      ...config,
      series: [series('bp', { kind: 'metric', metric: 'systolic' })],
    };
    expect(customReportConfigSchema.safeParse(without).success).toBe(true);
  });

  it('accepts configurable smoothing window, polynomial order, markers, and placements', () => {
    const config = {
      version: 1,
      bucket: 'day',
      placements: ['nutrition', 'measurements'],
      series: [
        {
          ...series('w_sma', { kind: 'metric', metric: 'weight' }),
          smoothing: 'sma',
          smoothingWindow: 14,
          showMarkers: true,
        },
        {
          ...series('w_poly', { kind: 'metric', metric: 'weight' }),
          smoothing: 'polynomial',
          polyOrder: 3,
          showMarkers: false,
        },
      ],
    };
    expect(customReportConfigSchema.safeParse(config).success).toBe(true);

    // Out-of-bounds window or polynomial order is rejected.
    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        series: [
          {
            ...series('w', { kind: 'metric', metric: 'weight' }),
            smoothing: 'sma',
            smoothingWindow: 1,
          },
        ],
      }).success
    ).toBe(false);

    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        series: [
          {
            ...series('w', { kind: 'metric', metric: 'weight' }),
            smoothing: 'polynomial',
            polyOrder: 6,
          },
        ],
      }).success
    ).toBe(false);

    // Upper/non-integer bounds and duplicate/unknown placements are rejected.
    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        series: [
          {
            ...series('w', { kind: 'metric', metric: 'weight' }),
            smoothing: 'sma',
            smoothingWindow: 91,
          },
        ],
      }).success
    ).toBe(false);
    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        series: [
          {
            ...series('w', { kind: 'metric', metric: 'weight' }),
            smoothing: 'polynomial',
            polyOrder: 1,
          },
        ],
      }).success
    ).toBe(false);
    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        placements: ['nutrition', 'nutrition'],
        series: [series('w', { kind: 'metric', metric: 'weight' })],
      }).success
    ).toBe(false);
    expect(
      customReportConfigSchema.safeParse({
        version: 1,
        bucket: 'day',
        placements: ['workouts'],
        series: [series('w', { kind: 'metric', metric: 'weight' })],
      }).success
    ).toBe(false);
  });
});

describe('configurable smoothing and polynomial fit', () => {
  it('uses custom smoothingWindow for SMA', () => {
    const cfg: CustomReportConfig = {
      version: 1,
      bucket: 'day',
      series: [
        {
          ...series('w', { kind: 'metric', metric: 'weight' }),
          smoothing: 'sma',
          smoothingWindow: 3,
        },
      ],
    };
    const rows = buildCustomReportRows(
      cfg,
      {
        weight: {
          '2026-11-01': 80,
          '2026-11-02': 82,
          '2026-11-03': 84,
          '2026-11-04': 86,
        },
      },
      { firstDayOfWeek: 1, units: UNITS }
    );
    expect(rows.map((r) => r.values['w'])).toEqual([80, 81, 82, 84]);
  });

  it('fits a quadratic polynomial exactly to y = x^2', () => {
    const cfg: CustomReportConfig = {
      version: 1,
      bucket: 'day',
      series: [
        {
          ...series('w', { kind: 'metric', metric: 'weight' }),
          smoothing: 'polynomial',
          polyOrder: 2,
        },
      ],
    };
    const rows = buildCustomReportRows(
      cfg,
      {
        weight: {
          '2026-11-01': 1,
          '2026-11-02': 4,
          '2026-11-03': 9,
          '2026-11-04': 16,
          '2026-11-05': 25,
        },
      },
      { firstDayOfWeek: 1, units: UNITS }
    );
    expect(rows[0]!.values['w']).toBeCloseTo(1, 6);
    expect(rows[1]!.values['w']).toBeCloseTo(4, 6);
    expect(rows[2]!.values['w']).toBeCloseTo(9, 6);
    expect(rows[3]!.values['w']).toBeCloseTo(16, 6);
    expect(rows[4]!.values['w']).toBeCloseTo(25, 6);
  });

  it('preserves date gaps when fitting polynomial in week buckets', () => {
    const cfg: CustomReportConfig = {
      version: 1,
      bucket: 'week',
      series: [
        {
          ...series('w', { kind: 'metric', metric: 'weight' }),
          smoothing: 'polynomial',
          polyOrder: 2,
        },
      ],
    };
    // Weeks at t = 0, 2, 3, 4 (gap at week 1): y = t^2
    const rows = buildCustomReportRows(
      cfg,
      {
        weight: {
          '2026-11-02': 0,
          '2026-11-16': 4,
          '2026-11-23': 9,
          '2026-11-30': 16,
        },
      },
      { firstDayOfWeek: 1, units: UNITS }
    );
    expect(rows[0]!.values['w']).toBeCloseTo(0, 6);
    expect(rows[1]!.values['w']).toBeCloseTo(4, 6);
    expect(rows[2]!.values['w']).toBeCloseTo(9, 6);
    expect(rows[3]!.values['w']).toBeCloseTo(16, 6);
  });

  it('handles polynomialFit edge cases safely', () => {
    expect(polynomialFit([], [], 2)).toEqual([]);
    expect(polynomialFit([5], [42], 3)).toEqual([42]);
    // Duplicate xs (zero span) falls back to mean.
    expect(polynomialFit([2, 2, 2], [10, 20, 30], 2)).toEqual([20, 20, 20]);
    // Fewer points than order clamps degree to n - 1.
    const twoPts = polynomialFit([0, 2], [10, 20], 5);
    expect(twoPts[0]).toBeCloseTo(10, 6);
    expect(twoPts[1]).toBeCloseTo(20, 6);
    // Constant ys stays constant.
    const flat = polynomialFit([0, 1, 2, 3], [5, 5, 5, 5], 3);
    flat.forEach((v) => expect(v).toBeCloseTo(5, 6));
    // Non-finite order falls back to degree 1 without throwing.
    const badOrder = polynomialFit([0, 1, 2], [1, 2, 3], Number.NaN);
    expect(badOrder[0]).toBeCloseTo(1, 6);
    expect(badOrder[2]).toBeCloseTo(3, 6);
  });
});

const rowsOf = (values: (number | null)[]): CustomReportRow[] =>
  values.map((value, i) => ({
    date: `2026-11-${String(i + 1).padStart(2, '0')}`,
    values: { a: value },
  }));

describe('customReportSeriesStats', () => {
  it('summarises the buckets that have a value', () => {
    expect(customReportSeriesStats(rowsOf([10, null, 30, 20]), 'a')).toEqual({
      count: 3,
      mean: 20,
      min: 10,
      max: 30,
      first: 10,
      last: 20,
      change: 10,
    });
  });

  it('is null for a series with nothing', () => {
    expect(customReportSeriesStats(rowsOf([null, null]), 'a')).toBeNull();
    expect(customReportSeriesStats(rowsOf([1]), 'missing')).toBeNull();
  });
});

describe('customReportTrend', () => {
  it('fits a straight line and reports the change per bucket', () => {
    const trend = customReportTrend(rowsOf([1, 3, 5, 7]), 'a');
    expect(trend?.slopePerBucket).toBeCloseTo(2, 10);
    expect(trend?.fitted['2026-11-01']).toBeCloseTo(1, 10);
    expect(trend?.fitted['2026-11-04']).toBeCloseTo(7, 10);
  });

  it('places points by bucket so an empty bucket does not bend the line', () => {
    const trend = customReportTrend(rowsOf([0, null, 2, null, 4]), 'a');
    expect(trend?.slopePerBucket).toBeCloseTo(1, 10);
    expect(trend?.fitted['2026-11-02']).toBeNull();
  });

  it('needs three points and some spread', () => {
    expect(customReportTrend(rowsOf([1, 2]), 'a')).toBeNull();
    expect(customReportTrend(rowsOf([5, 5, 5]), 'a')?.slopePerBucket).toBe(0);
  });
});

describe('review follow-ups', () => {
  it('counts meditation days, not yes or no, once days are grouped', () => {
    expect(customReportUnitLabel('meditated', UNITS)).toBe('yes/no');
    expect(customReportUnitLabel('meditated', UNITS, 'day')).toBe('yes/no');
    expect(customReportUnitLabel('meditated', UNITS, 'week')).toBe('days');
    expect(customReportUnitLabel('meditated', UNITS, 'month')).toBe('days');
    expect(customReportUnitLabel('sodium', UNITS, 'week')).toBe('mg');
  });

  it('keeps a series name that looks like a spreadsheet formula from running', () => {
    const config: CustomReportConfig = {
      version: 1,
      bucket: 'day',
      series: [
        series(
          'a',
          { kind: 'metric', metric: 'protein' },
          { label: '=HYPERLINK("http://x","go")' }
        ),
        series('b', { kind: 'metric', metric: 'weight' }, { label: '-5 plan' }),
        series('c', { kind: 'metric', metric: 'steps' }, { label: 'Steps' }),
      ],
    };
    const header = customReportToCsv(config, []).split('\n')[0];
    expect(header).toBe(
      'date,"\'=HYPERLINK(""http://x"",""go"")",\'-5 plan,Steps'
    );
  });

  it('keeps a negative number as a number in the CSV', () => {
    const config: CustomReportConfig = {
      version: 1,
      bucket: 'day',
      series: [series('a', { kind: 'metric', metric: 'protein' })],
    };
    const csv = customReportToCsv(config, [
      { date: '2026-11-01', values: { a: -3.5 } },
    ]);
    expect(csv).toContain('2026-11-01,-3.5');
  });

  it('places trend points by real dates, so an empty bucket does not change the slope', () => {
    // Weights fall 0.5 a day; November 2 and 4 have no row, only 1, 3 and 5 do.
    const rows: CustomReportRow[] = [
      { date: '2026-11-01', values: { a: 80 } },
      { date: '2026-11-03', values: { a: 79 } },
      { date: '2026-11-05', values: { a: 78 } },
    ];
    expect(customReportTrend(rows, 'a', 'day')?.slopePerBucket).toBeCloseTo(
      -0.5,
      10
    );
    const weekly: CustomReportRow[] = [
      { date: '2026-11-02', values: { a: 10 } },
      { date: '2026-11-16', values: { a: 14 } },
      { date: '2026-11-30', values: { a: 18 } },
    ];
    expect(customReportTrend(weekly, 'a', 'week')?.slopePerBucket).toBeCloseTo(
      2,
      10
    );
    const monthly: CustomReportRow[] = [
      { date: '2026-01-01', values: { a: 1 } },
      { date: '2026-03-01', values: { a: 3 } },
      { date: '2026-05-01', values: { a: 5 } },
    ];
    expect(
      customReportTrend(monthly, 'a', 'month')?.slopePerBucket
    ).toBeCloseTo(1, 10);
  });
});

describe('formulas over metrics that are not series', () => {
  it('needs data for the metrics a formula names, and no more', () => {
    const report = config(
      'day',
      metric('weight', 'weight'),
      formula('f', 'protein / weight')
    );
    expect(customReportMetricsUsed(report).sort()).toEqual([
      'protein',
      'weight',
    ]);
    expect(
      customReportMetricsUsed(config('day', formula('f', 'weight * 2')))
    ).toEqual(['weight']);
  });

  it('works out a report that is only a formula, from the metric it names', () => {
    const rows = buildCustomReportRows(
      config('week', formula('f', 'protein / weight')),
      {
        protein: { '2026-11-02': 150, '2026-11-04': 170 },
        weight: { '2026-11-03': 80 },
      },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows).toEqual([{ date: '2026-11-02', values: { f: 2 } }]);
  });

  it("prefers the report's own series when a name means both", () => {
    // A series called `steps` that plots protein wins over the steps metric.
    const rows = buildCustomReportRows(
      config('day', metric('steps', 'protein'), formula('f', 'steps * 1')),
      { protein: { '2026-11-02': 100 }, steps: { '2026-11-02': 9000 } },
      { firstDayOfWeek: MONDAY, units: UNITS }
    );
    expect(rows[0]?.values['f']).toBe(100);
  });
});
