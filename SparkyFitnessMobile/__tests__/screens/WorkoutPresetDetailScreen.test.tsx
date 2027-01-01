import React from 'react';
import { Alert, Dimensions } from 'react-native';
import {
  act,
  fireEvent,
  render,
  waitFor,
  within,
} from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import WorkoutPresetDetailScreen from '../../src/screens/WorkoutPresetDetailScreen';
import {
  usePreferences,
  useCreateWorkoutPreset,
  useProfile,
} from '../../src/hooks';
import { useStartLiveWorkout } from '../../src/hooks/useStartLiveWorkout';
import { loadActiveDraft } from '../../src/services/workoutDraftService';
import {
  buildPresetLiveExerciseConfigs,
  buildPresetStartExercisesPayload,
} from '../../src/utils/workoutSession';
import {
  useAppPreferencesStore,
  __resetAppPreferencesStoreForTests,
} from '../../src/stores/appPreferencesStore';
import type {
  WorkoutPreset,
  WorkoutPresetSet,
} from '../../src/types/workoutPresets';
import type { RootStackScreenProps } from '../../src/types/navigation';
import { catalogText } from '../helpers/catalogText';
import i18n, { initializeI18n } from '../../src/localization/i18n';

type ScreenProps = RootStackScreenProps<'WorkoutPresetDetail'>;

jest.mock('../../src/hooks', () => ({
  usePreferences: jest.fn(),
  useProfile: jest.fn(() => ({
    profile: undefined,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  })),
  useServerConnection: jest.fn(() => ({ isConnected: true, isLoading: false })),
  useDeleteWorkoutPreset: jest.fn(() => ({
    confirmAndDelete: jest.fn(),
    isPending: false,
  })),
  useUpdateWorkoutPreset: jest.fn(() => ({
    updateWorkoutPreset: jest.fn(),
    isPending: false,
  })),
  useCreateWorkoutPreset: jest.fn(() => ({
    createPresetAsync: jest.fn(),
    isPending: false,
  })),
}));

const mockSendPresetToGarmin = jest.fn();
let mockGarminLinked = false;
jest.mock('../../src/hooks/useGarminWorkoutPush', () => ({
  useGarminLinked: () => mockGarminLinked,
  useSendPresetToGarmin: () => ({
    mutate: mockSendPresetToGarmin,
    isPending: false,
  }),
}));

jest.mock('../../src/hooks/useStartLiveWorkout', () => ({
  useStartLiveWorkout: jest.fn(),
}));

// Force the custom (non-native) header path so header action buttons render
// as pressable React elements instead of being handed off to
// unstable_header*Items, which the test renderer can't press.
jest.mock('../../src/services/nativeTabBarPreference', () => ({
  useNativeIOSTabsActive: jest.fn(() => false),
  useNativeIOSHeadersActive: jest.fn(() => false),
}));

jest.mock('../../src/components/ActiveWorkoutBar', () => ({
  useActiveWorkoutBarPadding: jest.fn(() => 0),
}));

jest.mock('../../src/services/workoutDraftService', () => ({
  loadActiveDraft: jest.fn(),
  clearDraft: jest.fn(),
}));

const mockFetchSessionAdjustment = jest.fn();
jest.mock('../../src/services/api/workoutCoachingApi', () => ({
  ...jest.requireActual('../../src/services/api/workoutCoachingApi'),
  fetchSessionAdjustment: (request: unknown) =>
    mockFetchSessionAdjustment(request),
}));
jest.mock('../../src/hooks/useRecoveryCorrections', () => ({
  useRecoveryCorrections: () => ({ corrections: {}, setCorrection: jest.fn() }),
}));

const mockNavigation = {
  setOptions: jest.fn(),
  navigate: jest.fn(),
  push: jest.fn(),
  goBack: jest.fn(),
} as unknown as ScreenProps['navigation'];
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigation,
  // useExerciseImageSource refreshes its cache on focus; a no-op keeps
  // rendering synchronous outside a NavigationContainer.
  useFocusEffect: jest.fn(),
}));

const mockUsePreferences = usePreferences as jest.MockedFunction<
  typeof usePreferences
>;
const mockLoadActiveDraft = loadActiveDraft as jest.MockedFunction<
  typeof loadActiveDraft
>;
const mockUseStartLiveWorkout = useStartLiveWorkout as jest.MockedFunction<
  typeof useStartLiveWorkout
