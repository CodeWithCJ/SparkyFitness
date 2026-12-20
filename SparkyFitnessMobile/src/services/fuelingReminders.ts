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
  | { status: 'scheduled'; reminderCount: number; drinkCount: number }
  /** No reminder is left in the future for this plan. */
  | { status: 'nothing_to_schedule' }
  /** Notifications are off or the OS permission is missing. */
  | { status: 'not_permitted' };

let queue: Promise<unknown> = Promise.resolve();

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

async function readSession(): Promise<FuelingSession | null> {
  try {
    const raw = await AsyncStorage.getItem(FUELING_SESSION_STORAGE_KEY);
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

async function readPendingCancel(): Promise<string[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_CANCEL_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

async function writePendingCancel(ids: string[]): Promise<void> {
  if (ids.length === 0) {
    await AsyncStorage.removeItem(PENDING_CANCEL_STORAGE_KEY);
    return;
  }
  await AsyncStorage.setItem(
    PENDING_CANCEL_STORAGE_KEY,
    JSON.stringify([...new Set(ids)])
  );
}

/** Cancels every id and returns the ones the system refused to cancel. */
async function cancelIds(ids: string[]): Promise<string[]> {
  const results = await Promise.allSettled(
    ids.map((id) => cancelScheduledNotification(id, { rethrow: true }))
  );
  return ids.filter((_, index) => results[index].status === 'rejected');
}

/** Tries the earlier failures again; returns those still outstanding. */
async function retryPendingCancel(): Promise<string[]> {
  const pending = await readPendingCancel();
  if (pending.length === 0) return [];
  const failed = await cancelIds(pending);
  await writePendingCancel(failed);
  return failed;
}

async function clearSession(session: FuelingSession | null): Promise<void> {
  const failedNow = session ? await cancelIds(session.notificationIds) : [];
  if (session) await AsyncStorage.removeItem(FUELING_SESSION_STORAGE_KEY);
  const failedBefore = await retryPendingCancel();
  const remaining = [...failedBefore, ...failedNow];
  if (failedNow.length > 0) await writePendingCancel(remaining);
  // Reminders already delivered keep a Log it button of their own.
  try {
    await dismissDeliveredFuelingNotifications();
  } catch {
    // the tray is cleaned up on a best-effort basis
  }
  if (remaining.length > 0) {
    throw new Error(`Could not cancel ${remaining.length} fueling reminders`);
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
    await clearSession(await readSession());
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
    const stored = await readSession();

    const carbIds =
      times.length > 0
        ? await scheduleFuelingReminderNotifications(
            times,
            input.portionGrams,
            input.productName,
            input.food ?? null
          )
        : [];
    if (times.length > 0 && carbIds.length === 0) {
      return { status: 'not_permitted' };
    }
    const drinkIds =
      input.drink && drinkTimes.length > 0
        ? await scheduleDrinkReminderNotifications(
            drinkTimes,
            input.drink.mlPerDrink
          )
        : [];
    if (drinkTimes.length > 0 && drinkIds.length === 0) {
      await Promise.all(carbIds.map((id) => cancelScheduledNotification(id)));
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
    try {
      await AsyncStorage.setItem(
        FUELING_SESSION_STORAGE_KEY,
        JSON.stringify(session)
      );
    } catch (error) {
      // Ids that were not persisted can never be cancelled later, so a live
      // chain nothing can reach is worse than none.
      await Promise.all(
        notificationIds.map((id) => cancelScheduledNotification(id))
      );
      throw error;
    }
    if (stored) {
      const failed = await cancelIds(stored.notificationIds);
      if (failed.length > 0) {
        // The new session is saved; keep what could not be cancelled apart.
        await writePendingCancel([...(await readPendingCancel()), ...failed]);
      }
    }
    await retryPendingCancel();
    return {
      status: 'scheduled',
      reminderCount: carbIds.length,
      drinkCount: drinkIds.length,
    };
  });
}

export function __resetFuelingReminderStateForTests(): void {
  queue = Promise.resolve();
}
