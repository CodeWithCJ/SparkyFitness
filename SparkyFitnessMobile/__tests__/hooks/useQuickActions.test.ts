import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import * as QuickActions from 'expo-quick-actions';
import { Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import type { FeatureChoices } from '@workspace/shared';
import {
  drainQuickActionNavigation,
  quickActionItems,
  runQuickAction,
  useQuickActions,
} from '../../src/hooks/useQuickActions';
import {
  changeWaterIntake,
  fetchWaterContainers,
} from '../../src/services/api/measurementsApi';
import { getSettings as getCycleSettings } from '../../src/services/api/cycleApi';
import { navigationRef } from '../../src/components/ActiveWorkoutBar';
import { DEFAULT_WATER_CONTAINER_ID } from '../../src/hooks/useWaterIntakeMutation';
import {
  getAndroidPinnedShortcutIds,
  refreshBackgroundWaterShortcut,
  setAndroidLauncherShortcuts,
  updateAndroidPinnedShortcuts,
} from '../../src/services/backgroundWater';
import { APP_ICON_SHORTCUT_IDS } from '../../src/constants/appIconShortcuts';
import { notifyAccountChanged } from '../../src/offline/events';
import { bumpAccountGeneration } from '../../src/offline/accountGeneration';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';
import { startGuidedCheckIn } from '../../src/hooks/useGuidedCheckIn';
import { queryClient as appQueryClient } from '../../src/hooks/queryClient';
import { cycleSettingsQueryKey } from '../../src/hooks/queryKeys';
import type { SharedCycleSettings } from '../../src/types/womensHealth';

jest.mock('expo-quick-actions', () => ({
  setItems: jest.fn(() => Promise.resolve()),
  addListener: jest.fn(() => ({ remove: jest.fn() })),
  initial: undefined,
}));
jest.mock('react-native-toast-message', () => ({ show: jest.fn() }));
jest.mock('../../src/services/api/measurementsApi', () => ({
  changeWaterIntake: jest.fn(),
  fetchWaterContainers: jest.fn(),
}));
jest.mock('../../src/services/api/cycleApi', () => ({
  getSettings: jest.fn(() => Promise.resolve(null)),
}));
jest.mock('../../src/services/LogService', () => ({ addLog: jest.fn() }));
jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  navigationRef: { isReady: jest.fn(() => true), navigate: jest.fn() },
}));
jest.mock('../../src/services/backgroundWater', () => ({
  getAndroidPinnedShortcutIds: jest.fn(() => []),
  refreshBackgroundWaterShortcut: jest.fn(() => Promise.resolve()),
  setAndroidLauncherShortcuts: jest.fn(() => Promise.resolve('unsupported')),
  updateAndroidPinnedShortcuts: jest.fn(() => Promise.resolve('published')),
}));
jest.mock('../../src/hooks/useGuidedCheckIn', () => ({
  startGuidedCheckIn: jest.fn(
    (
      _date: string,
      _t: unknown,
      open: (step: 'MoodLog', guidedCheckIn: object) => void
    ) => open('MoodLog', {})
  ),
}));

let mockChoices: FeatureChoices | undefined = {};
jest.mock('../../src/hooks/useFeatureChoices', () => ({
  useFeatureChoicesQuery: () => ({
    data: mockChoices ? { feature_choices: mockChoices } : undefined,
  }),
}));

const originalOS = Platform.OS;
const setPlatform = (os: string) =>
  Object.defineProperty(Platform, 'OS', { get: () => os, configurable: true });

function createWrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  return ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
}

