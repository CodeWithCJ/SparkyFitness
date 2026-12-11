import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  reconcileFastGoalNotification,
  cancelFastGoalNotification,
  hasStoredFastGoalNotification,
  stopFastGoalNotifications,
  useFastingGoalReconciler,
  __resetFastingReconcileStateForTests,
} from '../../src/hooks/useFasting';
import {
  scheduleFastGoalNotification,
  scheduleFastPreEndNotification,
  cancelScheduledNotification,
  dismissDeliveredFastGoalAlerts,
  dismissDeliveredNotification,
  hasNotificationPermission,
} from '../../src/services/notifications';
import type { FeatureOnState } from '../../src/utils/featureOnState';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type { FastingLog } from '../../src/types/fasting';

jest.mock('../../src/services/notifications', () => ({
  FASTING_GOAL_ALERT_KIND: 'fasting-goal',
  FASTING_GOAL_CATEGORY: 'fasting-goal',
  scheduleFastGoalNotification: jest.fn(),
  scheduleFastPreEndNotification: jest.fn(),
  cancelScheduledNotification: jest.fn(),
  cancelScheduledNotificationsMatching: jest.fn(),
  dismissDeliveredNotification: jest.fn(),
  dismissDeliveredFastGoalAlerts: jest.fn(),
  hasNotificationPermission: jest.fn(),
}));

const mockSchedule = scheduleFastGoalNotification as jest.MockedFunction<
  typeof scheduleFastGoalNotification
>;
const mockSchedulePreEnd =
  scheduleFastPreEndNotification as jest.MockedFunction<
    typeof scheduleFastPreEndNotification
  >;
const mockCancel = cancelScheduledNotification as jest.MockedFunction<
  typeof cancelScheduledNotification
>;
const mockDismiss = jest.mocked(dismissDeliveredNotification);
const mockDismissAllShown = jest.mocked(dismissDeliveredFastGoalAlerts);
const mockHasPermission = jest.mocked(hasNotificationPermission);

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

type ReconcilerInput = Parameters<typeof useFastingGoalReconciler>[0];

/** The reconciler's input with fasting on and the preferences loaded. */
function input(overrides: Partial<ReconcilerInput> = {}): ReconcilerInput {
  return {
    currentFast: null,
    preEndMinutes: 30,
    featureState: 'on',
    refetch: jest.fn(),
    ...overrides,
  };
}

/** Waits for every alert change already started: this one is queued behind
 * them and changes nothing (no record belongs to that fast). */
async function afterQueuedChanges(): Promise<void> {
  await act(async () => {
    await cancelFastGoalNotification('no-such-fast');
  });
}

