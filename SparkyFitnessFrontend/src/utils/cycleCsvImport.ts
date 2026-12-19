import { format, isValid, parse } from 'date-fns';
import {
  DATE_FORMATS,
  isDayString,
  mapCycleRow,
  parseCsv,
  parseCycleRows,
  type CsvFormatOptions,
  type CycleImportCsvMapping,
  type CycleImportResult,
} from '@workspace/shared';

/**
 * A date cell in the chosen format as `YYYY-MM-DD`. An ISO date is read
 * whatever the format. Anything unreadable comes back unchanged, so the reader
 * counts it as a bad date.
 */
export function cycleCsvDay(raw: string, dateFormat: string): string {
  const value = raw.trim();
  if (isDayString(value.slice(0, 10))) return value;
  // The whole cell first (`MMM dd, yyyy` has spaces), then without a time.
  const withoutTime = value.replace(/[ T]\d{1,2}:\d{2}.*$/, '');
  for (const candidate of [value, withoutTime]) {
    const date = parse(candidate, dateFormat, new Date());
    // A two-digit year would otherwise read as year 26.
    if (isValid(date) && date.getFullYear() >= 1900) {
      return format(date, 'yyyy-MM-dd');
    }
  }
  return value;
}

/**
 * The date format that reads the most of a column, preferring the person's own.
 * `alternative` is set when another format reads just as many but as different
 * days (`03/06` as March or June), so the screen can say so.
 */
export function detectCycleDateFormat(
  values: string[],
  preferred: string
): { dateFormat: string; alternative?: string } {
  const cells = values.filter((value) => value.trim());
  const read = [preferred, ...DATE_FORMATS.filter((f) => f !== preferred)].map(
    (dateFormat) => {
      const days = cells.map((cell) => cycleCsvDay(cell, dateFormat));
      const count = days.filter((day) => isDayString(day.slice(0, 10))).length;
      return { dateFormat, days: days.join('|'), count };
    }
  );
  const most = Math.max(...read.map((r) => r.count));
  const best = read.find((r) => r.count === most);
  if (!best || most === 0) return { dateFormat: preferred };
  const other = read.find((r) => r.count === most && r.days !== best.days);
  return { dateFormat: best.dateFormat, alternative: other?.dateFormat };
}

/** Reads a whole file with the chosen format and columns. */
export function readCycleCsv(
  text: string,
  options: CsvFormatOptions,
  mapping: CycleImportCsvMapping,
  noteColumns: string[] = [],
  today?: string
): CycleImportResult {
  const rows = parseCsv(text.trim(), options)
    .rows.filter((row) =>
      Object.values(row).some((cell) => String(cell ?? '').trim())
    )
    .map((row) => {
      const mapped = mapCycleRow(row, mapping, noteColumns);
      mapped.date = cycleCsvDay(
        mapped.date ?? '',
        options.dateFormat ?? 'yyyy-MM-dd'
      );
      return mapped;
    });
  return parseCycleRows(rows, today);
}