describe('quickActionItems', () => {
  afterEach(() => setPlatform(originalOS));

  it('gives every default shortcut a readable title on iOS', () => {
    setPlatform('ios');
    const titles = quickActionItems().map((item) => item.title);
    expect(titles).toEqual(['Scan food', 'Log food', 'Log water', 'Fasting']);
  });

  it('leaves feature-gated shortcuts out while turned off', () => {
    setPlatform('ios');
    expect(
      quickActionItems({
        isFeatureOn: (feature) => feature !== 'fasting',
      }).map((item) => item.id)
    ).toEqual(['scan-food', 'search-food', 'log-water']);
    setPlatform('android');
    expect(
      quickActionItems({
        isFeatureOn: (feature) => feature !== 'fasting',
      }).map((item) => item.id)
    ).toEqual(['scan-food', 'search-food']);
  });

  it('leaves Log water to the native shortcut on Android fallback path', () => {
    setPlatform('android');
    expect(quickActionItems()).toEqual([
      { id: 'scan-food', title: 'Scan food', icon: 'ic_shortcut_scan_food' },
      {
        id: 'search-food',
        title: 'Log food',
        icon: 'ic_shortcut_search_food',
      },
      { id: 'fasting', title: 'Fasting', icon: 'ic_shortcut_fasting' },
    ]);
  });

  it('renders customized shortcuts in the requested order', () => {
    setPlatform('ios');
    expect(
      quickActionItems({
        shortcuts: ['brush-timer', 'ask-sparky', 'journal', 'daily-checkin'],
      })
    ).toEqual([
      {
        id: 'brush-timer',
        title: 'Brush timer',
        icon: 'symbol:stopwatch.fill',
      },
      { id: 'ask-sparky', title: 'Ask Sparky', icon: 'symbol:sparkles' },
      { id: 'journal', title: 'Journal', icon: 'symbol:square.and.pencil' },
      {
        id: 'daily-checkin',
        title: 'Daily check-in',
        icon: 'symbol:checklist',
      },
    ]);
  });
});

