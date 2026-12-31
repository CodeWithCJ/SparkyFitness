import {
  findLabMarkerPreset,
  type LabReportScanResult,
} from '@workspace/shared';
import {
  labImportBody,
  labImportEditFromForm,
  labImportMarkerSource,
  labImportSearchStart,
  labMarkerAliasLookups,
  planLabImport,
  previewLabImportRow,
} from '../../src/utils/labReportImport';
import {
  buildLabMarkers,
  withLabMarkerNames,
} from '../../src/utils/labResults';

const scanned = (
  overrides: Partial<LabReportScanResult>
): LabReportScanResult => ({
  name: 'LDL',
  value: 130,
  unit: 'mg/dL',
  ref_low: null,
  ref_high: 99,
  marker_key: 'ldl',
  ...overrides,
});

const latest = (overrides: Record<string, unknown>) => ({
  id: 'r1',
  user_id: 'u1',
  marker_key: null,
  custom_marker_id: null,
  entry_date: '2026-03-01',
  value_numeric: 100,
  value_text: null,
  unit: 'mg/dL',
  ref_range_low: null,
  ref_range_high: null,
  lab_name: null,
  notes: null,
  source: 'manual' as const,
  created_at: '2026-03-01T10:00:00.000Z',
  updated_at: '2026-03-01T10:00:00.000Z',
  ...overrides,
});

const custom = (name: string, id = 'm1') => ({
  id,
  user_id: 'u1',
  name,
  unit: 'mg/dL',
  ref_range_low: null,
  ref_range_high: 90,
  created_at: '2026-03-01T10:00:00.000Z',
  updated_at: '2026-03-01T10:00:00.000Z',
});

