import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  COACH_MESSAGE_KIND,
  cancelCoachNotificationsForAccountChange,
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

const mockFetchUnread = jest.fn();
const mockFetchChoices = jest.fn();
const mockHasPermission = jest.fn();
const mockServerId = jest.fn();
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
  mockCancelMatching.mockReset();
  mockSchedule.mockReset();
  await AsyncStorage.clear();
  mockHasPermission.mockResolvedValue(true);
  mockServerId.mockResolvedValue('server-1');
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

  it('clears scheduled notifications, delivered coach notifications, and stored cursors on account change', async () => {
    await AsyncStorage.setItem(
      '@SparkyFitness/coachNotifications:server-1',
      JSON.stringify({ since: '2026-11-25T15:00:00.000Z', shown: ['n1'] })
    );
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

      expect(mockCancelMatching).toHaveBeenCalledTimes(1);
      expect(dismissSpy).toHaveBeenCalledTimes(1);
      expect(dismissSpy).toHaveBeenCalledWith('coach_n1');
      expect(
        await AsyncStorage.getItem('@SparkyFitness/coachNotifications:server-1')
      ).toBeNull();
    } finally {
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

  it('guards and tracks scoped coach snooze submissions against account changes', async () => {
    const startGen = accountGeneration();
    bumpAccountGeneration();
    expect(
      await scheduleScopedCoachNotification(
        {
          content: { title: 'Recovery', body: 'Snoozed' },
          trigger: null,
        },
        { accountGeneration: startGen, serverId: 'server-1' }
      )
    ).toBe(false);
    expect(mockSchedule).not.toHaveBeenCalled();

    const activeGen = accountGeneration();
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
    mockCancelMatching.mockImplementationOnce(async () => {
      order.push('cancel');
    });

    const snoozePromise = scheduleScopedCoachNotification(
      {
        content: { title: 'Recovery', body: 'Snoozed' },
        trigger: null,
      },
      {
        accountGeneration: activeGen,
        serverId: 'server-1',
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
    mockCancelMatching.mockImplementationOnce(async () => {
      order.push('cancel');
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
      getPresentedSpy.mockRestore();
    }
  });
});
