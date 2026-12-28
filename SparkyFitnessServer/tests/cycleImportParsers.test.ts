import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  cycleImportNote,
  cycleImportRequestSchema,
  CYCLE_IMPORT_CSV_TEMPLATE,
  parseCycleCsv,
  BUILT_IN_CYCLE_SYMPTOMS,
  unstagedSleepSeconds,
  suggestCycleCsvMapping,
  parseCycleImportFile,
  parseFloExport,
  type CycleImportDay,
  type CycleImportResult,
} from '@workspace/shared';

const fixture = (name: string) =>
  readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      'fixtures/cycleImport',
      name
    ),
    'utf8'
  );

const dayOf = (result: CycleImportResult, date: string) =>
  result.days.find((d) => d.date === date);

describe('Flo import (#1819)', () => {
  // Layout as Mensinator and bloom read it: events inside operationalData.
  const nested = parseFloExport(JSON.parse(fixture('flo-nested.json')))!;

  it('fills each period day with flow, and a logged level replaces the default', () => {
    const flowDays = nested.days.filter((d) => d.flow).map((d) => d.date);
    expect(flowDays).toEqual([
      '2024-01-03',
      '2024-01-04',
      '2024-01-05',
      '2024-01-06',
      '2024-01-07',
      '2024-01-31',
      '2024-02-01',
      '2024-02-02',
      '2024-02-03',
      '2024-02-04',
      // The open period (no end date) is its start day only.
      '2024-02-28',
    ]);
    expect(dayOf(nested, '2024-01-03')?.flow).toBe('medium');
    expect(dayOf(nested, '2024-01-04')?.flow).toBe('heavy');
    expect(nested.periodCount).toBe(3);
  });

  it('never imports predictions', () => {
    expect(dayOf(nested, '2024-03-27')).toBeUndefined();
  });

  it('maps symptoms and moods to the ones Sparky tracks', () => {
    expect(dayOf(nested, '2024-01-03')?.symptoms).toEqual([
      'cramps',
      'tender_breasts',
    ]);
    expect(dayOf(nested, '2024-01-04')?.symptoms).toEqual(['acne']);
    expect(dayOf(nested, '2024-01-04')?.moods).toEqual(['happy']);
    // Flo files mood swings under moods; Sparky tracks it as a symptom.
    expect(dayOf(nested, '2024-01-05')?.symptoms).toEqual(['mood_swings']);
  });

  it('keeps what has no place here as note text, and drops "everything fine"', () => {
    expect(dayOf(nested, '2024-01-04')?.unmatched).toEqual([
      'Symptom: Abdominal pain',
    ]);
    expect(dayOf(nested, '2024-01-05')?.unmatched).toEqual([
      'Mood: Feeling guilty',
    ]);
    expect(dayOf(nested, '2024-02-14')?.unmatched).toEqual([
      'Ovulation: Other methods',
    ]);
    expect(dayOf(nested, '2024-01-10')).toBeUndefined();
    expect(nested.unmatched.map((u) => u.name)).toContain(
      'Symptom: Abdominal pain'
    );
  });

  it('reads ovulation and pregnancy tests and sex', () => {
    expect(dayOf(nested, '2024-01-17')?.opk).toBe('peak');
    expect(dayOf(nested, '2024-02-20')?.pregnancyTest).toBe('negative');
    expect(dayOf(nested, '2024-01-16')?.intercourse).toEqual({
      protected: false,
    });
  });

  it('counts what it could not read instead of failing', () => {
    expect(nested.skipped).toEqual(
      expect.arrayContaining([
        { reason: 'period_bad_start', count: 1 },
        { reason: 'bad_date', count: 1 },
      ])
    );
  });

  it('reads events at the top level and dates with a time part (oros layout)', () => {
    const result = parseFloExport(
      JSON.parse(fixture('flo-toplevel-events.json'))
    )!;
    expect(dayOf(result, '2026-03-02')?.flow).toBe('heavy');
    expect(dayOf(result, '2026-03-05')?.flow).toBe('light');
    expect(dayOf(result, '2026-04-27')?.flow).toBe('medium');
    expect(dayOf(result, '2026-05-01')?.flow).toBe('medium');
    // A flow event outside any period still counts.
    expect(dayOf(result, '2026-05-24')?.flow).toBe('medium');
    // The prediction for 2026-05-25 does not.
    expect(dayOf(result, '2026-05-25')).toBeUndefined();
    expect(dayOf(result, '2026-03-03')?.moods).toEqual(['happy']);
  });

  it('cuts a period longer than 15 days and says so', () => {
    const result = parseFloExport({
      operationalData: {
        cycles: [
          { period_start_date: '2024-01-01', period_end_date: '2024-02-15' },
        ],
      },
    })!;
    expect(result.days.filter((d) => d.flow)).toHaveLength(15);
    expect(result.skipped).toEqual([{ reason: 'period_too_long', count: 1 }]);
  });

  it('is not fooled by a file that is not a Flo export', () => {
    expect(parseFloExport({ hello: 'world' })).toBeNull();
    expect(parseFloExport([1, 2, 3])).toBeNull();
    expect(parseFloExport(null)).toBeNull();
  });

  it('reads both Flo layouts through the file entry point', () => {
    expect(parseCycleImportFile(fixture('flo-nested.json'))?.format).toBe(
      'flo'
    );
    expect(parseCycleImportFile('{ not json')).toBeNull();
  });
});