describe('planLabImport', () => {
  const noMarkers = buildLabMarkers([], []);

  it('matches a recognised name to its built-in marker', () => {
    const [row] = planLabImport([scanned({})], noMarkers, {}, null);
    expect(row?.target).toMatchObject({ kind: 'builtin' });
    expect(row?.title).toBe('LDL Cholesterol');
    expect(row?.blocked).toBeNull();
  });

  it('titles a built-in marker from the localized labels', () => {
    const [row] = planLabImport(
      [scanned({})],
      noMarkers,
      { ldl: 'LDL pl' },
      null
    );
    expect(row?.title).toBe('LDL pl');
  });

  it('keeps the unit and the range the report printed', () => {
    const [row] = planLabImport(
      [scanned({ unit: 'mg/dL', ref_low: 40, ref_high: 99 })],
      noMarkers,
      {},
      null
    );
    expect(row?.unit).toBe('mg/dL');
    expect(row?.range).toEqual({ low: 40, high: 99 });
    expect(row?.reportRange).toEqual({ low: 40, high: 99 });
  });

  it('takes the preset range for the profile sex when the report prints none', () => {
    const [male] = planLabImport(
      [
        scanned({
          name: 'Hemoglobin',
          marker_key: 'hemoglobin',
          unit: 'g/dL',
          ref_low: null,
          ref_high: null,
        }),
      ],
      noMarkers,
      {},
      'male'
    );
    expect(male?.reportRange).toBeNull();
    expect(male?.range.low).toBe(13.5);
  });

  it('gives no default range to a result printed in another unit', () => {
    const [row] = planLabImport(
      [scanned({ unit: 'mmol/L', ref_low: null, ref_high: null, value: 3.4 })],
      noMarkers,
      {},
      null
    );
    expect(row?.reportRange).toBeNull();
    expect(row?.range).toEqual({ low: null, high: null });
  });

  it('leaves a missing unit blank and only keeps ranges from the report', () => {
    const [row] = planLabImport(
      [scanned({ unit: null, ref_low: null, ref_high: null })],
      noMarkers,
      {},
      null
    );
    expect(row?.unit).toBe('');
    expect(row?.range).toEqual({ low: null, high: null });
    const [printed] = planLabImport(
      [scanned({ unit: ' ', ref_low: 1, ref_high: 5 })],
      noMarkers,
      {},
      null
    );
    expect(printed?.unit).toBe('');
    expect(printed?.range).toEqual({ low: 1, high: 5 });
  });

  it('matches an unrecognised name to one of the user markers, ignoring case', () => {
    const markers = buildLabMarkers([custom('ApoB')], []);
    const [row] = planLabImport(
      [scanned({ name: 'apob', marker_key: null, ref_high: 90 })],
      markers,
      {},
      null
    );
    expect(row?.target).toEqual({
      kind: 'custom',
      name: 'ApoB',
      existing: true,
    });
    expect(row?.title).toBe('ApoB');
  });

  it('makes a new marker of an unknown name', () => {
    const [row] = planLabImport(
      [scanned({ name: ' Lp(a) ', marker_key: null, unit: 'nmol/L' })],
      noMarkers,
      {},
      null
    );
    expect(row?.target).toEqual({
      kind: 'custom',
      name: 'Lp(a)',
      existing: false,
    });
    expect(row?.unit).toBe('nmol/L');
  });

  it('blocks a second result for the same marker in one report', () => {
    const rows = planLabImport(
      [scanned({}), scanned({ value: 128 })],
      noMarkers,
      {},
      null
    );
    expect(rows.map((r) => r.blocked)).toEqual([null, 'duplicate']);
  });

  it('flags a unit that differs from the earlier results, without blocking', () => {
    const markers = buildLabMarkers(
      [],
      [latest({ marker_key: 'ldl', unit: 'mg/dL' })]
    );
    const [row] = planLabImport(
      [scanned({ unit: 'mmol/L', value: 3.4 })],
      markers,
      {},
      null
    );
    expect(row?.warning).toBe('unit_differs');
    expect(row?.earlierUnit).toBe('mg/dL');
    expect(row?.blocked).toBeNull();
  });

  it('checks the last numeric unit of built-in and custom markers across blank units', () => {
    const history = { unit: '', latest_numeric_unit: 'mmol/L' };
    const markers = buildLabMarkers(
      [custom('ApoB')],
      [
        latest({ ...history, marker_key: 'ldl' }),
        latest({ ...history, custom_marker_id: 'm1' }),
      ]
    );
    const rows = planLabImport(
      [scanned({}), scanned({ name: 'ApoB', marker_key: null })],
      markers,
      {},
      null
    );
    for (const row of rows) {
      expect(row).toMatchObject({
        warning: 'unit_differs',
        earlierUnit: 'mmol/L',
        unit: 'mg/dL',
      });
    }
  });

  it('does not flag the same unit spelled differently', () => {
    const markers = buildLabMarkers(
      [],
      [latest({ marker_key: 'tsh', unit: 'mIU/L' })]
    );
    const [row] = planLabImport(
      [scanned({ name: 'TSH', marker_key: 'tsh', unit: 'uIU/mL' })],
      markers,
      {},
      null
    );
    expect(row?.warning).toBeNull();
  });

  it('does not flag sodium printed in mEq/L after results in mmol/L', () => {
    const markers = buildLabMarkers(
      [],
      [latest({ marker_key: 'sodium', unit: 'mmol/L' })]
    );
    const [row] = planLabImport(
      [
        scanned({
          name: 'Sodium',
          marker_key: 'sodium',
          unit: 'mEq/L',
          value: 140,
        }),
      ],
      markers,
      {},
      null
    );
    expect(row?.warning).toBeNull();
  });

  it('does not flag a marker with no earlier results', () => {
    const [row] = planLabImport(
      [scanned({ unit: 'mmol/L' })],
      noMarkers,
      {},
      null
    );
    expect(row?.warning).toBeNull();
  });
});

