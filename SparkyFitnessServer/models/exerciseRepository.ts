import { getClient } from '../db/poolManager.js';
import { exerciseLockKey } from '../utils/exerciseLockKey.js';
import exerciseDb from './exercise.js';
import exerciseEntryDb from './exerciseEntry.js';
const templateDbPath = './exerciseTemplate.js';
const { default: exerciseTemplateDb } = await import(templateDbPath);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function getExercisesNeedingReview(userId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    const result = await client.query(
      `SELECT DISTINCT ON (ee.exercise_id)
          ee.exercise_id,
          e.name AS exercise_name,
          e.calories_per_hour AS exercise_calories_per_hour,
          e.updated_at AS exercise_updated_at,
          ee.created_at AS entry_created_at,
          e.user_id AS exercise_owner_id
       FROM exercise_entries ee
       JOIN exercises e ON ee.exercise_id = e.id
       WHERE ee.user_id = $1
         AND e.updated_at > ee.created_at -- Exercise has been updated since the entry was created
         AND NOT EXISTS (
             SELECT 1 FROM user_ignored_updates uiu
             WHERE uiu.user_id = $1
               AND uiu.variant_id = ee.exercise_id -- Using exercise_id as variant_id for exercises
               AND uiu.ignored_at_timestamp = e.updated_at
         )
       ORDER BY ee.exercise_id, ee.created_at DESC`,
      [userId]
    );
    return result.rows;
  } finally {
    client.release();
  }
}
/** The library fields an exercise's diary entries copy, refreshed together. */
interface ExerciseEntrySnapshotUpdate {
  exercise_name: string;
  calories_per_hour: number | null;
  modality: string | null;
  health_activity_type: string | null;
  /** Omitted or null keeps each entry's stored convention. */
  load_convention?: string | null;
}
async function updateExerciseEntriesSnapshot(
  userId: string,
  exerciseId: string,
  newSnapshotData: ExerciseEntrySnapshotUpdate
) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query('BEGIN');
    // The caller read the exercise's volume counting a moment ago and another
    // request may have changed it since. Take the exercise's lock first, as
    // updateExercise does, and take the value from the locked row, so the
    // refresh can never put an older one back on the entries.
    let loadConvention = newSnapshotData.load_convention ?? null;
    if (loadConvention !== null) {
      await client.query(
        'SELECT pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))',
        [exerciseLockKey(exerciseId)]
      );
      const current = await client.query(
        'SELECT load_convention FROM exercises WHERE id = $1',
        [exerciseId]
      );
      loadConvention = current.rows[0]?.load_convention ?? loadConvention;
    }
    const result = await client.query(
      `UPDATE exercise_entries
       SET
          exercise_name = $1,
          calories_per_hour = $2,
          modality = $3,
          health_activity_type = $6,
          load_convention = COALESCE($7, load_convention)
       WHERE user_id = $4 AND exercise_id = $5
       RETURNING id`,
      [
        newSnapshotData.exercise_name,
        newSnapshotData.calories_per_hour,
        newSnapshotData.modality,
        userId,
        exerciseId,
        newSnapshotData.health_activity_type ?? null,
        loadConvention,
      ]
    );
    await client.query('COMMIT');
    return result.rowCount;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function clearUserIgnoredUpdate(userId: any, variantId: any) {
  const client = await getClient(userId); // User-specific operation
  try {
    await client.query(
      `DELETE FROM user_ignored_updates
       WHERE user_id = $1 AND variant_id = $2`,
      [userId, variantId]
    );
  } finally {
    client.release();
  }
}
export const deleteExerciseAndDependencies =
  exerciseDb.deleteExerciseAndDependencies;
export const getExerciseDeletionImpact = exerciseDb.getExerciseDeletionImpact;
export { getExercisesNeedingReview };
export { updateExerciseEntriesSnapshot };
export { clearUserIgnoredUpdate };
export default {
  ...exerciseDb,
  ...exerciseEntryDb,
  ...exerciseTemplateDb,
  getExercisesNeedingReview,
  updateExerciseEntriesSnapshot,
  clearUserIgnoredUpdate,
  deleteExerciseAndDependencies,
  getExerciseDeletionImpact,
};