describe('Flo import: the pointEventsManualData layout (#1819)', () => {
  const result = parseFloExport(JSON.parse(fixture('flo-dinks-layout.json')))!;

  it("uses each period day's logged flow from period_intensity", () => {
    expect(
      result.days.filter((d) => d.flow).map((d) => [d.date, d.flow])
    ).toEqual([
      ['2025-03-01', 'heavy'],
      ['2025-03-02', 'light'],
      ['2025-03-03', 'medium'],
      // No level logged for the last day.
      ['2025-03-04', 'medium'],
    ]);
  });

  it('files events under the local day, with Flo names for symptoms and moods', () => {
    expect(dayOf(result, '2025-03-02')).toEqual(
      expect.objectContaining({
        symptoms: ['cramps', 'mood_swings'],
        moods: ['anxious'],
        note: 'Felt awful',
      })
    );
    expect(dayOf(result, '2025-03-01')?.symptoms).toEqual([]);
  });

  it('puts discharge, itching, sex and sex drive on the cycle log fields', () => {
    expect(dayOf(result, '2025-03-14')).toEqual(
      expect.objectContaining({
        cervicalMucus: 'egg-white',
        libido: 4,
        intercourse: { protected: true },
      })
    );
    expect(dayOf(result, '2025-03-15')?.discharge).toEqual(['clumpy']);
    expect(dayOf(result, '2025-03-03')?.discharge).toEqual(['itch']);
    expect(dayOf(result, '2025-03-16')).toBeUndefined();
  });

  it('keeps what has no field, with its value, as note text', () => {
    expect(dayOf(result, '2025-03-14')?.unmatched).toEqual([
      'Disturber: Stress',
      'Bbt: 36.6',
    ]);
  });
});

