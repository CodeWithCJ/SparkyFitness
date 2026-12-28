import * as Notifications from 'expo-notifications';

import { addNotificationResponseListener } from './notifications';
import { navigationRef } from '../components/ActiveWorkoutBar';
import { whenNavigationReady } from '../hooks/useQuickActions';
import { ROUTINE_REMINDER_KIND } from '../utils/routineReminders';
import {
  belongsToOtherServer,
  currentServerId,
} from './notificationServerScope';
import { useDiaryDateStore } from '../stores/diaryDateStore';

// On Android the launch tap can arrive through both the listener and
// getLastNotificationResponse(); remember the last one so it opens once.
let lastHandledKey: string | null = null;

async function openRoutineIfTapped(
  response: Notifications.NotificationResponse
): Promise<boolean> {
  const data = response.notification.request.content.data;
  if (
    response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER ||
    data?.kind !== ROUTINE_REMINDER_KIND
  ) {
    return false;
  }
  const serverId = typeof data.serverId === 'string' ? data.serverId : null;
  if (belongsToOtherServer(serverId, await currentServerId())) {
    return false;
  }
  const date = typeof data.date === 'string' ? data.date : null;
  const key = `${response.notification.request.identifier}:${response.notification.date}`;
  if (key !== lastHandledKey) {
    lastHandledKey = key;
    whenNavigationReady(() => {
      if (date) {
        useDiaryDateStore.getState().setSelectedDate(date);
        navigationRef.navigate('Tabs', { screen: 'Diary' });
      } else {
        navigationRef.navigate('Tabs', { screen: 'Dashboard' });
      }
    });
  }
  return true;
}

/**
 * Opens the Diary on the reminder's day when a routine reminder is tapped
 * (or the Dashboard when no date was stamped). Returns an unsubscribe.
 */
export function initRoutineNotificationResponses(): () => void {
  const subscription = addNotificationResponseListener((response) => {
    void openRoutineIfTapped(response);
  });

  const last = Notifications.getLastNotificationResponse();
  if (last) {
    void openRoutineIfTapped(last).then((handled) => {
      if (handled) Notifications.clearLastNotificationResponse();
    });
  }

  return () => subscription.remove();
}
