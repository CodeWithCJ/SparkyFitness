import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';

import FastingGoalReconciler from '../../src/components/FastingGoalReconciler';
import {
  cancelFastGoalNotification,
  __resetFastingReconcileStateForTests,
} from '../../src/hooks/useFasting';
import { queryClient } from '../../src/hooks/queryClient';
import { fastingCurrentQueryKey } from '../../src/hooks/queryKeys';
import { useFeatureOnState } from '../../src/hooks/useFeatureOnState';
import { useServerConnection } from '../../src/hooks/useServerConnection';
import {
  fetchCurrentFast,
  fetchFastingPreferences,
} from '../../src/services/api/fastingApi';
import { ApiError } from '../../src/services/api/errors';
import { __resetNotificationStateForTests } from '../../src/services/notifications';
import type { FeatureOnState } from '../../src/utils/featureOnState';
import type { FastingLog } from '../../src/types/fasting';

// The real reconciler, current-fast query and alert scheduling run; only the
// server calls, the switch and the connection are stubbed. Each read of the
// fast is held until the test answers it.
jest.mock('../../src/services/api/fastingApi', () => ({
  ...jest.requireActual('../../src/services/api/fastingApi'),
  fetchCurrentFast: jest.fn(),
  fetchFastingPreferences: jest.fn(),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useFeatureOnState', () => ({
  useFeatureOnState: jest.fn(),
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: jest.fn(),
}));

const mockFetchCurrentFast = jest.mocked(fetchCurrentFast);
const mockFetchPreferences = jest.mocked(fetchFastingPreferences);
const mockUseFeatureState = jest.mocked(useFeatureOnState);
const mockUseServerConnection = jest.mocked(useServerConnection);
const mockNotifications = jest.mocked(Notifications);

const GOAL_NOTIF_STORAGE_KEY = '@Fasting:goalNotificationId';
const HOUR = 1000 * 60 * 60;

// A clock the test moves on, so every read answers at a later time than the
// step before it.
let now = 0;
function later() {
  now += 1000;
}

function activeFast(id: string): FastingLog {
  return {
    id,
    user_id: 'user-1',
    start_time: new Date(now - HOUR).toISOString(),
    end_time: null,
    target_end_time: new Date(now + 8 * HOUR).toISOString(),
    duration_minutes: null,
    fasting_type: '16:8 Leangains',
    status: 'ACTIVE',
    created_at: null,
    updated_at: null,
  };
}

interface HeldRead {
  answer: (fast: FastingLog | null) => Promise<void>;
  fail: (error: Error) => Promise<void>;
}

/** Every read of the fast waits here until the test answers it. */
let heldReads: HeldRead[] = [];

function holdReads() {
  mockFetchCurrentFast.mockImplementation(
    () =>
      new Promise<FastingLog | null>((resolve, reject) => {
        heldReads.push({
          answer: async (fast) => {
            later();
            await act(async () => {
              resolve(fast);
              await Promise.resolve();
            });
          },
          fail: async (error) => {
            later();
            await act(async () => {
              reject(error);
              await Promise.resolve();
            });
          },
        });
      })
  );
}

function setFeatureState(state: FeatureOnState) {
  mockUseFeatureState.mockReturnValue({
    state,
    readAt: 0,
    refetch: jest.fn(async () => undefined),
  } as never);
}

function view() {
  return (
    <QueryClientProvider client={queryClient}>
      <FastingGoalReconciler />
    </QueryClientProvider>
  );
}

/** Waits for the alert changes already started. */
async function afterQueuedChanges(): Promise<void> {
  await act(async () => {
    await cancelFastGoalNotification('no-such-fast');
  });
}

async function storedRecord(): Promise<Record<string, unknown> | null> {
  const raw = await AsyncStorage.getItem(GOAL_NOTIF_STORAGE_KEY);
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
}

/** Turns fasting on with a running fast whose alerts are scheduled, then
 * starts a read of it that is still on its way. */
