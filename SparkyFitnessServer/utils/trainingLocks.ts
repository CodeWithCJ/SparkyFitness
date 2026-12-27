import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { releaseWorkoutPresetLocks } from './workoutPresetLocks.js';

/** One lock per person for the training that a better week is weighed against. */
export function trainingLockKey(userId: string): string {
  return `training_week:${userId}`;
}

/**
 * Serializes a change of the run program with applying a better week: apply
 * works the suggestion out again and saves it under this lock, and the run
 * program writers take it too, so the program cannot change between the check
 * and the save. Take it before any plan template lock, never after.
 */
export async function withTrainingLock<T>(
  userId: string,
  run: () => Promise<T>
): Promise<T> {
  const key = trainingLockKey(userId);
  const client = await getClient(userId);
  let locked = false;
  let discard = false;
  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
    locked = true;
    return await run();
  } finally {
    if (locked) {
      try {
        await releaseWorkoutPresetLocks(client, [key]);
      } catch (error) {
        // A lock that could not be released must not outlive its connection.
        discard = true;
        log('error', 'Failed to release the training advisory lock:', error);
      }
    }
    if (discard) client.release(true);
    else client.release();
  }
}
