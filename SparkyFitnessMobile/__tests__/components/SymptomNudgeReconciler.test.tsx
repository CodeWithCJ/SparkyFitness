import React from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, render } from '@testing-library/react-native';

import SymptomNudgeReconciler from '../../src/components/SymptomNudgeReconciler';
import {
  resumeSymptomNudges,
  stopSymptomNudges,
} from '../../src/services/symptomReminderService';
import { fetchOngoingEpisodes } from '../../src/services/api/symptomsApi';
import { useFeatureOnState } from '../../src/hooks/useFeatureOnState';
import { useServerConfigs } from '../../src/hooks/useServerConfigs';
import type { FeatureOnState } from '../../src/utils/featureOnState';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { notifyAccountChanged } from '../../src/offline/events';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';

jest.mock('../../src/services/symptomReminderService', () => ({
  stopSymptomNudges: jest.fn(async () => undefined),
  resumeSymptomNudges: jest.fn(async () => undefined),
}));
jest.mock('../../src/services/api/symptomsApi', () => ({
  fetchOngoingEpisodes: jest.fn(async () => []),
}));
jest.mock('../../src/hooks/useFeatureOnState', () => ({
  useFeatureOnState: jest.fn(),
}));
jest.mock('../../src/hooks/useServerConfigs', () => ({
  useServerConfigs: jest.fn(),
}));

const mockStop = jest.mocked(stopSymptomNudges);
const mockResume = jest.mocked(resumeSymptomNudges);
const mockUseFeatureState = jest.mocked(useFeatureOnState);
const mockUseServerConfigs = jest.mocked(useServerConfigs);

/** The Symptoms switch as the reconciler reads it, and when the choices were
 * last read (`readAt`). */
function mockFeatureState(state: FeatureOnState, readAt = 1_000) {
  const refetch = jest.fn(async () => undefined);
  mockUseFeatureState.mockReturnValue({ state, readAt, refetch } as never);
  return refetch;
}

function mockServer(activeConfigId: string | null, isLoading = false) {
  mockUseServerConfigs.mockReturnValue({
    activeConfigId,
    isLoading,
  } as never);
}

// AppState listeners, so a test can bring the app back to the foreground.
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

describe('SymptomNudgeReconciler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockFeatureState('on');
    mockServer('server-1');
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
  });

  it('renders nothing and follows the Symptoms switch', () => {
    const { toJSON } = render(<SymptomNudgeReconciler />);
    expect(toJSON()).toBeNull();
    expect(mockUseFeatureState).toHaveBeenCalledWith('symptoms');
  });

  it('stops the nudges, clearing those shown, while symptoms is turned off', () => {
    mockFeatureState('off');
    render(<SymptomNudgeReconciler />);

    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockResume).not.toHaveBeenCalled();
  });

  it('brings back those it held back while symptoms is on, from the ongoing episodes', () => {
    render(<SymptomNudgeReconciler />);

    expect(mockResume).toHaveBeenCalledTimes(1);
    expect(mockResume).toHaveBeenCalledWith(fetchOngoingEpisodes);
    expect(mockStop).not.toHaveBeenCalled();
  });

  it('leaves them as they are while it is not known', () => {
    mockFeatureState('unknown');
    render(<SymptomNudgeReconciler />);

    expect(mockStop).not.toHaveBeenCalled();
    expect(mockResume).not.toHaveBeenCalled();
  });

  it('leaves them as they are while the choices load again after symptoms was on', () => {
    const view = render(<SymptomNudgeReconciler />);
    expect(mockResume).toHaveBeenCalledTimes(1);

    mockFeatureState('unknown');
    view.rerender(<SymptomNudgeReconciler />);

    expect(mockResume).toHaveBeenCalledTimes(1);
    expect(mockStop).not.toHaveBeenCalled();
  });

  it('tries to bring them back again each time the choices are read again', () => {
    const view = render(<SymptomNudgeReconciler />);
    expect(mockResume).toHaveBeenCalledTimes(1);

    // Nothing changed: no second try.
    view.rerender(<SymptomNudgeReconciler />);
    expect(mockResume).toHaveBeenCalledTimes(1);

    // A later read of the choices, still on (an earlier resume may not have
    // reached the server).
    mockFeatureState('on', 2_000);
    view.rerender(<SymptomNudgeReconciler />);
    expect(mockResume).toHaveBeenCalledTimes(2);
    expect(mockResume).toHaveBeenLastCalledWith(fetchOngoingEpisodes);
  });

  it('stops them when symptoms is turned off, and brings them back when it is turned back on', () => {
    mockFeatureState('off');
    const view = render(<SymptomNudgeReconciler />);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockResume).not.toHaveBeenCalled();

    mockFeatureState('on', 2_000);
    view.rerender(<SymptomNudgeReconciler />);

    expect(mockResume).toHaveBeenCalledTimes(1);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockStop.mock.invocationCallOrder[0]).toBeLessThan(
      mockResume.mock.invocationCallOrder[0]
    );
  });

  it('brings nothing back with no server at all', () => {
    mockServer(null);
    render(<SymptomNudgeReconciler />);

    expect(mockResume).not.toHaveBeenCalled();
    expect(mockStop).not.toHaveBeenCalled();
  });

  it('does not take a server configuration still loading for no server', () => {
    mockServer(null, true);
    render(<SymptomNudgeReconciler />);

    expect(mockResume).toHaveBeenCalledWith(fetchOngoingEpisodes);
  });

  it('reads the switch again when the app comes back to the foreground', () => {
    const refetch = mockFeatureState('off');
    render(<SymptomNudgeReconciler />);

    act(() => appStateListeners.forEach((listener) => listener('background')));
    expect(refetch).not.toHaveBeenCalled();

    act(() => appStateListeners.forEach((listener) => listener('active')));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it('runs again on an account change, so it reads the new account', () => {
    render(<SymptomNudgeReconciler />);
    expect(mockResume).toHaveBeenCalledTimes(1);
    const renders = mockUseFeatureState.mock.calls.length;

    // The same switch and the same read: only the account changed.
    act(() => {
      bumpAccountGeneration();
      notifyAccountChanged();
    });

    expect(mockUseFeatureState.mock.calls.length).toBeGreaterThan(renders);
    expect(mockResume).toHaveBeenCalledTimes(2);
    expect(mockStop).not.toHaveBeenCalled();
  });

  it('never writes a preference', () => {
    const before = useAppPreferencesStore.getState();
    mockFeatureState('off');
    const view = render(<SymptomNudgeReconciler />);
    mockFeatureState('on', 2_000);
    view.rerender(<SymptomNudgeReconciler />);

    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockResume).toHaveBeenCalledTimes(1);
    expect(useAppPreferencesStore.getState()).toBe(before);
  });
});
