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

/**
 * Raised when a write carried a precondition (the status the caller observed)
 * that the stored row no longer satisfies at commit time: another writer
 * decided this dose first. The route answers 409 so the caller can treat the
 * slot as unchanged instead of overwriting the newer decision.
 */
export class MedicationEntryConflictError extends Error {
  constructor(public readonly reason: 'status_conflict') {
    super('Dose changed since it was read; reload before logging again');
    this.name = 'MedicationEntryConflictError';
  }
}

/**
 * Raised when a dose write would complete a deferred supplement row whose
 * nutrients belong to a food diary the signed-in person cannot access:
 * nothing is written. The route answers 403 with this message, and the chat
 * tools layer maps the 42501 code to its standard not-allowed answer.
 */
export class MedicationEntryDiaryAccessError extends Error {
  /** SQLSTATE-style code so isPermissionDenied maps it to not-allowed. */
  readonly code = '42501';

  constructor() {
    super(
      'Managing supplement doses requires food diary access for this profile.'
    );
    this.name = 'MedicationEntryDiaryAccessError';
  }
}