async function storedRecord(): Promise<Record<string, unknown> | null> {
  const raw = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

function resetNotificationMocks() {
  mockSchedule.mockReset().mockResolvedValue('notif-1');
  mockSchedulePreEnd.mockReset().mockResolvedValue('notif-pre-1');
  mockCancel.mockReset().mockResolvedValue(undefined);
  mockDismiss.mockReset().mockResolvedValue(undefined);
  mockDismissAllShown.mockReset().mockResolvedValue(undefined);
  mockHasPermission.mockReset().mockResolvedValue(true);
}

describe('reconcileFastGoalNotification', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    mockSchedule.mockReset().mockResolvedValue('notif-1');
    mockSchedulePreEnd.mockReset().mockResolvedValue('notif-pre-1');
    mockCancel.mockReset().mockResolvedValue(undefined);
  });

  test('schedules once for an active fast with a future target', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast);

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule).toHaveBeenCalledWith(fast.target_end_time, 'fast-1');
    expect(mockSchedulePreEnd).toHaveBeenCalledTimes(1);
    expect(mockSchedulePreEnd).toHaveBeenCalledWith(
      fast.target_end_time,
      30,
      'fast-1'
    );
    const stored = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
    expect(JSON.parse(stored as string)).toEqual({
      fastId: 'fast-1',
      target: fast.target_end_time,
      notificationId: 'notif-1',
      preEndNotificationId: 'notif-pre-1',
      preEndMinutes: 30,
    });
  });

  test('uses the saved pre-goal minutes and reschedules when they change', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast, undefined, 45);
    expect(mockSchedulePreEnd).toHaveBeenLastCalledWith(
      fast.target_end_time,
      45,
      'fast-1'
    );

    await reconcileFastGoalNotification(fast, undefined, 45);
    expect(mockSchedulePreEnd).toHaveBeenCalledTimes(1);

    await reconcileFastGoalNotification(fast, undefined, 10);
    expect(mockSchedulePreEnd).toHaveBeenCalledTimes(2);
    expect(mockSchedulePreEnd).toHaveBeenLastCalledWith(
      fast.target_end_time,
      10,
      'fast-1'
    );
  });

  test('skips the pre-goal reminder when the minutes are 0', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast, undefined, 0);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedulePreEnd).not.toHaveBeenCalled();
  });

  test('is idempotent across repeated reconciles for the same fast', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast);
    await reconcileFastGoalNotification(fast);
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedulePreEnd).toHaveBeenCalledTimes(1);
  });

  test('cancels and forgets when there is no active fast', async () => {
    await reconcileFastGoalNotification(activeFast());
    await reconcileFastGoalNotification(null);

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();
  });

  test('cancels when the fast is no longer ACTIVE', async () => {
    await reconcileFastGoalNotification(activeFast());
    await reconcileFastGoalNotification(activeFast({ status: 'COMPLETED' }));
    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
  });

  test('schedules nothing when the active fast has a null target', async () => {
    await reconcileFastGoalNotification(activeFast({ target_end_time: null }));
    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockSchedulePreEnd).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();
  });

  test('replaces a stale notification when the active fast changes', async () => {
    await reconcileFastGoalNotification(activeFast({ id: 'fast-1' }));
    mockSchedule.mockResolvedValueOnce('notif-2');
    mockSchedulePreEnd.mockResolvedValueOnce('notif-pre-2');
    const secondFast = activeFast({ id: 'fast-2' });
    await reconcileFastGoalNotification(secondFast);

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    const stored = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
    expect(JSON.parse(stored as string)).toEqual({
      fastId: 'fast-2',
      target: secondFast.target_end_time,
      notificationId: 'notif-2',
      preEndNotificationId: 'notif-pre-2',
      preEndMinutes: 30,
    });
  });

  test('reschedules when the same fast has its target time edited elsewhere', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast);

    // Same fast id, but the goal was edited (e.g. on web) to a later target.
    const newTarget = new Date(Date.now() + 12 * HOUR).toISOString();
    mockSchedule.mockResolvedValueOnce('notif-2');
    mockSchedulePreEnd.mockResolvedValueOnce('notif-pre-2');
    await reconcileFastGoalNotification(
      activeFast({ target_end_time: newTarget })
    );

    // Old alert cancelled, new one scheduled for the new target.
    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(mockSchedule).toHaveBeenLastCalledWith(newTarget, 'fast-1');
    expect(mockSchedule).toHaveBeenCalledTimes(2);
    const stored = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
    expect(JSON.parse(stored as string)).toEqual({
      fastId: 'fast-1',
      target: newTarget,
      notificationId: 'notif-2',
      preEndNotificationId: 'notif-pre-2',
      preEndMinutes: 30,
    });
  });

  test('treats a legacy record without a target as stale and reschedules', async () => {
    // Simulate a record persisted before `target` was tracked.
    await AsyncStorage.setItem(
      GOAL_NOTIF_STORAGE_KEY,
      JSON.stringify({ fastId: 'fast-1', notificationId: 'notif-legacy' })
    );

    mockSchedule.mockResolvedValueOnce('notif-2');
    await reconcileFastGoalNotification(activeFast({ id: 'fast-1' }));

    expect(mockCancel).toHaveBeenCalledWith('notif-legacy');
    expect(mockSchedule).toHaveBeenCalledTimes(1);
  });
});

describe('cancelFastGoalNotification', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    mockSchedule.mockReset().mockResolvedValue('notif-1');
    mockSchedulePreEnd.mockReset().mockResolvedValue('notif-pre-1');
    mockCancel.mockReset().mockResolvedValue(undefined);
  });

  test('cancels and clears a stored notification', async () => {
    await reconcileFastGoalNotification(activeFast());
    await cancelFastGoalNotification();
    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();
  });

  test('no-ops when nothing is stored', async () => {
    await cancelFastGoalNotification();
    expect(mockCancel).not.toHaveBeenCalled();
  });

  test('skips cancelling when fastId does not match the stored notification', async () => {
    await reconcileFastGoalNotification(activeFast({ id: 'fast-new' }));
    await cancelFastGoalNotification('fast-old');
    expect(mockCancel).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).not.toBeNull();

    await cancelFastGoalNotification('fast-new');
    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();
  });
});