async function startWithAlertsAndAReadOnItsWay() {
  const rendered = render(view());
  await waitFor(() => expect(heldReads).toHaveLength(1));
  await heldReads[0].answer(activeFast('fast-1'));
  await waitFor(async () =>
    expect(await storedRecord()).toMatchObject({ fastId: 'fast-1' })
  );

  // A read started while fasting is on (the app came back, say).
  later();
  void queryClient.refetchQueries({ queryKey: fastingCurrentQueryKey });
  await waitFor(() => expect(heldReads).toHaveLength(2));

  // Fasting is turned off while that read is on its way.
  later();
  setFeatureState('off');
  rendered.rerender(view());
  await waitFor(async () => expect(await storedRecord()).toBeNull());
  mockNotifications.scheduleNotificationAsync.mockClear();
  return rendered;
}

describe('FastingGoalReconciler and a read of the fast started before fasting was turned off', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    queryClient.clear();
    __resetNotificationStateForTests();
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    heldReads = [];
    holdReads();
    mockFetchPreferences.mockResolvedValue({
      pre_end_alert_minutes: 45,
    } as never);
    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'granted',
    } as never);
    setFeatureState('on');
    mockUseServerConnection.mockReturnValue({ isConnected: true } as never);
  });

  afterEach(() => {
    cleanup();
    jest.restoreAllMocks();
  });

  // The observers leave the shared client only once the unmount's effects
  // have run, after this file's own afterEach, and each one leaves a
  // five-minute cleanup timer on its query that would keep Jest from
  // exiting; clearing the client ends them (beforeEach does it between
  // tests).
  afterAll(() => {
    queryClient.clear();
  });

  it('schedules nothing from it when it answers after fasting is back on, only from a read started after', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();

    // Back on: the read on its way is dropped and a new one starts.
    later();
    setFeatureState('on');
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));

    // The read started before fasting was off answers now, with the fast as
    // it was then (it has ended since, on the web): nothing is scheduled.
    await heldReads[1].answer(activeFast('fast-1'));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // The read started after fasting came back answers: no fast is running.
    await heldReads[2].answer(null);
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
    expect(queryClient.getQueryData(fastingCurrentQueryKey)).toBeNull();
  });

  it('schedules nothing from it when it answers while fasting is off, until a read started after it is back on answers', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();

    // The read started before fasting was off answers while it is off.
    await heldReads[1].answer(activeFast('fast-1'));
    await afterQueuedChanges();

    // Back on: that answer is not used, and a new read starts.
    later();
    setFeatureState('on');
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // The new read answers with a fast started since: its alerts come.
    await heldReads[2].answer(activeFast('fast-2'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-2' })
    );
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenCalledTimes(
      2
    );
  });

  it('schedules nothing until the connection lets a new read start after fasting is back on', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();
    await heldReads[1].answer(activeFast('fast-1'));

    // Back on without a connection: nothing is read and nothing scheduled.
    later();
    mockUseServerConnection.mockReturnValue({ isConnected: false } as never);
    setFeatureState('on');
    rendered.rerender(view());
    await afterQueuedChanges();
    expect(heldReads).toHaveLength(2);
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();

    // The connection comes back: the fast is read, and its answer counts.
    later();
    mockUseServerConnection.mockReturnValue({ isConnected: true } as never);
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    await heldReads[2].answer(activeFast('fast-1'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-1' })
    );
  });

  it('schedules nothing when the read after fasting is back on fails, until a later read answers', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();
    await heldReads[1].answer(activeFast('fast-1'));

    // Back on: the new read fails (not retried), so the fast cached while
    // fasting was off is all there is, and nothing is scheduled from it.
    later();
    setFeatureState('on');
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await heldReads[2].fail(new ApiError('Bad request', 400));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // The next read (the app comes back, say) answers: the alerts come.
    later();
    void queryClient.refetchQueries({ queryKey: fastingCurrentQueryKey });
    await waitFor(() => expect(heldReads).toHaveLength(4));
    await heldReads[3].answer(activeFast('fast-1'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-1' })
    );
  });
});
