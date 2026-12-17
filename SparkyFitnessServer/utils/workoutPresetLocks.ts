import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';

export interface WorkoutPresetSessionLockContext {
  /** Client holding the session advisory locks, or null when none are held. */
  client: PoolClient | null;
  /** Canonical lock keys held by this callback. */
  heldLockKeys: readonly string[];
}

// Lock-holding plan writes reuse one client for validation, the update
// transaction and generation. Bound how many run at once so a burst cannot pin
// every connection in the shared app pool; waiters sit in JS before any
// connection is checked out. One account may hold at most one slot.
const MAX_CONCURRENT_LOCKED_PLAN_WRITES = 2;
let activeLockedPlanWrites = 0;
const activeOrQueuedUsers = new Set<string>();
const lockWaiters: Array<() => void> = [];

async function acquireLockedPlanSlot(userKey: string): Promise<() => void> {
  if (activeOrQueuedUsers.has(userKey)) {
    throw Object.assign(
      new Error(
        'Another workout plan change is already in progress. Please try again shortly.'
      ),
      { status: 429 }
    );
  }
  activeOrQueuedUsers.add(userKey);
  try {
    while (activeLockedPlanWrites >= MAX_CONCURRENT_LOCKED_PLAN_WRITES) {
      await new Promise<void>((resolve) => lockWaiters.push(resolve));
    }
    activeLockedPlanWrites += 1;
  } catch (error) {
    activeOrQueuedUsers.delete(userKey);
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLockedPlanWrites = Math.max(0, activeLockedPlanWrites - 1);
    activeOrQueuedUsers.delete(userKey);
    const next = lockWaiters.shift();
    if (next) next();
  };
}

/**
 * The advisory lock key for one workout preset. Integer input PostgreSQL
 * accepts ("07", "+7", " 7 ") is canonicalised onto the numeric row ID so full
 * saves, incremental additions, deletions and plan expansion all serialize on
 * the same preset.
 */
export function workoutPresetLockKey(presetId: number | string): string {
  const raw =
    typeof presetId === 'number' ? String(presetId) : String(presetId).trim();
  const match = /^([+-]?)(\d+)$/.exec(raw);
  if (match) {
    const sign = match[1] === '-' ? '-' : '';
    const digits = match[2].replace(/^0+(?=\d)/, '');
    const negative = sign === '-' && digits !== '0' ? '-' : '';
    return `workout_preset:${negative}${digits}`;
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
 * cannot change the set count between validation and generation. The lock
 * client is passed to `run` so the work reuses it instead of pinning extra
 * pooled connections.
 */
export async function withWorkoutPresetSessionLocks<T>(
  userId: string | null | undefined,
  presetIds: ReadonlyArray<number | string | null | undefined>,
  run: (context: WorkoutPresetSessionLockContext) => Promise<T>
): Promise<T> {
  const keys = getWorkoutPresetLockKeys(presetIds);
  if (keys.length === 0) {
    return run({ client: null, heldLockKeys: [] });
  }
  const releaseSlot = await acquireLockedPlanSlot(
    userId === null || userId === undefined ? 'anonymous' : String(userId)
  );
  let client: PoolClient | null = null;
  try {
    const lockClient = await getClient(userId);
    client = lockClient;
    const acquired: string[] = [];
    let releaseFailed = false;
    try {
      for (const key of keys) {
        await lockClient.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
        acquired.push(key);
      }
      return await run({ client: lockClient, heldLockKeys: acquired });
    } finally {
      if (acquired.length > 0) {
        try {
          await releaseWorkoutPresetLocks(lockClient, acquired);
        } catch (error) {
          releaseFailed = true;
          log(
            'error',
            'Failed to release workout preset session advisory locks:',
            error
          );
        }
      }
      if (releaseFailed) {
        lockClient.release(true);
        client = null;
      }
    }
  } finally {
    if (client) client.release();
    releaseSlot();
  }
}
