import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import { cancelCoachNotificationsForAccountChange } from '../../src/services/coachNotificationService';
import { initQuickActionNotificationHandler } from '../../src/services/quickActionNotificationHandler';
import {
  COACH_NUDGE_CATEGORY,
  HYDRATION_LOG_ACTION,
  HYDRATION_REMINDER_CATEGORY,
  QUICK_SNOOZE_ACTION,
} from '../../src/services/notifications';
import * as measurementsApi from '../../src/services/api/measurementsApi';
import * as appPreferencesStoreModule from '../../src/stores/appPreferencesStore';

const mockSavedServerId = jest.fn();
const mockGetActiveServerConfig = jest.fn(() =>
  Promise.resolve({ id: 'server-1', url: 'https://example.test' })
);
const mockCancelMatching = jest.fn();
const mockDismissDelivered = jest.fn();

jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: () => mockSavedServerId(),
  belongsToOtherServer: (
    serverId: string | null | undefined,
    activeServerId: string | null
  ) => Boolean(serverId) && serverId !== activeServerId,
}));

jest.mock('../../src/services/storage', () => ({
  COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY:
    '@SparkyFitness/coachNotificationsCleanupPending',
  getSavedActiveServerConfigId: () => mockSavedServerId(),
  getActiveServerConfig: () => mockGetActiveServerConfig(),
  hasActiveServerConfigTransition: () => false,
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
  ROUTINE_CHANNEL_ID: 'routines',
  ROUTINE_DONE_ACTION: 'routine-done',
  ROUTINE_REMINDER_CATEGORY: 'routine-reminder',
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
const mockSetRoutineDone = jest.fn();
const mockCancelRoutineDay = jest.fn();
const mockScheduleRoutineSnooze = jest.fn(async (request: unknown) => {
  await Notifications.scheduleNotificationAsync(
    request as Notifications.NotificationRequestInput
  );
  return true;
});
jest.mock('../../src/services/api/routinesApi', () => ({
  setRoutineDone: (...args: unknown[]) => mockSetRoutineDone(...args),
}));
jest.mock('../../src/services/routineReminderService', () => ({
  cancelRoutineRemindersForDay: (...args: unknown[]) =>
    mockCancelRoutineDay(...args),
  scheduleRoutineSnooze: (request: unknown, startedGeneration: number) =>
    mockScheduleRoutineSnooze(request, startedGeneration),
}));
jest.mock('../../src/services/api/fastingApi', () => ({
  endFast: jest.fn(),
  fetchCurrentFast: jest.fn(),
}));

const mockSchedule = Notifications.scheduleNotificationAsync as jest.Mock;
const mockAddListener =
  Notifications.addNotificationResponseReceivedListener as jest.Mock;

function coachSnoozeResponse(
  id: string,
  options?: { serverId?: string; accountSessionId?: string | null }
) {
  const serverId = options?.serverId ?? 'server-1';
  const accountSessionId =
    options && 'accountSessionId' in options
      ? options.accountSessionId
      : 'session-a';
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
            ...(accountSessionId ? { accountSessionId } : {}),
          },
        },
      },
    },
  } as unknown as Notifications.NotificationResponse;
}

