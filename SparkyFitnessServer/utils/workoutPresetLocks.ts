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

// A client whose caller could not release an acquired advisory lock must be
// destroyed instead of returned to the pool, or the session lock outlives it.
const clientsToDiscard = new WeakSet<PoolClient>();

export function markWorkoutPresetLockClientForDiscard(
  client: PoolClient
): void {
  clientsToDiscard.add(client);
}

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
 * Canonical numeric form for integer preset input PostgreSQL accepts ("07",
 * "+7", " 7 "). Returns null for non-integer input.
 */
export function canonicalWorkoutPresetId(
  presetId: number | string
): string | null {
  const raw =
    typeof presetId === 'number' ? String(presetId) : String(presetId).trim();
  const match = /^([+-]?)(\d+)$/.exec(raw);
  if (!match) return null;
  const sign = match[1] === '-' ? '-' : '';
  const digits = match[2].replace(/^0+(?=\d)/, '');
  const negative = sign === '-' && digits !== '0' ? '-' : '';
  return `${negative}${digits}`;
}

/**
 * The advisory lock key for one workout preset. Integer input PostgreSQL
 * accepts ("07", "+7", " 7 ") is canonicalised onto the numeric row ID so full
 * saves, incremental additions, deletions and plan expansion all serialize on
 * the same preset.
 */
export function workoutPresetLockKey(presetId: number | string): string {
  const canonical = canonicalWorkoutPresetId(presetId);
  if (canonical !== null) {
    return `workout_preset:${canonical}`;
  }
  return `workout_preset:${String(presetId)}`;
}

/**
 * Takes the transaction-scoped preset lock without letting a waiting save pin
 * a pooled connection behind a long plan regeneration. A lock timeout becomes a
 * retryable 409; the timeout is restored once the lock is held so a caller's
 * enclosing transaction keeps its own behavior.
 */
export async function acquireWorkoutPresetTransactionLock(
  client: PoolClient,
  presetId: number | string
): Promise<void> {
  await client.query("SET LOCAL lock_timeout = '2s'");
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      workoutPresetLockKey(presetId),
    ]);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (code === '55P03') {
      throw Object.assign(
        new Error(
          'This workout preset is busy with another request. Please try again shortly.'
        ),
        { status: 409, code: 'WORKOUT_PRESET_BUSY' }
      );
    }
    throw error;
  }
  await client.query('SET LOCAL lock_timeout = 0');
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

/** Serializes plan updates and regeneration for one plan template. */
export function workoutPlanTemplateLockKey(
  templateId: number | string
): string {
  const raw =
    typeof templateId === 'number' ? String(templateId) : String(templateId);
  const canonical =
    typeof templateId === 'number'
      ? String(templateId)
      : canonicalWorkoutPresetId(raw);
  return `workout_plan_template:${canonical ?? raw.trim()}`;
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
 * Acquires sorted session advisory locks for preset IDs not already held on the
 * client. Used after a template lock reveals assignments that differ from the
 * caller's initial snapshot.
 */
export async function acquireWorkoutPresetLocks(
  client: PoolClient,
  presetIds: ReadonlyArray<number | string | null | undefined>,
  alreadyHeldKeys: readonly string[] = []
): Promise<string[]> {
  const held = new Set(alreadyHeldKeys);
  const keys = getWorkoutPresetLockKeys(presetIds).filter(
    (key) => !held.has(key)
  );
  const acquired: string[] = [];
  try {
    for (const key of keys) {
      await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
      acquired.push(key);
    }
    return acquired;
  } catch (error) {
    if (acquired.length > 0) {
      try {
        await releaseWorkoutPresetLocks(client, acquired);
      } catch {
        clientsToDiscard.add(client);
      }
    }
    throw error;
  }
}

async function withAdvisorySessionLocks<T>(
  userId: string | null | undefined,
  keys: readonly string[],
  run: (context: WorkoutPresetSessionLockContext) => Promise<T>
): Promise<T> {
  // Every plan write takes a slot, including keyless creates, before any
  // pooled connection is checked out.
  const releaseSlot = await acquireLockedPlanSlot(
    userId === null || userId === undefined ? 'anonymous' : String(userId)
  );
  if (keys.length === 0) {
    try {
      return await run({ client: null, heldLockKeys: [] });
    } finally {
      releaseSlot();
    }
  }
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
      const marked = clientsToDiscard.has(lockClient);
      if (!marked && acquired.length > 0) {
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
      if (marked || releaseFailed) {
        lockClient.release(true);
        client = null;
      }
    }
  } finally {
    if (client) client.release();
    releaseSlot();
  }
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
  return withAdvisorySessionLocks(
    userId,
    getWorkoutPresetLockKeys(presetIds),
    run
  );
}

/**
 * Serializes updates to one plan template from the stored-assignment read
 * through persistence and regeneration, so a concurrent update cannot swap in
 * an unlocked preset after validation.
 */
export async function withWorkoutPlanTemplateSessionLock<T>(
  userId: string | null | undefined,
  templateId: number | string,
  run: (context: WorkoutPresetSessionLockContext) => Promise<T>
): Promise<T> {
  return withAdvisorySessionLocks(
    userId,
    [workoutPlanTemplateLockKey(templateId)],
    run
  );
}
