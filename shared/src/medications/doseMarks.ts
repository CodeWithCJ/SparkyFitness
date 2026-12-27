import type {
  Medication,
  MedicationEntry,
  MedicationSchedule,
} from './contracts.ts';
import { calculateTotalMedicationDose } from './format.ts';

// The days a medication started, its dose changed or it stopped, for marking on a chart.
// Dates only: nothing here says a medication caused what a chart shows.

/** What happened to one medication on a mark's day. */
export interface MedicationDoseMarkChange {
  medicationId: string;
  name: string;
  kind: 'start' | 'change' | 'stop';
  /** The dose taken, ready to show, when one was recorded. */
  dose: string | null;
}

/** A calendar day on which at least one medication started, changed or stopped. */
export interface MedicationDoseMark {
  date: string;
  changes: MedicationDoseMarkChange[];
}

export type DoseMarkEntry = Pick<
  MedicationEntry,
  | 'schedule_id'
  | 'entry_type'
  | 'status'
  | 'taken_at'
  | 'entry_date'
  | 'med_name_snapshot'
  | 'dose_amount_snapshot'
  | 'dose_unit_snapshot'
  | 'strength_value_snapshot'
  | 'strength_unit_snapshot'
> & { medication_id: string | null };

export type DoseMarkMedication = Pick<
  Medication,
  'id' | 'name' | 'display_name'
> & {
  is_active?: boolean;
  schedules?: readonly Partial<
    Pick<MedicationSchedule, 'start_date' | 'end_date' | 'active'>
  >[];
};

interface Dose {
  amount: number | null;
  unit: string;
  strength: number | null;
  strengthUnit: string;
}

/** Units that already say how much of the drug was taken, whatever one unit holds. */
const ACTIVE_AMOUNT_UNITS = new Set([
  'mg',
  'mcg',
  'µg',
  'μg',
  'ug',
  'g',
  'iu',
  'unit',
  'units',
  'meq',
]);

const finite = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
};

const sameUnit = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const sameAmount = (a: number, b: number) => Math.abs(a - b) <= 1e-9;

function doseOf(entry: DoseMarkEntry): Dose {
  return {
    amount: finite(entry.dose_amount_snapshot),
    unit: (entry.dose_unit_snapshot ?? '').trim(),
    strength: finite(entry.strength_value_snapshot),
    strengthUnit: (entry.strength_unit_snapshot ?? '').trim(),
  };
}

const isActiveAmount = (dose: Dose) =>
  ACTIVE_AMOUNT_UNITS.has(dose.unit.toLowerCase());

/** The drug taken in all (two 10 mg tablets are 20 mg), when the log can tell. */
function activeAmount(dose: Dose): { amount: number; unit: string } | null {
  if (dose.amount !== null && isActiveAmount(dose)) {
    return { amount: dose.amount, unit: dose.unit };
  }
  const total = calculateTotalMedicationDose({
    dose_amount: dose.amount,
    dose_unit: dose.unit,
    strength_value: dose.strength,
    strength_unit: dose.strengthUnit,
  });
  return total ? { amount: total.totalAmount, unit: total.totalUnit } : null;
}

function differs(current: Dose, previous: Dose): boolean {
  const now = activeAmount(current);
  const before = activeAmount(previous);
  if (now && before) {
    return (
      !sameAmount(now.amount, before.amount) || !sameUnit(now.unit, before.unit)
    );
  }
  if (
    current.amount !== null &&
    previous.amount !== null &&
    (!sameAmount(current.amount, previous.amount) ||
      !sameUnit(current.unit, previous.unit))
  ) {
    return true;
  }
  return (
    !isActiveAmount(current) &&
    current.strength !== null &&
    previous.strength !== null &&
    (!sameAmount(current.strength, previous.strength) ||
      !sameUnit(current.strengthUnit, previous.strengthUnit))
  );
}

const quantity = (amount: number, unit: string) => {
  const value = Number(amount.toFixed(3)).toString();
  return unit ? `${value} ${unit}` : value;
};

