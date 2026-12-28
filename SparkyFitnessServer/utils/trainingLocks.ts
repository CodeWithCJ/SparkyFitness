import type { PoolClient } from 'pg';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { releaseWorkoutPresetLocks } from './workoutPresetLocks.js';

/** One lock per person for the training that a better week is weighed against. */
export function trainingLockKey(userId: string): string {
  return `training_week:${userId}`;
}

// The lock holder keeps one pooled connection and its work checks out more, so
// admission is bounded before any connection is taken: one holder per person at
// a time, and only a few at once, with the rest waiting here in memory.
const MAX_CONCURRENT_TRAINING_LOCKS = 3;
let activeHolders = 0;
const slotWaiters: Array<() => void> = [];
const userTails = new Map<string, Promise<void>>();

export async function enter(userId: string): Promise<() => void> {
  const previous = userTails.get(userId) ?? Promise.resolve();
  let endTurn = () => {};
  const turn = new Promise<void>((resolve) => {
    endTurn = resolve;
  });
  const tail = previous.then(() => turn);
  userTails.set(userId, tail);
  await previous;
  while (activeHolders >= MAX_CONCURRENT_TRAINING_LOCKS) {
    await new Promise<void>((resolve) => slotWaiters.push(resolve));
  }
  activeHolders += 1;
  let left = false;
  return () => {
    if (left) return;
    left = true;
    activeHolders = Math.max(0, activeHolders - 1);
    slotWaiters.shift()?.();
    if (userTails.get(userId) === tail) userTails.delete(userId);
    endTurn();
  };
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
  const leave = await enter(userId);
  try {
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
  } finally {
    leave();
  }
}

/**
 * A writer's turn before it checks out a connection: it waits in memory behind
 * Apply and the other writers, so waiting never holds a pooled connection.
 * Call `done` after the connection is released.
 */
export async function checkoutForTraining(
  userId: string,
  authenticatedUserId?: string
): Promise<{ client: PoolClient; done: () => void }> {
  const leave = await enter(userId);
  try {
    const client = await getClient(userId, authenticatedUserId);
    return {
      client,
      done: () => {
        try {
          client.release();
        } finally {
          leave();
        }
      },
    };
  } catch (error) {
    leave();
    throw error;
  }
}

/**
 * The same lock for a writer that already holds its own connection and
 * transaction: it needs no second connection, and `withTrainingLock` (apply)
 * and this exclude each other because both use the one key. Held to the end of
 * the transaction.
 */
export async function lockTrainingInTransaction(
  client: Pick<PoolClient, 'query'>,
  userId: string
): Promise<void> {
  // A short wait: a writer that cannot get the lock fails instead of holding
  // its pooled connection for long.
  await client.query("SET LOCAL lock_timeout = '5s'");
  await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
    trainingLockKey(userId),
  ]);
}
