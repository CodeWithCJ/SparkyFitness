import React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { QueryClientProvider } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import type { FeatureChoicesResponse } from '@workspace/shared';

import FastingGoalReconciler from '../../src/components/FastingGoalReconciler';
import {
  noteFastingSeenOffInBackground,
  __resetFastingReadGateForTests,
} from '../../src/hooks/fastingReadGate';
import {
  cancelFastGoalNotification,
  stopFastGoalNotifications,
  __resetFastingReconcileStateForTests,
} from '../../src/hooks/useFasting';
import { queryClient } from '../../src/hooks/queryClient';
import {
  fastingCurrentQueryKey,
  featureChoicesQueryKey,
} from '../../src/hooks/queryKeys';
import { useServerConnection } from '../../src/hooks/useServerConnection';
import { ApiError } from '../../src/services/api/errors';
import { fetchFeatureChoices } from '../../src/services/api/featureChoicesApi';
import {
  fetchCurrentFast,
  fetchFastingPreferences,
} from '../../src/services/api/fastingApi';
import { __resetNotificationStateForTests } from '../../src/services/notifications';
import type { FastingLog } from '../../src/types/fasting';

// The real reconciler, read gate, current-fast and feature choices queries
// and alert scheduling run; only the server calls and the connection are
// stubbed. Each read of the fast is held until the test answers it.
jest.mock('../../src/services/api/fastingApi', () => ({
  ...jest.requireActual('../../src/services/api/fastingApi'),
  fetchCurrentFast: jest.fn(),
  fetchFastingPreferences: jest.fn(),
}));
jest.mock('../../src/services/api/featureChoicesApi', () => ({
  ...jest.requireActual('../../src/services/api/featureChoicesApi'),
  fetchFeatureChoices: jest.fn(),
}));
jest.mock('../../src/hooks/useRefetchOnFocus', () => ({
  useRefetchOnFocus: jest.fn(),
}));
jest.mock('../../src/hooks/useServerConnection', () => ({
  useServerConnection: jest.fn(),
}));

const mockFetchCurrentFast = jest.mocked(fetchCurrentFast);
const mockFetchPreferences = jest.mocked(fetchFastingPreferences);
const mockFetchChoices = jest.mocked(fetchFeatureChoices);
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

function choices(fastingOn: boolean): FeatureChoicesResponse {
  return {
    feature_choices: { mobile: { fasting: fastingOn } },
  } as FeatureChoicesResponse;
}

interface HeldRead<T> {
  answer: (value: T) => Promise<void>;
  fail: (error: Error) => Promise<void>;
}

