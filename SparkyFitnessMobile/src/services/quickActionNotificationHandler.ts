import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { localDateToDay } from '@workspace/shared';
import { accountGeneration } from '../offline/accountGeneration';
import { addLog } from './LogService';
import { scheduleScopedCoachNotification } from './coachNotificationService';
import { belongsToOtherServer } from './notificationServerScope';
import { getSavedActiveServerConfigId } from './storage';
import {
  useAppPreferencesStore,
  whenPreferencesHydrated,
} from '../stores/appPreferencesStore';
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

const HANDLED_ACTIONS = new Set([
  HYDRATION_LOG_ACTION,
  ORAL_CARE_LOG_ACTION,
  FASTING_END_ACTION,
  QUICK_SNOOZE_ACTION,
]);

export const QUICK_ACTION_NOTIFICATION_TASK_NAME =
  'sparkyfitness-quick-action-notifications';

async function handleHydrationLog(entryDate: string): Promise<void> {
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
  deliveryDate: number | undefined,
  actionAt: Date
): Promise<void> {
  const startedAt = new Date(actionAt.getTime() - 120 * 1000);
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
    entry_date: localDateToDay(actionAt),
    start_time: startedAt.toISOString(),
    end_time: actionAt.toISOString(),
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

function isCategoryEnabledForSnooze(
  category: string | null | undefined
): boolean {
  const prefs = useAppPreferencesStore.getState();
  if (!prefs.notificationsEnabled) return false;
  switch (category) {
    case HYDRATION_REMINDER_CATEGORY:
      return prefs.waterReminderEnabled;
    case FASTING_GOAL_CATEGORY:
      return prefs.fastingGoalNotificationsEnabled;
    case COACH_NUDGE_CATEGORY:
      return prefs.coachNotificationsEnabled;
    default:
      return true;
  }
}

async function dismissDeliveredCoachNotificationIfMatching(
  identifier: string,
  expectedAccountSessionId: string | null
): Promise<void> {
  const presented = await Notifications.getPresentedNotificationsAsync();
  const list = Array.isArray(presented) ? presented : [];
  const match = list.find((n) => n.request.identifier === identifier);
  if (!match) return;
  const presentedSessionId =
    typeof match.request.content.data?.accountSessionId === 'string'
      ? match.request.content.data.accountSessionId
      : null;
  if (presentedSessionId !== expectedAccountSessionId) return;
  await dismissDeliveredNotification(identifier);
}

async function handleQuickSnooze(
  response: Notifications.NotificationResponse,
  startedGeneration: number,
  notifServerId: string | null,
  notifAccountSessionId: string | null
): Promise<boolean> {
  const content = response.notification.request.content;
  await whenPreferencesHydrated();
  if (accountGeneration() !== startedGeneration) return false;
  if (!isCategoryEnabledForSnooze(content.categoryIdentifier)) return false;
  if (content.categoryIdentifier === FASTING_GOAL_CATEGORY) {
    const expectedFastId = content.data?.fastId;
    const active = await fetchCurrentFast();
    if (
      accountGeneration() !== startedGeneration ||
      !active ||
      active.end_time ||
      active.status !== 'ACTIVE' ||
      active.is_eating_window ||
      (typeof expectedFastId === 'string' && active.id !== expectedFastId)
    ) {
      return false;
    }
  }
  const snoozeMinutes =
    useAppPreferencesStore.getState().medicationReminderSnoozeMinutes ?? 15;
  const snoozeDate = new Date(Date.now() + snoozeMinutes * 60 * 1000);
  const channelId = channelForCategory(content.categoryIdentifier);
  const request: Notifications.NotificationRequestInput = {
    content: {
      title: content.title ?? undefined,
      body: content.body ?? undefined,
      sound: true,
      categoryIdentifier: content.categoryIdentifier ?? undefined,
      data: { ...(content.data ?? {}), snoozed: true },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.DATE,
      date: snoozeDate,
      ...(Platform.OS === 'android' && channelId ? { channelId } : {}),
    },
  };

  if (content.categoryIdentifier === COACH_NUDGE_CATEGORY) {
    return scheduleScopedCoachNotification(request, {
      accountGeneration: startedGeneration,
      serverId: notifServerId,
      accountSessionId: notifAccountSessionId,
      isStillEnabled: () =>
        isCategoryEnabledForSnooze(content.categoryIdentifier),
    });
  }

  if (accountGeneration() !== startedGeneration) return false;
  await Notifications.scheduleNotificationAsync(request);
  return true;
}

const handledResponseIds = new Set<string>();

async function processQuickActionResponse(
  response: Notifications.NotificationResponse
): Promise<boolean> {
  const category = response.notification.request.content.categoryIdentifier;
  if (!category || !HANDLED_CATEGORIES.has(category)) return false;
  const actionId = response.actionIdentifier;
  if (!HANDLED_ACTIONS.has(actionId)) return false;

  const deliveryDate =
    typeof response.notification.date === 'number' &&
    Number.isFinite(response.notification.date)
      ? String(response.notification.date)
      : '';
  const responseKey = `${response.notification.request.identifier}:${deliveryDate}:${actionId}`;
  if (handledResponseIds.has(responseKey)) return true;
  handledResponseIds.add(responseKey);

  const clearLastResponseIfMatching = () => {
    if (typeof Notifications.clearLastNotificationResponse !== 'function') {
      return;
    }
    const currentLast =
      typeof Notifications.getLastNotificationResponse === 'function'
        ? Notifications.getLastNotificationResponse()
        : null;
    if (currentLast) {
      const currentDeliveryDate =
        typeof currentLast.notification.date === 'number' &&
        Number.isFinite(currentLast.notification.date)
          ? String(currentLast.notification.date)
          : '';
      const currentKey = `${currentLast.notification.request.identifier}:${currentDeliveryDate}:${currentLast.actionIdentifier}`;
      if (currentKey !== responseKey) return;
    }
    void Notifications.clearLastNotificationResponse();
  };

  // Only defer clearing the OS last-notification response for coach snoozes
  // (which perform no server write and need retryability on transient storage
  // failures). Non-coach actions clear immediately before dispatch so a crash
  // after a server write cannot replay the write on restart.
  const deferLastResponseClear =
    category === COACH_NUDGE_CATEGORY && actionId === QUICK_SNOOZE_ACTION;
  if (!deferLastResponseClear) {
    clearLastResponseIfMatching();
  }

  const clearLastResponse = () => {
    if (!deferLastResponseClear) return;
    clearLastResponseIfMatching();
  };

  const startedGeneration = accountGeneration();
  const notifServerId =
    typeof response.notification.request.content.data?.serverId === 'string'
      ? response.notification.request.content.data.serverId
      : null;
  const notifAccountSessionId =
    typeof response.notification.request.content.data?.accountSessionId ===
    'string'
      ? response.notification.request.content.data.accountSessionId
      : null;

  const actionAt = new Date();
  try {
    const activeServerId = await getSavedActiveServerConfigId();
    if (
      belongsToOtherServer(notifServerId, activeServerId) ||
      accountGeneration() !== startedGeneration
    ) {
      if (category === COACH_NUDGE_CATEGORY) {
        await dismissDeliveredCoachNotificationIfMatching(
          response.notification.request.identifier,
          notifAccountSessionId
        );
      } else {
        await dismissDeliveredNotification(
          response.notification.request.identifier
        );
      }
      clearLastResponse();
      return true;
    }

    if (actionId === HYDRATION_LOG_ACTION) {
      await handleHydrationLog(localDateToDay(actionAt));
    } else if (actionId === ORAL_CARE_LOG_ACTION) {
      await handleOralCareLog(
        response.notification.request.identifier,
        response.notification.date,
        actionAt
      );
    } else if (actionId === FASTING_END_ACTION) {
      await handleFastingEnd(
        response.notification.request.content.data?.fastId
      );
    } else if (actionId === QUICK_SNOOZE_ACTION) {
      const scheduled = await handleQuickSnooze(
        response,
        startedGeneration,
        notifServerId,
        notifAccountSessionId
      );
      if (category === COACH_NUDGE_CATEGORY && !scheduled) {
        await dismissDeliveredCoachNotificationIfMatching(
          response.notification.request.identifier,
          notifAccountSessionId
        );
        clearLastResponse();
        return true;
      }
    }
    await dismissDeliveredNotification(
      response.notification.request.identifier
    );
    clearLastResponse();
    return true;
  } catch (err) {
    handledResponseIds.delete(responseKey);
    addLog(
      `Quick notification action (${actionId}) failed: ${err instanceof Error ? err.message : String(err)}`,
      'WARNING'
    );
    return false;
  }
}

TaskManager.defineTask<Notifications.NotificationTaskPayload>(
  QUICK_ACTION_NOTIFICATION_TASK_NAME,
  async ({ data, error }) => {
    if (error) {
      addLog(
        `Quick notification action background task error: ${error.message}`,
        'WARNING'
      );
      return Notifications.BackgroundNotificationTaskResult.Failed;
    }

    if (data && typeof data === 'object' && 'actionIdentifier' in data) {
      const ok = await processQuickActionResponse(
        data as unknown as Notifications.NotificationResponse
      );
      return ok
        ? Notifications.BackgroundNotificationTaskResult.NewData
        : Notifications.BackgroundNotificationTaskResult.Failed;
    }

    return Notifications.BackgroundNotificationTaskResult.NewData;
  }
);

export function initQuickActionNotificationHandler(): () => void {
  if (typeof Notifications.registerTaskAsync === 'function') {
    void Notifications.registerTaskAsync(
      QUICK_ACTION_NOTIFICATION_TASK_NAME
    ).catch((err: unknown) => {
      addLog(
        `Failed to register quick-action notification task: ${err instanceof Error ? err.message : String(err)}`,
        'WARNING'
      );
    });
  }

  const last =
    typeof Notifications.getLastNotificationResponse === 'function'
      ? Notifications.getLastNotificationResponse()
      : null;
  if (last) {
    void processQuickActionResponse(last);
  }
  const sub = Notifications.addNotificationResponseReceivedListener(
    (response) => {
      void processQuickActionResponse(response);
    }
  );
  return () => sub.remove();
}
