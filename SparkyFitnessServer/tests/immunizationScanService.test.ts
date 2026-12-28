import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/documentScanService.js', () => ({
  extractDocumentJson: vi.fn(),
}));

import { extractDocumentJson } from '../services/documentScanService.js';
import {
  extractImmunizations,
  flagAlreadyRecorded,
  normalizeImmunizations,
} from '../services/immunizationScanService.js';

describe('normalizeImmunizations', () => {
  it('keeps a complete record and nulls loose optional values', () => {
    expect(
      normalizeImmunizations({
        records: [
          {
            vaccine_name: ' Influenza ',
            administered_on: '2026-10-01',
            dose_number: '2',
            lot_number: '',
            administered_by: 'Walgreens',
            site: null,
          },
        ],
      })
    ).toEqual({
      records: [
        {
          vaccine_name: 'Influenza',
          administered_on: '2026-10-01',
          dose_number: 2,
          lot_number: null,
          administered_by: 'Walgreens',
          site: null,
        },
      ],
    });
  });

  it('drops entries without a name or a real date', () => {
    const result = normalizeImmunizations({
      records: [
        { vaccine_name: 'Tdap', administered_on: null },
        { vaccine_name: 'MMR', administered_on: '2026-02-31' },
        { vaccine_name: '', administered_on: '2026-01-01' },
        { vaccine_name: 'Hep B', administered_on: '2026-01-01' },
      ],
    });
    expect(result?.records.map((r) => r.vaccine_name)).toEqual(['Hep B']);
  });

  it('ignores an out-of-range dose number instead of failing the record', () => {
    const result = normalizeImmunizations({
      records: [
        {
          vaccine_name: 'Tdap',
          administered_on: '2026-01-01',
          dose_number: 99,
        },
      ],
    });
    expect(result?.records[0]?.dose_number).toBeNull();
  });

  it('drops a vaccine dated after the persons today', () => {
    const result = normalizeImmunizations(
      {
        records: [
          { vaccine_name: 'Booked', administered_on: '2026-12-01' },
          { vaccine_name: 'Given', administered_on: '2026-11-28' },
        ],
      },
      '2026-11-28'
    );
    expect(result?.records.map((r) => r.vaccine_name)).toEqual(['Given']);
  });

  it('keeps future dates when no today is given', () => {
    const result = normalizeImmunizations({
      records: [{ vaccine_name: 'Booked', administered_on: '2999-01-01' }],
    });
    expect(result?.records).toHaveLength(1);
  });

  it('returns null when nothing usable is left', () => {
    expect(normalizeImmunizations({ records: [] })).toBeNull();
    expect(normalizeImmunizations('nope')).toBeNull();
    expect(normalizeImmunizations(null)).toBeNull();
  });
});

describe('normalizeImmunizations long optional fields', () => {
  it('nulls an over-long lot, site or provider instead of dropping rows', () => {
    const result = normalizeImmunizations({
      records: [
        {
          vaccine_name: 'Influenza',
          administered_on: '2026-10-01',
          lot_number: 'L'.repeat(81),
          administered_by: 'B'.repeat(201),
          site: 'S'.repeat(81),
        },
        { vaccine_name: 'Tdap', administered_on: '2026-10-02' },
      ],
    });
    expect(result?.records).toHaveLength(2);
    expect(result?.records[0]).toMatchObject({
      lot_number: null,
      administered_by: null,
      site: null,
    });
  });
});

describe('flagAlreadyRecorded', () => {
  it('flags the same vaccine on the same day, ignoring case', () => {
    const flagged = flagAlreadyRecorded(
      {
        records: [
          {
            vaccine_name: 'Influenza',
            administered_on: '2026-10-01',
            dose_number: null,
            lot_number: null,
            administered_by: null,
            site: null,
          },
          {
            vaccine_name: 'Influenza',
            administered_on: '2025-10-01',
            dose_number: null,
            lot_number: null,
            administered_by: null,
            site: null,
          },
        ],
      },
      [{ vaccine_name: 'influenza', administered_on: '2026-10-01' }]
    );
    expect(flagged.map((r) => r.already_recorded)).toEqual([true, false]);
  });
});

describe('flagAlreadyRecorded lot and dose', () => {
  const scanned = (lot: string | null, dose: number | null) => ({
    records: [
      {
        vaccine_name: 'COVID-19',
        administered_on: '2026-10-01',
        dose_number: dose,
        lot_number: lot,
        administered_by: null,
        site: null,
      },
    ],
  });
  const stored = (lot: string | null, dose: number | null) => [
    {
      vaccine_name: 'covid-19',
      administered_on: '2026-10-01',
      dose_number: dose,
      lot_number: lot,
    },
  ];

  it('does not flag a second shot with a different lot or dose', () => {
    expect(
      flagAlreadyRecorded(scanned('B2', 1), stored('A1', 1))[0]
        ?.already_recorded
    ).toBe(false);
    expect(
      flagAlreadyRecorded(scanned('A1', 2), stored('A1', 1))[0]
        ?.already_recorded
    ).toBe(false);
  });

  it('flags it when lot and dose match or one side is absent', () => {
    expect(
      flagAlreadyRecorded(scanned(' a1', 1), stored('A1', 1))[0]
        ?.already_recorded
    ).toBe(true);
    expect(
      flagAlreadyRecorded(scanned(null, null), stored('A1', 1))[0]
        ?.already_recorded
    ).toBe(true);
  });
});

