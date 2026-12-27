import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { daysInRange } from '@workspace/shared';

import {
  useAppPreferencesStore,
  whenPreferencesHydrated,
  type BedtimeReminderSource,
} from '../stores/appPreferencesStore';
import { accountGeneration } from '../offline/accountGeneration';
import { fetchPreferences } from './api/preferencesApi';
import { fetchBedtime } from './api/sleepApi';
import { addLog } from './LogService';
import { hasNotificationPermission, notificationCopy } from './notifications';
import { currentServerId } from './notificationServerScope';
import { addDays, getTodayDate } from '../utils/dateUtils';
import { formatTimeLabel } from '../utils/entryTimeDisplay';
import {
  BEDTIME_REMINDER_KIND,
  bedtimeReminderDate,
} from '../utils/bedtimeReminder';
import i18n from '../localization/i18n';

const BEDTIME_CHANNEL_ID = 'bedtime';
/** How many nights are scheduled, so reminders keep coming while offline. */
const NIGHTS_AHEAD = 3;

interface Night {
  date: string;
  bedtime: string;
}

let queue: Promise<void> = Promise.resolve();
/** Bumped by every cancellation, so a run already reading cannot reschedule. */
let epoch = 0;

function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch((error: unknown) => {
    addLog(`Bedtime reminder sync failed: ${String(error)}`, 'ERROR');
  });
  return queue;
}

async function scheduledReminders() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  return scheduled.filter(
    (n) => n.content.data?.kind === BEDTIME_REMINDER_KIND
  );
}

async function cancelAll(unlessEnabled = false): Promise<void> {
  const scheduled = await scheduledReminders();
  // Turned back on while the list was read: the new run owns the alerts.
  if (
    unlessEnabled &&
    useAppPreferencesStore.getState().bedtimeReminderEnabled
  ) {
    return;
  }
  await Promise.all(
    scheduled.map((n) =>
      Notifications.cancelScheduledNotificationAsync(n.identifier)
    )
  );
}

/**
 * The bedtimes to remind about, from last night (a bedtime after midnight is
 * still ahead then) to two nights on.
 */
async function fetchNights(source: BedtimeReminderSource): Promise<Night[]> {
  const today = getTodayDate();
  const dates = daysInRange(
    addDays(today, -1),
    addDays(today, NIGHTS_AHEAD - 1)
  );
  const answers = await Promise.all(dates.map((date) => fetchBedtime(date)));
  return answers.flatMap((answer) => {
    const bedtime =
      source === 'target' ? answer.targetBedtime : answer.suggestedBedtime;
    return bedtime ? [{ date: answer.date, bedtime }] : [];
  });
}

async function timeFormat() {
  try {
    return (await fetchPreferences()).time_format;
  } catch {
    return undefined;
  }
}

async function sync(): Promise<void> {
  await whenPreferencesHydrated();
  const prefs = useAppPreferencesStore.getState();
  if (
    !prefs.bedtimeReminderEnabled ||
    !prefs.notificationsEnabled ||
    !(await hasNotificationPermission())
  ) {
    await cancelAll();
    return;
  }
  const source = prefs.bedtimeReminderSource;
  const lead = prefs.bedtimeReminderLeadMinutes;
  const generation = accountGeneration();
  const startEpoch = epoch;
  const serverId = await currentServerId();

  let nights: Night[];
  try {
    nights = await fetchNights(source);
  } catch (error) {
    // Offline: the bedtimes already scheduled for this server still stand, so
    // a new lead time or language applies to them.
    addLog(`Bedtime reminders kept as fetched: ${String(error)}`, 'DEBUG');
    nights = (await scheduledReminders()).flatMap(({ content }) => {
      const data = content.data;
      return data?.serverId === serverId &&
        data?.source === source &&
        typeof data?.date === 'string' &&
        typeof data?.bedtime === 'string'
        ? [{ date: data.date, bedtime: data.bedtime }]
        : [];
    });
  }
  // The answers belong to the account and server the run started for.
  if (
    accountGeneration() !== generation ||
    (await currentServerId()) !== serverId
  ) {
    return;
  }

  const format = await timeFormat();
  const now = Date.now();
  const upcoming = nights
    .map((night) => ({
      ...night,
      at: bedtimeReminderDate(night.date, night.bedtime, lead),
    }))
    .filter((night) => night.at.getTime() > now)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, NIGHTS_AHEAD);
  if (upcoming.length === 0) {
    await cancelAll();
    return;
  }

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync(BEDTIME_CHANNEL_ID, {
      name: notificationCopy(
        'notifications.channels.bedtime',
        'Bedtime reminders'
      ),
      importance: AndroidImportance.HIGH,
      enableVibrate: true,
    });
  }
  for (const { date, bedtime, at } of upcoming) {
    // Disabled, or the account changed, while the answers were being read.
    if (
      epoch !== startEpoch ||
      accountGeneration() !== generation ||
      !useAppPreferencesStore.getState().bedtimeReminderEnabled
    ) {
      return;
    }
    const time = formatTimeLabel(bedtime, format) ?? bedtime;
    await Notifications.scheduleNotificationAsync({
      identifier: `bedtime_${date}`,
      content: {
        title: notificationCopy('notifications.bedtime.title', 'Wind down'),
        body:
          source === 'target'
            ? notificationCopy(
                'notifications.bedtime.targetBody',
                'The bedtime in your settings is {{time}}.',
                { time }
              )
            : notificationCopy(
                'notifications.bedtime.suggestionBody',
                'Suggested bedtime tonight: {{time}}.',
                { time }
              ),
        sound: true,
        data: {
          kind: BEDTIME_REMINDER_KIND,
          date,
          bedtime,
          source,
          language: i18n.resolvedLanguage ?? '',
          serverId,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: at,
        channelId: BEDTIME_CHANNEL_ID,
      },
    });
  }
  // The new set is in place (an identifier is replaced, not duplicated); only
  // now drop the nights that are no longer wanted, so an interruption never
  // leaves fewer reminders than before.
  const keep = new Set(upcoming.map(({ date }) => `bedtime_${date}`));
  await Promise.all(
    (await scheduledReminders())
      .filter((n) => !keep.has(n.identifier))
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier))
  );
}

/**
 * Brings the scheduled bedtime reminders in line with the preferences and the
 * server's latest answer. Never asks for notification permission. Runs are
 * serialized, for the app and the background task alike.
 */
export function syncBedtimeReminders(): Promise<void> {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.bedtimeReminderEnabled || !prefs.notificationsEnabled) {
    // Cancel now rather than behind a run that is still reading the network.
    epoch += 1;
    void cancelAll(true).catch((error: unknown) => {
      addLog(`Bedtime reminder cancel failed: ${String(error)}`, 'ERROR');
    });
  }
  return enqueue(sync);
}

/** Removes the previous account's reminders before anything new is read. */
export function cancelBedtimeRemindersForAccountChange(): Promise<void> {
  epoch += 1;
  return enqueue(cancelAll);
}
