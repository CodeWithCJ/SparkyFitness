import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  COACH_MESSAGE_KIND,
  cancelCoachNotifications,
  cancelCoachNotificationsForAccountChange,
  coachIdentityReadyVersion,
  coachNotificationText,
  notifyNewCoachMessages,
  scheduleScopedCoachNotification,
} from '../../src/services/coachNotificationService';
import * as i18nModule from '../../src/localization/i18n';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import {
  accountGeneration,
  bumpAccountGeneration,
} from '../../src/offline/accountGeneration';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { catalogText } from '../helpers/catalogText';

const mockFetchUnread = jest.fn();
const mockFetchChoices = jest.fn();
const mockHasPermission = jest.fn();
const mockServerId = jest.fn();
const mockSavedServerId = jest.fn();
const mockHasServerTransition = jest.fn();
const mockCancelMatching = jest.fn();
jest.mock('../../src/services/api/coachesApi', () => ({
  fetchUnreadCoachMessages: (...args: unknown[]) => mockFetchUnread(...args),
}));
jest.mock('../../src/services/api/featureChoicesApi', () => ({
  fetchFeatureChoices: () => mockFetchChoices(),
}));
jest.mock('../../src/services/notificationServerScope', () => ({
  currentServerId: () => mockServerId(),
  belongsToOtherServer: (
    serverId: string | null | undefined,
    activeServerId: string | null
  ) => Boolean(serverId) && serverId !== activeServerId,
}));
jest.mock('../../src/services/storage', () => ({
  COACH_NOTIFICATIONS_CLEANUP_PENDING_KEY:
    '@SparkyFitness/coachNotificationsCleanupPending',
  getSavedActiveServerConfigId: () => mockSavedServerId(),
  hasActiveServerConfigTransition: () => mockHasServerTransition(),
}));
jest.mock('../../src/services/notifications', () => ({
  COACHES_CHANNEL_ID: 'coaches',
  COACH_MESSAGE_KIND: 'coach-message',
  COACH_NUDGE_CATEGORY: 'coach-nudge',
  cancelScheduledNotificationsMatching: (...args: unknown[]) =>
    mockCancelMatching(...args),
  ensureCoachesChannel: jest.fn(),
  hasNotificationPermission: () => mockHasPermission(),
}));

const mockSchedule = Notifications.scheduleNotificationAsync as jest.Mock;

const NOW = new Date('2026-11-25T15:30:00.000Z');

const message = (n: number, over: Record<string, unknown> = {}) => ({
  nudge_id: `n${n}`,
  coach_id: 'c1',
  coach_name: null,
  builtin_key: 'recovery',
  text: `Message ${n}`,
  template_key: null,
  template_params: null,
  // Recent relative to NOW (15:01..15:05 UTC).
  created_at: `2026-11-25T15:0${n}:00.000Z`,
  ...over,
});

beforeAll(async () => {
  await initializeI18n('en');
});

beforeEach(async () => {
  jest.clearAllMocks();
  mockFetchUnread.mockReset();
  mockFetchChoices.mockReset();
  mockHasPermission.mockReset();
  mockServerId.mockReset();
  mockSavedServerId.mockReset();
  mockHasServerTransition.mockReset();
  mockCancelMatching.mockReset();
  mockSchedule.mockReset();
  await AsyncStorage.clear();
  mockHasPermission.mockResolvedValue(true);
  mockServerId.mockResolvedValue('server-1');
  mockSavedServerId.mockResolvedValue('server-1');
  mockHasServerTransition.mockReturnValue(false);
  mockFetchChoices.mockResolvedValue({
    feature_choices: { mobile: { aiCoaches: true } },
  });
  mockFetchUnread.mockResolvedValue([]);
  mockSchedule.mockResolvedValue('mock-id');
  // The store restores itself from storage; wait so it cannot overwrite these.
  await useAppPreferencesStore.persist.rehydrate();
  useAppPreferencesStore.setState({
    notificationsEnabled: true,
    coachNotificationsEnabled: true,
    mutedCoachNotificationIds: [],
  });
});

