import React from 'react';
import { Dimensions, Share, Text } from 'react-native';
import {
  act,
  fireEvent,
  render,
  waitFor,
  within,
} from '@testing-library/react-native';
import Toast from 'react-native-toast-message';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';
import WorkoutDetailScreen from '../../src/screens/WorkoutDetailScreen';
import * as storage from '../../src/services/storage';
import { usePreferences } from '../../src/hooks/usePreferences';
import type { ActionSheetItem } from '../../src/components/ActionSheet';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type {
  ExerciseEntryResponse,
  ExerciseEntrySetResponse,
  PresetSessionResponse,
} from '@workspace/shared';

jest.mock('../../src/components/WorkoutFeedbackCard', () => () => null);
jest.mock('../../src/services/api/plateInventoryApi', () => ({
  fetchPlateInventory: async () => ({ inventory: null }),
}));
jest.mock('../../src/services/api/workoutCoachingApi', () => ({
  fetchWorkoutCoachingSettings: async () => ({ variation_suggestions: false }),
}));
jest.mock('../../src/services/storage', () => ({
  ...jest.requireActual('../../src/services/storage'),
  getActiveServerConfig: jest.fn(),
}));

const mockGetActiveServerConfig = storage.getActiveServerConfig as jest.Mock;

const mockFetchWorkoutHrZones = jest.fn(
  async (_entryId: string): Promise<unknown[]> => []
);
const mockFetchHeartRateSamples = jest.fn(
  async (_start: string, _end: string): Promise<unknown[]> => []
);
// The chart draws with Skia; its data handling is covered by the hook tests.
jest.mock('../../src/components/exerciseStats/HeartRateChart', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ data }: { data: unknown[] }) => (
      <View testID="heart-rate-chart" accessibilityHint={String(data.length)} />
    ),
  };
});
jest.mock('../../src/services/api/exerciseApi', () => ({
  ...jest.requireActual('../../src/services/api/exerciseApi'),
  updateWorkout: jest.fn(),
  getWorkout: jest.fn(),
}));

jest.mock('../../src/services/api/exerciseStatsApi', () => ({
  ...jest.requireActual('../../src/services/api/exerciseStatsApi'),
  fetchWorkoutHrZones: (entryId: string) => mockFetchWorkoutHrZones(entryId),
  fetchHeartRateSamples: (start: string, end: string) =>
    mockFetchHeartRateSamples(start, end),
}));

let mockOnLinkChange:
  | ((
      resolution: 'sparkyfitness' | null,
      applied: Record<string, number | null>
    ) => void)
  | undefined;
jest.mock('../../src/components/LinkSyncedWorkoutSheet', () => ({
  __esModule: true,
  default: (props: { onLinkChange: typeof mockOnLinkChange }) => {
    mockOnLinkChange = props.onLinkChange;
    return null;
  },
}));

jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(),
}));

let mockDeletePending = false;
const mockConfirmAndDelete = jest.fn();

jest.mock('../../src/hooks/useExerciseMutations', () => {
  const updateSession = jest.fn();
  return {
    __mockUpdateSession: updateSession,
    useDeleteWorkout: jest.fn(() => ({
      confirmAndDelete: mockConfirmAndDelete,
      isPending: mockDeletePending,
    })),
    useUpdateWorkout: jest.fn(() => ({
      updateSession,
      isPending: false,
      invalidateCache: jest.fn(),
    })),
  };
});

const mockUpdateSession = jest.requireMock(
  '../../src/hooks/useExerciseMutations'
).__mockUpdateSession as jest.Mock;

// Force the screen-owned (custom) header so the Edit/Save header actions are
// in the tree — on the native path useScreenHeader mirrors them into
// unstable_header*Items, which the test renderer can't press.
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: jest.fn(() => false),
  useNativeIOSHeadersActive: jest.fn(() => false),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('../../src/hooks/useExerciseImageSource', () => ({
  useExerciseImageSource: jest.fn(() => ({
    getImageSource: jest.fn(() => null),
  })),
}));

// Stub the stats query so no fetch is attempted and the exclusion plumbing
// (session.id → card → hook) is assertable.
jest.mock('../../src/hooks/useExerciseStats', () => ({
  useExerciseStats: jest.fn(() => ({ data: null })),
}));
const mockUseExerciseStats = jest.requireMock(
  '../../src/hooks/useExerciseStats'
).useExerciseStats as jest.Mock;

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

// The start-workout path fires notification-permission prompts and forgets
// the promise; stub them so tests stay deterministic. requireActual keeps the
// rest of the module intact for the active-workout store's imports.
jest.mock('../../src/services/notifications', () => ({
  ...jest.requireActual('../../src/services/notifications'),
  ensureNotificationPermission: jest.fn(() => Promise.resolve(true)),
  maybePromptForExactAlarmPermission: jest.fn(() => Promise.resolve()),
}));