function doseText(dose: Dose): string | null {
  const active = activeAmount(dose);
  if (active) return quantity(active.amount, active.unit);
  const strength =
    dose.strength !== null && !isActiveAmount(dose)
      ? quantity(dose.strength, dose.strengthUnit)
      : null;
  if (dose.amount === null) return strength;
  const taken = quantity(dose.amount, dose.unit);
  return strength ? `${taken} (${strength})` : taken;
}

/**
 * What a dose leaves unsaid is taken from the one before it. An unknown strength is only
 * carried over while the amount taken stays the same: two tablets are not two of the last
 * strength known for one.
 */
function carriedOver(current: Dose, previous: Dose | null): Dose {
  if (previous === null) return current;
  const amount =
    current.amount === null
      ? { amount: previous.amount, unit: previous.unit }
      : { amount: current.amount, unit: current.unit };
  const sameTaken =
    current.amount === null ||
    (previous.amount !== null &&
      sameAmount(current.amount, previous.amount) &&
      sameUnit(current.unit, previous.unit));
  const strength =
    current.strength !== null || !sameTaken
      ? { strength: current.strength, strengthUnit: current.strengthUnit }
      : { strength: previous.strength, strengthUnit: previous.strengthUnit };
  return { ...amount, ...strength };
}

/** A taken time as text; a database row carries a Date, a serialized one a string. */
const takenStamp = (value: unknown): string =>
  value instanceof Date
    ? Number.isNaN(value.getTime())
      ? ''
      : value.toISOString()
    : typeof value === 'string'
      ? value
      : '';

const dayOf = (value: string | null | undefined): string | null =>
  value ? value.slice(0, 10) : null;

/** The last day of a medication whose schedules have all ended before `today`. */
function lastScheduleEnd(
  medication: DoseMarkMedication,
  today: string
): string | null {
  const ends = (medication.schedules ?? [])
    .filter((s) => s.active !== false)
    .map((s) => dayOf(s.end_date));
  const past = ends.filter((d): d is string => d !== null && d < today).sort();
  const last = past[past.length - 1];
  return last !== undefined && past.length === ends.length ? last : null;
}

/** Whether every schedule of the medication ended before `today`, so the course is over. */
export function schedulesEnded(
  medication: DoseMarkMedication,
  today: string
): boolean {
  return lastScheduleEnd(medication, today) !== null;
}

/** The day a medication ended: its schedules ran out, or it was turned off. */
function stopDay(
  medication: DoseMarkMedication,
  lastDose: string | null,
  today: string
): string | null {
  const lastEnd = lastScheduleEnd(medication, today);
  if (lastEnd !== null) {
    return lastDose !== null && lastDose > lastEnd ? lastDose : lastEnd;
  }
  // Turning a medication off keeps no date of its own; the last dose is the evidence.
  return medication.is_active === false ? lastDose : null;
}

/**
 * The days a logged medication's dose started or changed, oldest first: each
 * medication's first taken dose, and every later taken dose that differs from the last
 * one recorded on the same schedule, in amount, unit or tablet strength. Two 10 mg
 * tablets replaced by one of 20 mg are the same dose. Skipped and snoozed entries are
 * not doses, and a dose logged without an amount or a strength neither starts a change
 * nor ends one. Marks for several medications on the same day share one mark.
 *
 * With `lifecycle` a schedule's start counts when it is earlier than the first logged
 * dose (or none was logged), and a medication that ended before `today` or was turned
 * off is marked on its last day.
 */