describe('notifyNewCoachMessages', () => {
  it('shows one notification per new message, opening the right thread', async () => {
    mockFetchUnread.mockResolvedValue([message(2), message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(2);
    expect(mockSchedule).toHaveBeenCalledTimes(2);
    const request = mockSchedule.mock.calls[0][0];
    expect(request.content.data).toEqual({
      kind: COACH_MESSAGE_KIND,
      coachId: 'c1',
      nudgeId: 'n2',
      serverId: 'server-1',
      accountSessionId: expect.any(String),
    });
    expect(request.content.title).toBe('Recovery');
    expect(request.content.body).toBe('Message 2');
  });

  it('never notifies the same message twice, and asks only for newer ones', async () => {
    mockFetchUnread.mockResolvedValue([message(2), message(1)]);
    await notifyNewCoachMessages({ now: NOW });
    mockSchedule.mockClear();
    mockFetchUnread.mockResolvedValue([message(2), message(1), message(3)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockFetchUnread).toHaveBeenLastCalledWith(message(2).created_at);
    expect(mockSchedule.mock.calls[0][0].identifier).toBe('coach_n3');
  });

  it('shows at most three at once', async () => {
    mockFetchUnread.mockResolvedValue([1, 2, 3, 4, 5].map((n) => message(n)));
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(3);
  });

  it('skips stale messages older than two hours, while advancing state so they never pop later', async () => {
    const stale = message(1, { created_at: '2026-11-25T12:00:00.000Z' });
    const fresh = message(2, { created_at: '2026-11-25T15:10:00.000Z' });
    mockFetchUnread.mockResolvedValue([fresh, stale]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][0].identifier).toBe('coach_n2');

    // A stale-only batch posts no notification and still marks it seen.
    mockSchedule.mockClear();
    const olderOnly = message(4, { created_at: '2026-11-25T13:00:00.000Z' });
    mockFetchUnread.mockResolvedValue([olderOnly]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).toHaveBeenLastCalledWith(olderOnly.created_at);
  });

  it('reuses pre-fetched feature choices without making a second request', async () => {
    mockFetchUnread.mockResolvedValue([message(1)]);
    const count = await notifyNewCoachMessages({
      featureChoices: { feature_choices: { mobile: { aiCoaches: true } } },
      now: NOW,
    });
    expect(count).toBe(1);
    expect(mockFetchChoices).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent checks on one server, but runs separately if the server switches mid-flight', async () => {
    mockFetchUnread.mockResolvedValue([message(1)]);
    const [a, b] = await Promise.all([
      notifyNewCoachMessages({ now: NOW }),
      notifyNewCoachMessages({ now: NOW }),
    ]);
    expect(a).toBe(1);
    expect(b).toBe(1);
    expect(mockSchedule).toHaveBeenCalledTimes(1);

    mockSchedule.mockClear();
    let releaseServer1!: (value: unknown) => void;
    mockFetchUnread.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseServer1 = resolve;
        })
    );
    mockFetchUnread.mockResolvedValueOnce([message(2)]);

    const server1Run = notifyNewCoachMessages({ now: NOW });
    // Flush until server-1 has claimed its scope and started fetching unread.
    await new Promise((resolve) => setImmediate(resolve));
    mockServerId.mockResolvedValue('server-2');
    const server2Run = notifyNewCoachMessages({ now: NOW });
    releaseServer1([message(3)]);

    expect(await server2Run).toBe(1);
    expect(await server1Run).toBe(0);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][0].content.data.serverId).toBe(
      'server-2'
    );
  });

  it('skips a coach the person muted, but still counts it as seen', async () => {
    useAppPreferencesStore.setState({ mutedCoachNotificationIds: ['c1'] });
    mockFetchUnread.mockResolvedValue([message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    useAppPreferencesStore.setState({ mutedCoachNotificationIds: [] });
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
  });

  it.each([
    ['notifications are off', { notificationsEnabled: false }],
    ['coach notifications are off', { coachNotificationsEnabled: false }],
  ])('does nothing when %s', async (_name, prefs) => {
    useAppPreferencesStore.setState(prefs);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).not.toHaveBeenCalled();
  });

  it('does nothing without permission, a server, or the Coaches feature', async () => {
    mockHasPermission.mockResolvedValue(false);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    mockHasPermission.mockResolvedValue(true);
    mockServerId.mockResolvedValue(null);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    mockServerId.mockResolvedValue('server-1');
    mockFetchChoices.mockResolvedValue({ feature_choices: { mobile: {} } });
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    mockFetchChoices.mockResolvedValue(null);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).not.toHaveBeenCalled();
  });

  it('keeps each server’s state apart', async () => {
    mockFetchUnread.mockResolvedValue([message(1)]);
    await notifyNewCoachMessages({ now: NOW });
    mockServerId.mockResolvedValue('server-2');
    mockSchedule.mockClear();
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
  });

  it('never throws: a failed fetch is tried again next time', async () => {
    mockFetchUnread.mockRejectedValueOnce(new Error('offline'));
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    mockFetchUnread.mockResolvedValue([message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
  });
});

