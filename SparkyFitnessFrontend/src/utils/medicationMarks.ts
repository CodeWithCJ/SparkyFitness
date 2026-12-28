import {
  medicationDoseMarks as sharedDoseMarks,
  type DoseMarkEntry,
  type DoseMarkMedication,
  type MedicationDoseMark,
} from '@workspace/shared';
import { parseDateToTimestamp } from '@/utils/chartUtils';

/** A day on which at least one medication's dose started or changed, on a chart's axis. */
export interface MedicationMark extends MedicationDoseMark {
  timestamp: number;
}

/** The marks with their place on a date axis; `dayOf` moves one, or drops it with null. */
export function placeMedicationMarks(
  marks: readonly MedicationDoseMark[],
  dayOf: (date: string) => string | null = (date) => date
): MedicationMark[] {
  return marks.flatMap((mark) => {
    const day = dayOf(mark.date);
    const timestamp = day === null ? null : parseDateToTimestamp(day);
    return timestamp !== null && Number.isFinite(timestamp)
      ? [{ ...mark, timestamp }]
      : [];
  });
}

/** The days a logged medication's dose started or changed (shared `medicationDoseMarks`). */
export function medicationDoseMarks(
  entries: readonly DoseMarkEntry[],
  medications: readonly DoseMarkMedication[]
): MedicationMark[] {
  return placeMedicationMarks(sharedDoseMarks(entries, medications));
}

/**
 * The words written above a mark: the dose, or the medication's name when no
 * dose was recorded. With `withNames` (see `labelsCarryNames`) the name comes
 * first, so a dose is never read against the wrong medication.
 */
export function medicationMarkLabel(
  mark: MedicationDoseMark,
  withNames: boolean
): string {
  return mark.changes
    .map(({ name, dose }) => {
      if (!dose) return name;
      return withNames && name ? `${name} ${dose}` : dose;
    })
    .join(', ');
}

/** Whether the marks name more than one medication between them. */
export function marksNameSeveralMedications(
  marks: readonly MedicationDoseMark[]
): boolean {
  const ids = new Set(
    marks.flatMap((mark) => mark.changes.map((c) => c.medicationId))
  );
  return ids.size > 1;
}

/**
 * Plots narrower than this (the four-up body-metric cards, about 130px, and
 * the two-up ones, about 330px) write the dose only: a name and dose there
 * runs over the readings. The full-width charts (about 830px) and the
 * maximized view keep the name.
 */
const NAMED_LABEL_MIN_PLOT_WIDTH = 480;

/**
 * Whether a chart writes the medication's name before the dose: only when the
 * report's marks name more than one medication, and only where the plot is
 * wide enough to hold it.
 */
export function labelsCarryNames(
  severalMedications: boolean,
  plotWidth: number
): boolean {
  return severalMedications && plotWidth >= NAMED_LABEL_MIN_PLOT_WIDTH;
}

/**
 * How wide a label is at the 10px font the marks use, measured on the rendered
 * labels in the app's system font: about 5.6px a digit and under 5px for other
 * characters on average, so 5.7 and 5 keep it just above, plus a little room.
 */
export const labelWidth = (label: string) =>
  [...label].reduce((width, char) => width + (/\d/.test(char) ? 5.7 : 5), 2);
