import React from 'react';

// The global gesture-handler mock swallows every handler it is given, so the
// pan's `onEnd` cannot be reached through it. Capture it: it decides when a
// swipe turns the page, which is logic rather than device behaviour.
const capturedPan: {
  onEnd?: (event: { translationX: number; velocityX: number }) => void;
} = {};
const mockSetVariationsEnabled = jest.fn();
jest.mock('../../src/hooks/useVariationSuggestions', () => ({
  useVariationSuggestions: () => ({
    enabled: true,
    isLoading: false,
    isUpdating: false,
    setEnabled: mockSetVariationsEnabled,
  }),
}));
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  const makePan = () => {
    const gesture = {
      activeOffsetX: () => gesture,
      failOffsetY: () => gesture,
      runOnJS: () => gesture,
      onEnd: (fn: (event: unknown) => void) => {
        capturedPan.onEnd = fn as typeof capturedPan.onEnd;
        return gesture;
      },
    };
    return gesture;
  };
  return {
    Gesture: { Pan: makePan },
    GestureDetector: ({ children }: { children: unknown }) => children,
    GestureHandlerRootView: View,
  };
});
import { ScrollView } from 'react-native';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { FocusLogLockContext } from '../../src/components/focusLogLock';
import type { FocusHold } from '../../src/hooks/useFocusHold';
import ActiveWorkoutFocusView from '../../src/components/ActiveWorkoutFocusView';
import { useExerciseStats } from '../../src/hooks/useExerciseStats';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import {
  FOCUS_FOLLOW_GRACE_MS,
  formatLastTimeSets,
  recentSessionTrend,
  shouldFollowActive,
  summarizePlan,
  swipePageDelta,
} from '../../src/utils/focusView';

jest.mock('../../src/hooks/useGyms', () => ({
  useGyms: () => ({
    gyms: [{ id: 'home', name: 'Home', equipment: ['dumbbell'], features: [] }],
  }),
}));
// Saved bars come from the plate inventory query; these tests have no
// QueryClient and no named bars.
jest.mock('../../src/hooks/usePlateInventory', () => ({
  ...jest.requireActual('../../src/hooks/usePlateInventory'),
  useSavedBars: () => undefined,
  useUsesPlates: (equipment: readonly string[] | null | undefined) =>
    jest.requireActual('@workspace/shared').usesBarbell(equipment),
}));

jest.mock('../../src/hooks/useExerciseStats', () => ({
  useExerciseStats: jest.fn(),
}));
const mockUseLiveHeartRate = jest.fn(
  (_entryId: string | null): number | null => null
);
jest.mock('../../src/stores/liveHeartRateStore', () => ({
  useLiveHeartRate: (entryId: string | null) => mockUseLiveHeartRate(entryId),
}));
const mockUseHeartRateZoneColor = jest.fn(
  (_bpm: number | null): string | null => null
);
jest.mock('../../src/hooks/useHeartRateZoneColor', () => ({
  useHeartRateZoneColor: (bpm: number | null) => mockUseHeartRateZoneColor(bpm),
}));
jest.mock('../../src/services/haptics', () => ({
  fireSelectionHaptic: jest.fn(),
}));
jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});
jest.mock('../../src/components/ActiveWorkoutFocusMedia', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({
      expanded,
      exerciseName,
      onToggleExpanded,
      onBackToCurrent,
      children,
    }: any) => (
      <View testID="focus-media">
        {onBackToCurrent && (
          <Pressable onPress={onBackToCurrent}>
            <Text>Back to current</Text>
          </Pressable>
        )}
        <Text testID="media-state">{expanded ? 'expanded' : 'minimized'}</Text>
        <Text testID="media-name">{exerciseName}</Text>
        <Pressable testID="media-toggle" onPress={onToggleExpanded} />
        {!expanded && children}
      </View>
    ),
  };
});
jest.mock('../../src/components/FocusPlateStrip', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: ({ targetWeight, onOpenCalculator }: any) => (
      <Text testID="plate-graphic" onPress={onOpenCalculator}>
        {`plates:${targetWeight}`}
      </Text>
    ),
  };
});
jest.mock('../../src/components/ActiveWorkoutFocusSets', () => {
  const { Text } = require('react-native');
  return {
    __esModule: true,
    default: function FocusSetsMock({
      exercise,
      previousSets,
      holdCard,
      holdReadyCard,
      completedSetIds,
      onCompleteSet,
    }: any) {
      // The real card / rest card attach this ref; fake a measured position.
      const { useContext } = require('react');
      const {
        FocusScrollTargetContext,
      } = require('../../src/components/focusScrollTarget');
      const targets = useContext(FocusScrollTargetContext);
      if (targets) {
        // Header at 250, the card at 300 and 200 tall.
        targets.card.current = {
          measureLayout: (
            _rel: unknown,
            ok: (x: number, y: number, w: number, h: number) => void
          ) => ok(0, 300, 390, 200),
        } as never;
        targets.header.current = {
          measureLayout: (_rel: unknown, ok: (x: number, y: number) => void) =>
            ok(0, 250),
        } as never;
      }
      return (
        <>
          <Text testID="focus-sets">{`sets:${exercise.id}`}</Text>
          <Text
            testID="focus-log-set"
            onPress={() =>
              onCompleteSet(
                exercise.sets.find((set: any) => !completedSetIds[set.id]).id
              )
            }
          />
          {holdCard}
          {holdReadyCard}
          <Text testID="focus-previous-sets">
            {JSON.stringify(previousSets?.map((p: any) => p?.weight ?? null))}
          </Text>
        </>
      );
    },
  };
});

const mockUseExerciseStats = useExerciseStats as jest.Mock;

function makeExercise(id: string, name: string, extra: object = {}) {
  return {
    id,
    exercise_id: `x-${id}`,
    superset_group: null,
    exercise_snapshot: {
      name,
      images: [],
      primary_muscles: ['chest'],
      equipment: ['barbell'],
    },
    sets: [
      { id: Number(`${id.length}01`), set_number: 1, set_type: 'normal' },
      { id: Number(`${id.length}02`), set_number: 2, set_type: 'normal' },
    ].map((set, i) => ({ ...set, id: `${id}-${i}`, weight: null, reps: null })),
    ...extra,
  } as any;
}

const session = {
  exercises: [
    makeExercise('a', 'Bench Press'),
    makeExercise('b', 'Squat'),
    makeExercise('c', 'Deadlift'),
  ],
} as any;

const handlers = {
  onPressOverflow: jest.fn(),
  onSwap: jest.fn(),
  onCompleteSet: jest.fn(),
  onUncomplete: jest.fn(),
  onCommitField: jest.fn(),
  onAddSet: jest.fn(),
  onActivateRpe: jest.fn(),
  onActivateSet: jest.fn(),
  onRegisterAccessoryHandle: jest.fn(),
  onDeleteSet: jest.fn(),
  onPressRest: jest.fn(),
  onDismissKeyboard: jest.fn(),
  onPressMetricHeader: jest.fn(),
  onPressSetType: jest.fn(),
  onToggleSetDetail: jest.fn(),
  onCommitExerciseNote: jest.fn(),
  onOpenPlateCalculator: jest.fn(),
};

function viewElement(
  activeExerciseId: string | null,
  extra: Record<string, unknown> = {},
  sessionOverride: unknown = session
) {
  return (
    <ActiveWorkoutFocusView
      session={sessionOverride as any}
      scrollRef={{ current: null }}
      expandedSetKey={null}
      noteEditorEntryId={null}
      prSetIds={{}}
      activeExerciseId={activeExerciseId}
      supersetBorders={new Map()}
      hold={IDLE_HOLD}
      sessionId="session-1"
      verifiedSourcePresetId={undefined}
      historyScopeSettled
      completedSetIds={{}}
      activeSetId={null}
      setRenderKeys={{}}
      metricColumn="rpe"
      weightUnit="kg"
      distanceUnit="km"
      getImageSource={() => null}
      scrollContentStyle={undefined}
      keyboardBottomOffset={0}
      {...handlers}
      {...extra}
    />
  );
}

const shownName = () => screen.getByTestId('media-name').props.children;

const IDLE_HOLD: FocusHold = {
  phase: 'idle',
  setId: null,
  entryId: null,
  targetSec: null,
  getReadyEndsAt: null,
  startedAt: null,
  start: jest.fn(),
  cancel: jest.fn(),
  tap: jest.fn(),
};

