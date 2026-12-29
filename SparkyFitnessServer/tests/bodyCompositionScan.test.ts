import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bodyScanDayValues,
  bodyScanDestinationOptions,
  bodyScanImportBody,
  matchBodyScanCategory,
  planBodyScanImport,
  readPrintedTestDate,
  type BodyScanReview,
} from '@workspace/shared';

vi.mock('../services/documentScanService.js', () => ({
  extractDocumentJson: vi.fn(),
}));

import { extractDocumentJson } from '../services/documentScanService.js';
import {
  normalizeBodyCompositionScan,
  scanBodyCompositionSheet,
} from '../services/bodyCompositionScanService.js';

const review = (over: Partial<BodyScanReview> = {}): BodyScanReview => ({
  values: {
    weight: 240.1,
    body_fat_percentage: 29.9,
    body_fat_mass: 71.7,
    skeletal_muscle_mass: 96.6,
  },
  massUnit: 'lb',
  edits: {},
  choices: {},
  categories: [],
  dayValues: {},
  ...over,
});

const row = (input: BodyScanReview, field: string) =>
  planBodyScanImport(input).find((r) => r.field === field);

describe('readPrintedTestDate', () => {
  it('reports both readings when day and month can swap', () => {
    expect(
      readPrintedTestDate('05.02.2025', '2025-05-02', '2026-01-01')
    ).toEqual({ date: '2025-05-02', alternative: '2025-02-05' });
    expect(
      readPrintedTestDate('05.02.2025', '2025-02-05', '2026-01-01')
    ).toEqual({ date: '2025-02-05', alternative: '2025-05-02' });
  });

  it('drops a reading that would be in the future', () => {
    expect(readPrintedTestDate('05.02.2025', null, '2025-03-01')).toEqual({
      date: '2025-02-05',
      alternative: null,
    });
  });

  it('reads an unambiguous, a year-first and a written date', () => {
    const today = '2026-01-01';
    expect(readPrintedTestDate('09.30.2025', null, today).date).toBe(
      '2025-09-30'
    );
    expect(readPrintedTestDate('2025.09.30', null, today).date).toBe(
      '2025-09-30'
    );
    expect(readPrintedTestDate('30 Sep 2025', '2025-09-30', today).date).toBe(
      '2025-09-30'
    );
    expect(readPrintedTestDate(null, null, today).date).toBeNull();
  });
});

describe('planBodyScanImport', () => {
  it('converts pounds to kg and includes every plausible value', () => {
    const body = bodyScanImportBody(planBodyScanImport(review()), '2025-05-02');
    expect(body.items).toEqual([
      { field: 'weight', value: 108.908, replace: false },
      { field: 'body_fat_percentage', value: 29.9, replace: false },
      {
        field: 'body_fat_mass',
        value: 32.523,
        replace: false,
      },
      {
        field: 'skeletal_muscle_mass',
        value: 43.817,
        replace: false,
      },
    ]);
  });

  it('warns when fat mass does not match body fat %, without blocking', () => {
    const wrong = row(
      review({ edits: { body_fat_mass: '43.5' } }),
      'body_fat_mass'
    );
    expect(wrong).toMatchObject({
      warning: 'fat_mismatch',
      blocked: null,
      included: true,
    });
    expect(row(review(), 'body_fat_mass')?.warning).toBeNull();
  });

  it('keeps a saved value unless the row is turned on, which replaces it', () => {
    const dayValues = { weight: 100 };
    expect(row(review({ dayValues }), 'weight')).toMatchObject({
      included: false,
      existing: 220.5,
    });
    const chosen = review({ dayValues, replaceChoices: { weight: true } });
    expect(
      bodyScanImportBody(planBodyScanImport(chosen), '2025-05-02').items[0]
    ).toMatchObject({ field: 'weight', replace: true });
  });

  it('leaves out a value that is already saved', () => {
    expect(
      row(review({ dayValues: { weight: 108.908 } }), 'weight')
    ).toMatchObject({ alreadySaved: true, included: false });
  });

  it('blocks text that is no number, or one no body has', () => {
    expect(row(review({ edits: { weight: 'x' } }), 'weight')?.blocked).toBe(
      'not_a_number'
    );
    expect(row(review({ edits: { weight: '24010' } }), 'weight')?.blocked).toBe(
      'out_of_range'
    );
  });

  it('does not add kilograms to a category kept in another unit', () => {
    const categories = [
      { id: 'a', name: 'Skeletal Muscle Mass', measurement_type: 'lbs' },
    ];
    expect(row(review({ categories }), 'skeletal_muscle_mass')).toMatchObject({
      blocked: 'category_unit',
      included: false,
    });
  });

  it('counts only typed custom values as already on the day', () => {
    const categories = [
      { id: 'f', name: 'Body Fat Mass', measurement_type: 'kg' },
    ];
    const entry = { category_id: 'f', value: '30' };
    expect(
      bodyScanDayValues(null, [{ ...entry, source: 'garmin' }], categories)
    ).toEqual({});
    expect(
      bodyScanDayValues(null, [{ ...entry, source: 'manual' }], categories)
    ).toEqual({ body_fat_mass: 30 });
  });
});