describe('labImportBody', () => {
  it('builds one report with each result keeping its unit and range', () => {
    const rows = planLabImport(
      [
        scanned({ ref_low: 40, ref_high: 99 }),
        scanned({
          name: 'Lp(a)',
          marker_key: null,
          unit: 'nmol/L',
          value: 50,
          ref_low: null,
          ref_high: 75,
        }),
      ],
      buildLabMarkers([], []),
      {},
      null
    );

    const body = labImportBody(rows, {
      labName: 'Quest',
      date: '2026-09-12',
      values: { '0': 97 },
    });

    expect(body).toEqual({
      lab_name: 'Quest',
      entry_date: '2026-09-12',
      results: [
        {
          marker_key: 'ldl',
          value_numeric: 97,
          unit: 'mg/dL',
          ref_range_low: 40,
          ref_range_high: 99,
        },
        {
          marker_name: 'Lp(a)',
          value_numeric: 50,
          unit: 'nmol/L',
          ref_range_low: null,
          ref_range_high: 75,
        },
      ],
    });
  });

  it('carries the client key only when one is given', () => {
    const rows = planLabImport(
      [scanned({})],
      buildLabMarkers([], []),
      {},
      null
    );
    const options = { labName: null, date: '2026-09-12', values: {} };

    expect(labImportBody(rows, options)).not.toHaveProperty(
      'client_request_id'
    );
    expect(
      labImportBody(rows, {
        ...options,
        clientRequestId: '11111111-1111-4111-8111-111111111111',
      }).client_request_id
    ).toBe('11111111-1111-4111-8111-111111111111');
  });

  it('marks a result whose marker was picked in the review', () => {
    const options = { labName: null, date: '2026-09-12', values: {} };
    const automatic = planLabImport(
      [scanned({})],
      buildLabMarkers([], []),
      {},
      null
    );
    const picked = planLabImport(
      [scanned({})],
      buildLabMarkers([], []),
      {},
      null,
      { 0: { marker: { kind: 'builtin', key: 'total_cholesterol' } } }
    );

    expect(labImportBody(automatic, options).results[0]).not.toHaveProperty(
      'explicit_marker'
    );
    expect(labImportBody(picked, options).results[0]).toMatchObject({
      marker_key: 'total_cholesterol',
      explicit_marker: true,
    });
  });
});