describe('ActiveWorkoutFocusView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
    mockUseExerciseStats.mockReturnValue({ data: undefined });
  });

  it('opens on the active exercise', () => {
    render(viewElement('b'));
    expect(shownName()).toBe('Squat');
    expect(screen.getByTestId('focus-sets').props.children).toBe('sets:b');
  });

  it('renders the guided card above the page and the interval HUD slot under the exercise media, above the sets', () => {
    const { Text } = require('react-native');
    render(
      viewElement('a', {
        topSlot: <Text testID="top-slot">hud</Text>,
        guidedCard: <Text testID="guided-slot">guided</Text>,
      })
    );
    expect(screen.getByTestId('top-slot')).toBeTruthy();
    expect(screen.getByTestId('guided-slot')).toBeTruthy();
    // The HUD sits between the title / media block and the sets.
    const tree = JSON.stringify(screen.toJSON());
    const at = (id: string) => tree.indexOf(`"testID":"${id}"`);
    expect(at('focus-title-block')).toBeGreaterThan(-1);
    expect(at('focus-title-block')).toBeLessThan(at('top-slot'));
    expect(at('top-slot')).toBeLessThan(at('focus-sets'));

    fireEvent.press(screen.getByTestId('focus-chip-b'));

    expect(shownName()).toBe('Squat');
    expect(screen.getByTestId('top-slot')).toBeTruthy();
    expect(screen.getByTestId('guided-slot')).toBeTruthy();
  });

  it('renders no slot content when none is given', () => {
    render(viewElement('a'));
    expect(screen.queryByTestId('top-slot')).toBeNull();
    expect(screen.queryByTestId('guided-slot')).toBeNull();
  });

  it('keeps the exercise page around a timed hold and draws the hold card in its table', () => {
    render(
      viewElement('a', {
        hold: {
          ...IDLE_HOLD,
          phase: 'running',
          entryId: 'a',
          setId: 'a-0',
          targetSec: 13,
          startedAt: Date.now(),
        },
      })
    );
    expect(shownName()).toBe('Bench Press');
    expect(screen.getByTestId('focus-hold-panel')).toBeTruthy();
    expect(screen.getByText(/^Set 1 · Holding$/)).toBeTruthy();
    expect(screen.getByText('Plan 0:13')).toBeTruthy();
  });

  it('draws Start hold in the current-set card before a timed hold starts', () => {
    const start = jest.fn();
    render(
      viewElement('a', {
        hold: {
          ...IDLE_HOLD,
          entryId: 'a',
          setId: 'a-0',
          targetSec: 45,
          start,
        },
      })
    );
    expect(screen.getByTestId('focus-hold-ready')).toBeTruthy();
    expect(screen.getByText(/^Set 1 · Ready$/)).toBeTruthy();
    expect(screen.getByText('Plan 0:45')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Start hold'));
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('draws Start hold for the first unlogged set of a timed exercise that is not the current one', () => {
    const start = jest.fn();
    const timed = makeExercise('c', 'Plank');
    timed.exercise_snapshot = {
      ...timed.exercise_snapshot,
      modality: 'duration',
      equipment: [],
    };
    render(
      viewElement(
        'a',
        {
          activeSetId: 'a-0',
          completedSetIds: { 'c-0': 1 },
          hold: { ...IDLE_HOLD, start },
        },
        { exercises: [makeExercise('a', 'Bench Press'), timed] }
      )
    );
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    expect(screen.getByTestId('focus-hold-ready')).toBeTruthy();
    expect(screen.getByText(/^Set 2 · Ready$/)).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Start hold'));
    expect(start).toHaveBeenCalledWith('c-1');
  });

  it('keeps Start hold live on another exercise while the rest lock is on', () => {
    const start = jest.fn();
    const timed = makeExercise('c', 'Plank');
    timed.exercise_snapshot = {
      ...timed.exercise_snapshot,
      modality: 'duration',
      equipment: [],
    };
    render(
      <FocusLogLockContext.Provider value>
        {viewElement(
          'a',
          {
            activeSetId: 'a-0',
            completedSetIds: { 'c-0': 1 },
            hold: { ...IDLE_HOLD, start },
          },
          { exercises: [makeExercise('a', 'Bench Press'), timed] }
        )}
      </FocusLogLockContext.Provider>
    );
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    expect(
      screen.getByTestId('focus-hold-start').props.accessibilityState
    ).toEqual({ disabled: false });
    fireEvent.press(screen.getByLabelText('Start hold'));
    expect(start).toHaveBeenCalledWith('c-1');
  });

  it('steps the planned hold length by 5 s through onCommitField', () => {
    render(
      viewElement('a', {
        hold: { ...IDLE_HOLD, entryId: 'a', setId: 'a-0', targetSec: 45 },
      })
    );
    fireEvent.press(screen.getByLabelText('Increase hold time'));
    expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', {
      duration: 50,
    });
    fireEvent.press(screen.getByLabelText('Decrease hold time'));
    expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', {
      duration: 40,
    });
  });

  it('draws no ready card for a set that is not a timed hold', () => {
    render(viewElement('a'));
    expect(screen.queryByTestId('focus-hold-ready')).toBeNull();
  });

  describe('now banner', () => {
    const nowBanner = {
      exerciseName: 'Bench Press',
      setNumber: 2,
      setCount: 4,
      load: '82.5 kg × 8',
    };

    it('shows only while another exercise is on show, and a tap goes back to the current one', () => {
      render(viewElement('a', { nowBanner }));
      expect(screen.queryByTestId('focus-now-banner')).toBeNull();

      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.getByText('Now · Bench Press')).toBeTruthy();
      expect(screen.getByText('Set 2/4 · 82.5 kg × 8')).toBeTruthy();

      fireEvent.press(screen.getByLabelText('Back to the current exercise'));
      expect(shownName()).toBe('Bench Press');
      expect(screen.queryByTestId('focus-now-banner')).toBeNull();
      // Going back never un-logs or reopens a set.
      expect(handlers.onUncomplete).not.toHaveBeenCalled();
    });

    it('hides without one, and while a hold runs', () => {
      const { rerender } = render(viewElement('a'));
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.queryByTestId('focus-now-banner')).toBeNull();
      rerender(
        viewElement('a', {
          nowBanner,
          hold: {
            ...IDLE_HOLD,
            phase: 'running',
            entryId: 'a',
            setId: 'a-0',
            targetSec: 13,
            startedAt: Date.now(),
          },
        })
      );
      expect(screen.queryByTestId('focus-now-banner')).toBeNull();
    });
  });

  describe('exercise preview', () => {
    const heldOnA = {
      ...IDLE_HOLD,
      phase: 'running' as const,
      entryId: 'a',
      setId: 'a-0',
      targetSec: 13,
      startedAt: 0,
    };

    it('opens the full page of an exercise nothing is logged in, ready to log', () => {
      const doExerciseNow = jest.fn();
      useActiveWorkoutStore.setState({ doExerciseNow } as never);
      render(viewElement('a', { activeSetId: 'a-0' }));
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(shownName()).toBe('Deadlift');
      expect(screen.queryByTestId('focus-exercise-preview')).toBeNull();
      expect(doExerciseNow).not.toHaveBeenCalled();

      fireEvent.press(screen.getByTestId('focus-log-set'));
      expect(doExerciseNow).toHaveBeenCalledWith('c');
      expect(handlers.onCompleteSet).toHaveBeenCalledWith('c-0');
      expect(doExerciseNow.mock.invocationCallOrder[0]).toBeLessThan(
        handlers.onCompleteSet.mock.invocationCallOrder[0]
      );
    });

    it('does not move an exercise that already has a logged set', () => {
      const doExerciseNow = jest.fn();
      useActiveWorkoutStore.setState({ doExerciseNow } as never);
      render(
        viewElement('a', { activeSetId: 'a-0', completedSetIds: { 'c-0': 1 } })
      );
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      fireEvent.press(screen.getByTestId('focus-log-set'));
      expect(doExerciseNow).not.toHaveBeenCalled();
      expect(handlers.onCompleteSet).toHaveBeenCalledWith('c-1');
    });

    it('is a read-only card with Add set and a hint while a hold runs', () => {
      render(viewElement('a', { activeSetId: 'a-0', hold: heldOnA }));
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.getByTestId('focus-exercise-preview')).toBeTruthy();
      expect(screen.getByText('0/2 sets')).toBeTruthy();
      expect(screen.queryByTestId('focus-log-set')).toBeNull();
      expect(screen.getByTestId('focus-preview-hold-hint')).toBeTruthy();
      fireEvent.press(screen.getByTestId('focus-preview-add-set'));
      expect(handlers.onAddSet).toHaveBeenCalledWith('c');
    });

    it('previews another exercise during a hold even when it has logged sets', () => {
      render(
        viewElement('a', {
          activeSetId: 'a-0',
          completedSetIds: { 'c-0': 1 },
          hold: {
            ...IDLE_HOLD,
            phase: 'running',
            entryId: 'a',
            setId: 'a-0',
            targetSec: 13,
            startedAt: Date.now(),
          },
        })
      );
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.getByTestId('focus-exercise-preview')).toBeTruthy();
      expect(screen.getByTestId('focus-preview-hold-hint')).toBeTruthy();
    });

    it('previews the cursor exercise too when the hold runs on another exercise', () => {
      render(
        viewElement('a', {
          activeSetId: 'a-1',
          completedSetIds: { 'a-0': 1 },
          hold: {
            ...IDLE_HOLD,
            phase: 'running',
            entryId: 'c',
            setId: 'c-1',
            targetSec: 13,
            startedAt: Date.now(),
          },
        })
      );
      const preview = screen.getByTestId('focus-exercise-preview');
      expect(preview).toBeTruthy();
      expect(within(preview).getByText(/^1\/\d+ sets$/)).toBeTruthy();
      expect(screen.getByTestId('focus-preview-hold-hint')).toBeTruthy();
    });

    it('previews a superset member during a hold instead of the editable round page', () => {
      render(
        viewElement(
          'c',
          {
            activeSetId: 'c-0',
            supersetBorders: new Map([
              ['a', { color: '#c8a2ff', isLast: false }],
              ['b', { color: '#c8a2ff', isLast: true }],
            ]),
            hold: {
              ...IDLE_HOLD,
              phase: 'running',
              entryId: 'c',
              setId: 'c-0',
              targetSec: 13,
              startedAt: Date.now(),
            },
          },
          {
            exercises: [
              makeExercise('a', 'Triceps Pushdown', { superset_group: 1 }),
              makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
              makeExercise('c', 'Plank'),
            ],
          } as any
        )
      );
      fireEvent.press(screen.getByTestId('focus-chip-a'));
      expect(screen.getByTestId('focus-exercise-preview')).toBeTruthy();
      expect(screen.queryByText('Superset A')).toBeNull();
    });

    it('keeps the full page for the current exercise', () => {
      render(viewElement('b'));
      expect(shownName()).toBe('Squat');
      expect(screen.queryByTestId('focus-exercise-preview')).toBeNull();
    });
  });

  describe('superset page', () => {
    const superset = {
      exercises: [
        makeExercise('a', 'Triceps Pushdown', { superset_group: 1 }),
        makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
        makeExercise('c', 'Plank'),
      ],
    } as any;
    const borders = new Map([
      ['a', { color: '#c8a2ff', isLast: false }],
      ['b', { color: '#c8a2ff', isLast: true }],
    ]);

    it('shows one combined page with the round card and the sets to come', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      expect(screen.getByText('Superset A')).toBeTruthy();
      expect(
        screen.getByText('2 rounds · A1 then A2, rest after A2')
      ).toBeTruthy();
      expect(screen.getByText('Round 1 · A1')).toBeTruthy();
      expect(screen.getByText('Log set · go to A2')).toBeTruthy();
      expect(screen.getByTestId('focus-superset-step-b-0')).toBeTruthy();
      expect(screen.getByTestId('focus-superset-step-a-1')).toBeTruthy();
      expect(screen.queryByTestId('focus-sets')).toBeNull();
    });

    it('logs the current set and keeps the partner on the same page', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(handlers.onCompleteSet).toHaveBeenCalledWith('a-0');
    });

    it('moves a superset opened early in front once, before its first set is logged', () => {
      const doExerciseNow = jest.fn();
      useActiveWorkoutStore.setState({ doExerciseNow } as never);
      const early = (completedSetIds: Record<string, number>) =>
        viewElement(
          'c',
          { supersetBorders: borders, activeSetId: 'c-0', completedSetIds },
          superset
        );
      const view = render(early({}));
      // Opened from the partner's chip; the set logged is still A1's.
      fireEvent.press(screen.getByTestId('focus-chip-b'));
      expect(doExerciseNow).not.toHaveBeenCalled();
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(doExerciseNow).toHaveBeenCalledTimes(1);
      expect(doExerciseNow).toHaveBeenCalledWith('a');
      expect(handlers.onCompleteSet).toHaveBeenCalledWith('a-0');
      expect(doExerciseNow.mock.invocationCallOrder[0]).toBeLessThan(
        handlers.onCompleteSet.mock.invocationCallOrder[0]
      );

      // Once a member has a logged set, the block keeps its place.
      view.rerender(early({ 'a-0': 1 }));
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(handlers.onCompleteSet).toHaveBeenLastCalledWith('b-0');
      expect(doExerciseNow).toHaveBeenCalledTimes(1);
    });

    it('does not move the superset the workout is on', () => {
      const doExerciseNow = jest.fn();
      useActiveWorkoutStore.setState({ doExerciseNow } as never);
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(doExerciseNow).not.toHaveBeenCalled();
    });

    it('lets the round card weight and reps be typed in', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      const weightInput = within(card).getByLabelText('kg');
      fireEvent.changeText(weightInput, '42.5');
      fireEvent(weightInput, 'blur');
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', {
        weight: 42.5,
      });
      const repsInput = within(card).getByLabelText('Reps');
      fireEvent.changeText(repsInput, '12');
      fireEvent(repsInput, 'blur');
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { reps: 12 });
    });

    it('saves typed values before Log set completes the set', () => {
      const order: string[] = [];
      handlers.onCommitField.mockImplementation((id: string) =>
        order.push(`commit:${id}`)
      );
      handlers.onCompleteSet.mockImplementation((id: string) =>
        order.push(`complete:${id}`)
      );
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      fireEvent.changeText(within(card).getByLabelText('kg'), '50');
      fireEvent.changeText(within(card).getByLabelText('Reps'), '4');
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', {
        weight: 50,
      });
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { reps: 4 });
      expect(order).toEqual(['commit:a-0', 'commit:a-0', 'complete:a-0']);
    });

    it('clamps typed reps to zero', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      const reps = within(
        screen.getByTestId('focus-superset-round-card')
      ).getByLabelText('Reps');
      fireEvent.changeText(reps, '-3');
      fireEvent(reps, 'blur');
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { reps: 0 });
    });

    it('takes the RPE with the weight and reps before Log set', () => {
      const order: string[] = [];
      handlers.onCommitField.mockImplementation((id: string, patch: object) =>
        order.push(`commit:${id}:${Object.keys(patch).join()}`)
      );
      handlers.onCompleteSet.mockImplementation((id: string) =>
        order.push(`complete:${id}`)
      );
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      const rpe = within(card).getByLabelText('RPE for set 1');
      fireEvent(rpe, 'focus');
      expect(handlers.onActivateRpe).toHaveBeenCalledWith('a-0');
      fireEvent.changeText(rpe, '8');
      fireEvent.press(screen.getByTestId('focus-superset-log'));
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { rpe: 8 });
      expect(order).toEqual(['commit:a-0:rpe', 'complete:a-0']);
    });

    it('leaves the effort cell out when the metric column is not effort', () => {
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'a-0',
            metricColumn: 'volume',
          },
          superset
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      expect(within(card).queryByLabelText('RPE for set 1')).toBeNull();
    });

    it('shows a finished round with its load and RPE', () => {
      const logged = {
        exercises: [
          makeExercise('a', 'Triceps Pushdown', {
            superset_group: 1,
            sets: [
              {
                id: 'a-0',
                set_number: 1,
                set_type: 'normal',
                weight: 30,
                reps: 10,
                rpe: 8,
              },
              { id: 'a-1', set_number: 2, set_type: 'normal' },
            ],
          }),
          makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
        ],
      } as any;
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'b-0',
            completedSetIds: { 'a-0': {} },
          },
          logged
        )
      );
      const row = screen.getByTestId('focus-superset-step-a-0');
      expect(within(row).getByText('30 kg × 10 · RPE 8')).toBeTruthy();
    });

    it('shows the column metric and only the saved values on a finished round', () => {
      const logged = {
        exercises: [
          makeExercise('a', 'Triceps Pushdown', {
            superset_group: 1,
            sets: [
              {
                id: 'a-0',
                set_number: 1,
                set_type: 'normal',
                weight: null,
                reps: 10,
                rpe: 8,
                rir: 2,
              },
              { id: 'a-1', set_number: 2, set_type: 'normal' },
            ],
          }),
          makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
        ],
      } as any;
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'b-0',
            completedSetIds: { 'a-0': {} },
            metricColumn: 'rir',
          },
          logged
        )
      );
      const row = screen.getByTestId('focus-superset-step-a-0');
      expect(within(row).getByText('– kg × 10 · RIR 2')).toBeTruthy();
    });

    it('reports focus by render key and keeps a draft across an id swap', () => {
      const props = {
        supersetBorders: borders,
        activeSetId: 'a-0',
        setRenderKeys: { 'a-0': 'key-a0' },
      };
      const { rerender } = render(viewElement('a', props, superset));
      const reps = () =>
        within(screen.getByTestId('focus-superset-round-card')).getByLabelText(
          'Reps'
        );
      fireEvent(reps(), 'focus');
      expect(handlers.onActivateSet).toHaveBeenCalledWith('key-a0', 'reps', {
        fields: ['weight', 'reps', 'rpe'],
      });
      fireEvent.changeText(reps(), '9');
      // Autosave swaps the temporary id for the server's; the key stays.
      const swapped = {
        exercises: superset.exercises.map((e: any) =>
          e.id !== 'a'
            ? e
            : {
                ...e,
                sets: e.sets.map((set: any) =>
                  set.id === 'a-0' ? { ...set, id: 'srv-1' } : set
                ),
              }
        ),
      };
      rerender(
        viewElement(
          'a',
          {
            ...props,
            activeSetId: 'srv-1',
            setRenderKeys: { 'srv-1': 'key-a0' },
          },
          swapped
        )
      );
      expect(reps().props.value).toBe('9');
      fireEvent(reps(), 'blur');
      expect(handlers.onCommitField).toHaveBeenCalledWith('srv-1', { reps: 9 });
    });

    const handleFor = (key: string) =>
      handlers.onRegisterAccessoryHandle.mock.calls
        .filter(([k, h]: [string, unknown]) => k === key && h != null)
        .at(-1)?.[1];

    it("lets the keyboard bar's Log save typed values and log the set", () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      fireEvent.changeText(within(card).getByLabelText('Reps'), '7');
      act(() => handleFor('a-0').log());
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { reps: 7 });
      expect(handlers.onCompleteSet).toHaveBeenCalledWith('a-0');
    });

    it("moves the keyboard bar's Next Set from a finished row to the set to do now", () => {
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'b-0',
            completedSetIds: { 'a-0': {} },
          },
          superset
        )
      );
      const row = screen.getByTestId('focus-superset-step-a-0');
      fireEvent.press(within(row).getByRole('button'));
      act(() => handleFor('a-0').advance());
      expect(handlers.onActivateSet).toHaveBeenCalledWith('b-0', 'weight', {
        fields: ['weight', 'reps', 'rpe'],
      });
    });

    it('keeps a finished row open with its draft across an id swap', () => {
      const props = {
        supersetBorders: borders,
        activeSetId: 'b-0',
        completedSetIds: { 'a-0': {} },
        setRenderKeys: { 'a-0': 'key-a0' },
      };
      const { rerender } = render(viewElement('a', props, superset));
      const row = () => screen.getByTestId('focus-superset-step-a-0');
      fireEvent.press(within(row()).getByRole('button'));
      fireEvent.changeText(within(row()).getByLabelText('Reps'), '11');
      const swapped = {
        exercises: superset.exercises.map((e: any) =>
          e.id !== 'a'
            ? e
            : {
                ...e,
                sets: e.sets.map((set: any) =>
                  set.id === 'a-0' ? { ...set, id: 'srv-1' } : set
                ),
              }
        ),
      };
      rerender(
        viewElement(
          'a',
          {
            ...props,
            completedSetIds: { 'srv-1': {} },
            setRenderKeys: { 'srv-1': 'key-a0' },
          },
          swapped
        )
      );
      const reps = within(
        screen.getByTestId('focus-superset-step-srv-1')
      ).getByLabelText('Reps');
      expect(reps.props.value).toBe('11');
      fireEvent(reps, 'blur');
      expect(handlers.onCommitField).toHaveBeenCalledWith('srv-1', {
        reps: 11,
      });
    });

    it("never replays a finished editor's draft when the next hold starts", () => {
      const start = jest.fn();
      const plank = makeExercise('p', 'Plank', { superset_group: 1 });
      plank.exercise_snapshot = {
        ...plank.exercise_snapshot,
        modality: 'duration',
        equipment: [],
      };
      const run = {
        exercises: [
          makeExercise('a', 'Triceps Pushdown', { superset_group: 1 }),
          plank,
        ],
      };
      const props = {
        supersetBorders: new Map([
          ['a', { color: '#c8a2ff', isLast: false }],
          ['p', { color: '#c8a2ff', isLast: true }],
        ]),
        hold: { ...IDLE_HOLD, start },
      };
      const { rerender } = render(
        viewElement('a', { ...props, activeSetId: 'a-0' }, run)
      );
      fireEvent.changeText(
        within(screen.getByTestId('focus-superset-round-card')).getByLabelText(
          'kg'
        ),
        '50'
      );
      // The watch logs A1: its card unmounts and commits the draft once.
      rerender(
        viewElement(
          'a',
          { ...props, activeSetId: 'p-0', completedSetIds: { 'a-0': {} } },
          run
        )
      );
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', {
        weight: 50,
      });
      handlers.onCommitField.mockClear();
      fireEvent.press(
        within(screen.getByTestId('focus-superset-round-card')).getByLabelText(
          'Start hold'
        )
      );
      expect(start).toHaveBeenCalledWith('p-0');
      expect(handlers.onCommitField).not.toHaveBeenCalled();
    });

    it("reports a finished weighted hold row's weight and seconds inputs", () => {
      const hold = makeExercise('h', 'Weighted Plank', { superset_group: 1 });
      hold.exercise_snapshot = {
        ...hold.exercise_snapshot,
        modality: 'weight_duration',
      };
      render(
        viewElement(
          'h',
          {
            supersetBorders: new Map([
              ['h', { color: '#c8a2ff', isLast: false }],
              ['b', { color: '#c8a2ff', isLast: true }],
            ]),
            activeSetId: 'b-0',
            completedSetIds: { 'h-0': {} },
          },
          {
            exercises: [
              hold,
              makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
            ],
          }
        )
      );
      const row = screen.getByTestId('focus-superset-step-h-0');
      fireEvent.press(within(row).getByRole('button'));
      fireEvent(within(row).getByLabelText('kg'), 'focus');
      expect(handlers.onActivateSet).toHaveBeenCalledWith('h-0', 'weight', {
        fields: ['weight', 'duration'],
      });
    });

    it('saves a typed weight before Start on a weighted hold', () => {
      const order: string[] = [];
      handlers.onCommitField.mockImplementation((id: string) =>
        order.push(`commit:${id}`)
      );
      const start = jest.fn((id?: string) => order.push(`start:${id}`));
      const hold = makeExercise('h', 'Weighted Plank', { superset_group: 1 });
      hold.exercise_snapshot = {
        ...hold.exercise_snapshot,
        modality: 'weight_duration',
      };
      render(
        viewElement(
          'h',
          {
            supersetBorders: new Map([
              ['h', { color: '#c8a2ff', isLast: false }],
              ['b', { color: '#c8a2ff', isLast: true }],
            ]),
            activeSetId: 'h-0',
            hold: { ...IDLE_HOLD, start },
          },
          {
            exercises: [
              hold,
              makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
            ],
          }
        )
      );
      const card = screen.getByTestId('focus-superset-round-card');
      fireEvent.changeText(within(card).getByLabelText('kg'), '20');
      fireEvent.press(within(card).getByLabelText('Start hold'));
      expect(handlers.onCommitField).toHaveBeenCalledWith('h-0', {
        weight: 20,
      });
      expect(order).toEqual(['commit:h-0', 'start:h-0']);
    });

    describe('wheels, rest and delete', () => {
      const timed = (modality: string) => {
        const hold = makeExercise('h', 'Weighted Plank', { superset_group: 1 });
        hold.exercise_snapshot = { ...hold.exercise_snapshot, modality };
        return {
          exercises: [
            hold,
            makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
          ],
        };
      };
      const holdBorders = new Map([
        ['h', { color: '#c8a2ff', isLast: false }],
        ['b', { color: '#c8a2ff', isLast: true }],
      ]);
      const list = (id: string) => screen.getByTestId(id);

      beforeEach(() => {
        jest.clearAllMocks();
        useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
      });

      it("picks a hold's seconds on a wheel and starts it from there", () => {
        const start = jest.fn();
        render(
          viewElement(
            'h',
            {
              supersetBorders: holdBorders,
              activeSetId: 'h-0',
              hold: { ...IDLE_HOLD, start },
            },
            timed('duration')
          )
        );
        const card = screen.getByTestId('focus-superset-round-card');
        fireEvent.press(
          within(card).getByRole('button', { name: 'Hold time in seconds' })
        );
        expect(screen.queryByTestId('focus-wheel-reps')).toBeNull();
        fireEvent(list('focus-wheel-seconds'), 'accessibilityAction', {
          nativeEvent: { actionName: 'increment' },
        });
        expect(handlers.onCommitField).toHaveBeenCalledWith('h-0', {
          duration: expect.any(Number),
        });
        fireEvent.press(
          screen.getAllByRole('button', { name: 'Start hold' }).at(-1)!
        );
        expect(start).toHaveBeenCalled();
      });

      it("picks a weighted hold's weight on a wheel", () => {
        render(
          viewElement(
            'h',
            { supersetBorders: holdBorders, activeSetId: 'h-0' },
            timed('weight_duration')
          )
        );
        const card = screen.getByTestId('focus-superset-round-card');
        fireEvent.press(within(card).getByRole('button', { name: 'kg' }));
        expect(list('focus-wheel-weight')).toBeTruthy();
        expect(screen.queryByTestId('focus-wheel-reps')).toBeNull();
        expect(list('focus-wheel-unit')).toBeTruthy();
        expect(list('focus-wheel-seconds')).toBeTruthy();
      });

      it("opens the same wheels from a weighted hold's seconds", () => {
        const start = jest.fn();
        render(
          viewElement(
            'h',
            {
              supersetBorders: holdBorders,
              activeSetId: 'h-0',
              hold: { ...IDLE_HOLD, start },
            },
            timed('weight_duration')
          )
        );
        const card = screen.getByTestId('focus-superset-round-card');
        fireEvent.press(
          within(card).getByRole('button', { name: 'Hold time in seconds' })
        );
        expect(screen.getAllByTestId('focus-wheel-seconds')).toHaveLength(1);
        expect(list('focus-wheel-weight')).toBeTruthy();
        fireEvent.press(
          screen.getAllByRole('button', { name: 'Start hold' })[0]
        );
        expect(start).toHaveBeenCalled();
      });

      it('opens weight and seconds together on a finished hold', () => {
        render(
          viewElement(
            'h',
            {
              supersetBorders: holdBorders,
              activeSetId: 'b-0',
              completedSetIds: { 'h-0': 1 },
            },
            timed('weight_duration')
          )
        );
        const row = screen.getByTestId('focus-superset-step-h-0');
        fireEvent.press(within(row).getByRole('button', { expanded: false }));
        fireEvent.press(within(row).getByRole('button', { name: 'kg' }));
        expect(list('focus-wheel-weight')).toBeTruthy();
        expect(list('focus-wheel-seconds')).toBeTruthy();
      });

      it('deletes the current set, any other set, or the last round', () => {
        render(
          viewElement(
            'a',
            { supersetBorders: borders, activeSetId: 'a-0' },
            superset
          )
        );
        fireEvent.press(screen.getByTestId('focus-set-delete'));
        expect(handlers.onDeleteSet).toHaveBeenLastCalledWith('a-0');
        fireEvent.press(screen.getAllByLabelText('Delete set 2')[0]);
        expect(handlers.onDeleteSet).toHaveBeenLastCalledWith('a-1');
        handlers.onDeleteSet.mockClear();
        fireEvent.press(screen.getByTestId('focus-superset-remove-round'));
        expect(handlers.onDeleteSet.mock.calls).toEqual([['a-1'], ['b-1']]);
      });

      it('keeps a last round that has something logged in it', () => {
        render(
          viewElement(
            'a',
            {
              supersetBorders: borders,
              activeSetId: 'a-0',
              completedSetIds: { 'b-1': 1 },
            },
            superset
          )
        );
        expect(
          screen.getByTestId('focus-superset-remove-round')
        ).toBeDisabled();
      });

      it('shows the round rest and changes it for every member in one tap', () => {
        useActiveWorkoutStore.getState().startWorkout(superset);
        useActiveWorkoutStore.getState().setExerciseRest('a', 90);
        render(
          viewElement(
            'a',
            { supersetBorders: borders, activeSetId: 'a-0' },
            superset
          )
        );
        const row = screen.getByTestId('focus-set-rest-row');
        expect(within(row).getByText('Round Rest')).toBeTruthy();
        expect(within(row).getByText('1:30')).toBeTruthy();
        fireEvent.press(within(row).getByLabelText('Add 15 seconds'));
        expect(within(row).getByText('1:45')).toBeTruthy();
        const rests = useActiveWorkoutStore
          .getState()
          .session!.exercises.map((e) => e.sets.map((s) => s.rest_time));
        expect(rests.slice(0, 2)).toEqual([
          [105, 105],
          [105, 105],
        ]);
        fireEvent.press(screen.getByTestId('focus-set-rest-value'));
        expect(handlers.onPressRest).toHaveBeenCalledWith('a');
      });
    });

    it('shows the page from either member, with no open-alone buttons', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      fireEvent.press(screen.getByTestId('focus-chip-b'));
      expect(screen.getByTestId('focus-superset-page')).toBeTruthy();
      expect(screen.queryByTestId('focus-superset-alone-b')).toBeNull();
      expect(screen.queryByTestId('focus-superset-back')).toBeNull();
    });

    it('lists the steps in order with the round card among them', () => {
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'b-0',
            completedSetIds: { 'a-0': {} },
          },
          superset
        )
      );
      const ids = screen
        .getAllByTestId(/^focus-superset-(step-|round-card)/)
        .map((n) => n.props.testID);
      expect(ids).toEqual([
        'focus-superset-step-a-0',
        'focus-superset-round-card',
        'focus-superset-step-a-1',
        'focus-superset-step-b-1',
      ]);
    });

    it('expands a finished row to amend its values only', () => {
      render(
        viewElement(
          'a',
          {
            supersetBorders: borders,
            activeSetId: 'b-0',
            completedSetIds: { 'a-0': {} },
          },
          superset
        )
      );
      const row = screen.getByTestId('focus-superset-step-a-0');
      fireEvent.press(within(row).getByRole('button'));
      fireEvent.press(within(row).getByLabelText('Reps +'));
      expect(handlers.onCommitField).toHaveBeenCalledWith('a-0', { reps: 1 });
      expect(screen.queryByTestId('focus-superset-unlog-a-0')).toBeNull();
      expect(handlers.onUncomplete).not.toHaveBeenCalled();
    });

    it('keeps a pending row read-only', () => {
      render(
        viewElement(
          'a',
          { supersetBorders: borders, activeSetId: 'a-0' },
          superset
        )
      );
      expect(
        within(screen.getByTestId('focus-superset-step-b-0')).queryByRole(
          'button'
        )
      ).toBeNull();
    });

    it('frames the superset page only while it is not the current one', () => {
      render(
        viewElement(
          'c',
          { supersetBorders: borders, activeSetId: 'c-0' },
          superset
        )
      );
      expect(screen.queryByTestId('focus-away-frame')).toBeNull();
      fireEvent.press(screen.getByTestId('focus-chip-a'));
      expect(
        within(screen.getByTestId('focus-away-frame')).getByTestId(
          'focus-superset-page'
        )
      ).toBeTruthy();
      expect(screen.getByTestId('focus-superset-log')).toBeTruthy();
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.queryByTestId('focus-away-frame')).toBeNull();
    });

    describe('with a timed hold member', () => {
      const plank = (id: string, setCount: number) =>
        makeExercise(id, 'Plank', {
          superset_group: 2,
          exercise_snapshot: {
            name: 'Plank',
            modality: 'duration',
            images: [],
          },
          sets: Array.from({ length: setCount }, (_, i) => ({
            id: `${id}-${i}`,
            set_number: i + 1,
            set_type: 'normal',
            weight: null,
            reps: null,
            duration: 45,
          })),
        });
      const holdSession = (plankSets: number, curlSets: number) =>
        ({
          exercises: [
            plank('p', plankSets),
            makeExercise('q', 'Curl', {
              superset_group: 2,
              sets: Array.from({ length: curlSets }, (_, i) => ({
                id: `q-${i}`,
                set_number: i + 1,
                set_type: 'normal',
                weight: null,
                reps: null,
              })),
            }),
          ],
        }) as any;
      const holdBorders = new Map([
        ['p', { color: '#f0a060', isLast: false }],
        ['q', { color: '#f0a060', isLast: true }],
      ]);

      it('moves the superset in front before a hold started early', () => {
        const doExerciseNow = jest.fn();
        useActiveWorkoutStore.setState({ doExerciseNow } as never);
        const start = jest.fn();
        const base = holdSession(2, 2);
        render(
          viewElement(
            'c',
            { activeSetId: 'c-0', hold: { ...IDLE_HOLD, start } },
            {
              ...base,
              exercises: [makeExercise('c', 'Deadlift'), ...base.exercises],
            }
          )
        );
        fireEvent.press(screen.getByTestId('focus-chip-p'));
        fireEvent.press(screen.getByTestId('focus-hold-start'));
        expect(doExerciseNow).toHaveBeenCalledWith('p');
        expect(start).toHaveBeenCalledWith('p-0');
        expect(doExerciseNow.mock.invocationCallOrder[0]).toBeLessThan(
          start.mock.invocationCallOrder[0]
        );
      });

      it('runs the superset on its one page, with Start hold in the round card', () => {
        const start = jest.fn();
        render(
          viewElement(
            'p',
            {
              supersetBorders: holdBorders,
              activeSetId: 'p-0',
              hold: { ...IDLE_HOLD, entryId: 'p', setId: 'p-0', start },
            },
            holdSession(2, 2)
          )
        );
        expect(screen.getByTestId('focus-superset-page')).toBeTruthy();
        const card = screen.getByTestId('focus-superset-round-card');
        expect(within(card).getByTestId('focus-hold-ready')).toBeTruthy();
        // The hold card replaces Log set and the reps stepper.
        expect(screen.queryByTestId('focus-superset-log')).toBeNull();
        expect(within(card).queryByLabelText('Reps +')).toBeNull();
        fireEvent.press(within(card).getByLabelText('Start hold'));
        expect(start).toHaveBeenCalledWith(undefined);
      });

      it('shows a pending hold row as its planned time', () => {
        render(
          viewElement(
            'p',
            { supersetBorders: holdBorders, activeSetId: 'p-0' },
            holdSession(2, 2)
          )
        );
        expect(
          within(screen.getByTestId('focus-superset-step-p-1')).getByText('45s')
        ).toBeTruthy();
      });

      it('runs the hold in the round card while it counts', () => {
        render(
          viewElement(
            'p',
            {
              supersetBorders: holdBorders,
              activeSetId: 'p-0',
              hold: {
                ...IDLE_HOLD,
                phase: 'running',
                entryId: 'p',
                setId: 'p-0',
                targetSec: 45,
                startedAt: Date.now(),
              },
            },
            holdSession(2, 2)
          )
        );
        const card = screen.getByTestId('focus-superset-round-card');
        expect(within(card).getByTestId('focus-hold-panel')).toBeTruthy();
        expect(within(card).getByText(/^Set 1 · Holding$/)).toBeTruthy();
      });

      it('changes the planned length from the round card', () => {
        render(
          viewElement(
            'p',
            {
              supersetBorders: holdBorders,
              activeSetId: 'p-0',
              hold: { ...IDLE_HOLD, entryId: 'p', setId: 'p-0', targetSec: 45 },
            },
            holdSession(2, 2)
          )
        );
        fireEvent.press(screen.getByLabelText('Increase hold time'));
        expect(handlers.onCommitField).toHaveBeenCalledWith('p-0', {
          duration: 50,
        });
      });

      it('adds a round to every member when their sets match', () => {
        render(
          viewElement(
            'p',
            { supersetBorders: holdBorders, activeSetId: 'p-0' },
            holdSession(2, 2)
          )
        );
        fireEvent.press(screen.getByText('Add round'));
        expect(handlers.onAddSet).toHaveBeenCalledTimes(2);
        expect(handlers.onAddSet).toHaveBeenCalledWith('p');
        expect(handlers.onAddSet).toHaveBeenCalledWith('q');
      });

      it('tops the short member up to the longest when sets differ', () => {
        render(
          viewElement(
            'p',
            { supersetBorders: holdBorders, activeSetId: 'p-0' },
            holdSession(3, 1)
          )
        );
        fireEvent.press(screen.getByText('Match sets to 3 rounds'));
        expect(handlers.onAddSet).toHaveBeenCalledTimes(2);
        expect(handlers.onAddSet).toHaveBeenNthCalledWith(1, 'q');
        expect(handlers.onAddSet).toHaveBeenNthCalledWith(2, 'q');
      });
    });
  });

  describe('away frame', () => {
    const cardio = makeExercise('d', 'Running', {
      exercise_snapshot: {
        name: 'Running',
        modality: 'duration_distance',
        images: [],
      },
      sets: [
        {
          id: 'd-0',
          set_number: 1,
          set_type: 'normal',
          weight: null,
          reps: null,
        },
      ],
    });

    it('frames a viewed cardio page, and not the current one', () => {
      const cardioSession = {
        exercises: [makeExercise('a', 'Bench Press'), cardio],
      };
      render(viewElement('a', { activeSetId: 'a-0' }, cardioSession));
      expect(screen.queryByTestId('focus-away-frame')).toBeNull();
      fireEvent.press(screen.getByTestId('focus-chip-d'));
      expect(screen.getByTestId('focus-away-frame')).toBeTruthy();
    });
  });

  it('opens on the first exercise when nothing is active', () => {
    render(viewElement(null));
    expect(shownName()).toBe('Bench Press');
  });

  it('jumps to an exercise from its chip and labels the chips for screen readers', () => {
    render(viewElement('a'));
    expect(
      screen.getByLabelText('Exercise 3 of 3, Deadlift, not started')
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    expect(shownName()).toBe('Deadlift');
  });

  it('pages through the numbered chips', () => {
    render(viewElement('a'));
    expect(shownName()).toBe('Bench Press');
    fireEvent.press(screen.getByLabelText(/^Exercise 2 of 3/));
    expect(shownName()).toBe('Squat');
    fireEvent.press(screen.getByLabelText(/^Exercise 3 of 3/));
    expect(shownName()).toBe('Deadlift');
    fireEvent.press(screen.getByLabelText(/^Exercise 2 of 3/));
    expect(shownName()).toBe('Squat');
  });

  it('reports the exercise on show for the header pill', () => {
    const onSelectedIndexChange = jest.fn();
    render(viewElement('a', { onSelectedIndexChange }));
    expect(onSelectedIndexChange).toHaveBeenLastCalledWith(0);
    fireEvent.press(screen.getByLabelText(/^Exercise 3 of 3/));
    expect(onSelectedIndexChange).toHaveBeenLastCalledWith(2);
  });

  it('pages with the swipe gesture: left for next, right for previous, none for a short drag', () => {
    render(viewElement('b'));
    act(() => capturedPan.onEnd?.({ translationX: -120, velocityX: 0 }));
    expect(shownName()).toBe('Deadlift');
    act(() => capturedPan.onEnd?.({ translationX: 10, velocityX: 0 }));
    expect(shownName()).toBe('Deadlift');
    act(() => capturedPan.onEnd?.({ translationX: 120, velocityX: 0 }));
    expect(shownName()).toBe('Squat');
    act(() => capturedPan.onEnd?.({ translationX: 120, velocityX: 0 }));
    expect(shownName()).toBe('Bench Press');
    // Already first: another right swipe stays put.
    act(() => capturedPan.onEnd?.({ translationX: 120, velocityX: 0 }));
    expect(shownName()).toBe('Bench Press');
  });

  it('hides the keyboard and clears the focused set on every page change', () => {
    render(viewElement('a'));
    expect(handlers.onDismissKeyboard).not.toHaveBeenCalled();
    fireEvent.press(screen.getByLabelText(/^Exercise 2 of 3/));
    expect(handlers.onDismissKeyboard).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    expect(handlers.onDismissKeyboard).toHaveBeenCalledTimes(2);
    act(() => capturedPan.onEnd?.({ translationX: 120, velocityX: 0 }));
    expect(handlers.onDismissKeyboard).toHaveBeenCalledTimes(3);
  });

  it('shows a requested exercise at once, even within the manual-move grace', () => {
    const { rerender } = render(viewElement('a'));
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    expect(shownName()).toBe('Deadlift');

    rerender(viewElement('a', { showRequest: { id: 'b', seq: 1 } }));
    expect(shownName()).toBe('Squat');

    // The same request again (same seq) does not pull the lifter back.
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    rerender(viewElement('a', { showRequest: { id: 'b', seq: 1 } }));
    expect(shownName()).toBe('Deadlift');

    // A new request does, and it ends the grace so following works again.
    rerender(viewElement('a', { showRequest: { id: 'b', seq: 2 } }));
    expect(shownName()).toBe('Squat');
    rerender(viewElement('c', { showRequest: { id: 'b', seq: 2 } }));
    expect(shownName()).toBe('Deadlift');
  });

  it('ignores a request for an exercise that is gone', () => {
    const { rerender } = render(viewElement('b'));
    rerender(viewElement('b', { showRequest: { id: 'zzz', seq: 1 } }));
    expect(shownName()).toBe('Squat');
  });

  it('follows the active set to another exercise', () => {
    const { rerender } = render(viewElement('a'));
    rerender(viewElement('b'));
    expect(shownName()).toBe('Squat');
    expect(screen.queryByTestId('focus-now-banner')).toBeNull();
  });

  describe('after a manual move', () => {
    let now = 1_000_000;
    beforeEach(() => {
      now = 1_000_000;
      jest.spyOn(Date, 'now').mockImplementation(() => now);
    });
    afterEach(() => jest.restoreAllMocks());

    it('stays put within the grace period and offers a way back', () => {
      const nowBanner = {
        exerciseName: 'Bench Press',
        setNumber: 1,
        setCount: 2,
        load: null,
      };
      const { rerender } = render(viewElement('a', { nowBanner }));
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      expect(screen.getByTestId('focus-now-banner')).toBeTruthy();

      now += FOCUS_FOLLOW_GRACE_MS - 1000;
      rerender(viewElement('b', { nowBanner }));
      expect(shownName()).toBe('Deadlift');

      fireEvent.press(screen.getByTestId('focus-now-banner'));
      expect(shownName()).toBe('Squat');
      expect(screen.queryByTestId('focus-now-banner')).toBeNull();
    });

    it('follows a log made in the shown exercise even within the grace', () => {
      const { rerender } = render(
        viewElement('a', { activeSetId: 'a-0', completedSetIds: {} })
      );
      // The lifter taps back to the exercise they are working in.
      fireEvent.press(screen.getByTestId('focus-chip-b'));
      fireEvent.press(screen.getByTestId('focus-chip-a'));
      expect(shownName()).toBe('Bench Press');

      // Logging A's set moves the cursor on to its superset partner B.
      rerender(
        viewElement('b', {
          activeSetId: 'b-0',
          completedSetIds: { 'a-0': 1 },
        })
      );
      expect(shownName()).toBe('Squat');
    });

    it('still stays put when the log was made in another exercise', () => {
      const { rerender } = render(
        viewElement('a', { activeSetId: 'a-0', completedSetIds: {} })
      );
      fireEvent.press(screen.getByTestId('focus-chip-c'));
      rerender(
        viewElement('b', {
          activeSetId: 'b-0',
          completedSetIds: { 'a-0': 1 },
        })
      );
      expect(shownName()).toBe('Deadlift');
    });

    it('follows again once the grace period has passed', () => {
      const { rerender } = render(viewElement('a'));
      fireEvent.press(screen.getByTestId('focus-chip-c'));

      now += FOCUS_FOLLOW_GRACE_MS + 1;
      rerender(viewElement('b'));
      expect(shownName()).toBe('Squat');
    });
  });

  it.each([
    ['expanded', 'expanded'],
    ['minimized', 'minimized'],
  ] as const)(
    'starts the media %s per the setting and toggles it for the session',
    (preference, shown) => {
      useAppPreferencesStore.getState().setFocusMediaDefault(preference);
      render(viewElement('a'));
      expect(screen.getByTestId('media-state').props.children).toBe(shown);

      fireEvent.press(screen.getByTestId('media-toggle'));
      const flipped = shown === 'expanded' ? 'minimized' : 'expanded';
      expect(screen.getByTestId('media-state').props.children).toBe(flipped);

      // The choice survives moving to another exercise.
      fireEvent.press(screen.getByLabelText(/^Exercise 2 of 3/));
      expect(screen.getByTestId('media-state').props.children).toBe(flipped);
    }
  );

  it('opens the exercise menu from the overflow button', () => {
    render(viewElement('b'));
    fireEvent.press(screen.getByLabelText('More options for Squat'));
    expect(handlers.onPressOverflow).toHaveBeenCalledWith('b');
  });

  it('offers Swap for the shown exercise', () => {
    render(viewElement('b'));
    fireEvent.press(screen.getByLabelText('Swap Squat'));
    expect(handlers.onSwap).toHaveBeenCalledWith('b');
  });

  it('shows the best set and no muscle or equipment tags', () => {
    mockUseExerciseStats.mockReturnValue({
      data: { bestSet: { weight: 40, reps: 8 }, recentSessions: [] },
    });
    render(viewElement('a'));
    expect(screen.queryByText('Chest')).toBeNull();
    expect(screen.queryByText('Barbell')).toBeNull();
    expect(screen.getByLabelText('Best 40 × 8')).toBeTruthy();
  });

  describe('recent sessions', () => {
    const session = (entryDate: string, weight: number, reps: number) => ({
      entryDate,
      sets: [{ setNumber: 1, setType: 'normal', weight, reps }],
    });
    const history = {
      data: {
        bestSet: null,
        recentSessions: [
          session('2025-03-22', 62.5, 8),
          session('2025-03-15', 60, 8),
          session('2025-03-08', 60, 7),
          session('2025-03-01', 55, 8),
        ],
      },
    };

    it('lists the last three with a line over all of them, oldest first', () => {
      mockUseExerciseStats.mockReturnValue(history);
      render(viewElement('a'));
      expect(screen.getAllByTestId('focus-recent-row')).toHaveLength(3);
      expect(screen.getByText('62.5×8')).toBeTruthy();
      expect(screen.queryByText('55×8')).toBeNull();
      expect(screen.getByTestId('focus-recent-trend')).toHaveProp(
        'accessibilityLabel',
        'Top weight, oldest to newest: 55 kg, 60 kg, 60 kg, 62.5 kg'
      );
      fireEvent.press(screen.getByTestId('focus-recent-toggle'));
      expect(screen.queryByTestId('focus-recent-row')).toBeNull();
    });

    it('draws no line for a single session and nothing with no history', () => {
      mockUseExerciseStats.mockReturnValue({
        data: { bestSet: null, recentSessions: [session('2025-03-22', 60, 8)] },
      });
      const { rerender } = render(viewElement('a'));
      expect(screen.getAllByTestId('focus-recent-row')).toHaveLength(1);
      expect(screen.queryByTestId('focus-recent-trend')).toBeNull();
      mockUseExerciseStats.mockReturnValue({ data: undefined });
      rerender(viewElement('b'));
      expect(screen.queryByTestId('focus-recent-sessions')).toBeNull();
    });

    it('goes away with the Previous values setting', () => {
      mockUseExerciseStats.mockReturnValue(history);
      useAppPreferencesStore.setState({ focusShowPrevious: false });
      render(viewElement('a'));
      expect(screen.queryByTestId('focus-recent-sessions')).toBeNull();
    });
  });

  describe('recentSessionTrend', () => {
    const day = (entryDate: string, ...sets: object[]) => ({
      entryDate,
      sets: sets.map((set, i) => ({
        setNumber: i + 1,
        setType: 'normal',
        weight: null,
        reps: null,
        ...set,
      })) as any,
    });

    it('takes the best working set, leaving out warm-ups and empty days', () => {
      expect(
        recentSessionTrend(
          [
            day(
              '2025-03-03',
              { setType: 'warmup', weight: 90, reps: 1 },
              { weight: 60, reps: 8 },
              { weight: 65, reps: 5 }
            ),
            day('2025-03-02', { reps: 8 }),
            day('2025-03-01', { weight: 50, reps: 8 }),
          ],
          'weight_reps'
        )
      ).toEqual({
        metric: 'weight',
        points: [
          { date: '2025-03-01', value: 50 },
          { date: '2025-03-03', value: 65 },
        ],
      });
    });

    it('plots what changed when the weight stayed the same', () => {
      const lift = [
        day('2025-03-02', { weight: 60, reps: 10 }),
        day('2025-03-01', { weight: 60, reps: 8 }),
      ];
      expect(recentSessionTrend(lift, 'weight_reps')?.metric).toBe('reps');
      const hold = [
        day('2025-03-02', { weight: 10, duration: 45 }),
        day('2025-03-01', { weight: 10, duration: 40 }),
      ];
      expect(recentSessionTrend(hold, 'weight_duration')).toEqual({
        metric: 'duration',
        points: [
          { date: '2025-03-01', value: 40 },
          { date: '2025-03-02', value: 45 },
        ],
      });
      // Nothing changed at all: a level line of the weight.
      expect(
        recentSessionTrend([lift[0], lift[0]], 'weight_reps')?.metric
      ).toBe('weight');
    });

    it('falls back to reps without weights, and is null under two points', () => {
      const days = [
        day('2025-03-02', { reps: 12 }),
        day('2025-03-01', { reps: 10 }),
      ];
      expect(recentSessionTrend(days, 'reps_only')?.metric).toBe('reps');
      expect(recentSessionTrend(days.slice(1), 'reps_only')).toBeNull();
    });
  });

  describe('restored list-view controls', () => {
    it('keeps the rest chip, last time text and heart rate out of the title area', () => {
      mockUseLiveHeartRate.mockReturnValue(141);
      render(viewElement('b'));
      expect(screen.queryByLabelText(/^Rest /)).toBeNull();
      expect(screen.queryByText(/^Last time /)).toBeNull();
      expect(screen.queryByText('141 bpm')).toBeNull();
      mockUseLiveHeartRate.mockReset().mockReturnValue(null);
    });

    it('hides the rest chip for a one-set cardio exercise, which logs in a form', () => {
      const cardio = makeExercise('d', 'Running', {
        exercise_snapshot: {
          name: 'Running',
          modality: 'duration_distance',
          images: [],
        },
        sets: [
          {
            id: 'd-0',
            set_number: 1,
            set_type: 'normal',
            weight: null,
            reps: null,
          },
        ],
      });
      render(viewElement('d', {}, { exercises: [cardio] }));
      expect(screen.queryByLabelText(/^Rest /)).toBeNull();
    });

    it('keeps the note editor closed until the menu opens it or a note exists', () => {
      const { rerender } = render(viewElement('a'));
      expect(screen.queryByLabelText('Notes for Bench Press')).toBeNull();

      rerender(viewElement('a', { noteEditorEntryId: 'a' }));
      expect(screen.getByLabelText('Notes for Bench Press')).toBeTruthy();

      rerender(viewElement('a', { noteEditorEntryId: 'b' }));
      expect(screen.queryByLabelText('Notes for Bench Press')).toBeNull();

      rerender(
        viewElement(
          'a',
          {},
          {
            exercises: [
              makeExercise('a', 'Bench Press', { notes: 'Pause reps' }),
            ],
          }
        )
      );
      expect(screen.getByLabelText('Notes for Bench Press').props.value).toBe(
        'Pause reps'
      );
    });

    it('commits a typed exercise note on blur', () => {
      render(viewElement('a', { noteEditorEntryId: 'a' }));
      const field = screen.getByLabelText('Notes for Bench Press');
      fireEvent.changeText(field, 'Slow eccentric');
      fireEvent(field, 'blur');
      expect(handlers.onCommitExerciseNote).toHaveBeenCalledWith(
        'a',
        'Slow eccentric'
      );
    });

    it('draws the plates for a barbell exercise once a weight is set', () => {
      const withWeight = makeExercise('a', 'Bench Press');
      withWeight.sets[0].weight = 100;
      const { rerender } = render(viewElement('a'));
      expect(screen.queryByTestId('plate-graphic')).toBeNull();

      rerender(viewElement('a', {}, { exercises: [withWeight] }));
      expect(screen.getByTestId('plate-graphic').props.children).toBe(
        'plates:100'
      );
    });

    it('opens the plate calculator for the active set from the plate strip', () => {
      const onOpenPlateCalculator = jest.fn();
      const withWeight = makeExercise('a', 'Bench Press');
      withWeight.sets[0].weight = 100;
      render(
        viewElement(
          'a',
          { onOpenPlateCalculator, activeSetId: 'a-1' },
          { exercises: [withWeight] }
        )
      );
      fireEvent.press(screen.getByTestId('plate-graphic'));
      expect(onOpenPlateCalculator).toHaveBeenCalledWith('a-1', 100);
    });

    it("opens the plate calculator on the current set's weight, not another set's", () => {
      const onOpenPlateCalculator = jest.fn();
      const ex = makeExercise('a', 'Bench Press');
      ex.sets[0].weight = 175; // logged earlier
      ex.sets[1].weight = 85; // the set the card is on
      render(
        viewElement(
          'a',
          {
            onOpenPlateCalculator,
            activeSetId: null,
            completedSetIds: { 'a-0': 1 },
          },
          { exercises: [ex] }
        )
      );
      expect(screen.getByTestId('plate-graphic').props.children).toBe(
        'plates:85'
      );
      fireEvent.press(screen.getByTestId('plate-graphic'));
      expect(onOpenPlateCalculator).toHaveBeenCalledWith('a-1', 85);
    });

    it('draws no plates for a non-barbell exercise', () => {
      const dumbbell = makeExercise('a', 'Curl');
      dumbbell.exercise_snapshot.equipment = ['dumbbell'];
      dumbbell.sets[0].weight = 20;
      render(viewElement('a', {}, { exercises: [dumbbell] }));
      expect(screen.queryByTestId('plate-graphic')).toBeNull();
    });
  });

  it('keeps Swap and the menu beside the name with and without pictures', () => {
    const { rerender } = render(viewElement('a'));
    // No pictures: the preview stays collapsed and the title block stands alone.
    expect(screen.getAllByLabelText('Swap Bench Press').length).toBeGreaterThan(
      0
    );
    const withPicture = makeExercise('a', 'Bench Press');
    withPicture.exercise_snapshot.images = ['a.jpg'];
    rerender(
      viewElement(
        'a',
        { getImageSource: () => ({ uri: 'https://img/a.jpg', headers: {} }) },
        { exercises: [withPicture] }
      )
    );
    expect(screen.getAllByLabelText('Swap Bench Press').length).toBeGreaterThan(
      0
    );
  });

  it("passes last session's sets to the set editor, warm-ups paired with warm-ups", () => {
    mockUseExerciseStats.mockReturnValue({
      data: {
        bestSet: null,
        recentSessions: [
          {
            entryDate: '2025-03-01',
            sets: [
              { setNumber: 1, setType: 'warmup', weight: 20, reps: 10 },
              { setNumber: 2, setType: 'normal', weight: 40, reps: 7 },
            ],
          },
        ],
      },
    });
    render(viewElement('a'));
    // Two working sets today, one working set last time.
    expect(screen.getByTestId('focus-previous-sets').props.children).toBe(
      '[40,null]'
    );
  });

  it('keeps every exercise history tracked, not just the shown one', () => {
    render(viewElement('a'));
    const ids = mockUseExerciseStats.mock.calls.map((call) => call[0]);
    expect(new Set(ids)).toEqual(new Set(['x-a', 'x-b', 'x-c']));
  });
  describe('focusing the current set once an exercise has started', () => {
    // Pictures so the demo is a real choice; makeExercise has none.
    const withPictures = (id: string, name: string) =>
      makeExercise(id, name, {
        exercise_snapshot: {
          name,
          images: ['p.jpg'],
          primary_muscles: [],
          equipment: [],
        },
      });
    const picSession = {
      exercises: [withPictures('a', 'Bench Press'), withPictures('b', 'Squat')],
    } as any;
    // The scroll view mock fills this ref on mount with its own instance.
    const scrollRef: { current: any } = { current: null };
    const scrollTo = () => scrollRef.current.scrollTo as jest.Mock;
    const startedProps = {
      completedSetIds: { 'a-0': 1 },
      activeSetId: 'a-1',
      scrollRef,
      // The footer covers the bottom 100 pt of the scroll view.
      scrollContentStyle: { paddingBottom: 100 },
    };
    const layoutScrollView = (height: number) =>
      fireEvent(
        screen
          .UNSAFE_getAllByType(ScrollView)
          .find((node) => !node.props.horizontal)!,
        'layout',
        {
          nativeEvent: { layout: { x: 0, y: 0, width: 390, height } },
        }
      );
    let rafSpy: jest.SpyInstance;
    const mediaState = () => screen.getByTestId('media-state').props.children;

    beforeEach(() => {
      rafSpy = jest
        .spyOn(global, 'requestAnimationFrame')
        .mockImplementation((cb) => {
          cb(0);
          return 0;
        });
      useAppPreferencesStore.getState().setFocusMediaDefault('expanded');
    });
    afterEach(() => rafSpy.mockRestore());

    it('keeps the demo per the preference before any set is logged', () => {
      render(viewElement('a', { activeSetId: 'a-0', scrollRef }, picSession));
      expect(mediaState()).toBe('expanded');
      // No vertical scroll (the chip strip may centre itself horizontally).
      expect(
        scrollTo().mock.calls.filter(([arg]) => arg.y !== undefined)
      ).toEqual([]);
    });

    it('minimizes the demo and scrolls to the current set once the first set is logged', () => {
      const { rerender } = render(
        viewElement('a', { activeSetId: 'a-0', scrollRef }, picSession)
      );
      layoutScrollView(700);
      rerender(viewElement('a', startedProps, picSession));
      expect(mediaState()).toBe('minimized');
      // The whole card fits above the footer: the header stays where it is.
      expect(scrollTo()).toHaveBeenLastCalledWith({ y: 0, animated: true });
      // The stored preference is untouched.
      expect(useAppPreferencesStore.getState().focusMediaDefault).toBe(
        'expanded'
      );
    });

    it.each([
      // Scrolls just enough for the card to clear the footer, header in view.
      [400, 208],
      // The header would be lost: scroll to the card top instead.
      [300, 292],
    ])(
      'scrolls only as far as the card needs (viewport %d)',
      (height, expected) => {
        const { rerender } = render(
          viewElement('a', { activeSetId: 'a-0', scrollRef }, picSession)
        );
        layoutScrollView(height);
        rerender(viewElement('a', startedProps, picSession));
        expect(scrollTo()).toHaveBeenLastCalledWith({
          y: expected,
          animated: true,
        });
      }
    );

    it('scrolls past the title block rather than stopping part-way down it', () => {
      const { rerender } = render(
        viewElement('a', { activeSetId: 'a-0', scrollRef }, picSession)
      );
      layoutScrollView(400);
      fireEvent(screen.getByTestId('focus-title-block'), 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 220 } },
      });
      rerender(viewElement('a', startedProps, picSession));
      // 208 would cut the title; on to the table header at 250 - 8.
      expect(scrollTo()).toHaveBeenLastCalledWith({ y: 242, animated: true });
    });

    it('lets a hand enlarge stand on a started exercise until it is left, without saving it', () => {
      render(viewElement('a', startedProps, picSession));
      layoutScrollView(700);
      expect(mediaState()).toBe('minimized');
      fireEvent.press(screen.getByTestId('media-toggle'));
      expect(mediaState()).toBe('expanded');
      expect(useAppPreferencesStore.getState().focusMediaDefault).toBe(
        'expanded'
      );
      fireEvent.press(screen.getByTestId('media-toggle'));
      expect(useAppPreferencesStore.getState().focusMediaDefault).toBe(
        'expanded'
      );
      fireEvent.press(screen.getByTestId('media-toggle'));
      expect(mediaState()).toBe('expanded');

      // Away to a not-started exercise: its own demo, per the setting.
      fireEvent.press(screen.getByLabelText(/^Exercise 2 of 2/));
      expect(screen.getByTestId('focus-away-frame')).toBeTruthy();
      // Back on the started one: minimized again, scrolled to the set.
      scrollTo().mockClear();
      fireEvent.press(screen.getByLabelText(/^Exercise 1 of 2/));
      expect(mediaState()).toBe('minimized');
      expect(scrollTo()).toHaveBeenCalledWith({ y: 0, animated: true });
    });

    it('still toggles the demo by hand before the exercise has started', () => {
      render(viewElement('a', { activeSetId: 'a-0', scrollRef }, picSession));
      fireEvent.press(screen.getByTestId('media-toggle'));
      expect(mediaState()).toBe('minimized');
      fireEvent.press(screen.getByTestId('media-toggle'));
      expect(mediaState()).toBe('expanded');
    });

    it('leaves an exercise without pictures alone', () => {
      // No pictures: nothing to minimize, and the stored preference is kept.
      render(viewElement('a', { ...startedProps }));
      expect(useAppPreferencesStore.getState().focusMediaDefault).toBe(
        'expanded'
      );
    });
  });
});

