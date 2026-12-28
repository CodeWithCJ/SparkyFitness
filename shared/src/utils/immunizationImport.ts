import type {
  ImmunizationScanRecord,
  ImportImmunizationsBody,
} from '../schemas/api/ImmunizationScan.api.zod.ts';
import { compareDays, isDayString } from './timezone.ts';

/** The review of a scanned vaccine record, the same on web and mobile. */

export interface ImmunizationImportRow {
  key: string;
  record: ImmunizationScanRecord;
  /** As edited. */
  name: string;
  /** As edited, YYYY-MM-DD; empty when no date could be read. */
  date: string;
  included: boolean;
}

export type ImmunizationImportProblem = 'name' | 'date' | 'future';

/** Whether a vaccine needs a look before it is saved. */
export const needsReview = (record: ImmunizationScanRecord): boolean =>
  record.administered_on === null || (record.review_reasons ?? []).length > 0;

/**
 * One row per scanned vaccine. A vaccine already on file, or one that needs a
 * look, starts left out.
 */
export function planImmunizationImport(
  records: ImmunizationScanRecord[]
): ImmunizationImportRow[] {
  return records.map((record, index) => ({
    key: String(index),
    record,
    name: record.vaccine_name,
    date: record.administered_on ?? '',
    included: !record.already_recorded && !needsReview(record),
  }));
}

/** What stops a row from being saved, or null. */
export function immunizationImportProblem(
  row: ImmunizationImportRow,
  today: string
): ImmunizationImportProblem | null {
  if (row.name.trim() === '') return 'name';
  if (!isDayString(row.date)) return 'date';
  return compareDays(row.date, today) > 0 ? 'future' : null;
}

/** The "already recorded" mark is for what was read, not for what was typed. */
export const isStillRecorded = (row: ImmunizationImportRow): boolean =>
  row.record.already_recorded &&
  row.name.trim() === row.record.vaccine_name &&
  row.date === row.record.administered_on;

/** The included rows as they are saved. */
export function immunizationImportBody(
  rows: ImmunizationImportRow[]
): ImportImmunizationsBody {
  return {
    records: rows
      .filter((row) => row.included)
      .map(({ record, name, date }) => ({
        vaccine_name: name.trim(),
        administered_on: date,
        dose_number: record.dose_number,
        lot_number: record.lot_number,
        administered_by: record.administered_by,
        site: record.site,
      })),
  };
}
