import { normalizeVaccineName } from '@workspace/shared';

/** The fields that tell one vaccine shot from another on the same day. */
export interface ImmunizationShot {
  vaccine_name: string;
  administered_on: string;
  dose_number?: number | null;
  lot_number?: string | null;
}

const lotOf = (value: string | null | undefined): string | null => {
  const text = value?.trim().toLowerCase();
  return text ? text : null;
};

/**
 * Whether two records are the same shot: the same vaccine (any case or
 * spacing) on the same day, with lot numbers that do not conflict and dose
 * numbers that do not conflict. A conflict is both present and different; an
 * absent value matches anything. One predicate for the import, the scan flags
 * and the C-CDA import, so a repeat is skipped everywhere and two real shots
 * of one vaccine on one day (different lot or dose) are both kept.
 */
export function isSameImmunizationShot(
  a: ImmunizationShot,
  b: ImmunizationShot
): boolean {
  if (a.administered_on !== b.administered_on) return false;
  if (
    normalizeVaccineName(a.vaccine_name) !==
    normalizeVaccineName(b.vaccine_name)
  )
    return false;
  const lotA = lotOf(a.lot_number);
  const lotB = lotOf(b.lot_number);
  if (lotA !== null && lotB !== null && lotA !== lotB) return false;
  const doseA = a.dose_number ?? null;
  const doseB = b.dose_number ?? null;
  if (doseA !== null && doseB !== null && doseA !== doseB) return false;
  return true;
}

/** Whether any record in `known` is the same shot as `shot`. */
export const isShotRecorded = (
  known: readonly ImmunizationShot[],
  shot: ImmunizationShot
): boolean => known.some((other) => isSameImmunizationShot(other, shot));

const sameText = (a: string | null | undefined, b: string | null | undefined) =>
  lotOf(a) === lotOf(b);

/**
 * Whether `wide` says everything `narrow` does: the same shot, and every lot
 * or dose `narrow` carries is also on `wide` with the same value.
 */
const covers = (wide: ImmunizationShot, narrow: ImmunizationShot): boolean =>
  isSameImmunizationShot(wide, narrow) &&
  (lotOf(narrow.lot_number) === null ||
    sameText(wide.lot_number, narrow.lot_number)) &&
  (narrow.dose_number === null ||
    narrow.dose_number === undefined ||
    wide.dose_number === narrow.dose_number);

/** The details a repeat can still contribute to the record that survives it. */
interface ShotDetails {
  vaccine_code?: string | null;
  administered_by?: string | null;
  site?: string | null;
}

const DETAIL_FIELDS = ['vaccine_code', 'administered_by', 'site'] as const;

const hasText = (value: string | null | undefined): boolean =>
  Boolean(value?.trim());

/**
 * Removes the repeats inside one batch without depending on its order. A
 * record is dropped when another record covers it (carries all its details),
 * and of two that cover each other (identical) the first stays. A partial
 * record that no single other record covers, such as a dose-only record
 * beside a lot A1 and a lot B2 record, is kept: dropping it could lose a
 * real shot, while keeping it can only leave a duplicate the person can
 * delete.
 *
 * A dropped repeat first hands its details (code, who gave it, site) to the
 * only surviving record that covers it, for each one that record lacks, so
 * which copy comes first never decides what is saved. When both carry a value
 * and they differ, the survivor keeps its own.
 */
export function reconcileImmunizationBatch<
  T extends ImmunizationShot & ShotDetails,
>(records: readonly T[]): T[] {
  const dropped = (record: T, index: number): boolean =>
    records.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        covers(other, record) &&
        (!covers(record, other) || otherIndex < index)
    );
  const survivors = records
    .map((record, index) => ({ record: { ...record }, index }))
    .filter(({ index }) => !dropped(records[index]!, index));
  records.forEach((repeat, index) => {
    if (!dropped(repeat, index)) return;
    // Hand details over only when exactly one survivor could own them; with
    // several (lot A1 and lot B2 both cover a bare record) it is ambiguous,
    // so no shot gets them, whichever order the batch arrived in.
    const heirs = survivors.filter(({ record }) => covers(record, repeat));
    if (heirs.length !== 1) return;
    const heir = heirs[0]!;
    for (const field of DETAIL_FIELDS) {
      if (!hasText(heir.record[field]) && hasText(repeat[field])) {
        heir.record[field] = repeat[field];
      }
    }
  });
  return survivors.map(({ record }) => record);
}

/**
 * The records of a batch to insert, given the rows already stored. A stored
 * row that covers a record (same shot, carrying all its details) makes it a
 * repeat. A stored row that only matches it, because it lacks a lot or dose
 * the record has, is read as that same shot only when exactly one record of
 * the batch matches it that way; several conflicting records (lots A1 and B2
 * against a stored shot with no lot) are real distinct shots and are all
 * kept. The answer does not depend on the order of the batch.
 */
export function newImmunizationRecords<T extends ImmunizationShot>(
  stored: readonly ImmunizationShot[],
  batch: readonly T[]
): T[] {
  const claimedByOnlyMatch = new Set<T>();
  for (const row of stored) {
    const partners = batch.filter(
      (record) => isSameImmunizationShot(row, record) && !covers(row, record)
    );
    if (partners.length === 1) claimedByOnlyMatch.add(partners[0]!);
  }
  return batch.filter(
    (record) =>
      !stored.some((row) => covers(row, record)) &&
      !claimedByOnlyMatch.has(record)
  );
}