describe('swipePageDelta', () => {
  it('turns the page on a long drag or a fast flick', () => {
    expect(swipePageDelta(-80, 0)).toBe(1);
    expect(swipePageDelta(80, 0)).toBe(-1);
    expect(swipePageDelta(-30, -900)).toBe(1);
    expect(swipePageDelta(30, 900)).toBe(-1);
  });

  it('ignores short or slow drags', () => {
    expect(swipePageDelta(-40, -200)).toBe(0);
    expect(swipePageDelta(10, 2000)).toBe(0);
    expect(swipePageDelta(0, 0)).toBe(0);
  });
});

describe('shouldFollowActive', () => {
  it('follows with no manual move, or after the grace period', () => {
    expect(shouldFollowActive(null, 5)).toBe(true);
    expect(shouldFollowActive(0, FOCUS_FOLLOW_GRACE_MS)).toBe(true);
    expect(shouldFollowActive(0, FOCUS_FOLLOW_GRACE_MS - 1)).toBe(false);
  });
});

describe('summarizePlan', () => {
  const sets = [
    { id: 1, set_type: 'warmup' },
    { id: 2, set_type: 'normal' },
    { id: 3, set_type: 'normal' },
  ];
  it('counts working sets when they plan the same reps', () => {
    expect(
      summarizePlan(sets, {
        '2': { weight: 1, reps: 10 },
        '3': { weight: 1, reps: 10 },
      })
    ).toEqual({ sets: 2, reps: 10 });
  });
  it('is null when reps differ or are unplanned', () => {
    expect(
      summarizePlan(sets, {
        '2': { weight: 1, reps: 10 },
        '3': { weight: 1, reps: 8 },
      })
    ).toBeNull();
    expect(summarizePlan(sets, {})).toBeNull();
  });
});