// Captures the set long-press sheet's props each render and exposes a
// present spy, so tests can assert the imperative wiring and drive item
// onPress callbacks directly (same pattern as ActiveWorkoutScreen.test.tsx).
const mockSheet: {
  present: jest.Mock;
  dismiss: jest.Mock;
  props: {
    title: string;
    items: ActionSheetItem[];
    onDismiss?: () => void;
  } | null;
} = { present: jest.fn(), dismiss: jest.fn(), props: null };

jest.mock('../../src/components/ActionSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => {
      React.useEffect(() => {
        mockSheet.props = props;
      });
      React.useImperativeHandle(ref, () => ({
        present: mockSheet.present,
        dismiss: mockSheet.dismiss,
      }));
      return null;
    }),
  };
});

const mockNavigation = {
  setOptions: jest.fn(),
  navigate: jest.fn(),
  goBack: jest.fn(),
  replace: jest.fn(),
  setParams: jest.fn(),
  // Returns an unsubscribe; useExerciseSetEditing subscribes to 'transitionEnd'
  // to defer add-exercise activation until the search modal finishes dismissing.
  addListener: jest.fn(() => jest.fn()),
} as any;
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  // The screen calls useFocusEffect directly (live-session refresh); a no-op
  // keeps rendering synchronous outside a NavigationContainer.
  useFocusEffect: jest.fn(),
}));

const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function buildSet(
  overrides: Partial<ExerciseEntrySetResponse> = {}
): ExerciseEntrySetResponse {
  return {
    id: 101,
    set_number: 1,
    set_type: 'normal',
    reps: 10,
    weight: 60,
    duration: null,
    rest_time: 90,
    notes: null,
    rpe: null,
    completed_at: null,
    ...overrides,
  };
}

function buildExercise(
  overrides: Partial<ExerciseEntryResponse> = {}
): ExerciseEntryResponse {
  return {
    id: 'entry-1',
    exercise_id: 'ex-1',
    duration_minutes: 20,
    calories_burned: 150,
    entry_date: '2026-07-01',
    notes: null,
    distance: null,
    avg_heart_rate: null,
    source: null,
    superset_group: null,
    exercise_snapshot: {
      id: 'ex-1',
      name: 'Bench Press',
      category: 'Strength',
      images: [],
      primary_muscles: null,
      secondary_muscles: null,
      equipment: null,
      instructions: null,
      force: null,
      level: null,
      mechanic: null,
      calories_per_hour: null,
    },
    activity_details: [],
    sets: [buildSet()],
    ...overrides,
  };
}

function buildSession(
  overrides: Partial<PresetSessionResponse> = {}
): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-07-01',
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    total_duration_minutes: 45,
    exercises: [buildExercise()],
    activity_details: [],
    ...overrides,
  };
}

const SERVER_CONFIG = {
  id: 'config-1',
  url: 'https://example.com',
  apiKey: 'key',
};

