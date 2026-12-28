import * as Notifications from 'expo-notifications';
import {
  ensureImmunizationChannel,
  IMMUNIZATION_CHANNEL_ID,
  notificationCopy,
} from './notifications';
import {
  IMMUNIZATION_REMINDER_KIND,
  IMMUNIZATION_REMINDER_LEAD_DAYS,
  immunizationReminderFireAt,
  type ImmunizationReminderPlanItem,
} from '../utils/immunizationReminders';
import { addLog } from './LogService';

let queue: Promise<void> = Promise.resolve();

/**
 * Runs vaccine reminder work one task at a time, so a quick change can't
 * interleave its cancel/schedule with the previous run's and leave a stale
 * reminder behind.
 */
export function enqueueImmunizationReminderWork(
  task: () => Promise<void>
): Promise<void> {
  queue = queue.then(task).catch((error: unknown) => {
    addLog(`Vaccine reminder sync failed: ${String(error)}`, 'ERROR');
  });
  return queue;
}

/**
 * Vaccine reminders name the previous account's vaccines, and the reconciler
 * keeps what is scheduled until the new account's records load, so a sign-in
 * as another account on this phone cancels them first, in the reminders' own
 * queue; the new account's reconcile comes after. Rejects when some reminder
 * could not be cancelled, so the caller can report it.
 */
export function cancelImmunizationRemindersForAccountChange(): Promise<void> {
  let complete = true;
  return enqueueImmunizationReminderWork(async () => {
    complete = await cancelImmunizationReminders();
  }).then(() => {
    if (!complete) {
      throw new Error('some vaccine reminders could not be cancelled');
    }
  });
}

const CANCEL_ATTEMPTS = 2;

/**
 * Cancels every scheduled vaccine reminder, however it was identified. A
 * reminder whose cancellation is refused is tried again (and a failed read of
 * the schedule is read again); resolves false when some reminder is still
 * scheduled, so a caller that must not leave one behind can report it.
 */
export async function cancelImmunizationReminders(): Promise<boolean> {
  let lastError = '';
  for (let attempt = 0; attempt < CANCEL_ATTEMPTS; attempt += 1) {
    try {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const reminders = scheduled.filter(
        (n) => n.content.data?.kind === IMMUNIZATION_REMINDER_KIND
      );
      const results = await Promise.allSettled(
        reminders.map((n) =>
          Notifications.cancelScheduledNotificationAsync(n.identifier)
        )
      );
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.length === 0) return true;
      lastError = `${failed.length} could not be cancelled`;
    } catch (err) {
      lastError = (err as Error).message;
    }
  }
  addLog(`cancelImmunizationReminders incomplete: ${lastError}`, 'ERROR');
  return false;
}

/**
 * Schedules the planned reminders. A moment already past is skipped (a due-day
 * reminder planned after 9:00 that day), and a reminder that fails to schedule
 * is logged without stopping the rest. Never prompts for permission; callers
 * gate on it.
 */
export async function scheduleImmunizationReminders(
  plan: readonly ImmunizationReminderPlanItem[],
  now: Date = new Date()
): Promise<void> {
  try {
    await ensureImmunizationChannel();
  } catch (err) {
    addLog(
      `scheduleImmunizationReminders channel failed: ${(err as Error).message}`,
      'ERROR'
    );
    return;
  }
  for (const item of plan) {
    const date = immunizationReminderFireAt(item.day);
    if (date.getTime() <= now.getTime()) continue;
    try {
      await Notifications.scheduleNotificationAsync({
        identifier: item.identifier,
        content: {
          title: notificationCopy(
            'notifications.immunization.title',
            'Vaccine due'
          ),
          body:
            item.when === 'due'
              ? notificationCopy(
                  'notifications.immunization.dueToday',
                  '{{name}} is due today.',
                  { name: item.vaccineName }
                )
              : notificationCopy(
                  'notifications.immunization.dueSoon',
                  '{{name}} is due in {{count}} days.',
                  {
                    name: item.vaccineName,
                    count: IMMUNIZATION_REMINDER_LEAD_DAYS,
                  }
                ),
          sound: true,
          data: { kind: IMMUNIZATION_REMINDER_KIND, recordId: item.recordId },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date,
          channelId: IMMUNIZATION_CHANNEL_ID,
        },
      });
    } catch (err) {
      addLog(
        `scheduleImmunizationReminders failed: ${(err as Error).message}`,
        'ERROR'
      );
    }
  }
}
