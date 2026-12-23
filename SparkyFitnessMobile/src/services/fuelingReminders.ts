import AsyncStorage from '@react-native-async-storage/async-storage';

import { addLog } from './LogService';
import {
  cancelScheduledNotification,
  dismissDeliveredFuelingNotifications,
  scheduleDrinkReminderNotifications,
  scheduleFuelingReminderNotifications,
} from './notifications';
import { fuelingReminderTimes } from '../utils/fuelingReminder';
import type { FuelingFoodRef } from '../utils/fuelingLog';

// One fueling session at a time: starting a plan replaces the previous one.
// Every operation goes through one promise queue so a double tap on Start
// cannot interleave two passes and schedule two chains.
const FUELING_SESSION_STORAGE_KEY = '@SparkyFitness/fuelingSession';

export interface FuelingSession {
  startAtMs: number;
  portionGrams: number;
  productName: string;
  /** The saved food a portion stands for, when one was chosen. */
  food: FuelingFoodRef | null;
  /** How many carbohydrate reminders were scheduled. */
  reminderCount: number;
  /** The separate drink reminders, when they were switched on. */
  drink: { reminderCount: number; mlPerDrink: number } | null;
  /** Every scheduled notification, carbohydrate and drink, so Stop reaches all. */
  notificationIds: string[];
  /** When the last reminder of either chain is due; the session is over after. */
  endAtMs?: number;
}

export interface StartFuelingSessionInput {
  startAt: Date;
  offsetsMin: readonly number[];
  portionGrams: number;
  productName: string;
  food?: FuelingFoodRef | null;
  /** Drink reminders to run beside the carbohydrate ones. */
  drink?: { offsetsMin: readonly number[]; mlPerDrink: number } | null;
}

export type StartFuelingSessionResult =
  | {
      status: 'scheduled';
      reminderCount: number;
      drinkCount: number;
      /**
       * Present when reminders of an earlier plan could not be stopped yet.
       * The new plan is set either way; stopping the old ones is tried again
       * on the next start or Stop.
       */
      previousNotStopped?: true;
    }
  /** No reminder is left in the future for this plan. */
  | { status: 'nothing_to_schedule' }
  /** Notifications are off or the OS permission is missing. */
  | { status: 'not_permitted' };

let queue: Promise<unknown> = Promise.resolve();

// Screens showing the plan, told when it may have changed (a Stop, a start,
// or the cleanup on an account change), so none keeps showing a stale plan.
const sessionListeners = new Set<() => void>();

/** Calls `listener` whenever the stored plan may have changed. */
export function subscribeFuelingSession(listener: () => void): () => void {
  sessionListeners.add(listener);
  return () => {
    sessionListeners.delete(listener);
  };
}

function notifySessionChanged(): void {
  sessionListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      addLog(`Fueling session listener failed: ${String(error)}`, 'ERROR');
    }
  });
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch((error: unknown) => {
    addLog(`Fueling reminder task failed: ${String(error)}`, 'ERROR');
  });
  return run;
}

function isFoodRef(value: unknown): value is FuelingFoodRef {
  if (!value || typeof value !== 'object') return false;
  const food = value as Partial<FuelingFoodRef>;
  return (
    typeof food.foodId === 'string' &&
    typeof food.variantId === 'string' &&
    typeof food.servingSize === 'number' &&
    typeof food.servingUnit === 'string'
  );
}

function isDrinkSession(value: unknown): value is FuelingSession['drink'] {
  if (!value || typeof value !== 'object') return false;
  const drink = value as Partial<NonNullable<FuelingSession['drink']>>;
  return (
    typeof drink.reminderCount === 'number' &&
    typeof drink.mlPerDrink === 'number'
  );
}

type SessionRead = { ok: true; session: FuelingSession | null } | { ok: false };

/**
 * Reads the stored session. A missing or malformed record is no session; a
 * storage read that fails is reported, so nothing treats it as no session.
 */
async function readStoredSession(): Promise<SessionRead> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(FUELING_SESSION_STORAGE_KEY);
  } catch {
    return { ok: false };
  }
  return { ok: true, session: parseSession(raw) };
}