describe('formatLastTimeSets', () => {
  const set = (over: Record<string, unknown>) =>
    ({ setNumber: 1, setType: 'normal', ...over }) as never;

  it('keeps 1.25 kg plate steps exact and lb values free of noise', () => {
    const sets = [set({ weight: 61.25, reps: 5 })];
    expect(formatLastTimeSets(sets, 'kg', 'weight_reps')).toEqual(['61.25×5']);
    // 46.49 kg is 102.5 lb once restored to the stored precision.
    expect(
      formatLastTimeSets(
        [set({ weight: 46.49, reps: 5 })],
        'lbs',
        'weight_reps'
      )
    ).toEqual(['102.5×5']);
  });

  it('lists working sets in the display unit', () => {
    expect(
      formatLastTimeSets(
        [
          set({ setType: 'warmup', weight: 20, reps: 10 }),
          set({ weight: 40, reps: 7 }),
          set({ weight: null, reps: 12 }),
        ],
        'kg',
        'weight_reps'
      )
    ).toEqual(['40×7', '12']);
    expect(formatLastTimeSets(undefined, 'kg', 'weight_reps')).toEqual([]);
  });

  it('shows a plain hold as its duration', () => {
    expect(
      formatLastTimeSets(
        [set({ duration: 45 }), set({ duration: 90 })],
        'kg',
        'duration'
      )
    ).toEqual(['45s', '1:30']);
  });

  it('shows a weighted hold as load and duration', () => {
    expect(
      formatLastTimeSets(
        [set({ weight: 20, duration: 45 }), set({ weight: 20 })],
        'kg',
        'weight_duration'
      )
    ).toEqual(['20×45s', '20']);
    expect(
      formatLastTimeSets(
        [set({ weight: 20, duration: 45 })],
        'lbs',
        'weight_duration'
      )
    ).toEqual(['44.1×45s']);
  });

  it('shows cardio as duration and distance in the distance unit', () => {
    const sets = [set({ duration: 1800, distance: 5 })];
    expect(formatLastTimeSets(sets, 'kg', 'duration_distance', 'km')).toEqual([
      '30:00 · 5 km',
    ]);
    expect(
      formatLastTimeSets(sets, 'kg', 'duration_distance', 'miles')
    ).toEqual(['30:00 · 3.11 mi']);
    expect(
      formatLastTimeSets([set({ distance: 5 })], 'kg', 'duration_distance')
    ).toEqual(['5 km']);
  });

  it('shows a carry as load and distance in metres or yards', () => {
    const sets = [set({ weight: 40, distance: 0.05 })];
    expect(formatLastTimeSets(sets, 'kg', 'weight_distance', 'km')).toEqual([
      '40×50 m',
    ]);
    expect(formatLastTimeSets(sets, 'kg', 'weight_distance', 'miles')).toEqual([
      '40×54.7 yd',
    ]);
    expect(
      formatLastTimeSets([set({ distance: 0.05 })], 'kg', 'weight_distance')
    ).toEqual(['50 m']);
  });

  it('drops sets with nothing to show and caps the list at five', () => {
    expect(
      formatLastTimeSets(
        [set({}), set({ weight: null, reps: null })],
        'kg',
        'duration'
      )
    ).toEqual([]);
    expect(
      formatLastTimeSets(
        Array.from({ length: 7 }, (_, i) => set({ reps: i + 1 })),
        'kg',
        'weight_reps'
      )
    ).toEqual(['1', '2', '3', '4', '5']);
  });
});

