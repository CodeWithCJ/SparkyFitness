import {
  adaptiveTdeeRangeQuerySchema,
  buildExpenditureChartPoints,
  expenditureDisplayState,
  expenditureLimit,
  expenditureSampleDays,
  widenToMinSpan,
  hasNoMeasuredExpenditure,
  isMeasuredExpenditure,
  resolveExpenditureGranularity,
  type AdaptiveTdeeRangeRow,
} from '@workspace/shared';

function row(
  overrides: Partial<AdaptiveTdeeRangeRow> = {}
): AdaptiveTdeeRangeRow {
  return {
    date: '2026-12-01',
    tdee: 2500,
    confidence: 'HIGH',
    isFallback: false,
    daysOfData: 40,
    estimateStatus: 'adaptive',
    avgIntake: 2300,
    ...overrides,
  };
}

describe('sampling', () => {
  it('answers every day up to 186 days and a week apart beyond', () => {
    expect(resolveExpenditureGranularity('2026-01-01', '2026-07-05')).toBe(
      'daily'
    );
    // 2026-01-01 .. 2026-07-05 is 186 days; one more day tips it over.
    expect(resolveExpenditureGranularity('2026-01-01', '2026-07-06')).toBe(
      'weekly'
    );
    // Asking for daily over a long range does not skip the budget `auto` applies.
    expect(
      resolveExpenditureGranularity('2026-01-01', '2026-12-31', 'daily')
    ).toBe('weekly');
    expect(
      resolveExpenditureGranularity('2026-01-01', '2026-03-01', 'daily')
    ).toBe('daily');
    expect(
      expenditureSampleDays('2021-01-01', '2026-12-31', 'daily').length
    ).toBeLessThan(400);
    expect(
      resolveExpenditureGranularity('2026-12-01', '2026-12-02', 'weekly')
    ).toBe('weekly');
  });

  it('lists each day oldest first for a daily range', () => {
    expect(expenditureSampleDays('2026-12-01', '2026-12-04')).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
  });

  it('steps a weekly range back from the end day so the newest point is the end', () => {
    const days = expenditureSampleDays('2026-11-01', '2026-12-10', 'weekly');
    expect(days[days.length - 1]).toBe('2026-12-10');
    expect(days).toEqual([
      '2026-11-05',
      '2026-11-12',
      '2026-11-19',
      '2026-11-26',
      '2026-12-03',
      '2026-12-10',
    ]);
  });

  it('gives five years about 261 weekly points', () => {
    const days = expenditureSampleDays('2021-12-02', '2026-12-01');
    expect(days.length).toBeGreaterThan(255);
    expect(days.length).toBeLessThan(266);
  });

  it('is one point for a one-day range', () => {
    expect(expenditureSampleDays('2026-12-01', '2026-12-01')).toEqual([
      '2026-12-01',
    ]);
    expect(expenditureSampleDays('2026-12-01', '2026-12-01', 'weekly')).toEqual(
      ['2026-12-01']
    );
  });
});

