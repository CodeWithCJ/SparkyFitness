import {
  assignEntriesToDues,
  doseSlotKey,
  getDueDosesForDate,
  type MedicationDetail,
  type MedicationEntry,
  type SharedScheduleRule,
} from '@workspace/shared';

/** A scheduled dose slot on a given day, as produced by getDueDosesForDate. */
export interface DueDose {
  medication: MedicationDetail;
  schedule: SharedScheduleRule & { id: string };
}

/**
 * Finds the entry logged for one scheduled dose slot of a day. A null
 * `scheduleId` (a reminder stored before slots had ids) finds the
 * medication's first entry logged without a slot.
 */
export type DoseEntryLookup = (
  medicationId: string,
  scheduleId: string | null
) => MedicationEntry | undefined;

/**
 * Matches a day's entries to that day's dose slots, each entry to at most one
 * slot, with the shared `assignEntriesToDues`: an entry logged without a slot
 * (from the web, the API or a Shortcut) fills the slot nearest the time it was
 * taken, never every slot of the medication.
 *
 * `medications` must hold the medications whose slots are looked up (others
 * do not change how these are matched). While they are unknown, or for a slot
 * not due on `date`, only an entry that names the slot is found.
 */
export function doseEntryLookup(
  medications: readonly MedicationDetail[] | null | undefined,
  entries: readonly MedicationEntry[] | null | undefined,
  date: string,
  timezone: string
): DoseEntryLookup {
  const dayEntries = (entries ?? []).filter(
    (e) => e.entry_date.slice(0, 10) === date
  );
  const dues = medications
    ? getDueDosesForDate([...medications], date, timezone)
    : [];
  const assigned = assignEntriesToDues(dues, dayEntries, timezone);
  return (medicationId, scheduleId) => {
    if (!scheduleId) {
      // Prefer a taken or skipped entry, as `isDoseLogged` reads only those.
      const slotless = dayEntries.filter(
        (e) => e.medication_id === medicationId && !e.schedule_id
      );
      return (
        slotless.find((e) => e.status === 'taken' || e.status === 'skipped') ??
        slotless[0]
      );
    }
    return (
      assigned.get(doseSlotKey(medicationId, scheduleId)) ??
      dayEntries.find(
        (e) =>
          e.medication_id === medicationId &&
          e.schedule_id === scheduleId &&
          e.status !== 'prn_taken'
      )
    );
  };
}

export type DoseSlotStatus = 'pending' | 'taken' | 'skipped';

/** Maps a slot's matched entry (if any) to its display status. */
export function doseSlotStatus(
  entry: MedicationEntry | undefined
): DoseSlotStatus {
  if (entry?.status === 'taken' || entry?.status === 'prn_taken')
    return 'taken';
  if (entry?.status === 'skipped') return 'skipped';
  return 'pending';
}

/** True when the dose slot already has a terminal (taken or skipped) entry. */
export function isDoseLogged(
  lookup: DoseEntryLookup,
  medicationId: string,
  scheduleId: string | null
): boolean {
  const status = lookup(medicationId, scheduleId)?.status;
  return status === 'taken' || status === 'skipped';
}

/** A set of dose slots that share a schedule time of day. */
export interface TimeGroup {
  /** Schedule time of day (HH:MM:SS), or null for time-less schedules. */
  time: string | null;
  dues: DueDose[];
  pending: DueDose[];
}

/**
 * Group dose slots by their schedule time of day and compute the pending
 * subset for each group, sorted chronologically with time-less slots last.
 * Shared by the dashboard card and the "take at once" card so the grouping
 * and pending-count logic live in exactly one place.
 */
export function groupDosesByTime(
  dues: DueDose[],
  entryForDue: (due: DueDose) => MedicationEntry | undefined
): TimeGroup[] {
  const byTime = new Map<string | null, DueDose[]>();
  for (const due of dues) {
    const time = due.schedule.time_of_day ?? '';
    const key = time === '' ? null : time;
    const list = byTime.get(key) ?? [];
    list.push(due);
    byTime.set(key, list);
  }
  return [...byTime.entries()]
    .map(([time, duesInGroup]) => ({
      time,
      dues: duesInGroup,
      pending: duesInGroup.filter(
        (d) => doseSlotStatus(entryForDue(d)) === 'pending'
      ),
    }))
    .sort((a, b) => {
      if (a.time == null) return 1;
      if (b.time == null) return -1;
      return a.time.localeCompare(b.time);
    });
}
