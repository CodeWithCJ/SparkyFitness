/**
 * Importing period history from another app (#1819).
 *
 * Every format is read into one shape, `CycleImportDay[]`: one entry per day
 * with what that day holds. The web app shows it as a preview and sends it to
 * `POST /api/v2/cycle/import`, which saves it without overwriting anything the
 * person already logged. A new format is one more parser here.
 *
 * Parsers never throw on odd data: a day, period or event they cannot read is
 * counted in `skipped` and left out, so one bad row does not stop an import.
 */
import Papa from 'papaparse';
import { BUILT_IN_MOODS } from '../mood/index.ts';
import {
  BUILT_IN_CYCLE_SYMPTOMS,
  CERVICAL_MUCUS_TYPES,
  OPK_RESULTS,
  PREGNANCY_TEST_RESULTS,
  UNUSUAL_DISCHARGE_FLAGS,
} from './constants.ts';

export const CYCLE_IMPORT_FORMATS = ['flo', 'csv'] as const;
export type CycleImportFormat = (typeof CYCLE_IMPORT_FORMATS)[number];

/** Flow levels an import can set; `none` is never imported. */
export const CYCLE_IMPORT_FLOW_LEVELS = [
  'spotting',
  'light',
  'medium',
  'heavy',
] as const;
export type CycleImportFlow = (typeof CYCLE_IMPORT_FLOW_LEVELS)[number];

/** Most days one import may carry (about 27 years). */
export const CYCLE_IMPORT_MAX_DAYS = 10000;
/**
 * Most symptoms one import may add, counted once per day. Ten years of eight a
 * day is under 30,000; without a cap one file could store hundreds of thousands.
 */
export const CYCLE_IMPORT_MAX_SYMPTOMS = 50000;
/** Longest period an import will fill in; a longer range is cut to this. */
export const CYCLE_IMPORT_MAX_PERIOD_DAYS = 15;
/** Longest note text an import writes for one day. */
export const CYCLE_IMPORT_MAX_NOTE_LENGTH = 2000;
/** Longest one unmatched entry is kept as, and most of them for one day. */
export const CYCLE_IMPORT_MAX_UNMATCHED_LENGTH = 200;
export const CYCLE_IMPORT_MAX_UNMATCHED_PER_DAY = 50;

export interface CycleImportDay {
  /** `YYYY-MM-DD`. */
  date: string;
  flow?: CycleImportFlow;
  /** Names from `BUILT_IN_CYCLE_SYMPTOMS`. */
  symptoms: string[];
  /** Names from `BUILT_IN_MOODS`. */
  moods: string[];
  opk?: (typeof OPK_RESULTS)[number];
  pregnancyTest?: (typeof PREGNANCY_TEST_RESULTS)[number];
  /** A value from `CERVICAL_MUCUS_TYPES`. */
  cervicalMucus?: string;
  /** Values from `UNUSUAL_DISCHARGE_FLAGS`. */
  discharge?: (typeof UNUSUAL_DISCHARGE_FLAGS)[number][];
  /** Sex drive on the cycle log's 1 to 5 scale. */
  libido?: number;
  /** Sex logged that day; `protected` is null when the source did not say. */
  intercourse?: { protected: boolean | null };
  /** The source's own note for the day. */
  note?: string;
  /**
   * What the source logged that has no place here, as `Category: value`
   * text, for keeping in the day's note.
   */
  unmatched: string[];
}

/** Why something in the file could not be read at all. */
export const CYCLE_IMPORT_SKIP_REASONS = [
  'period_bad_start',
  'period_ends_before_start',
  'period_too_long',
  'bad_date',
  'no_category',
  'future_date',
] as const;
export type CycleImportSkipReason = (typeof CYCLE_IMPORT_SKIP_REASONS)[number];

export interface CycleImportSkip {
  reason: CycleImportSkipReason;
  count: number;
}

export interface CycleImportUnmatched {
  /** What had no place here, as found in the file (e.g. `Symptom: Acne`). */
  name: string;
  count: number;
}