export function medicationDoseMarks(
  entries: readonly DoseMarkEntry[],
  medications: readonly DoseMarkMedication[],
  lifecycle?: { today: string }
): MedicationDoseMark[] {
  const byId = new Map(medications.map((m) => [m.id, m]));
  const byMedication = new Map<string, DoseMarkEntry[]>();
  for (const entry of entries) {
    const taken = entry.status === 'taken' || entry.status === 'prn_taken';
    if (!taken || !entry.entry_date || !entry.medication_id) continue;
    const doses = byMedication.get(entry.medication_id) ?? [];
    doses.push(entry);
    byMedication.set(entry.medication_id, doses);
  }

  const byDate = new Map<string, MedicationDoseMarkChange[]>();
  const add = (date: string, change: MedicationDoseMarkChange) => {
    const changes = byDate.get(date) ?? [];
    const repeated = changes.some(
      (c) =>
        c.medicationId === change.medicationId &&
        c.dose === change.dose &&
        (c.kind === 'stop') === (change.kind === 'stop')
    );
    if (repeated) return;
    changes.push(change);
    byDate.set(date, changes);
  };

  const ids = new Set(byMedication.keys());
  if (lifecycle) for (const id of byId.keys()) ids.add(id);

  for (const medicationId of ids) {
    const medication = byId.get(medicationId);
    const doses = (byMedication.get(medicationId) ?? []).sort(
      (a, b) =>
        a.entry_date.localeCompare(b.entry_date) ||
        takenStamp(a.taken_at).localeCompare(takenStamp(b.taken_at))
    );
    const name =
      medication?.display_name ||
      medication?.name ||
      doses[doses.length - 1]?.med_name_snapshot ||
      '';
    const firstDose = dayOf(doses[0]?.entry_date);
    const lastDose = dayOf(doses[doses.length - 1]?.entry_date);

    let startedEarlier = false;
    if (lifecycle && medication) {
      const scheduled = (medication.schedules ?? [])
        .map((s) => dayOf(s.start_date))
        .filter((d): d is string => d !== null && d <= lifecycle.today)
        .sort()[0];
      if (
        scheduled !== undefined &&
        (firstDose === null || scheduled < firstDose)
      ) {
        startedEarlier = true;
        add(scheduled, { medicationId, name, kind: 'start', dose: null });
      }
      const stopped = stopDay(medication, lastDose, lifecycle.today);
      if (stopped !== null) {
        add(stopped, { medicationId, name, kind: 'stop', dose: null });
      }
    }

    // Each schedule (and the injection log) is its own series: a morning and an
    // evening dose of different sizes are a regimen, not a change every time.
    // A series' first dose is compared with the medication's latest dose, so a
    // schedule replaced by one with another dose still counts as a change.
    const lastBySeries = new Map<string, Dose>();
    let lastAny: Dose | null = null;
    doses.forEach((entry, index) => {
      const date = entry.entry_date.slice(0, 10);
      const kind = date === firstDose && !startedEarlier ? 'start' : 'change';
      const current = doseOf(entry);
      const starts = index === 0 && !startedEarlier;
      if (current.amount === null && current.strength === null) {
        if (starts) add(date, { medicationId, name, kind, dose: null });
        return;
      }
      const series = `${entry.schedule_id ?? ''}|${entry.entry_type ?? 'entry'}`;
      const previous = lastBySeries.get(series) ?? lastAny;
      if (starts || (previous !== null && differs(current, previous))) {
        add(date, { medicationId, name, kind, dose: doseText(current) });
      }
      const known = carriedOver(current, previous);
      lastBySeries.set(series, known);
      lastAny = known;
    });
  }

  return [...byDate.entries()]
    .map(([date, changes]) => ({ date, changes }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Where each mark's label goes, and whether there is room for it. Every mark
 * keeps its line; a label that would run into a later one is left out, and the
 * later one wins because the newest dose is the one still in force.
 */
export function layoutMarkLabels<T extends { x: number; label: string }>(
  marks: readonly T[],
  area: { x: number; width: number },
  widthOf: (label: string) => number
): Array<T & { labelX: number; showLabel: boolean }> {
  const right = area.x + area.width;
  let nextLabelStart = right;
  const laidOut: Array<T & { labelX: number; showLabel: boolean }> = [];
  for (let index = marks.length - 1; index >= 0; index--) {
    const mark = marks[index]!;
    const width = widthOf(mark.label);
    const labelX = Math.max(area.x, Math.min(mark.x + 3, right - width));
    const showLabel = labelX + width <= nextLabelStart;
    if (showLabel) nextLabelStart = labelX - 2;
    laidOut.push({ ...mark, labelX, showLabel });
  }
  return laidOut.reverse();
}
