import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { addLog } from './LogService';
import { getTodayDate } from '../utils/dateUtils';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import {
  COACH_NUDGE_CATEGORY,
  COACHES_CHANNEL_ID,
  FASTING_CHANNEL_ID,
  FASTING_END_ACTION,
  FASTING_GOAL_CATEGORY,
  HYDRATION_CHANNEL_ID,
  HYDRATION_LOG_ACTION,
  HYDRATION_REMINDER_CATEGORY,
  MOOD_CHECKIN_CHANNEL_ID,
  MOOD_CHECKIN_REMINDER_CATEGORY,
  ORAL_CARE_CHANNEL_ID,
  ORAL_CARE_LOG_ACTION,
  ORAL_CARE_REMINDER_CATEGORY,
  QUICK_SNOOZE_ACTION,
  dismissDeliveredNotification,
} from './notifications';
import {
  changeWaterIntake,
  fetchWaterContainers,
  logCustomWaterAmount,
} from './api/measurementsApi';
import { createOralCareSession } from './api/oralCareApi';
import { endFast, fetchCurrentFast } from './api/fastingApi';

const HANDLED_CATEGORIES = new Set([
  HYDRATION_REMINDER_CATEGORY,
  ORAL_CARE_REMINDER_CATEGORY,
  MOOD_CHECKIN_REMINDER_CATEGORY,
  FASTING_GOAL_CATEGORY,
  COACH_NUDGE_CATEGORY,
]);

function channelForCategory(
  category: string | null | undefined
): string | undefined {
  switch (category) {
    case HYDRATION_REMINDER_CATEGORY:
      return HYDRATION_CHANNEL_ID;
    case ORAL_CARE_REMINDER_CATEGORY:
      return ORAL_CARE_CHANNEL_ID;
    case MOOD_CHECKIN_REMINDER_CATEGORY:
      return MOOD_CHECKIN_CHANNEL_ID;
    case FASTING_GOAL_CATEGORY:
      return FASTING_CHANNEL_ID;
    case COACH_NUDGE_CATEGORY:
      return COACHES_CHANNEL_ID;
    default:
      return undefined;
  }
}

async function handleHydrationLog(): Promise<void> {
  const entryDate = getTodayDate();
  try {
    const containers = await fetchWaterContainers();
    const primary = containers.find((c) => c.is_primary) ?? containers[0];
    if (primary) {
      await changeWaterIntake({
        entryDate,
        changeDrinks: 1,
        containerId: primary.id,
      });
      return;
    }
  } catch {
    // Fall back to a standard 250 ml log if container lookup fails.
  }
  await logCustomWaterAmount({ entryDate, waterMl: 250 });
}

async function handleOralCareLog(
  notificationId: string,
  deliveryDate?: number
): Promise<void> {
  const now = new Date();
  const startedAt = new Date(now.getTime() - 120 * 1000);
  const trimmedId = notificationId.trim();
  const deliveryPart =
    typeof deliveryDate === 'number' && Number.isFinite(deliveryDate)
      ? `:${deliveryDate}`
      : '';
  const externalId = trimmedId
    ? `notif:${trimmedId}${deliveryPart}`.slice(0, 200)
    : undefined;
  await createOralCareSession({
    provider: 'manual',
    entry_date: getTodayDate(),
    start_time: startedAt.toISOString(),
    end_time: now.toISOString(),
    duration_seconds: 120,
    care_type: 'brushing',
    ...(externalId ? { external_id: externalId } : {}),
  });
}

async function handleFastingEnd(expectedFastId?: unknown): Promise<void> {
  if (typeof expectedFastId !== 'string' || !expectedFastId) return;
  const active = await fetchCurrentFast();
  if (!active || active.end_time || active.id !== expectedFastId) return;
  await endFast({
    id: active.id,
    startTime: active.start_time,
    endTime: new Date().toISOString(),
  });
}

async function handleQuickSnooze(
  response: Notifications.NotificationResponse
): Promise<void> {
  const content = response.notification.request.content;
  const snoozeMinutes =
    useAppPreferencesStore.getState().medicationReminderSnoozeMinutes ?? 15;
  const snoozeDate = new Date(Date.now() + snoozeMinutes * 60 * 1000);
  const channelId = channelForCategory(content.categoryIdentifier);

  await Notifications.scheduleNotificationAsync({
    content: {
      title: content.title ?? undefined,
      body: content.body ?? undefined,
      sound: true,
      categoryIdentifier: content.categoryIdentifier ?? undefined,
      data: content.data ?? undefined,
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: snoozeDate,
      ...(Platform.OS === 'android' && channelId ? { channelId } : {}),
    },
  });
}

const handledResponseIds = new Set<string>();

function processQuickActionResponse(
  response: Notifications.NotificationResponse
): void {
  const category = response.notification.request.content.categoryIdentifier;
  if (!category || !HANDLED_CATEGORIES.has(category)) return;
  const actionId = response.actionIdentifier;
  if (actionId === Notifications.DEFAULT_ACTION_IDENTIFIER) return;

  const deliveryDate =
    typeof response.notification.date === 'number' &&
    Number.isFinite(response.notification.date)
      ? String(response.notification.date)
      : '';
  const responseKey = `${response.notification.request.identifier}:${deliveryDate}:${actionId}`;
  if (handledResponseIds.has(responseKey)) return;
  handledResponseIds.add(responseKey);
  if (typeof Notifications.clearLastNotificationResponse === 'function') {
    void Notifications.clearLastNotificationResponse();
  }

  void (async () => {
    try {
      if (actionId === HYDRATION_LOG_ACTION) {
        await handleHydrationLog();
      } else if (actionId === ORAL_CARE_LOG_ACTION) {
        await handleOralCareLog(
          response.notification.request.identifier,
          response.notification.date
        );
      } else if (actionId === FASTING_END_ACTION) {
        await handleFastingEnd(
          response.notification.request.content.data?.fastId
        );
      } else if (actionId === QUICK_SNOOZE_ACTION) {
        await handleQuickSnooze(response);
      }
      await dismissDeliveredNotification(
        response.notification.request.identifier
      );
    } catch (err) {
      handledResponseIds.delete(responseKey);
      addLog(
        `Quick notification action (${actionId}) failed: ${err instanceof Error ? err.message : String(err)}`,
        'WARNING'
      );
    }
  })();
}

export function initQuickActionNotificationHandler(): () => void {
  const last =
    typeof Notifications.getLastNotificationResponse === 'function'
      ? Notifications.getLastNotificationResponse()
      : null;
  if (last) {
    processQuickActionResponse(last);
  }
  const sub = Notifications.addNotificationResponseReceivedListener(
    processQuickActionResponse
  );
  return () => sub.remove();
}