describe('CSV import (#1819)', () => {
  const csv = parseCycleCsv(fixture('cycle-template.csv'))!;

  it('reads headers in any case and names in any spelling', () => {
    expect(dayOf(csv, '2026-01-03')).toEqual(
      expect.objectContaining({
        flow: 'heavy',
        symptoms: ['cramps', 'headache'],
        moods: ['sad'],
        note: 'Rough day',
      })
    );
    expect(dayOf(csv, '2026-01-04')?.symptoms).toEqual([
      'backache',
      'brain_fog',
    ]);
    expect(dayOf(csv, '2026-01-04')?.unmatched).toEqual([
      'Symptom: Elbow itch',
    ]);
  });

  it('reads tests and intercourse, keeping unknown answers as note text', () => {
    expect(dayOf(csv, '2026-01-17')).toEqual(
      expect.objectContaining({
        opk: 'peak',
        moods: ['happy'],
        intercourse: { protected: true },
      })
    );
    expect(dayOf(csv, '2026-01-18')).toEqual(
      expect.objectContaining({
        intercourse: { protected: null },
        unmatched: ['Ovulation test: maybe'],
      })
    );
    expect(dayOf(csv, '2026-02-01')?.pregnancyTest).toBe('faint');
    expect(dayOf(csv, '2026-02-01')?.flow).toBeUndefined();
  });

  it('counts a row with an impossible date, and passes over an empty row', () => {
    expect(dayOf(csv, '2026-02-30')).toBeUndefined();
    expect(csv.skipped).toEqual([{ reason: 'bad_date', count: 1 }]);
  });

  it('reads its own template', () => {
    const result = parseCycleCsv(CYCLE_IMPORT_CSV_TEMPLATE)!;
    expect(result.days.map((d) => d.date)).toEqual([
      '2026-01-03',
      '2026-01-17',
    ]);
  });

  it('returns null without a date column', () => {
    expect(parseCycleCsv('when,flow\n2026-01-01,heavy')).toBeNull();
  });
});

describe('import of awkward files (#1819)', () => {
  const valid = (result: CycleImportResult) =>
    cycleImportRequestSchema.safeParse({
      format: result.format,
      keepUnmatchedAsNotes: true,
      days: result.days,
    }).success;

  it('keeps the request valid with a very long cell and very many unknowns', () => {
    const long = parseCycleCsv(`date,symptoms\n2026-01-01,${'x'.repeat(500)}`)!;
    const names = Array.from({ length: 120 }, (_, i) => `s${i}`).join(';');
    const many = parseCycleCsv(`date,symptoms\n2026-01-01,${names}`)!;
    expect(valid(long)).toBe(true);
    expect(valid(many)).toBe(true);
    expect(many.days[0]!.unmatched).toHaveLength(50);
  });

  it('leaves out days after today, such as a predicted end of a period', () => {
    const result = parseFloExport(
      {
        operationalData: {
          cycles: [
            {
              period_start_date: '2026-03-09',
              period_end_date: '2026-03-13',
            },
          ],
        },
      },
      '2026-03-10'
    )!;
    expect(result.days.map((d) => d.date)).toEqual([
      '2026-03-09',
      '2026-03-10',
    ]);
    expect(result.skipped).toEqual([{ reason: 'future_date', count: 3 }]);
  });

  it('reads a semicolon-separated file, a byte-order mark and lists of names', () => {
    expect(parseCycleCsv('date;flow\n2026-01-01;heavy')!.days).toHaveLength(1);
    expect(
      parseCycleCsv('\uFEFFdate,flow\n2026-01-01,heavy')!.days
    ).toHaveLength(1);
    const lists = parseCycleCsv(
      'date,symptoms\n2026-01-01,cramps;headache;acne;nausea'
    )!;
    expect(lists.days[0]!.symptoms).toHaveLength(4);
  });
});

describe('import note and request', () => {
  const day: CycleImportDay = {
    date: '2026-01-04',
    symptoms: [],
    moods: [],
    note: 'My own note',
    unmatched: ['Symptom: Acne'],
  };

  it('adds what had no place, prefixed with the source, only when asked', () => {
    expect(cycleImportNote(day, 'flo', true)).toBe(
      'My own note\nFlo: Symptom: Acne'
    );
    expect(cycleImportNote(day, 'flo', false)).toBe('My own note');
    expect(
      cycleImportNote({ ...day, note: undefined, unmatched: [] }, 'csv', true)
    ).toBeNull();
  });

  it('what a parser reads is a valid request', () => {
    const nested = parseFloExport(JSON.parse(fixture('flo-nested.json')))!;
    const csv = parseCycleCsv(fixture('cycle-template.csv'))!;
    for (const result of [nested, csv]) {
      expect(
        cycleImportRequestSchema.safeParse({
          format: result.format,
          keepUnmatchedAsNotes: true,
          days: result.days,
        }).success
      ).toBe(true);
    }
  });

  it('refuses a symptom or mood Sparky does not know', () => {
    const bad = (patch: Partial<CycleImportDay>) =>
      cycleImportRequestSchema.safeParse({
        format: 'csv',
        keepUnmatchedAsNotes: true,
        days: [{ ...day, ...patch }],
      }).success;
    expect(bad({ symptoms: ['made_up'] })).toBe(false);
    expect(bad({ moods: ['made_up'] })).toBe(false);
    expect(bad({ date: '2026-1-4' })).toBe(false);
  });
});