describe('useFastingGoalReconciler notification preferences', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    __resetAppPreferencesStoreForTests();
    await AsyncStorage.clear();
    mockSchedule.mockReset().mockResolvedValue('notif-1');
    mockSchedulePreEnd.mockReset().mockResolvedValue('notif-pre-1');
    mockCancel.mockReset().mockResolvedValue(undefined);
  });

  test('disabling the fasting toggle cancels the goal ping; re-enabling reschedules it', async () => {
    const fast = activeFast();
    renderHook(() => useFastingGoalReconciler(input({ currentFast: fast })));

    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    act(() => {
      useAppPreferencesStore
        .getState()
        .setFastingGoalNotificationsEnabled(false);
    });

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('notif-1'));
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();

    mockSchedule.mockResolvedValueOnce('notif-2');
    mockSchedulePreEnd.mockResolvedValueOnce('notif-pre-2');
    act(() => {
      useAppPreferencesStore
        .getState()
        .setFastingGoalNotificationsEnabled(true);
    });

    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(2));
    const stored = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
    expect(JSON.parse(stored as string).notificationId).toBe('notif-2');
  });

  test('disabling the master notifications toggle also cancels the goal ping', async () => {
    const fast = activeFast();
    renderHook(() => useFastingGoalReconciler(input({ currentFast: fast })));

    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    act(() => {
      useAppPreferencesStore.getState().setNotificationsEnabled(false);
    });

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('notif-1'));
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY)).toBeNull();
  });

  test('does not schedule while the fasting toggle is off', async () => {
    useAppPreferencesStore.getState().setFastingGoalNotificationsEnabled(false);
    renderHook(() =>
      useFastingGoalReconciler(input({ currentFast: activeFast() }))
    );

    // Flush the effect's async cancel pass (a no-op with nothing stored).
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockCancel).not.toHaveBeenCalled();
    expect(mockSchedule).not.toHaveBeenCalled();
  });
});

describe('reconcileFastGoalNotification while it is not known whether fasting is on (keep)', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    resetNotificationMocks();
  });

  test('schedules nothing where nothing is scheduled, and never asks for permission', async () => {
    await reconcileFastGoalNotification(activeFast(), undefined, 30, 'keep');

    expect(mockSchedule).not.toHaveBeenCalled();
    expect(mockSchedulePreEnd).not.toHaveBeenCalled();
    expect(mockHasPermission).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  test('cancels a scheduled alert once its fast has ended', async () => {
    await reconcileFastGoalNotification(activeFast());
    await reconcileFastGoalNotification(null, undefined, undefined, 'keep');

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await storedRecord()).toBeNull();
  });

  test('moves a scheduled alert when the goal changed', async () => {
    await reconcileFastGoalNotification(activeFast(), undefined, 45);
    const newTarget = new Date(Date.now() + 12 * HOUR).toISOString();
    mockSchedule.mockResolvedValueOnce('notif-2');
    mockSchedulePreEnd.mockResolvedValueOnce('notif-pre-2');

    // The preferences are not known either: the alert keeps its own warning.
    await reconcileFastGoalNotification(
      activeFast({ target_end_time: newTarget }),
      undefined,
      undefined,
      'keep'
    );

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockSchedule).toHaveBeenLastCalledWith(newTarget, 'fast-1');
    expect(mockSchedulePreEnd).toHaveBeenLastCalledWith(
      newTarget,
      45,
      'fast-1'
    );
    expect(await storedRecord()).toMatchObject({
      target: newTarget,
      notificationId: 'notif-2',
      preEndMinutes: 45,
    });
  });

  test('leaves an alert that is in step alone, keeping its own pre-goal warning', async () => {
    const fast = activeFast();
    await reconcileFastGoalNotification(fast, undefined, 45);
    await reconcileFastGoalNotification(fast, undefined, undefined, 'keep');

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockCancel).not.toHaveBeenCalled();
    expect(await storedRecord()).toMatchObject({ notificationId: 'notif-1' });
  });

  test('drops an alert it would have to move without notification permission', async () => {
    await reconcileFastGoalNotification(activeFast());
    mockHasPermission.mockResolvedValue(false);

    await reconcileFastGoalNotification(
      activeFast({
        target_end_time: new Date(Date.now() + 12 * HOUR).toISOString(),
      }),
      undefined,
      30,
      'keep'
    );

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(await storedRecord()).toBeNull();
  });

  test('cancels the alert of a fast that is over and schedules none for a new one', async () => {
    await reconcileFastGoalNotification(activeFast({ id: 'fast-1' }));
    await reconcileFastGoalNotification(
      activeFast({ id: 'fast-2' }),
      undefined,
      30,
      'keep'
    );

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockHasPermission).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });
});