describe('coachNotificationText', () => {
  it('uses the coach name, and the AI’s own text', () => {
    expect(
      coachNotificationText(message(1, { coach_name: 'Race prep' }))
    ).toEqual({ title: 'Race prep', body: 'Message 1' });
    expect(coachNotificationText(message(1)).title).toBe('Recovery');
  });

  it('translates a fixed message with its numbers', () => {
    const text = coachNotificationText(
      message(1, {
        template_key: 'coaches.templates.nutrition.protein_low',
        template_params: { protein_pct_of_goal: 42 },
        builtin_key: 'nutrition',
      })
    );
    expect(text.body).toBe(
      'Protein is at 42% of your goal today. Consider a protein-rich meal.'
    );
  });

  it('reads a weekly review with no calorie target, and never shows a missing number', () => {
    const weekly = (over: Record<string, unknown>) =>
      coachNotificationText(
        message(1, { builtin_key: 'weekly_review', ...over })
      ).body;
    expect(
      weekly({
        template_key: 'coaches.templates.weekly_review.weekly_no_target',
        template_params: { days_logged: 6 },
      })
    ).toBe(
      'No daily calorie target is set, so there is nothing to compare your 6 logged days with. Set one to see how closely you follow it.'
    );
    // A message saved before that text existed, without the share it quotes.
    expect(
      weekly({
        template_key: 'coaches.templates.weekly_review.weekly',
        template_params: { days_logged: 6 },
      })
    ).toBe(
      'No daily calorie target is set, so there is nothing to compare your 6 logged days with. Set one to see how closely you follow it.'
    );
    // Any other text still waiting for a number gives way to the saved text.
    expect(
      coachNotificationText(
        message(1, {
          builtin_key: 'nutrition',
          template_key: 'coaches.templates.nutrition.protein_low',
          template_params: {},
        })
      ).body
    ).toBe('Message 1');
  });

  it('interpolates weekly review notifications from average_intake_percent_of_target', () => {
    const text = coachNotificationText(
      message(1, {
        builtin_key: 'weekly_review',
        template_key: 'coaches.templates.weekly_review.weekly',
        template_params: {
          days_logged: 6,
          average_intake_percent_of_target: 150,
        },
      })
    );
    expect(text.body).toBe(
      'Your week: your weighted average intake was about 150% of your calorie target over 6 logged days.'
    );
  });

  it('formats decimal notification parameters with the active app locale', async () => {
    await i18n.changeLanguage('pl');
    try {
      const text = coachNotificationText(
        message(1, {
          builtin_key: 'recovery',
          template_key: 'coaches.templates.recovery.protein_after_strength',
          template_params: {
            protein_pct_of_goal: 61,
            hours_since_strength: 1.5,
          },
        })
      );
      expect(text.body).toBe(
        catalogText('pl', 'coaches.templates.recovery.protein_after_strength', {
          protein_pct_of_goal: '61',
          hours_since_strength: '1,5',
        })
      );
    } finally {
      await i18n.changeLanguage('en');
    }
  });

  it('falls back to the written text for a template this app does not know', () => {
    expect(
      coachNotificationText(
        message(1, { template_key: 'coaches.templates.new.thing' })
      ).body
    ).toBe('Message 1');
  });

  it('initializes i18n before scheduling notifications in a headless background run', async () => {
    const order: string[] = [];
    const ensureSpy = jest
      .spyOn(i18nModule, 'ensureI18nInitialized')
      .mockImplementation(async () => {
        order.push('i18n');
      });
    mockSchedule.mockImplementationOnce(async () => {
      order.push('schedule');
      return 'mock-id';
    });
    try {
      mockFetchUnread.mockResolvedValue([message(1)]);
      expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
      expect(ensureSpy).toHaveBeenCalledTimes(1);
      expect(order).toEqual(['i18n', 'schedule']);
    } finally {
      ensureSpy.mockRestore();
    }
  });

  it('never returns an empty title when i18n returns an empty string or coach_name is blank', () => {
    const tSpy = jest.spyOn(i18n, 't').mockReturnValue('' as never);
    try {
      expect(coachNotificationText(message(1)).title).toBe('Recovery');
      expect(
        coachNotificationText(
          message(1, { builtin_key: null, coach_name: '   ' })
        ).title
      ).toBe('Coach');
      expect(
        coachNotificationText(
          message(1, { builtin_key: 'sleep_recovery', coach_name: null })
        ).title
      ).toBe('Sleep recovery');
    } finally {
      tSpy.mockRestore();
    }
  });

  it('drops forwarded feature choices if the account or server changes during prerequisite waits', async () => {
    const startedGeneration = accountGeneration();
    mockHasPermission.mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return true;
    });

    expect(
      await notifyNewCoachMessages({
        featureChoices: { feature_choices: { mobile: { aiCoaches: false } } },
        expectedAccountGeneration: startedGeneration,
        expectedServerId: 'server-1',
        now: NOW,
      })
    ).toBe(0);
    expect(mockCancelMatching).not.toHaveBeenCalled();
    expect(mockFetchUnread).not.toHaveBeenCalled();

    const nextGeneration = accountGeneration();
    mockServerId.mockResolvedValueOnce('server-2');
    expect(
      await notifyNewCoachMessages({
        featureChoices: { feature_choices: { mobile: { aiCoaches: false } } },
        expectedAccountGeneration: nextGeneration,
        expectedServerId: 'server-1',
        now: NOW,
      })
    ).toBe(0);
    expect(mockCancelMatching).not.toHaveBeenCalled();
    expect(mockFetchUnread).not.toHaveBeenCalled();
  });

  it('aborts without advancing state if the account changes during currentServerId or inside the scheduling loop', async () => {
    const stale = message(1, { created_at: '2026-11-25T10:00:00.000Z' });
    mockFetchUnread.mockResolvedValueOnce([stale]);
    // 1: initial currentServerId() in notifyNewCoachMessages
    // 2: isSameAccountScope after accountCleanupTail
    // 3: isSameAccountScope after fetchFeatureChoices
    // 4: isSameAccountScope after fetchUnreadCoachMessages -> bump generation during await!
    mockServerId
      .mockResolvedValueOnce('server-1')
      .mockResolvedValueOnce('server-1')
      .mockResolvedValueOnce('server-1')
      .mockImplementationOnce(async () => {
        bumpAccountGeneration();
        return 'server-1';
      });

    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(
      await AsyncStorage.getItem('@SparkyFitness/coachNotifications:server-1')
    ).toBeNull();

    // Account changes between the 1st and 2nd notification in a batch
    mockFetchUnread.mockResolvedValueOnce([message(1), message(2)]);
    mockSchedule.mockImplementationOnce(async () => {
      bumpAccountGeneration();
      return 'id-1';
    });

    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(
      await AsyncStorage.getItem('@SparkyFitness/coachNotifications:server-1')
    ).toBeNull();
  });

  it('clears scheduled notifications, delivered coach notifications, and stored state on account change', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:00:00.000Z', shown: ['n1'] })
    );
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-a'
    );
    const getScheduledSpy = jest
      .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
      .mockResolvedValueOnce([
        {
          identifier: 'snoozed-coach-1',
          content: {
            categoryIdentifier: 'coach-nudge',
            data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
          },
        } as unknown as Notifications.NotificationRequest,
        {
          identifier: 'med_1',
          content: { data: { kind: 'medication' } },
        } as unknown as Notifications.NotificationRequest,
      ]);
    const cancelScheduledSpy = jest
      .spyOn(Notifications, 'cancelScheduledNotificationAsync')
      .mockResolvedValue(undefined);
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockResolvedValueOnce([
        {
          request: {
            identifier: 'coach_n1',
            content: {
              data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
            },
          },
        } as unknown as Notifications.Notification,
        {
          request: {
            identifier: 'med_1',
            content: { data: { kind: 'medication' } },
          },
        } as unknown as Notifications.Notification,
      ]);
    const dismissSpy = jest
      .spyOn(Notifications, 'dismissNotificationAsync')
      .mockResolvedValue(undefined);

    try {
      await cancelCoachNotificationsForAccountChange();

      expect(cancelScheduledSpy).toHaveBeenCalledTimes(1);
      expect(cancelScheduledSpy).toHaveBeenCalledWith('snoozed-coach-1');
      expect(dismissSpy).toHaveBeenCalledTimes(1);
      expect(dismissSpy).toHaveBeenCalledWith('coach_n1');
      expect(
        await AsyncStorage.getItem('@SparkyFitness/coachNotifications:server-1')
      ).toBeNull();
      expect(
        await AsyncStorage.getItem('@SparkyFitness/coachNotificationsSession')
      ).toBeNull();
    } finally {
      getScheduledSpy.mockRestore();
      cancelScheduledSpy.mockRestore();
      getPresentedSpy.mockRestore();
      dismissSpy.mockRestore();
    }
  });

  it('retries failed cursor cleanup before fetching for the next account and aborts if cleanup still fails', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:20:00.000Z', shown: ['old'] })
    );
    const getAllKeysMock = AsyncStorage.getAllKeys as jest.Mock;
    getAllKeysMock
      .mockRejectedValueOnce(new Error('storage busy'))
      .mockRejectedValueOnce(new Error('still busy'));

    await cancelCoachNotificationsForAccountChange();

    // Still failing -> does not reuse old cursor or fetch messages
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).not.toHaveBeenCalled();

    // Next attempt succeeds -> clears old cursor and fetches with since=null
    mockFetchUnread.mockResolvedValueOnce([message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockFetchUnread).toHaveBeenCalledWith(null);
    expect(
      await AsyncStorage.getItem(
        '@SparkyFitness/coachNotificationsCleanupPending'
      )
    ).toBeNull();
  });

  it('preserves failed cursor cleanup invalidation across a simulated app restart', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:20:00.000Z', shown: ['old'] })
    );
    const getAllKeysMock = AsyncStorage.getAllKeys as jest.Mock;
    getAllKeysMock.mockRejectedValueOnce(new Error('storage busy'));

    await cancelCoachNotificationsForAccountChange();
    expect(
      await AsyncStorage.getItem(
        '@SparkyFitness/coachNotificationsCleanupPending'
      )
    ).toBe('1');

    // Reload the module fresh to simulate a cold process restart where
    // in-memory cleanup counters reset to 0.
    await jest.isolateModulesAsync(async () => {
      const restarted =
        require('../../src/services/coachNotificationService') as typeof import('../../src/services/coachNotificationService');
      const restartedStore =
        require('../../src/stores/appPreferencesStore') as typeof import('../../src/stores/appPreferencesStore');
      await restartedStore.useAppPreferencesStore.persist.rehydrate();
      restartedStore.useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        mutedCoachNotificationIds: [],
      });

      // Still failing after restart -> aborts without reusing old cursor.
      getAllKeysMock.mockRejectedValueOnce(new Error('still busy'));
      expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(0);
      expect(mockFetchUnread).not.toHaveBeenCalled();

      // Once storage recovers -> clears stale cursor and fetches with since=null.
      mockFetchUnread.mockResolvedValueOnce([message(1)]);
      expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(1);
      expect(mockFetchUnread).toHaveBeenCalledWith(null);
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBeNull();
    });
  });

  it('retries cursor cleanup and blocks scheduling when clearing the pending marker fails', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:20:00.000Z', shown: ['old'] })
    );
    const removeItemMock = AsyncStorage.removeItem as jest.Mock;
    removeItemMock.mockRejectedValueOnce(new Error('marker delete failed'));

    await cancelCoachNotificationsForAccountChange();
    expect(
      await AsyncStorage.getItem(
        '@SparkyFitness/coachNotificationsCleanupPending'
      )
    ).toBe('1');

    // Marker removal fails again on retry -> aborts without scheduling or saving a cursor.
    removeItemMock.mockRejectedValueOnce(new Error('still failing'));
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();

    // Once marker removal succeeds -> fetches with since=null, notifies once, and clears marker.
    mockFetchUnread.mockResolvedValueOnce([message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockFetchUnread).toHaveBeenCalledWith(null);
    expect(
      await AsyncStorage.getItem(
        '@SparkyFitness/coachNotificationsCleanupPending'
      )
    ).toBeNull();

    // After a simulated restart, the marker is absent so the new cursor stays intact
    // and the already-shown message is not notified again.
    await jest.isolateModulesAsync(async () => {
      const restarted =
        require('../../src/services/coachNotificationService') as typeof import('../../src/services/coachNotificationService');
      const restartedStore =
        require('../../src/stores/appPreferencesStore') as typeof import('../../src/stores/appPreferencesStore');
      await restartedStore.useAppPreferencesStore.persist.rehydrate();
      restartedStore.useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        mutedCoachNotificationIds: [],
      });

      mockFetchUnread.mockResolvedValueOnce([message(1)]);
      expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(0);
      expect(mockFetchUnread).toHaveBeenCalledWith('2026-11-25T15:01:00.000Z');
      expect(mockSchedule).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps native notification cleanup pending across failures and restarts until cancellation and dismissal succeed', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:20:00.000Z', shown: ['old'] })
    );
    const pendingSnooze = {
      identifier: 'snoozed-coach-old',
      content: {
        categoryIdentifier: 'coach-nudge',
        data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
      },
    } as unknown as Notifications.NotificationRequest;
    const deliveredBanner = {
      request: {
        identifier: 'coach_old',
        content: {
          categoryIdentifier: 'coach-nudge',
          data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
        },
      },
    } as unknown as Notifications.Notification;

    const getScheduledSpy = jest
      .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
      .mockRejectedValueOnce(new Error('native schedule list failed'))
      .mockResolvedValue([pendingSnooze]);
    const cancelScheduledSpy = jest
      .spyOn(Notifications, 'cancelScheduledNotificationAsync')
      .mockRejectedValueOnce(new Error('native cancel failed'))
      .mockResolvedValue(undefined);
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockResolvedValue([deliveredBanner]);
    const dismissSpy = jest
      .spyOn(Notifications, 'dismissNotificationAsync')
      .mockRejectedValueOnce(new Error('native dismiss failed'))
      .mockRejectedValueOnce(new Error('still failing in process'))
      .mockRejectedValueOnce(new Error('still failing after restart'))
      .mockResolvedValue(undefined);

    try {
      // Initial account change fails on listing scheduled notifications and
      // dismissing delivered banners; marker must stay set even if cursor
      // deletion itself succeeded.
      await cancelCoachNotificationsForAccountChange();
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBe('1');

      // Same-process retry fails on cancelScheduledNotificationAsync -> blocks
      // replacement banners and keeps the marker pending.
      expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
      expect(mockFetchUnread).not.toHaveBeenCalled();
      expect(mockSchedule).not.toHaveBeenCalled();
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBe('1');

      // Simulate an app restart before native cleanup succeeded: retry still
      // fails on dismissNotificationAsync -> blocks replacement banners.
      await jest.isolateModulesAsync(async () => {
        const restarted =
          require('../../src/services/coachNotificationService') as typeof import('../../src/services/coachNotificationService');
        const restartedStore =
          require('../../src/stores/appPreferencesStore') as typeof import('../../src/stores/appPreferencesStore');
        await restartedStore.useAppPreferencesStore.persist.rehydrate();
        restartedStore.useAppPreferencesStore.setState({
          notificationsEnabled: true,
          coachNotificationsEnabled: true,
          mutedCoachNotificationIds: [],
        });

        expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(0);
        expect(mockFetchUnread).not.toHaveBeenCalled();
        expect(mockSchedule).not.toHaveBeenCalled();
        expect(
          await AsyncStorage.getItem(
            '@SparkyFitness/coachNotificationsCleanupPending'
          )
        ).toBe('1');

        // Next run after native APIs recover cancels the pending snooze,
        // dismisses the delivered banner, clears the marker, and admits new alerts.
        mockFetchUnread.mockResolvedValueOnce([message(1)]);
        expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(1);
        expect(cancelScheduledSpy).toHaveBeenCalledWith('snoozed-coach-old');
        expect(dismissSpy).toHaveBeenCalledWith('coach_old');
        expect(mockFetchUnread).toHaveBeenCalledWith(null);
        expect(
          await AsyncStorage.getItem(
            '@SparkyFitness/coachNotificationsCleanupPending'
          )
        ).toBeNull();
      });
    } finally {
      getScheduledSpy.mockRestore();
      cancelScheduledSpy.mockRestore();
      getPresentedSpy.mockRestore();
      dismissSpy.mockRestore();
      // Reset outer module's in-memory pending cleanup version for later tests.
      await cancelCoachNotificationsForAccountChange();
    }
  });

  it('skips a redundant queued cleanup retry after an earlier post-restart retry already succeeded', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsCleanupPending',
      '1'
    );
    await jest.isolateModulesAsync(async () => {
      const restarted =
        require('../../src/services/coachNotificationService') as typeof import('../../src/services/coachNotificationService');
      const restartedStore =
        require('../../src/stores/appPreferencesStore') as typeof import('../../src/stores/appPreferencesStore');
      await restartedStore.useAppPreferencesStore.persist.rehydrate();
      restartedStore.useAppPreferencesStore.setState({
        notificationsEnabled: true,
        coachNotificationsEnabled: true,
        mutedCoachNotificationIds: [],
      });

      const getScheduledSpy = jest
        .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
        .mockResolvedValue([]);
      const getPresentedSpy = jest
        .spyOn(Notifications, 'getPresentedNotificationsAsync')
        .mockResolvedValue([]);

      try {
        mockFetchUnread.mockResolvedValueOnce([message(1)]);
        const [notifyCount, snoozeScheduled] = await Promise.all([
          restarted.notifyNewCoachMessages({ now: NOW }),
          restarted.scheduleScopedCoachNotification(
            {
              content: { title: 'Recovery', body: 'Snoozed' },
              trigger: null,
            },
            {
              accountGeneration: accountGeneration(),
              serverId: 'server-1',
              accountSessionId: 'stale-session',
            }
          ),
        ]);

        expect(notifyCount).toBe(1);
        expect(snoozeScheduled).toBe(false);
        // Only the first retry swept native notifications; the second saw
        // cleanup was no longer pending and did not wipe the new session.
        expect(getScheduledSpy).toHaveBeenCalledTimes(1);
        expect(getPresentedSpy).toHaveBeenCalledTimes(1);
        expect(
          await AsyncStorage.getItem('@SparkyFitness/coachNotificationsSession')
        ).toEqual(expect.any(String));
      } finally {
        getScheduledSpy.mockRestore();
        getPresentedSpy.mockRestore();
      }
    });
  });

  it('retries pending account cleanup even when coach notifications are turned off', async () => {
    const deliveredBanner = {
      request: {
        identifier: 'coach_old',
        content: {
          categoryIdentifier: 'coach-nudge',
          data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
        },
      },
    } as unknown as Notifications.Notification;
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockResolvedValue([deliveredBanner]);
    const dismissSpy = jest
      .spyOn(Notifications, 'dismissNotificationAsync')
      .mockRejectedValueOnce(new Error('dismiss failed'))
      .mockResolvedValue(undefined);

    try {
      await cancelCoachNotificationsForAccountChange();
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBe('1');

      useAppPreferencesStore.setState({ coachNotificationsEnabled: false });
      expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
      expect(dismissSpy).toHaveBeenCalledTimes(2);
      expect(dismissSpy).toHaveBeenLastCalledWith('coach_old');
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBeNull();
    } finally {
      getPresentedSpy.mockRestore();
      dismissSpy.mockRestore();
    }
  });

  it('waits for an identity-change readiness gate before issuing coach fetches', async () => {
    let releaseCookies!: () => void;
    const cookieGate = new Promise<void>((resolve) => {
      releaseCookies = resolve;
    });
    const cleanupPromise = cancelCoachNotificationsForAccountChange(cookieGate);
    mockFetchUnread.mockResolvedValueOnce([message(1)]);

    const notifyPromise = notifyNewCoachMessages({ now: NOW });
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));

    // Must not call the network until the identity-change cookie sweep completes.
    expect(mockFetchChoices).not.toHaveBeenCalled();
    expect(mockFetchUnread).not.toHaveBeenCalled();

    releaseCookies();
    await cleanupPromise;
    expect(await notifyPromise).toBe(1);
    expect(mockFetchChoices).toHaveBeenCalledTimes(1);
    expect(mockFetchUnread).toHaveBeenCalledTimes(1);
  });

  it('keeps the persisted cleanup marker intact if a coach check runs during an in-flight server config transition and preserves restart recovery', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:20:00.000Z', shown: ['old'] })
    );
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsCleanupPending',
      '1'
    );

    // Simulate saveServerConfig / setActiveServerConfig paused after writing
    // the cleanup marker and before committing credentials / active server.
    mockHasServerTransition.mockReturnValue(true);
    mockFetchUnread.mockResolvedValueOnce([message(1)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(0);
    expect(mockFetchUnread).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(
      await AsyncStorage.getItem(
        '@SparkyFitness/coachNotificationsCleanupPending'
      )
    ).toBe('1');

    // Transition finishes, then the identity callback's own marker write and
    // native cancellation both fail; the marker written before the transition
    // must still survive on disk for post-restart recovery.
    mockHasServerTransition.mockReturnValue(false);
    const pendingSnooze = {
      identifier: 'snoozed-old-account',
      content: {
        categoryIdentifier: 'coach-nudge',
        data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
      },
    } as unknown as Notifications.NotificationRequest;
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error('marker rewrite failed')
    );
    const getScheduledSpy = jest
      .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
      .mockRejectedValueOnce(new Error('native schedule list failed'))
      .mockResolvedValue([pendingSnooze]);
    const cancelScheduledSpy = jest
      .spyOn(Notifications, 'cancelScheduledNotificationAsync')
      .mockResolvedValue(undefined);

    try {
      await cancelCoachNotificationsForAccountChange();
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBe('1');

      await jest.isolateModulesAsync(async () => {
        const restarted =
          require('../../src/services/coachNotificationService') as typeof import('../../src/services/coachNotificationService');
        const restartedStore =
          require('../../src/stores/appPreferencesStore') as typeof import('../../src/stores/appPreferencesStore');
        await restartedStore.useAppPreferencesStore.persist.rehydrate();
        restartedStore.useAppPreferencesStore.setState({
          notificationsEnabled: true,
          coachNotificationsEnabled: true,
          mutedCoachNotificationIds: [],
        });

        mockFetchUnread.mockResolvedValueOnce([message(2)]);
        expect(await restarted.notifyNewCoachMessages({ now: NOW })).toBe(1);
        expect(cancelScheduledSpy).toHaveBeenCalledWith('snoozed-old-account');
        expect(mockFetchUnread).toHaveBeenCalledWith(null);
        expect(
          await AsyncStorage.getItem(
            '@SparkyFitness/coachNotificationsCleanupPending'
          )
        ).toBeNull();
      });
    } finally {
      getScheduledSpy.mockRestore();
      cancelScheduledSpy.mockRestore();
      await cancelCoachNotificationsForAccountChange();
    }
  });

  it('waits for in-flight submissions before a retry cleanup sweeps and clears the marker', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-a'
    );
    const order: string[] = [];
    let releaseSchedule!: (id: string) => void;
    mockSchedule.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          order.push('schedule:start');
          releaseSchedule = (id) => {
            order.push('schedule:done');
            resolve(id);
          };
        })
    );
    const getScheduledSpy = jest
      .spyOn(Notifications, 'getAllScheduledNotificationsAsync')
      .mockImplementationOnce(async () => {
        order.push('sweep');
        return [];
      });

    try {
      const snoozePromise = scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: accountGeneration(),
          serverId: 'server-1',
          accountSessionId: 'session-a',
        }
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['schedule:start']);

      // Simulate a durable marker written by storage.ts while the outgoing
      // native submission is still in flight.
      await AsyncStorage.setItem(
        '@SparkyFitness/coachNotificationsCleanupPending',
        '1'
      );
      const retryNotify = notifyNewCoachMessages({ now: NOW });
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['schedule:start']);

      releaseSchedule('snoozed-late');
      await snoozePromise;
      await retryNotify;
      expect(order).toEqual(['schedule:start', 'schedule:done', 'sweep']);
      expect(
        await AsyncStorage.getItem(
          '@SparkyFitness/coachNotificationsCleanupPending'
        )
      ).toBeNull();
    } finally {
      getScheduledSpy.mockRestore();
    }
  });

  it('discards forwarded featureChoices after waiting on an identity-change cookie gate and re-fetches fresh choices', async () => {
    let releaseCookies!: () => void;
    const cookieGate = new Promise<void>((resolve) => {
      releaseCookies = resolve;
    });
    const cleanupPromise = cancelCoachNotificationsForAccountChange(cookieGate);

    // Caller forwarded an outdated "on" snapshot read before cookies cleared;
    // the successor account actually has aiCoaches turned off.
    mockFetchChoices.mockResolvedValueOnce({
      feature_choices: { mobile: { aiCoaches: false } },
    });
    const notifyPromise = notifyNewCoachMessages({
      featureChoices: { feature_choices: { mobile: { aiCoaches: true } } },
      now: NOW,
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(mockFetchChoices).not.toHaveBeenCalled();

    releaseCookies();
    await cleanupPromise;
    expect(await notifyPromise).toBe(0);
    expect(mockFetchChoices).toHaveBeenCalledTimes(1);
    expect(mockFetchUnread).not.toHaveBeenCalled();
  });

  it('discards forwarded featureChoices when an identity gate already completed after the caller captured coachIdentityReadyVersion', async () => {
    const staleIdentityVersion = coachIdentityReadyVersion();
    await cancelCoachNotificationsForAccountChange();

    // Forwarded snapshot was read as false before the gate finished; the
    // successor account actually has aiCoaches enabled.
    mockFetchChoices.mockResolvedValueOnce({
      feature_choices: { mobile: { aiCoaches: true } },
    });
    mockFetchUnread.mockResolvedValueOnce([message(1)]);
    expect(
      await notifyNewCoachMessages({
        featureChoices: { feature_choices: { mobile: { aiCoaches: false } } },
        expectedIdentityReadyVersion: staleIdentityVersion,
        now: NOW,
      })
    ).toBe(1);
    expect(mockFetchChoices).toHaveBeenCalledTimes(1);
    expect(mockFetchUnread).toHaveBeenCalledTimes(1);
  });

  it('skips cancelling scheduled coach notifications if account generation changed before filtering', async () => {
    const oldGeneration = accountGeneration();
    let capturedPredicate!: (
      request: Notifications.NotificationRequest
    ) => boolean;
    mockCancelMatching.mockImplementationOnce(
      async (predicate: (n: Notifications.NotificationRequest) => boolean) => {
        capturedPredicate = predicate;
      }
    );

    await cancelCoachNotifications('server-1', oldGeneration);
    const successorSnooze = {
      identifier: 'snoozed-successor',
      content: {
        categoryIdentifier: 'coach-nudge',
        data: { kind: COACH_MESSAGE_KIND, serverId: 'server-1' },
      },
    } as unknown as Notifications.NotificationRequest;

    expect(capturedPredicate(successorSnooze)).toBe(true);
    bumpAccountGeneration();
    expect(capturedPredicate(successorSnooze)).toBe(false);
  });

  it('treats an in-flight server config transition during coach snooze as a retryable error', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-a'
    );
    mockHasServerTransition.mockReturnValue(true);
    await expect(
      scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: accountGeneration(),
          serverId: 'server-1',
          accountSessionId: 'session-a',
        }
      )
    ).rejects.toThrow('Server configuration transition in progress');
    expect(mockSchedule).not.toHaveBeenCalled();
  });

  it('guards and tracks scoped coach snooze submissions against account changes and stale sessions', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotificationsSession',
      'session-a'
    );
    const startGen = accountGeneration();
    bumpAccountGeneration();
    expect(
      await scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: startGen,
          serverId: 'server-1',
          accountSessionId: 'session-a',
        }
      )
    ).toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();

    const activeGen = accountGeneration();
    // Stale or missing account session is refused even on the same server.
    expect(
      await scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: activeGen,
          serverId: 'server-1',
          accountSessionId: 'session-previous-account',
        }
      )
    ).toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();

    // Transient server-lookup failure rejects instead of silently returning false.
    mockSavedServerId.mockRejectedValueOnce(new Error('storage busy'));
    await expect(
      scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: activeGen,
          serverId: 'server-1',
          accountSessionId: 'session-a',
        }
      )
    ).rejects.toThrow('storage busy');

    const order: string[] = [];
    let releaseSnooze!: (id: string) => void;
    mockSchedule.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          order.push('snooze:start');
          releaseSnooze = (id) => {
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

    try {
      const snoozePromise = scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        {
          accountGeneration: activeGen,
          serverId: 'server-1',
          accountSessionId: 'session-a',
          isStillEnabled: () => true,
        }
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['snooze:start']);

      bumpAccountGeneration();
      const cleanupPromise = cancelCoachNotificationsForAccountChange();
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['snooze:start']);

      releaseSnooze('snoozed-1');
      await cleanupPromise;
      expect(await snoozePromise).toBe(true);
      expect(order).toEqual(['snooze:start', 'snooze:done', 'cancel']);
    } finally {
      getScheduledSpy.mockRestore();
    }
  });

  it('stops scheduling remaining banners if coach notifications are disabled mid-batch and persists shown progress', async () => {
    const initialSince = '2026-11-25T15:00:00.000Z';
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: initialSince, shown: [] })
    );
    mockFetchUnread.mockResolvedValueOnce([message(1), message(2)]);
    mockSchedule.mockImplementationOnce(async () => {
      useAppPreferencesStore.setState({ coachNotificationsEnabled: false });
      return 'id-1';
    });

    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(
        (await AsyncStorage.getItem(
          '@SparkyFitness/coachNotifications:server-1'
        )) ?? '{}'
      )
    ).toEqual({ since: initialSince, shown: ['n1'] });

    // Re-enabling notifies only the unscheduled message without repeating n1.
    useAppPreferencesStore.setState({ coachNotificationsEnabled: true });
    mockSchedule.mockClear();
    mockFetchUnread.mockResolvedValueOnce([message(1), message(2)]);
    expect(await notifyNewCoachMessages({ now: NOW })).toBe(1);
    expect(mockFetchUnread).toHaveBeenLastCalledWith(initialSince);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][0].identifier).toBe('coach_n2');
  });

  it('waits for an in-flight notification submission without blocking on a pending network fetch during account change', async () => {
    const order: string[] = [];
    let releaseSchedule!: (value: string) => void;
    mockFetchUnread.mockResolvedValueOnce([message(1)]);
    mockSchedule.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          order.push('schedule:start');
          releaseSchedule = (id) => {
            order.push('schedule:done');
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
    const getPresentedSpy = jest
      .spyOn(Notifications, 'getPresentedNotificationsAsync')
      .mockImplementationOnce(async () => {
        order.push('dismiss');
        return [];
      });

    try {
      const notifyPromise = notifyNewCoachMessages({ now: NOW });
      await new Promise((resolve) => setImmediate(resolve));
      expect(order).toEqual(['schedule:start']);

      bumpAccountGeneration();
      const cleanupPromise = cancelCoachNotificationsForAccountChange();
      await new Promise((resolve) => setImmediate(resolve));
      // Cleanup must wait until the outgoing native submission settles.
      expect(order).toEqual(['schedule:start']);

      releaseSchedule('coach_n1');
      await cleanupPromise;
      expect(await notifyPromise).toBe(0);
      expect(order).toEqual([
        'schedule:start',
        'schedule:done',
        'cancel',
        'dismiss',
      ]);

      // A hung network fetch from the previous account must not stall cleanup.
      let releaseHungFetch!: (value: unknown) => void;
      mockFetchUnread.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            releaseHungFetch = resolve;
          })
      );
      const hungRun = notifyNewCoachMessages({ now: NOW });
      await new Promise((resolve) => setImmediate(resolve));
      bumpAccountGeneration();
      await cancelCoachNotificationsForAccountChange();
      releaseHungFetch([message(2)]);
      expect(await hungRun).toBe(0);
    } finally {
      getScheduledSpy.mockRestore();
      getPresentedSpy.mockRestore();
    }
  });
});