describe('CSV files from anywhere (#1819)', () => {
  it('names columns from common headers and leaves the rest to the person', () => {
    expect(
      suggestCycleCsvMapping([
        'Day',
        'Period',
        'Mood',
        'Ovulation Test',
        'Comments',
        'Temperatur',
      ])
    ).toEqual({
      date: 'Day',
      flow: 'Period',
      moods: 'Mood',
      ovulation_test: 'Ovulation Test',
      notes: 'Comments',
    });
    expect(suggestCycleCsvMapping(['Datum', 'Blutung'])).toEqual({});
  });

  it('keeps accented and non-Latin values instead of dropping them', () => {
    const result = parseCycleCsv(
      'date,symptoms,moods,pregnancy_test\n2026-01-03,頭痛;Übelkeit,Müde,不明',
      '2026-12-14'
    );
    expect(result?.days[0]?.unmatched).toEqual([
      'Symptom: 頭痛',
      'Symptom: Übelkeit',
      'Mood: Müde',
      'Pregnancy test: 不明',
    ]);
  });

  it('reads other ways of writing a flow level', () => {
    const result = parseCycleCsv(
      'date,flow\n2026-01-03,yes\n2026-01-04,Moderate\n2026-01-05,Very Heavy',
      '2026-12-14'
    );
    expect(result?.days.map((d) => d.flow)).toEqual([
      'medium',
      'medium',
      'heavy',
    ]);
  });
});

describe('limits and odd input (#1819)', () => {
  it('treats object property names as unknown values', () => {
    const result = parseCycleCsv(
      'date,flow\n2026-01-03,constructor',
      '2026-12-14'
    );
    expect(result?.days[0]?.flow).toBeUndefined();
    expect(result?.days[0]?.unmatched).toEqual(['Flow: constructor']);
  });

  const day = (date: string, symptoms: string[] = []) => ({
    date,
    symptoms,
    moods: [],
    unmatched: [],
  });
  const request = (days: ReturnType<typeof day>[]) => ({
    format: 'csv' as const,
    keepUnmatchedAsNotes: true,
    days,
  });

  it('refuses a day that does not exist', () => {
    expect(
      cycleImportRequestSchema.safeParse(request([day('2026-02-30')])).success
    ).toBe(false);
    expect(
      cycleImportRequestSchema.safeParse(request([day('2024-02-29')])).success
    ).toBe(true);
  });

  it('caps how many symptoms one import may add, counting a repeat once', () => {
    const repeated = Array.from({ length: 60 }, () => 'cramps');
    const days = Array.from({ length: 1000 }, () =>
      day('2026-01-03', repeated)
    );
    expect(cycleImportRequestSchema.safeParse(request(days)).success).toBe(
      true
    );
    const many = BUILT_IN_CYCLE_SYMPTOMS.map((s) => s.name).slice(0, 40);
    const big = Array.from({ length: 1300 }, () => day('2026-01-03', many));
    expect(cycleImportRequestSchema.safeParse(request(big)).success).toBe(
      false
    );
  });

  it('holds unstaged sleep to what the main block leaves', () => {
    const night = {
      time_asleep_in_seconds: 8 * 3600,
      light_sleep_seconds: 4 * 3600,
      stage_events: [
        { stage_type: 'asleep', duration_in_seconds: 4 * 3600 },
        { stage_type: 'asleep', duration_in_seconds: 3600 },
      ],
    };
    expect(unstagedSleepSeconds(night)).toBe(4 * 3600);
    expect(unstagedSleepSeconds({ stage_events: [] })).toBeNull();
  });
});
