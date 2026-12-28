import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import * as Haptics from 'expo-haptics';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import { Alert, AppState, Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import { catalogText } from '../helpers/catalogText';
import {
  __resetNotificationStateForTests,
  cancelAllScheduledNotifications,
  cancelScheduledNotification,
  dismissDeliveredFastGoalAlerts,
  dismissDeliveredNotification,
  ensureNotificationPermission,
  fireRestCompleteCue,
  initNotifications,
  registerLocalizedNotificationPresentation,
  maybePromptForExactAlarmPermission,
  scheduleFastGoalNotification,
  scheduleFastPreEndNotification,
  scheduleRestNotification,
  scheduleDrinkReminderNotifications,
  scheduleFuelingReminderNotifications,
  scheduleWaterReminderNotifications,
  setNotificationsEnabled,
  setRestTimerNotificationsEnabled,
} from '../../src/services/notifications';
import { ExactAlarmBridge } from '../../src/services/ExactAlarmBridge';
import {
  __resetSoundsForTests,
  setRestKeepAlive,
} from '../../src/services/sounds';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import i18n, { initializeI18n } from '../../src/localization/i18n';

jest.mock('../../src/services/ExactAlarmBridge', () => ({
  ExactAlarmBridge: {
    isAvailable: true,
    canScheduleExactAlarms: jest.fn(async () => false),
    openExactAlarmSettings: jest.fn(async () => undefined),
  },
}));

const mockGetPerms = Notifications.getPermissionsAsync as jest.MockedFunction<
  typeof Notifications.getPermissionsAsync
>;
const mockRequestPerms =
  Notifications.requestPermissionsAsync as jest.MockedFunction<
    typeof Notifications.requestPermissionsAsync
  >;
const mockSchedule =
  Notifications.scheduleNotificationAsync as jest.MockedFunction<
    typeof Notifications.scheduleNotificationAsync
  >;
const mockCancel =
  Notifications.cancelScheduledNotificationAsync as jest.MockedFunction<
    typeof Notifications.cancelScheduledNotificationAsync
  >;
const mockCancelAll =
  Notifications.cancelAllScheduledNotificationsAsync as jest.MockedFunction<
    typeof Notifications.cancelAllScheduledNotificationsAsync
  >;
const mockSetHandler =
  Notifications.setNotificationHandler as jest.MockedFunction<
    typeof Notifications.setNotificationHandler
  >;
const mockSetChannel =
  Notifications.setNotificationChannelAsync as jest.MockedFunction<
    typeof Notifications.setNotificationChannelAsync
  >;
const mockSetCategory =
  Notifications.setNotificationCategoryAsync as jest.MockedFunction<
    typeof Notifications.setNotificationCategoryAsync
  >;
const mockGetAllScheduled =
  Notifications.getAllScheduledNotificationsAsync as jest.MockedFunction<
    typeof Notifications.getAllScheduledNotificationsAsync
  >;
const mockGetPresented =
  Notifications.getPresentedNotificationsAsync as jest.MockedFunction<
    typeof Notifications.getPresentedNotificationsAsync
  >;
const mockDismiss =
  Notifications.dismissNotificationAsync as jest.MockedFunction<
    typeof Notifications.dismissNotificationAsync
  >;
const mockToastShow = Toast.show as jest.MockedFunction<typeof Toast.show>;

function setAppState(state: string): void {
  Object.defineProperty(AppState, 'currentState', {
    get: () => state,
    configurable: true,
  });
}

describe('notifications service', () => {
  beforeEach(async () => {
    await initializeI18n('en');
    await AsyncStorage.clear();
    __resetNotificationStateForTests();
    mockGetPerms.mockReset().mockResolvedValue({ status: 'granted' } as any);
    mockRequestPerms
      .mockReset()
      .mockResolvedValue({ status: 'granted' } as any);
    mockSchedule.mockReset().mockResolvedValue('notif-id' as any);
    mockCancel.mockReset().mockResolvedValue(undefined as any);
    mockCancelAll.mockReset().mockResolvedValue(undefined as any);
    mockSetHandler.mockClear();
    mockSetChannel.mockClear();
    mockSetCategory.mockReset().mockResolvedValue(undefined as any);
    mockGetAllScheduled.mockReset().mockResolvedValue([]);
    mockGetPresented.mockReset().mockResolvedValue([]);
    mockDismiss.mockReset().mockResolvedValue(undefined as any);
    mockToastShow.mockClear();
    setAppState('active');
    Object.defineProperty(Platform, 'OS', {
      get: () => 'ios',
      configurable: true,
    });
  });

  describe('initNotifications', () => {
    it('calls setNotificationHandler once and is idempotent', async () => {
      await initNotifications();
      await initNotifications();
      expect(mockSetHandler).toHaveBeenCalledTimes(1);
    });

    it('registers localized Android presentation in the current language', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      expect(mockSetChannel).toHaveBeenCalledWith(
        'workout-timer',
        expect.objectContaining({ name: 'Workout timer' })
      );
      await i18n.changeLanguage('pl');
      await registerLocalizedNotificationPresentation();
      expect(mockSetChannel).toHaveBeenLastCalledWith(
        'medication-reminders',
        expect.objectContaining({
          name: catalogText('pl', 'notifications.channels.medicationReminders'),
        })
      );
      expect(mockSetCategory).toHaveBeenCalledWith(
        'medication-reminder',
        expect.arrayContaining([
          expect.objectContaining({
            identifier: 'medication-taken',
            buttonTitle: catalogText('pl', 'notifications.actions.logAsTaken'),
          }),
        ])
      );
      await i18n.changeLanguage('en');
      await registerLocalizedNotificationPresentation();
      expect(mockSetChannel).toHaveBeenLastCalledWith(
        'medication-reminders',
        expect.objectContaining({ name: 'Medication reminders' })
      );
    });

    it('creates Android channel with HIGH importance', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      expect(mockSetChannel).toHaveBeenCalledWith(
        'workout-timer',
        expect.objectContaining({
          importance: AndroidImportance.HIGH,
        })
      );
    });

    it('creates a dedicated fasting Android channel', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      expect(mockSetChannel).toHaveBeenCalledWith(
        'fasting',
        expect.objectContaining({
          importance: AndroidImportance.HIGH,
        })
      );
    });

    it('creates a dedicated hydration Android channel', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      expect(mockSetChannel).toHaveBeenCalledWith(
        'hydration',
        expect.objectContaining({ name: 'Hydration reminders' })
      );
    });

    it('creates a dedicated mood check-in Android channel before medication reminders', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      const ids = mockSetChannel.mock.calls.map((call) => call[0]);
      expect(mockSetChannel).toHaveBeenCalledWith(
        'mood-checkin',
        expect.objectContaining({
          name: 'Mood check-ins',
          importance: AndroidImportance.HIGH,
        })
      );
      expect(ids.indexOf('mood-checkin')).toBeLessThan(
        ids.indexOf('medication-reminders')
      );
    });

    it('registers the rest-complete category with a background Complete Set action', async () => {
      await initNotifications();
      expect(mockSetCategory).toHaveBeenCalledWith('rest-complete', [
        expect.objectContaining({
          identifier: 'complete-set',
          buttonTitle: 'Complete Set',
          options: expect.objectContaining({ opensAppToForeground: false }),
        }),
      ]);
    });

    it('registers the symptom nudge category with titled buttons in the current language', async () => {
      await initNotifications();
      expect(mockSetCategory).toHaveBeenCalledWith('symptom-episode-nudge', [
        expect.objectContaining({
          identifier: 'symptom-end-episode',
          buttonTitle: 'End now',
          options: expect.objectContaining({ opensAppToForeground: true }),
        }),
        expect.objectContaining({
          identifier: 'symptom-still-ongoing',
          buttonTitle: 'Still ongoing',
          options: expect.objectContaining({ opensAppToForeground: true }),
        }),
      ]);
      mockSetCategory.mockClear();
      await i18n.changeLanguage('pl');
      await registerLocalizedNotificationPresentation();
      const plCall = mockSetCategory.mock.calls.find(
        (call) => call[0] === 'symptom-episode-nudge'
      );
      expect(plCall?.[1][0].buttonTitle).toBe(
        i18n.t('symptoms.actions.endNow')
      );
      await i18n.changeLanguage('en');
    });

    it('keeps the symptom nudge button titles when i18n returns nothing', async () => {
      // Before i18n has initialised, t() can return undefined, and Android
      // rejects an action without a buttonTitle (#3471).
      const tSpy = jest
        .spyOn(i18n, 't')
        .mockReturnValue(undefined as unknown as string);
      try {
        await registerLocalizedNotificationPresentation();
      } finally {
        tSpy.mockRestore();
      }
      const call = mockSetCategory.mock.calls.find(
        (c) => c[0] === 'symptom-episode-nudge'
      );
      expect(call?.[1].map((action) => action.buttonTitle)).toEqual([
        'End now',
        'Still ongoing',
      ]);
    });

    it('creates the symptom reminder Android channel at startup', async () => {
      Object.defineProperty(Platform, 'OS', {
        get: () => 'android',
        configurable: true,
      });
      await initNotifications();
      expect(mockSetChannel).toHaveBeenCalledWith(
        'symptom-reminders',
        expect.objectContaining({ name: 'Symptom reminders' })
      );
    });

    it('does not create an Android channel on iOS', async () => {
      await initNotifications();
      expect(mockSetChannel).not.toHaveBeenCalled();
    });
  });

  describe('foreground presentation', () => {
    const getHandler = async () => {
      await initNotifications();
      return mockSetHandler.mock.calls[0][0].handleNotification;
    };
    const notificationWith = (categoryIdentifier: string | null) =>
      ({
        request: { content: { categoryIdentifier } },
      }) as Notifications.Notification;

    it('shows a banner for mood check-in reminders', async () => {
      const handler = await getHandler();
      const result = await handler({
        request: {
          content: { categoryIdentifier: null, data: { kind: 'mood-checkin' } },
        },
      } as unknown as Notifications.Notification);
      expect(result.shouldShowBanner).toBe(true);
      expect(result.shouldShowList).toBe(true);
    });

    it('shows a banner for vaccine reminders', async () => {
      const handler = await getHandler();
      const result = await handler({
        request: {
          content: {
            categoryIdentifier: null,
            data: { kind: 'immunization-due' },
          },
        },
      } as unknown as Notifications.Notification);
      expect(result.shouldShowBanner).toBe(true);
      expect(result.shouldShowList).toBe(true);
    });

    it('mutes the rest ping sound while the rest chime is enabled', async () => {
      const handler = await getHandler();
      const result = await handler(notificationWith('rest-complete'));
      expect(result.shouldPlaySound).toBe(false);
    });

    it('restores the rest ping sound when the chime is disabled', async () => {
      useAppPreferencesStore.getState().setRestTimerSoundEnabled(false);
      const handler = await getHandler();
      const result = await handler(notificationWith('rest-complete'));
      expect(result.shouldPlaySound).toBe(true);
    });

    it('hides the rest ping while the app is on screen', async () => {
      const handler = await getHandler();
      const result = await handler(notificationWith('rest-complete'));
      expect(result.shouldShowBanner).toBe(false);
      expect(result.shouldShowList).toBe(false);
    });

    it('sounds and shows the rest ping when the app is only inactive', async () => {
      // The chime is foreground-only, so here the ping is the only cue left.
      setAppState('inactive');
      const handler = await getHandler();
      const result = await handler(notificationWith('rest-complete'));
      expect(result.shouldPlaySound).toBe(true);
      expect(result.shouldShowBanner).toBe(true);
      expect(result.shouldShowList).toBe(true);
    });

    it('mutes the ping off screen when the iOS background chime owns the cue', async () => {
      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);
      setAppState('inactive');
      const handler = await getHandler();
      const result = await handler(notificationWith('rest-complete'));
      expect(result.shouldPlaySound).toBe(false);
      expect(result.shouldShowBanner).toBe(true);
    });

    it('keeps the ping audible off screen when the background chime could not start', async () => {
      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);
      (setAudioModeAsync as jest.Mock).mockRejectedValueOnce(
        new Error('background audio rejected')
      );
      try {
        setRestKeepAlive(true);
        await new Promise((resolve) => setTimeout(resolve, 0));
        setAppState('inactive');
        const handler = await getHandler();
        const result = await handler(notificationWith('rest-complete'));
        expect(result.shouldPlaySound).toBe(true);
      } finally {
        __resetSoundsForTests();
      }
    });

    it('keeps sound for non-rest notifications regardless of the chime preference', async () => {
      const handler = await getHandler();
      const medReminder = await handler(
        notificationWith('medication-reminder')
      );
      expect(medReminder.shouldPlaySound).toBe(true);
      const uncategorized = await handler(notificationWith(null));
      expect(uncategorized.shouldPlaySound).toBe(true);
    });
  });

  describe('ensureNotificationPermission', () => {
    it('returns true for granted without calling requestPermissionsAsync', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      expect(await ensureNotificationPermission()).toBe(true);
      expect(mockRequestPerms).not.toHaveBeenCalled();
    });

    it('requests when undetermined and returns true on grant', async () => {
      mockGetPerms.mockResolvedValue({ status: 'undetermined' } as any);
      mockRequestPerms.mockResolvedValue({ status: 'granted' } as any);
      expect(await ensureNotificationPermission()).toBe(true);
      expect(mockRequestPerms).toHaveBeenCalledTimes(1);
    });

    it('returns false and shows toast exactly once on first denial', async () => {
      mockGetPerms.mockResolvedValue({ status: 'undetermined' } as any);
      mockRequestPerms.mockResolvedValue({ status: 'denied' } as any);

      expect(await ensureNotificationPermission()).toBe(false);
      expect(mockToastShow).toHaveBeenCalledTimes(1);

      // Subsequent undetermined→denied must not re-show the toast.
      expect(await ensureNotificationPermission()).toBe(false);
      expect(mockToastShow).toHaveBeenCalledTimes(1);
    });

    it('returns false without toast when already denied', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as any);
      expect(await ensureNotificationPermission()).toBe(false);
      expect(mockRequestPerms).not.toHaveBeenCalled();
      expect(mockToastShow).not.toHaveBeenCalled();
    });
  });

  describe('scheduleRestNotification', () => {
    it('passes content and trigger, returns mocked ID', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockResolvedValue('mock-id' as any);
      const id = await scheduleRestNotification('Bench Press', 60);
      expect(id).toBe('mock-id');
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'Rest complete',
          body: 'Bench Press',
          sound: true,
          categoryIdentifier: 'rest-complete',
          interruptionLevel: 'timeSensitive',
        }),
        trigger: expect.objectContaining({
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          seconds: 60,
          channelId: 'workout-timer',
        }),
      });
    });

    it('schedules a silent ping when the iOS background chime is on', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockResolvedValue('mock-id' as any);
      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);
      await scheduleRestNotification('Bench Press', 60);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({ sound: false }),
        })
      );
    });

    it('keeps the ping audible when iOS rejects the background audio mode', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockResolvedValue('mock-id' as any);
      useAppPreferencesStore.getState().setRestChimeThroughSilent(true);
      (setAudioModeAsync as jest.Mock).mockRejectedValueOnce(
        new Error('background audio rejected')
      );
      setRestKeepAlive(true);
      await scheduleRestNotification('Bench Press', 60);
      expect(mockSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.objectContaining({ sound: true }),
        })
      );
    });

    it('sweeps stale delivered rest pings, leaving other notifications alone', async () => {
      mockGetPresented.mockResolvedValue([
        {
          request: {
            identifier: 'old-rest',
            content: { categoryIdentifier: 'rest-complete' },
          },
        },
        {
          request: {
            identifier: 'fasting-1',
            content: { categoryIdentifier: null },
          },
        },
      ] as any);
      await scheduleRestNotification('Bench Press', 60);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockDismiss).toHaveBeenCalledTimes(1);
      expect(mockDismiss).toHaveBeenCalledWith('old-rest');
    });

    it('returns null when permission is denied', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as any);
      expect(await scheduleRestNotification('Squat', 60)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('returns null on thrown error', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockRejectedValue(new Error('boom'));
      expect(await scheduleRestNotification('Squat', 60)).toBeNull();
    });
  });

  describe('scheduleFastGoalNotification', () => {
    it('schedules a DATE-trigger notification on the fasting channel for a future target', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockResolvedValue('fast-goal-id' as any);
      const target = new Date(Date.now() + 60 * 60 * 1000).toISOString();

      const id = await scheduleFastGoalNotification(target);

      expect(id).toBe('fast-goal-id');
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'Fasting goal reached',
          data: { kind: 'fasting-goal' },
        }),
        trigger: expect.objectContaining({
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          channelId: 'fasting',
        }),
      });
    });

    it('marks the pre-goal alert as a fasting goal alert too', async () => {
      mockGetPerms.mockResolvedValue({ status: 'granted' } as any);
      mockSchedule.mockResolvedValue('fast-pre-id' as any);
      const target = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

      expect(await scheduleFastPreEndNotification(target, 30)).toBe(
        'fast-pre-id'
      );
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({ data: { kind: 'fasting-goal' } }),
        trigger: expect.objectContaining({ channelId: 'fasting' }),
      });
    });

    it('returns null and schedules nothing for a past target', async () => {
      const target = new Date(Date.now() - 60 * 1000).toISOString();
      const id = await scheduleFastGoalNotification(target);
      expect(id).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('returns null when permission is denied', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as any);
      const target = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      expect(await scheduleFastGoalNotification(target)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('returns null on an invalid date string', async () => {
      expect(await scheduleFastGoalNotification('not-a-date')).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('scheduleWaterReminderNotifications', () => {
    const inHours = (hours: number) =>
      new Date(Date.now() + hours * 60 * 60 * 1000);

    beforeEach(() => {
      useAppPreferencesStore.getState().setWaterReminderEnabled(true);
    });

    it('schedules each future time as a DATE notification on the hydration channel', async () => {
      mockSchedule
        .mockResolvedValueOnce('water-1' as any)
        .mockResolvedValueOnce('water-2' as any);

      const ids = await scheduleWaterReminderNotifications([
        inHours(1),
        inHours(3),
      ]);

      expect(ids).toEqual(['water-1', 'water-2']);
      expect(mockSchedule).toHaveBeenCalledTimes(2);
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'Time to hydrate 💧',
          body: "You haven't logged any water in a while.",
        }),
        trigger: expect.objectContaining({
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          channelId: 'hydration',
        }),
      });
    });

    it('skips times that are already in the past', async () => {
      const ids = await scheduleWaterReminderNotifications([
        new Date(Date.now() - 60 * 1000),
        inHours(1),
      ]);
      expect(ids).toEqual(['notif-id']);
      expect(mockSchedule).toHaveBeenCalledTimes(1);
    });

    it('cancels what it scheduled when a later reminder fails', async () => {
      mockSchedule
        .mockResolvedValueOnce('water-1' as any)
        .mockRejectedValueOnce(new Error('scheduling unavailable'));

      const ids = await scheduleWaterReminderNotifications([
        inHours(1),
        inHours(2),
      ]);

      expect(ids).toEqual([]);
      expect(mockCancel).toHaveBeenCalledWith('water-1');
    });

    it('schedules nothing while the water reminder toggle is off', async () => {
      useAppPreferencesStore.getState().setWaterReminderEnabled(false);
      expect(await scheduleWaterReminderNotifications([inHours(1)])).toEqual(
        []
      );
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('schedules nothing while the master notifications toggle is off', async () => {
      useAppPreferencesStore.getState().setNotificationsEnabled(false);
      expect(await scheduleWaterReminderNotifications([inHours(1)])).toEqual(
        []
      );
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('never prompts and schedules nothing without OS permission', async () => {
      mockGetPerms.mockResolvedValue({ status: 'undetermined' } as any);
      expect(await scheduleWaterReminderNotifications([inHours(1)])).toEqual(
        []
      );
      expect(mockRequestPerms).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('scheduleFuelingReminderNotifications', () => {
    const inHours = (hours: number) =>
      new Date(Date.now() + hours * 60 * 60 * 1000);

    it('schedules each future time on the fueling channel with the portion', async () => {
      mockSchedule
        .mockResolvedValueOnce('fuel-1' as any)
        .mockResolvedValueOnce('fuel-2' as any);

      const ids = await scheduleFuelingReminderNotifications(
        [inHours(1), inHours(2)],
        25,
        'Energy gel'
      );

      expect(ids).toEqual(['fuel-1', 'fuel-2']);
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'Time to fuel ⚡',
          body: 'Take 25 g of carbs.',
          categoryIdentifier: 'fueling-reminder',
          data: {
            kind: 'fueling',
            portionGrams: '25',
            productName: 'Energy gel',
          },
        }),
        trigger: expect.objectContaining({
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          channelId: 'fueling',
        }),
      });
    });

    it('carries the saved food in the reminder data', async () => {
      await scheduleFuelingReminderNotifications([inHours(1)], 22, 'Gel', {
        foodId: 'food-1',
        variantId: 'variant-1',
        servingSize: 60,
        servingUnit: 'ml',
      });

      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          data: {
            kind: 'fueling',
            portionGrams: '22',
            productName: 'Gel',
            foodId: 'food-1',
            variantId: 'variant-1',
            servingSize: '60',
            servingUnit: 'ml',
          },
        }),
        trigger: expect.anything(),
      });
    });

    it('skips times that are already in the past', async () => {
      const ids = await scheduleFuelingReminderNotifications(
        [new Date(Date.now() - 60 * 1000), inHours(1)],
        25,
        'Energy gel'
      );
      expect(ids).toEqual(['notif-id']);
      expect(mockSchedule).toHaveBeenCalledTimes(1);
    });

    it('cancels what it scheduled when a later reminder fails', async () => {
      mockSchedule
        .mockResolvedValueOnce('fuel-1' as any)
        .mockRejectedValueOnce(new Error('scheduling unavailable'));

      const ids = await scheduleFuelingReminderNotifications(
        [inHours(1), inHours(2)],
        25,
        'Energy gel'
      );

      expect(ids).toEqual([]);
      expect(mockCancel).toHaveBeenCalledWith('fuel-1');
    });

    it('schedules nothing while the master notifications toggle is off', async () => {
      useAppPreferencesStore.getState().setNotificationsEnabled(false);
      expect(
        await scheduleFuelingReminderNotifications(
          [inHours(1)],
          25,
          'Energy gel'
        )
      ).toEqual([]);
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('never prompts and schedules nothing without OS permission', async () => {
      mockGetPerms.mockResolvedValue({ status: 'undetermined' } as any);
      expect(
        await scheduleFuelingReminderNotifications(
          [inHours(1)],
          25,
          'Energy gel'
        )
      ).toEqual([]);
      expect(mockRequestPerms).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('scheduleDrinkReminderNotifications', () => {
    const inMinutes = (minutes: number) =>
      new Date(Date.now() + minutes * 60 * 1000);

    it('schedules each future time on the fueling channel with the amount', async () => {
      mockSchedule
        .mockResolvedValueOnce('drink-1' as any)
        .mockResolvedValueOnce('drink-2' as any);

      const ids = await scheduleDrinkReminderNotifications(
        [inMinutes(20), inMinutes(40)],
        150
      );

      expect(ids).toEqual(['drink-1', 'drink-2']);
      expect(mockSchedule).toHaveBeenCalledWith({
        content: expect.objectContaining({
          title: 'Time to drink 💧',
          body: 'Have a drink, about 150 ml.',
        }),
        trigger: expect.objectContaining({
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          channelId: 'fueling',
        }),
      });
    });

    it('cancels what it scheduled when a later reminder fails', async () => {
      mockSchedule
        .mockResolvedValueOnce('drink-1' as any)
        .mockRejectedValueOnce(new Error('scheduling unavailable'));

      const ids = await scheduleDrinkReminderNotifications(
        [inMinutes(20), inMinutes(40)],
        150
      );

      expect(ids).toEqual([]);
      expect(mockCancel).toHaveBeenCalledWith('drink-1');
    });

    it('undoes the chain when notifications are turned off while it is set', async () => {
      mockSchedule.mockImplementationOnce(async () => {
        useAppPreferencesStore.getState().setNotificationsEnabled(false);
        return 'drink-1' as any;
      });

      const ids = await scheduleDrinkReminderNotifications(
        [inMinutes(20), inMinutes(40)],
        150
      );

      expect(ids).toEqual([]);
      expect(mockSchedule).toHaveBeenCalledTimes(1);
      expect(mockCancel).toHaveBeenCalledWith('drink-1');
    });

    it('reports the reminders it could not roll back', async () => {
      mockSchedule
        .mockResolvedValueOnce('drink-1' as any)
        .mockRejectedValueOnce(new Error('scheduling unavailable'));
      mockCancel.mockRejectedValueOnce(new Error('cancel refused'));
      const onUncancelled = jest.fn();

      const ids = await scheduleDrinkReminderNotifications(
        [inMinutes(20), inMinutes(40)],
        150,
        { onUncancelled }
      );

      expect(ids).toEqual([]);
      expect(onUncancelled).toHaveBeenCalledWith(['drink-1']);
    });

    it('schedules nothing while notifications are off or not allowed', async () => {
      useAppPreferencesStore.getState().setNotificationsEnabled(false);
      expect(
        await scheduleDrinkReminderNotifications([inMinutes(20)], 150)
      ).toEqual([]);

      useAppPreferencesStore.getState().setNotificationsEnabled(true);
      mockGetPerms.mockResolvedValue({ status: 'denied' } as any);
      expect(
        await scheduleDrinkReminderNotifications([inMinutes(20)], 150)
      ).toEqual([]);
      expect(mockSchedule).not.toHaveBeenCalled();
    });
  });

  describe('dismissDeliveredFastGoalAlerts', () => {
    const shown = (identifier: string, kind?: string) => ({
      request: { identifier, content: { data: kind ? { kind } : {} } },
    });

    it('clears every fasting goal alert shown, and nothing else', async () => {
      jest
        .mocked(Notifications.getPresentedNotificationsAsync)
        .mockResolvedValueOnce([
          shown('goal-old', 'fasting-goal'),
          shown('pre-old', 'fasting-goal'),
          shown('brush', 'oral-care-reminder'),
          shown('plain'),
        ] as any);

      await dismissDeliveredFastGoalAlerts();

      expect(mockDismiss).toHaveBeenCalledTimes(2);
      expect(mockDismiss).toHaveBeenCalledWith('goal-old');
      expect(mockDismiss).toHaveBeenCalledWith('pre-old');
    });

    it('swallows errors', async () => {
      jest
        .mocked(Notifications.getPresentedNotificationsAsync)
        .mockRejectedValueOnce(new Error('boom'));
      await expect(dismissDeliveredFastGoalAlerts()).resolves.toBeUndefined();
      expect(mockDismiss).not.toHaveBeenCalled();
    });
  });

  describe('dismissDeliveredNotification', () => {
    it('dismisses by identifier', async () => {
      await dismissDeliveredNotification('n-1');
      expect(mockDismiss).toHaveBeenCalledWith('n-1');
    });

    it('swallows errors', async () => {
      mockDismiss.mockRejectedValue(new Error('boom'));
      await expect(
        dismissDeliveredNotification('n-1')
      ).resolves.toBeUndefined();
    });
  });

  describe('fireRestCompleteCue', () => {
    const mockHaptic = Haptics.notificationAsync as jest.MockedFunction<
      typeof Haptics.notificationAsync
    >;
    const mockCreatePlayer = createAudioPlayer as jest.MockedFunction<
      typeof createAudioPlayer
    >;

    beforeEach(() => {
      mockHaptic.mockClear();
      mockCreatePlayer.mockClear();
      __resetSoundsForTests();
      Object.defineProperty(AppState, 'currentState', {
        get: () => 'active',
        configurable: true,
      });
    });

    it('calls Haptics.notificationAsync with Success feedback type', () => {
      fireRestCompleteCue();
      expect(mockHaptic).toHaveBeenCalledTimes(1);
      expect(mockHaptic).toHaveBeenCalledWith(
        Haptics.NotificationFeedbackType.Success
      );
    });

    it('plays the rest chime when the preference is enabled', async () => {
      fireRestCompleteCue();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockCreatePlayer).toHaveBeenCalledTimes(1);
      const player = mockCreatePlayer.mock.results[0].value;
      expect(player.seekTo).toHaveBeenCalledWith(0);
      expect(player.play).toHaveBeenCalledTimes(1);
    });

    it('skips the chime when the preference is disabled but still fires the haptic', async () => {
      useAppPreferencesStore.getState().setRestTimerSoundEnabled(false);
      fireRestCompleteCue();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mockCreatePlayer).not.toHaveBeenCalled();
      expect(mockHaptic).toHaveBeenCalledTimes(1);
    });

    it('swallows rejections from Haptics', () => {
      mockHaptic.mockRejectedValueOnce(new Error('boom'));
      expect(() => fireRestCompleteCue()).not.toThrow();
    });
  });

  describe('notifications-enabled toggle', () => {
    it('updates the in-memory value when toggled', async () => {
      await setNotificationsEnabled(false);
      expect(useAppPreferencesStore.getState().notificationsEnabled).toBe(
        false
      );

      await setNotificationsEnabled(true);
      expect(useAppPreferencesStore.getState().notificationsEnabled).toBe(true);
    });

    it('skips scheduling a rest notification when disabled', async () => {
      await setNotificationsEnabled(false);
      expect(await scheduleRestNotification('Bench Press', 60)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockGetPerms).not.toHaveBeenCalled();
    });

    it('skips scheduling a fast-goal notification when disabled', async () => {
      await setNotificationsEnabled(false);
      const target = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      expect(await scheduleFastGoalNotification(target)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockGetPerms).not.toHaveBeenCalled();
    });

    it('cancels already-scheduled notifications when turned off', async () => {
      await setNotificationsEnabled(false);
      expect(mockCancelAll).toHaveBeenCalledTimes(1);
    });

    it('does not cancel scheduled notifications when turned on', async () => {
      await setNotificationsEnabled(true);
      expect(mockCancelAll).not.toHaveBeenCalled();
    });
  });

  describe('per-category notification toggles', () => {
    it('skips scheduling a rest notification when the rest-timer toggle is off', async () => {
      await setRestTimerNotificationsEnabled(false);
      expect(await scheduleRestNotification('Bench Press', 60)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockGetPerms).not.toHaveBeenCalled();
    });

    it('still schedules a fast-goal notification when only the rest-timer toggle is off', async () => {
      await setRestTimerNotificationsEnabled(false);
      const target = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      expect(await scheduleFastGoalNotification(target)).toBe('notif-id');
    });

    it('skips scheduling a fast-goal notification when the fasting toggle is off', async () => {
      useAppPreferencesStore
        .getState()
        .setFastingGoalNotificationsEnabled(false);
      const target = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      expect(await scheduleFastGoalNotification(target)).toBeNull();
      expect(mockSchedule).not.toHaveBeenCalled();
    });

    it('still schedules a rest notification when only the fasting toggle is off', async () => {
      useAppPreferencesStore
        .getState()
        .setFastingGoalNotificationsEnabled(false);
      expect(await scheduleRestNotification('Bench Press', 60)).toBe(
        'notif-id'
      );
    });

    it('cancels only pending rest pings when the rest-timer toggle is turned off', async () => {
      mockGetAllScheduled.mockResolvedValue([
        {
          identifier: 'rest-1',
          content: { categoryIdentifier: 'rest-complete' },
        },
        {
          identifier: 'med-1',
          content: { categoryIdentifier: 'medication-reminder' },
        },
        { identifier: 'fast-1', content: {} },
      ] as any);

      await setRestTimerNotificationsEnabled(false);

      expect(
        useAppPreferencesStore.getState().restTimerNotificationsEnabled
      ).toBe(false);
      expect(mockCancel).toHaveBeenCalledTimes(1);
      expect(mockCancel).toHaveBeenCalledWith('rest-1');
      expect(mockCancelAll).not.toHaveBeenCalled();
    });

    it('does not cancel anything when the rest-timer toggle is turned on', async () => {
      await setRestTimerNotificationsEnabled(true);
      expect(
        useAppPreferencesStore.getState().restTimerNotificationsEnabled
      ).toBe(true);
      expect(mockGetAllScheduled).not.toHaveBeenCalled();
      expect(mockCancel).not.toHaveBeenCalled();
    });
  });

  describe('cancelAllScheduledNotifications', () => {
    it('calls the expo cancel-all API', async () => {
      await cancelAllScheduledNotifications();
      expect(mockCancelAll).toHaveBeenCalledTimes(1);
    });

    it('swallows errors', async () => {
      mockCancelAll.mockRejectedValue(new Error('boom'));
      await expect(cancelAllScheduledNotifications()).resolves.toBeUndefined();
    });
  });

  describe('cancelScheduledNotification', () => {
    it('no-ops on null', async () => {
      await cancelScheduledNotification(null);
      expect(mockCancel).not.toHaveBeenCalled();
    });

    it('calls the expo API with the id', async () => {
      await cancelScheduledNotification('abc');
      expect(mockCancel).toHaveBeenCalledWith('abc');
    });

    it('swallows errors', async () => {
      mockCancel.mockRejectedValue(new Error('boom'));
      await expect(cancelScheduledNotification('abc')).resolves.toBeUndefined();
    });
  });

  describe('maybePromptForExactAlarmPermission', () => {
    const mockCanExact =
      ExactAlarmBridge.canScheduleExactAlarms as jest.MockedFunction<
        typeof ExactAlarmBridge.canScheduleExactAlarms
      >;
    const mockOpenSettings =
      ExactAlarmBridge.openExactAlarmSettings as jest.MockedFunction<
        typeof ExactAlarmBridge.openExactAlarmSettings
      >;
    let alertSpy: jest.SpyInstance;

    beforeEach(() => {
      alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      mockCanExact.mockReset().mockResolvedValue(false);
      mockOpenSettings.mockReset().mockResolvedValue(undefined);
    });

    afterEach(() => {
      alertSpy.mockRestore();
    });

    it('prompts once and persists the shown flag', async () => {
      await maybePromptForExactAlarmPermission();
      expect(alertSpy).toHaveBeenCalledTimes(1);

      await maybePromptForExactAlarmPermission();
      expect(alertSpy).toHaveBeenCalledTimes(1);
    });

    it('does not prompt when exact alarms are already allowed', async () => {
      mockCanExact.mockResolvedValue(true);
      await maybePromptForExactAlarmPermission();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('does not prompt when the notifications toggle is off', async () => {
      useAppPreferencesStore.getState().setNotificationsEnabled(false);
      await maybePromptForExactAlarmPermission();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('does not prompt without OS notification permission', async () => {
      mockGetPerms.mockResolvedValue({ status: 'denied' } as any);
      await maybePromptForExactAlarmPermission();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    it('the settings button opens the exact-alarm grant screen', async () => {
      await maybePromptForExactAlarmPermission();
      const buttons = alertSpy.mock.calls[0][2] as {
        text: string;
        onPress?: () => void;
      }[];
      const openButton = buttons.find((b) => b.text === 'Open Settings');
      openButton?.onPress?.();
      expect(mockOpenSettings).toHaveBeenCalledTimes(1);
    });
  });
});