describe('runQuickAction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useActiveWorkoutStore.setState({ sessionId: null });
    appQueryClient.removeQueries({ queryKey: cycleSettingsQueryKey });
  });

  afterEach(() => {
    appQueryClient.clear();
  });

  it('opens the scanner, search, fasting, and customized routes', () => {
    runQuickAction('scan-food');
    runQuickAction('search-food');
    runQuickAction('fasting');
    runQuickAction('food-photo');
    runQuickAction('brush-timer');
    runQuickAction('oral-care');
    runQuickAction('ask-sparky');
    runQuickAction('log-mood');
    runQuickAction('journal');
    runQuickAction('log-workout');
    runQuickAction('record-activity');
    runQuickAction('log-activity');
    runQuickAction('measurements');
    runQuickAction('medications');
    runQuickAction('blood-pressure');
    runQuickAction('symptoms');
    runQuickAction('progress-photos');
    runQuickAction('mindfulness');

    expect(navigationRef.navigate).toHaveBeenNthCalledWith(1, 'FoodScan');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(2, 'FoodSearch');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(3, 'FastingDetail');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(4, 'FoodScan', {
      initialMode: 'photo',
    });
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(5, 'OralCareLog', {
      startTimer: true,
    });
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(6, 'OralCareLog');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(7, 'Chat');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(8, 'MoodLog');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(9, 'Journal');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(10, 'WorkoutAdd');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      11,
      'RecordActivity'
    );
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(12, 'ActivityAdd');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      13,
      'MeasurementsAdd'
    );
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      14,
      'MedicationsList'
    );
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      15,
      'BloodPressureAdd',
      {}
    );
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(16, 'SymptomLog');
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      17,
      'ProgressPhotos'
    );
    expect(navigationRef.navigate).toHaveBeenNthCalledWith(
      18,
      'MindfulnessDetail'
    );
  });

  it('opens Describe meal and Daily check-in with today date', () => {
    runQuickAction('describe-meal');
    expect(navigationRef.navigate).toHaveBeenCalledWith('FoodPhotoFlow', {
      screen: 'Describe',
      params: { date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    });

    runQuickAction('daily-checkin');
    expect(startGuidedCheckIn).toHaveBeenCalledTimes(1);
    expect(navigationRef.navigate).toHaveBeenCalledWith('MoodLog', {
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      guidedCheckIn: {},
    });
  });

  it('resumes an active workout or opens presets for start-workout', () => {
    runQuickAction('start-workout');
    expect(navigationRef.navigate).toHaveBeenCalledWith('PresetSearch');

    (navigationRef.navigate as jest.Mock).mockClear();
    useActiveWorkoutStore.setState({ sessionId: 'live-1' });
    runQuickAction('start-workout');
    expect(navigationRef.navigate).toHaveBeenCalledWith('ActiveWorkout');
  });

  it('routes wellness to CycleLogModal when onboarded (cached or cold-loaded), otherwise CycleOnboarding', async () => {
    (getCycleSettings as jest.Mock).mockResolvedValueOnce(null);
    runQuickAction('wellness');
    await waitFor(() =>
      expect(navigationRef.navigate).toHaveBeenCalledWith('CycleOnboarding')
    );

    // Cold launch with empty cache still loads cycle settings before routing.
    (navigationRef.navigate as jest.Mock).mockClear();
    appQueryClient.removeQueries({ queryKey: cycleSettingsQueryKey });
    (getCycleSettings as jest.Mock).mockResolvedValueOnce({
      onboarded_at: '2026-01-01T00:00:00Z',
    } as SharedCycleSettings);
    runQuickAction('wellness');
    await waitFor(() =>
      expect(navigationRef.navigate).toHaveBeenCalledWith('CycleLogModal')
    );
  });

  it('shows a retryable error toast and does not open onboarding when cycle settings fail to load', async () => {
    (getCycleSettings as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    runQuickAction('wellness');
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Could not load wellness settings',
      })
    );
    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });

  it('logs one drink of the primary container', async () => {
    (fetchWaterContainers as jest.Mock).mockResolvedValue([
      { id: 1, is_primary: false },
      { id: 2, is_primary: true },
    ]);
    runQuickAction('log-water');
    await waitFor(() =>
      expect(changeWaterIntake).toHaveBeenCalledWith(
        expect.objectContaining({ changeDrinks: 1, containerId: 2 })
      )
    );
  });

  it('logs one drink of the fallback container when none are saved', async () => {
    (fetchWaterContainers as jest.Mock).mockResolvedValue([]);
    runQuickAction('log-water');
    await waitFor(() =>
      expect(changeWaterIntake).toHaveBeenCalledWith(
        expect.objectContaining({
          changeDrinks: 1,
          containerId: DEFAULT_WATER_CONTAINER_ID,
        })
      )
    );
  });

  it('shows an error toast when logging water fails', async () => {
    (fetchWaterContainers as jest.Mock).mockRejectedValue(new Error('offline'));
    runQuickAction('log-water');
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith({
        type: 'error',
        text1: 'Could not log water',
      })
    );
    expect(changeWaterIntake).not.toHaveBeenCalled();
  });

  it('opens a screen once navigation is ready', () => {
    (navigationRef.isReady as jest.Mock)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    runQuickAction('scan-food');
    expect(navigationRef.navigate).not.toHaveBeenCalled();
    drainQuickActionNavigation();
    expect(navigationRef.navigate).toHaveBeenCalledWith('FoodScan');
  });

  it('ignores unknown actions', () => {
    runQuickAction('nope');
    expect(navigationRef.navigate).not.toHaveBeenCalled();
  });
});

