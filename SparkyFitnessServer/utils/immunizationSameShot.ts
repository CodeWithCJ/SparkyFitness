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