describe('stopFastGoalNotifications (fasting turned off)', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    resetNotificationMocks();
  });

  test('cancels the alerts, clears those already shown and forgets them', async () => {
    await reconcileFastGoalNotification(activeFast());
    expect(await hasStoredFastGoalNotification()).toBe(true);

    await stopFastGoalNotifications();

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(mockDismiss).toHaveBeenCalledWith('notif-1');
    expect(mockDismiss).toHaveBeenCalledWith('notif-pre-1');
    expect(mockDismissAllShown).toHaveBeenCalledTimes(1);
    expect(await hasStoredFastGoalNotification()).toBe(false);
  });

  test('still clears the alerts shown for a fast that has ended', async () => {
    // The fast ended (its record went with it) after its goal alert was
    // shown; that alert is still in the tray.
    await stopFastGoalNotifications();

    expect(mockCancel).not.toHaveBeenCalled();
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(mockDismissAllShown).toHaveBeenCalledTimes(1);
  });

  test('stops an alert that was still being scheduled when fasting was turned off', async () => {
    let finishScheduling: (id: string) => void = () => undefined;
    mockSchedule.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          finishScheduling = resolve;
        })
    );

    // Scheduling waits (behind a permission prompt, say) while fasting is
    // turned off.
    const scheduling = reconcileFastGoalNotification(activeFast());
    await waitFor(() => expect(mockSchedule).toHaveBeenCalled());
    const stopping = stopFastGoalNotifications();
    finishScheduling('notif-1');
    await Promise.all([scheduling, stopping]);

    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await storedRecord()).toBeNull();
  });
});

