import * as Notifications from 'expo-notifications';

import {
  accountGeneration,
  bumpAccountGeneration,
} from '../../src/offline/accountGeneration';
import { cancelCoachNotificationsForAccountChange } from '../../src/services/coachNotificationService';
import { initQuickActionNotificationHandler } from '../../src/services/quickActionNotificationHandler';
import {
  COACH_NUDGE_CATEGORY,
  QUICK_SNOOZE_ACTION,
} from '../../src/services/notifications';
import * as appPreferencesStoreModule from '../../src/stores/appPreferencesStore';

const mockServerId = jest.fn();
const mockCancelMatching = jest.fn();
const mockDismissDelivered = jest.fn();

jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: () => mockServerId(),
  belongsToOtherServer: (
    serverId: string | null | undefined,
    activeServerId: string | null
  ) => Boolean(serverId) && serverId !== activeServerId,
}));

jest.mock('../../src/services/notifications', () => ({
  COACHES_CHANNEL_ID: 'coaches',
  COACH_MESSAGE_KIND: 'coach-message',
  COACH_NUDGE_CATEGORY: 'coach-nudge',
  FASTING_CHANNEL_ID: 'fasting',
  FASTING_END_ACTION: 'fasting-end',
  FASTING_GOAL_CATEGORY: 'fasting-goal',
  HYDRATION_CHANNEL_ID: 'hydration',
  HYDRATION_LOG_ACTION: 'hydration-log',
  HYDRATION_REMINDER_CATEGORY: 'hydration-reminder',
  MOOD_CHECKIN_CHANNEL_ID: 'mood-checkin',
  MOOD_CHECKIN_REMINDER_CATEGORY: 'mood-checkin-reminder',
  ORAL_CARE_CHANNEL_ID: 'oral-care',
  ORAL_CARE_LOG_ACTION: 'oral-care-log',
  ORAL_CARE_REMINDER_CATEGORY: 'oral-care-reminder',
  QUICK_SNOOZE_ACTION: 'quick-snooze',
  cancelScheduledNotificationsMatching: (...args: unknown[]) =>
    mockCancelMatching(...args),
  dismissDeliveredNotification: (...args: unknown[]) =>
    mockDismissDelivered(...args),
  ensureCoachesChannel: jest.fn(),
  hasNotificationPermission: jest.fn(() => Promise.resolve(true)),
}));

jest.mock('../../src/services/api/measurementsApi', () => ({
  changeWaterIntake: jest.fn(),
  fetchWaterContainers: jest.fn(),
  logCustomWaterAmount: jest.fn(),
}));
jest.mock('../../src/services/api/oralCareApi', () => ({
  createOralCareSession: jest.fn(),
}));
jest.mock('../../src/services/api/fastingApi', () => ({
  endFast: jest.fn(),
  fetchCurrentFast: jest.fn(),
}));

const mockSchedule = Notifications.scheduleNotificationAsync as jest.Mock;
const mockAddListener =
  Notifications.addNotificationResponseReceivedListener as jest.Mock;

function coachSnoozeResponse(id: string, serverId = 'server-1') {
  return {
    actionIdentifier: QUICK_SNOOZE_ACTION,
    notification: {
      date: 1732548600000,
      request: {
        identifier: id,
        content: {
          title: 'Recovery',
          body: 'Private coach text',
          categoryIdentifier: COACH_NUDGE_CATEGORY,
          data: {
            kind: 'coach-message',
            coachId: 'c1',
            nudgeId: id,
            serverId,
          },
        },
      },
    },
  } as unknown as Notifications.NotificationResponse;
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockServerId.mockReset();
  mockCancelMatching.mockReset();
  mockDismissDelivered.mockReset();
  mockSchedule.mockReset();
  mockServerId.mockResolvedValue('server-1');
  mockSchedule.mockResolvedValue('snoozed-id');
  await appPreferencesStoreModule.useAppPreferencesStore.persist.rehydrate();
  appPreferencesStoreModule.useAppPreferencesStore.setState({
    notificationsEnabled: true,
    coachNotificationsEnabled: true,
    medicationReminderSnoozeMinutes: 30,
  });
});

describe('quickActionNotificationHandler coach snooze account guards', () => {
  it('skips scheduling a coach snooze if the account changes while preferences hydrate', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    const hydrationSpy = jest
      .spyOn(appPreferencesStoreModule, 'whenPreferencesHydrated')
      .mockImplementationOnce(async () => {
        bumpAccountGeneration();
      });

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      listener(coachSnoozeResponse('coach_n1'));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));

      expect(mockSchedule).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      hydrationSpy.mockRestore();
    }
  });

  it('coordinates in-flight coach snoozes with account-change cleanup', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    const order: string[] = [];
    let releaseSchedule!: (id: string) => void;
    mockSchedule.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          order.push('snooze:start');
          releaseSchedule = (id) => {
            order.push('snooze:done');
            resolve(id);
          };
        })
    );
    mockCancelMatching.mockImplementationOnce(async () => {
      order.push('cancel');
    });

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      const beforeGen = accountGeneration();
      expect(typeof beforeGen).toBe('number');
      listener(coachSnoozeResponse('coach_n2'));
      await new Promise((resolve) => setImmediate(resolve));
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['snooze:start']);

      bumpAccountGeneration();
      const cleanupPromise = cancelCoachNotificationsForAccountChange();
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['snooze:start']);

      releaseSchedule('snoozed-2');
      await cleanupPromise;
      expect(order).toEqual(['snooze:start', 'snooze:done', 'cancel']);
    } finally {
      unsubscribe();
    }
  });
});