describe('extractImmunizations', () => {
  beforeEach(() => vi.clearAllMocks());

  it('asks the shared reader with the vaccine prompt and shapes its JSON', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: true,
      json: {
        records: [{ vaccine_name: 'Tdap', administered_on: '2026-05-04' }],
      },
    });
    const result = await extractImmunizations('b64', 'application/pdf', 'u1');
    expect(result.success).toBe(true);
    const options = vi.mocked(extractDocumentJson).mock.calls[0]?.[0];
    expect(options?.prompt).toContain('vaccine');
    expect(options?.logLabel).toBe('Immunization scan');
    // A one-line vaccine PDF must not be refused as a scan.
    expect(options?.minPdfTextChars).toBe(20);
    // Booklets are often scans, so their pages go along as images.
    expect(options?.sendScannedPages).toBe(true);
  });

  it('hands the day it was given to the normalizer', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: true,
      json: {
        records: [{ vaccine_name: 'Booked', administered_on: '2026-12-01' }],
      },
    });
    const result = await extractImmunizations(
      'b64',
      'application/pdf',
      'u1',
      false,
      '2026-11-28'
    );
    expect(result).toMatchObject({ success: false, category: 'parse_error' });
  });

  it('passes a reader failure through unchanged', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: false,
      category: 'no_ai_configured',
      error: 'No AI service configured',
    });
    expect(await extractImmunizations('b64', 'application/pdf', 'u1')).toEqual({
      success: false,
      category: 'no_ai_configured',
      error: 'No AI service configured',
    });
  });

  it('reports a parse error when no vaccine can be read', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: true,
      json: { records: [] },
    });
    const result = await extractImmunizations('b64', 'image/jpeg', 'u1');
    expect(result).toMatchObject({ success: false, category: 'parse_error' });
  });
});

describe('normalizeImmunizations review reasons', () => {
  const read = (
    rows: [date: string | null, hardToRead?: boolean][],
    includeUndated = true
  ) =>
    normalizeImmunizations(
      {
        records: rows.map(([administered_on, hard_to_read], i) => ({
          vaccine_name: `Vaccine ${i}`,
          administered_on,
          hard_to_read,
        })),
      },
      '2026-12-27',
      includeUndated
    )?.records ?? [];
  const suspects = (dates: (string | null)[]) =>
    read(dates.map((date) => [date])).flatMap((record, i) =>
      record.review_reasons?.includes('out_of_order') ? [i] : []
    );

  it('keeps a vaccine without a real date only when asked to', () => {
    const rows: [string | null][] = [['2026-02-31'], [null], ['2026-01-01']];
    expect(read(rows).map((r) => r.administered_on)).toEqual([
      null,
      null,
      '2026-01-01',
    ]);
    expect(read(rows, false)).toHaveLength(1);
  });

  it('marks what the model was not sure about', () => {
    expect(
      read([['2025-01-01', true], ['2025-02-01']]).map((r) => r.review_reasons)
    ).toEqual([['hard_to_read'], undefined]);
  });

  it('marks a misread year between its neighbors, in either direction', () => {
    const dates = ['2001-03-22', '2001-04-27', '2004-01-08', '2002-02-18'];
    expect(suspects(dates)).toEqual([2]);
    expect(suspects([...dates].reverse())).toEqual([1]);
  });

  it('marks a misread year in the first or last row', () => {
    const dates = ['2001-03-22', '2001-04-27', '2002-02-18', '2000-01-08'];
    expect(suspects(dates)).toEqual([3]);
    expect(suspects([...dates].reverse())).toEqual([0]);
    expect(suspects(['2009-05-01', '2001-04-27', '2002-02-18'])).toEqual([0]);
  });

  it('compares across an undated vaccine', () => {
    expect(
      suspects(['2001-04-27', null, '2004-01-08', '2002-02-18', '2003-07-23'])
    ).toEqual([2]);
  });

  it('does not mark a new section that starts over, or shots on one day', () => {
    expect(
      suspects([
        '2006-03-17',
        '2012-07-10',
        '2022-06-13',
        '2003-02-17',
        '2012-05-29',
        '2012-05-29',
        '2021-04-23',
      ])
    ).toEqual([]);
  });
});