async function flushAsync() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(async () => {
  jest.clearAllMocks();
  mockSavedServerId.mockReset();
  mockCancelMatching.mockReset();
  mockDismissDelivered.mockReset();
  mockSchedule.mockReset();
  await AsyncStorage.clear();
  await AsyncStorage.setItem(
    '@SparkyFitness/coachNotificationsSession',
    'session-a'
  );
  mockSavedServerId.mockResolvedValue('server-1');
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
      await flushAsync();

      expect(mockSchedule).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      hydrationSpy.mockRestore();
    }
  });

  it('rejects a delayed coach snooze from a previous account on the same server', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    // Previous account switched away and cleanup cleared/rotated the session.
    bumpAccountGeneration();
    await cancelCoachNotificationsForAccountChange();
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-b'
    );

    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockResolvedValueOnce([
        {
          request: {
            identifier: 'coach_stale',
            content: {
              data: {
                kind: 'coach-message',
                serverId: 'server-1',
                accountSessionId: 'session-a',
              },
            },
          },
        } as unknown as Notifications.Notification,
      ]);

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      listener(
        coachSnoozeResponse('coach_stale', { accountSessionId: 'session-a' })
      );
      await flushAsync();

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockDismissDelivered).toHaveBeenCalledWith('coach_stale');
    } finally {
      unsubscribe();
      getPresentedSpy.mockRestore();
    }
  });

  it('does not dismiss a newer reissued coach banner with the same identifier when refusing a stale snooze', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-b'
    );
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockResolvedValueOnce([
        {
          request: {
            identifier: 'coach_reissued',
            content: {
              data: {
                kind: 'coach-message',
                serverId: 'server-1',
                accountSessionId: 'session-b',
              },
            },
          },
        } as unknown as Notifications.Notification,
      ]);

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      listener(
        coachSnoozeResponse('coach_reissued', {
          accountSessionId: 'session-a',
        })
      );
      await flushAsync();

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockDismissDelivered).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
      getPresentedSpy.mockRestore();
    }
  });

  it('allows retrying stale coach dismissal if inspecting presented notifications fails', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-b'
    );
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockRejectedValueOnce(new Error('tray read failed'))
      .mockResolvedValueOnce([
        {
          request: {
            identifier: 'coach_stale_retry',
            content: {
              data: {
                kind: 'coach-message',
                serverId: 'server-1',
                accountSessionId: 'session-a',
              },
            },
          },
        } as unknown as Notifications.Notification,
      ]);

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      const response = coachSnoozeResponse('coach_stale_retry', {
        accountSessionId: 'session-a',
      });
      listener(response);
      await flushAsync();
      expect(mockDismissDelivered).not.toHaveBeenCalled();

      listener(response);
      await flushAsync();
      expect(mockDismissDelivered).toHaveBeenCalledWith('coach_stale_retry');
    } finally {
      unsubscribe();
      getPresentedSpy.mockRestore();
    }
  });

  it('clears the last notification response immediately for non-coach server writes like hydration log', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    const clearLastSpy = jest.fn();
    (
      Notifications as unknown as {
        clearLastNotificationResponse?: jest.Mock;
      }
    ).clearLastNotificationResponse = clearLastSpy;
    const mockFetchContainers = jest.mocked(
      measurementsApi.fetchWaterContainers
    );
    mockFetchContainers.mockRejectedValueOnce(new Error('network error'));
    const mockLogWater = jest.mocked(measurementsApi.logCustomWaterAmount);
    mockLogWater.mockRejectedValueOnce(new Error('write failed'));

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      listener({
        actionIdentifier: HYDRATION_LOG_ACTION,
        notification: {
          date: 1732548600000,
          request: {
            identifier: 'water_1',
            content: {
              categoryIdentifier: HYDRATION_REMINDER_CATEGORY,
              data: { serverId: 'server-1' },
            },
          },
        },
      } as unknown as Notifications.NotificationResponse);
      await flushAsync();

      expect(clearLastSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      delete (
        Notifications as unknown as {
          clearLastNotificationResponse?: jest.Mock;
        }
      ).clearLastNotificationResponse;
    }
  });

  it('preserves the original banner and allows retry when submission-time server lookup transiently fails', async () => {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });

    // Entry lookup succeeds; submission-time lookup inside scheduleScopedCoachNotification throws.
    mockSavedServerId
      .mockResolvedValueOnce('server-1')
      .mockRejectedValueOnce(new Error('storage busy'))
      .mockResolvedValue('server-1');
    const clearLastSpy = jest.fn();
    (
      Notifications as unknown as {
        clearLastNotificationResponse?: jest.Mock;
      }
    ).clearLastNotificationResponse = clearLastSpy;

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      const response = coachSnoozeResponse('coach_retry');
      listener(response);
      await flushAsync();

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockDismissDelivered).not.toHaveBeenCalled();
      expect(clearLastSpy).not.toHaveBeenCalled();

      // Replaying the same response succeeds once storage recovers and preserves accountSessionId.
      listener(response);
      await flushAsync();

      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(mockSchedule.mock.calls[0][0].content.data).toMatchObject({
        serverId: 'server-1',
        accountSessionId: 'session-a',
        snoozed: true,
      });
      expect(mockDismissDelivered).toHaveBeenCalledWith('coach_retry');
      expect(clearLastSpy).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribe();
      delete (
        Notifications as unknown as {
          clearLastNotificationResponse?: jest.Mock;
        }
      ).clearLastNotificationResponse;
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
    const getScheduledSpy = jest
      .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
      .mockImplementationOnce(async () => {
        order.push('cancel');
        return [];
      });

    const unsubscribe = initQuickActionNotificationHandler();
    try {
      listener(coachSnoozeResponse('coach_n2'));
      await flushAsync();
      expect(order).toEqual(['snooze:start']);

      bumpAccountGeneration();
      const cleanupPromise = cancelCoachNotificationsForAccountChange();
      await flushAsync();
      expect(order).toEqual(['snooze:start']);

      releaseSchedule('snoozed-2');
      await cleanupPromise;
      expect(order).toEqual(['snooze:start', 'snooze:done', 'cancel']);
    } finally {
      unsubscribe();
      getScheduledSpy.mockRestore();
    }
  });
});