>;
const mockUseCreateWorkoutPreset =
  useCreateWorkoutPreset as jest.MockedFunction<typeof useCreateWorkoutPreset>;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function buildSet(overrides: Partial<WorkoutPresetSet> = {}): WorkoutPresetSet {
  return {
    id: 'set-1',
    set_number: 1,
    set_type: 'normal',
    reps: null,
    weight: null,
    duration: null,
    rest_time: 60,
    notes: null,
    ...overrides,
  };
}

function buildPreset(overrides: Partial<WorkoutPreset> = {}): WorkoutPreset {
  return {
    id: 7,
    user_id: 'user-1',
    name: 'Push Day',
    description: 'Chest, shoulders, triceps',
    is_public: false,
    created_at: '2026-04-01T00:00:00.000Z',
    updated_at: '2026-04-01T00:00:00.000Z',
    exercises: [],
    ...overrides,
  };
}

describe('WorkoutPresetDetailScreen', () => {
  const navigation = mockNavigation;
  const startLiveWorkout = jest.fn();

  const renderScreen = (preset: WorkoutPreset) => {
    const route = {
      key: 'WorkoutPresetDetail-key',
      name: 'WorkoutPresetDetail' as const,
      params: { preset },
    };
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <SafeAreaProvider initialMetrics={{ insets, frame }}>
          <WorkoutPresetDetailScreen navigation={navigation} route={route} />
        </SafeAreaProvider>
      </QueryClientProvider>
    );
  };

  afterEach(() => jest.restoreAllMocks());

  beforeEach(async () => {
    jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ ...frame, scale: 3, fontScale: 1 });
    await initializeI18n('en');
    await i18n.changeLanguage('en');
    jest.clearAllMocks();
    mockGarminLinked = false;
    __resetAppPreferencesStoreForTests();
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'kg' },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    mockLoadActiveDraft.mockResolvedValue(null);
    mockFetchSessionAdjustment.mockRejectedValue(new Error('offline'));
    mockUseStartLiveWorkout.mockReturnValue({
      startLiveWorkout,
      isStarting: false,
    });
    mockUseCreateWorkoutPreset.mockReturnValue({
      createPresetAsync: jest.fn(),
      isPending: false,
    });
  });

  it('renders application-owned strings in Polish while preserving literal user content', async () => {
    await i18n.changeLanguage('pl');
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet()],
        },
      ],
    });
    const screen = renderScreen(preset);
    expect(
      screen.getByText(catalogText('pl', 'workoutPresetDetail.actions.start'))
    ).toBeTruthy();
    expect(
      screen.getByText(catalogText('pl', 'workoutPresetDetail.actions.logPast'))
    ).toBeTruthy();
    expect(
      screen.getByText(
        catalogText('pl', 'workoutPresetDetail.actions.duplicate')
      )
    ).toBeTruthy();
    expect(
      screen.getByText(
        catalogText('pl', 'workoutPresetDetail.exerciseCount_one', { count: 1 })
      )
    ).toBeTruthy();
    expect(screen.getByText('Push Day')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
  });

  it('updates visible strings on an EN to PL runtime language switch without remounting', async () => {
    const screen = renderScreen(
      buildPreset({
        exercises: [
          {
            id: 'pe-1',
            exercise_id: 'ex-1',
            exercise_name: 'Bench Press',
            image_url: null,
            sets: [buildSet()],
          },
        ],
      })
    );
    expect(screen.getByText('Start workout')).toBeTruthy();
    expect(screen.getByText('Duplicate preset')).toBeTruthy();
    await act(async () => {
      await i18n.changeLanguage('pl');
    });
    expect(
      screen.getByText(catalogText('pl', 'workoutPresetDetail.actions.start'))
    ).toBeTruthy();
    expect(
      screen.getByText(
        catalogText('pl', 'workoutPresetDetail.actions.duplicate')
      )
    ).toBeTruthy();
    expect(screen.getByText('Push Day')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
  });

  it('uses the localized Polish copy-name contract and success presentation when duplicating', async () => {
    const polishCopyName = catalogText(
      'pl',
      'workoutPresetDetail.duplicateName',
      {
        name: 'Push Day',
      }
    );
    const createPresetAsync = jest
      .fn()
      .mockResolvedValue(buildPreset({ id: 8, name: polishCopyName }));
    mockUseCreateWorkoutPreset.mockReturnValue({
      createPresetAsync,
      isPending: false,
    });
    await i18n.changeLanguage('pl');
    const screen = renderScreen(buildPreset());
    fireEvent.press(
      screen.getByLabelText(
        catalogText('pl', 'workoutPresetDetail.accessibility.duplicate')
      )
    );
    await waitFor(() =>
      expect(createPresetAsync).toHaveBeenCalledWith(
        expect.objectContaining({ name: polishCopyName })
      )
    );
    expect(createPresetAsync.mock.calls[0][0].name).toContain('Push Day');
  });

  it('starts a live workout with the preset-built payload on Start workout', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet()],
        },
      ],
    });
    const screen = renderScreen(preset);

    fireEvent.press(screen.getByText('Start workout'));

    expect(startLiveWorkout).toHaveBeenCalledWith({
      name: 'Push Day',
      exercises: buildPresetStartExercisesPayload(preset),
      exerciseConfigs: buildPresetLiveExerciseConfigs(preset),
      sourcePresetId: 7,
      presetDescription: preset.description,
      sessionChanges: [],
      workoutFormat: 'standard',
      timeCapSeconds: null,
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('starts with the suggested changes the person took, minus one undone', async () => {
    const lift = (n: number) => ({
      id: n,
      exercise_id: `ex-${n}`,
      exercise_name: `Lift ${n}`,
      category: 'Strength',
      superset_group: null,
      image_url: null,
      sets: [buildSet()],
    });
    const change = (position: number) => ({
      position,
      exercise_id: `ex-${position + 1}`,
      exercise_name: `Lift ${position + 1}`,
      reason: 'muscle_tired' as const,
      muscle: 'calves' as const,
      cause: 'running' as const,
    });
    mockFetchSessionAdjustment.mockResolvedValue({
      available: true,
      changes: [
        { ...change(1), kind: 'replace', replacement: lift(9) },
        { ...change(2), kind: 'skip', replacement: null },
        { ...change(3), kind: 'skip', replacement: null },
      ],
      fits_time: null,
      estimated_minutes: 45,
    });
    const screen = renderScreen(
      buildPreset({ exercises: [1, 2, 3, 4, 5].map(lift) as never })
    );
    await screen.findByText('Lift 2 → Lift 9');
    expect(
      screen.getAllByText('Calves: still tired from running')
    ).toHaveLength(3);
    fireEvent.press(screen.getByText('Use this'));
    fireEvent.press(screen.getByLabelText('Undo change to Lift 4'));
    fireEvent.press(screen.getByText('Start workout'));

    const started = startLiveWorkout.mock.calls[0][0];
    expect(
      started.exercises.map((e: { exercise_id: string }) => e.exercise_id)
    ).toEqual(['ex-1', 'ex-9', 'ex-4', 'ex-5']);
    expect(started.exerciseConfigs).toHaveLength(4);
    expect(started.sourcePresetId).toBe(7);
    expect(started.sessionChanges).toEqual([
      { position: 1, exerciseId: 'ex-2', replacementExerciseId: 'ex-9' },
      { position: 2, exerciseId: 'ex-3', replacementExerciseId: null },
    ]);
  });

  it('starts as planned while suggestions are out of reach', async () => {
    const screen = renderScreen(
      buildPreset({
        exercises: [
          {
            id: 'pe-1',
            exercise_id: 'ex-1',
            exercise_name: 'Bench Press',
            image_url: null,
            sets: [buildSet()],
          },
        ],
      })
    );
    await waitFor(() => expect(mockFetchSessionAdjustment).toHaveBeenCalled());
    expect(screen.queryByTestId('session-adjustment-card')).toBeNull();
    fireEvent.press(screen.getByText('Start workout'));
    expect(startLiveWorkout).toHaveBeenCalledTimes(1);
  });

  it('duplicates the preset (available even though the fixture profile does not own it) into a private copy with the original exercises/sets and progression settings', async () => {
    const created = buildPreset({ id: 8, name: 'Push Day (Copy)' });
    const createPresetAsync = jest.fn().mockResolvedValue(created);
    mockUseCreateWorkoutPreset.mockReturnValue({
      createPresetAsync,
      isPending: false,
    });

    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          progression_mode: 'fixed',
          rep_goal: 8,
          increment_type: 'weight',
          increment_value: 2.5,
          equipment_brand: 'Rogue',
          ramp_increment: -4.54,
          failures_allowed: 1,
          amrap_bonus_reps: 10,
          sets: [buildSet({ id: 's-1', set_number: 1, reps: 5, weight: 100 })],
        },
      ],
    });
    const screen = renderScreen(preset);

    fireEvent.press(screen.getByLabelText('Duplicate workout preset'));

    await waitFor(() => expect(createPresetAsync).toHaveBeenCalledTimes(1));
    expect(createPresetAsync).toHaveBeenCalledWith({
      name: 'Push Day (Copy)',
      description: 'Chest, shoulders, triceps',
      is_public: false,
      workout_format: 'standard',
      time_cap_seconds: null,
      exercises: [
        {
          exercise_id: 'ex-1',
          image_url: null,
          sort_order: 0,
          superset_group: undefined,
          progression_mode: 'fixed',
          rep_goal: 8,
          increment_type: 'weight',
          increment_value: 2.5,
          equipment_brand: 'Rogue',
          ramp_increment: -4.54,
          failures_allowed: 1,
          deload_percent: null,
          amrap_bonus_reps: 10,
          amrap_bonus_multiplier: null,
          rep_range_min: null,
          rep_step: null,
          machine_id: null,
          sets: [
            {
              set_number: 1,
              set_type: 'normal',
              reps: 5,
              weight: 100,
              duration: null,
              distance: undefined,
              rest_time: 60,
              notes: null,
            },
          ],
        },
      ],
    });
    await waitFor(() => {
      // push, not navigate: this runs from WorkoutPresetDetail itself, and
      // navigate() to the already-focused route would replace its params
      // instead of pushing a new screen, silently turning the original
      // detail screen into the copy.
      expect(navigation.push).toHaveBeenCalledWith('WorkoutPresetDetail', {
        preset: created,
      });
    });
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  it('re-indexes sort_order from array position on duplicate (the read query never returns it)', async () => {
    const createPresetAsync = jest
      .fn()
      .mockResolvedValue(buildPreset({ id: 8 }));
    mockUseCreateWorkoutPreset.mockReturnValue({
      createPresetAsync,
      isPending: false,
    });

    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet()],
        },
        {
          id: 'pe-2',
          exercise_id: 'ex-2',
          exercise_name: 'Squat',
          image_url: null,
          sets: [buildSet()],
        },
      ],
    });
    const screen = renderScreen(preset);

    fireEvent.press(screen.getByLabelText('Duplicate workout preset'));

    await waitFor(() => expect(createPresetAsync).toHaveBeenCalledTimes(1));
    const sentExercises = createPresetAsync.mock.calls[0][0].exercises;
    expect(
      sentExercises.map((e: { sort_order: number }) => e.sort_order)
    ).toEqual([0, 1]);
  });

  it('navigates to WorkoutAdd with the preset and popCount=2 on Log past workout', async () => {
    const preset = buildPreset();
    const screen = renderScreen(preset);

    fireEvent.press(screen.getByText('Log past workout'));
    await waitFor(() => {
      expect(navigation.navigate).toHaveBeenCalledWith('WorkoutAdd', {
        preset,
        popCount: 2,
        date: expect.any(String),
      });
    });
    expect(startLiveWorkout).not.toHaveBeenCalled();
  });

  it('prompts with Polish draft actions before logging a past preset workout', async () => {
    await i18n.changeLanguage('pl');
    const alertSpy = jest.spyOn(Alert, 'alert');
    mockLoadActiveDraft.mockResolvedValue({
      type: 'workout',
      name: 'Draft',
      nameManuallySet: true,
      entryDate: '2026-06-23',
      exercises: [
        {
          clientId: 'draft-exercise',
          exerciseId: 'exercise-1',
          exerciseName: 'Bench Press',
          exerciseCategory: null,
          images: [],
          sets: [
            {
              clientId: 'draft-set',
              weight: '100',
              reps: '5',
              restTime: 90,
            },
          ],
        },
      ],
    });
    const screen = renderScreen(buildPreset());

    fireEvent.press(
      screen.getByText(catalogText('pl', 'workoutPresetDetail.actions.logPast'))
    );

    await waitFor(() => {
      expect(alertSpy).toHaveBeenCalledWith(
        catalogText('pl', 'workoutPresetDetail.draft.title'),
        expect.any(String),
        expect.any(Array)
      );
    });

    const buttons = alertSpy.mock.calls[0][2] as {
      text: string;
      onPress?: () => void;
    }[];
    expect(buttons.map((button) => button.text)).toEqual(
      expect.arrayContaining([
        catalogText('pl', 'workoutPresetDetail.draft.resume'),
        catalogText('pl', 'workoutPresetDetail.draft.discard'),
      ])
    );
    buttons
      .find(
        (button) =>
          button.text === catalogText('pl', 'workoutPresetDetail.draft.resume')
      )
      ?.onPress?.();
    expect(navigation.navigate).toHaveBeenCalledWith('WorkoutAdd');
  });

  it.each([
    [1, 'one'],
    [2, 'few'],
    [5, 'many'],
    [22, 'few'],
    [25, 'many'],
  ])(
    'renders the Polish exercise count for %i exercises',
    async (count, form) => {
      const expected = catalogText(
        'pl',
        `workoutPresetDetail.exerciseCount_${form}`,
        { count }
      );
      await i18n.changeLanguage('pl');
      const preset = buildPreset({
        exercises: Array.from({ length: count as number }, (_, index) => ({
          id: `pe-${index + 1}`,
          exercise_id: `ex-${index + 1}`,
          exercise_name: `Exercise ${index + 1}`,
          image_url: null,
          sets: [buildSet()],
        })),
      });
      const screen = renderScreen(preset);
      expect(screen.getByText(expected)).toBeTruthy();
    }
  );

  it('renders preset name, description, and exercise count', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet()],
        },
      ],
    });
    const screen = renderScreen(preset);

    // The name lives in the header title (rendered as plain text on this
    // file's forced custom header path); the body keeps the description,
    // exercise count, and the exercise card.
    expect(screen.getByText('Push Day')).toBeTruthy();
    expect(screen.getByText('Chest, shoulders, triceps')).toBeTruthy();
    expect(screen.getByText('1 exercise')).toBeTruthy();
    expect(screen.getByText('Bench Press')).toBeTruthy();
  });

  it('renders set weight/reps in the card table, expanded by default (kg)', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet({ id: 's-1', set_number: 1, reps: 5, weight: 100 })],
        },
      ],
    });
    const screen = renderScreen(preset);

    // No expand tap needed — preset cards default expanded.
    expect(screen.getByText('kg')).toBeTruthy();
    expect(screen.getByText('100')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
  });

  it('hides RPE from the metric picker and shows an rpe selection as Volume', () => {
    useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet({ id: 's-1', set_number: 1, reps: 5, weight: 100 })],
        },
      ],
    });
    const screen = renderScreen(preset);

    // Preset sets store no RPE: the shared 'rpe' preference displays as the
    // volume column instead of an all-dashes RPE column.
    expect(
      within(screen.getByTestId('workout-set-header')).getByText('Vol')
    ).toBeOnTheScreen();
    expect(screen.queryByText('RPE')).toBeNull();

    fireEvent.press(screen.getByLabelText('Change metric column'));
    expect(screen.queryByText('RPE')).toBeNull();
    expect(screen.getByText('✓ Volume')).toBeTruthy();
  });

  it('converts kg to lbs when the user prefers lbs', () => {
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'lbs' },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet({ id: 's-1', set_number: 1, reps: 5, weight: 100 })],
        },
      ],
    });
    const screen = renderScreen(preset);

    // 100kg → ~220.5 lbs
    expect(screen.getByText('lb')).toBeTruthy();
    expect(screen.getByText('220.5')).toBeTruthy();
  });

  it('coerces st_lbs to lbs for display rather than passing it to weightFromKg', () => {
    mockUsePreferences.mockReturnValue({
      preferences: { default_weight_unit: 'st_lbs' },
      isLoading: false,
      isError: false,
      refetch: jest.fn(),
    } as any);
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet({ id: 's-1', set_number: 1, reps: 5, weight: 100 })],
        },
      ],
    });
    const screen = renderScreen(preset);

    expect(screen.getByText('220.5')).toBeTruthy();
  });

  it('shows one exercise-level rest chip spanning the min-max of its sets when rest times differ', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [
            buildSet({
              id: 's-1',
              set_number: 1,
              reps: 5,
              weight: 100,
              rest_time: 45,
            }),
            buildSet({
              id: 's-2',
              set_number: 2,
              reps: 5,
              weight: 100,
              rest_time: 90,
            }),
            buildSet({
              id: 's-3',
              set_number: 3,
              reps: 5,
              weight: 100,
              rest_time: 120,
            }),
          ],
        },
      ],
    });
    const screen = renderScreen(preset);

    expect(screen.getByLabelText('Rest 45s-2:00')).toBeTruthy();
    expect(screen.queryByLabelText('Rest 45s')).toBeNull();
    expect(screen.queryByLabelText('Rest 1:30')).toBeNull();
    expect(screen.queryByLabelText('Rest 2:00')).toBeNull();
  });

  it('renders a superset rail on each grouped exercise', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 801,
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          superset_group: 1,
          sets: [buildSet({ id: 's-1' })],
        },
        {
          id: 802,
          exercise_id: 'ex-2',
          exercise_name: 'Bent-over Row',
          image_url: null,
          superset_group: 1,
          sets: [buildSet({ id: 's-2' })],
        },
        {
          id: 803,
          exercise_id: 'ex-3',
          exercise_name: 'Plank',
          image_url: null,
          superset_group: null,
          sets: [buildSet({ id: 's-3' })],
        },
      ],
    } as never);
    const screen = renderScreen(preset);

    expect(screen.getByTestId('superset-rail-801')).toBeTruthy();
    expect(screen.getByTestId('superset-rail-802')).toBeTruthy();
    expect(screen.queryByTestId('superset-rail-803')).toBeNull();
  });

  it('renders a duration-modality exercise with a SEC column of raw seconds', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Plank',
          image_url: null,
          modality: 'duration',
          sets: [
            buildSet({ id: 's-1', set_number: 1, duration: 45 }),
            buildSet({ id: 's-2', set_number: 2, duration: 90 }),
          ],
        },
      ],
    });
    const screen = renderScreen(preset);

    expect(
      within(screen.getByTestId('workout-set-header')).getByText('Sec')
    ).toBeOnTheScreen();
    expect(screen.getByText('45')).toBeTruthy();
    expect(screen.getByText('90')).toBeTruthy();
  });

  it('sends the preset to Garmin only when Garmin is linked', () => {
    const preset = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Bench Press',
          image_url: null,
          sets: [buildSet()],
        },
      ],
    });
    const hidden = renderScreen(preset);
    expect(hidden.queryByTestId('preset-send-to-garmin')).toBeNull();
    hidden.unmount();

    mockGarminLinked = true;
    const screen = renderScreen(preset);
    fireEvent.press(screen.getByTestId('preset-send-to-garmin'));
    expect(mockSendPresetToGarmin).toHaveBeenCalledWith(
      expect.objectContaining({ presetId: '7' })
    );
  });

  describe('duplicating a preset with a linked machine (#3990)', () => {
    const MACHINE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const presetWithMachine = buildPreset({
      exercises: [
        {
          id: 'pe-1',
          exercise_id: 'ex-1',
          exercise_name: 'Chest Press',
          image_url: null,
          machine_id: MACHINE_ID,
          machine: {
            id: MACHINE_ID,
            name: 'Chest press',
            label: 'R04',
            brand: null,
            notes: 'Seat 4',
          },
          sets: [buildSet()],
        },
      ],
    });

    const duplicateAs = async (profileId: string | undefined) => {
      jest.mocked(useProfile).mockReturnValue({
        profile: profileId ? { id: profileId } : undefined,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useProfile>);
      const createPresetAsync = jest
        .fn()
        .mockResolvedValue(buildPreset({ id: 8 }));
      mockUseCreateWorkoutPreset.mockReturnValue({
        createPresetAsync,
        isPending: false,
      });
      const screen = renderScreen(presetWithMachine);
      fireEvent.press(screen.getByLabelText('Duplicate workout preset'));
      await waitFor(() => expect(createPresetAsync).toHaveBeenCalledTimes(1));
      return createPresetAsync.mock.calls[0][0].exercises[0].machine_id;
    };

    afterEach(() => {
      jest.mocked(useProfile).mockReturnValue({
        profile: undefined,
        isLoading: false,
        isError: false,
        refetch: jest.fn(),
      } as unknown as ReturnType<typeof useProfile>);
    });

    it('keeps the machine for the owner', async () => {
      expect(await duplicateAs('user-1')).toBe(MACHINE_ID);
    });

    it("leaves out someone else's machine", async () => {
      expect(await duplicateAs('someone-else')).toBeNull();
    });

    it('keeps the machine while the profile is unknown', async () => {
      expect(await duplicateAs(undefined)).toBe(MACHINE_ID);
    });
  });
});
