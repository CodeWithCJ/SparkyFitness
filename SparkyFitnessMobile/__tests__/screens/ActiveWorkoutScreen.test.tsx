import React from 'react';
import { Alert, AppState, Dimensions, Keyboard } from 'react-native';
import { fireEvent, render, act, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useIsFocused } from '@react-navigation/native';
import ActiveWorkoutScreen from '../../src/screens/ActiveWorkoutScreen';
import { KeyboardController } from 'react-native-keyboard-controller';
import { useActiveWorkoutAutosave } from '../../src/hooks/useActiveWorkoutAutosave';
import { useNavigationActionGuard } from '../../src/hooks/useNavigationActionGuard';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import { useLiveWorkoutEnergyStore } from '../../src/stores/liveHeartRateStore';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { SET_ACCESSORY_BAR_HEIGHT } from '../../src/components/SetRowChrome';
import type { ActionSheetItem } from '../../src/components/ActionSheet';
import type { PresetSessionResponse } from '@workspace/shared';
import { getActiveServerConfig } from '../../src/services/storage';
import {
  getWorkoutReorderSource,
  setWorkoutReorderSource,
} from '../../src/services/workoutReorderSource';
import { getWorkout, updateWorkout } from '../../src/services/api/exerciseApi';

// Reading the real feature choices asks for the active server, which the
// preset guard tests count.
jest.mock('../../src/hooks/useGyms', () => ({
  useGyms: () => ({ gyms: [] }),
}));

jest.mock('../../src/hooks/useMobileFeatures', () => ({
  useMobileFeatures: () => ({ isEnabled: () => false }),
}));

jest.mock('../../src/services/storage', () => ({
  getActiveServerConfig: jest.fn(),
}));
const mockGetActiveServerConfig = getActiveServerConfig as jest.MockedFunction<
  typeof getActiveServerConfig
>;

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
const mockUseIsFocused = useIsFocused as jest.MockedFunction<
  typeof useIsFocused
>;

// The saved machines, read for plate-loaded machines an exercise names.
jest.mock('../../src/hooks/useGymMachines', () => ({
  useGymMachines: () => ({ machines: [] }),
}));
jest.mock('../../src/hooks/useExerciseEquipmentLinks', () => ({
  useExerciseEquipmentLinks: () => ({ links: new Map(), isLoading: false }),
  useSetExerciseEquipmentLinkMutation: () => ({
    mutate: jest.fn(),
    isPending: false,
  }),
}));
jest.mock('../../src/hooks/usePreferences', () => ({
  usePreferences: jest.fn(() => ({ preferences: null })),
}));

// Warm-ups read the bar weight; the standard set stands in for the server's.
let mockPlateInventoryLoading = false;
jest.mock('../../src/hooks/usePlateInventory', () => {
  const { presetInventory } = jest.requireActual('@workspace/shared');
  return {
    usePlateInventory: (unit: 'kg' | 'lbs') => ({
      inventory: presetInventory(unit),
      hasSaved: false,
      isLoading: mockPlateInventoryLoading,
      isError: false,
      refetch: jest.fn(),
    }),
  };
});

jest.mock('../../src/hooks/useExerciseImageSource', () => ({
  useExerciseImageSource: jest.fn(() => ({
    getImageSource: jest.fn(() => null),
  })),
}));

// The real hook imports the workout update API and the screen destructures
// { flush } from it — left unmocked it would fire network on blur/finish.
jest.mock('../../src/hooks/useActiveWorkoutAutosave', () => ({
  useActiveWorkoutAutosave: jest.fn(() => ({
    flush: jest.fn(async () => true),
  })),
}));

// #1995 phase 1: the finish flow stamps the lifecycle end with a
// finished_at-only PUT after the final flush; keep it off the network here.
jest.mock('../../src/services/api/exerciseApi', () => ({
  getWorkout: jest.fn(),
  updateWorkout: jest.fn(async () => null),
  deleteWorkout: jest.fn(),
}));
const mockGetWorkout = getWorkout as jest.MockedFunction<typeof getWorkout>;
const mockUpdateWorkout = updateWorkout as jest.MockedFunction<
  typeof updateWorkout
>;

const mockQueueActiveWorkoutForUpload = jest.fn(
  async (_args: { finishedAt: string | null }): Promise<string | null> => null
);
jest.mock('../../src/offline/workoutHandOver', () => ({
  queueActiveWorkoutForUpload: (args: { finishedAt: string | null }) =>
    mockQueueActiveWorkoutForUpload(args),
}));

jest.mock('../../src/hooks/useSelectedExercise', () => ({
  useSelectedExercise: jest.fn(),
}));

jest.mock('../../src/hooks/useLiveCoachingSignals', () => ({
  useLiveCoachingSignals: jest.fn(),
}));

jest.mock('../../src/hooks/useNavigationActionGuard', () => ({
  useNavigationActionGuard: jest.fn(() => ({
    runNavigationAction: jest.fn((action: () => void) => action()),
  })),
}));

// The stub is not memoized, so it renders with every render of the screen:
// its count is the screen's render count, and the props it last received show
// whether the real (memoized) header would have re-rendered.
let mockHeaderRenders = 0;
let mockHeaderProps: Record<string, unknown> = {};
jest.mock('../../src/components/ActiveWorkoutHeader', () => {
  const React = require('react');
  const { View } = require('react-native');
  const actual = jest.requireActual('../../src/components/ActiveWorkoutHeader');
  return {
    __esModule: true,
    buildExerciseProgress: actual.buildExerciseProgress,
    default: (props: Record<string, unknown>) => {
      mockHeaderRenders += 1;
      mockHeaderProps = props;
      return <View testID="header" />;
    },
  };
});

/** Ends the workout from the header menu, where it is while sets are left. */
function pressEndWorkout() {
  act(() => (mockHeaderProps.onEndWorkout as () => void)());
}

// Accessory handles the card mock registers when a test focuses a set's RPE
// cell, keyed by set id, so tests can assert bar-action dispatch.
const mockAccessoryHandles: Record<
  string,
  { log: jest.Mock; focusField: jest.Mock; advance: jest.Mock }
> = {};

// The focus view's own behaviour is covered in its component test; here it
// only has to show up with the screen's handlers.
const mockFocusScrollToEnd = jest.fn();
const mockFocusScrollTo = jest.fn();
jest.mock('../../src/components/ActiveWorkoutFocusView', () => {
  const React = require('react');
  const { TableCellInput } = require('../../src/components/FocusSetCells');
  const { View, Pressable, Text } = require('react-native');
  const MockFocusView = ({
    activeExerciseId,
    children,
    session,
    onRegisterAccessoryHandle,
    onPressOverflow,
    onActivateRpe,
    verifiedSourcePresetId,
    topSlot,
    guidedCard,
    onPressMetricHeader,
    onPressSetType,
    onToggleSetDetail,
    onActivateSet,
    onCompleteSet,
    onUncomplete,
    onDismissKeyboard,
    showRequest,
    scrollRef,
    expandedSetKey,
    noteEditorEntryId,
    nowBanner,
  }: any) => {
    // The real view owns the scroll view the screen's ref points at.
    React.useImperativeHandle(scrollRef, () => ({
      scrollTo: mockFocusScrollTo,
      scrollToEnd: mockFocusScrollToEnd,
    }));
    return (
      <View
        testID="focus-view"
        accessibilityLabel={`active:${String(activeExerciseId)}`}
      >
        <Text testID="focus-show">{`show:${showRequest?.seq ?? 0}:${String(showRequest?.id)}`}</Text>
        <Pressable testID="focus-page-change" onPress={onDismissKeyboard} />
        <Text testID="focus-state">{`note:${String(noteEditorEntryId)} detail:${String(expandedSetKey)}`}</Text>
        <Pressable
          testID="focus-overflow"
          onPress={() => onPressOverflow('ex-a')}
        />
        <Pressable
          testID="focus-metric"
          onPress={() =>
            onPressMetricHeader({ x: 10, y: 10, width: 40, height: 20 }, false)
          }
        />
        <Pressable
          testID="focus-set-type"
          onPress={() =>
            onPressSetType('102', { x: 10, y: 10, width: 40, height: 20 })
          }
        />
        <Pressable
          testID="focus-detail"
          onPress={() => onToggleSetDetail('102')}
        />
        <Pressable
          testID="focus-weight-field"
          onPress={() => onActivateSet('102', 'weight')}
        />
        <TableCellInput
          accessibilityLabel="Set weight"
          value="15"
          keypad={{ mode: 'decimal', hasDraft: false, adjust: () => '15' }}
          onChangeText={jest.fn()}
          onFocus={() => onActivateSet('102', 'weight')}
        />
        {topSlot}
        {guidedCard}
        {/* Stands in for each exercise's page: overflow button and the set cells. */}
        {session.exercises.map((e: any) => (
          <View
            key={e.id}
            testID={`card-${e.id}`}
            accessibilityLabel={`sourcePresetId:${String(verifiedSourcePresetId)}`}
          >
            <Pressable
              testID={`card-${e.id}-overflow`}
              onPress={() => onPressOverflow?.(e.id)}
            />
            {e.sets.map((set: any) => {
              const key = String(set.id);
              const registerHandle = () => {
                const handle = {
                  log: jest.fn(),
                  focusField: jest.fn(),
                  advance: jest.fn(),
                };
                mockAccessoryHandles[key] = handle;
                onRegisterAccessoryHandle?.(key, handle);
              };
              return (
                <React.Fragment key={key}>
                  {(['weight', 'reps', 'duration', 'distance'] as const).map(
                    (field) => (
                      <Pressable
                        key={field}
                        testID={`focus-${field}-${key}`}
                        onPress={() => {
                          registerHandle();
                          onActivateSet?.(key, field);
                        }}
                      />
                    )
                  )}
                  {/* A superset page editor: reports its inputs (no RPE). */}
                  <Pressable
                    testID={`focus-superset-reps-${key}`}
                    onPress={() => {
                      registerHandle();
                      onActivateSet?.(key, 'reps', {
                        fields: ['weight', 'reps'],
                      });
                    }}
                  />
                  {(['weight', 'duration'] as const).map((field) => (
                    <Pressable
                      key={field}
                      testID={`focus-hold-${field}-${key}`}
                      onPress={() => {
                        registerHandle();
                        onActivateSet?.(key, field, {
                          fields: ['weight', 'duration'],
                        });
                      }}
                    />
                  ))}
                  <Pressable
                    testID={`focus-rpe-${key}`}
                    onPress={() => {
                      registerHandle();
                      onActivateRpe?.(key);
                    }}
                  />
                </React.Fragment>
              );
            })}
          </View>
        ))}
        {/* Mounts a set's row, as the real view does for the shown exercise. */}
        {session.exercises.flatMap((e: any) =>
          e.sets.map((set: any) => (
            <Pressable
              key={set.id}
              testID={`focus-mount-${set.id}`}
              onPress={() =>
                onRegisterAccessoryHandle?.(String(set.id), {
                  log: jest.fn(),
                  focusField: jest.fn(),
                  advance: jest.fn(),
                })
              }
            />
          ))
        )}
        <Pressable
          testID="focus-unmount-102"
          onPress={() => onRegisterAccessoryHandle?.('102', null)}
        />
        <Pressable
          testID="focus-complete-last"
          onPress={() => onCompleteSet('301')}
        />
        <Pressable
          testID="focus-uncomplete-102"
          onPress={() => onUncomplete('102')}
        />
        <Pressable
          testID="focus-complete-102"
          onPress={() => onCompleteSet('102')}
        />
        {nowBanner != null && (
          <View testID="focus-now-banner">
            <Text>{`${nowBanner.exerciseName}|${nowBanner.setNumber}/${nowBanner.setCount}|${nowBanner.load}`}</Text>
          </View>
        )}
        {children}
      </View>
    );
  };
  return { __esModule: true, default: MockFocusView };
});

