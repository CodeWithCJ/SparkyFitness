/**
 * Raised when a medication entry names a medication or schedule the caller does
 * not own, so no row is written (RLS only checks the entry's own user_id and the
 * foreign keys ignore it). Kept out of the repository module so route and tool
 * tests that mock the repository can still use it.
 */
export class MedicationEntryReferenceError extends Error {
  constructor(
    public readonly reason: 'medication_not_found' | 'schedule_mismatch'
  ) {
    super(
      reason === 'medication_not_found'
        ? 'Medication not found'
        : 'Schedule does not belong to this medication'
    );
    this.name = 'MedicationEntryReferenceError';
  }
}
