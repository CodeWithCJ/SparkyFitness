import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';

/**
 * The advisory lock key for one workout preset. Integer IDs are canonicalised
 * ("07" and 7 share one key) so full saves, incremental additions, deletions
 * and plan expansion all serialize on the same preset.
 */
export function workoutPresetLockKey(presetId: number | string): string {
  const raw =
    typeof presetId === 'number' ? String(presetId) : String(presetId).trim();
  if (/^\d+$/.test(raw)) {
    return `workout_preset:${raw.replace(/^0+(?=\d)/, '')}`;
  }
  return `workout_preset:${String(presetId)}`;
}

/** Unique, sorted lock keys for the given preset IDs (sorted to avoid deadlocks). */
export function getWorkoutPresetLockKeys(
  presetIds: ReadonlyArray<number | string | null | undefined>
): string[] {
  return [
    ...new Set(
      presetIds
        .filter(
          (id): id is number | string =>
            id !== null &&
            id !== undefined &&
            (typeof id !== 'string' || id.trim() !== '')
        )
        .map(workoutPresetLockKey)
    ),
  ].sort();
}

/** Releases session advisory locks in reverse acquisition order. */
export async function releaseWorkoutPresetLocks(
  client: PoolClient,
  keys: readonly string[]
): Promise<void> {
  let firstError: unknown = null;
  for (const key of [...keys].reverse()) {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key]);
    } catch (error) {
      if (firstError === null) firstError = error;
    }
  }
  if (firstError !== null) throw firstError;
}

/**
 * Holds session advisory locks for every preset a plan references while `run`
 * validates the expansion snapshot, persists or deletes the plan, and generates
 * its entries. Preset edits use the same transaction-scoped keys, so they
 * cannot change the set count between validation and generation.
 */
export async function withWorkoutPresetSessionLocks<T>(
  userId: string | null | undefined,
  presetIds: ReadonlyArray<number | string | null | undefined>,
  run: (locksHeld: boolean) => Promise<T>
): Promise<T> {
  const keys = getWorkoutPresetLockKeys(presetIds);
  if (keys.length === 0) return run(false);
  const client = await getClient(userId);
  const acquired: string[] = [];
  let releaseFailed = false;
  try {
    for (const key of keys) {
      await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
      acquired.push(key);
    }
    return await run(true);
  } finally {
    if (acquired.length > 0) {
      try {
        await releaseWorkoutPresetLocks(client, acquired);
      } catch (error) {
        releaseFailed = true;
        log(
          'error',
          'Failed to release workout preset session advisory locks:',
          error
        );
      }
    }
    client.release(releaseFailed ? true : undefined);
  }
}