describe('WorkoutDetailScreen', () => {
  const renderScreen = (session: PresetSessionResponse) => {
    const route = {
      key: 'WorkoutDetail-key',
      name: 'WorkoutDetail' as const,
      params: { session },
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <WorkoutDetailScreen
            navigation={mockNavigation}
            route={route as any}
          />
        </SafeAreaProvider>
      </QueryClientProvider>
    );
  };

  afterEach(() => jest.restoreAllMocks());

  beforeEach(async () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ ...frame, scale: 3, fontScale: 1 });
    jest.clearAllMocks();
    mockSheet.props = null;
    mockDeletePending = false;
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'kg' },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
  });

  it('shows the heart rate a link brought in, and keeps it when unlinked', async () => {
    const { getWorkout } = jest.requireMock(
      '../../src/services/api/exerciseApi'
    ) as { getWorkout: jest.Mock };
    getWorkout.mockResolvedValue(
      buildSession({
        exercises: [
          buildExercise({ avg_heart_rate: 131, max_heart_rate: 158 }),
        ],
      })
    );
    const screen = renderScreen(buildSession());
    expect(screen.queryByText('131')).toBeNull();

    await act(async () => mockOnLinkChange?.('sparkyfitness', {}));

    expect(getWorkout).toHaveBeenCalledWith('session-1');
    expect(await screen.findByText('131')).toBeTruthy();
    expect(screen.getByText('158')).toBeTruthy();
    expect(mockFetchWorkoutHrZones).toHaveBeenCalledWith('entry-1');

    await act(async () => mockOnLinkChange?.(null, {}));
    expect(getWorkout).toHaveBeenCalledTimes(1);
    expect(screen.getByText('131')).toBeTruthy();
  });

  it('draws the heart rate of a workout that has readings', async () => {
    mockFetchHeartRateSamples.mockResolvedValueOnce([
      {
        metric: 'heart_rate',
        samples: [
          { t: '2026-07-01T10:00:00Z', bpm: 100, ex: 'entry-1' },
          { t: '2026-07-01T10:01:00Z', bpm: 140, ex: 'entry-1' },
          { t: '2026-07-01T10:02:00Z', bpm: 150, ex: 'entry-1' },
        ],
      },
    ]);
    const screen = renderScreen(
      buildSession({ exercises: [buildExercise({ avg_heart_rate: 130 })] })
    );

    const chart = await screen.findByTestId('heart-rate-chart');
    expect(chart.props.accessibilityHint).toBe('3');
    expect(screen.getByText('Min 100 bpm')).toBeTruthy();
    expect(screen.getByText('Avg 130 bpm')).toBeTruthy();
    expect(screen.getByText('Max 150 bpm')).toBeTruthy();
    expect(mockFetchHeartRateSamples).toHaveBeenCalledWith(
      '2026-07-01',
      '2026-07-02'
    );
  });

  it('draws no heart rate graph for a workout without heart rate', async () => {
    const screen = renderScreen(buildSession());

    await waitFor(() => expect(screen.getByText('Bench Press')).toBeTruthy());
    expect(screen.queryByTestId('heart-rate-chart')).toBeNull();
    expect(mockFetchHeartRateSamples).not.toHaveBeenCalled();
  });

  it('shows the rest actually taken, across an exercise change (#2840)', () => {
    const bench = buildExercise({
      sets: [
        buildSet({ completed_at: '2026-07-01T10:00:00.000Z' }),
        buildSet({
          id: 102,
          set_number: 2,
          started_at: '2026-07-01T10:02:10.000Z',
          completed_at: '2026-07-01T10:03:00.000Z',
        }),
      ],
    });
    const squat = buildExercise({
      id: 'entry-2',
      exercise_id: 'ex-2',
      exercise_snapshot: {
        ...bench.exercise_snapshot!,
        id: 'ex-2',
        name: 'Squat',
      },
      sets: [
        buildSet({
          id: 201,
          started_at: '2026-07-01T10:06:05.000Z',
          completed_at: '2026-07-01T10:07:00.000Z',
        }),
      ],
    });
    const screen = renderScreen(buildSession({ exercises: [bench, squat] }));

    fireEvent.press(screen.getByLabelText('Expand Bench Press'));
    expect(screen.getByText('Rest 1:30 · actual 2:10-3:05')).toBeTruthy();

    // Nothing followed the last set, so its exercise shows the plan alone.
    fireEvent.press(screen.getByLabelText('Expand Squat'));
    expect(screen.getByText('Rest 1:30')).toBeTruthy();
  });

  it('renders collapsed exercise rows and expands into the card set table', () => {
    const screen = renderScreen(buildSession());

    expect(screen.getByText('Bench Press')).toBeTruthy();
    expect(screen.getByText('1 sets · 600 kg')).toBeTruthy();

    fireEvent.press(screen.getByLabelText('Expand Bench Press'));

    expect(
      within(screen.getByTestId('workout-set-header')).getByText('Reps')
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Change metric column')).toBeTruthy();
    expect(screen.getByTestId('set-row')).toBeTruthy();
    // View mode: no live-workout editing affordances.
    expect(screen.queryByLabelText('Add set to Bench Press')).toBeNull();
    expect(screen.queryByLabelText('More options for Bench Press')).toBeNull();
  });

  it("shows the workout's time in each heart-rate zone, summed over its exercises", async () => {
    const zone = (entry: string, index: number, seconds: number) => ({
      exercise_entry_id: entry,
      zone_index: index,
      zone_lower_bpm: 90 + index * 20,
      zone_upper_bpm: null,
      seconds_in_zone: seconds,
    });
    mockFetchWorkoutHrZones.mockImplementation(async (entryId) =>
      entryId === 'entry-1'
        ? [zone('entry-1', 1, 120), zone('entry-1', 2, 600)]
        : [zone('entry-2', 2, 300), zone('entry-2', 3, 180)]
    );
    const session = buildSession({
      exercises: [
        buildExercise({ id: 'entry-1', avg_heart_rate: 120 }),
        buildExercise({ id: 'entry-2', avg_heart_rate: 150 }),
        // No heart rate, so no zones to ask for.
        buildExercise({ id: 'entry-3', avg_heart_rate: null }),
      ],
    });
    const screen = renderScreen(session);

    expect(await screen.findByText('Heart Rate Zones')).toBeTruthy();
    // Zone 2 is 600 + 300 seconds across the two exercises.
    expect(screen.getByText(/^Zone 2/)).toBeTruthy();
    expect(screen.getByText('15 min')).toBeTruthy();
    expect(screen.getByText('2 min')).toBeTruthy();
    expect(screen.getByText('3 min')).toBeTruthy();
    expect(mockFetchWorkoutHrZones).toHaveBeenCalledTimes(2);
    expect(mockFetchWorkoutHrZones).not.toHaveBeenCalledWith('entry-3');
  });

  it('shows no zone card when one exercise fails to load its zones', async () => {
    mockFetchWorkoutHrZones.mockImplementation(async (entryId) => {
      if (entryId === 'entry-2') throw new Error('network');
      return [
        {
          exercise_entry_id: 'entry-1',
          zone_index: 2,
          zone_lower_bpm: 130,
          zone_upper_bpm: null,
          seconds_in_zone: 600,
        },
      ];
    });
    const session = buildSession({
      exercises: [
        buildExercise({ id: 'entry-1', avg_heart_rate: 120 }),
        buildExercise({ id: 'entry-2', avg_heart_rate: 150 }),
      ],
    });
    const screen = renderScreen(session);

    // Both requests settled: one with zones, one failed. Showing entry-1's
    // alone would pass a partial total off as the whole workout's.
    await waitFor(() =>
      expect(mockFetchWorkoutHrZones).toHaveBeenCalledTimes(2)
    );
    await act(async () => {});
    expect(screen.queryByText('Heart Rate Zones')).toBeNull();
  });

  it('shows no zone card for a workout logged without a watch', async () => {
    const screen = renderScreen(buildSession());

    await waitFor(() => expect(screen.getByText('Bench Press')).toBeTruthy());
    expect(screen.queryByText('Heart Rate Zones')).toBeNull();
    expect(mockFetchWorkoutHrZones).not.toHaveBeenCalled();
  });

  describe('summary layout', () => {
    it.each([
      [320, 256, 1, 'w-1/3'],
      [320, 256, 1.15, 'w-1/3'],
      [360, 296, 1.12, 'w-1/3'],
      [360, 296, 1.5, 'w-1/2'],
      [320, 256, 3.2, 'w-full'],
      [360, 296, 3.571, 'w-full'],
      [1024, 288, 3.2, 'w-full'],
      [1024, 960, 3.2, 'w-1/3'],
    ])(
      'fits a %i dp window, %i dp grid and %f font scale',
      (width, gridWidth, fontScale, column) => {
        jest
          .spyOn(Dimensions, 'get')
          .mockReturnValue({ width, height: 800, scale: 3, fontScale });
        const screen = renderScreen(
          buildSession({
            exercises: [
              buildExercise({ sets: [buildSet({ weight: 235, reps: 10 })] }),
            ],
          })
        );
        const grid = screen.getByTestId('workout-summary-grid');
        fireEvent(grid, 'layout', {
          nativeEvent: { layout: { width: gridWidth } },
        });
        const label = within(grid).getByText('Volume');
        for (const tile of grid.children) {
          expect(tile).toMatchObject({
            props: { className: expect.stringContaining(column) },
          });
        }
        expect(label.props.numberOfLines).toBeUndefined();
        expect(
          within(grid).getByText('2,350 kg').props.numberOfLines
        ).toBeUndefined();
      }
    );
  });

  it('summarises heart rate across the session when a watch reported it', () => {
    const session = buildSession({
      exercises: [
        buildExercise({
          id: 'entry-1',
          duration_minutes: 1,
          avg_heart_rate: 100,
          max_heart_rate: 110,
        }),
        buildExercise({
          id: 'entry-2',
          duration_minutes: 60,
          avg_heart_rate: 160,
          max_heart_rate: 172,
        }),
      ],
    });
    const screen = renderScreen(session);

    // Duration-weighted: 1 min at 100 and 60 min at 160 → ~159, not 130.
    expect(screen.getByText('Avg HR')).toBeTruthy();
    expect(screen.getByText('159')).toBeTruthy();
    // Highest of the per-exercise maxima — exact, not an approximation.
    expect(screen.getByText('Max HR')).toBeTruthy();
    expect(screen.getByText('172')).toBeTruthy();
  });

  it('omits the heart-rate summary entirely when no exercise has one', () => {
    const screen = renderScreen(buildSession());
    expect(screen.queryByText('Avg HR')).toBeNull();
    expect(screen.queryByText('Max HR')).toBeNull();
  });

  it('falls back to an unweighted avg HR when any duration is zero', () => {
    const session = buildSession({
      exercises: [
        buildExercise({
          id: 'entry-1',
          duration_minutes: 0,
          avg_heart_rate: 100,
          max_heart_rate: 110,
        }),
        buildExercise({
          id: 'entry-2',
          duration_minutes: 60,
          avg_heart_rate: 160,
          max_heart_rate: 172,
        }),
      ],
    });
    const screen = renderScreen(session);

    // Weighted would ignore the zero-duration 100 bpm and report 160.
    expect(screen.getByText('Avg HR')).toBeTruthy();
    expect(screen.getByText('130')).toBeTruthy();
  });

  it('derives done vs upcoming set states from server completed_at timestamps', () => {
    const session = buildSession({
      exercises: [
        buildExercise({
          sets: [
            buildSet({
              id: 101,
              set_number: 1,
              completed_at: '2026-07-01T10:00:00.000Z',
            }),
            buildSet({ id: 102, set_number: 2, completed_at: null }),
          ],
        }),
      ],
    });
    const screen = renderScreen(session);

    fireEvent.press(screen.getByLabelText('Expand Bench Press'));

    // One static checkmark for the completed set; the pending set renders
    // an empty slot, and neither exposes complete/un-complete controls.
    expect(screen.getAllByTestId('icon-checkmark')).toHaveLength(1);
    expect(screen.queryByLabelText('Un-complete set 1')).toBeNull();
    expect(screen.queryByLabelText('Mark set 2 complete')).toBeNull();
  });

  it('opens the metric menu from the column header and updates the shared store', () => {
    const screen = renderScreen(buildSession());
    fireEvent.press(screen.getByLabelText('Expand Bench Press'));

    fireEvent.press(screen.getByLabelText('Change metric column'));
    fireEvent.press(screen.getByLabelText('Volume'));

    expect(useAppPreferencesStore.getState().activeWorkoutMetricColumn).toBe(
      'volume'
    );
  });

  it('hides the rest chip on imported (non-Sparky) workouts', () => {
    const sparky = renderScreen(buildSession());
    fireEvent.press(sparky.getByLabelText('Expand Bench Press'));
    expect(sparky.getByLabelText('Rest 1:30')).toBeTruthy();
    sparky.unmount();

    const imported = renderScreen(buildSession({ source: 'healthkit' }));
    fireEvent.press(imported.getByLabelText('Expand Bench Press'));
    expect(imported.queryByLabelText('Rest 1:30')).toBeNull();
  });

  describe('save as preset', () => {
    it('routes the header bookmark to the prefilled create form', () => {
      const session = buildSession();
      const screen = renderScreen(session);

      fireEvent.press(screen.getByLabelText('Save as preset'));

      expect(mockNavigation.navigate).toHaveBeenCalledWith(
        'WorkoutPresetForm',
        {
          mode: 'create-preset',
          sourceSession: session,
        }
      );
    });

    it('stays available for imported (non-Sparky) workouts', () => {
      const session = buildSession({ source: 'healthkit' });
      const screen = renderScreen(session);

      fireEvent.press(screen.getByLabelText('Save as preset'));

      expect(mockNavigation.navigate).toHaveBeenCalledWith(
        'WorkoutPresetForm',
        {
          mode: 'create-preset',
          sourceSession: session,
        }
      );
    });
  });

  describe('share as text (#3693)', () => {
    it('shares the workout with its sets in the person’s units', () => {
      const shareSpy = jest
        .spyOn(Share, 'share')
        .mockResolvedValue({ action: 'sharedAction' });
      const session = buildSession();
      const screen = renderScreen(session);

      fireEvent.press(screen.getByLabelText('Share workout as text'));

      expect(shareSpy).toHaveBeenCalledTimes(1);
      const { message } = shareSpy.mock.calls[0]![0] as { message: string };
      expect(message).toContain('Bench Press');
      expect(message).toMatch(/Set 1: .+ kg × \d+/);
      shareSpy.mockRestore();
    });
  });

  describe('set long-press menu', () => {
    const expandAndLongPressSet = (screen: ReturnType<typeof renderScreen>) => {
      fireEvent.press(screen.getByLabelText('Expand Bench Press'));
      fireEvent(screen.getByTestId('set-row'), 'longPress');
    };

    it('presents Edit and Start-workout-here for a Sparky workout', () => {
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      expect(mockSheet.present).toHaveBeenCalled();
      expect(mockSheet.props?.title).toBe('Push Day');
      expect(mockSheet.props?.items.map((i) => i.label)).toEqual([
        'Edit',
        'Start workout here',
      ]);
    });

    it('enters edit mode from the Edit item', () => {
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const edit = mockSheet.props?.items.find((i) => i.key === 'edit');
      expect(edit).toBeDefined();
      act(() => edit!.onPress());

      expect(screen.getByLabelText('Add set to Bench Press')).toBeTruthy();
    });

    it('starts the workout at the long-pressed set', async () => {
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const start = mockSheet.props?.items.find((i) => i.key === 'start-here');
      expect(start).toBeDefined();
      await act(async () => {
        start!.onPress();
      });

      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
      expect(useActiveWorkoutStore.getState().activeSetId).toBe('101');
      expect(mockNavigation.replace).toHaveBeenCalledWith('ActiveWorkout');
    });

    it('ignores a second start press while the first is resolving its server config', async () => {
      let resolveConfig: (config: typeof SERVER_CONFIG) => void = () =>
        undefined;
      const configPromise = new Promise<typeof SERVER_CONFIG>((resolve) => {
        resolveConfig = resolve;
      });
      mockGetActiveServerConfig.mockImplementation(() => configPromise);
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const start = mockSheet.props?.items.find((i) => i.key === 'start-here');
      expect(start).toBeDefined();
      act(() => start!.onPress());
      act(() => start!.onPress());

      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();

      await act(async () => {
        resolveConfig(SERVER_CONFIG);
      });

      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
      expect(mockNavigation.replace).toHaveBeenCalledTimes(1);
    });

    it('shows an error and stays retryable when the server config cannot be read', async () => {
      mockGetActiveServerConfig.mockRejectedValue(
        new Error('keychain unavailable')
      );
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const start = mockSheet.props?.items.find((i) => i.key === 'start-here');
      expect(start).toBeDefined();
      await act(async () => {
        start!.onPress();
      });

      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
      expect(mockNavigation.replace).not.toHaveBeenCalled();
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'Failed to save workout',
          text2: 'Please try again.',
        })
      );

      jest.mocked(Toast.show).mockClear();
      mockGetActiveServerConfig.mockResolvedValue(SERVER_CONFIG);
      await act(async () => {
        start!.onPress();
      });

      expect(useActiveWorkoutStore.getState().sessionId).toBe('session-1');
      expect(useActiveWorkoutStore.getState().sourceServerConfigId).toBe(
        SERVER_CONFIG.id
      );
      expect(mockNavigation.replace).toHaveBeenCalledWith('ActiveWorkout');
    });

    it('does not start without an active server config binding', async () => {
      mockGetActiveServerConfig.mockResolvedValue(null);
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const start = mockSheet.props?.items.find((i) => i.key === 'start-here');
      expect(start).toBeDefined();
      await act(async () => {
        start!.onPress();
      });

      expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
      expect(mockNavigation.replace).not.toHaveBeenCalled();
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text1: 'No Server Connected',
        })
      );
    });

    it('does not overwrite a workout started while its server config was resolving', async () => {
      let resolveConfig: (config: typeof SERVER_CONFIG) => void = () =>
        undefined;
      const configPromise = new Promise<typeof SERVER_CONFIG>((resolve) => {
        resolveConfig = resolve;
      });
      mockGetActiveServerConfig.mockImplementation(() => configPromise);
      const screen = renderScreen(buildSession());
      expandAndLongPressSet(screen);

      const start = mockSheet.props?.items.find((i) => i.key === 'start-here');
      expect(start).toBeDefined();
      act(() => start!.onPress());

      const otherSession = buildSession({ id: 'session-2', name: 'Pull Day' });
      act(() => {
        useActiveWorkoutStore.getState().startWorkout(otherSession, {
          sourceServerConfigId: 'config-2',
        });
      });
      const otherRunId = useActiveWorkoutStore.getState().runId;

      await act(async () => {
        resolveConfig(SERVER_CONFIG);
        await Promise.resolve();
      });

      const store = useActiveWorkoutStore.getState();
      expect(store.sessionId).toBe('session-2');
      expect(store.runId).toBe(otherRunId);
      expect(store.sourceServerConfigId).toBe('config-2');
      expect(store.activeSetId).not.toBeNull();
      expect(mockNavigation.replace).not.toHaveBeenCalled();
    });

    it('omits Start-workout-here while this session is already live', () => {
      const session = buildSession();
      act(() => useActiveWorkoutStore.getState().startWorkout(session));
      const screen = renderScreen(session);
      expandAndLongPressSet(screen);

      expect(mockSheet.props?.items.map((i) => i.key)).toEqual(['edit']);
    });

    it('does not open for imported workouts', () => {
      const screen = renderScreen(buildSession({ source: 'healthkit' }));
      expandAndLongPressSet(screen);

      expect(mockSheet.present).not.toHaveBeenCalled();
    });
  });

  describe('edit mode', () => {
    it('keeps a long editable date and its chevron inside the card', () => {
      const screen = renderScreen(buildSession());
      fireEvent.press(screen.getByLabelText('Edit workout'));
      expect(
        screen.getByTestId('workout-edit-date').findByType(Text).props.className
      ).toContain('shrink');
    });

    it('excludes the viewed and edited session from the stats baseline', () => {
      const screen = renderScreen(buildSession());

      // View mode: session.id reaches the stats layer so the workout being
      // viewed can't surface as its own Best.
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        'session-1',
        undefined
      );
      expect(mockUseExerciseStats).not.toHaveBeenCalledWith(null, undefined);
      mockUseExerciseStats.mockClear();

      fireEvent.press(screen.getByLabelText('Edit workout'));

      // Edit mode: same exclusion, so the workout being edited can't pollute
      // its own Last/Best/recent-sessions baseline.
      expect(mockUseExerciseStats).toHaveBeenCalledWith(
        'ex-1',
        'session-1',
        undefined
      );
    });

    it('renders edit cards and saves set_type/rpe edits through the payload', async () => {
      mockUpdateSession.mockResolvedValue(buildSession());
      const screen = renderScreen(buildSession());

      fireEvent.press(screen.getByLabelText('Edit workout'));

      // The form list renders the shared card in edit mode with its form
      // affordances.
      expect(screen.getByLabelText('Add set to Bench Press')).toBeTruthy();
      expect(
        screen.getByLabelText('More options for Bench Press')
      ).toBeTruthy();

      // Tap the set number → set-type menu → Warmup.
      fireEvent.press(screen.getByLabelText('Change type for set 1'));
      fireEvent.press(screen.getByLabelText('Warm-up'));

      // Inputs are always mounted in edit mode; type an RPE and blur to snap
      // it to 0.5 steps.
      const rpeInput = screen.getByLabelText('RPE');
      fireEvent.changeText(rpeInput, '8.6');
      fireEvent(rpeInput, 'blur');

      fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(mockUpdateSession).toHaveBeenCalled());
      const { payload } = mockUpdateSession.mock.calls[0][0];
      expect(payload.exercises[0].sets[0].set_type).toBe('warmup');
      expect(payload.exercises[0].sets[0].rpe).toBe(8.5);
    });

    it('keeps completed sets editable and lets you toggle completion', () => {
      const screen = renderScreen(
        buildSession({
          exercises: [
            buildExercise({
              sets: [buildSet({ completed_at: '2026-07-01T10:00:00.000Z' })],
            }),
          ],
        })
      );

      fireEvent.press(screen.getByLabelText('Edit workout'));

      // The completed set shows a green check that now toggles completion.
      expect(screen.getByTestId('completed-badge')).toBeTruthy();
      expect(screen.getByLabelText('Un-complete set 1')).toBeTruthy();
      // The value cells stay editable (always-mounted inputs).
      expect(screen.getByLabelText('Weight')).toBeTruthy();
      expect(screen.getByLabelText('RPE')).toBeTruthy();
    });

    it('persists a completion toggle through the save payload', async () => {
      mockUpdateSession.mockResolvedValue(buildSession());
      const screen = renderScreen(
        buildSession({
          exercises: [
            buildExercise({
              sets: [buildSet({ completed_at: '2026-07-01T10:00:00.000Z' })],
            }),
          ],
        })
      );

      fireEvent.press(screen.getByLabelText('Edit workout'));
      fireEvent.press(screen.getByLabelText('Un-complete set 1'));
      fireEvent.press(screen.getByLabelText('Save'));

      await waitFor(() => expect(mockUpdateSession).toHaveBeenCalled());
      const { payload } = mockUpdateSession.mock.calls[0][0];
      expect(payload.exercises[0].sets[0].completed_at).toBeNull();
    });

    it('leaves warm-up sets out of the edit-mode volume summary', () => {
      const screen = renderScreen(
        buildSession({
          exercises: [
            buildExercise({
              sets: [
                buildSet({
                  id: 101,
                  set_number: 1,
                  set_type: 'warmup',
                  weight: 40,
                  reps: 5,
                }),
                buildSet({
                  id: 102,
                  set_number: 2,
                  set_type: 'normal',
                  weight: 60,
                  reps: 10,
                }),
              ],
            }),
          ],
        })
      );

      expect(screen.getByText('600 kg')).toBeTruthy();
      expect(screen.queryByText('800 kg')).toBeNull();

      fireEvent.press(screen.getByLabelText('Edit workout'));

      expect(screen.queryByText('800 kg')).toBeNull();
      expect(screen.getByText('600 kg')).toBeTruthy();
    });
  });

  it('renders a superset rail on each grouped exercise', () => {
    const session = buildSession({
      exercises: [
        buildExercise({ id: 'entry-1', superset_group: 1 }),
        buildExercise({
          id: 'entry-2',
          exercise_id: 'ex-2',
          superset_group: 1,
          exercise_snapshot: {
            id: 'ex-2',
            name: 'Bent-over Row',
            category: 'Strength',
            images: [],
            primary_muscles: null,
            secondary_muscles: null,
            equipment: null,
            instructions: null,
            force: null,
            level: null,
            mechanic: null,
            calories_per_hour: null,
          },
          sets: [buildSet({ id: 201 })],
        }),
      ],
    });
    const screen = renderScreen(session);

    expect(screen.getByTestId('superset-rail-entry-1')).toBeTruthy();
    expect(screen.getByTestId('superset-rail-entry-2')).toBeTruthy();
  });
  it('localizes delete action in English and Polish, including pending state', async () => {
    const screen = renderScreen(buildSession());
    fireEvent.press(screen.getByLabelText('Edit workout'));
    expect(screen.getByText('Delete Workout')).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(
      screen.getByText(catalogText('pl', 'workoutDetail.actions.deleteWorkout'))
    ).toBeTruthy();
    expect(screen.queryByText('Delete Workout')).toBeNull();
    screen.unmount();
    mockDeletePending = true;
    const pending = renderScreen(buildSession());
    fireEvent.press(
      pending.getByLabelText(catalogText('pl', 'screens.editWorkout'))
    );
    expect(
      pending.getByText(catalogText('pl', 'common.deleting'))
    ).toBeTruthy();
    expect(pending.queryByText('Deleting...')).toBeNull();
  });
  it('resumes a partial workout on this phone when the server cannot be reached', async () => {
    const { updateWorkout } = jest.requireMock(
      '../../src/services/api/exerciseApi'
    ) as { updateWorkout: jest.Mock };
    updateWorkout.mockRejectedValue(new TypeError('Network request failed'));
    const screen = renderScreen(
      buildSession({ status: 'partial', revision: 7 })
    );

    await act(async () => {
      fireEvent.press(screen.getByText('Resume Workout'));
    });

    await waitFor(() =>
      expect(mockNavigation.replace).toHaveBeenCalledWith('ActiveWorkout')
    );
    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-1');
    // Presented with the first save once the server is back.
    expect(store.offlineBaseRevision).toBe(7);
  });

  it('does not resume without an active server config binding', async () => {
    const { updateWorkout } = jest.requireMock(
      '../../src/services/api/exerciseApi'
    ) as { updateWorkout: jest.Mock };
    mockGetActiveServerConfig.mockRejectedValue(
      new Error('keychain unavailable')
    );
    const screen = renderScreen(
      buildSession({ status: 'partial', revision: 7 })
    );

    await act(async () => {
      fireEvent.press(screen.getByText('Resume Workout'));
    });

    expect(updateWorkout).not.toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().sessionId).toBeNull();
    expect(mockNavigation.replace).not.toHaveBeenCalled();
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });

  it('does not overwrite a workout started while reopening the resumed session', async () => {
    const { updateWorkout } = jest.requireMock(
      '../../src/services/api/exerciseApi'
    ) as { updateWorkout: jest.Mock };
    let resolveReopen: (value: PresetSessionResponse) => void = () => undefined;
    updateWorkout.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReopen = resolve;
        })
    );
    const screen = renderScreen(
      buildSession({ status: 'partial', revision: 7 })
    );

    let resumePress!: Promise<void>;
    act(() => {
      resumePress = Promise.resolve(
        fireEvent.press(screen.getByText('Resume Workout'))
      );
    });
    await waitFor(() => expect(updateWorkout).toHaveBeenCalledTimes(1));

    const otherSession = buildSession({ id: 'session-2', name: 'Pull Day' });
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(otherSession, {
        sourceServerConfigId: 'config-2',
      });
    });
    const otherRunId = useActiveWorkoutStore.getState().runId;

    await act(async () => {
      resolveReopen(
        buildSession({ id: 'session-1', status: 'in_progress', revision: 8 })
      );
      await resumePress;
    });

    const store = useActiveWorkoutStore.getState();
    expect(store.sessionId).toBe('session-2');
    expect(store.runId).toBe(otherRunId);
    expect(store.sourceServerConfigId).toBe('config-2');
    expect(mockNavigation.replace).not.toHaveBeenCalled();
  });
});