describe('ActiveWorkoutFocusView at a gym', () => {
  const atHome = () =>
    useActiveWorkoutStore.setState({
      sessionId: 'session-1',
      session: { id: 'session-1', gym_id: 'home', exercises: [] } as never,
    });
  beforeEach(() => {
    mockUseExerciseStats.mockReturnValue({ data: undefined });
  });
  afterEach(() => __resetActiveWorkoutStoreForTests());

  it('marks the exercise on screen and swaps it for today', () => {
    atHome();
    const onSeeAlternatives = jest.fn();
    render(viewElement('a', { activeSetId: 'a-0', onSeeAlternatives }));
    expect(screen.getByText(/^Not at /)).toBeTruthy();
    fireEvent.press(screen.getByText('Swap for today'));
    expect(onSeeAlternatives).toHaveBeenCalledWith('a');
  });

  it('marks a previewed exercise', () => {
    atHome();
    // A preview shows while a hold runs on another exercise.
    const hold = {
      ...IDLE_HOLD,
      phase: 'running' as const,
      entryId: 'a',
      setId: 'a-0',
      targetSec: 13,
      startedAt: 0,
    };
    render(viewElement('a', { activeSetId: 'a-0', hold }));
    fireEvent.press(screen.getByTestId('focus-chip-c'));
    const preview = screen.getByTestId('focus-exercise-preview');
    expect(within(preview).getByText(/^Not at /)).toBeTruthy();
  });

  it('marks every member of a superset', () => {
    atHome();
    const superset = {
      exercises: [
        makeExercise('a', 'Triceps Pushdown', { superset_group: 1 }),
        makeExercise('b', 'Lateral Raise', { superset_group: 1 }),
      ],
    };
    const borders = new Map([
      ['a', { color: '#c8a2ff', isLast: false }],
      ['b', { color: '#c8a2ff', isLast: true }],
    ]);
    render(
      viewElement(
        'a',
        { supersetBorders: borders, activeSetId: 'a-0' },
        superset
      )
    );
    expect(screen.getAllByText(/^Not at /)).toHaveLength(2);
  });
});