jest.mock('../../src/components/ActiveWorkoutIntervalHud', () => {
  const { View } = require('react-native');
  return { __esModule: true, default: () => <View testID="interval-hud" /> };
});

jest.mock('../../src/components/ActiveWorkoutGuidedCard', () => {
  const { View, Pressable } = require('react-native');
  return {
    __esModule: true,
    default: ({ onCompleteSet }: { onCompleteSet: (id: string) => void }) => (
      <View testID="guided-card">
        <Pressable
          testID="guided-card-complete"
          onPress={() => onCompleteSet('102')}
        />
      </View>
    ),
  };
});

jest.mock('../../src/components/PlateCalculatorSheet', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: (props: {
      targetWeight: number | null;
      onUseWeight?: (weight: number) => void;
    }) => (
      <Text
        testID="plate-sheet"
        onPress={() => props.onUseWeight?.(85)}
      >{`plates:${props.targetWeight}`}</Text>
    ),
  };
});

jest.mock('../../src/components/RestPeriodSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((_props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: jest.fn(),
        dismiss: jest.fn(),
      }));
      return null;
    }),
  };
});

// The per-set rest drawer: only its present call is asserted.
const mockSetRestSheetPresent = jest.fn();
jest.mock('../../src/components/ExerciseSetRestSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((_props: any, ref: any) => {
      React.useImperativeHandle(ref, () => ({
        present: mockSetRestSheetPresent,
        dismiss: jest.fn(),
      }));
      return null;
    }),
  };
});

// The post-set effort sheet and PR card have component tests; here only when
// the screen shows them and what Save writes.
const mockEffortSheet: { props: any } = { props: null };
jest.mock('../../src/components/FocusEffortSheet', () => ({
  __esModule: true,
  effortStartValue: (metric: string) => (metric === 'rir' ? 2 : 8),
  default: (props: any) => {
    mockEffortSheet.props = props;
    return null;
  },
}));
const mockPrCard: { props: any } = { props: null };
jest.mock('../../src/components/FocusPrCard', () => ({
  __esModule: true,
  default: (props: any) => {
    mockPrCard.props = props;
    return null;
  },
}));

// The Exercises sheet has its own component test; here only its wiring.
const mockExercisesSheet: { props: any } = { props: null };
jest.mock('../../src/components/FocusExercisesSheet', () => ({
  __esModule: true,
  default: (props: any) => {
    mockExercisesSheet.props = props;
    return null;
  },
}));

// Captures the custom-duration sheet's props and present args so tests can
// assert the long-workout adjust wiring and drive onSave directly.
const mockDurationSheet: {
  present: jest.Mock;
  dismiss: jest.Mock;
  props: { onSave: (minutes: number) => void } | null;
} = { present: jest.fn(), dismiss: jest.fn(), props: null };

jest.mock('../../src/components/WorkoutDurationSheet', () => {
  const React = require('react');
  return {
    __esModule: true,
    default: React.forwardRef((props: any, ref: any) => {
      React.useEffect(() => {
        mockDurationSheet.props = props;
      });
      React.useImperativeHandle(ref, () => ({
        present: mockDurationSheet.present,
        dismiss: mockDurationSheet.dismiss,
      }));
      return null;
    }),
  };
});

