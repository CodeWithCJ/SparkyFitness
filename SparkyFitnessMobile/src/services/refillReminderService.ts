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
}

let queue: Promise<void> = Promise.resolve();

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch((error: unknown) => {
    addLog(`Refill reminder sync failed: ${String(error)}`, 'ERROR');
  });
  return queue;
}

async function cancelScheduled(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.content.data?.kind === REFILL_REMINDER_KIND)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );
}

async function readFireTimes(): Promise<Record<string, number>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** Reminders name the previous account's medicines. */
export function cancelRefillRemindersForAccountChange(): Promise<void> {
  return enqueue(cancelScheduled);
}

/**
 * Replaces the scheduled refill reminders: one per tracked medicine, at 9:00
 * on the day it is expected to run low. Each count is announced once; a refill
 * or a recount starts a new one.
 */
export function syncRefillReminders(input: RefillReminderInput): Promise<void> {
  return enqueue(async () => {
    await cancelScheduled();
    if (!input.active || !(await hasNotificationPermission())) return;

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
      const key = `${prefix}${med.id}:${med.stock_counted_at}`;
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
          data: { kind: REFILL_REMINDER_KIND, medicationId: med.id },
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