describe('planLabImport with corrections', () => {
  const noMarkers = buildLabMarkers([], []);
  const fasting = scanned({
    name: 'Fasting Glucose (飯前血糖)',
    marker_key: null,
    value: 95,
    unit: 'mg/dL',
    ref_low: null,
    ref_high: null,
  });

  it('moves a result to a built-in marker picked in the review', () => {
    const [before] = planLabImport([fasting], noMarkers, {}, null);
    expect(before?.target).toMatchObject({ kind: 'custom', existing: false });

    const [row] = planLabImport([fasting], noMarkers, {}, null, {
      0: { marker: { kind: 'builtin', key: 'fasting_glucose' } },
    });
    expect(row?.target).toMatchObject({ kind: 'builtin' });
    expect(row?.title).toBe('Fasting Glucose');
    // No range on the report: the marker's own one, in the same unit.
    expect(row?.range).toEqual({ low: 70, high: 99 });
  });

  it('keeps the printed unit and range when the marker changes', () => {
    const [row] = planLabImport(
      [scanned({ unit: 'mmol/L', ref_low: 1, ref_high: 3 })],
      noMarkers,
      {},
      null,
      { 0: { marker: { kind: 'builtin', key: 'hdl' } } }
    );
    expect(row?.unit).toBe('mmol/L');
    expect(row?.range).toEqual({ low: 1, high: 3 });
  });

  it('never relabels printed bounds when correcting a known unit', () => {
    const rows = [scanned({ unit: 'mg/dL', ref_low: 70, ref_high: 99 })];
    const [changed] = planLabImport(rows, noMarkers, {}, null, {
      0: { unit: 'mmol/L' },
    });
    expect(changed?.range).toEqual({ low: null, high: null });
    expect(changed?.reportRange).toEqual({ low: 70, high: 99 });
    const replacement = { low: 4, high: 6 };
    const [corrected] = planLabImport(rows, noMarkers, {}, null, {
      0: { unit: 'mmol/L', range: replacement },
    });
    expect(corrected?.range).toEqual(replacement);
    expect(
      labImportEditFromForm(
        { unit: 'mg/dL', range: replacement },
        { unit: 'mmol/L' }
      )
    ).toEqual({ unit: 'mmol/L', firstUnit: 'mg/dL' });
  });

  it('ties previously unitless printed bounds to the first accepted unit across edits', () => {
    const scan = [scanned({ unit: null, ref_low: 70, ref_high: 99 })];
    const first = labImportEditFromForm({}, { unit: 'mg/dL' })!;
    const second = labImportEditFromForm(first, { unit: 'mmol/L' })!;
    const cleared = labImportEditFromForm(second, { unit: '' })!;
    const third = labImportEditFromForm(cleared, { unit: 'mmol/L' })!;
    for (const edit of [first, second, cleared, third]) {
      const rows = planLabImport(scan, noMarkers, {}, null, { 0: edit });
      const keep = edit === first;
      expect(rows[0]?.range).toEqual({
        low: keep ? 70 : null,
        high: keep ? 99 : null,
      });
      const saved = labImportBody(rows, {
        labName: null,
        date: '2026-09-12',
        values: { 0: 95 },
      });
      expect(saved.results[0]).toMatchObject({
        unit: edit.unit,
        ref_range_low: keep ? 70 : null,
        ref_range_high: keep ? 99 : null,
      });
    }
  });

  it('previews and saves a compatible fallback after correcting a unit when no bounds were printed', () => {
    const scan = [
      scanned({ ...fasting, marker_key: 'fasting_glucose', unit: 'mmol/L' }),
    ];
    const row = planLabImport(scan, noMarkers, {}, null)[0]!;
    const edit = { unit: 'mg/dL' };
    const preview = previewLabImportRow(row, noMarkers, {}, null, edit);
    expect(preview.reportRange).toBeNull();
    expect(preview.range).toEqual({ low: 70, high: 99 });
    const rows = planLabImport(scan, noMarkers, {}, null, { 0: edit });
    expect(rows[0]?.range).toEqual(preview.range);
    expect(
      labImportBody(rows, {
        labName: null,
        date: '2026-09-12',
        values: { 0: 95 },
      }).results[0]
    ).toMatchObject({ unit: 'mg/dL', ref_range_low: 70, ref_range_high: 99 });
  });

  it('uses the resolved marker for equivalent units on an edited interval', () => {
    const current = { unit: 'mEq/L', range: { low: 136, high: 144 } };
    expect(
      labImportEditFromForm(current, { unit: 'mmol/L' }, 'sodium')?.range
    ).toEqual(current.range);
    expect(
      labImportEditFromForm(
        current,
        { unit: 'mmol/L', marker: { kind: 'builtin', key: 'magnesium' } },
        'sodium'
      )?.range
    ).toBeUndefined();
  });

  it('drops a marker range that does not fit a corrected unit', () => {
    const [row] = planLabImport([fasting], noMarkers, {}, null, {
      0: {
        marker: { kind: 'builtin', key: 'fasting_glucose' },
        unit: 'mmol/L',
      },
    });
    expect(row?.unit).toBe('mmol/L');
    expect(row?.range).toEqual({ low: null, high: null });
  });

  it('drops a marker range once the unit is cleared', () => {
    const [row] = planLabImport([fasting], noMarkers, {}, null, {
      0: { marker: { kind: 'builtin', key: 'fasting_glucose' }, unit: '' },
    });
    expect(row?.unit).toBe('');
    expect(row?.range).toEqual({ low: null, high: null });
  });

  it('keeps a range typed in the review over the printed one', () => {
    const [row] = planLabImport([scanned({})], noMarkers, {}, null, {
      0: { range: { low: 10, high: 90 } },
    });
    expect(row?.range).toEqual({ low: 10, high: 90 });
    expect(row?.reportRange).toEqual({ low: null, high: 99 });
  });

  it('blocks a result moved to a marker already in the report, and frees one moved away', () => {
    const results = [scanned({}), scanned({ name: 'LDL-C', value: 131 })];
    const planned = planLabImport(results, noMarkers, {}, null);
    expect(planned.map((r) => r.blocked)).toEqual([null, 'duplicate']);

    const moved = planLabImport(results, noMarkers, {}, null, {
      1: { marker: { kind: 'custom', name: 'LDL (calculated)' } },
    });
    expect(moved.map((r) => r.blocked)).toEqual([null, null]);

    const clash = planLabImport([scanned({}), fasting], noMarkers, {}, null, {
      1: { marker: { kind: 'builtin', key: 'ldl' } },
    });
    expect(clash.map((r) => r.blocked)).toEqual([null, 'duplicate']);
  });

  it('matches a picked name to the user marker of that name', () => {
    const markers = buildLabMarkers([custom('ApoB')], []);
    const [row] = planLabImport([fasting], markers, {}, null, {
      0: { marker: { kind: 'custom', name: 'apob' } },
    });
    expect(row?.target).toEqual({
      kind: 'custom',
      name: 'ApoB',
      existing: true,
    });
    expect(labImportMarkerSource(row!.target)).toBe('own');
  });

  it('blocks a new marker whose name is too long to save', () => {
    const long = scanned({ name: 'x'.repeat(121), marker_key: null });
    const [row] = planLabImport([long], noMarkers, {}, null);
    expect(row?.blocked).toBe('name_too_long');

    const [fixed] = planLabImport([long], noMarkers, {}, null, {
      0: { marker: { kind: 'custom', name: 'Short' } },
    });
    expect(fixed?.blocked).toBeNull();
  });

  it('blocks a corrected unit too long to save', () => {
    const [row] = planLabImport([scanned({})], noMarkers, {}, null, {
      0: { unit: 'u'.repeat(41) },
    });
    expect(row?.blocked).toBe('unit_too_long');
  });

  it('saves the picked marker, unit and range', () => {
    const rows = planLabImport([fasting], noMarkers, {}, null, {
      0: {
        marker: { kind: 'builtin', key: 'fasting_glucose' },
        unit: 'mg/dL',
        range: { low: 65, high: 100 },
      },
    });
    expect(
      labImportBody(rows, { labName: null, date: '2026-09-12', values: {} })
        .results
    ).toEqual([
      {
        marker_key: 'fasting_glucose',
        explicit_marker: true,
        value_numeric: 95,
        unit: 'mg/dL',
        ref_range_low: 65,
        ref_range_high: 100,
        fasting: true,
      },
    ]);
  });
});