// Captures the sheet's props each render and exposes present/dismiss spies,
// so tests can assert the imperative wiring and drive owner callbacks
// (onBack/onDismiss) directly. The present-lifecycle behavior itself is
// regression-tested in ActionSheet.test.tsx.
const mockSheet: {
  present: jest.Mock;
  dismiss: jest.Mock;
  props: {
    title: string;
    items: ActionSheetItem[];
    onBack?: () => void;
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

function makeSet(id: number, overrides?: Record<string, unknown>) {
  return {
    id,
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

function makeExercise(
  id: string,
  name: string,
  sets: ReturnType<typeof makeSet>[]
) {
  return {
    id,
    exercise_id: `x-${id}`,
    duration_minutes: 20,
    calories_burned: 150,
    entry_date: '2026-07-01',
    notes: null,
    distance: null,
    avg_heart_rate: null,
    source: null,
    superset_group: null,
    exercise_snapshot: {
      id: `x-${id}`,
      name,
      category: 'Strength',
      images: [],
      calories_per_hour: 400,
    },
    activity_details: [],
    sets,
  } as any;
}

function makeSession(): PresetSessionResponse {
  return {
    type: 'preset',
    id: 'session-1',
    entry_date: '2026-07-01',
    workout_preset_id: null,
    name: 'Push Day',
    description: null,
    notes: null,
    source: 'sparky',
    revision: 1,
    total_duration_minutes: 60,
    activity_details: [],
    exercises: [
      // Exercise A carries a server-completed set so the Clear conditional
      // is on for A only.
      makeExercise('ex-a', 'Bench Press', [
        makeSet(101, { completed_at: '2026-07-01T10:00:00.000Z' }),
        makeSet(102, { set_number: 2 }),
      ]),
      makeExercise('ex-b', 'Squat', [makeSet(201)]),
      makeExercise('ex-c', 'Deadlift', [makeSet(301)]),
    ],
  };
}

// Real navigation stops reporting the screen focused once it has navigated
// away, which is how the screen tells its own Finish/Discard apart from a
// workout cleared elsewhere (e.g. ended on the watch).
let screenFocused = true;
beforeEach(() => {
  useLiveWorkoutEnergyStore.getState().reset();
  screenFocused = true;
});
const navigation = {
  goBack: jest.fn(() => {
    screenFocused = false;
  }),
  navigate: jest.fn(),
  push: jest.fn(),
  replace: jest.fn(() => {
    screenFocused = false;
  }),
  isFocused: jest.fn(() => screenFocused),
  canGoBack: jest.fn(() => true),
  addListener: jest.fn(() => jest.fn()),
} as any;
const route = {
  key: 'ActiveWorkout-1',
  name: 'ActiveWorkout',
  params: undefined,
} as any;

const insets = { top: 0, bottom: 0, left: 0, right: 0 };
const frame = { x: 0, y: 0, width: 390, height: 844 };

function renderScreen() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <SafeAreaProvider initialMetrics={{ insets, frame }}>
      <QueryClientProvider client={queryClient}>
        <ActiveWorkoutScreen navigation={navigation} route={route} />
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

function sheetItemKeys(): string[] {
  return (mockSheet.props?.items ?? []).map((item) => item.key);
}

function pressSheetItem(key: string) {
  const item = mockSheet.props?.items.find((i) => i.key === key);
  expect(item).toBeDefined();
  act(() => item!.onPress());
}

describe('ActiveWorkoutScreen overflow menu wiring', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // The rest bar's own countdown would otherwise tick outside act().
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    mockSheet.props = null;
    useActiveWorkoutStore.getState().startWorkout(makeSession());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('presents the sheet titled with the exercise name and the expected items', () => {
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-a-overflow'));

    expect(mockSheet.present).toHaveBeenCalledTimes(1);
    expect(mockSheet.props?.title).toBe('Bench Press');
    expect(mockSheet.props?.onBack).toBeUndefined();
    expect(sheetItemKeys()).toEqual([
      'view',
      'notes',
      'rest',
      'do-now',
      'superset-with',
      'warmups',
      'replace',
      'clear',
      'remove',
    ]);
    const remove = mockSheet.props?.items.find((i) => i.key === 'remove');
    expect(remove?.destructive).toBe(true);
    // Menu item must show the full action "Remove exercise", not the short
    // destructive alert button text "Remove".
    expect(remove?.label).toBe('Remove exercise');
  });

  it('opens a fresh reorder screen on the live session, not a form source left in the stack', () => {
    // A reorder screen opened from a workout form leaves its list here; the
    // active workout must not reuse it.
    setWorkoutReorderSource({ exercises: [], onMove: jest.fn() });
    renderScreen();

    act(() => (mockHeaderProps.onReorder as () => void)());

    expect(getWorkoutReorderSource()).toBeNull();
    expect(navigation.push).toHaveBeenCalledWith('WorkoutReorder');
    expect(navigation.navigate).not.toHaveBeenCalledWith('WorkoutReorder');
  });

  it('lists the upcoming exercises to do now, and does the picked one first', () => {
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-a-overflow'));
    pressSheetItem('do-now');

    expect(mockSheet.props?.title).toBe('Swap Bench Press');
    expect(sheetItemKeys()).toEqual(['ex-b', 'ex-c', 'replace']);

    pressSheetItem('ex-b');
    const state = useActiveWorkoutStore.getState();
    expect(state.session!.exercises.map((e) => e.id)).toEqual([
      'ex-b',
      'ex-a',
      'ex-c',
    ]);
    expect(
      state.session!.exercises[0].sets.some(
        (set) => String(set.id) === state.activeSetId
      )
    ).toBe(true);
  });

  it('offers Do now only on the exercise the cursor is on', () => {
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-b-overflow'));

    expect(sheetItemKeys()).not.toContain('do-now');
  });

  it('uses short "Remove" for the destructive alert button, not "Remove exercise"', () => {
    // The alert destructive button must use common.remove ("Remove") not
    // workout.removeExercise ("Remove exercise") — they are different UX contexts.
    const { Alert } = require('react-native');
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('card-ex-a-overflow'));
    const removeItem = mockSheet.props?.items.find((i) => i.key === 'remove');
    expect(removeItem?.label).toBe('Remove exercise');
    // Press the remove menu item to trigger the alert
    act(() => removeItem?.onPress?.('ex-a'));
    // The alert's destructive button text should be "Remove" (common.remove),
    // not "Remove exercise" (workout.removeExercise).
    const lastCall = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    const buttons = lastCall?.[2] as { text: string; style?: string }[];
    const destructive = buttons?.find((b) => b.style === 'destructive');
    expect(destructive?.text).toBe('Remove');
    alertSpy.mockRestore();
  });

  it('offers Clear logged sets only for exercises with a completed set', () => {
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-b-overflow'));

    expect(mockSheet.props?.title).toBe('Squat');
    expect(sheetItemKeys()).not.toContain('clear');
  });

  it('offers Clear logged sets and Rest timer for a completed cardio effort form', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    const cardio = makeExercise('ex-d', 'Running', [
      makeSet(401, {
        completed_at: '2026-07-01T10:00:00.000Z',
        reps: null,
        weight: null,
        duration: 1800,
        distance: 5,
      }),
    ]);
    cardio.exercise_snapshot.modality = 'duration_distance';
    session.exercises.push(cardio);
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-d-overflow'));

    expect(mockSheet.props?.title).toBe('Running');
    expect(sheetItemKeys()).toContain('clear');
    expect(sheetItemKeys()).toContain('rest');
  });

  it('adds a warm-up ramp from the first working set, and hides the item once one is logged', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('card-ex-b-overflow'));
    expect(sheetItemKeys()).toContain('warmups');

    pressSheetItem('warmups');

    const sets = useActiveWorkoutStore.getState().session!.exercises[1].sets;
    // 60 kg first working set: 40%, 60% and 80% rounded to 2.5.
    expect(
      sets.filter((s) => s.set_type === 'warmup').map((s) => s.weight)
    ).toEqual([25, 35, 47.5]);
    expect(sets[sets.length - 1]!.set_type).toBe('normal');

    const first = sets[0]!;
    act(() => useActiveWorkoutStore.getState().completeSet(String(first.id)));
    fireEvent.press(getByTestId('card-ex-b-overflow'));
    expect(sheetItemKeys()).not.toContain('warmups');
  });

  it('offers no warm-ups until the plates and bars are read', () => {
    mockPlateInventoryLoading = true;
    try {
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('card-ex-b-overflow'));
      expect(sheetItemKeys()).not.toContain('warmups');
    } finally {
      mockPlateInventoryLoading = false;
    }
  });

  it('offers no warm-ups for a timed exercise or a set without a weight', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    const plank = makeExercise('ex-d', 'Plank', [
      makeSet(401, { reps: null, weight: null, duration: 45 }),
    ]);
    plank.exercise_snapshot.modality = 'duration';
    session.exercises.push(
      plank,
      makeExercise('ex-e', 'Curl', [makeSet(501, { weight: null })])
    );
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-d-overflow'));
    expect(sheetItemKeys()).not.toContain('warmups');
    fireEvent.press(getByTestId('card-ex-e-overflow'));
    expect(sheetItemKeys()).not.toContain('warmups');
  });

  it('hides warm-ups when the working weight cannot build a loadable ramp', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    // 2 kg against the default 2.5 kg plate step rounds to nothing under it.
    session.exercises[1].sets[0].weight = 2;
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('card-ex-b-overflow'));
    expect(sheetItemKeys()).not.toContain('warmups');
  });

  it('swaps to the candidate pick list in place and back', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('card-ex-a-overflow'));

    const pick = mockSheet.props?.items.find((i) => i.key === 'superset-with');
    expect(pick?.dismissOnPress).toBe(false);
    pressSheetItem('superset-with');

    expect(mockSheet.props?.title).toBe('Superset with…');
    expect(sheetItemKeys()).toEqual(['ex-b', 'ex-c']);
    expect(mockSheet.props?.items.map((i) => i.label)).toEqual([
      'Squat',
      'Deadlift',
    ]);
    expect(mockSheet.props?.onBack).toBeDefined();

    act(() => mockSheet.props?.onBack?.());
    expect(mockSheet.props?.title).toBe('Bench Press');
    expect(sheetItemKeys()).toContain('superset-with');
    expect(mockSheet.props?.onBack).toBeUndefined();
  });

  it('groups the picked candidate into a superset', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('card-ex-a-overflow'));
    pressSheetItem('superset-with');

    pressSheetItem('ex-c');

    const exercises = useActiveWorkoutStore.getState().session?.exercises ?? [];
    const a = exercises.find((e) => e.id === 'ex-a');
    const c = exercises.find((e) => e.id === 'ex-c');
    expect(a?.superset_group).not.toBeNull();
    expect(a?.superset_group).toBe(c?.superset_group);
  });

  it('clears menu state on dismiss and presents fresh for the next card', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('card-ex-a-overflow'));
    expect(sheetItemKeys().length).toBeGreaterThan(0);

    act(() => mockSheet.props?.onDismiss?.());
    expect(sheetItemKeys()).toEqual([]);

    fireEvent.press(getByTestId('card-ex-b-overflow'));
    expect(mockSheet.present).toHaveBeenCalledTimes(2);
    expect(mockSheet.props?.title).toBe('Squat');
  });
});

