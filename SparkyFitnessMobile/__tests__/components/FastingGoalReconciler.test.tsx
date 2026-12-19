import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import FastingGoalReconciler from '../../src/components/FastingGoalReconciler';
import {
  cancelFastGoalNotification,
  stopFastGoalNotifications,
  useCurrentFast,
  useFastingPreferences,
  __resetFastingReconcileStateForTests,
} from '../../src/hooks/useFasting';
import { __resetFastingReadGateForTests } from '../../src/hooks/fastingReadGate';
import { queryClient } from '../../src/hooks/queryClient';
import {
  fastingCurrentQueryKey,
  featureChoicesQueryKey,
} from '../../src/hooks/queryKeys';
import { useFeatureOnState } from '../../src/hooks/useFeatureOnState';
import { useServerConnection } from '../../src/hooks/useServerConnection';
import { __resetNotificationStateForTests } from '../../src/services/notifications';
import { useAppPreferencesStore } from '../../src/stores/appPreferencesStore';
import { notifyAccountChanged } from '../../src/offline/events';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import type { FeatureOnState } from '../../src/utils/featureOnState';
import type { FastingLog } from '../../src/types/fasting';

// The real reconciler, alert scheduling and notification service run; only
// the reads (the fast, the preferences, the switch, the connection) are
// stubbed, and expo-notifications is the jest.setup mock.
jest.mock('../../src/hooks/useFasting', () => ({
  ...jest.requireActual('../../src/hooks/useFasting'),
  useCurrentFast: jest.fn(),
  useFastingPreferences: jest.fn(),
}));
jest.mock('../../src/hooks/useFeatureOnState', () => ({
  useFeatureOnState: jest.fn(),
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: jest.fn(),
}));

const mockUseCurrentFast = jest.mocked(useCurrentFast);
const mockUseFastingPreferences = jest.mocked(useFastingPreferences);
const mockUseFeatureState = jest.mocked(useFeatureOnState);
const mockUseServerConnection = jest.mocked(useServerConnection);
const mockNotifications = jest.mocked(Notifications);

const GOAL_NOTIF_STORAGE_KEY = '@Fasting:goalNotificationId';
const HOUR = 1000 * 60 * 60;

function activeFast(overrides: Partial<FastingLog> = {}): FastingLog {
  return {
    id: 'fast-1',
    user_id: 'user-1',
    start_time: new Date(Date.now() - HOUR).toISOString(),
    end_time: null,
    target_end_time: new Date(Date.now() + 8 * HOUR).toISOString(),
    duration_minutes: null,
    fasting_type: '16:8 Leangains',
    status: 'ACTIVE',
    created_at: null,
    updated_at: null,
    ...overrides,
  };
}

/** What the fast read gives: undefined until it has answered, and when it
 * answered (`dataUpdatedAt`). */
function mockFast(data: FastingLog | null | undefined, readAt?: number) {
  const refetch = jest.fn(async () => undefined);
  mockUseCurrentFast.mockReturnValue({
    data,
    dataUpdatedAt: readAt,
    refetch,
  } as never);
  return refetch;
}

function mockPreferences(preEndMinutes: number | undefined) {
  mockUseFastingPreferences.mockReturnValue({
    data:
      preEndMinutes === undefined
        ? undefined
        : { pre_end_alert_minutes: preEndMinutes },
  } as never);
}

function mockFeatureState(state: FeatureOnState) {
  const refetch = jest.fn(async () => undefined);
  mockUseFeatureState.mockReturnValue({ state, refetch } as never);
  return refetch;
}

/** The choices as the feature choices query holds them; the switch the
 * reconciler reads is stubbed, but the read gate follows this query. */
function fastingChoices(on: boolean) {
  return { feature_choices: { mobile: { fasting: on } } };
}

function mockConnected(isConnected: boolean) {
  mockUseServerConnection.mockReturnValue({ isConnected } as never);
}

/** Waits for the alert changes the effects started: this one is queued
 * behind them and changes nothing. */
async function afterQueuedChanges(): Promise<void> {
  await act(async () => {
    await cancelFastGoalNotification('no-such-fast');
  });
}

