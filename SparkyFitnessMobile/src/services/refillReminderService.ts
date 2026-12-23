import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { getLowStockDay, type MedicationDetail } from '@workspace/shared';

import {
  ensureMedicationReminderChannel,
  hasNotificationPermission,
  MEDICATION_REMINDER_CHANNEL_ID,
  notificationCopy,
} from './notifications';
import { getActiveServerConfigId } from './storage';
import { addLog } from './LogService';
import { REFILL_REMINDER_KIND } from '../utils/refillReminders';
import { accountGeneration } from '../offline/accountGeneration';

/** One JSON map of reminder key -> when it fires (ms). */
const STORAGE_KEY = '@Medications:refillReminders';
const REMINDER_HOUR = 9;
/** An already-low medicine seen after 9:00 is announced this soon. */
const SOON_MS = 5_000;

export interface RefillReminderInput {
  medications: MedicationDetail[];
  /** False cancels every refill reminder. */
  active: boolean;
  hideNames: boolean;
  today: string;
  timezone: string;
  /** The account the medicines were read for. */
  accountGeneration: number;
}

let queue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch((error: unknown) => {
    addLog(`Refill reminder sync failed: ${String(error)}`, 'ERROR');
  });
  return queue;
}

type Data = Record<string, unknown> | undefined;

const isRefill = (data: Data) => data?.kind === REFILL_REMINDER_KIND;
/** One whose text names a medicine. */
const isNamedRefill = (data: Data) =>
  isRefill(data) && data?.hideNames !== 'true';

/** Resolves to how many were cancelled. */
async function cancelScheduled(
  matches: (data: Data) => boolean = isRefill
): Promise<number> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  const found = scheduled.filter((n) => matches(n.content.data));
  await Promise.all(
    found.map((n) =>
      Notifications.cancelScheduledNotificationAsync(n.identifier)
    )
  );
  return found.length;
}

async function readFireTimes(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

async function dismissShown(
  matches: (data: Data) => boolean = isRefill
): Promise<void> {
  const shown = await Notifications.getPresentedNotificationsAsync();
  await Promise.all(
    shown
      .filter((n) => matches(n.request.content.data))
      .map((n) => Notifications.dismissNotificationAsync(n.request.identifier))
  );
}

/** A reminder cancelled before it fired was never delivered. */
async function forgetUndelivered(): Promise<void> {
  const now = Date.now();
  const stored = await readFireTimes();
  await AsyncStorage.setItem(
    STORAGE_KEY,
    JSON.stringify(
      Object.fromEntries(
        Object.entries(stored).filter(([, fireAt]) => fireAt <= now)
      )
    )
  );
}

async function cancelAll(): Promise<void> {
  // Each is tried even when the other fails, and both come before the storage
  // write, so nothing left on screen waits on them.
  const results = await Promise.allSettled([cancelScheduled(), dismissShown()]);
  await forgetUndelivered();
  const failed = results.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
}

/** Reminders name the previous account's medicines. */
export function cancelRefillReminders(): Promise<void> {
  return enqueue(cancelAll);
}

/** For when names are hidden and the medicines cannot be read again. */
export function cancelNamedRefillReminders(): Promise<void> {
  return enqueue(async () => {
    const cancelled = await cancelScheduled(isNamedRefill);
    await dismissShown(isNamedRefill);
    if (cancelled > 0) await forgetUndelivered();
  });
}

/**
 * Replaces the scheduled refill reminders: one per tracked medicine, at 9:00
 * on the day it is expected to run low. Each count is announced once; a refill
 * or a recount starts a new one.
 */
export function syncRefillReminders(input: RefillReminderInput): Promise<void> {
  return enqueue(async () => {
    // Read for an account that has been left since: not this one's medicines.
    if (input.accountGeneration !== accountGeneration()) return;
    if (!input.active || !(await hasNotificationPermission())) {
      await cancelAll();
      return;
    }
    await cancelScheduled();
    if (input.hideNames) await dismissShown(isNamedRefill);

    const serverId = await getActiveServerConfigId();
    const stored = await readFireTimes();
    const prefix = `${serverId}:`;
    // Other servers' records are kept; this server's are rebuilt.
    const next: Record<string, number> = Object.fromEntries(
      Object.entries(stored).filter(([key]) => !key.startsWith(prefix))
    );
    const now = Date.now();

    await ensureMedicationReminderChannel();
    for (const med of input.medications) {
      if (med.stock_quantity == null) continue;
      const key = `${prefix}${med.id}:${med.stock_counted_at}:${med.stock_quantity}`;
      const previous = stored[key];
      // Already delivered for this count.
      if (previous !== undefined && previous <= now) {
        next[key] = previous;
        continue;
      }
      const day = getLowStockDay(med, input.today, input.timezone);
      if (!day) continue;
      const [year, month, date] = day.split('-').map(Number);
      const morning = new Date(year, month - 1, date, REMINDER_HOUR).getTime();
      const fireAt = Math.max(morning, now + SOON_MS);
      await Notifications.scheduleNotificationAsync({
        identifier: `refill_${med.id}`,
        content: {
          title: notificationCopy('notifications.refill.title', 'Running low'),
          body: input.hideNames
            ? notificationCopy(
                'notifications.refill.bodyHidden',
                'Time to refill a medication.'
              )
            : notificationCopy(
                'notifications.refill.body',
                'Time to refill {{name}}.',
                { name: med.display_name || med.name }
              ),
          sound: true,
          // Not `medicationId`: the dose reminders' cleanup claims those.
          data: {
            kind: REFILL_REMINDER_KIND,
            refillMedicationId: med.id,
            hideNames: String(input.hideNames),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(fireAt),
          channelId: MEDICATION_REMINDER_CHANNEL_ID,
        },
      });
      next[key] = fireAt;
    }
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  });
}