describe('ActiveWorkoutScreen keyboard accessory bar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("offers Next Set on a completed set's last field instead of Log", () => {
    const { getByTestId, getByText, queryByText } = renderScreen();
    // Set 101 is server-completed; RPE is the walk's last field.
    fireEvent.press(getByTestId('focus-rpe-101'));
    expect(queryByText('Log')).toBeNull();
    fireEvent.press(getByText('Next Set'));
    expect(mockAccessoryHandles['101'].advance).toHaveBeenCalledTimes(1);
  });

  it('releases the focused field when larger text switches to the native keyboard', () => {
    const window = Dimensions.get('window');
    const screen = Dimensions.get('screen');
    const size = { ...window, width: 360, height: 800, fontScale: 1 };
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    try {
      act(() => Dimensions.set({ window: size, screen: size }));
      const { getByLabelText, queryByLabelText } = renderScreen();
      const weight = getByLabelText('Set weight');
      fireEvent(weight, 'focus');
      expect(getByLabelText('Backspace')).toBeTruthy();
      dismiss.mockClear();
      act(() =>
        Dimensions.set({ window: { ...size, fontScale: 2 }, screen: size })
      );
      expect(dismiss).toHaveBeenCalled();
      expect(weight.props.showSoftInputOnFocus).not.toBe(false);
      expect(queryByLabelText('Backspace')).toBeNull();
      expect(useActiveWorkoutAutosave).toHaveBeenLastCalledWith({
        editing: false,
      });
    } finally {
      dismiss.mockRestore();
      act(() => Dimensions.set({ window, screen }));
    }
  });

  it('advances from reps to the visible RIR field without logging', () => {
    useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rir');
    const { getByTestId, getByText } = renderScreen();
    fireEvent.press(getByTestId('focus-reps-102'));
    fireEvent.press(getByText('Next'));
    expect(mockAccessoryHandles['102'].focusField).toHaveBeenCalledWith('rpe');
    expect(mockAccessoryHandles['102'].log).not.toHaveBeenCalled();
  });

  it('skips RPE for an editor without it: Next Set on a finished superset row', () => {
    const { getByTestId, getByText, queryByText } = renderScreen();
    fireEvent.press(getByTestId('focus-superset-reps-101'));
    expect(queryByText('Next')).toBeNull();
    fireEvent.press(getByText('Next Set'));
    expect(mockAccessoryHandles['101'].advance).toHaveBeenCalledTimes(1);
  });

  it("walks a reporting editor's own fields: weight to seconds, then Next Set", () => {
    const { getByTestId, getByText, queryByText } = renderScreen();
    fireEvent.press(getByTestId('focus-hold-weight-101'));
    expect(queryByText('Next Set')).toBeNull();
    fireEvent.press(getByText('Next'));
    expect(mockAccessoryHandles['101'].focusField).toHaveBeenCalledWith(
      'duration'
    );
    fireEvent.press(getByTestId('focus-hold-duration-101'));
    expect(queryByText('Next')).toBeNull();
    expect(getByText('Next Set')).toBeTruthy();
  });

  it('offers Log, not Next to RPE, on an unlogged superset set', () => {
    const { getByTestId, getByText, queryByText } = renderScreen();
    fireEvent.press(getByTestId('focus-superset-reps-102'));
    expect(queryByText('Next')).toBeNull();
    fireEvent.press(getByText('Log'));
    expect(mockAccessoryHandles['102'].log).toHaveBeenCalledTimes(1);
  });

  it("keeps Log (and no Next Set) on an uncompleted set's last field", () => {
    const { getByTestId, getByText, queryByText } = renderScreen();
    fireEvent.press(getByTestId('focus-rpe-102'));
    expect(queryByText('Next Set')).toBeNull();
    fireEvent.press(getByText('Log'));
    expect(mockAccessoryHandles['102'].log).toHaveBeenCalledTimes(1);
  });

  it('offers the plate calculator on a barbell weight field and opens it for that set', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    session.exercises[0].exercise_snapshot.equipment = ['barbell'];
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId, getByText, queryByTestId } = renderScreen();

    fireEvent.press(getByTestId('focus-weight-102'));
    expect(queryByTestId('plate-sheet')).toBeNull();
    fireEvent.press(getByText('Calculator'));
    expect(getByTestId('plate-sheet')).toBeTruthy();
  });

  it('writes the weight chosen in the plate calculator to its set and closes it', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    session.exercises[0].exercise_snapshot.equipment = ['barbell'];
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId, getByText, queryByTestId } = renderScreen();

    fireEvent.press(getByTestId('focus-weight-102'));
    fireEvent.press(getByText('Calculator'));
    fireEvent.press(getByTestId('plate-sheet'));
    expect(queryByTestId('plate-sheet')).toBeNull();
    const set = useActiveWorkoutStore
      .getState()
      .session?.exercises[0].sets.find((s) => String(s.id) === '102');
    expect(Number(set?.weight)).toBe(85);
  });

  it('has no plate calculator for other exercises or other fields', () => {
    const { getByTestId, queryByText } = renderScreen();
    fireEvent.press(getByTestId('focus-weight-102'));
    expect(queryByText('Calculator')).toBeNull();
  });

  const startWithCardio = (completed: boolean) => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    const cardio = makeExercise('ex-d', 'Running', [
      makeSet(401, {
        completed_at: completed ? '2026-07-01T10:00:00.000Z' : null,
        reps: null,
        weight: null,
        duration: 1800,
        distance: 5,
      }),
    ]);
    cardio.exercise_snapshot.modality = 'duration_distance';
    session.exercises.push(cardio);
    useActiveWorkoutStore.getState().startWorkout(session);
  };

  it('walks Next from a cardio duration field to distance', () => {
    startWithCardio(false);
    const { getByTestId, getByText } = renderScreen();

    fireEvent.press(getByTestId('focus-duration-401'));
    fireEvent.press(getByText('Next'));

    expect(mockAccessoryHandles['401'].focusField).toHaveBeenCalledWith(
      'distance'
    );
  });

  it('offers Log on an uncompleted cardio distance field, never Next Set', () => {
    startWithCardio(false);
    const { getByTestId, getByText, queryByText } = renderScreen();

    fireEvent.press(getByTestId('focus-distance-401'));

    expect(queryByText('Next')).toBeNull();
    expect(queryByText('Next Set')).toBeNull();
    fireEvent.press(getByText('Log'));
    expect(mockAccessoryHandles['401'].log).toHaveBeenCalledTimes(1);
  });

  it('walks a multi-set cardio row from duration to distance to RPE', () => {
    __resetActiveWorkoutStoreForTests();
    const session = makeSession();
    const cardio = makeExercise('ex-d', 'Running', [
      makeSet(401, { reps: null, weight: null, duration: 600, distance: 1 }),
      makeSet(402, { reps: null, weight: null, duration: 600, distance: 1 }),
    ]);
    cardio.exercise_snapshot.modality = 'duration_distance';
    session.exercises.push(cardio);
    useActiveWorkoutStore.getState().startWorkout(session);
    const { getByTestId, getByText } = renderScreen();

    fireEvent.press(getByTestId('focus-duration-401'));
    fireEvent.press(getByText('Next'));
    expect(mockAccessoryHandles['401'].focusField).toHaveBeenCalledWith(
      'distance'
    );

    fireEvent.press(getByTestId('focus-distance-401'));
    fireEvent.press(getByText('Next'));
    expect(mockAccessoryHandles['401'].focusField).toHaveBeenCalledWith('rpe');
  });

  it('ends a completed cardio bar at Done — no Next Set into a second set', () => {
    startWithCardio(true);
    const { getByTestId, queryByText } = renderScreen();

    fireEvent.press(getByTestId('focus-distance-401'));

    expect(queryByText('Next')).toBeNull();
    expect(queryByText('Next Set')).toBeNull();
    expect(queryByText('Log')).toBeNull();
  });

  it('keeps the bar mounted, parked behind the keyboard, with nothing on it until a set is focused', () => {
    const { getByTestId } = renderScreen();
    const hidden = { includeHiddenElements: true };
    const sticky = () => getByTestId('set-accessory-sticky', hidden);

    expect(sticky().props.offset).toEqual({
      closed: SET_ACCESSORY_BAR_HEIGHT,
      opened: 0,
    });
    expect(within(sticky()).queryByText('Done', hidden)).toBeNull();

    fireEvent.press(getByTestId('focus-rpe-102'));
    expect(within(sticky()).queryByText('Done')).toBeTruthy();
  });

  it('carries the compact rest row while a rest runs; its ±15 s adjust the rest', () => {
    act(() => {
      useActiveWorkoutStore.getState().completeSet('102');
    });
    expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
    const { getByTestId } = renderScreen();

    fireEvent.press(getByTestId('focus-rpe-201'));
    // The docked bar has the same controls behind the keyboard; these are
    // the keyboard bar's own.
    const bar = within(getByTestId('set-accessory-bar'));
    expect(bar.getByTestId('compact-rest-row')).toBeTruthy();

    const endsAt = useActiveWorkoutStore.getState().rest.endsAt!;
    fireEvent.press(bar.getByLabelText('Extend rest by 15 seconds'));
    expect(useActiveWorkoutStore.getState().rest.endsAt).toBe(endsAt + 15_000);
    fireEvent.press(bar.getByLabelText('Shorten rest by 15 seconds'));
    expect(useActiveWorkoutStore.getState().rest.endsAt).toBe(endsAt);
  });

  it('leaves the rest row out of the bar on a short screen, so the set being edited stays in view', () => {
    const windowSize = jest.spyOn(Dimensions, 'get').mockReturnValue({
      width: 360,
      height: 640,
      scale: 2,
      fontScale: 1,
    });
    try {
      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      const { getByTestId } = renderScreen();

      fireEvent.press(getByTestId('focus-rpe-201'));
      const bar = within(getByTestId('set-accessory-bar'));
      expect(bar.queryByTestId('compact-rest-row')).toBeNull();
      expect(bar.getByText('Done')).toBeTruthy();
    } finally {
      windowSize.mockRestore();
    }
  });

  it('leaves the rest row out of the bar while no rest runs', () => {
    const { getByTestId } = renderScreen();
    fireEvent.press(getByTestId('focus-rpe-102'));
    expect(
      within(getByTestId('set-accessory-bar')).queryByTestId('compact-rest-row')
    ).toBeNull();
  });

  describe('rest expiry auto-focus', () => {
    // The RN preset mocks currentState as a function; the screen only acts
    // on an expiry while the app is in the foreground.
    let currentStateDescriptor: PropertyDescriptor | undefined;

    beforeEach(() => {
      currentStateDescriptor = Object.getOwnPropertyDescriptor(
        AppState,
        'currentState'
      );
      Object.defineProperty(AppState, 'currentState', {
        get: () => 'active',
        configurable: true,
      });
    });

    afterEach(() => {
      if (currentStateDescriptor != null) {
        Object.defineProperty(AppState, 'currentState', currentStateDescriptor);
      }
    });

    const expireRest = () =>
      act(() => {
        useActiveWorkoutStore.setState({ restExpiredAt: Date.now() });
      });

    describe('on the focus page', () => {
      it('leaves focus alone when the on-deck set is not mounted', () => {
        const { getByTestId } = renderScreen();
        const bar = () =>
          within(
            getByTestId('set-accessory-sticky', {
              includeHiddenElements: true,
            })
          );

        expireRest();

        expect(bar().queryByText('Next')).toBeNull();
        expect(bar().queryByText('Log')).toBeNull();
      });

      it('activates the on-deck set when its row is mounted', () => {
        const { getByTestId } = renderScreen();
        const bar = () =>
          within(
            getByTestId('set-accessory-sticky', {
              includeHiddenElements: true,
            })
          );
        fireEvent.press(getByTestId('focus-mount-102'));

        expireRest();

        expect(bar().queryByText('Next')).toBeTruthy();
        expect(bar().queryByText('Log')).toBeTruthy();
      });

      it('leaves a mounted on-deck set alone when the setting is off (#3581)', () => {
        useAppPreferencesStore.getState().setFocusNextSetOnRestEnd(false);
        const { getByTestId } = renderScreen();
        const bar = () =>
          within(
            getByTestId('set-accessory-sticky', {
              includeHiddenElements: true,
            })
          );
        fireEvent.press(getByTestId('focus-mount-102'));

        expireRest();

        expect(bar().queryByText('Next')).toBeNull();
        expect(bar().queryByText('Log')).toBeNull();
      });
    });

    it('does not move the keyboard off a set the lifter is editing', () => {
      const { getByTestId, getByText, queryByText } = renderScreen();
      // RPE is the walk's last field: the bar offers Log only.
      fireEvent.press(getByTestId('focus-rpe-102'));
      expect(queryByText('Next')).toBeNull();

      expireRest();

      // Still on RPE: a jump to the weight cell would offer Next.
      expect(queryByText('Next')).toBeNull();
      fireEvent.press(getByText('Log'));
      expect(mockAccessoryHandles['102'].log).toHaveBeenCalledTimes(1);
    });

    it('does not move the keyboard off a cell tapped in the same tick', () => {
      const { getByTestId, getByText, queryByText } = renderScreen();

      // The outer act holds the tap's commit and effects back, so the expiry
      // lands before the screen has rendered the focus.
      act(() => {
        fireEvent.press(getByTestId('focus-rpe-102'));
        useActiveWorkoutStore.setState({ restExpiredAt: Date.now() });
      });

      expect(queryByText('Next')).toBeNull();
      fireEvent.press(getByText('Log'));
      expect(mockAccessoryHandles['102'].log).toHaveBeenCalledTimes(1);
    });
  });
});