describe('scan normalizer', () => {
  beforeEach(() => vi.clearAllMocks());

  it('drops negatives, blanks and unreadable entries', () => {
    const scan = normalizeBodyCompositionScan(
      {
        test_date_printed: '09.30.2025',
        mass_unit: 'lbs',
        weight: '240,1',
        body_fat_mass: -41.9,
        bmr: '2020 kcal',
        total_body_water: null,
        visceral_fat_level: 'high',
      },
      '2026-01-01'
    );
    expect(scan).toEqual({
      test_date: '2025-09-30',
      alternative_date: null,
      mass_unit: 'lb',
      values: { weight: 240.1, bmr: 2020 },
    });
  });

  const options = {
    base64Document: 'x',
    mimeType: 'application/pdf',
    userId: 'u1',
    actorIsAdmin: false,
    today: '2026-01-01',
  };

  it('never reads a scanned page from its text, and returns the page', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: true,
      json: { weight: 80 },
      pageImage: { pageNumber: 1, base64: 'img', mimeType: 'image/jpeg' },
    });
    const result = await scanBodyCompositionSheet(options);
    expect(extractDocumentJson).toHaveBeenCalledWith(
      expect.objectContaining({
        sendScannedPages: true,
        scannedPagesNeedImages: true,
      })
    );
    expect(result).toMatchObject({
      success: true,
      page_image: { data: 'img', mime_type: 'image/jpeg' },
    });
  });

  it('reports a sheet with no values', async () => {
    vi.mocked(extractDocumentJson).mockResolvedValue({
      success: true,
      json: {},
    });
    expect(await scanBodyCompositionSheet(options)).toMatchObject({
      success: false,
      category: 'no_content',
    });
  });
});

describe('body scan destinations', () => {
  const category = (id: string, name: string, extra = {}) => ({
    id,
    name,
    measurement_type: 'kg',
    data_type: 'numeric',
    ...extra,
  });
  const plan = (categories: ReturnType<typeof category>[]) =>
    planBodyScanImport({
      values: { lean_body_mass: 70 },
      massUnit: 'kg',
      edits: {},
      choices: {},
      categories,
      dayValues: {},
    })[0]!;

  it('leaves an extra value off until there is a measurement for it', () => {
    expect(plan([]).included).toBe(false);
    expect(plan([category('a', 'lean_body_mass')])).toMatchObject({
      included: true,
      destination: { categoryId: 'a' },
    });
  });

  it('matches the identifier sync uses before the usual name', () => {
    const match = matchBodyScanCategory('lean_body_mass', [
      category('a', 'Lean Body Mass'),
      category('b', 'lean_body_mass'),
    ]);
    expect(match).toMatchObject({ category: { id: 'b' } });
  });

  it('offers only measurements that can hold the value', () => {
    const categories = [
      category('a', 'Muscle'),
      category('b', 'Muscle lbs', { measurement_type: 'lbs' }),
      category('c', 'Muscle notes', { data_type: 'text' }),
    ];
    expect(
      bodyScanDestinationOptions('skeletal_muscle_mass', categories, 'musc')
    ).toEqual({
      createName: 'musc',
      existing: [{ id: 'a', label: 'Muscle' }],
    });
  });
});
