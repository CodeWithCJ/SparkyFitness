/**
 * Who owns the exercises a built-in program import inserts while it is still
 * running.
 *
 * A built-in import promises that nothing was added when it fails, so it keeps
 * the ids it inserted and deletes them again. Meanwhile another request — the
 * MCP `import_free_exercise_db` action, say — can import the very same sheet
 * and be handed that row as its own saved exercise. Deleting it afterwards
 * would undo a request that already reported success.
 *
 * The import therefore records the exercises it may still take back, and a
 * request that is handed one of them notes that it now counts on it. The
 * rollback then leaves adopted exercises in place: an exercise that outlives a
 * failed file import is a far smaller surprise than one that disappears after
 * being reported as saved.
 */

/** Exercises a built-in import inserted and may still delete. */
const rollbackOwned = new Set<string>();

/** …of which another request was handed a copy while the import ran. */
const adopted = new Set<string>();

/** Called when a built-in import inserts an exercise it may later take back. */
export function markExerciseRollbackOwned(exerciseId: string): void {
  if (exerciseId) {
    rollbackOwned.add(exerciseId);
  }
}

/**
 * Called when a request is handed an exercise that already existed. Only an
 * exercise a live import may still delete needs protecting, so anything else
 * is left alone and the sets stay bounded by what is in flight.
 *
 * @returns whether this exercise now has to survive that import's rollback.
 */
export function noteExerciseAdopted(exerciseId: string): boolean {
  if (exerciseId && rollbackOwned.has(exerciseId)) {
    adopted.add(exerciseId);
    return true;
  }
  return false;
}

/** Whether a rollback has to leave this exercise alone. */
export function isExerciseAdopted(exerciseId: string): boolean {
  return adopted.has(exerciseId);
}

/**
 * Forget an exercise once its importer has no rollback pending for it any
 * more — the import finished, or it handled the rollback already.
 */
export function releaseExerciseRollbackOwnership(exerciseId: string): void {
  rollbackOwned.delete(exerciseId);
  adopted.delete(exerciseId);
}
