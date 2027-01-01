import {
  LAB_MARKER_PRESETS,
  type LabMarkerResponse,
  type LabResultResponse,
} from '@workspace/shared';
import {
  buildLabMarkers,
  buildLabPickerOptions,
  labRangeForUnit,
  labMarkerHistory,
  effectiveLabRange,
  formatLabRange,
  formatLabValue,
  labHistoryPoints,
  labResultsByDate,
  matchesLabFastingFilter,
  labMarkerQueryFromId,
  labPresetDefaults,
  labPresetName,
  labResultStatus,
  labResultText,
  labSexFromGender,
  parseLabValue,
  parseRangeBound,
  sameLabUnit,
} from '../../src/utils/labResults';
import i18n, { initializeI18n } from '../../src/localization/i18n';

const result = (overrides: Partial<LabResultResponse>): LabResultResponse => ({
  id: 'r1',
  user_id: 'u1',
  marker_key: 'hba1c',
  custom_marker_id: null,
  entry_date: '2026-09-12',
  value_numeric: 5.1,
  value_text: null,
  unit: '%',
  ref_range_low: null,
  ref_range_high: null,
  lab_name: null,
  notes: null,
  source: 'manual',
  created_at: '2026-09-12T10:00:00.000Z',
  updated_at: '2026-09-12T10:00:00.000Z',
  ...overrides,
});

const custom = (overrides: Partial<LabMarkerResponse>): LabMarkerResponse => ({
  id: 'm1',
  user_id: 'u1',
  name: 'ApoB',
  unit: 'mg/dL',
  ref_range_low: null,
  ref_range_high: 90,
  created_at: '2026-09-01T10:00:00.000Z',
  updated_at: '2026-09-01T10:00:00.000Z',
  ...overrides,
});

describe('parseLabValue', () => {
  it('reads digits of other scripts and the Arabic decimal separator', () => {
    // Arabic-Indic 5٫4, Persian ۱۲۰, Devanagari ९८, full-width ５.５
    expect(parseLabValue('\u0665\u066B\u0664')).toBe(5.4);
    expect(parseLabValue('\u06F1\u06F2\u06F0')).toBe(120);
    expect(parseLabValue('\u096F\u096E')).toBe(98);
    expect(parseLabValue('\uFF15.\uFF15')).toBe(5.5);
  });

  it('parses numbers and decimal commas', () => {
    expect(parseLabValue('5.4')).toBe(5.4);
    expect(parseLabValue(' 5,4 ')).toBe(5.4);
    expect(parseLabValue('0')).toBe(0);
  });
  it('accepts a negative value, with a hyphen or a minus sign', () => {
    expect(parseLabValue('-1.5')).toBe(-1.5);
    expect(parseLabValue('-2,5')).toBe(-2.5);
    expect(parseLabValue('\u22122')).toBe(-2);
  });
  it('rejects empty and non-numeric input', () => {
    expect(parseLabValue('')).toBeNull();
    expect(parseLabValue('abc')).toBeNull();
    expect(parseLabValue('-')).toBeNull();
  });
  it('lets a range bound be negative too', () => {
    expect(parseRangeBound('-2')).toEqual({ ok: true, value: -2 });
  });
});

describe('parseRangeBound', () => {
  it('treats empty as no bound and junk as invalid', () => {
    expect(parseRangeBound('')).toEqual({ ok: true, value: null });
    expect(parseRangeBound('5.6')).toEqual({ ok: true, value: 5.6 });
    expect(parseRangeBound('x')).toEqual({ ok: false });
  });
});

describe('labResultStatus', () => {
  const fallback = {
    ref_range_unit: '%',
    ref_range_low: 4,
    ref_range_high: 5.6,
  };

  it('judges a result by the range saved with it', () => {
    const own = { ref_range_low: 4.8, ref_range_high: 5.2 };
    expect(
      labResultStatus(result({ ...own, value_numeric: 5.4 }), fallback)
    ).toBe('high');
    expect(
      labResultStatus(result({ ...own, value_numeric: 4.5 }), fallback)
    ).toBe('low');
    expect(
      labResultStatus(result({ ...own, value_numeric: 5 }), fallback)
    ).toBe('in_range');
  });

  it('falls back to the marker range when the result has none', () => {
    expect(labResultStatus(result({ value_numeric: 5.4 }), fallback)).toBe(
      'in_range'
    );
    expect(labResultStatus(result({ value_numeric: 6.1 }), fallback)).toBe(
      'high'
    );
  });

  it('treats a one-sided result range as its own range', () => {
    const oneSided = result({ ref_range_high: 5, value_numeric: 5.4 });
    expect(labResultStatus(oneSided, fallback)).toBe('high');
  });

  it('is unknown for a text-only result or when nothing gives a range', () => {
    expect(
      labResultStatus(
        result({ value_numeric: null, value_text: 'Trace' }),
        fallback
      )
    ).toBe('unknown');
    expect(
      labResultStatus(result({ value_numeric: 5 }), {
        ref_range_low: null,
        ref_range_high: null,
      })
    ).toBe('unknown');
  });
});