describe('what counts as measured', () => {
  it('treats only a fallback as not measured', () => {
    expect(expenditureDisplayState(row())).toBe('measured');
    expect(expenditureDisplayState(row({ estimateStatus: 'learning' }))).toBe(
      'learning'
    );
    expect(expenditureDisplayState(row({ estimateStatus: 'held' }))).toBe(
      'held'
    );
    expect(expenditureDisplayState(row({ estimateStatus: 'fading' }))).toBe(
      'fading'
    );
    expect(expenditureDisplayState(row({ estimateStatus: 'fallback' }))).toBe(
      'fallback'
    );
    expect(
      expenditureDisplayState(
        row({ isFallback: true, estimateStatus: 'adaptive' })
      )
    ).toBe('fallback');
    expect(expenditureDisplayState(row({ estimateStatus: undefined }))).toBe(
      'measured'
    );
    expect(isMeasuredExpenditure(row({ isFallback: true }))).toBe(false);
    expect(isMeasuredExpenditure(row({ estimateStatus: 'fading' }))).toBe(true);
  });

  it('never puts a formula baseline on the measured line', () => {
    const points = buildExpenditureChartPoints([
      row({ date: '2026-12-01', tdee: 2400 }),
      row({
        date: '2026-12-02',
        tdee: 2200,
        isFallback: true,
        estimateStatus: 'fallback',
        avgIntake: 2300,
      }),
      row({
        date: '2026-12-03',
        tdee: 2450,
        estimateStatus: 'learning',
        wasClamped: true,
      }),
    ]);
    expect(points[0]).toMatchObject({
      measured: 2400,
      fallback: null,
      state: 'measured',
      avgIntake: 2300,
    });
    expect(points[1]).toMatchObject({
      measured: null,
      fallback: 2200,
      state: 'fallback',
      avgIntake: null,
    });
    expect(points[2]).toMatchObject({
      measured: 2450,
      fallback: null,
      state: 'learning',
      wasClamped: true,
    });
  });

  it('drops an intake of zero or none', () => {
    const points = buildExpenditureChartPoints([
      row({ avgIntake: 0 }),
      row({ avgIntake: undefined }),
    ]);
    expect(points.map((p) => p.avgIntake)).toEqual([null, null]);
  });

  it('knows when there is nothing worth charting', () => {
    expect(hasNoMeasuredExpenditure([])).toBe(true);
    expect(
      hasNoMeasuredExpenditure([
        row({ isFallback: true }),
        row({ estimateStatus: 'fallback' }),
      ])
    ).toBe(true);
    expect(hasNoMeasuredExpenditure([row({ isFallback: true }), row()])).toBe(
      false
    );
  });
});

describe('adaptiveTdeeRangeQuerySchema', () => {
  it('defaults the granularity to auto and refuses a bad range', () => {
    const ok = adaptiveTdeeRangeQuerySchema.safeParse({
      startDate: '2026-11-01',
      endDate: '2026-12-01',
    });
    expect(ok.success && ok.data.granularity).toBe('auto');
    expect(
      adaptiveTdeeRangeQuerySchema.safeParse({
        startDate: '2026-12-01',
        endDate: '2026-11-01',
      }).success
    ).toBe(false);
    expect(
      adaptiveTdeeRangeQuerySchema.safeParse({
        startDate: '2026-02-30',
        endDate: '2026-03-01',
      }).success
    ).toBe(false);
    expect(
      adaptiveTdeeRangeQuerySchema.safeParse({
        startDate: '2019-01-01',
        endDate: '2026-12-01',
      }).success
    ).toBe(false);
    expect(
      adaptiveTdeeRangeQuerySchema.safeParse({
        startDate: '2026-11-01',
        endDate: '2026-12-01',
        granularity: 'hourly',
      }).success
    ).toBe(false);
  });
});

describe('axis span and the limit', () => {
  it('widens a nearly flat range evenly and leaves a wide one alone', () => {
    expect(widenToMinSpan(2504, 2506, 200)).toEqual([2405, 2605]);
    expect(widenToMinSpan(2000, 2600, 200)).toEqual([2000, 2600]);
  });

  it('says which side the logs point when a day is held at the limit', () => {
    const base = { isFallback: false, clampMin: 1506, clampMax: 2506 };
    expect(expenditureLimit({ ...base, wasClamped: true, rawTdee: 2700 })).toBe(
      'above'
    );
    expect(expenditureLimit({ ...base, wasClamped: true, rawTdee: 1200 })).toBe(
      'below'
    );
    expect(expenditureLimit({ isFallback: false, wasClamped: true })).toBe(
      'unknown'
    );
    expect(
      expenditureLimit({ ...base, wasClamped: false, rawTdee: 2700 })
    ).toBeNull();
    expect(
      expenditureLimit({ ...base, isFallback: true, wasClamped: true })
    ).toBeNull();
  });
});