describe('ActiveWorkoutScreen render cost', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
    // The real hooks return stable callbacks; the default stubs mint new
    // ones per render, which would churn every callback built on them.
    (useActiveWorkoutAutosave as jest.Mock).mockReturnValue({
      flush: jest.fn(async () => true),
    });
    (useNavigationActionGuard as jest.Mock).mockReturnValue({
      runNavigationAction: jest.fn((action: () => void) => action()),
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    (useActiveWorkoutAutosave as jest.Mock).mockImplementation(() => ({
      flush: jest.fn(async () => true),
    }));
    (useNavigationActionGuard as jest.Mock).mockImplementation(() => ({
      runNavigationAction: jest.fn((action: () => void) => action()),
    }));
  });

  async function renderSettled() {
    const utils = renderScreen();
    await act(async () => {});
    mockHeaderRenders = 0;
    return utils;
  }

  it('does not re-render the screen while its clocks tick', async () => {
    await renderSettled();

    act(() => {
      jest.advanceTimersByTime(5_000);
    });

    expect(mockHeaderRenders).toBe(0);
  });

  it('counts a running rest down inside the rest card without re-rendering the screen', async () => {
    const { getByTestId } = await renderSettled();
    fireEvent.press(getByTestId('focus-complete-102'));
    const restBar = () => within(getByTestId('focus-rest-card'));
    expect(restBar().getByText('1:30')).toBeTruthy();
    mockHeaderRenders = 0;

    act(() => {
      jest.advanceTimersByTime(2_000);
    });

    expect(restBar().getByText('1:28')).toBeTruthy();
    expect(mockHeaderRenders).toBe(0);
  });

  it("ticks the keyboard bar's rest row on the shared clock, without re-rendering the screen", async () => {
    const { getByTestId } = await renderSettled();
    fireEvent.press(getByTestId('focus-complete-102'));
    // The rest card hides behind the keyboard, whose bar carries the row.
    fireEvent.press(getByTestId('focus-rpe-201'));
    const keyboardBar = () => within(getByTestId('set-accessory-bar'));
    expect(keyboardBar().getByText('1:30')).toBeTruthy();
    mockHeaderRenders = 0;

    for (const shown of ['1:29', '1:28']) {
      act(() => {
        jest.advanceTimersByTime(1_000);
      });
      expect(keyboardBar().getByText(shown)).toBeTruthy();
    }
    expect(mockHeaderRenders).toBe(0);
  });

  it('tells the autosave a set is being edited while a cell holds focus', async () => {
    const { getByTestId } = await renderSettled();
    expect(useActiveWorkoutAutosave).toHaveBeenLastCalledWith({
      editing: false,
    });

    fireEvent.press(getByTestId('focus-rpe-102'));
    expect(useActiveWorkoutAutosave).toHaveBeenLastCalledWith({
      editing: true,
    });

    // Logging a set ends the edit.
    fireEvent.press(getByTestId('focus-complete-102'));
    expect(useActiveWorkoutAutosave).toHaveBeenLastCalledWith({
      editing: false,
    });
  });

  it("hands the header the watch's live calories, and none without them", async () => {
    const { unmount } = await renderSettled();
    expect(
      (mockHeaderProps.focusBar as { caloriesKcal?: number | null })
        .caloriesKcal ?? null
    ).toBeNull();
    unmount();

    const { sessionId, startedAt } = useActiveWorkoutStore.getState();
    useLiveWorkoutEnergyStore
      .getState()
      .add(sessionId as string, startedAt as number, 42);
    await renderSettled();
    expect(
      (mockHeaderProps.focusBar as { caloriesKcal?: number | null })
        .caloriesKcal
    ).toBe(42);
    useLiveWorkoutEnergyStore.getState().reset();
  });

  it('hands the header the same props when only the focused cell moves', async () => {
    const { getByTestId } = await renderSettled();
    const before = mockHeaderProps;

    fireEvent.press(getByTestId('focus-rpe-102'));

    expect(mockHeaderRenders).toBeGreaterThan(0);
    const changed = Object.keys(before).filter(
      (key) => mockHeaderProps[key] !== before[key]
    );
    expect(changed).toEqual([]);
  });
});

describe('ActiveWorkoutScreen finish flow with a failing flush', () => {
  let alertSpy: jest.SpyInstance;

  function lastAlertButton(label: string): { onPress?: () => void } {
    const call = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    const button = (call?.[2] ?? []).find(
      (b: { text?: string }) => b.text === label
    );
    expect(button).toBeDefined();
    return button;
  }

  function lastAlertTitle(): string | undefined {
    return alertSpy.mock.calls[alertSpy.mock.calls.length - 1]?.[0];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
    (useActiveWorkoutAutosave as jest.Mock).mockReturnValue({
      flush: jest.fn(async () => false),
    });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  async function endWorkoutIntoFailedSaveAlert() {
    pressEndWorkout();
    expect(lastAlertTitle()).toBe('End workout?');
    await act(async () => {
      lastAlertButton('End Workout').onPress?.();
    });
    expect(lastAlertTitle()).toBe('Could not save your workout');
  }

  it('asks for a second confirmation before discarding unsaved changes', async () => {
    renderScreen();
    await endWorkoutIntoFailedSaveAlert();

    act(() => lastAlertButton('Discard changes').onPress?.());

    // The mis-tap-prone button must not clear anything on its own.
    expect(lastAlertTitle()).toBe('Discard unsaved changes?');
    expect(useActiveWorkoutStore.getState().session).not.toBeNull();
    expect(navigation.goBack).not.toHaveBeenCalled();

    act(() => lastAlertButton('Discard').onPress?.());
    expect(useActiveWorkoutStore.getState().session).toBeNull();
    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('keeps the workout on this phone for the upload queue when chosen (#4070)', async () => {
    renderScreen();
    await endWorkoutIntoFailedSaveAlert();
    mockQueueActiveWorkoutForUpload.mockResolvedValueOnce('row-1');

    await act(async () => {
      lastAlertButton('Keep on this phone').onPress?.();
    });

    expect(mockQueueActiveWorkoutForUpload).toHaveBeenLastCalledWith({
      finishedAt: expect.any(String),
    });
    expect(useActiveWorkoutStore.getState().session).toBeNull();
  });

  it('keeps the workout when the second confirmation is cancelled', async () => {
    renderScreen();
    await endWorkoutIntoFailedSaveAlert();

    act(() => lastAlertButton('Discard changes').onPress?.());
    const cancel = lastAlertButton('Cancel');
    act(() => cancel.onPress?.());

    expect(useActiveWorkoutStore.getState().session).not.toBeNull();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });
});

describe('ActiveWorkoutScreen finish success celebration', () => {
  let alertSpy: jest.SpyInstance;

  function lastAlertButton(label: string): { onPress?: () => void } {
    const call = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    const button = (call?.[2] ?? []).find(
      (b: { text?: string }) => b.text === label
    );
    expect(button).toBeDefined();
    return button;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    (useActiveWorkoutAutosave as jest.Mock).mockReturnValue({
      flush: jest.fn(async () => true),
    });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    mockGetActiveServerConfig.mockReset();
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  async function endWorkout() {
    pressEndWorkout();
    await act(async () => {
      lastAlertButton('End Workout').onPress?.();
    });
  }

  it('fetches the server revision before the finish stamp when a restored session lacks one', async () => {
    mockGetWorkout.mockResolvedValue({ ...makeSession(), revision: 3 });
    useActiveWorkoutStore.getState().startWorkout({
      ...makeSession(),
      revision: null,
    } as any);
    act(() => useActiveWorkoutStore.getState().completeSet('102'));
    renderScreen();

    await endWorkout();

    expect(mockGetWorkout).toHaveBeenCalledWith('session-1');
    expect(mockUpdateWorkout).toHaveBeenCalledTimes(1);
    expect(mockUpdateWorkout.mock.calls[0][1].revision).toBe(3);
    expect(navigation.replace).toHaveBeenCalledTimes(1);
  });

  it('replaces to WorkoutComplete with a snapshot taken before clearing the store', async () => {
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'config-1',
      url: 'https://example.com',
      apiKey: 'key',
    });
    const finishedAt = Date.parse('2026-07-01T10:00:00Z');
    jest.setSystemTime(finishedAt);
    mockUpdateWorkout.mockImplementationOnce(async () => {
      jest.setSystemTime(finishedAt + 5000);
      return makeSession();
    });
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      createdByLiveStart: true,
      plannedSetValues: [[{ weight: 80, reps: 5, duration: null }]],
      sourcePresetId: 42,
      sourceServerConfigId: 'config-1',
    });
    act(() => useActiveWorkoutStore.getState().completeSet('102'));
    renderScreen();

    await endWorkout();

    expect(navigation.replace).toHaveBeenCalledTimes(1);
    const [routeName, params] = navigation.replace.mock.calls[0];
    expect(routeName).toBe('WorkoutComplete');
    expect(params.session.id).toBe('session-1');
    // Both the live completion and the server-seeded one ride the snapshot.
    expect(params.completedSetIds['102']).toBeTruthy();
    expect(params.completedSetIds['101']).toBeTruthy();
    expect(params.prSetIds).toEqual({});
    expect(params.finishedAt).toBe(finishedAt);
    // The update-preset prompt inputs ride the same pre-clear snapshot.
    expect(params.sourcePresetId).toBe(42);
    expect(params.sourceServerConfigId).toBe('config-1');
    expect(params.plannedSetValues).toEqual({
      '101': { weight: 80, reps: 5, duration: null },
    });
    expect(useActiveWorkoutStore.getState().session).toBeNull();
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('skips the celebration and exits as before when no sets were completed', async () => {
    const session = makeSession();
    session.exercises[0].sets[0].completed_at = null;
    useActiveWorkoutStore.getState().startWorkout(session);
    renderScreen();

    await endWorkout();

    expect(navigation.replace).not.toHaveBeenCalled();
    expect(navigation.goBack).toHaveBeenCalled();
    expect(useActiveWorkoutStore.getState().session).toBeNull();
  });
});

describe('ActiveWorkoutScreen long-workout duration adjust', () => {
  const MIN = 60_000;
  let alertSpy: jest.SpyInstance;
  let startedAtAtFlush: number | null | undefined;

  function lastAlertButton(label: string): { onPress?: () => void } {
    const call = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    const button = (call?.[2] ?? []).find(
      (b: { text?: string }) => b.text === label
    );
    expect(button).toBeDefined();
    return button;
  }

  function lastAlertTitle(): string | undefined {
    return alertSpy.mock.calls[alertSpy.mock.calls.length - 1]?.[0];
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
    startedAtAtFlush = undefined;
    (useActiveWorkoutAutosave as jest.Mock).mockReturnValue({
      // Snapshots startedAt at flush time — the finish flow clears the store
      // right after, so this is the value the duration payload was built from.
      flush: jest.fn(async () => {
        startedAtAtFlush = useActiveWorkoutStore.getState().startedAt;
        return true;
      }),
    });
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  /** Complete '102' 5 min in, then '201' 12 h later: active 5 min, span 12h 5m. */
  function completeSetsAroundLongBreak(): {
    start: number;
    lastCompletedAt: number;
  } {
    const start = useActiveWorkoutStore.getState().startedAt!;
    const lastCompletedAt = start + 725 * MIN;
    act(() => {
      jest.setSystemTime(start + 5 * MIN);
      useActiveWorkoutStore.getState().completeSet('102');
      jest.setSystemTime(lastCompletedAt);
      useActiveWorkoutStore.getState().completeSet('201');
    });
    return { start, lastCompletedAt };
  }

  async function endWorkout() {
    pressEndWorkout();
    expect(lastAlertTitle()).toBe('End workout?');
    await act(async () => {
      lastAlertButton('End Workout').onPress?.();
    });
  }

  it('finishes directly when the workout has no long gap', async () => {
    const start = useActiveWorkoutStore.getState().startedAt!;
    act(() => {
      jest.setSystemTime(start + 2 * MIN);
      useActiveWorkoutStore.getState().completeSet('102');
      jest.setSystemTime(start + 4 * MIN);
      useActiveWorkoutStore.getState().completeSet('201');
    });
    renderScreen();

    await endWorkout();

    expect(lastAlertTitle()).toBe('End workout?');
    expect(startedAtAtFlush).toBe(start);
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.objectContaining({ finishedAt: expect.any(Number) })
    );
  });

  it('offers the gap-clamped active time and rebases on accept', async () => {
    const { lastCompletedAt } = completeSetsAroundLongBreak();
    renderScreen();

    await endWorkout();
    expect(lastAlertTitle()).toBe('Adjust workout duration?');

    await act(async () => {
      lastAlertButton('Log 5 min').onPress?.();
    });

    expect(startedAtAtFlush).toBe(lastCompletedAt - 5 * MIN);
    expect(useActiveWorkoutStore.getState().session).toBeNull();
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.anything()
    );
  });

  it('keeps the full span when the user declines', async () => {
    const { start } = completeSetsAroundLongBreak();
    renderScreen();

    await endWorkout();

    await act(async () => {
      lastAlertButton('Keep 12h 5m').onPress?.();
    });

    expect(startedAtAtFlush).toBe(start);
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.anything()
    );
  });

  it('opens the custom sheet capped at the span and finishes with the picked value', async () => {
    const { lastCompletedAt } = completeSetsAroundLongBreak();
    renderScreen();

    await endWorkout();

    act(() => {
      lastAlertButton('Custom…').onPress?.();
    });
    expect(mockDurationSheet.present).toHaveBeenCalledWith(5, 725);

    await act(async () => {
      mockDurationSheet.props?.onSave(20);
    });

    expect(startedAtAtFlush).toBe(lastCompletedAt - 20 * MIN);
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.anything()
    );
  });

  it('offers Save this phone’s sets on a 409 conflict and finishes after resolving (#4092)', async () => {
    const resolveConflictWithLocalCopy = jest.fn(async () => true);
    (useActiveWorkoutAutosave as jest.Mock).mockReturnValue({
      flush: jest.fn(async () => false),
      wasLastFailureConflict: jest.fn(() => true),
      resolveConflictWithLocalCopy,
    });
    const start = useActiveWorkoutStore.getState().startedAt!;
    act(() => {
      jest.setSystemTime(start + 2 * MIN);
      useActiveWorkoutStore.getState().completeSet('102');
    });

    renderScreen();
    await endWorkout();

    expect(lastAlertTitle()).toBe('Workout changed elsewhere');
    await act(async () => {
      lastAlertButton("Save this phone's sets").onPress?.();
    });

    expect(resolveConflictWithLocalCopy).toHaveBeenCalledTimes(1);
    expect(navigation.replace).toHaveBeenCalledWith(
      'WorkoutComplete',
      expect.anything()
    );
  });
});