describe('useQuickActions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetAppPreferencesStoreForTests();
    mockChoices = {};
    (getAndroidPinnedShortcutIds as jest.Mock).mockReturnValue([]);
    (setAndroidLauncherShortcuts as jest.Mock).mockResolvedValue('unsupported');
    (updateAndroidPinnedShortcuts as jest.Mock).mockResolvedValue('published');
    (getCycleSettings as jest.Mock).mockResolvedValue(null);
  });

  afterEach(() => {
    setPlatform(originalOS);
    (QuickActions as { initial?: { id: string } }).initial = undefined;
  });

  it('uses native Android shortcut publisher when supported and skips expo-quick-actions setItems', async () => {
    setPlatform('android');
    (setAndroidLauncherShortcuts as jest.Mock).mockResolvedValueOnce(
      'published'
    );
    useAppPreferencesStore.setState({
      appIconShortcuts: ['brush-timer', 'log-water', 'ask-sparky'],
    });

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    await waitFor(() =>
      expect(setAndroidLauncherShortcuts).toHaveBeenCalledWith([
        {
          id: 'brush-timer',
          title: 'Brush timer',
          icon: 'ic_shortcut_brush_timer',
        },
        {
          id: 'log-water',
          title: 'Log water',
          longLabel: 'Log water without opening the app',
          icon: 'ic_shortcut_log_water',
          nativeBackgroundWater: true,
        },
        {
          id: 'ask-sparky',
          title: 'Ask Sparky',
          icon: 'ic_shortcut_ask_sparky',
        },
      ])
    );
    expect(QuickActions.setItems).not.toHaveBeenCalled();
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();
    expect(updateAndroidPinnedShortcuts).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'wellness', title: 'Wellness' }),
      ])
    );
    expect(
      (updateAndroidPinnedShortcuts as jest.Mock).mock.calls[0][0]
    ).toHaveLength(APP_ICON_SHORTCUT_IDS.length);
  });

  it('loads cycle settings and updates pinned wellness shortcut outside the 4-slot menu when discreet mode changes', async () => {
    setPlatform('android');
    (getAndroidPinnedShortcutIds as jest.Mock).mockReturnValue(['wellness']);
    (setAndroidLauncherShortcuts as jest.Mock).mockResolvedValue('published');
    (getCycleSettings as jest.Mock).mockResolvedValueOnce({
      enabled: true,
      discreet_mode: false,
      mode: 'pregnant',
    });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client }, children);

    renderHook(() => useQuickActions(true), { wrapper });

    // Default 4-slot menu does not contain wellness, yet cycle settings load
    // because wellness is pinned on the Android home screen.
    await waitFor(() =>
      expect(
        (updateAndroidPinnedShortcuts as jest.Mock).mock.calls.some((call) =>
          call[0].some(
            (item: { id: string; title: string }) =>
              item.id === 'wellness' && item.title === 'Log pregnancy'
          )
        )
      ).toBe(true)
    );
    expect(
      (setAndroidLauncherShortcuts as jest.Mock).mock.calls.every(
        (call) =>
          !call[0].some((item: { id: string }) => item.id === 'wellness')
      )
    ).toBe(true);

    // Turning discreet mode on scrubs the sensitive label off the pinned icon.
    act(() => {
      client.setQueryData(cycleSettingsQueryKey, {
        enabled: true,
        discreet_mode: true,
        mode: 'pregnant',
      });
    });

    await waitFor(() => {
      const lastCall = (
        updateAndroidPinnedShortcuts as jest.Mock
      ).mock.calls.at(-1)?.[0] as { id: string; title: string }[] | undefined;
      expect(lastCall?.find((item) => item.id === 'wellness')?.title).toBe(
        'Wellness'
      );
    });
  });

  it('keeps pinned wellness shortcut discreet when cycle settings return null', async () => {
    setPlatform('android');
    (getAndroidPinnedShortcutIds as jest.Mock).mockReturnValue(['wellness']);
    (setAndroidLauncherShortcuts as jest.Mock).mockResolvedValue('published');
    (getCycleSettings as jest.Mock).mockResolvedValueOnce(null);

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(QueryClientProvider, { client }, children);

    renderHook(() => useQuickActions(true), { wrapper });

    await waitFor(() => {
      const state = client.getQueryState(cycleSettingsQueryKey);
      expect(state?.status).toBe('success');
      expect(state?.fetchStatus).toBe('idle');
    });
    expect(client.getQueryData(cycleSettingsQueryKey)).toBeNull();
    await waitFor(() =>
      expect(updateAndroidPinnedShortcuts).toHaveBeenCalled()
    );
    expect(
      (updateAndroidPinnedShortcuts as jest.Mock).mock.calls.every((call) => {
        const wellness = (call[0] as { id: string; title: string }[]).find(
          (item) => item.id === 'wellness'
        );
        return wellness?.title === 'Wellness';
      })
    ).toBe(true);

    // Also verify transitioning from non-discreet settings back to null scrubs
    // the sensitive label rather than passing only via initial loading state.
    act(() => {
      client.setQueryData(cycleSettingsQueryKey, {
        enabled: true,
        discreet_mode: false,
        mode: 'standard',
      });
    });
    await waitFor(() => {
      const lastCall = (
        updateAndroidPinnedShortcuts as jest.Mock
      ).mock.calls.at(-1)?.[0] as { id: string; title: string }[] | undefined;
      expect(lastCall?.find((item) => item.id === 'wellness')?.title).toBe(
        'Log cycle'
      );
    });

    act(() => {
      client.setQueryData(cycleSettingsQueryKey, null);
    });
    await waitFor(() => {
      const lastCall = (
        updateAndroidPinnedShortcuts as jest.Mock
      ).mock.calls.at(-1)?.[0] as { id: string; title: string }[] | undefined;
      expect(lastCall?.find((item) => item.id === 'wellness')?.title).toBe(
        'Wellness'
      );
    });
  });

  it('does not trigger legacy fallback when native Android publish fails', async () => {
    setPlatform('android');
    (setAndroidLauncherShortcuts as jest.Mock).mockResolvedValueOnce('failed');

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    await waitFor(() =>
      expect(setAndroidLauncherShortcuts).toHaveBeenCalledTimes(1)
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(QuickActions.setItems).not.toHaveBeenCalled();
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();
  });

  it('falls back to expo-quick-actions and restores Log water on older Android builds', async () => {
    setPlatform('android');
    let finishRegistering = () => {};
    (QuickActions.setItems as jest.Mock).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishRegistering = resolve;
        })
    );

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    await waitFor(() => expect(QuickActions.setItems).toHaveBeenCalledTimes(1));
    expect(
      (QuickActions.setItems as jest.Mock).mock.calls[0][0].map(
        (item: { id: string }) => item.id
      )
    ).toEqual(['scan-food', 'search-food', 'fasting']);
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();

    await act(async () => {
      finishRegistering();
    });
    expect(refreshBackgroundWaterShortcut).toHaveBeenCalledWith(
      'Log water',
      'Log water without opening the app'
    );
  });

  it('does not restore Log water on Android fallback when user removed it', async () => {
    setPlatform('android');
    useAppPreferencesStore.setState({
      appIconShortcuts: ['scan-food', 'brush-timer'],
    });

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    await waitFor(() => expect(QuickActions.setItems).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();
  });

  it('runs a pinned Android shortcut even when it is not in the 4 menu slots', () => {
    setPlatform('android');
    (QuickActions as { initial?: { id: string } }).initial = {
      id: 'brush-timer',
    };

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    expect(navigationRef.navigate).toHaveBeenCalledWith('OralCareLog', {
      startTimer: true,
    });
  });

  it('ignores a Log water launch action sent to Android by another app', async () => {
    setPlatform('android');
    (QuickActions as { initial?: { id: string } }).initial = {
      id: 'log-water',
    };

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchWaterContainers).not.toHaveBeenCalled();
    expect(changeWaterIntake).not.toHaveBeenCalled();
  });

  it('ignores Android Log water events while open, but runs screen-opening shortcuts', async () => {
    setPlatform('android');

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
    const listener = (QuickActions.addListener as jest.Mock).mock
      .calls[0][0] as (action: { id: string }) => void;

    listener({ id: 'log-water' });
    listener({ id: 'scan-food' });
    await act(async () => {
      await Promise.resolve();
    });

    expect(fetchWaterContainers).not.toHaveBeenCalled();
    expect(changeWaterIntake).not.toHaveBeenCalled();
    expect(navigationRef.navigate).toHaveBeenCalledWith('FoodScan');
  });

  it('logs water from the iOS shortcut tapped while the app is open', async () => {
    setPlatform('ios');
    (fetchWaterContainers as jest.Mock).mockResolvedValue([
      { id: 2, is_primary: true },
    ]);

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
    const listener = (QuickActions.addListener as jest.Mock).mock
      .calls[0][0] as (action: { id: string }) => void;
    listener({ id: 'log-water' });

    await waitFor(() => expect(changeWaterIntake).toHaveBeenCalledTimes(1));
  });

  it('does not run the launch action again when the app mounts again', () => {
    setPlatform('android');
    (QuickActions as { initial?: { id: string } }).initial = {
      id: 'scan-food',
    };

    renderHook(() => useQuickActions(true), {
      wrapper: createWrapper(),
    }).unmount();
    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    expect(navigationRef.navigate).toHaveBeenCalledTimes(1);
  });

  it('leaves the Android launcher alone on iOS', async () => {
    setPlatform('ios');

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

    await waitFor(() => expect(QuickActions.setItems).toHaveBeenCalled());
    expect(setAndroidLauncherShortcuts).not.toHaveBeenCalled();
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();
  });

  it('registers nothing until a server is connected', () => {
    setPlatform('android');

    renderHook(() => useQuickActions(false), { wrapper: createWrapper() });

    expect(QuickActions.setItems).not.toHaveBeenCalled();
    expect(setAndroidLauncherShortcuts).not.toHaveBeenCalled();
    expect(refreshBackgroundWaterShortcut).not.toHaveBeenCalled();
  });

  it('updates iOS shortcuts immediately when user preferences change', async () => {
    setPlatform('ios');

    renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
    expect(
      (QuickActions.setItems as jest.Mock).mock.calls[0][0].map(
        (item: { id: string }) => item.id
      )
    ).toEqual(['scan-food', 'search-food', 'log-water', 'fasting']);

    act(() => {
      useAppPreferencesStore
        .getState()
        .setAppIconShortcuts(['daily-checkin', 'journal', 'ask-sparky']);
    });

    await waitFor(() => expect(QuickActions.setItems).toHaveBeenCalledTimes(2));
    expect(
      (QuickActions.setItems as jest.Mock).mock.calls[1][0].map(
        (item: { id: string }) => item.id
      )
    ).toEqual(['daily-checkin', 'journal', 'ask-sparky']);
  });

  describe('Optional features in Settings → Features', () => {
    const registeredIds = (call: number): string[] =>
      (QuickActions.setItems as jest.Mock).mock.calls[call][0].map(
        (item: { id: string }) => item.id
      );

    it('re-registers without Fasting when turned off, and with it when back on', async () => {
      setPlatform('ios');
      const { rerender } = renderHook(() => useQuickActions(true), {
        wrapper: createWrapper(),
      });
      expect(registeredIds(0)).toEqual([
        'scan-food',
        'search-food',
        'log-water',
        'fasting',
      ]);

      mockChoices = { mobile: { fasting: false } };
      rerender({});
      expect(QuickActions.setItems).toHaveBeenCalledTimes(2);
      expect(registeredIds(1)).toEqual([
        'scan-food',
        'search-food',
        'log-water',
      ]);

      mockChoices = { mobile: { fasting: true } };
      rerender({});
      expect(QuickActions.setItems).toHaveBeenCalledTimes(3);
      expect(registeredIds(2)).toEqual([
        'scan-food',
        'search-food',
        'log-water',
        'fasting',
      ]);
    });

    it('keeps default-on features while choices are not yet known', () => {
      setPlatform('ios');
      mockChoices = undefined;
      renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
      expect(registeredIds(0)).toEqual([
        'scan-food',
        'search-food',
        'log-water',
        'fasting',
      ]);
    });

    it("reads the new account's switch after an account change", () => {
      setPlatform('ios');
      renderHook(() => useQuickActions(true), { wrapper: createWrapper() });
      expect(registeredIds(0)).toContain('fasting');

      mockChoices = { mobile: { fasting: false } };
      act(() => {
        bumpAccountGeneration();
        notifyAccountChanged();
      });

      expect(QuickActions.setItems).toHaveBeenCalledTimes(2);
      expect(registeredIds(1)).not.toContain('fasting');
    });

    it('omits wellness until cycle is enabled and uses Wellness in discreet mode', async () => {
      setPlatform('ios');
      useAppPreferencesStore.setState({
        appIconShortcuts: ['scan-food', 'wellness'],
      });
      (getCycleSettings as jest.Mock).mockResolvedValueOnce({
        enabled: true,
        discreet_mode: true,
        mode: 'standard',
      });

      renderHook(() => useQuickActions(true), { wrapper: createWrapper() });

      await waitFor(() =>
        expect(
          (QuickActions.setItems as jest.Mock).mock.calls.some((call) =>
            call[0].some(
              (item: { id: string; title: string }) =>
                item.id === 'wellness' && item.title === 'Wellness'
            )
          )
        ).toBe(true)
      );
    });
  });
});