export interface CycleImportResult {
  format: CycleImportFormat;
  /** Sorted by date, one entry per day. */
  days: CycleImportDay[];
  /** Periods found (a period is a run of days with flow). */
  periodCount: number;
  /** Things that could not be read at all (bad dates, broken rows). */
  skipped: CycleImportSkip[];
  /** Things read but kept only as note text, with how often each appears. */
  unmatched: CycleImportUnmatched[];
}

// --- Helpers ----------------------------------------------------------------

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** The reader's own calendar day (the file is read on their device). */
function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** `YYYY-MM-DD` from a date with or without a time part, or null. */
export function importDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = DAY_RE.exec(value.trim());
  if (!match) return null;
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (
    date.getUTCFullYear() !== Number(y) ||
    date.getUTCMonth() !== Number(m) - 1 ||
    date.getUTCDate() !== Number(d)
  ) {
    return null;
  }
  return `${y}-${m}-${d}`;
}

function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

/** `TenderBreasts`, `tender breasts` and `tender_breasts` all read `tender_breasts`. */
export function importKey(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * `TenderBreasts` → `Tender breasts`, for note text. Accented and non-Latin
 * text is kept as written.
 */
function words(value: string): string {
  const spaced = value
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\s]+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const SYMPTOM_BY_KEY = new Map<string, string>();
for (const symptom of BUILT_IN_CYCLE_SYMPTOMS) {
  SYMPTOM_BY_KEY.set(importKey(symptom.name), symptom.name);
  SYMPTOM_BY_KEY.set(importKey(symptom.displayName), symptom.name);
}
// Other apps' names for the same symptom.
const SYMPTOM_ALIASES: Record<string, string> = {
  back_pain: 'backache',
  breast_tenderness: 'tender_breasts',
  sore_breasts: 'tender_breasts',
  tiredness: 'fatigue',
  headaches: 'headache',
  pimples: 'acne',
  abdominal_cramps: 'cramps',
  period_cramps: 'cramps',
  irritated: 'irritability',
  // Flo's names.
  drawing_pain: 'cramps',
  lower_abdominal_pain: 'pelvic_pain',
  swings: 'mood_swings',
};
for (const [alias, name] of Object.entries(SYMPTOM_ALIASES)) {
  SYMPTOM_BY_KEY.set(alias, name);
}

const MOOD_BY_KEY = new Map<string, string>();
for (const mood of BUILT_IN_MOODS) {
  MOOD_BY_KEY.set(importKey(mood.name), mood.name);
}
const MOOD_ALIASES: Record<string, string> = {
  irritated: 'irritable',
  low_energy: 'low',
  worried: 'worried',
  angry: 'angry',
  frisky: 'excited',
  // Flo's names.
  panic: 'anxious',
  depressed: 'sad',
  apathetic: 'tired',
  very_self_critical: 'sensitive',
  obsessive_thoughts: 'anxious',
};
for (const [alias, name] of Object.entries(MOOD_ALIASES)) {
  MOOD_BY_KEY.set(alias, name);
}

/** Answers that mean "nothing to log", left out without a note. */
const NOTHING_KEYS = new Set([
  'everything_fine',
  'everything_is_fine',
  'none',
  'no',
  'no_symptoms',
  'fine',
  'feel_good',
]);

/** Flo's discharge names → the cycle log's cervical mucus values. */
const MUCUS_BY_KEY = new Map<string, string>(
  CERVICAL_MUCUS_TYPES.map((mucus) => [importKey(mucus.value), mucus.value])
);
MUCUS_BY_KEY.set('eggwhite', 'egg-white');

/** Flo's discharge and itching names → the cycle log's unusual-discharge flags. */
const DISCHARGE_BY_KEY = new Map<
  string,
  (typeof UNUSUAL_DISCHARGE_FLAGS)[number]
>([
  ['clumpy_white', 'clumpy'],
  ['vaginal_itching', 'itch'],
  ['unusual_odor', 'odor'],
  ['gray', 'gray'],
  ['green', 'green'],
  ['yellow', 'yellow'],
]);

/** Flo files sex drive under Sex, in four levels. */
const LIBIDO_BY_KEY = new Map<string, number>([
  ['none_drive', 1],
  ['low_drive', 2],
  ['neutral_drive', 3],
  ['high_drive', 4],
  ['high_sex_drive', 4],
]);

/** Flo's flow scale, as a day's `value` or in `period_intensity`. */
const FLO_INTENSITY = new Map<string, CycleImportFlow>([
  ['0', 'spotting'],
  ['1', 'light'],
  ['2', 'medium'],
  ['3', 'heavy'],
]);

class DayBook {
  private readonly byDate = new Map<string, CycleImportDay>();
  private readonly skips = new Map<CycleImportSkipReason, number>();
  private readonly unmatchedCounts = new Map<string, number>();

  discharge(
    date: string,
    flag: (typeof UNUSUAL_DISCHARGE_FLAGS)[number]
  ): void {
    const day = this.day(date);
    day.discharge = day.discharge ?? [];
    if (!day.discharge.includes(flag)) day.discharge.push(flag);
  }

  note(date: string, text: string): void {
    const day = this.day(date);
    day.note = [day.note, text]
      .filter(Boolean)
      .join('\n')
      .slice(0, CYCLE_IMPORT_MAX_NOTE_LENGTH);
  }

  day(date: string): CycleImportDay {
    let day = this.byDate.get(date);
    if (!day) {
      day = { date, symptoms: [], moods: [], unmatched: [] };
      this.byDate.set(date, day);
    }
    return day;
  }

  skip(reason: CycleImportSkipReason) {
    this.skips.set(reason, (this.skips.get(reason) ?? 0) + 1);
  }

  unmatched(date: string, raw: string) {
    const day = this.day(date);
    // Bounded here so one odd cell cannot make the server refuse the file.
    const text = raw.slice(0, CYCLE_IMPORT_MAX_UNMATCHED_LENGTH);
    if (!day.unmatched.includes(text)) {
      if (day.unmatched.length >= CYCLE_IMPORT_MAX_UNMATCHED_PER_DAY) return;
      day.unmatched.push(text);
    }
    this.unmatchedCounts.set(text, (this.unmatchedCounts.get(text) ?? 0) + 1);
  }

  symptom(date: string, raw: string, category: string): void {
    const key = importKey(raw);
    if (!raw.trim() || NOTHING_KEYS.has(key)) return;
    const name = SYMPTOM_BY_KEY.get(key);
    if (name) {
      const day = this.day(date);
      if (!day.symptoms.includes(name)) day.symptoms.push(name);
      return;
    }
    this.unmatched(date, `${category}: ${words(raw)}`);
  }

  mood(date: string, raw: string, category: string): void {
    const key = importKey(raw);
    if (!raw.trim() || NOTHING_KEYS.has(key)) return;
    const mood = MOOD_BY_KEY.get(key);
    if (mood) {
      const day = this.day(date);
      if (!day.moods.includes(mood)) day.moods.push(mood);
      return;
    }
    // Some apps file "mood swings" under moods; we track it as a symptom.
    if (SYMPTOM_BY_KEY.has(key)) {
      this.symptom(date, raw, category);
      return;
    }
    this.unmatched(date, `${category}: ${words(raw)}`);
  }

  /** `today` is `YYYY-MM-DD`; nothing after it has happened, so it is left out. */
  result(format: CycleImportFormat, today: string): CycleImportResult {
    for (const date of [...this.byDate.keys()]) {
      if (date > today) {
        this.byDate.delete(date);
        this.skip('future_date');
      }
    }
    const days = [...this.byDate.values()]
      .filter(
        (d) =>
          d.flow ||
          d.symptoms.length > 0 ||
          d.moods.length > 0 ||
          d.cervicalMucus ||
          d.discharge ||
          d.libido ||
          d.opk ||
          d.pregnancyTest ||
          d.intercourse ||
          d.note ||
          d.unmatched.length > 0
      )
      .sort((a, b) => a.date.localeCompare(b.date));
    return {
      format,
      days,
      periodCount: countPeriods(days),
      skipped: [...this.skips.entries()].map(([reason, count]) => ({
        reason,
        count,
      })),
      unmatched: toCountList(this.unmatchedCounts),
    };
  }
}

function toCountList(map: Map<string, number>): CycleImportUnmatched[] {
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** Runs of flow days at most two days apart count as one period. */
function countPeriods(days: CycleImportDay[]): number {
  let count = 0;
  let lastFlowDay: string | null = null;
  for (const day of days) {
    if (!day.flow || day.flow === 'spotting') continue;
    if (
      !lastFlowDay ||
      Date.parse(`${day.date}T00:00:00Z`) -
        Date.parse(`${lastFlowDay}T00:00:00Z`) >
        2 * 86400000
    ) {
      count += 1;
    }
    lastFlowDay = day.date;
  }
  return count;
}

/** Other ways files write a flow level; a plain "yes" is a period day. */
const FLOW_ALIASES = new Map<string, CycleImportFlow>([
  ['spot', 'spotting'],
  ['spotting_only', 'spotting'],
  ['moderate', 'medium'],
  ['very_heavy', 'heavy'],
  ['yes', 'medium'],
  ['true', 'medium'],
  ['x', 'medium'],
  ['period', 'medium'],
  ['bleeding', 'medium'],
]);

function parseFlow(value: unknown): CycleImportFlow | null {
  if (typeof value !== 'string') return null;
  const key = importKey(value);
  if ((CYCLE_IMPORT_FLOW_LEVELS as readonly string[]).includes(key)) {
    return key as CycleImportFlow;
  }
  return FLOW_ALIASES.get(key) ?? null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

// --- Flo --------------------------------------------------------------------

/**
 * A cycle's `period_intensity`: JSON text mapping the day of the period (from
 * 0) to the flow logged that day. Anything unreadable gives no levels.
 */
function parseIntensity(value: unknown): Map<number, CycleImportFlow> {
  const levels = new Map<number, CycleImportFlow>();
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return levels;
    }
  }
  for (const [day, level] of Object.entries(asRecord(parsed) ?? {})) {
    const flow = FLO_INTENSITY.get(String(level));
    if (flow) levels.set(Number(day), flow);
  }
  return levels;
}

/**
 * Reads the JSON file Flo sends when you ask for your data. Its layout is not
 * published; this follows the exports other open-source trackers read
 * (Mensinator, bloom, oros, FLux, flo2dinks): `operationalData.cycles[]` with
 * `period_start_date` / `period_end_date` / `period_intensity`, its `notes[]`,
 * and `point_events_manual_v2[]` of `{ category, subcategory, date,
 * local_date }`, found inside `operationalData`, at the top level or inside
 * `pointEventsManualData`. Predictions are left out: they are Flo's guesses,
 * not your log.
 *
 * Returns null when the file is not a Flo export at all.
 */
export function parseFloExport(
  input: unknown,
  today: string = localToday()
): CycleImportResult | null {
  const root = asRecord(input);
  if (!root) return null;
  const operational = asRecord(root['operationalData']);
  const cycles = operational?.['cycles'];
  // Where the daily events sit differs between exports.
  const events =
    operational?.['point_events_manual_v2'] ??
    root['point_events_manual_v2'] ??
    asRecord(root['pointEventsManualData'])?.['point_events_manual_v2'];
  const notes = operational?.['notes'];
  if (!Array.isArray(cycles) && !Array.isArray(events)) return null;

  const book = new DayBook();

  for (const raw of Array.isArray(cycles) ? cycles : []) {
    const cycle = asRecord(raw);
    const start = importDay(cycle?.['period_start_date']);
    if (!start) {
      book.skip('period_bad_start');
      continue;
    }
    const end = importDay(cycle?.['period_end_date']) ?? start;
    if (end < start) {
      book.skip('period_ends_before_start');
      continue;
    }
    const intensity = parseIntensity(cycle?.['period_intensity']);
    let day = start;
    for (let i = 0; i < CYCLE_IMPORT_MAX_PERIOD_DAYS && day <= end; i++) {
      const entry = book.day(day);
      entry.flow = intensity.get(i) ?? entry.flow ?? 'medium';
      day = nextDay(day);
    }
    if (day <= end) book.skip('period_too_long');
  }

  // Events come second so a logged flow level replaces the period's default.
  for (const raw of Array.isArray(events) ? events : []) {
    const event = asRecord(raw);
    // `local_date` is the person's own calendar day; `date` can be the same
    // instant in UTC, a day off.
    const date = importDay(event?.['local_date']) ?? importDay(event?.['date']);
    const category =
      typeof event?.['category'] === 'string' ? event['category'] : '';
    const sub =
      typeof event?.['subcategory'] === 'string' ? event['subcategory'] : '';
    if (!date) {
      book.skip('bad_date');
      continue;
    }
    const categoryKey = importKey(category);
    const subKey = importKey(sub);
    switch (categoryKey) {
      case 'period':
      case 'menstrual_flow':
      case 'flow': {
        const flow =
          parseFlow(sub) ?? FLO_INTENSITY.get(String(event?.['value'] ?? ''));
        if (flow) book.day(date).flow = flow;
        else if (subKey)
          book.unmatched(date, `${words(category)}: ${words(sub)}`);
        break;
      }
      case 'symptom':
      case 'symptoms': {
        const flag = DISCHARGE_BY_KEY.get(subKey);
        if (flag) book.discharge(date, flag);
        else book.symptom(date, sub, words(category));
        break;
      }
      case 'fluid': {
        const mucus = MUCUS_BY_KEY.get(subKey);
        const flag = DISCHARGE_BY_KEY.get(subKey);
        if (mucus) book.day(date).cervicalMucus = mucus;
        else if (flag) book.discharge(date, flag);
        else if (subKey === 'bloody') book.day(date).flow ??= 'spotting';
        else book.unmatched(date, `${words(category)}: ${words(sub)}`);
        break;
      }
      case 'mood':
      case 'moods':
        book.mood(date, sub, words(category));
        break;
      case 'ovulation_test':
        if (subKey === 'positive') book.day(date).opk = 'peak';
        else if (subKey === 'negative') book.day(date).opk = 'negative';
        else book.unmatched(date, `${words(category)}: ${words(sub)}`);
        break;
      case 'pregnancy_test':
        if (subKey === 'positive') book.day(date).pregnancyTest = 'positive';
        else if (subKey === 'negative')
          book.day(date).pregnancyTest = 'negative';
        else if (subKey === 'faint_line')
          book.day(date).pregnancyTest = 'faint';
        else book.unmatched(date, `${words(category)}: ${words(sub)}`);
        break;
      case 'sex':
      case 'sex_drive': {
        const libido = LIBIDO_BY_KEY.get(subKey);
        if (['protected', 'protected_sex', 'sex_protected'].includes(subKey))
          book.day(date).intercourse = { protected: true };
        else if (
          ['unprotected', 'unprotected_sex', 'sex_unprotected'].includes(subKey)
        )
          book.day(date).intercourse = { protected: false };
        else if (libido) book.day(date).libido = libido;
        else if (
          NOTHING_KEYS.has(subKey) ||
          subKey === 'sex_none' ||
          subKey === 'didnt_have_sex'
        )
          break;
        else book.unmatched(date, `${words(category)}: ${words(sub)}`);
        break;
      }
      default:
        if (!categoryKey) {
          book.skip('no_category');
        } else {
          const value = event?.['value'];
          const detail = subKey
            ? words(sub)
            : typeof value === 'number' || typeof value === 'string'
              ? String(value)
              : '';
          book.unmatched(
            date,
            detail ? `${words(category)}: ${detail}` : words(category)
          );
        }
    }
  }

  // The notes written in Flo itself.
  for (const raw of Array.isArray(notes) ? notes : []) {
    const note = asRecord(raw);
    const text = typeof note?.['text'] === 'string' ? note['text'].trim() : '';
    if (!text) continue;
    const date = importDay(note?.['date']);
    if (date) book.note(date, text);
    else book.skip('bad_date');
  }

  return book.result('flo', today);
}

// --- CSV --------------------------------------------------------------------

/** Columns the CSV template has, in order. Only `date` is required. */
export const CYCLE_IMPORT_CSV_COLUMNS = [
  'date',
  'flow',
  'symptoms',
  'moods',
  'ovulation_test',
  'pregnancy_test',
  'intercourse',
  'notes',
] as const;

/** Header plus two sample rows, for the template download. */
export const CYCLE_IMPORT_CSV_TEMPLATE = [
  CYCLE_IMPORT_CSV_COLUMNS.join(','),
  '2026-01-03,heavy,cramps;headache,sad,,,,', // i18n-ignore
  '2026-01-17,,,happy,peak,,protected,Felt great', // i18n-ignore
].join('\n');

function listCell(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(/[;|]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export type CycleImportCsvColumn = (typeof CYCLE_IMPORT_CSV_COLUMNS)[number];

/** Which of the file's columns holds each of ours. */
export type CycleImportCsvMapping = Partial<
  Record<CycleImportCsvColumn, string>
>;

/** Header names other apps and spreadsheets use for each column. */
const CSV_HEADER_ALIASES: Record<CycleImportCsvColumn, string[]> = {
  date: ['day', 'entrydate', 'logdate', 'perioddate'],
  flow: ['flowlevel', 'period', 'bleeding', 'menstrualflow', 'intensity'],
  symptoms: ['symptom'],
  moods: ['mood', 'feelings'],
  ovulation_test: ['ovulation', 'opk', 'lhtest'],
  pregnancy_test: ['pregnancy'],
  intercourse: ['sex', 'sexualactivity'],
  notes: ['note', 'comment', 'comments'],
};

/** `Ovulation Test`, `ovulation_test` and `OvulationTest` compare equal. */
const headerKey = (header: string) =>
  header.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * The first guess at which column is which, by header name only. A column it
 * cannot name is left for the person to choose.
 */
export function suggestCycleCsvMapping(
  fileHeaders: string[]
): CycleImportCsvMapping {
  const mapping: CycleImportCsvMapping = {};
  const taken = new Set<string>();
  for (const column of CYCLE_IMPORT_CSV_COLUMNS) {
    const names = [headerKey(column), ...CSV_HEADER_ALIASES[column]];
    for (const name of names) {
      const match = fileHeaders.find(
        (h) => !taken.has(h) && headerKey(h) === name
      );
      if (match) {
        mapping[column] = match;
        taken.add(match);
        break;
      }
    }
  }
  return mapping;
}

/**
 * Reads CSV rows already keyed by our column names, with `date` as
 * `YYYY-MM-DD` (a time after it is ignored). `symptoms` and `moods` hold names
 * separated by `;` or `|`.
 */
export function parseCycleRows(
  rows: Partial<Record<string, string>>[],
  today: string = localToday()
): CycleImportResult {
  const book = new DayBook();
  for (const row of rows) {
    const date = importDay(row['date']);
    if (!date) {
      book.skip('bad_date');
      continue;
    }
    if (row['flow']?.trim()) {
      const flow = parseFlow(row['flow']);
      if (flow) book.day(date).flow = flow;
      else if (importKey(row['flow']) !== 'none')
        book.unmatched(date, `Flow: ${row['flow'].trim()}`); // i18n-ignore
    }
    for (const symptom of listCell(row['symptoms'])) {
      book.symptom(date, symptom, 'Symptom'); // i18n-ignore
    }
    for (const mood of listCell(row['moods'] ?? row['mood'])) {
      book.mood(date, mood, 'Mood'); // i18n-ignore
    }
    const opk = importKey(row['ovulation_test'] ?? '');
    if (row['ovulation_test']?.trim()) {
      const value = opk === 'positive' ? 'peak' : opk;
      if ((OPK_RESULTS as readonly string[]).includes(value)) {
        book.day(date).opk = value as CycleImportDay['opk'];
      } else {
        book.unmatched(
          date,
          `Ovulation test: ${row['ovulation_test']?.trim()}`
        ); // i18n-ignore
      }
    }
    const pregnancy = importKey(row['pregnancy_test'] ?? '');
    if (row['pregnancy_test']?.trim()) {
      if ((PREGNANCY_TEST_RESULTS as readonly string[]).includes(pregnancy)) {
        book.day(date).pregnancyTest =
          pregnancy as CycleImportDay['pregnancyTest'];
      } else {
        book.unmatched(
          date,
          `Pregnancy test: ${row['pregnancy_test']?.trim()}`
        ); // i18n-ignore
      }
    }
    const intercourse = importKey(row['intercourse'] ?? '');
    if (intercourse === 'protected') {
      book.day(date).intercourse = { protected: true };
    } else if (intercourse === 'unprotected') {
      book.day(date).intercourse = { protected: false };
    } else if (intercourse === 'yes' || intercourse === 'true') {
      book.day(date).intercourse = { protected: null };
    } else if (row['intercourse']?.trim() && !NOTHING_KEYS.has(intercourse)) {
      book.unmatched(date, `Intercourse: ${row['intercourse']?.trim()}`); // i18n-ignore
    }
    const note = row['notes']?.trim();
    if (note) {
      book.note(date, note);
    }
  }
  return book.result('csv', today);
}

/**
 * Reads a CSV whose headers are the template's or a known alias, with
 * `YYYY-MM-DD` dates. Returns null when no column holds the date. The web app
 * lets the person choose columns and date format, then calls `parseCycleRows`.
 */
export function parseCycleCsv(
  text: string,
  today: string = localToday()
): CycleImportResult | null {
  const parsed = Papa.parse<Record<string, string>>(text.trim(), {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim(),
  });
  const mapping = suggestCycleCsvMapping(parsed.meta.fields ?? []);
  if (!mapping.date) return null;
  return parseCycleRows(
    parsed.data.map((row) => mapCycleRow(row, mapping)),
    today
  );
}

/**
 * One file row re-keyed by our column names. `noteColumns` are columns we have
 * no field for that the person wants kept: each value joins the day's note as
 * `Header: value`.
 */
export function mapCycleRow(
  row: Partial<Record<string, string>>,
  mapping: CycleImportCsvMapping,
  noteColumns: string[] = []
): Partial<Record<CycleImportCsvColumn, string>> {
  const mapped: Partial<Record<CycleImportCsvColumn, string>> = {};
  for (const column of CYCLE_IMPORT_CSV_COLUMNS) {
    const header = mapping[column];
    if (header) mapped[column] = row[header] ?? '';
  }
  const extra = noteColumns
    .map((header) => [header, row[header]?.trim()] as const)
    .filter(([, value]) => value)
    .map(([header, value]) => `${header}: ${value}`);
  if (extra.length > 0) {
    mapped.notes = [mapped.notes?.trim(), ...extra].filter(Boolean).join('\n');
  }
  return mapped;
}

/**
 * Reads a file of any supported format: JSON is tried as a Flo export, other
 * text as CSV. Returns null when it is neither.
 */
export function parseCycleImportFile(
  text: string,
  today: string = localToday()
): CycleImportResult | null {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return parseFloExport(JSON.parse(trimmed), today);
    } catch {
      return null;
    }
  }
  return parseCycleCsv(trimmed, today);
}

/**
 * The note an import writes for a day: the source's own note, then, when
 * `keepUnmatched` is on, what had no place here, each prefixed with the
 * source's name (e.g. `Flo: Symptom: Acne`).
 */
export function cycleImportNote(
  day: CycleImportDay,
  format: CycleImportFormat,
  keepUnmatched: boolean
): string | null {
  const prefix = format === 'flo' ? 'Flo' : 'Import'; // i18n-ignore
  const lines = [
    ...(day.note ? [day.note] : []),
    ...(keepUnmatched ? day.unmatched.map((text) => `${prefix}: ${text}`) : []),
  ];
  if (lines.length === 0) return null;
  return lines.join('\n').slice(0, CYCLE_IMPORT_MAX_NOTE_LENGTH);
}