describe('effectiveLabRange', () => {
  const marker = { ref_range_unit: '%', ref_range_low: 4, ref_range_high: 5.6 };

  it("uses the result's own range when it has a bound", () => {
    expect(
      effectiveLabRange({ ref_range_low: null, ref_range_high: 6 }, marker)
    ).toEqual({ low: null, high: 6 });
  });

  it("falls back to the marker's range when the result has none", () => {
    const none = { unit: '%', ref_range_low: null, ref_range_high: null };
    expect(effectiveLabRange(none, marker)).toEqual({ low: 4, high: 5.6 });
    expect(effectiveLabRange(null, marker)).toEqual({ low: 4, high: 5.6 });
  });
});

describe('formatting', () => {
  it('formats ranges and values', () => {
    expect(formatLabRange(4, 5.6, '%')).toBe('4 - 5.6 %');
    expect(formatLabRange(null, 200, 'mg/dL')).toBe('≤ 200 mg/dL');
    expect(formatLabRange(40, null, 'mg/dL')).toBe('≥ 40 mg/dL');
    expect(formatLabRange(null, null, '%')).toBeNull();
    expect(formatLabValue(5.4, '%')).toBe('5.4 %');
    expect(formatLabValue(7, '')).toBe('7');
  });

  it('keeps a value like 5.6 free of a decimal tail', () => {
    expect(formatLabValue(5.6, '%')).toBe('5.6 %');
    expect(formatLabValue(0.1 + 0.2, '')).toBe('0.30000000000000004');
    expect(formatLabValue(1234.5, 'mg/dL')).toBe('1,234.5 mg/dL');
    expect(formatLabValue(1e21, '')).toBe('1,000,000,000,000,000,000,000');
  });

  it('does not round small values to zero', () => {
    expect(formatLabValue(0.0000004, 'mg/L')).toBe('0.0000004 mg/L');
    expect(formatLabRange(null, 0.0000004, 'mg/L')).toBe('≤ 0.0000004 mg/L');
  });

  it('uses the app locale decimal separator', async () => {
    await initializeI18n('en');
    await i18n.changeLanguage('pl');
    try {
      expect(formatLabRange(4, 5.6, '%')).toBe('4 - 5,6 %');
      expect(formatLabRange(null, 0.45, 'mg/dL')).toBe('≤ 0,45 mg/dL');
      expect(formatLabValue(5.4, '%')).toBe('5,4 %');
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('shows a number with its unit, else the text', () => {
    expect(labResultText(result({ value_numeric: 5.1, unit: '%' }))).toBe(
      '5.1 %'
    );
    expect(
      labResultText(result({ value_numeric: null, value_text: 'Negative' }))
    ).toBe('Negative');
  });
});

describe('sameLabUnit', () => {
  it('accepts known uppercase spellings, spaces and the micro sign', () => {
    expect(sameLabUnit('MG/DL ', 'mg/dL')).toBe(true);
    expect(sameLabUnit('µg/dL', 'ug/dL')).toBe(true);
  });

  const presetUnits = [...new Set(LAB_MARKER_PRESETS.map(({ unit }) => unit))];
  it.each(presetUnits)('recognizes legacy report casing for %s', (unit) => {
    const ascii = unit.replaceAll('µ', 'u');
    expect(sameLabUnit(unit, unit.toLowerCase())).toBe(true);
    expect(sameLabUnit(unit, ascii.toLowerCase())).toBe(true);
    // An uppercase M can change milli to mega. Never infer that scale.
    const acceptsUppercase = unit !== 'mIU/L' && unit !== 'mIU/mL';
    expect(sameLabUnit(unit, unit.toUpperCase())).toBe(acceptsUppercase);
    expect(sameLabUnit(unit, ascii.toUpperCase())).toBe(acceptsUppercase);
  });

  it('treats spellings of the same unit as equal', () => {
    expect(sameLabUnit('fl', 'fL')).toBe(true);
    expect(sameLabUnit('mL', 'ML')).toBe(false);
    expect(sameLabUnit('uIU/mL', 'mIU/L')).toBe(true);
    expect(sameLabUnit('K/uL', 'x10E3/uL')).toBe(true);
  });

  it.each([
    ['mIU/L', 'MIU/L'],
    ['mIU/mL', 'MIU/mL'],
    ['mIU/mL', 'MIU/ML'],
    ['miu/l', 'MIU/L'],
    ['M/UL', 'm/ul'],
    ['mg/L', 'Mg/L'],
    ['M/uL', 'm/uL'],
    ['M/UL', 'm/UL'],
    ['NG/DL', 'ng/mL'],
    ['PG/ML', 'ng/mL'],
    ['10^3/UL', '10^6/uL'],
    ['10^3/UL', '103/UL'],
    ['ml', 'ML'],
    ['10³/µL', '10⁶/µL'],
    ['102/uL', '10²/µL'],
    ['103/uL', '10³/µL'],
    ['IU/L', 'IU/mL'],
  ])('keeps %s separate from %s', (a, b) => {
    expect(sameLabUnit(a, b)).toBe(false);
    expect(sameLabUnit(b, a)).toBe(false);
  });

  it.each([
    ['iu/l', 'IU/L'],
    ['u/l', 'IU/L'],
    ['uiu/ml', 'mIU/L'],
    ['UIU/ML', 'uIU/mL'],
    ['meq/l', 'mEq/L'],
    ['MMOL/L', 'mmol/L'],
    ['G/DL', 'g/dL'],
    ['NG/ML', 'ng/mL'],
    ['NG/DL', 'ng/dL'],
    ['PG/ML', 'pg/mL'],
    ['MCG/DL', 'µg/dL'],
    ['UG/DL', 'µg/dL'],
    ['UG/L', 'ng/mL'],
    ['FL', 'fL'],
    ['k/ul', '10³/µL'],
    ['K/UL', '10³/µL'],
    ['Thousand/uL', '10³/µL'],
    ['THOUSAND/UL', '10³/µL'],
    ['X10E3/UL', '10³/µL'],
    ['10E3/UL', '10³/µL'],
    ['X10^3/UL', '10³/µL'],
    ['10^3/UL', '10³/µL'],
    ['M/UL', '10⁶/µL'],
    ['Million/uL', '10⁶/µL'],
    ['MILLION/UL', '10⁶/µL'],
    ['X10E6/UL', '10⁶/µL'],
    ['10E6/UL', '10⁶/µL'],
    ['X10^6/UL', '10⁶/µL'],
    ['10^6/UL', '10⁶/µL'],
    ['mg/dl', 'mg/dL'],
    ['ng/mL', 'μg/L'],
    [' M / µL ', 'x10E6/uL'],
    ['10²/µL', '10^2/uL'],
    ['10³/μL', '10^3/uL'],
    ['mL/min/1.73m²', 'mL/min/1.73m2'],
    ['mL/min/1.73m²', 'ml/min/1.73m^2'],
    ['ML/MIN/1.73', 'mL/min/1.73m²'],
    ['ML/MIN/1.73M2', 'mL/min/1.73m²'],
    ['ML/MIN/1.73M^2', 'mL/min/1.73m²'],
  ])('accepts equivalent spellings %s and %s', (a, b) => {
    expect(sameLabUnit(a, b)).toBe(true);
    expect(sameLabUnit(b, a)).toBe(true);
  });

  it('keeps different units apart', () => {
    expect(sameLabUnit('mmol/L', 'mg/dL')).toBe(false);
  });
});

describe('sameLabUnit and mEq/L', () => {
  it('treats mEq/L as mmol/L for a monovalent ion only', () => {
    expect(sameLabUnit('mEq/L', 'mmol/L', 'sodium')).toBe(true);
    expect(sameLabUnit('MEQ/L', 'mmol/L', 'bicarbonate')).toBe(true);
  });

  it('keeps mEq/L and mmol/L apart for anything else', () => {
    // 1 mmol of calcium or magnesium is 2 mEq.
    expect(sameLabUnit('mEq/L', 'mmol/L', 'calcium')).toBe(false);
    expect(sameLabUnit('mEq/L', 'mmol/L', null)).toBe(false);
    expect(sameLabUnit('mEq/L', 'mmol/L')).toBe(false);
  });

  it('applies a marker range to an mEq/L result only for a monovalent ion', () => {
    const noRange = { ref_range_low: null, ref_range_high: null };
    const range = (markerKey: string) => ({
      ref_range_low: 1,
      ref_range_high: 5,
      ref_range_unit: 'mmol/L',
      markerKey,
    });
    expect(
      effectiveLabRange({ ...noRange, unit: 'mEq/L' }, range('sodium'))
    ).toEqual({ low: 1, high: 5 });
    expect(
      effectiveLabRange({ ...noRange, unit: 'mEq/L' }, range('calcium'))
    ).toEqual({ low: null, high: null });
  });
});

describe('labHistoryPoints', () => {
  it.each([
    ['uiu/ml', 'mIU/L'],
    ['MG/L', 'mg/L'],
    ['Thousand/uL', '10³/µL'],
    ['X10E6/UL', '10⁶/µL'],
  ])(
    'keeps %s in history and applies matching %s preset bounds',
    (unit, canonical) => {
      const older = result({
        unit,
        ref_range_low: null,
        ref_range_high: null,
      });
      expect(
        labHistoryPoints([result({ unit: canonical }), older])
      ).toHaveLength(2);
      expect(
        effectiveLabRange(older, {
          ref_range_unit: canonical,
          ref_range_low: 1,
          ref_range_high: 4,
        })
      ).toEqual({ low: 1, high: 4 });
    }
  );

  it('sorts oldest first and drops text-only results', () => {
    const points = labHistoryPoints([
      result({ id: 'a', entry_date: '2026-09-12', value_numeric: 6.1 }),
      result({ id: 'b', entry_date: '2026-03-01', value_numeric: 5.1 }),
      result({
        id: 'c',
        entry_date: '2026-05-01',
        value_numeric: null,
        value_text: 'Trace',
      }),
    ]);
    expect(points).toEqual([
      { day: '2026-03-01', value: 5.1, fasting: null },
      { day: '2026-09-12', value: 6.1, fasting: null },
    ]);
  });

  it('carries each result’s fasting flag', () => {
    const points = labHistoryPoints([
      result({ id: 'a', entry_date: '2026-09-12', fasting: true }),
      result({ id: 'b', entry_date: '2026-03-01', fasting: false }),
    ]);
    expect(points.map((p) => p.fasting)).toEqual([false, true]);
  });

  it('keeps same-day results in the order they were entered', () => {
    // The API returns the newest first.
    const points = labHistoryPoints([
      result({
        id: 'later',
        entry_date: '2026-09-12',
        value_numeric: 7,
        created_at: '2026-09-12T15:00:00.000Z',
      }),
      result({
        id: 'earlier',
        entry_date: '2026-09-12',
        value_numeric: 5,
        created_at: '2026-09-12T09:00:00.000Z',
      }),
    ]);
    expect(points.map((p) => p.value)).toEqual([5, 7]);
  });

  it('plots only results in the given unit', () => {
    const points = labHistoryPoints(
      [
        result({
          id: 'a',
          entry_date: '2026-09-12',
          value_numeric: 100,
          unit: 'mg/dL',
        }),
        result({
          id: 'b',
          entry_date: '2026-06-01',
          value_numeric: 2.6,
          unit: 'mmol/L',
        }),
        result({
          id: 'c',
          entry_date: '2026-03-01',
          value_numeric: 110,
          unit: 'MG/DL',
        }),
      ],
      'mg/dL'
    );
    expect(points.map((p) => p.value)).toEqual([110, 100]);
  });
});

describe('labHistoryPoints with missing or incompatible units', () => {
  const history = [
    result({ unit: '', value_numeric: 90 }),
    result({ unit: '  ', value_numeric: 91, ref_range_low: 60 }),
    result({ unit: 'mg/dL', value_numeric: 100 }),
    result({ unit: 'mmol/L', value_numeric: 5 }),
  ];

  it('never infers a missing unit from a matching marker or a saved interval', () => {
    expect(
      labHistoryPoints(history, 'mg/dL', 'mg/dL').map((p) => p.value)
    ).toEqual([100]);
    expect(labHistoryPoints(history, '')).toEqual([]);
    expect(labHistoryPoints(history.slice(0, 2))).toEqual([]);
    expect(labHistoryPoints(history).map((p) => p.value)).toEqual([100]);
  });

  it('does not mix case-sensitive prefixes on a chart', () => {
    expect(
      labHistoryPoints(
        [
          result({ unit: 'MIU/L', value_numeric: 1 }),
          result({ unit: 'µIU/mL', value_numeric: 2 }),
        ],
        'mIU/L'
      ).map((p) => p.value)
    ).toEqual([2]);
  });
});

describe('effectiveLabRange with units', () => {
  const marker = {
    ref_range_low: 0,
    ref_range_high: 100,
    ref_range_unit: 'mg/dL',
  };
  const noRange = { ref_range_low: null, ref_range_high: null };

  it('requires two known units for a fallback but preserves a printed range', () => {
    expect(effectiveLabRange({ ...noRange, unit: ' ' }, marker)).toEqual({
      low: null,
      high: null,
    });
    expect(
      effectiveLabRange(
        { ...noRange, unit: 'mg/dL' },
        { ...marker, ref_range_unit: '' }
      )
    ).toEqual({ low: null, high: null });
    expect(
      effectiveLabRange({ ...noRange, unit: '', ref_range_high: 4 }, marker)
    ).toEqual({ low: null, high: 4 });
  });

  it('applies the marker range to a result in the same unit', () => {
    expect(effectiveLabRange({ ...noRange, unit: 'MG/DL' }, marker)).toEqual({
      low: 0,
      high: 100,
    });
  });

  it('gives no range to a result in another unit', () => {
    expect(effectiveLabRange({ ...noRange, unit: 'mmol/L' }, marker)).toEqual({
      low: null,
      high: null,
    });
    expect(
      labResultStatus(
        { value_numeric: 150, unit: 'mmol/L', ...noRange },
        marker
      )
    ).toBe('unknown');
  });

  it("still uses a result's own range whatever its unit", () => {
    expect(
      effectiveLabRange(
        { ref_range_low: 1, ref_range_high: 3, unit: 'mmol/L' },
        marker
      )
    ).toEqual({ low: 1, high: 3 });
  });
});

describe('labRangeForUnit', () => {
  const bounds = { unit: 'mg/dL', low: '2', high: '100' };

  it('hides both bounds on a new scale and preserves equivalent spellings', () => {
    expect(labRangeForUnit(bounds, 'mmol/L')).toEqual({
      unit: 'mmol/L',
      low: '',
      high: '',
    });
    expect(labRangeForUnit(bounds, 'MG/DL')).toEqual(bounds);
    expect(labRangeForUnit({ ...bounds, unit: '' }, 'mg/dL')).toEqual(bounds);
  });
});

describe('labMarkerHistory', () => {
  const ph = custom({
    name: 'pH',
    unit: '',
    ref_range_low: 6,
    ref_range_high: 8,
  });
  const newest = result({
    marker_key: null,
    custom_marker_id: ph.id,
    unit: '',
    fasting: true,
    value_numeric: 7,
  });
  const older = {
    ...newest,
    id: 'r2',
    entry_date: '2026-09-01',
    fasting: false,
    value_numeric: 6.5,
  };

  it('plots a unitless custom marker together and uses its range only for rows without bounds', () => {
    const [marker] = buildLabMarkers([ph], [newest]);
    const history = labMarkerHistory([newest, older], marker, 'all');
    expect(history.points.map((p) => p.value)).toEqual([6.5, 7]);
    expect(history.range).toEqual({ low: 6, high: 8 });
    expect(history.notPlotted).toBe(0);
    expect(labResultStatus(newest, history.fallback)).toBe('in_range');
    expect(
      effectiveLabRange({ ...older, ref_range_high: 7.5 }, history.fallback)
    ).toEqual({ low: null, high: 7.5 });
    expect(
      effectiveLabRange(
        { ...older, custom_marker_id: 'other' },
        history.fallback
      )
    ).toEqual({ low: null, high: null });
  });

  it.each([true, false, undefined])(
    'checks all results before applying the marker range in a summary (has_unit_history: %s)',
    (known) => {
      const [marker] = buildLabMarkers(
        [ph],
        [{ ...newest, has_unit_history: known }]
      );
      expect(labResultStatus(newest, marker!)).toBe(
        known === false ? 'in_range' : 'unknown'
      );
      const history = labMarkerHistory([newest], marker, 'all');
      expect(history.points).toHaveLength(known === true ? 0 : 1);
    }
  );

  it.each(['marker', 'filtered', 'earlier'])(
    'excludes blank units when a unit is known from the %s data',
    (source) => {
      const [marker] = buildLabMarkers(
        [{ ...ph, unit: source === 'marker' ? 'mg/dL' : '' }],
        [
          {
            ...newest,
            latest_numeric_unit: source === 'earlier' ? 'mg/dL' : null,
          },
        ]
      );
      const history = labMarkerHistory(
        [newest, { ...older, unit: source === 'filtered' ? 'mg/dL' : '' }],
        marker,
        'fasting'
      );
      expect(history.points).toEqual([]);
      expect(history.notPlotted).toBe(1);
      expect(effectiveLabRange(newest, history.fallback)).toEqual({
        low: null,
        high: null,
      });
    }
  );
});

describe('labMarkerQueryFromId', () => {
  it('reads built-in and custom marker ids', () => {
    expect(labMarkerQueryFromId('builtin:hba1c')).toEqual({
      markerKey: 'hba1c',
    });
    expect(labMarkerQueryFromId('custom:abc-1')).toEqual({ markerId: 'abc-1' });
    expect(labMarkerQueryFromId('nope')).toBeNull();
  });
});

describe('buildLabMarkers', () => {
  const labels = { hba1c: 'Glukoza HbA1c' };

  it('lists built-in markers that have a result and every custom marker', () => {
    const markers = buildLabMarkers(
      [custom({ id: 'm1', name: 'ApoB' }), custom({ id: 'm2', name: 'Zinc' })],
      [
        result({ id: 'r1', marker_key: 'hba1c', entry_date: '2026-09-12' }),
        result({
          id: 'r2',
          marker_key: null,
          custom_marker_id: 'm1',
          entry_date: '2026-10-01',
          unit: 'mg/dL',
          value_numeric: 80,
        }),
      ],
      labels
    );

    expect(markers.map((m) => m.id)).toEqual([
      'custom:m1', // newest result
      'builtin:hba1c',
      'custom:m2', // no results yet
    ]);
  });

  it('names built-in markers from the localized labels and custom ones as typed', () => {
    const [builtin, customRow] = buildLabMarkers(
      [custom({ id: 'm1', name: 'My marker' })],
      [result({ marker_key: 'hba1c', entry_date: '2026-10-01' })],
      labels
    );
    expect(builtin?.name).toBe('Glukoza HbA1c');
    expect(customRow?.name).toBe('My marker');
  });

  it('falls back to the English preset name without a label', () => {
    const [builtin] = buildLabMarkers([], [result({ marker_key: 'hba1c' })]);
    expect(builtin?.name).toBe('HbA1c');
  });

  it('takes the unit from the latest result and the range from the preset', () => {
    const [builtin] = buildLabMarkers(
      [],
      [result({ marker_key: 'hba1c', unit: 'mmol/mol' })]
    );
    expect(builtin?.unit).toBe('mmol/mol');
    expect(builtin?.ref_range_low).toBe(4);
    expect(builtin?.ref_range_high).toBe(5.6);
  });

  it('uses the sex-specific preset range when the sex is known', () => {
    const [male] = buildLabMarkers(
      [],
      [result({ marker_key: 'hemoglobin', unit: 'g/dL' })],
      {},
      'male'
    );
    const [female] = buildLabMarkers(
      [],
      [result({ marker_key: 'hemoglobin', unit: 'g/dL' })],
      {},
      'female'
    );
    expect(male?.ref_range_low).toBe(13.5);
    expect(female?.ref_range_low).toBe(12);
  });

  it('ignores a result for a key this build does not know', () => {
    expect(
      buildLabMarkers([], [result({ marker_key: 'not_a_marker' })])
    ).toEqual([]);
  });
});

describe('buildLabPickerOptions', () => {
  const markers = buildLabMarkers([custom({ id: 'm1', name: 'ApoB' })], [], {});

  it('lists the user markers first, then the presets', () => {
    const options = buildLabPickerOptions(markers, '');
    expect(options[0]).toMatchObject({ kind: 'custom' });
    expect(options.slice(1).every((o) => o.kind === 'preset')).toBe(true);
  });

  it('searches the localized name, the English name and aliases', () => {
    const labels = { hba1c: 'Glukoza HbA1c T:result' };
    const names = (query: string) =>
      buildLabPickerOptions(markers, query, labels)
        .filter((o) => o.kind === 'preset')
        .map((o) => (o.kind === 'preset' ? o.preset.key : ''));
    expect(names('T:result')).toContain('hba1c');
    expect(names('hemoglobin a1c')).toContain('hba1c');
    expect(names('a1c')).toContain('hba1c');
    expect(names('definitely not a marker')).toEqual([]);
  });

  it('sorts presets by their localized name', () => {
    const labels = { hba1c: 'AAA first', ldl: 'ZZZ last' };
    const keys = buildLabPickerOptions([], '', labels).map((o) =>
      o.kind === 'preset' ? o.preset.key : ''
    );
    expect(keys[0]).toBe('hba1c');
    expect(keys[keys.length - 1]).toBe('ldl');
  });

  it('puts an exact match first, ahead of the user markers that contain it', () => {
    const many = buildLabMarkers(
      Array.from({ length: 40 }, (_, i) =>
        custom({ id: `m${i}`, name: `Ferritin lab ${i + 1}` })
      ),
      [],
      {}
    );
    const [first, second] = buildLabPickerOptions(many, 'ferritin');
    expect(first).toMatchObject({
      kind: 'preset',
      preset: { key: 'ferritin' },
    });
    expect(second).toMatchObject({ kind: 'custom' });
  });
});

describe('labPresetName', () => {
  it('prefers the label and falls back to the English name', () => {
    const preset = buildLabPickerOptions([], 'hba1c').find(
      (o) => o.kind === 'preset'
    );
    if (preset?.kind !== 'preset') throw new Error('preset missing');
    expect(labPresetName(preset.preset, { hba1c: 'T:label' })).toBe('T:label');
    expect(labPresetName(preset.preset, {})).toBe('HbA1c');
  });
});

describe('sex-aware presets', () => {
  const hemoglobin = () => {
    const found = buildLabPickerOptions([], 'hemoglobin').find(
      (o) => o.kind === 'preset' && o.preset.key === 'hemoglobin'
    );
    if (found?.kind !== 'preset') throw new Error('preset missing');
    return found.preset;
  };

  it('uses the profile sex for the prefilled range', () => {
    expect(labPresetDefaults(hemoglobin(), 'male').ref_range_low).toBe(13.5);
    expect(labPresetDefaults(hemoglobin(), 'female').ref_range_low).toBe(12);
  });

  it('falls back to the neutral default with no known sex', () => {
    expect(labPresetDefaults(hemoglobin(), null)).toMatchObject({
      ref_range_low: 12,
      ref_range_high: 17.5,
    });
  });

  it('only recognises male and female profile genders', () => {
    expect(labSexFromGender('male')).toBe('male');
    expect(labSexFromGender('female')).toBe('female');
    expect(labSexFromGender('other')).toBeNull();
    expect(labSexFromGender(undefined)).toBeNull();
  });
});

describe('labResultsByDate', () => {
  it('groups results by test day, newest day first', () => {
    const days = labResultsByDate([
      result({ id: 'a', entry_date: '2026-03-01' }),
      result({ id: 'b', entry_date: '2026-09-12' }),
      result({ id: 'c', entry_date: '2026-03-01', marker_key: 'ldl' }),
    ]);
    expect(days.map((d) => d.date)).toEqual(['2026-09-12', '2026-03-01']);
    expect(days[1].results.map((r) => r.id)).toEqual(['a', 'c']);
  });
});

describe('matchesLabFastingFilter', () => {
  it('shows not-recorded results only under all', () => {
    const fasting = result({ fasting: true });
    const notFasting = result({ fasting: false });
    const unknown = result();
    expect(
      [fasting, notFasting, unknown].map((r) =>
        matchesLabFastingFilter(r, 'all')
      )
    ).toEqual([true, true, true]);
    expect(
      [fasting, notFasting, unknown].map((r) =>
        matchesLabFastingFilter(r, 'fasting')
      )
    ).toEqual([true, false, false]);
    expect(
      [fasting, notFasting, unknown].map((r) =>
        matchesLabFastingFilter(r, 'not_fasting')
      )
    ).toEqual([false, true, false]);
  });
});
