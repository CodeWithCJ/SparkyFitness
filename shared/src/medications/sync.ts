/**
 * Rules for medication doses imported from a health store.
 *
 * Apple Health's Medications API (iOS 26+) is read-only: it gives the tracked
 * medications and the doses the person logged, and never accepts a dose back.
 * A dose logged in Sparky and the same dose logged in the health store are
 * rarely stamped at the same second, so a plain upsert by record id would
 * count one dose twice — and for a supplement that doubles its nutrients.
 * Both apps therefore use one rule: an imported dose covered by a manual dose
 * of the same family within {@link SYNCED_DOSE_MERGE_WINDOW_MINUTES} is the
 * same dose and is not written again.
 */

/** `medications.source` / `medication_entries.source` for an imported row. */
export const SYNCED_MEDICATION_SOURCE = 'apple_health';

/**
 * A manual dose within this many minutes of an imported one is the same
 * intake, not a second one. Ten minutes matches the toothbrushing rule
 * (`oralCareSessionsCoveredBySync`): long enough for one log in each app,
 * short enough that two real doses are kept apart.
 */
export const SYNCED_DOSE_MERGE_WINDOW_MINUTES = 10;

/** `taken` and `prn_taken` both mean the dose was taken. */
export type DoseStatusFamily = 'taken' | 'skipped' | 'snoozed';

export function doseStatusFamily(status: string): DoseStatusFamily | null {
  switch (status) {
    case 'taken':
    case 'prn_taken':
      return 'taken';
    case 'skipped':
      return 'skipped';
    case 'snoozed':
      return 'snoozed';
    default:
      return null;
  }
}

/** The fields the duplicate check reads from a stored dose. */
export interface DoseForDuplicateCheck {
  medication_id: string | null;
  status: string;
  taken_at: string | Date;
  source?: string | null;
}

/** True for a row this app imported from a health store. */
export function isSyncedDose(entry: { source?: string | null }): boolean {
  return entry.source === SYNCED_MEDICATION_SOURCE;
}

/**
 * Same medication, same status family, within the window. The source direction
 * is checked by each caller, so this never decides which row is the copy.
 */
const isSameDoseWithinWindow = (
  a: DoseForDuplicateCheck,
  b: DoseForDuplicateCheck,
  windowMs: number
): boolean => {
  if (a.medication_id !== b.medication_id) return false;
  const family = doseStatusFamily(a.status);
  if (family === null || doseStatusFamily(b.status) !== family) return false;
  const aMs = new Date(a.taken_at).getTime();
  const bMs = new Date(b.taken_at).getTime();
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return false;
  return Math.abs(aMs - bMs) <= windowMs;
};

/**
 * Whether `synced` is already covered by one of `existing` manual doses.
 *
 * A stored dose that came from the same health store is never a manual copy,
 * so it is ignored here: the upsert by record id already keeps one row per
 * imported sample.
 */
export function isDuplicateOfSyncedDose(
  synced: DoseForDuplicateCheck,
  existing: readonly DoseForDuplicateCheck[],
  windowMinutes: number = SYNCED_DOSE_MERGE_WINDOW_MINUTES
): boolean {
  const windowMs = windowMinutes * 60_000;
  return existing.some(
    (entry) =>
      !isSyncedDose(entry) && isSameDoseWithinWindow(synced, entry, windowMs)
  );
}

/**
 * Whether a dose logged by hand is the same intake as one of `existing`
 * imported doses. The mirror of {@link isDuplicateOfSyncedDose}: here the
 * stored rows are the imported ones, so only a synced row can match. The
 * manual log then updates that row instead of adding a second one.
 */
export function isManualDuplicateOfSyncedDose(
  manual: DoseForDuplicateCheck,
  existing: readonly DoseForDuplicateCheck[],
  windowMinutes: number = SYNCED_DOSE_MERGE_WINDOW_MINUTES
): boolean {
  const windowMs = windowMinutes * 60_000;
  return existing.some(
    (entry) =>
      isSyncedDose(entry) && isSameDoseWithinWindow(manual, entry, windowMs)
  );
}