async function readSession(): Promise<FuelingSession | null> {
  const read = await readStoredSession();
  return read.ok ? read.session : null;
}

function parseSession(raw: string | null): FuelingSession | null {
  try {
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FuelingSession>;
    if (
      typeof parsed.startAtMs === 'number' &&
      typeof parsed.portionGrams === 'number' &&
      typeof parsed.productName === 'string' &&
      typeof parsed.reminderCount === 'number' &&
      Array.isArray(parsed.notificationIds) &&
      parsed.notificationIds.every((id) => typeof id === 'string')
    ) {
      return {
        startAtMs: parsed.startAtMs,
        portionGrams: parsed.portionGrams,
        productName: parsed.productName,
        food: isFoodRef(parsed.food) ? parsed.food : null,
        drink: isDrinkSession(parsed.drink) ? parsed.drink : null,
        reminderCount: parsed.reminderCount,
        notificationIds: parsed.notificationIds,
        ...(typeof parsed.endAtMs === 'number'
          ? { endAtMs: parsed.endAtMs }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

// Ids whose cancellation failed. They are kept apart from the session, so the
// plan is never shown as running (or as another account's) while they wait,
// and are tried again on the next cancel or start.
const PENDING_CANCEL_STORAGE_KEY = '@SparkyFitness/fuelingPendingCancel';

// Failed ids that could not be saved, because the stored list could not be
// read (writing then would overwrite it) or the write itself failed. They
// join the stored list at the next successful read, so they stay retryable
// for as long as the app runs.
let unsavedPending = new Set<string>();

type PendingRead = { ok: true; ids: string[] } | { ok: false };

/** A missing key is an empty list; a failed or unreadable read is not. */
async function readPendingCancel(): Promise<PendingRead> {
  let raw: string | null;
  try {
    raw = await AsyncStorage.getItem(PENDING_CANCEL_STORAGE_KEY);
  } catch {
    return { ok: false };
  }
  let stored: string[] = [];
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return { ok: false };
      stored = parsed.filter((id): id is string => typeof id === 'string');
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, ids: [...new Set([...stored, ...unsavedPending])] };
}

/** Saves the whole list; returns false, changing nothing, when it fails. */
async function savePendingCancel(ids: string[]): Promise<boolean> {
  const unique = [...new Set(ids)];
  try {
    if (unique.length === 0) {
      await AsyncStorage.removeItem(PENDING_CANCEL_STORAGE_KEY);
    } else {
      await AsyncStorage.setItem(
        PENDING_CANCEL_STORAGE_KEY,
        JSON.stringify(unique)
      );
    }
    // Every list saved here was built from a read that included them.
    unsavedPending = new Set();
    return true;
  } catch (error) {
    addLog(
      `Saving fueling reminders to stop failed: ${String(error)}`,
      'ERROR'
    );
    return false;
  }
}

/** Saves the whole list; ids it could not save are kept in memory. */
async function writePendingCancel(ids: string[]): Promise<void> {
  if (!(await savePendingCancel(ids))) {
    ids.forEach((id) => unsavedPending.add(id));
  }
}

/**
 * Adds ids to the pending list without dropping what is already there. When
 * the list cannot be read it is left as it is and the ids wait in memory.
 */
async function addPendingCancel(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const pending = await readPendingCancel();
  if (!pending.ok) {
    ids.forEach((id) => unsavedPending.add(id));
    return;
  }
  await writePendingCancel([...pending.ids, ...ids]);
}

/** Cancels every id and returns the ones the system refused to cancel. */
async function cancelIds(ids: string[]): Promise<string[]> {
  const results = await Promise.allSettled(
    ids.map((id) => cancelScheduledNotification(id, { rethrow: true }))
  );
  return ids.filter((_, index) => results[index].status === 'rejected');
}

/**
 * Cancels the pending ids plus `extra`, and saves what is still outstanding.
 * Returns false when the pending list could not be read, so some ids may not
 * have been tried; the list is then left untouched.
 */
async function retryPendingCancel(extra: string[] = []): Promise<boolean> {
  const pending = await readPendingCancel();
  if (!pending.ok) {
    // The stored list stays untouched; what is held in memory is retried.
    const failed = await cancelIds([...new Set([...unsavedPending, ...extra])]);
    unsavedPending = new Set(failed);
    return false;
  }
  const ids = [...new Set([...pending.ids, ...extra])];
  if (ids.length === 0) return true;
  const failed = await cancelIds(ids);
  await writePendingCancel(failed);
  return failed.length === 0;
}

async function clearSession(session: FuelingSession | null): Promise<void> {
  // A failed removal must not keep the reminders from being cancelled; it is
  // reported after them.
  let removeError: unknown = null;
  // True when the session stays as the only record of reminders not cancelled.
  let keepSession = false;
  // True when its ids were saved to the pending list, so the retry owns them.
  let recorded = false;
  if (session) {
    // The ids are recorded for cleanup before the session that owns them is
    // removed, so an interrupted Stop still leaves them for the next attempt.
    const pending = await readPendingCancel();
    recorded =
      pending.ok &&
      (await savePendingCancel([...pending.ids, ...session.notificationIds]));
    if (!recorded) {
      // With no saved copy, the session is their only record: it is removed
      // only once every one of its reminders is cancelled.
      keepSession = (await cancelIds(session.notificationIds)).length > 0;
    }
    if (!keepSession) {
      try {
        await AsyncStorage.removeItem(FUELING_SESSION_STORAGE_KEY);
      } catch (error) {
        removeError = error;
      }
    }
  }
  // Unrecorded ids were already cancelled above, so they are not tried twice.
  const allStopped = await retryPendingCancel(
    session && recorded ? session.notificationIds : []
  );
  // Reminders already delivered keep a Log it button of their own.
  try {
    await dismissDeliveredFuelingNotifications();
  } catch {
    // the tray is cleaned up on a best-effort basis
  }
  if (removeError) throw removeError;
  if (keepSession || !allStopped) {
    throw new Error('Could not cancel every fueling reminder');
  }
}

/** The scheduled session, or null when none is running. */
export function getFuelingSession(
  now: Date = new Date()
): Promise<FuelingSession | null> {
  return enqueue(async () => {
    const session = await readSession();
    // Once the last reminder has passed there is nothing left running.
    if (session?.endAtMs !== undefined && session.endAtMs <= now.getTime()) {
      return null;
    }
    return session;
  });
}

/** Cancels and forgets the scheduled session. */
export function cancelFuelingSession(): Promise<void> {
  return enqueue(async () => {
    try {
      const read = await readStoredSession();
      // Unreadable is not proof there is nothing to stop: retry what is
      // pending and report the Stop as failed.
      await clearSession(read.ok ? read.session : null);
      if (!read.ok) throw new Error('Could not read the fueling session');
    } finally {
      notifySessionChanged();
    }
  });
}

export interface FuelingStatus {
  /** The running plan, or null when none is running or it cannot be read. */
  session: FuelingSession | null;
  /**
   * True when reminders may still wait to be stopped: an earlier plan's that
   * would not cancel, or any while the stored plan or that list cannot be
   * read. The screen keeps Stop on offer while it is true.
   */
  unstopped: boolean;
}

/** The plan and what still waits to be stopped, read together in one pass. */
export function getFuelingStatus(
  now: Date = new Date()
): Promise<FuelingStatus> {
  return enqueue(async () => {
    const read = await readStoredSession();
    const pending = await readPendingCancel();
    const unstopped = !read.ok || !pending.ok || pending.ids.length > 0;
    if (!read.ok) return { session: null, unstopped };
    const session = read.session;
    // Once the last reminder has passed there is nothing left running.
    if (session?.endAtMs !== undefined && session.endAtMs <= now.getTime()) {
      return { session: null, unstopped };
    }
    return { session, unstopped };
  });
}

/**
 * Replaces any running session with reminders for this plan. The previous
 * session is only cancelled once there is something to put in its place, so a
 * failed attempt never leaves the runner with no reminders at all.
 */
export function startFuelingSession(
  input: StartFuelingSessionInput,
  now: Date = new Date()
): Promise<StartFuelingSessionResult> {
  return enqueue(async () => {
    const times = fuelingReminderTimes({
      startAt: input.startAt,
      offsetsMin: input.offsetsMin,
      now,
    });
    const drinkTimes = input.drink
      ? fuelingReminderTimes({
          startAt: input.startAt,
          offsetsMin: input.drink.offsetsMin,
          now,
        })
      : [];
    if (times.length === 0 && drinkTimes.length === 0) {
      return { status: 'nothing_to_schedule' };
    }

    // The running session stays until its replacement is saved, so a failed
    // attempt never leaves the runner with no reminders at all.
    const read = await readStoredSession();
    if (!read.ok) {
      // Scheduling now could overwrite a running plan whose ids are unknown.
      throw new Error('Could not read the running fueling session');
    }
    const stored = read.session;

    // Reminders a scheduler could not roll back after a failure.
    const uncancelled: string[] = [];
    const onUncancelled = (ids: string[]) => uncancelled.push(...ids);

    const carbIds =
      times.length > 0
        ? await scheduleFuelingReminderNotifications(
            times,
            input.portionGrams,
            input.productName,
            input.food ?? null,
            { onUncancelled }
          )
        : [];
    if (times.length > 0 && carbIds.length === 0) {
      await addPendingCancel(uncancelled);
      return { status: 'not_permitted' };
    }
    const drinkIds =
      input.drink && drinkTimes.length > 0
        ? await scheduleDrinkReminderNotifications(
            drinkTimes,
            input.drink.mlPerDrink,
            { onUncancelled }
          )
        : [];
    if (drinkTimes.length > 0 && drinkIds.length === 0) {
      // Keep any that would not cancel, so the next start or Stop reaches them.
      await addPendingCancel([...uncancelled, ...(await cancelIds(carbIds))]);
      return { status: 'not_permitted' };
    }
    const notificationIds = [...carbIds, ...drinkIds];

    const session: FuelingSession = {
      startAtMs: input.startAt.getTime(),
      portionGrams: input.portionGrams,
      productName: input.productName,
      food: input.food ?? null,
      reminderCount: carbIds.length,
      drink:
        input.drink && drinkIds.length > 0
          ? {
              reminderCount: drinkIds.length,
              mlPerDrink: input.drink.mlPerDrink,
            }
          : null,
      notificationIds,
      endAtMs: Math.max(
        ...[...times, ...drinkTimes].map((time) => time.getTime())
      ),
    };
    // The old ids are saved to the pending list before the new session
    // replaces them, so a crash cannot leave reminders nothing can reach. If
    // that save fails the running session stays and this attempt is undone.
    const previousIds = stored?.notificationIds ?? [];
    let pendingBefore: string[] | null = null;
    if (previousIds.length > 0) {
      const pending = await readPendingCancel();
      if (
        !pending.ok ||
        !(await savePendingCancel([...pending.ids, ...previousIds]))
      ) {
        await addPendingCancel(await cancelIds(notificationIds));
        throw new Error('Could not record the previous fueling reminders');
      }
      pendingBefore = pending.ids;
    }
    try {
      await AsyncStorage.setItem(
        FUELING_SESSION_STORAGE_KEY,
        JSON.stringify(session)
      );
    } catch (error) {
      // The previous session is still the running one: give its ids back.
      if (pendingBefore) await savePendingCancel(pendingBefore);
      // Ids that were not persisted can never be cancelled later, so a live
      // chain nothing can reach is worse than none. Any that will not cancel
      // join the pending list.
      await addPendingCancel(await cancelIds(notificationIds));
      throw error;
    }
    notifySessionChanged();
    // The new session is committed. Stopping the old reminders is reported
    // apart from it and never turns the start into a failure.
    let previousStopped = false;
    try {
      // The ids are passed too, in case the pending list cannot be read now.
      previousStopped = await retryPendingCancel(previousIds);
    } catch (error) {
      addLog(
        `Stopping earlier fueling reminders failed: ${String(error)}`,
        'ERROR'
      );
    }
    return {
      status: 'scheduled',
      reminderCount: carbIds.length,
      drinkCount: drinkIds.length,
      ...(previousStopped ? {} : { previousNotStopped: true as const }),
    };
  });
}

export function __resetFuelingReminderStateForTests(): void {
  queue = Promise.resolve();
  unsavedPending = new Set();
  sessionListeners.clear();
}