describe('ActiveWorkoutScreen stale deep link guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('auto-pops when the hydrated store has no session', () => {
    jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(true);

    renderScreen();

    expect(navigation.goBack).toHaveBeenCalled();
  });

  it('waits for hydration before popping, and keeps a restored session', () => {
    jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);
    let finishHydration: (() => void) | undefined;
    jest
      .spyOn(useActiveWorkoutStore.persist, 'onFinishHydration')
      .mockImplementation(((cb: () => void) => {
        finishHydration = cb;
        return () => {};
      }) as any);

    // A cold-start Live Activity tap lands here before rehydration finishes.
    renderScreen();
    expect(navigation.goBack).not.toHaveBeenCalled();

    // Hydration restores the live workout — the screen must stay put.
    act(() => {
      useActiveWorkoutStore.getState().startWorkout(makeSession());
      finishHydration?.();
    });
    expect(navigation.goBack).not.toHaveBeenCalled();
  });

  it('pops once hydration completes with no session', () => {
    jest
      .spyOn(useActiveWorkoutStore.persist, 'hasHydrated')
      .mockReturnValue(false);
    let finishHydration: (() => void) | undefined;
    jest
      .spyOn(useActiveWorkoutStore.persist, 'onFinishHydration')
      .mockImplementation(((cb: () => void) => {
        finishHydration = cb;
        return () => {};
      }) as any);

    renderScreen();
    expect(navigation.goBack).not.toHaveBeenCalled();

    act(() => finishHydration?.());
    expect(navigation.goBack).toHaveBeenCalled();
  });
});

describe('ActiveWorkoutScreen source preset server-config guard', () => {
  /** Flush the config-check promise chain into the effect's state update. */
  async function flushConfigCheck() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  /** Re-render with a fresh element so the mocked useIsFocused() is re-read. */
  function rerenderScreen(rerender: (ui: React.ReactElement) => void) {
    rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <ActiveWorkoutScreen navigation={navigation} route={route} />
        </QueryClientProvider>
      </SafeAreaProvider>
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockUseIsFocused.mockReturnValue(true);
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('passes sourcePresetId to the stats query when the active server matches', async () => {
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'config-1',
      url: 'https://example.com',
      apiKey: 'key',
    });
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourcePresetId: 42,
      sourceServerConfigId: 'config-1',
    });
    const { getByTestId } = renderScreen();
    await flushConfigCheck();

    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:42'
    );
  });

  it('withholds sourcePresetId when the active server no longer matches the one the workout started on', async () => {
    // Preset ids can collide across servers, so a config switched since the
    // workout started must not scope stats to a same-numbered foreign preset.
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'other-config',
      url: 'https://other.example.com',
      apiKey: 'key',
    });
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourcePresetId: 42,
      sourceServerConfigId: 'config-1',
    });
    const { getByTestId } = renderScreen();
    await flushConfigCheck();

    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:undefined'
    );
  });

  it('withholds sourcePresetId for a workout that was not started from a preset', async () => {
    useActiveWorkoutStore.getState().startWorkout(makeSession());
    const { getByTestId } = renderScreen();
    await flushConfigCheck();

    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:undefined'
    );
    expect(mockGetActiveServerConfig).not.toHaveBeenCalled();
  });

  it('re-verifies and clears the stale presetId when the active server changes after an initial successful validation', async () => {
    mockGetActiveServerConfig.mockResolvedValue({
      id: 'config-1',
      url: 'https://example.com',
      apiKey: 'key',
    });
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourcePresetId: 42,
      sourceServerConfigId: 'config-1',
    });
    const { getByTestId, rerender } = renderScreen();
    await flushConfigCheck();
    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:42'
    );

    // The user backgrounds this screen (e.g. to Server Settings) and switches
    // the active server. sourcePresetId/sourceServerConfigId are fixed for
    // the whole session, so only the focus transition can catch this — the
    // screen never unmounts.
    mockUseIsFocused.mockReturnValue(false);
    rerenderScreen(rerender);
    await flushConfigCheck();
    // Blurred: the previously-verified id must not linger on screen.
    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:undefined'
    );

    mockGetActiveServerConfig.mockResolvedValue({
      id: 'other-config',
      url: 'https://other.example.com',
      apiKey: 'key',
    });
    mockUseIsFocused.mockReturnValue(true);
    rerenderScreen(rerender);
    await flushConfigCheck();

    // Refocused against a different server: re-verification must fail, not
    // resurrect the stale, now-foreign preset id 42.
    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:undefined'
    );
  });

  it('leaves sourcePresetId withheld without throwing when the config lookup rejects', async () => {
    mockGetActiveServerConfig.mockRejectedValue(
      new Error('storage unavailable')
    );
    useActiveWorkoutStore.getState().startWorkout(makeSession(), {
      sourcePresetId: 42,
      sourceServerConfigId: 'config-1',
    });

    const { getByTestId } = renderScreen();
    await flushConfigCheck();

    expect(getByTestId('card-ex-a').props.accessibilityLabel).toBe(
      'sourcePresetId:undefined'
    );
  });
});