async function storedRecord(): Promise<Record<string, unknown> | null> {
  const raw = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

// AppState listeners, so a test can bring the app back to the foreground.
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

function comeBackToForeground() {
  act(() => appStateListeners.forEach((listener) => listener('active')));
}

describe('FastingGoalReconciler', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    __resetFastingReadGateForTests();
    __resetNotificationStateForTests();
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'granted',
    } as never);
    mockFeatureState('on');
    mockConnected(true);
    mockFast(activeFast());
    mockPreferences(45);
    appStateListeners = [];
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        appStateListeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as never;
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    queryClient.clear();
    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'granted',
    } as never);
  });

  it('renders nothing and follows the Fasting switch', () => {
    const { toJSON } = render(<FastingGoalReconciler />);
    expect(toJSON()).toBeNull();
    expect(mockUseFeatureState).toHaveBeenCalledWith('fasting');
  });

  it.each([
    ['on', true, true],
    ['unknown', true, true],
    ['off', true, false],
    ['on', false, false],
    ['unknown', false, false],
  ] as const)(
    'with fasting %s and a connection %s, reads the fast and the preferences: %s',
    (state, connected, reads) => {
      mockFeatureState(state);
      mockConnected(connected);
      render(<FastingGoalReconciler />);
      expect(mockUseCurrentFast).toHaveBeenLastCalledWith({ enabled: reads });
      expect(mockUseFastingPreferences).toHaveBeenLastCalledWith({
        enabled: reads,
      });
    }
  );

  it('schedules the goal and pre-goal alerts while fasting is on', async () => {
    render(<FastingGoalReconciler />);

    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({
        fastId: 'fast-1',
        preEndMinutes: 45,
      })
    );
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenCalledTimes(
      2
    );
  });

  it('stops them and clears those shown when fasting is turned off, without reading the fast', async () => {
    const view = render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());
    const { notificationId, preEndNotificationId } = (await storedRecord()) as {
      notificationId: string;
      preEndNotificationId: string;
    };

    // Off: the reads are disabled, so neither has an answer.
    mockFeatureState('off');
    mockFast(undefined);
    mockPreferences(undefined);
    view.rerender(<FastingGoalReconciler />);

    await waitFor(() =>
      expect(mockNotifications.dismissNotificationAsync).toHaveBeenCalledWith(
        preEndNotificationId
      )
    );
    expect(mockNotifications.dismissNotificationAsync).toHaveBeenCalledWith(
      notificationId
    );
    expect(
      mockNotifications.cancelScheduledNotificationAsync
    ).toHaveBeenCalledWith(notificationId);
    expect(
      mockNotifications.cancelScheduledNotificationAsync
    ).toHaveBeenCalledWith(preEndNotificationId);
    expect(await storedRecord()).toBeNull();
    expect(useAppPreferencesStore.getState()).toMatchObject({
      notificationsEnabled: true,
      fastingGoalNotificationsEnabled: true,
    });
  });

  it('after fasting is turned back on, schedules nothing from the fast cached before until a read of it started since answers', async () => {
    const view = render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());

    // Off: the alerts stop. The fast read before stays in the cache.
    mockFeatureState('off');
    act(() => {
      queryClient.setQueryData(featureChoicesQueryKey, fastingChoices(false));
    });
    view.rerender(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).toBeNull());
    mockNotifications.scheduleNotificationAsync.mockClear();

    // On again, with only that cached fast: it may have ended meanwhile (on
    // the web), so nothing is scheduled from it, however often it is shown.
    mockFeatureState('on');
    act(() => {
      queryClient.setQueryData(featureChoicesQueryKey, fastingChoices(true));
    });
    view.rerender(<FastingGoalReconciler />);
    await afterQueuedChanges();
    mockFast(
      activeFast({
        target_end_time: new Date(Date.now() + 9 * HOUR).toISOString(),
      })
    );
    view.rerender(<FastingGoalReconciler />);
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // A read started since answers, with a fast started meanwhile: its
    // alerts come.
    const fast2 = activeFast({ id: 'fast-2' });
    mockFast(fast2);
    await act(async () => {
      await queryClient.fetchQuery({
        queryKey: fastingCurrentQueryKey,
        queryFn: async () => fast2,
      });
    });
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-2' })
    );
  });

  it('schedules nothing again when the connection changes after the alerts were cancelled (the fast was ended here)', async () => {
    const view = render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());
    mockNotifications.scheduleNotificationAsync.mockClear();

    // Ending the fast in the app cancels its alerts at once; the read that
    // would show it ended then fails, and the server is seen as gone.
    await act(async () => {
      await cancelFastGoalNotification();
    });
    mockConnected(false);
    view.rerender(<FastingGoalReconciler />);
    await afterQueuedChanges();

    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  it('schedules nothing again when the same fast is read again after the alerts were stopped (fasting turned off on another device)', async () => {
    const fast = activeFast();
    mockFast(fast, Date.now() - 1000);
    const view = render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());
    mockNotifications.scheduleNotificationAsync.mockClear();

    // The background task stops them; back in the app, the fast is read
    // again before the switch is.
    await act(async () => {
      await stopFastGoalNotifications();
    });
    mockFast(fast, Date.now() + 1000);
    view.rerender(<FastingGoalReconciler />);
    await afterQueuedChanges();

    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  it.each(['off', 'unknown'] as const)(
    'never asks for notification permission while fasting is %s',
    async (state) => {
      mockNotifications.getPermissionsAsync.mockResolvedValue({
        status: 'undetermined',
      } as never);
      mockFeatureState(state);
      render(<FastingGoalReconciler />);
      await afterQueuedChanges();

      expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
      expect(
        mockNotifications.scheduleNotificationAsync
      ).not.toHaveBeenCalled();
    }
  );

  it('asks for permission, as before, while fasting is on', async () => {
    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'undetermined',
    } as never);
    render(<FastingGoalReconciler />);
    await afterQueuedChanges();

    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalled();
  });

  it('leaves a scheduled alert alone while the fast cannot be read', async () => {
    const view = render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());

    // The server stops answering: no read, and none of the fast.
    mockConnected(false);
    mockFast(undefined);
    view.rerender(<FastingGoalReconciler />);
    await afterQueuedChanges();

    expect(
      mockNotifications.cancelScheduledNotificationAsync
    ).not.toHaveBeenCalled();
    expect(await storedRecord()).not.toBeNull();
  });

  it.each([
    ['fasting is off', 'off', true],
    ['there is no server connection', 'on', false],
  ] as const)(
    'does not read the fast on return to the foreground while %s',
    (_label, state, connected) => {
      mockFeatureState(state);
      mockConnected(connected);
      const refetchFast = mockFast(undefined);
      render(<FastingGoalReconciler />);

      comeBackToForeground();

      expect(refetchFast).not.toHaveBeenCalled();
    }
  );

  it('reads the fast and the switch again when the app comes back', () => {
    const refetchSwitch = mockFeatureState('on');
    const refetchFast = mockFast(activeFast());
    render(<FastingGoalReconciler />);

    comeBackToForeground();

    expect(refetchFast).toHaveBeenCalledTimes(1);
    expect(refetchSwitch).toHaveBeenCalledTimes(1);
  });

  it('reads the switch again on return even while fasting is off', () => {
    const refetchSwitch = mockFeatureState('off');
    render(<FastingGoalReconciler />);

    comeBackToForeground();

    expect(refetchSwitch).toHaveBeenCalledTimes(1);
  });

  it("renders again on an account change, so the new account's fast applies", async () => {
    render(<FastingGoalReconciler />);
    await waitFor(async () => expect(await storedRecord()).not.toBeNull());
    const renders = mockUseCurrentFast.mock.calls.length;

    // The new account has no fast running.
    mockFast(null);
    act(() => {
      bumpAccountGeneration();
      notifyAccountChanged();
    });

    expect(mockUseCurrentFast.mock.calls.length).toBeGreaterThan(renders);
    await waitFor(async () => expect(await storedRecord()).toBeNull());
    expect(
      mockNotifications.cancelScheduledNotificationAsync
    ).toHaveBeenCalled();
  });
});
