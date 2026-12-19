/**
 * The advisory lock key for one exercise, taken shared while a diary entry
 * copies the exercise and exclusively while its entries' copy changes
 * (volume counting, muscles, a merge). The ID is lowercased so every
 * spelling of the same UUID meets on one key.
 */
export function exerciseLockKey(exerciseId: string): string {
  return `exercise-load-convention:${String(exerciseId).toLowerCase()}`;
}
