import * as Notifications from 'expo-notifications';
import { upcomingRoutineReminders, type RoutineItem } from '@workspace/shared';
import {
  ensureRoutineChannel,
  hasNotificationPermission,
  notificationCopy,
  ROUTINE_CHANNEL_ID,
} from './notifications';
import {
  localDayAndTime,
  routineReminderFireAt,
  routineReminderIdentifier,
  ROUTINE_REMINDER_KIND,
} from '../utils/routineReminders';
import { addLog } from './LogService';
import { currentServerId } from './notificationServerScope';
import { markAlarmsRearmed, needsAlarmRearm } from './reminderRearm';
import i18n from '../localization/i18n';

/** Most routine reminders scheduled at once (iOS keeps 64 for the app). */
const ROUTINE_REMINDER_CAP = 20;

let queue: Promise<void> = Promise.resolve();

/** Serializes routine reminder work so a quick change cannot interleave runs. */
function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch((error: unknown) => {
    addLog(`Routine reminder sync failed: ${String(error)}`, 'ERROR');
  });
  return queue;
}

async function cancelById(id: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // already cancelled or never scheduled
  }
}

interface ScheduledRoutineReminder {
  identifier: string;
  /** The routine name the notification shows, from its data. */
  name: unknown;
}

async function scheduledRoutineReminders(): Promise<
  ScheduledRoutineReminder[]
> {
  try {
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    return scheduled
      .filter((n) => n.content.data?.kind === ROUTINE_REMINDER_KIND)
      .map((n) => ({ identifier: n.identifier, name: n.content.data?.name }));
  } catch {
    return [];
  }
}

async function scheduledRoutineIds(): Promise<string[]> {
  return (await scheduledRoutineReminders()).map((n) => n.identifier);
}

/** Cancels every scheduled routine reminder. */
export async function cancelRoutineReminders(): Promise<void> {
  const ids = await scheduledRoutineIds();
  await Promise.all(ids.map(cancelById));
}

/** Clears routine reminders already shown in the notification tray. */
async function dismissDeliveredRoutineReminders(): Promise<void> {
  if (
    typeof Notifications.getPresentedNotificationsAsync !== 'function' ||
    typeof Notifications.dismissNotificationAsync !== 'function'
  ) {
    return;
  }
  const presented = await Notifications.getPresentedNotificationsAsync().catch(
    () => []
  );
  await Promise.all(
    presented
      .filter((n) => n.request.content.data?.kind === ROUTINE_REMINDER_KIND)
      .map(async (n) => {
        try {
          await Notifications.dismissNotificationAsync(n.request.identifier);
        } catch {
          // already dismissed
        }
      })
  );
}

/**
 * Cancels every routine reminder on an account change, in this queue, so a
 * run already under way cannot schedule the previous account's routines again.
 */
export function cancelRoutineRemindersForAccountChange(): Promise<void> {
  // Reminders already shown name the previous account's routines too.
  return enqueue(async () => {
    await cancelRoutineReminders();
    await dismissDeliveredRoutineReminders();
  });
}

export interface RoutineReminderPlan {
  /** `on` schedules the planned reminders; `off` cancels them all. */
  mode: 'on' | 'off';
  /** Routines known for today; ignored when the mode is `off`. */
  routines?: readonly RoutineItem[];
  today?: string;
  now?: Date;
  /** Also clears the ones already in the notification tray (feature off). */
  dismissDelivered?: boolean;
}

function routineDisplayName(routine: RoutineItem): string {
  return routine.display_name?.trim() || routine.name;
}

/**
 * Brings scheduled routine reminders in line with `plan`. At most 20 are
 * scheduled, seven days ahead, skipping times already past and today's
 * remaining reminders for a routine already ticked. Never prompts for
 * permission; callers gate on it.
 */
export function reconcileRoutineReminders(
  plan: RoutineReminderPlan
): Promise<void> {
  return enqueue(async () => {
    if (plan.mode === 'off') {
      await cancelRoutineReminders();
      if (plan.dismissDelivered) await dismissDeliveredRoutineReminders();
      markAlarmsRearmed('routines');
      return;
    }
    const routines = plan.routines ?? [];
    const now = plan.now ?? new Date();
    const today = plan.today ?? localDayAndTime(now).date;
    const clock = localDayAndTime(now).time;
    const doneToday = new Set(
      routines.filter((routine) => routine.done === true).map((r) => r.id)
    );
    const names = new Map(routines.map((r) => [r.id, routineDisplayName(r)]));
    // The day endpoint only returns routines, so each row is a routine even
    // though the response shape has no `is_routine` field.
    // Today's slots of routines already done are dropped before the cap, so
    // they never use up the room tomorrow's reminders need.
    const planned = upcomingRoutineReminders(
      routines.map((routine) => ({ ...routine, is_routine: true })),
      today,
      7,
      { now: { date: today, time: clock }, cap: Number.POSITIVE_INFINITY }
    )
      .filter(
        (reminder) =>
          !(reminder.date === today && doneToday.has(reminder.categoryId))
      )
      .slice(0, ROUTINE_REMINDER_CAP);
    const serverId = await currentServerId();
    const wantedIds = planned.map((r) =>
      routineReminderIdentifier(r.categoryId, r.date, r.time)
    );
    if (planned.length === 0) {
      await cancelRoutineReminders();
      markAlarmsRearmed('routines');
      return;
    }
    // Current only when the same slots are scheduled with the same routine
    // names: a renamed routine keeps its slots but needs new text.
    const existing = await scheduledRoutineReminders();
    const existingNames = new Map(existing.map((n) => [n.identifier, n.name]));
    const isCurrent =
      !needsAlarmRearm('routines') &&
      existing.length === wantedIds.length &&
      planned.every(
        (reminder, index) =>
          existingNames.get(wantedIds[index]) ===
          (names.get(reminder.categoryId) ?? '')
      );
    if (isCurrent) return;

    await cancelRoutineReminders();
    if (!(await hasNotificationPermission())) return;
    try {
      await ensureRoutineChannel();
    } catch (err) {
      addLog(`ensureRoutineChannel failed: ${(err as Error).message}`, 'ERROR');
      return;
    }
    const language = i18n.resolvedLanguage ?? '';
    let scheduledAny = false;
    for (const reminder of planned) {
      const fireAt = routineReminderFireAt(reminder.date, reminder.time);
      if (fireAt.getTime() <= now.getTime()) continue;
      const name = names.get(reminder.categoryId) ?? '';
      try {
        await Notifications.scheduleNotificationAsync({
          identifier: routineReminderIdentifier(
            reminder.categoryId,
            reminder.date,
            reminder.time
          ),
          content: {
            title: notificationCopy(
              'notifications.routine.title',
              'Routine reminder'
            ),
            body: notificationCopy(
              'notifications.routine.body',
              'Time for {{name}}',
              { name }
            ),
            sound: true,
            data: {
              kind: ROUTINE_REMINDER_KIND,
              routineId: reminder.categoryId,
              name,
              date: reminder.date,
              time: reminder.time,
              language,
              ...(serverId ? { serverId } : {}),
            },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DATE,
            date: fireAt,
            channelId: ROUTINE_CHANNEL_ID,
          },
        });
        scheduledAny = true;
      } catch (err) {
        addLog(
          `scheduleRoutineReminder failed: ${(err as Error).message}`,
          'ERROR'
        );
      }
    }
    if (scheduledAny) markAlarmsRearmed('routines');
  });
}
