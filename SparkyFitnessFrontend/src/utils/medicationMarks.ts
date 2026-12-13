import { parseDateToTimestamp } from '@/utils/chartUtils';
import type { Medication, MedicationEntry } from '@/types/medications';

/** One medication whose dose started or changed on a mark's day. */
interface MedicationDoseChange {
  medicationId: string;
  name: string;
  /** The dose taken, ready to show, when one was recorded. */
  dose: string | null;
}

/** A day on which at least one medication's dose started or changed. */
export interface MedicationMark {
  date: string;
  timestamp: number;
  changes: MedicationDoseChange[];
}

type DoseEntry = Pick<
  MedicationEntry,
  | 'medication_id'
  | 'schedule_id'
  | 'entry_type'
  | 'status'
  | 'taken_at'
  | 'entry_date'
  | 'med_name_snapshot'
  | 'dose_amount_snapshot'
  | 'dose_unit_snapshot'
>;

const isTaken = (entry: DoseEntry) =>
  entry.status === 'taken' || entry.status === 'prn_taken';

const doseAmount = (entry: DoseEntry): number | null => {
  const raw: unknown = entry.dose_amount_snapshot;
  if (raw === null || raw === undefined || raw === '') return null;
  const amount = Number(raw);
  return Number.isFinite(amount) ? amount : null;
};

const doseUnit = (entry: DoseEntry) => (entry.dose_unit_snapshot ?? '').trim();

const doseText = (amount: number, unit: string) => {
  const value = Number(amount.toFixed(3)).toString();
  return unit ? `${value} ${unit}` : value;
};

/**
 * The days a logged medication's dose started or changed, oldest first: each
 * medication's first taken dose, and every later taken dose whose amount or unit
 * differs from the last one recorded on the same schedule. Skipped and snoozed
 * entries are not doses, and a dose logged without an amount neither starts a
 * change nor ends one. Marks for several medications on the same day share one
 * mark.
 */
export function medicationDoseMarks(
  entries: readonly DoseEntry[],
  medications: readonly Pick<Medication, 'id' | 'name' | 'display_name'>[]
): MedicationMark[] {
  const names = new Map(
    medications.map((medication) => [
      medication.id,
      medication.display_name || medication.name,
    ])
  );
  const byMedication = new Map<string, DoseEntry[]>();
  for (const entry of entries) {
    if (!isTaken(entry) || !entry.entry_date) continue;
    const doses = byMedication.get(entry.medication_id) ?? [];
    doses.push(entry);
    byMedication.set(entry.medication_id, doses);
  }

  const byDate = new Map<string, MedicationDoseChange[]>();
  const add = (date: string, change: MedicationDoseChange) => {
    const changes = byDate.get(date) ?? [];
    changes.push(change);
    byDate.set(date, changes);
  };

  for (const [medicationId, doses] of byMedication) {
    doses.sort(
      (a, b) =>
        a.entry_date.localeCompare(b.entry_date) ||
        (a.taken_at ?? '').localeCompare(b.taken_at ?? '')
    );
    const name =
      names.get(medicationId) ||
      doses[doses.length - 1]?.med_name_snapshot ||
      '';
    type Dose = { amount: number; unit: string };
    const differs = (a: Dose, b: Dose) =>
      Math.abs(a.amount - b.amount) > 1e-9 ||
      a.unit.toLowerCase() !== b.unit.toLowerCase();
    // Each schedule (and the injection log) is its own series: a morning and an
    // evening dose of different sizes are a regimen, not a change every time.
    // A series' first dose is compared with the medication's latest dose, so a
    // schedule replaced by one with another dose still counts as a change.
    const lastBySeries = new Map<string, Dose>();
    let lastAny: Dose | null = null;
    doses.forEach((entry, index) => {
      const amount = doseAmount(entry);
      const unit = doseUnit(entry);
      const series = `${entry.schedule_id ?? ''}|${entry.entry_type ?? 'entry'}`;
      const date = entry.entry_date.slice(0, 10);
      if (amount === null) {
        if (index === 0) add(date, { medicationId, name, dose: null });
        return;
      }
      const current = { amount, unit };
      const previous = lastBySeries.get(series) ?? lastAny;
      if (index === 0 || (previous !== null && differs(current, previous))) {
        const dose = doseText(amount, unit);
        const sameDay = byDate.get(date) ?? [];
        if (
          !sameDay.some(
            (c) => c.medicationId === medicationId && c.dose === dose
          )
        ) {
          add(date, { medicationId, name, dose });
        }
      }
      lastBySeries.set(series, current);
      lastAny = current;
    });
  }

  return [...byDate.entries()]
    .map(([date, changes]) => ({
      date,
      timestamp: parseDateToTimestamp(date),
      changes,
    }))
    .filter(
      (mark): mark is MedicationMark =>
        mark.timestamp !== null && Number.isFinite(mark.timestamp)
    )
    .sort((a, b) => a.timestamp - b.timestamp);
}

/**
 * The words written above a mark: the dose, or the medication's name when no
 * dose was recorded. When the marks shown belong to more than one medication,
 * the name always comes first so a dose is never read against the wrong one.
 */
export function medicationMarkLabel(
  mark: MedicationMark,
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
  marks: readonly MedicationMark[]
): boolean {
  const ids = new Set(
    marks.flatMap((mark) => mark.changes.map((c) => c.medicationId))
  );
  return ids.size > 1;
}

/** Roughly how wide a label is at the 10px font the marks use. */
const labelWidth = (label: string) => label.length * 5.5 + 4;

/**
 * Where each mark's label goes, and whether there is room for it. Every mark
 * keeps its line; a label that would run into a later one is left out, and the
 * later one wins because the newest dose is the one still in force.
 */
export function layoutMarkLabels<T extends { x: number; label: string }>(
  marks: readonly T[],
  area: { x: number; width: number }
): Array<T & { labelX: number; showLabel: boolean }> {
  const right = area.x + area.width;
  let nextLabelStart = right;
  const laidOut: Array<T & { labelX: number; showLabel: boolean }> = [];
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index]!;
    const width = labelWidth(mark.label);
    const labelX = Math.max(area.x, Math.min(mark.x + 3, right - width));
    const showLabel = labelX + width <= nextLabelStart;
    if (showLabel) nextLabelStart = labelX - 2;
    laidOut.push({ ...mark, labelX, showLabel });
  }
  return laidOut.reverse();
}
