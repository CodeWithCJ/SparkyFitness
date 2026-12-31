import * as Notifications from 'expo-notifications';
import { addDays, todayInZone } from '@workspace/shared';
import {
  BOWEL_CHANNEL_ID,
  ensureBowelChannel,
  hasNotificationPermission,
  notificationCopy,
} from './notifications';
import { addLog } from './LogService';
import { getDeviceTimezone } from '../utils/dateUtils';

const IDENTIFIER = 'bowel_checkin';
const REMINDER_HOUR = 9;

/**
 * When to nudge: `days` days after the last logged day, at 09:00, or the next
 * 09:00 when that has already passed. With nothing ever logged, `days` from
 * today.
 */
export function bowelReminderDate(
  lastLoggedDay: string | null,
  days: number,
  now: Date = new Date(),
  timezone: string = getDeviceTimezone()
): Date {
  const [year, month, day] = addDays(
    lastLoggedDay ?? todayInZone(timezone),
    days
  )
    .split('-')
    .map(Number);
  const at = new Date(year, month - 1, day, REMINDER_HOUR);
  while (at <= now) at.setDate(at.getDate() + 1);
  return at;
}

let queue: Promise<void> = Promise.resolve();

/**
 * Replaces the one scheduled check-in reminder; `null` only cancels it. The
 * text names nothing, since it shows on the lock screen. Runs are serialized.
 */
export function scheduleBowelReminder(at: Date | null): Promise<void> {
  queue = queue
    .then(async () => {
      await Notifications.cancelScheduledNotificationAsync(IDENTIFIER).catch(
        () => undefined
      );
      if (!at || !(await hasNotificationPermission())) return;
      await ensureBowelChannel();
      await Notifications.scheduleNotificationAsync({
        identifier: IDENTIFIER,
        content: {
          title: notificationCopy(
            'notifications.bowel.title',
            'Time for a check-in'
          ),
          body: notificationCopy(
            'notifications.bowel.body',
            'Open the app to add it.'
          ),
          sound: true,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: at,
          channelId: BOWEL_CHANNEL_ID,
        },
      });
    })
    .catch((error: unknown) => {
      addLog(`Check-in reminder sync failed: ${String(error)}`, 'ERROR');
    });
  return queue;
}