describe('labImportEditFromForm', () => {
  it('keeps earlier corrections for fields the form left alone', () => {
    const current = { unit: 'mmol/L', range: { low: 1, high: 2 } };
    expect(
      labImportEditFromForm(current, {
        marker: { kind: 'builtin', key: 'ldl' },
      })
    ).toEqual({
      marker: { kind: 'builtin', key: 'ldl' },
      unit: 'mmol/L',
      range: { low: 1, high: 2 },
    });
  });

  it('reads typed bounds, with an empty one as no bound', () => {
    expect(
      labImportEditFromForm({}, { range: { low: '3,5', high: '' } })
    ).toEqual({ range: { low: 3.5, high: null } });
  });

  it('refuses a range that is not numbers or runs backwards', () => {
    expect(
      labImportEditFromForm({}, { range: { low: 'abc', high: '' } })
    ).toBeNull();
    expect(
      labImportEditFromForm({}, { range: { low: '5', high: '1' } })
    ).toBeNull();
  });
});

describe('previewLabImportRow', () => {
  it('shows the unit and range a picked marker brings, without the other rows', () => {
    const rows = planLabImport(
      [scanned({}), scanned({ name: 'LDL-C' })],
      buildLabMarkers([], []),
      {},
      null
    );
    const preview = previewLabImportRow(
      rows[1]!,
      buildLabMarkers([], []),
      {},
      null,
      { marker: { kind: 'builtin', key: 'fasting_glucose' } }
    );
    expect(preview.title).toBe('Fasting Glucose');
    expect(preview.blocked).toBeNull();
    expect(labImportMarkerSource(preview.target)).toBe('builtin');
  });
});

describe('labImportSearchStart', () => {
  it('keeps a printed name that finds a marker', () => {
    expect(labImportSearchStart('LDL', [])).toBe('LDL');
  });

  it('starts empty when the printed name finds nothing', () => {
    expect(labImportSearchStart('Fasting Glucose (飯前血糖)', [])).toBe('');
  });
});