function holdInto<T>(reads: HeldRead<T>[]): () => Promise<T> {
  return () =>
    new Promise<T>((resolve, reject) => {
      reads.push({
        answer: async (value) => {
          later();
          await act(async () => {
            resolve(value);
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
    });
}

/** Every read of the fast waits here until the test answers it. */
let heldReads: HeldRead<FastingLog | null>[] = [];
/** Reads of the feature choices, held only by the tests that need to. */
let heldChoiceReads: HeldRead<FeatureChoicesResponse | null>[] = [];

function setConnected(isConnected: boolean) {
  mockUseServerConnection.mockReturnValue({ isConnected } as never);
}

/** Fasting switched in the app: the saved choices replace the cached ones. */
async function switchFasting(on: boolean) {
  later();
  await act(async () => {
    queryClient.setQueryData(featureChoicesQueryKey, choices(on));
  });
}

/** A new `mount` key mounts the reconciler afresh, as a new React root
 * would, with nothing kept in its own state. */
function view(mount = 'first') {
  return (
    <QueryClientProvider client={queryClient}>
      <FastingGoalReconciler key={mount} />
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

/** Fasting on with a running fast whose alerts are scheduled. */
async function startWithAlerts() {
  const rendered = render(view());
  await waitFor(() => expect(heldReads).toHaveLength(1));
  await heldReads[0].answer(activeFast('fast-1'));
  await waitFor(async () =>
    expect(await storedRecord()).toMatchObject({ fastId: 'fast-1' })
  );
  return rendered;
}

/** Then starts a read of the fast that is still on its way, and turns
 * fasting off while it is. */
async function startWithAlertsAndAReadOnItsWay() {
  const rendered = await startWithAlerts();

  // A read started while fasting is on (the app came back, say).
  later();
  void queryClient.refetchQueries({ queryKey: fastingCurrentQueryKey });
  await waitFor(() => expect(heldReads).toHaveLength(2));

  // Fasting is turned off while that read is on its way.
  await switchFasting(false);
  await waitFor(async () => expect(await storedRecord()).toBeNull());
  mockNotifications.scheduleNotificationAsync.mockClear();
  return rendered;
}

describe('FastingGoalReconciler and a read of the fast started before fasting was turned off', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    queryClient.clear();
    __resetFastingReadGateForTests();
    __resetNotificationStateForTests();
    __resetFastingReconcileStateForTests();
    await AsyncStorage.clear();
    now = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    heldReads = [];
    heldChoiceReads = [];
    mockFetchCurrentFast.mockImplementation(holdInto(heldReads));
    mockFetchChoices.mockResolvedValue(choices(true));
    mockFetchPreferences.mockResolvedValue({
      pre_end_alert_minutes: 45,
    } as never);
    mockNotifications.getPermissionsAsync.mockResolvedValue({
      status: 'granted',
    } as never);
    setConnected(true);
    // Fasting on, already read.
    queryClient.setQueryData(featureChoicesQueryKey, choices(true));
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
    __resetFastingReadGateForTests();
  });

  it('schedules nothing from it when it answers after fasting is back on, only from a read started after', async () => {
    await startWithAlertsAndAReadOnItsWay();

    // Back on: the read on its way is dropped and a new one starts.
    await switchFasting(true);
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
    await startWithAlertsAndAReadOnItsWay();

    // The read started before fasting was off answers while it is off.
    await heldReads[1].answer(activeFast('fast-1'));
    await afterQueuedChanges();

    // Back on: that answer is not used, and a new read starts.
    await switchFasting(true);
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
    setConnected(false);
    rendered.rerender(view());
    await switchFasting(true);
    await afterQueuedChanges();
    expect(heldReads).toHaveLength(2);
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();

    // The connection comes back: the fast is read, and its answer counts.
    later();
    setConnected(true);
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    await heldReads[2].answer(activeFast('fast-1'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-1' })
    );
  });

  it('schedules nothing when the read after fasting is back on fails, until a later read answers', async () => {
    await startWithAlertsAndAReadOnItsWay();
    await heldReads[1].answer(activeFast('fast-1'));

    // Back on: the new read fails (not retried), so the fast cached while
    // fasting was off is all there is, and nothing is scheduled from it.
    await switchFasting(true);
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

  it('drops it when fasting comes back on without a connection, so its answer counts for nothing', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();

    // Back on while the server cannot be reached: the fast is not read, and
    // the read on its way is dropped all the same.
    setConnected(false);
    rendered.rerender(view());
    await switchFasting(true);
    await heldReads[1].answer(activeFast('fast-1'));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // The connection comes back: only the new read counts.
    later();
    setConnected(true);
    rendered.rerender(view());
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await heldReads[2].answer(activeFast('fast-2'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-2' })
    );
  });

  it('drops the first read of the fast when fasting is turned off and on before it answers', async () => {
    // Nothing is cached yet: the first read is on its way.
    render(view());
    await waitFor(() => expect(heldReads).toHaveLength(1));

    await switchFasting(false);
    await switchFasting(true);
    await waitFor(() => expect(heldReads).toHaveLength(2));

    // The first read answers with the fast as it was before fasting was off.
    await heldReads[0].answer(activeFast('fast-1'));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    await heldReads[1].answer(activeFast('fast-2'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-2' })
    );
  });

  it('keeps waiting for the read when the reconciler mounts again in the same app run', async () => {
    const rendered = await startWithAlertsAndAReadOnItsWay();
    await heldReads[1].answer(activeFast('fast-1'));
    await switchFasting(true);
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await heldReads[2].fail(new ApiError('Bad request', 400));

    // The app is opened again while the JS runtime lived on (Android
    // recreating the activity), now without a connection.
    setConnected(false);
    rendered.rerender(view('second'));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  it('does not count a read made while the switch is not known after fasting was off', async () => {
    await startWithAlertsAndAReadOnItsWay();
    await heldReads[1].answer(activeFast('fast-1'));

    // The choices are dropped and cannot be read again: fasting is not
    // known, so the fast is read. That read answers, but fasting may still
    // be off.
    mockFetchChoices.mockImplementation(holdInto(heldChoiceReads));
    await act(async () => {
      void queryClient.resetQueries({ queryKey: featureChoicesQueryKey });
    });
    await waitFor(() => expect(heldChoiceReads).toHaveLength(1));
    await waitFor(() =>
      expect(
        queryClient
          .getQueryCache()
          .find({ queryKey: fastingCurrentQueryKey })
          ?.isDisabled()
      ).toBe(false)
    );
    later();
    void queryClient.refetchQueries({ queryKey: fastingCurrentQueryKey });
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await heldReads[2].answer(activeFast('fast-1'));
    await afterQueuedChanges();

    // The choices answer that fasting is on: a new read starts, and it fails.
    await heldChoiceReads[0].answer(choices(true));
    await waitFor(() => expect(heldReads).toHaveLength(4));
    await heldReads[3].fail(new ApiError('Bad request', 400));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();
  });

  it('waits for the read after the background task stopped the alerts for fasting turned off elsewhere', async () => {
    await startWithAlerts();
    mockNotifications.scheduleNotificationAsync.mockClear();

    // Fasting is turned off on another phone; the background task reads it
    // and stops the alerts. The app still has fasting as on in its cache.
    mockFetchChoices.mockImplementation(holdInto(heldChoiceReads));
    await act(async () => {
      noteFastingSeenOffInBackground();
      await stopFastGoalNotifications();
    });
    expect(await storedRecord()).toBeNull();

    // It is turned on again there, and the app comes back: the choices answer
    // first that fasting is on. Nothing is scheduled from the fast read
    // before; the read started now fails.
    await waitFor(() => expect(heldChoiceReads).toHaveLength(1));
    await heldChoiceReads[0].answer(choices(true));
    await waitFor(() => expect(heldReads).toHaveLength(2));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    await heldReads[1].fail(new ApiError('Bad request', 400));
    await afterQueuedChanges();
    expect(mockNotifications.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await storedRecord()).toBeNull();

    // A later read answers: the alerts come back.
    later();
    void queryClient.refetchQueries({ queryKey: fastingCurrentQueryKey });
    await waitFor(() => expect(heldReads).toHaveLength(3));
    await heldReads[2].answer(activeFast('fast-2'));
    await waitFor(async () =>
      expect(await storedRecord()).toMatchObject({ fastId: 'fast-2' })
    );
  });
});