describe('useFastingGoalReconciler and the Fasting switch (#3487)', () => {
  beforeEach(async () => {
    __resetFastingReconcileStateForTests();
    __resetAppPreferencesStoreForTests();
    await AsyncStorage.clear();
    resetNotificationMocks();
  });

  const renderReconciler = (initial: ReconcilerInput) =>
    renderHook((props: ReconcilerInput) => useFastingGoalReconciler(props), {
      initialProps: initial,
    });

  // Fasting off: the queries are disabled, so neither the fast nor the
  // preferences are known.
  const off = input({
    featureState: 'off',
    currentFast: undefined,
    preEndMinutes: undefined,
  });

  test('stops the alerts and clears those shown when fasting is turned off, then brings them back', async () => {
    const fast = activeFast();
    const view = renderReconciler(input({ currentFast: fast }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    view.rerender(off);

    await waitFor(() => expect(mockDismiss).toHaveBeenCalledWith('notif-1'));
    expect(mockDismiss).toHaveBeenCalledWith('notif-pre-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-1');
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await storedRecord()).toBeNull();
    // The switch only hides: the alert preferences are never written.
    expect(useAppPreferencesStore.getState()).toMatchObject({
      notificationsEnabled: true,
      fastingGoalNotificationsEnabled: true,
    });

    // Back on, with only the fast cached from before: nothing is scheduled
    // from it until the fast has been read again.
    view.rerender(input({ currentFast: fast, awaitingRead: true }));
    await afterQueuedChanges();
    expect(mockSchedule).toHaveBeenCalledTimes(1);

    // That read answers: the alerts come back.
    mockSchedule.mockResolvedValueOnce('notif-2');
    view.rerender(input({ currentFast: fast }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(2));
    expect(await storedRecord()).toMatchObject({ notificationId: 'notif-2' });
  });

  test.each([
    ['off', 'off'],
    ['not known', 'unknown'],
  ] as const)(
    'schedules nothing and never asks for permission while fasting is %s',
    async (_label, featureState: FeatureOnState) => {
      renderReconciler(input({ featureState, currentFast: activeFast() }));
      await afterQueuedChanges();

      expect(mockSchedule).not.toHaveBeenCalled();
      expect(mockSchedulePreEnd).not.toHaveBeenCalled();
      expect(mockHasPermission).not.toHaveBeenCalled();
      expect(await storedRecord()).toBeNull();
    }
  );

  test('keeps a scheduled alert in step while it is not known whether fasting is on', async () => {
    const view = renderReconciler(input({ currentFast: activeFast() }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    // The choices cannot be read, and the fast ends.
    view.rerender(
      input({
        featureState: 'unknown',
        currentFast: null,
        preEndMinutes: undefined,
      })
    );

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('notif-1'));
    expect(mockDismiss).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  test.each(['on', 'unknown'] as const)(
    'leaves a scheduled alert alone while the fast has not been read (fasting %s, offline)',
    async (featureState) => {
      const view = renderReconciler(input({ currentFast: activeFast() }));
      await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

      // Signed in again or offline: the fast has no answer yet.
      view.rerender(input({ featureState, currentFast: undefined }));
      await afterQueuedChanges();
      expect(mockCancel).not.toHaveBeenCalled();
      expect(await storedRecord()).toMatchObject({ notificationId: 'notif-1' });

      // An answer of "no active fast" does cancel it.
      view.rerender(input({ featureState, currentFast: null }));
      await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('notif-1'));
    }
  );

  test('clears the alerts shown when fasting is turned off, also with the goal alerts setting off', async () => {
    useAppPreferencesStore.setState({ fastingGoalNotificationsEnabled: false });
    renderReconciler(off);
    await afterQueuedChanges();

    expect(mockDismissAllShown).toHaveBeenCalled();
    // The setting is left as it was.
    expect(
      useAppPreferencesStore.getState().fastingGoalNotificationsEnabled
    ).toBe(false);
  });

  test('cancels the alerts of a fast that ended while the fasting preferences are not known', async () => {
    const fast = activeFast();
    const view = renderReconciler(input({ currentFast: fast }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    // The fast ends, and the preferences cannot be read (nothing cached).
    view.rerender(input({ currentFast: null, preEndMinutes: undefined }));

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith('notif-1'));
    expect(mockCancel).toHaveBeenCalledWith('notif-pre-1');
    expect(await storedRecord()).toBeNull();
  });

  test('waits for the fasting preferences before scheduling', async () => {
    const fast = activeFast();
    const view = renderReconciler(
      input({ currentFast: fast, preEndMinutes: undefined })
    );
    await afterQueuedChanges();
    expect(mockSchedule).not.toHaveBeenCalled();

    view.rerender(input({ currentFast: fast, preEndMinutes: 45 }));
    await waitFor(() =>
      expect(mockSchedulePreEnd).toHaveBeenCalledWith(
        fast.target_end_time,
        45,
        'fast-1'
      )
    );
  });

  test('schedules the alerts again once the fast is read again, not on a fresh read of the choices, when the background task stopped them meanwhile', async () => {
    const fast = activeFast();
    const refetch = jest.fn();
    const view = renderReconciler(
      input({ currentFast: fast, choicesReadAt: 1000, refetch })
    );
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    // While the app was away, the background task read Fasting off (turned
    // off on another phone) and stopped the alerts, which makes the app wait
    // for a new read of the fast; it was then turned back on, so the read on
    // resume says on.
    await act(async () => {
      await stopFastGoalNotifications();
    });
    expect(await storedRecord()).toBeNull();

    view.rerender(
      input({
        currentFast: fast,
        choicesReadAt: 2000,
        awaitingRead: true,
        refetch,
      })
    );
    await afterQueuedChanges();
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(await storedRecord()).toBeNull();

    // The fast has been read again: the alerts come back.
    mockSchedule.mockResolvedValueOnce('notif-2');
    view.rerender(input({ currentFast: fast, choicesReadAt: 2000, refetch }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(2));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ notificationId: 'notif-2' })
    );
  });

  test('schedules nothing on resume while the choices have not been read again (offline, or the read failed)', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as never;
      });
    renderReconciler(input({ currentFast: activeFast(), choicesReadAt: 1000 }));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    // Fasting was turned off elsewhere and the background task stopped the
    // alerts; the app comes back with only the cached "on".
    await act(async () => {
      await stopFastGoalNotifications();
    });
    act(() => listeners.forEach((listener) => listener('active')));
    await afterQueuedChanges();

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(await storedRecord()).toBeNull();
    spy.mockRestore();
  });

  test('changes nothing when the choices are read again and the alert is still on record', async () => {
    const spy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation(() => ({ remove: jest.fn() }) as never);
    const fast = activeFast();
    const refetch = jest.fn();
    const view = renderReconciler(
      input({ currentFast: fast, choicesReadAt: 1000, refetch })
    );
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));

    view.rerender(input({ currentFast: fast, choicesReadAt: 2000, refetch }));
    await afterQueuedChanges();

    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockCancel).not.toHaveBeenCalled();
    view.unmount();
    spy.mockRestore();
  });

  test('reads the fast again when the app comes back to the foreground', () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    const spy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_type, listener) => {
        listeners.push(listener as (state: AppStateStatus) => void);
        return { remove: jest.fn() } as never;
      });
    const refetch = jest.fn();
    renderReconciler(input({ refetch }));

    act(() => listeners.forEach((listener) => listener('active')));

    expect(refetch).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});