describe('planLabImport with merged-marker aliases (#4045)', () => {
  const alias = (overrides: Record<string, unknown>) => ({
    id: 'a1',
    alias_name: null,
    alias_marker_key: null,
    marker_key: null,
    custom_marker_id: null,
    created_at: '2026-03-01T10:00:00.000Z',
    ...overrides,
  });

  it('saves a merged name to the built-in marker it was merged into', () => {
    const [row] = planLabImport(
      [scanned({ name: 'F CHOLESTEROL, TOTAL', marker_key: null })],
      buildLabMarkers([], []),
      {},
      null,
      {},
      [
        alias({
          alias_name: 'f cholesterol, total',
          marker_key: 'total_cholesterol',
        }),
      ]
    );
    expect(row?.target).toMatchObject({
      kind: 'builtin',
      preset: { key: 'total_cholesterol' },
    });
  });

  it('saves a built-in marker merged into one of the user’s own to that marker', () => {
    const markers = buildLabMarkers([custom('My LDL', 'm9')], []);
    const [row] = planLabImport([scanned({})], markers, {}, null, {}, [
      alias({ alias_marker_key: 'ldl', custom_marker_id: 'm9' }),
    ]);
    expect(row?.target).toEqual({
      kind: 'custom',
      name: 'My LDL',
      existing: true,
    });
    const body = labImportBody(row ? [row] : [], {
      labName: null,
      date: '2026-03-01',
      values: {},
      fasting: true,
    });
    expect(body.fasting).toBe(true);
    expect(body.results[0]).toMatchObject({ marker_name: 'My LDL' });
  });
});

describe('fasting, built-in names and glucose (#4045)', () => {
  const noMarkers = buildLabMarkers([], []);

  it('marks a row fasting from the scan, the printed name or a fasting marker', () => {
    const rows = planLabImport(
      [
        scanned({ name: 'HDL', marker_key: 'hdl', fasting: true }),
        scanned({ name: 'F CHOLESTEROL, TOTAL', marker_key: null }),
        scanned({ name: 'Glucose, Fasting', marker_key: 'fasting_glucose' }),
        scanned({ name: 'Glucose', marker_key: 'glucose', fasting: false }),
        scanned({}),
      ],
      noMarkers,
      {},
      null
    );
    expect(rows.map((r) => r.fasting)).toEqual([true, true, true, false, null]);
  });

  it('saves a result printed as non-fasting as not fasting', () => {
    const [row] = planLabImport(
      [scanned({ name: 'Glucose, Non-Fasting', marker_key: null })],
      [],
      {},
      null
    );
    expect(row.fasting).toBe(false);
  });

  it('sends each row’s fasting only when the report-wide choice is left open', () => {
    const rows = planLabImport(
      [
        scanned({ name: 'Glucose, Fasting', marker_key: 'fasting_glucose' }),
        scanned({}),
      ],
      noMarkers,
      {},
      null
    );
    const open = labImportBody(rows, {
      labName: null,
      date: '2026-03-01',
      values: {},
    });
    expect(open.results[0]).toMatchObject({ fasting: true });
    expect(open.results[1]).not.toHaveProperty('fasting');

    const chosen = labImportBody(rows, {
      labName: null,
      date: '2026-03-01',
      values: {},
      fasting: false,
    });
    expect(chosen.fasting).toBe(false);
    expect(chosen.results[0]).not.toHaveProperty('fasting');
  });

  it('matches the name the user gave a built-in marker', () => {
    const [row] = planLabImport(
      [scanned({ name: 'my a1c', marker_key: null })],
      noMarkers,
      withLabMarkerNames({}, [{ marker_key: 'hba1c', display_name: 'My A1C' }]),
      null,
      {},
      labMarkerAliasLookups(
        [],
        [{ marker_key: 'hba1c', display_name: 'My A1C' }]
      )
    );
    expect(row?.target).toMatchObject({
      kind: 'builtin',
      preset: { key: 'hba1c' },
    });
    expect(row?.title).toBe('My A1C');
  });

  it('reads plain glucose as its own marker, not as fasting glucose', () => {
    expect(findLabMarkerPreset('Glucose')?.key).toBe('glucose');
    expect(findLabMarkerPreset('Glucose, Serum')?.key).toBe('glucose');
    expect(findLabMarkerPreset('Glucose, Fasting')?.key).toBe(
      'fasting_glucose'
    );
    expect(findLabMarkerPreset('Fasting Glucose')?.key).toBe('fasting_glucose');
  });
});