function routineResponse(actionIdentifier: string, id = 'routine_r1_1') {
  return {
    actionIdentifier,
    notification: {
      date: 1732548600000,
      request: {
        identifier: id,
        content: {
          title: 'Routine reminder',
          body: 'Time for Brush teeth',
          categoryIdentifier: 'routine-reminder',
          data: {
            kind: 'routine-reminder',
            routineId: 'r1',
            name: 'Brush teeth',
            date: '2026-12-20',
            time: '08:00',
            serverId: 'server-1',
          },
        },
      },
    },
  } as unknown as Notifications.NotificationResponse;
}

describe('quickActionNotificationHandler routine reminders', () => {
  function listen() {
    let listener!: (r: Notifications.NotificationResponse) => void;
    mockAddListener.mockImplementationOnce((cb) => {
      listener = cb;
      return { remove: jest.fn() };
    });
    initQuickActionNotificationHandler();
    return listener;
  }

  it('Done ticks the routine on the reminder day and clears its other reminders', async () => {
    mockSetRoutineDone.mockResolvedValue({ id: 'r1', done: true });
    listen()(routineResponse('routine-done'));
    await flushAsync();
    expect(mockSetRoutineDone).toHaveBeenCalledWith(
      'r1',
      '2026-12-20',
      true,
      expect.objectContaining({ id: 'server-1' })
    );
    expect(mockCancelRoutineDay).toHaveBeenCalledWith('r1', '2026-12-20');
    expect(mockDismissDelivered).toHaveBeenCalledWith('routine_r1_1');
  });

  it('Done does not write if the active server changed before getActiveServerConfig resolved', async () => {
    mockGetActiveServerConfig.mockResolvedValueOnce({
      id: 'server-2',
      url: 'https://other.example.com',
    });
    listen()(routineResponse('routine-done', 'routine_r1_switched'));
    await flushAsync();
    expect(mockSetRoutineDone).not.toHaveBeenCalled();
  });

  it('Remind in N min schedules a snoozed copy on the routines channel', async () => {
    listen()(routineResponse('quick-snooze', 'routine_r1_2'));
    await flushAsync();
    expect(mockScheduleRoutineSnooze).toHaveBeenCalled();
    expect(mockSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          categoryIdentifier: 'routine-reminder',
          data: expect.objectContaining({ routineId: 'r1', snoozed: true }),
        }),
      })
    );
    expect(mockSetRoutineDone).not.toHaveBeenCalled();
  });

  it('does not snooze while routine reminders are turned off', async () => {
    appPreferencesStoreModule.useAppPreferencesStore.setState({
      routineRemindersEnabled: false,
    });
    listen()(routineResponse('quick-snooze', 'routine_r1_3'));
    await flushAsync();
    expect(mockSchedule).not.toHaveBeenCalled();
  });
});