describe('ActiveWorkoutScreen session cleared from outside the screen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockUseIsFocused.mockReturnValue(true);
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('leaves the screen when the workout is ended elsewhere (e.g. on the watch) while it is showing', () => {
    renderScreen();
    expect(navigation.goBack).not.toHaveBeenCalled();

    act(() => {
      useActiveWorkoutStore.getState().clearWorkout();
    });

    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });

  it('waits until the screen is focused again when it was cleared while further down the stack', () => {
    mockUseIsFocused.mockReturnValue(false);
    screenFocused = false;
    const { rerender } = renderScreen();

    act(() => {
      useActiveWorkoutStore.getState().clearWorkout();
    });
    expect(navigation.goBack).not.toHaveBeenCalled();

    mockUseIsFocused.mockReturnValue(true);
    screenFocused = true;
    rerender(
      <SafeAreaProvider initialMetrics={{ insets, frame }}>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        >
          <ActiveWorkoutScreen navigation={navigation} route={route} />
        </QueryClientProvider>
      </SafeAreaProvider>
    );

    expect(navigation.goBack).toHaveBeenCalledTimes(1);
  });
});

describe('ActiveWorkoutScreen focus view', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    useActiveWorkoutStore.getState().startWorkout(makeSession());
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('shows Add and End under the sets only once every set is logged', () => {
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const { getByTestId, getByText, queryByText } = renderScreen();

    expect(getByTestId('focus-view').props.accessibilityLabel).toBe(
      'active:ex-a'
    );
    // Nothing under the sets competes with Log set while one is left (#4825).
    expect(queryByText('Add an Exercise')).toBeNull();
    expect(queryByText('End Workout')).toBeNull();

    act(() => {
      const store = useActiveWorkoutStore.getState();
      store.session!.exercises.forEach((e) =>
        e.sets.forEach((set) => store.completeSet(String(set.id)))
      );
    });
    expect(getByText('Add an Exercise')).toBeTruthy();
    fireEvent.press(getByText('End Workout'));
    expect(alertSpy.mock.calls.at(-1)?.[0]).toBe('End workout?');
    alertSpy.mockRestore();
  });

  it('shows the end buttons in a clock-driven format once its clock runs out', () => {
    useActiveWorkoutStore.setState({
      workoutFormat: 'amrap',
      intervalPhases: [{ phaseIndex: 0 }] as never,
      intervalPhaseIndex: 0,
    });
    const { getByText, queryByText } = renderScreen();
    expect(queryByText('End Workout')).toBeNull();
    expect(queryByText('Add an Exercise')).toBeNull();
    act(() => {
      useActiveWorkoutStore.setState({ intervalPhaseIndex: 1 });
    });
    expect(getByText('End Workout')).toBeTruthy();
    expect(getByText('Add an Exercise')).toBeTruthy();
  });

  it('keeps only End Workout under For time, where it stops the clock', () => {
    useActiveWorkoutStore.setState({ workoutFormat: 'for_time' });
    const { getByText, queryByText } = renderScreen();
    expect(getByText('End Workout')).toBeTruthy();
    expect(queryByText('Add an Exercise')).toBeNull();
  });

  it("hands the exercise list each exercise's next set once it is open", () => {
    renderScreen();
    expect(mockExercisesSheet.props.targets.size).toBe(0);
    act(() =>
      (mockHeaderProps.focusBar as { onOpenList: () => void }).onOpenList()
    );
    const first = useActiveWorkoutStore.getState().session!.exercises[0];
    expect(mockExercisesSheet.props.targets.get(first.id)).toMatch(/×/);
  });

  it('opens the focus workout settings page from the header menu', () => {
    const { queryByTestId } = renderScreen();
    expect(queryByTestId('focus-workout-settings')).toBeNull();
    act(() => (mockHeaderProps.onOpenSettings as () => void)());
    expect(navigation.navigate).not.toHaveBeenCalledWith('WorkoutSettings');
  });

  describe('post-set effort sheet and PR card', () => {
    const logLast = (getByTestId: (id: string) => any) => {
      fireEvent.press(getByTestId('focus-complete-last'));
    };
    const findSet = (setId: string) =>
      useActiveWorkoutStore
        .getState()
        .session?.exercises.flatMap((e) => e.sets)
        .find((set) => String(set.id) === setId);

    beforeEach(() => {
      mockEffortSheet.props = null;
      mockPrCard.props = null;
      useAppPreferencesStore.setState({ watchRpeEnabled: true });
    });

    it('asks how hard the set was when the effort column is on, and saves it', () => {
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
      const { getByTestId } = renderScreen();
      logLast(getByTestId);

      expect(mockEffortSheet.props.metric).toBe('rpe');
      expect(mockEffortSheet.props.initialValue).toBe(8);
      act(() => mockEffortSheet.props.onSave(9));
      expect(findSet('301')?.rpe).toBe(9);
    });

    it('writes RIR when that is the effort column, and Skip writes nothing', () => {
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rir');
      const { getByTestId } = renderScreen();
      logLast(getByTestId);
      expect(mockEffortSheet.props.metric).toBe('rir');
      act(() => mockEffortSheet.props.onSkip());
      expect(findSet('301')?.rir ?? null).toBeNull();
      expect(findSet('301')?.rpe ?? null).toBeNull();
    });

    it('adds no step when the effort column is off', () => {
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('volume');
      const { getByTestId } = renderScreen();
      logLast(getByTestId);
      expect(mockEffortSheet.props).toBeNull();
    });

    it('detects a real record against the captured best and shows the PR card after the effort sheet', () => {
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
      useActiveWorkoutStore
        .getState()
        .capturePrBaseline('x-ex-c', { weight: 50, reps: 8 });
      const { getByTestId } = renderScreen();
      logLast(getByTestId);
      expect(useActiveWorkoutStore.getState().prSetIds).toEqual({
        '301': true,
      });
      expect(mockEffortSheet.props).not.toBeNull();
      expect(mockPrCard.props).toBeNull();
      act(() => mockEffortSheet.props.onSave(9));
      expect(mockPrCard.props.exerciseName).toBe('Deadlift');
      expect(mockPrCard.props.detail).toEqual({
        gain: '+10 kg',
        previous: '50 kg',
      });
      expect(useActiveWorkoutStore.getState().prSetIds).toEqual({
        '301': true,
      });
    });

    it('shows the PR card for a record, after the effort sheet', () => {
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
      const { getByTestId } = renderScreen();
      act(() => {
        useActiveWorkoutStore.setState({
          prSetIds: { '301': true },
        });
      });
      // completeSet restamps PR ids from the baseline; stub the stamp through
      // the store state the screen reads after completing.
      const original = useActiveWorkoutStore.getState().completeSet;
      useActiveWorkoutStore.setState({
        completeSet: (setId: string) => {
          original(setId);
          useActiveWorkoutStore.setState({ prSetIds: { [setId]: true } });
        },
      });
      logLast(getByTestId);
      expect(mockEffortSheet.props).not.toBeNull();
      act(() => mockEffortSheet.props.onSkip());
      expect(mockPrCard.props.exerciseName).toBe('Deadlift');
      act(() => mockPrCard.props.onClose());
    });

    it('keeps the record but skips the PR card when Celebrate records is off', () => {
      useAppPreferencesStore.setState({ focusCelebrateRecords: false });
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
      useActiveWorkoutStore
        .getState()
        .capturePrBaseline('x-ex-c', { weight: 50, reps: 8 });
      const { getByTestId } = renderScreen();
      logLast(getByTestId);
      expect(useActiveWorkoutStore.getState().prSetIds).toEqual({
        '301': true,
      });
      act(() => mockEffortSheet.props.onSave(9));
      expect(mockPrCard.props).toBeNull();
      useAppPreferencesStore.setState({ focusCelebrateRecords: true });
    });
  });

  it('opens the Exercises sheet from the header list button', () => {
    renderScreen();
    expect(mockExercisesSheet.props.visible).toBe(false);

    act(() =>
      (mockHeaderProps.focusBar as { onOpenList: () => void }).onOpenList()
    );
    expect(mockExercisesSheet.props.visible).toBe(true);

    act(() => mockExercisesSheet.props.onClose());
    expect(mockExercisesSheet.props.visible).toBe(false);
  });

  describe('guided mode and interval formats', () => {
    beforeEach(() => {
      mockEffortSheet.props = null;
      mockPrCard.props = null;
      useAppPreferencesStore.getState().setActiveWorkoutMetricColumn('rpe');
    });

    it('renders the interval HUD slot and no guided card for a standard workout', () => {
      const { getByTestId, queryByTestId } = renderScreen();
      expect(
        within(getByTestId('focus-view')).getByTestId('interval-hud')
      ).toBeTruthy();
      expect(queryByTestId('guided-card')).toBeNull();
    });

    it('renders the guided card inside the focus view when guided mode is on, and logs sets through it', () => {
      useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
      const { getByTestId } = renderScreen();

      const view = within(getByTestId('focus-view'));
      expect(view.getByTestId('guided-card')).toBeTruthy();
      expect(view.getByTestId('interval-hud')).toBeTruthy();

      fireEvent.press(getByTestId('guided-card-complete'));
      expect(
        useActiveWorkoutStore.getState().completedSetIds['102']
      ).toBeDefined();
    });

    it('leaves the effort sheet to standard workouts: guided mode runs its own flow', () => {
      useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
      const { getByTestId } = renderScreen();

      fireEvent.press(getByTestId('focus-complete-last'));

      expect(
        useActiveWorkoutStore.getState().completedSetIds['301']
      ).toBeDefined();
      expect(mockEffortSheet.props).toBeNull();
    });

    it('keeps the HUD and drops the guided card and effort sheet in an interval format', () => {
      useActiveWorkoutStore.setState({ workoutFormat: 'tabata' });
      useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
      const { getByTestId, queryByTestId } = renderScreen();

      expect(
        within(getByTestId('focus-view')).getByTestId('interval-hud')
      ).toBeTruthy();
      expect(queryByTestId('guided-card')).toBeNull();

      fireEvent.press(getByTestId('focus-complete-last'));
      expect(mockEffortSheet.props).toBeNull();
    });

    it('shows the standard rest card (with -15 s / +15 s) during a guided rest', () => {
      useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
      const { getByTestId } = renderScreen();
      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      expect(getByTestId('focus-rest-card')).toBeTruthy();
      expect(getByTestId('focus-rest-shorten')).toBeTruthy();
      expect(getByTestId('focus-rest-extend')).toBeTruthy();
    });

    it('starts no rest timer and shows no rest card in an interval format', () => {
      useActiveWorkoutStore.setState({ workoutFormat: 'tabata' });
      const { queryByTestId } = renderScreen();
      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(useActiveWorkoutStore.getState().rest.state).toBe('ready');
      expect(queryByTestId('focus-rest-card')).toBeNull();
    });
  });

  describe('focus page controls', () => {
    it('blocks logging a new set while a standard rest runs, lets un-log through, and unlocks on skip', () => {
      const { getByTestId } = renderScreen();
      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      const isDone = (id: string) =>
        useActiveWorkoutStore.getState().completedSetIds[id] != null;

      fireEvent.press(getByTestId('focus-complete-last'));
      expect(isDone('301')).toBe(false);

      fireEvent.press(getByTestId('focus-uncomplete-102'));
      expect(isDone('102')).toBe(false);

      act(() => {
        useActiveWorkoutStore.getState().dismissRest();
      });
      fireEvent.press(getByTestId('focus-complete-last'));
      expect(isDone('301')).toBe(true);
    });

    it('does not lock logging while a guided rest runs', () => {
      useAppPreferencesStore.getState().setGuidedWorkoutEnabled(true);
      const { getByTestId } = renderScreen();
      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(useActiveWorkoutStore.getState().rest.state).toBe('resting');
      fireEvent.press(getByTestId('focus-complete-last'));
      expect(useActiveWorkoutStore.getState().completedSetIds['301']).toEqual(
        expect.anything()
      );
    });

    it('floats the focus rest card over the page while a rest runs and hides it behind the keyboard', () => {
      const { getByTestId, queryByTestId, getByText } = renderScreen();
      expect(queryByTestId('focus-rest-card')).toBeNull();

      act(() => {
        useActiveWorkoutStore.getState().completeSet('102');
      });
      expect(getByTestId('focus-rest-card')).toBeTruthy();
      expect(getByText(/^Next: Set \d/)).toBeTruthy();

      fireEvent.press(getByTestId('focus-weight-field'));
      expect(queryByTestId('focus-rest-card')).toBeNull();

      fireEvent.press(getByTestId('focus-page-change'));
      act(() => {
        useActiveWorkoutStore.getState().dismissRest();
      });
      expect(queryByTestId('focus-rest-card')).toBeNull();
    });

    it('opens the exercise note editor from the overflow Notes item', () => {
      const { getByTestId } = renderScreen();
      expect(getByTestId('focus-state').props.children).toContain('note:null');

      fireEvent.press(getByTestId('focus-overflow'));
      pressSheetItem('notes');

      expect(getByTestId('focus-state').props.children).toContain('note:ex-a');
    });

    it('opens the rest picker for the exercise from the exercise menu', () => {
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('card-ex-a-overflow'));
      mockSheet.props?.items.find((i) => i.key === 'rest')?.onPress?.();
      expect(mockSetRestSheetPresent).toHaveBeenCalledWith(
        'Bench Press',
        expect.any(Array),
        false
      );
    });

    it('opens the metric column menu from the effort header', () => {
      const { getByTestId, getByText } = renderScreen();
      fireEvent.press(getByTestId('focus-metric'));
      expect(getByText('Est. 1RM')).toBeTruthy();
    });

    it('opens the set-type menu for the tapped set', () => {
      const { getByTestId, getByText } = renderScreen();
      fireEvent.press(getByTestId('focus-set-type'));
      expect(getByText('Warm-up')).toBeTruthy();
    });

    it('toggles a set detail panel by render key', () => {
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('focus-detail'));
      expect(getByTestId('focus-state').props.children).toContain('detail:102');
      fireEvent.press(getByTestId('focus-detail'));
      expect(getByTestId('focus-state').props.children).toContain(
        'detail:null'
      );
    });

    it('scrolls to the end buttons after the last set is logged', () => {
      jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
      const store = useActiveWorkoutStore.getState();
      for (const id of ['101', '102', '201']) store.completeSet(id);
      store.dismissRest();
      const { getByTestId } = renderScreen();

      fireEvent.press(getByTestId('focus-complete-last'));
      act(() => {
        jest.advanceTimersByTime(400);
      });

      expect(mockFocusScrollToEnd).toHaveBeenCalledWith({ animated: true });
      jest.mocked(KeyboardController.isVisible).mockReturnValue(true);
    });

    it('clears the focused set and hides the keyboard when the view changes page', () => {
      const { getByTestId, queryByText, getByText } = renderScreen();
      fireEvent.press(getByTestId('focus-mount-102'));
      fireEvent.press(getByTestId('focus-weight-field'));
      expect(getByText('Log')).toBeTruthy();

      fireEvent.press(getByTestId('focus-page-change'));
      expect(queryByText('Log')).toBeNull();
    });

    it('has no docked Log set bar while no rest runs (the active-set card logs the set)', () => {
      const { queryByText } = renderScreen();
      expect(queryByText('Log set')).toBeNull();
    });

    it('passes the now banner naming the current set, and tapping never un-logs one', () => {
      // Set 101 is already logged, so the banner names set 102.
      const { getByTestId, getByText } = renderScreen();
      expect(getByText(/^Bench Press\|2\/2\|/)).toBeTruthy();
      fireEvent.press(getByTestId('focus-now-banner'));
      expect(
        useActiveWorkoutStore.getState().completedSetIds['101']
      ).toBeDefined();
    });

    it('fills the now banner load from the assumed values of a set with empty fields', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = null;
      session.exercises[0].sets[0].weight = null;
      session.exercises[0].sets[0].reps = null;
      useActiveWorkoutStore.getState().startWorkout(session);
      useActiveWorkoutStore.setState({
        plannedSetValues: { '101': { weight: 85, reps: 8 } },
      } as never);
      const { getByText } = renderScreen();
      expect(getByText(/^Bench Press\|1\/2\|85 kg × 8$/)).toBeTruthy();
    });

    it('passes the now banner before anything is logged too', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      session.exercises[0].sets[0].completed_at = null;
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId } = renderScreen();
      expect(getByTestId('focus-now-banner')).toBeTruthy();
    });

    it('asks the view to show an exercise picked with "Do another exercise first"', () => {
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('focus-overflow'));
      pressSheetItem('do-now');
      pressSheetItem('ex-b');
      expect(getByTestId('focus-show').props.children).toBe('show:1:ex-b');
    });

    it('does not move the keyboard to a row that has left the page', () => {
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('focus-mount-102'));
      fireEvent.press(getByTestId('focus-unmount-102'));

      act(() => {
        useActiveWorkoutStore.setState({ restExpiredAt: Date.now() });
      });

      const bar = within(
        getByTestId('set-accessory-sticky', { includeHiddenElements: true })
      );
      expect(bar.queryByText('Next')).toBeNull();
      expect(bar.queryByText('Log')).toBeNull();
    });

    it('does not scroll while sets remain', () => {
      jest.mocked(KeyboardController.isVisible).mockReturnValue(false);
      const { getByTestId } = renderScreen();
      fireEvent.press(getByTestId('focus-complete-last'));
      act(() => {
        jest.advanceTimersByTime(400);
      });
      expect(mockFocusScrollToEnd).not.toHaveBeenCalled();
      jest.mocked(KeyboardController.isVisible).mockReturnValue(true);
    });

    it('offers the plate calculator from the weight field on a barbell exercise', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      session.exercises[0].exercise_snapshot.equipment = ['barbell'];
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId, getByText, queryByTestId } = renderScreen();

      fireEvent.press(getByTestId('focus-mount-102'));
      fireEvent.press(getByTestId('focus-weight-field'));
      expect(queryByTestId('plate-sheet')).toBeNull();
      fireEvent.press(getByText('Calculator'));
      expect(getByTestId('plate-sheet')).toBeTruthy();
    });

    it('offers left and right sides on a reps-per-side exercise', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      (session.exercises[0].exercise_snapshot as any).load_convention =
        'per_side';
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId, getByText } = renderScreen();

      fireEvent.press(getByTestId('focus-set-type'));
      expect(getByText('Left side')).toBeTruthy();
      expect(getByText('Right side')).toBeTruthy();
      expect(getByText('Add other side')).toBeTruthy();
    });

    it('offers no sides on a weight-per-hand exercise', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      (session.exercises[0].exercise_snapshot as any).load_convention =
        'per_hand';
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId, getByText, queryByText } = renderScreen();

      fireEvent.press(getByTestId('focus-set-type'));
      expect(getByText('Warm-up')).toBeTruthy();
      expect(queryByText('Left side')).toBeNull();
      expect(queryByText('Add other side')).toBeNull();
    });

    it('offers sides once the running workout learns the exercise is per side', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      (session.exercises[0].exercise_snapshot as any).load_convention =
        'per_hand';
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId, getByText, queryByText } = renderScreen();

      // Edited to Reps per side from the library while the workout runs.
      act(() => {
        useActiveWorkoutStore.getState().refreshExerciseSettings({
          id: session.exercises[0].exercise_snapshot!.id as string,
          load_convention: 'per_side',
        });
      });

      fireEvent.press(getByTestId('focus-set-type'));
      expect(getByText('Left side')).toBeTruthy();
      expect(getByText('Add other side')).toBeTruthy();
      expect(queryByText('Weight per hand')).toBeNull();
    });

    it('offers the plate calculator from the set-type menu on a barbell exercise', () => {
      __resetActiveWorkoutStoreForTests();
      const session = makeSession();
      session.exercises[0].exercise_snapshot.equipment = ['barbell'];
      useActiveWorkoutStore.getState().startWorkout(session);
      const { getByTestId, getByText } = renderScreen();

      fireEvent.press(getByTestId('focus-set-type'));
      fireEvent.press(getByText('Plate calculator'));
      expect(getByTestId('plate-sheet')).toBeTruthy();
    });
  });
});
