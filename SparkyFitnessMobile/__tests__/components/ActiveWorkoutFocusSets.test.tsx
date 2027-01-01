import React from 'react';
import { Dimensions, StyleSheet } from 'react-native';
import {
  act,
  render,
  fireEvent,
  screen,
  within,
} from '@testing-library/react-native';
import type { KeypadTarget } from '../../src/hooks/useNumericKeypadField';
import WorkoutKeypad, {
  WorkoutKeypadContext,
} from '../../src/components/WorkoutKeypad';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { formatFocusWeight } from '../../src/utils/focusView';
import ActiveWorkoutFocusSets from '../../src/components/ActiveWorkoutFocusSets';
import { FocusLogLockContext } from '../../src/components/focusLogLock';
import {
  __resetActiveWorkoutStoreForTests,
  useActiveWorkoutStore,
} from '../../src/stores/activeWorkoutStore';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import type {
  ExerciseRecentSessionSet,
  PresetSessionResponse,
} from '@workspace/shared';
import type {
  AssumedSetValues,
  WorkoutCardExercise,
  WorkoutCardSet,
} from '../../src/utils/workoutSession';

jest.mock('../../src/hooks/useBodyWeightKg', () => ({
  useBodyWeightKg: () => 80,
}));
jest.mock('../../src/components/AnchoredMenu', () => ({
  ...jest.requireActual('../../src/components/AnchoredMenu'),
  measureAnchoredMenuTrigger: (_node: unknown, cb: (a: object) => void) =>
    cb({ x: 1, y: 2, width: 3, height: 4 }),
}));

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

function makeSet(overrides?: Partial<WorkoutCardSet>): WorkoutCardSet {
  return {
    id: 101,
    set_number: 1,
    set_type: 'normal',
    weight: 60,
    reps: 10,
    rpe: null,
    rir: null,
    ...overrides,
  };
}

function makeExercise(
  sets: WorkoutCardSet[],
  modality = 'weight_reps',
  equipment?: string[],
  loadConvention?: string
): WorkoutCardExercise {
  return {
    id: 'entry-1',
    exercise_id: 'ex-1',
    exercise_snapshot: {
      name: 'Bench Press',
      modality,
      equipment,
      load_convention: loadConvention,
    } as never,
    sets,
  } as WorkoutCardExercise;
}

interface RenderOptions {
  sets?: WorkoutCardSet[];
  modality?: string;
  equipment?: string[];
  loadConvention?: string;
  completedSetIds?: Record<string, number>;
  activeSetId?: string | null;
  weightUnit?: 'kg' | 'lbs';
  metricColumn?: 'rpe' | 'rir' | 'volume';
  assumed?: (AssumedSetValues | null)[];
  distanceUnit?: 'km' | 'miles';
  previousSets?: (ExerciseRecentSessionSet | undefined)[];
  withDelete?: boolean;
  focusedSetKey?: string | null;
  focusedField?: 'weight' | 'reps' | 'distance' | 'rpe';
  expandedSetKey?: string | null;
  withDetail?: boolean;
  tail?: boolean;
  /** A standard rest runs: logging a new set is locked. */
  logLocked?: boolean;
  /** Unit switching (#4049): the chip handler and which kinds differ. */
  onSwitchUnit?: (kind: 'weight' | 'distance') => void;
  unitSwitched?: { weight: boolean; distance: boolean };
}

// The card opens on the first set to do unless the cursor says otherwise, so a
// test about compact rows asks for a trailing current
// set (id 999) to hold the card: pass `tail: true`.
function withTailCurrent(options: RenderOptions): RenderOptions {
  if (!options.tail) return options;
  return {
    ...options,
    activeSetId: '999',
    sets: [
      ...(options.sets ?? [makeSet()]),
      makeSet({ id: 999, set_number: 99 }),
    ],
  };
}

function renderSets(
  rawOptions: RenderOptions = {},
  wrapper?: React.ComponentType<React.PropsWithChildren>
) {
  const options = withTailCurrent(rawOptions);
  const callbacks = {
    onCompleteSet: jest.fn(),
    onUncomplete: jest.fn(),
    onCommitField: jest.fn(),
    onAddSet: jest.fn(),
    onActivateRpe: jest.fn(),
    onActivateSet: jest.fn(),
    onRegisterAccessoryHandle: jest.fn(),
    onDeleteSet: jest.fn(),
    onPressMetricHeader: jest.fn(),
    onPressSetType: jest.fn(),
    onToggleSetDetail: jest.fn(),
  };
  const { onDeleteSet, onToggleSetDetail, ...rest } = callbacks;
  const buildElement = (options: RenderOptions) => (
    <FocusLogLockContext.Provider value={options.logLocked ?? false}>
      <ActiveWorkoutFocusSets
        exercise={makeExercise(
          options.sets ?? [makeSet()],
          options.modality,
          options.equipment,
          options.loadConvention
        )}
        completedSetIds={options.completedSetIds ?? {}}
        activeSetId={options.activeSetId ?? null}
        setRenderKeys={{ '101': 'key-101' }}
        metricColumn={options.metricColumn ?? 'rpe'}
        weightUnit={options.weightUnit ?? 'kg'}
        distanceUnit={options.distanceUnit ?? 'km'}
        onSwitchUnit={options.onSwitchUnit}
        unitSwitched={options.unitSwitched}
        assumedSetValues={options.assumed}
        previousSets={options.previousSets}
        focusedSetKey={options.focusedSetKey ?? null}
        focusedField={options.focusedField ?? 'weight'}
        {...rest}
        onDeleteSet={options.withDelete ? onDeleteSet : undefined}
        onToggleSetDetail={options.withDetail ? onToggleSetDetail : undefined}
        expandedSetKey={options.expandedSetKey ?? null}
      />
    </FocusLogLockContext.Provider>
  );
  const utils = render(buildElement(options), { wrapper });
  /** Re-render the same sets (same callbacks) with updated options. */
  const rerenderSets = (next: RenderOptions) =>
    utils.rerender(buildElement(withTailCurrent(next)));
  return { ...utils, callbacks, rerenderSets };
}

function mockRegularText() {
  // The React Native Jest preset defaults to 2x text, which hides table headers.
  jest.spyOn(Dimensions, 'get').mockReturnValue({
    width: 390,
    height: 844,
    scale: 3,
    fontScale: 1,
  });
}

describe('ActiveWorkoutFocusSets', () => {
  afterEach(() => jest.restoreAllMocks());

  beforeEach(() => {
    mockRegularText();
    __resetAppPreferencesStoreForTests();
  });

  it('marks a set done on one side with L or R after its number', () => {
    const { getByText } = renderSets({
      tail: true,
      sets: [
        makeSet({ side: 'left' }),
        makeSet({ id: 102, set_number: 2, side: 'right' }),
        makeSet({ id: 103, set_number: 3 }),
      ],
    });
    expect(getByText('1L')).toBeTruthy();
    expect(getByText('2R')).toBeTruthy();
    expect(getByText('3')).toBeTruthy();
  });

  it("counts volume by the exercise's load convention", () => {
    const { getByText } = renderSets({
      tail: true,
      metricColumn: 'volume',
      loadConvention: 'per_side',
      sets: [
        makeSet({ weight: 20, reps: 10 }),
        makeSet({ id: 102, set_number: 2, weight: 20, reps: 10, side: 'left' }),
      ],
    });
    // A set with no side did both sides; a left set counts once.
    expect(getByText('400')).toBeTruthy();
    expect(getByText('200')).toBeTruthy();
  });

  describe('unit switch chip (#4049)', () => {
    it('shows the kg header as a chip that asks to switch', () => {
      const onSwitchUnit = jest.fn();
      const { getByLabelText } = renderSets({ tail: true, onSwitchUnit });
      fireEvent.press(
        getByLabelText('Weight unit: kg. Double-tap to use lb for this workout')
      );
      expect(onSwitchUnit).toHaveBeenCalledWith('weight');
    });

    it('shows a switched exercise in lb with its values and previous column', () => {
      const { getByLabelText, getAllByText } = renderSets({
        tail: true,
        weightUnit: 'lbs',
        onSwitchUnit: jest.fn(),
        unitSwitched: { weight: true, distance: false },
        sets: [makeSet({ weight: 61.23 })],
        previousSets: [
          { setNumber: 1, setType: 'normal', weight: 50, reps: 8 },
        ],
      });
      expect(getByLabelText('Weight for set 1').props.value).toBe('135');
      expect(getAllByText('lb').length).toBeGreaterThan(0);
      expect(getAllByText(/110\.2/).length).toBeGreaterThan(0);
    });

    it('keeps a plain header without a switch handler', () => {
      const { queryByLabelText } = renderSets({ tail: true });
      expect(queryByLabelText(/Weight unit:/)).toBeNull();
    });

    it('puts a chip on both columns of a carry', () => {
      const onSwitchUnit = jest.fn();
      const { getByLabelText } = renderSets({
        modality: 'weight_distance',
        onSwitchUnit,
        sets: [makeSet({ weight: 20, reps: null, distance: 0.05 } as never)],
      });
      fireEvent.press(getByLabelText(/Distance unit: m\./));
      expect(onSwitchUnit).toHaveBeenCalledWith('distance');
      expect(getByLabelText(/Weight unit: kg\./)).toBeTruthy();
    });
  });

  it('renders a row per set with weight, reps and the headers', () => {
    const { getByLabelText } = renderSets({
      tail: true,
      sets: [
        makeSet(),
        makeSet({ id: 102, set_number: 2, weight: 62.5, reps: 8 }),
      ],
    });
    expect(getByLabelText('Weight for set 1').props.value).toBe('60');
    expect(getByLabelText('Reps for set 1').props.value).toBe('10');
    expect(getByLabelText('Weight for set 2').props.value).toBe('62.5');
    expect(getByLabelText('Reps for set 2').props.value).toBe('8');
    expect(screen.getAllByText('kg').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Reps').length).toBeGreaterThan(0);
    expect(screen.getAllByText('RPE').length).toBeGreaterThan(0);
  });

  it('shows assumed values as placeholders on empty fields', () => {
    const { getByLabelText } = renderSets({
      sets: [makeSet({ weight: null, reps: null })],
      assumed: [{ weight: 55, reps: 12 }],
    });
    expect(getByLabelText('Weight for set 1').props.value).toBe('');
    expect(getByLabelText('Weight for set 1').props.placeholder).toBe('55');
    expect(getByLabelText('Reps for set 1').props.placeholder).toBe('12');
  });

  it('steps weight by 2.5 kg and reps by 1', () => {
    const { getByLabelText, callbacks } = renderSets({ activeSetId: '101' });
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 62.5,
    });
    fireEvent.press(getByLabelText('Decrease weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 57.5,
    });
    fireEvent.press(getByLabelText('Increase reps for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 11,
    });
    fireEvent.press(getByLabelText('Decrease reps for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 9,
    });
  });

  it('steps weight by 5 lb and stores kg', () => {
    // 90.72 kg reads back as 200 lb; one step up is 205 lb.
    const { getByLabelText, callbacks } = renderSets({
      activeSetId: '101',
      weightUnit: 'lbs',
      sets: [makeSet({ weight: 90.72 })],
    });
    expect(getByLabelText('Weight for set 1').props.value).toBe('200');
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: 92.99,
    });
  });

  it('steps from the assumed value when the field is empty', () => {
    const { getByLabelText, callbacks } = renderSets({
      activeSetId: '101',
      sets: [makeSet({ weight: null, reps: null })],
      assumed: [{ weight: 50, reps: 8 }],
    });
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 52.5,
    });
    fireEvent.press(getByLabelText('Decrease reps for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 7,
    });
  });

  it('never steps below zero', () => {
    const { getByLabelText, callbacks } = renderSets({
      activeSetId: '101',
      sets: [makeSet({ weight: 1, reps: 0 })],
    });
    fireEvent.press(getByLabelText('Decrease weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 0,
    });
    fireEvent.press(getByLabelText('Decrease reps for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 0,
    });
  });

  it('commits typed values on blur, not per keystroke', () => {
    const { getByLabelText, callbacks } = renderSets();
    const weight = getByLabelText('Weight for set 1');
    fireEvent.changeText(weight, '72.5');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: 72.5,
    });

    const reps = getByLabelText('Reps for set 1');
    fireEvent.changeText(reps, '12');
    fireEvent(reps, 'blur');
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 12,
    });
  });

  it('does not commit an unchanged typed value', () => {
    const { getByLabelText, callbacks } = renderSets();
    const weight = getByLabelText('Weight for set 1');
    fireEvent.changeText(weight, '60');
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();
  });

  it('commits a typed draft when the row unmounts without a blur', () => {
    const { getByLabelText, unmount, callbacks } = renderSets();
    fireEvent.changeText(getByLabelText('Weight for set 1'), '72.5');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();
    unmount();
    expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: 72.5,
    });
  });

  it('does not commit on unmount when nothing was typed or the draft is unchanged', () => {
    const untouched = renderSets();
    untouched.unmount();
    expect(untouched.callbacks.onCommitField).not.toHaveBeenCalled();

    const unchanged = renderSets();
    fireEvent.changeText(unchanged.getByLabelText('Weight for set 1'), '60');
    unchanged.unmount();
    expect(unchanged.callbacks.onCommitField).not.toHaveBeenCalled();
  });

  it('clears the field when the typed text is emptied', () => {
    const { getByLabelText, callbacks } = renderSets();
    const reps = getByLabelText('Reps for set 1');
    fireEvent.changeText(reps, '');
    fireEvent(reps, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      reps: null,
    });
  });

  it('flushes pending typing before the accessory bar logs the set', () => {
    const { getByLabelText, callbacks } = renderSets({ activeSetId: '101' });
    fireEvent.changeText(getByLabelText('Reps for set 1'), '9');
    const [, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
    act(() => handle.log());
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 9 });
    expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
  });

  it('commits every typed draft without completing when the bottom Log flushes the row', () => {
    const { getByLabelText, callbacks } = renderSets({ activeSetId: '101' });
    fireEvent.changeText(getByLabelText('Weight for set 1'), '150');
    fireEvent.changeText(getByLabelText('Reps for set 1'), '9');
    const [, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
    act(() => handle.flushDrafts());
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: 150,
    });
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 9 });
    expect(callbacks.onCompleteSet).not.toHaveBeenCalled();
  });

  describe('while a rest runs (log lock)', () => {
    it('disables the hero Log set button and the table log check, but not un-log', () => {
      const locked = renderSets({
        logLocked: true,
        activeSetId: '101',
        sets: [makeSet(), makeSet({ id: 102, set_number: 2 })],
      });
      const hero = locked.getByLabelText('Log set');
      expect(hero.props.accessibilityState).toMatchObject({ disabled: true });
      fireEvent.press(hero);
      expect(locked.callbacks.onCompleteSet).not.toHaveBeenCalled();
      const check = locked.getByLabelText('Mark set 2 complete');
      expect(check.props.accessibilityState).toMatchObject({ disabled: true });
      fireEvent.press(check);
      expect(locked.callbacks.onCompleteSet).not.toHaveBeenCalled();
      locked.rerenderSets({
        logLocked: false,
        activeSetId: '101',
        sets: [makeSet(), makeSet({ id: 102, set_number: 2 })],
      });
      fireEvent.press(locked.getByLabelText('Log set'));
      expect(locked.callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    });

    it('lets an earlier open set be re-marked, but not a later one', () => {
      const { getByLabelText, callbacks } = renderSets({
        logLocked: true,
        activeSetId: '102',
        sets: [
          makeSet(),
          makeSet({ id: 102, set_number: 2 }),
          makeSet({ id: 103, set_number: 3 }),
        ],
      });
      const earlier = getByLabelText('Mark set 1 complete');
      expect(earlier.props.accessibilityState.disabled).toBeFalsy();
      fireEvent.press(earlier);
      expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
      const later = getByLabelText('Mark set 3 complete');
      expect(later.props.accessibilityState).toMatchObject({ disabled: true });
    });

    it('still un-logs a done set', () => {
      const done = renderSets({
        logLocked: true,
        completedSetIds: { '101': 1 },
      });
      fireEvent.press(done.getByLabelText('Un-complete set 1'));
      expect(done.callbacks.onUncomplete).toHaveBeenCalledWith('101');
    });

    it('disables the cardio complete control', () => {
      const { getByLabelText, callbacks } = renderSets({
        logLocked: true,
        modality: 'duration_distance',
        sets: [
          makeSet({ weight: null, reps: null, duration: 600, distance: 2 }),
        ],
        activeSetId: '101',
      });
      const btn = getByLabelText('Complete Bench Press');
      expect(btn.props.accessibilityState).toMatchObject({ disabled: true });
      fireEvent.press(btn);
      expect(callbacks.onCompleteSet).not.toHaveBeenCalled();
    });
  });

  it('completes and un-completes through the check', () => {
    const upcoming = renderSets({ tail: true });
    fireEvent.press(upcoming.getByLabelText('Mark set 1 complete'));
    expect(upcoming.callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    upcoming.unmount();

    const done = renderSets({ completedSetIds: { '101': 1 } });
    fireEvent.press(done.getByLabelText('Un-complete set 1'));
    expect(done.callbacks.onUncomplete).toHaveBeenCalledWith('101');
    expect(done.callbacks.onCompleteSet).not.toHaveBeenCalled();
  });

  it('marks completion in accessibilityState and fills the done check', () => {
    const done = renderSets({ completedSetIds: { '101': 1 } });
    const check = done.getByLabelText('Un-complete set 1');
    expect(check.props.accessibilityState).toEqual({ checked: true });
    expect(StyleSheet.flatten(check.props.style).backgroundColor).toBeDefined();
    done.unmount();

    const open = renderSets({ tail: true });
    expect(
      open.getByLabelText('Mark set 1 complete').props.accessibilityState
    ).toEqual({ checked: false });
  });

  describe('active-set card', () => {
    it('shows the card on the first set when the cursor is not on this exercise', () => {
      const { getByTestId, getByText } = renderSets({
        activeSetId: null,
        sets: [makeSet({ id: 101 }), makeSet({ id: 102, set_number: 2 })],
      });
      expect(getByTestId('focus-active-set-card')).toBeTruthy();
      expect(getByText('Set 1')).toBeTruthy();
    });

    it('keeps the card on the first set while its input is focused', () => {
      const { getByTestId } = renderSets({
        activeSetId: '999',
        focusedSetKey: 'key-101',
        sets: [makeSet({ id: 101 }), makeSet({ id: 102, set_number: 2 })],
      });
      expect(getByTestId('focus-active-set-card')).toBeTruthy();
    });

    it('puts the card on the first set still to do, not a logged one', () => {
      const { getByTestId, getByText } = renderSets({
        activeSetId: null,
        completedSetIds: { '101': 1 },
        sets: [makeSet({ id: 101 }), makeSet({ id: 102, set_number: 2 })],
      });
      expect(getByTestId('focus-active-set-card')).toBeTruthy();
      expect(getByText('Set 2')).toBeTruthy();
    });

    it('shows no card once every set is logged', () => {
      const { queryByTestId } = renderSets({
        activeSetId: null,
        completedSetIds: { '101': 1 },
        sets: [makeSet({ id: 101 })],
      });
      expect(queryByTestId('focus-active-set-card')).toBeNull();
    });

    it('replaces the active set row with a card that has no RPE stepper or captions', () => {
      const {
        getByTestId,
        getByText,
        queryByLabelText,
        queryByTestId,
        queryByText,
      } = renderSets({
        activeSetId: '101',
        sets: [makeSet({ rpe: 8 })],
      });
      expect(getByTestId('focus-active-set-card')).toBeTruthy();
      expect(queryByTestId('focus-set-row')).toBeNull();
      expect(getByText('Set 1')).toBeTruthy();
      expect(queryByText('step 2.5 kg')).toBeNull();
      expect(queryByLabelText('Increase RPE for set 1')).toBeNull();
      expect(queryByLabelText('Decrease RPE for set 1')).toBeNull();
    });

    it('takes the RPE on the card and saves it before Log set', () => {
      const { getByTestId, callbacks } = renderSets({
        activeSetId: '101',
        sets: [makeSet({ rpe: null })],
      });
      const card = within(getByTestId('focus-active-set-card'));
      const rpe = card.getByLabelText('RPE for set 1');
      fireEvent(rpe, 'focus');
      expect(callbacks.onActivateRpe).toHaveBeenCalled();
      fireEvent.changeText(rpe, '8.5');
      fireEvent.press(card.getByLabelText('Log set'));
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 8.5 });
      expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    });

    it('leaves the RPE cell off the card when the column shows volume', () => {
      const { getByTestId } = renderSets({
        activeSetId: '101',
        metricColumn: 'volume',
        sets: [makeSet()],
      });
      expect(
        within(getByTestId('focus-active-set-card')).queryByLabelText(
          'RPE for set 1'
        )
      ).toBeNull();
    });

    it('logs the set from the card and shows the planned reps', () => {
      const { getByLabelText, getByText, callbacks } = renderSets({
        activeSetId: '101',
        sets: [makeSet()],
        assumed: [{ weight: 55, reps: 8 }],
      });
      expect(getByText('Plan 8 reps')).toBeTruthy();
      fireEvent.press(getByLabelText('Log set'));
      expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    });

    it('hides the plan text without planned reps and singularizes one rep', () => {
      const { queryByText, rerenderSets } = renderSets({
        activeSetId: '101',
        sets: [makeSet()],
      });
      expect(queryByText(/^Plan /)).toBeNull();
      rerenderSets({
        activeSetId: '101',
        sets: [makeSet()],
        assumed: [{ weight: 55, reps: 1 }],
      });
      expect(queryByText('Plan 1 rep')).toBeTruthy();
    });

    it('fills from last time', () => {
      const { queryByText, getByLabelText, callbacks } = renderSets({
        activeSetId: '101',
        sets: [makeSet({ weight: null, reps: null })],
        previousSets: [{ weight: 80, reps: 8 } as ExerciseRecentSessionSet],
      });
      expect(queryByText('last 8')).toBeNull();
      fireEvent.press(getByLabelText(/^Fill set 1 with/));
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
        reps: 8,
      });
    });

    it('keeps the rest of the table as compact rows around it', () => {
      const { getAllByTestId, getByTestId } = renderSets({
        activeSetId: '102',
        completedSetIds: { '101': 1 },
        sets: [
          makeSet(),
          makeSet({ id: 102, set_number: 2 }),
          makeSet({ id: 103, set_number: 3 }),
        ],
      });
      expect(getAllByTestId('focus-set-row')).toHaveLength(2);
      expect(getByTestId('focus-active-set-card')).toBeTruthy();
    });
  });

  it('keeps the next set card up during a rest and leaves the rest card to the page overlay', () => {
    useActiveWorkoutStore.setState({
      rest: {
        ...useActiveWorkoutStore.getState().rest,
        state: 'resting',
        endsAt: Date.now() + 60_000,
        durationSec: 90,
        pausedRemainingMs: null,
      },
    });
    const { getByTestId, queryByTestId } = renderSets({
      activeSetId: '102',
      completedSetIds: { '101': 1 },
      sets: [makeSet(), makeSet({ id: 102, set_number: 2 })],
    });
    expect(getByTestId('focus-active-set-card')).toBeTruthy();
    expect(queryByTestId('focus-rest-card')).toBeNull();
    useActiveWorkoutStore.setState({
      rest: { ...useActiveWorkoutStore.getState().rest, state: 'ready' },
    });
  });

  it('labels warm-ups W and numbers working sets without them', () => {
    const { getByText, queryByText } = renderSets({
      tail: true,
      sets: [
        makeSet({ set_type: 'warmup' }),
        makeSet({ id: 102, set_number: 2 }),
      ],
    });
    expect(getByText('W')).toBeTruthy();
    expect(getByText('1')).toBeTruthy();
    expect(queryByText('2')).toBeNull();
  });

  it('shows the RIR effort column and activates it with the render key', () => {
    const { getByLabelText, callbacks } = renderSets({
      tail: true,
      metricColumn: 'rir',
      sets: [makeSet({ rir: 2 })],
    });
    expect(screen.getAllByText('RIR').length).toBeGreaterThan(0);
    expect(getByLabelText('RIR for set 1').props.value).toBe('2');
    fireEvent(getByLabelText('RIR for set 1'), 'focus');
    expect(callbacks.onActivateRpe).toHaveBeenCalledWith('key-101');
  });

  it('commits a typed RPE on blur and a typed RIR to the rir field', () => {
    const rpe = renderSets({ tail: true });
    const rpeInput = rpe.getByLabelText('RPE for set 1');
    fireEvent.changeText(rpeInput, '8.5');
    expect(rpe.callbacks.onCommitField).not.toHaveBeenCalled();
    fireEvent(rpeInput, 'blur');
    expect(rpe.callbacks.onCommitField).toHaveBeenCalledWith('101', {
      rpe: 8.5,
    });
    rpe.unmount();

    const rir = renderSets({ tail: true, metricColumn: 'rir' });
    const rirInput = rir.getByLabelText('RIR for set 1');
    fireEvent.changeText(rirInput, '2');
    fireEvent(rirInput, 'blur');
    expect(rir.callbacks.onCommitField).toHaveBeenCalledWith('101', {
      rir: 2,
    });
  });

  it('reports focus with the render key and registers an accessory handle', () => {
    const { getByLabelText, callbacks } = renderSets({ tail: true });
    fireEvent(getByLabelText('Weight for set 1'), 'focus');
    expect(callbacks.onActivateSet).toHaveBeenCalledWith('key-101', 'weight');
    fireEvent(getByLabelText('Reps for set 1'), 'focus');
    expect(callbacks.onActivateSet).toHaveBeenCalledWith('key-101', 'reps');

    const [key, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
    expect(key).toBe('key-101');
    fireEvent.changeText(getByLabelText('RPE for set 1'), '9');
    act(() => handle.log());
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 9 });
    expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
  });

  it('advances to the next set, or adds one after the last', () => {
    const { callbacks } = renderSets({
      sets: [makeSet(), makeSet({ id: 102, set_number: 2 })],
    });
    const handles = Object.fromEntries(
      callbacks.onRegisterAccessoryHandle.mock.calls
    );
    act(() => handles['key-101'].advance());
    expect(callbacks.onActivateSet).toHaveBeenCalledWith('102', 'weight');
    act(() => handles['102'].advance());
    expect(callbacks.onAddSet).toHaveBeenCalledWith('entry-1');
  });

  it('keeps a decimal point while typing in a focused fallback row', () => {
    const { getByLabelText, callbacks } = renderSets({
      modality: 'weight_distance',
      sets: [makeSet({ distance: null } as Partial<WorkoutCardSet>)],
      focusedSetKey: 'key-101',
      focusedField: 'distance',
    });
    const distance = getByLabelText('Distance');
    fireEvent.changeText(distance, '5.');
    expect(getByLabelText('Distance').props.value).toBe('5.');
    fireEvent(distance, 'focus');
    expect(callbacks.onActivateSet).toHaveBeenCalledWith('key-101', 'distance');
  });

  it('shows the volume column read-only, as the list does', () => {
    const { getByText, queryByLabelText } = renderSets({
      tail: true,
      metricColumn: 'volume',
      sets: [makeSet({ weight: 60, reps: 10 })],
    });
    expect(getByText('Vol')).toBeTruthy();
    expect(getByText('600')).toBeTruthy();
    expect(queryByLabelText('RPE for set 1')).toBeNull();
  });

  it('shows estimated maxes read-only for 1RM and 10RM', () => {
    const e1rm = renderSets({
      tail: true,
      metricColumn: 'e1rm',
      sets: [makeSet({ weight: 60, reps: 10 })],
    });
    expect(e1rm.getByText('1RM')).toBeTruthy();
    expect(e1rm.getByText('80')).toBeTruthy();
    e1rm.unmount();
    const tenrm = renderSets({
      tail: true,
      metricColumn: 'tenrm',
      sets: [makeSet({ weight: 60, reps: 10 })],
    });
    expect(tenrm.getByText('10RM')).toBeTruthy();
    expect(tenrm.getByText('60')).toBeTruthy();
  });

  it('clamps the weight-derived columns to RPE for reps-only tables', () => {
    const { getByLabelText } = renderSets({
      tail: true,
      metricColumn: 'volume',
      modality: 'reps_only',
      sets: [makeSet({ weight: null, rpe: 8 })],
    });
    expect(screen.getAllByText('RPE').length).toBeGreaterThan(0);
    expect(getByLabelText('RPE for set 1')).toBeTruthy();
  });

  it('opens the metric menu from the effort header, flagging a clamped table', () => {
    const normal = renderSets();
    fireEvent.press(normal.getByLabelText('Change metric column'));
    expect(normal.callbacks.onPressMetricHeader).toHaveBeenCalledWith(
      { x: 1, y: 2, width: 3, height: 4 },
      false
    );
    normal.unmount();

    const clamped = renderSets({ modality: 'reps_only' });
    fireEvent.press(clamped.getByLabelText('Change metric column'));
    expect(clamped.callbacks.onPressMetricHeader).toHaveBeenCalledWith(
      expect.any(Object),
      true
    );
  });

  it.each([
    ['duration', { weight: null, reps: null, duration: 30 }],
    ['weight_duration', { weight: 20, reps: null, duration: 30 }],
    ['weight_distance', { weight: 20, reps: null, distance: 0.1 }],
  ])(
    'heads %s fallback rows and lets the metric be changed',
    (modality, set) => {
      const { getByLabelText, callbacks } = renderSets({
        modality,
        sets: [makeSet(set as Partial<WorkoutCardSet>)],
      });
      fireEvent.press(getByLabelText('Change metric column'));
      expect(callbacks.onPressMetricHeader).toHaveBeenCalledWith(
        { x: 1, y: 2, width: 3, height: 4 },
        true
      );
    }
  );

  it("steps weight by the lifter's plate rounding for non-dumbbell exercises", () => {
    useAppPreferencesStore.setState({
      warmupPlateRounding: { kg: 5, lbs: 10 },
    });
    const { getByLabelText, callbacks } = renderSets({
      activeSetId: '101',
      equipment: ['barbell'],
    });
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 65,
    });
  });

  it('steps weight by the dumbbell rounding for dumbbell exercises, in lbs too', () => {
    const kg = renderSets({ activeSetId: '101', equipment: ['dumbbell'] });
    fireEvent.press(kg.getByLabelText('Increase weight for set 1'));
    expect(kg.callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 61,
    });
    kg.unmount();

    useAppPreferencesStore.setState({
      warmupDumbbellRounding: { kg: 1, lbs: 5 },
    });
    const lbs = renderSets({
      activeSetId: '101',
      equipment: ['dumbbell'],
      weightUnit: 'lbs',
      sets: [makeSet({ weight: 45.359237 })],
    });
    fireEvent.press(lbs.getByLabelText('Increase weight for set 1'));
    // 100 lb + one 5 lb step, stored as kg.
    expect(lbs.callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: expect.closeTo(47.63, 1),
    });
  });

  it('shows a 1.25 kg step exactly and unchanged by the unchanged-value check', () => {
    useAppPreferencesStore.setState({
      warmupPlateRounding: { kg: 1.25, lbs: 5 },
    });
    const { getByLabelText, callbacks, rerenderSets } = renderSets({
      activeSetId: '101',
      equipment: ['barbell'],
    });
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 61.25,
    });
    rerenderSets({
      activeSetId: '101',
      sets: [makeSet({ weight: 61.25 })],
      equipment: ['barbell'],
    });
    const weight = getByLabelText('Weight for set 1');
    expect(weight.props.value).toBe('61.25');

    // Typing the value already stored is not an edit...
    callbacks.onCommitField.mockClear();
    fireEvent.changeText(weight, '61.25');
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();
    // ...but a nearby value is.
    fireEvent.changeText(weight, '61.3');
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: 61.3,
    });
  });

  it('steps lbs by 2.5 without noise: 102.5, 105, 107.5', () => {
    useAppPreferencesStore.setState({
      warmupPlateRounding: { kg: 2.5, lbs: 2.5 },
    });
    const kgOf = (lbs: number) => Math.round(lbs * 0.45359237 * 100) / 100;
    let weightKg = kgOf(100);
    const { getByLabelText, callbacks, rerenderSets } = renderSets({
      activeSetId: '101',
      weightUnit: 'lbs',
      equipment: ['barbell'],
      sets: [makeSet({ weight: weightKg })],
    });
    const shown: string[] = [];
    for (let i = 0; i < 3; i++) {
      fireEvent.press(getByLabelText('Increase weight for set 1'));
      weightKg = (
        callbacks.onCommitField.mock.calls.at(-1) as [
          string,
          { weight: number },
        ]
      )[1].weight;
      rerenderSets({
        activeSetId: '101',
        weightUnit: 'lbs',
        equipment: ['barbell'],
        sets: [makeSet({ weight: weightKg })],
      });
      shown.push(getByLabelText('Weight for set 1').props.value);
    }
    expect(shown).toEqual(['102.5', '105', '107.5']);
  });

  it('keeps the default plate step without equipment', () => {
    const { getByLabelText, callbacks } = renderSets({ activeSetId: '101' });
    fireEvent.press(getByLabelText('Increase weight for set 1'));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: 62.5,
    });
  });

  it('commits an effort draft to the metric it was typed for after a switch', () => {
    const { getByLabelText, callbacks, rerenderSets } = renderSets({
      tail: true,
      metricColumn: 'rpe',
    });
    fireEvent.changeText(getByLabelText('RPE for set 1'), '8');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();

    rerenderSets({ tail: true, metricColumn: 'rir' });
    expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 8 });
    expect(callbacks.onCommitField).not.toHaveBeenCalledWith(
      '101',
      expect.objectContaining({ rir: expect.anything() })
    );
    expect(getByLabelText('RIR for set 1').props.value).toBe('');
  });

  it('swipes to Delete on fallback rows', () => {
    const { queryByTestId } = renderSets({
      modality: 'duration',
      sets: [makeSet({ weight: null, reps: null, duration: 30 })],
      withDelete: true,
    });
    expect(queryByTestId('set-row')).toBeTruthy();
    expect(queryByTestId('reanimated-swipeable')).toBeTruthy();
  });

  it('keeps the swipe Delete background invisible until the row is swiped', () => {
    const { getAllByTestId } = renderSets({ tail: true, withDelete: true });
    const wrapper = getAllByTestId('swipeable-right-actions')[0];
    // The Delete action sits inside a wrapper whose opacity follows the swipe
    // progress, so it is fully transparent at rest.
    expect(
      wrapper.findAll((node) => {
        const style = node.props.style as { opacity?: number } | undefined;
        return style?.opacity === 0;
      }).length
    ).toBeGreaterThan(0);
  });

  it('swipes to Delete on a stepper table row, and not without a delete handler', () => {
    const withDelete = renderSets({ tail: true, withDelete: true });
    expect(withDelete.queryAllByTestId('reanimated-swipeable').length).toBe(
      withDelete.queryAllByTestId('focus-set-row').length
    );
    expect(withDelete.queryAllByTestId('focus-set-row').length).toBeGreaterThan(
      0
    );
    withDelete.unmount();
    const without = renderSets({ tail: true });
    expect(without.queryByTestId('reanimated-swipeable')).toBeNull();
  });

  it('unregisters its accessory handle when a row unmounts', () => {
    const { callbacks, unmount } = renderSets();
    expect(callbacks.onRegisterAccessoryHandle).toHaveBeenCalledWith(
      'key-101',
      expect.any(Object)
    );
    unmount();
    expect(callbacks.onRegisterAccessoryHandle).toHaveBeenLastCalledWith(
      'key-101',
      null
    );
  });

  it('opens the set-type menu from the set number', () => {
    const { getByLabelText, callbacks } = renderSets();
    fireEvent.press(getByLabelText('Change type for set 1'));
    expect(callbacks.onPressSetType).toHaveBeenCalledWith('101', {
      x: 1,
      y: 2,
      width: 3,
      height: 4,
    });
  });

  it('opens the set-type menu from a fallback (timed) row too', () => {
    const { getByLabelText, callbacks } = renderSets({
      modality: 'duration',
      sets: [makeSet({ weight: null, reps: null, duration: 30 })],
    });
    fireEvent.press(getByLabelText('Change type for set 1'));
    expect(callbacks.onPressSetType).toHaveBeenCalledWith(
      '101',
      expect.any(Object)
    );
  });

  it('toggles the set detail on long press, keyed by render key', () => {
    const { getByTestId, callbacks } = renderSets({
      tail: true,
      withDetail: true,
      withDelete: true,
    });
    fireEvent(getByTestId('focus-set-row'), 'longPress');
    expect(callbacks.onToggleSetDetail).toHaveBeenCalledWith('key-101');
    // Long-press no longer deletes once the detail panel owns it.
    expect(callbacks.onDeleteSet).not.toHaveBeenCalled();
  });

  it('toggles the set detail from a fallback row long press', () => {
    const { getByTestId, callbacks } = renderSets({
      withDetail: true,
      modality: 'duration',
      sets: [makeSet({ weight: null, reps: null, duration: 30 })],
    });
    fireEvent(getByTestId('set-row'), 'longPress');
    expect(callbacks.onToggleSetDetail).toHaveBeenCalledWith('key-101');
  });

  it('shows the set note and a Delete set button under the expanded row', () => {
    const { getByLabelText, getByText, callbacks } = renderSets({
      expandedSetKey: 'key-101',
      withDelete: true,
    });
    expect(getByLabelText('Notes for set 1')).toBeTruthy();
    fireEvent.press(getByText('Delete set'));
    expect(callbacks.onDeleteSet).toHaveBeenCalledWith('101');
  });

  it('shows no detail panel for a collapsed row', () => {
    const { queryByLabelText } = renderSets({ withDelete: true, tail: true });
    expect(queryByLabelText('Notes for set 1')).toBeNull();
  });

  it('hides weight for reps-only exercises', () => {
    const { queryByLabelText, getByLabelText } = renderSets({
      modality: 'reps_only',
    });
    expect(queryByLabelText('Weight for set 1')).toBeNull();
    expect(getByLabelText('Reps for set 1')).toBeTruthy();
  });

  it('adds a set for the entry', () => {
    const { getByLabelText, callbacks } = renderSets();
    fireEvent.press(getByLabelText('Add set to Bench Press'));
    expect(callbacks.onAddSet).toHaveBeenCalledWith('entry-1');
  });

  it('deletes a set on long press only when a handler is wired', () => {
    const wired = renderSets({ withDelete: true, tail: true });
    fireEvent(wired.getByTestId('focus-set-row'), 'longPress');
    expect(wired.callbacks.onDeleteSet).toHaveBeenCalledWith('101');
    wired.unmount();

    const unwired = renderSets({ tail: true });
    expect(
      unwired.getByTestId('focus-set-row').props.onLongPress
    ).toBeUndefined();
  });

  it('keeps the list row for timed exercises', () => {
    const { queryByLabelText, queryByTestId } = renderSets({
      modality: 'duration',
      sets: [makeSet({ weight: null, reps: null, duration: 30 })],
    });
    expect(queryByTestId('focus-set-row')).toBeNull();
    expect(queryByLabelText('Increase weight for set 1')).toBeNull();
    expect(queryByTestId('set-row')).toBeTruthy();
  });

  describe('Previous column', () => {
    const prev = (
      overrides?: Partial<ExerciseRecentSessionSet>
    ): ExerciseRecentSessionSet => ({
      setNumber: 1,
      setType: 'normal',
      weight: 80,
      reps: 8,
      ...overrides,
    });

    it('shows no Previous column without previousSets', () => {
      const { queryByText, queryByLabelText } = renderSets();
      expect(queryByText('Prev')).toBeNull();
      expect(queryByLabelText('Fill set 1 from previous')).toBeNull();
    });

    it('shows last session per set, and a dash when a set has no counterpart', () => {
      const { getByText, queryByLabelText } = renderSets({
        tail: true,
        sets: [
          makeSet(),
          makeSet({ id: 102, set_number: 2, weight: 62.5, reps: 8 }),
        ],
        previousSets: [prev(), undefined],
      });
      expect(getByText('Prev')).toBeTruthy();
      expect(getByText('80 × 8')).toBeTruthy();
      expect(getByText('-')).toBeTruthy();
      expect(queryByLabelText('Fill set 2 from previous')).toBeNull();
    });

    it('never auto-shrinks the Previous value; long values step down to 12.5 at most', () => {
      const { getByText } = renderSets({
        tail: true,
        sets: [makeSet(), makeSet({ id: 102, set_number: 2 })],
        previousSets: [prev(), prev({ weight: 102.5, reps: 12 })],
      });
      const short = getByText('80 × 8');
      expect(short.props.adjustsFontSizeToFit).toBeFalsy();
      expect(StyleSheet.flatten(short.props.style).fontSize).toBe(15);
      expect(
        StyleSheet.flatten(getByText('102.5 × 12').props.style).fontSize
      ).toBe(12.5);
    });

    it('fills weight and reps from the previous session on tap', () => {
      const { getByLabelText, callbacks } = renderSets({
        tail: true,
        previousSets: [prev()],
      });
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
        reps: 8,
      });
    });

    it('fills only the fields the previous set has', () => {
      const { getByLabelText, callbacks } = renderSets({
        tail: true,
        previousSets: [prev({ reps: null })],
      });
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
    });

    it('does not let a typed draft overwrite the fill on blur', () => {
      const { getByLabelText, callbacks } = renderSets({
        tail: true,
        previousSets: [prev()],
      });
      const input = getByLabelText('Weight for set 1');
      fireEvent.changeText(input, '70');
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      fireEvent(input, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
        reps: 8,
      });
    });

    it('long-pressing the Previous cell opens the set detail like the row', () => {
      const { getByLabelText, callbacks } = renderSets({
        tail: true,
        previousSets: [prev()],
        withDetail: true,
      });
      fireEvent(getByLabelText('Fill set 1 from previous'), 'longPress');
      expect(callbacks.onToggleSetDetail).toHaveBeenCalledWith('key-101');
    });

    it('adds the Previous column to the list-row fallback tables and fills duration', () => {
      const { getByText, getByLabelText, callbacks } = renderSets({
        modality: 'duration',
        sets: [makeSet({ weight: null, reps: null, duration: null })],
        previousSets: [prev({ weight: null, reps: null, duration: 45 })],
      });
      expect(getByText('Prev')).toBeTruthy();
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        duration: 45,
      });
    });
  });

  it.each([
    [2, 600],
    [1.15, 240],
  ])('preserves distance input at %fx, %i dp', (fontScale, width) => {
    const size = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 768, height: 1024, scale: 2, fontScale });
    try {
      const row = renderSets({
        modality: 'duration_distance',
        sets: [
          makeSet({ weight: null, reps: null, duration: 754, distance: null }),
          makeSet({
            id: 102,
            set_number: 2,
            weight: null,
            reps: null,
            duration: 754,
            distance: null,
          }),
        ],
      });
      expect(row.getAllByText('Sec')).toHaveLength(fontScale === 2 ? 2 : 1);
      const input = row.getAllByLabelText('Distance')[0];
      fireEvent.changeText(input, '12.34');
      fireEvent(row.getByTestId('focus-set-table'), 'layout', {
        nativeEvent: { layout: { width } },
      });
      expect(row.getAllByText('Sec')).toHaveLength(2);
      expect(row.getAllByText('km')).toHaveLength(2);
      expect(row.getAllByLabelText('Distance')[0]).toBe(input);
      expect(input.props.value).toBe('12.34');
      expect(
        StyleSheet.flatten(input.props.style).height
      ).toBeGreaterThanOrEqual(19 * fontScale);
    } finally {
      size.mockRestore();
    }
  });

  it('gives the current and previous focus sets room for scaled digits', () => {
    const size = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 800, scale: 3, fontScale: 3.2 });
    try {
      const row = renderSets({ tail: true });
      expect(row.getByTestId('focus-set-values').props.className).not.toContain(
        'flex-row'
      );
      expect(
        StyleSheet.flatten(row.getByLabelText('Weight for set 1').props.style)
          .height
      ).toBeGreaterThanOrEqual(19 * 3.2);
      expect(
        StyleSheet.flatten(row.getByLabelText('Weight for set 99').props.style)
          .height
      ).toBeGreaterThanOrEqual(28 * 3.2);
    } finally {
      size.mockRestore();
    }
  });

  it('edits the distance of a multi-set cardio table in the focus fallback rows', () => {
    const { getByText, getAllByLabelText, callbacks } = renderSets({
      modality: 'duration_distance',
      sets: [
        makeSet({ weight: null, reps: null, duration: 600, distance: null }),
        makeSet({
          id: 102,
          set_number: 2,
          weight: null,
          reps: null,
          duration: 600,
          distance: null,
        }),
      ],
    });
    expect(getByText('Sec')).toBeTruthy();
    expect(getByText('km')).toBeTruthy();
    const [first] = getAllByLabelText('Distance');
    fireEvent.changeText(first, '2.5');
    fireEvent(first, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      distance: 2.5,
    });
  });

  describe('cardio effort form', () => {
    const cardio = (overrides?: Partial<WorkoutCardSet>) =>
      makeSet({
        weight: null,
        reps: null,
        duration: 1800,
        distance: 5,
        ...overrides,
      });

    it('replaces the set table with the duration and distance form for one-set cardio', () => {
      const { getByLabelText, getByText, queryByLabelText, queryByTestId } =
        renderSets({ modality: 'duration_distance', sets: [cardio()] });
      expect(getByText('Duration (m:ss)')).toBeTruthy();
      expect(getByText('Distance (km)')).toBeTruthy();
      expect(
        getByLabelText('Duration in minutes and seconds for Bench Press').props
          .value
      ).toBe('30:00');
      expect(getByLabelText('Distance in km for Bench Press').props.value).toBe(
        '5'
      );
      expect(queryByTestId('set-row')).toBeNull();
      expect(queryByTestId('focus-set-row')).toBeNull();
      expect(queryByLabelText('Add set to Bench Press')).toBeNull();
    });

    it('labels the distance in miles for a miles user', () => {
      const { getByText } = renderSets({
        modality: 'duration_distance',
        sets: [cardio()],
        distanceUnit: 'miles',
      });
      expect(getByText('Distance (mi)')).toBeTruthy();
    });

    it('commits typed minutes as seconds and distance as km, then logs the set', () => {
      const { getByLabelText, callbacks } = renderSets({
        modality: 'duration_distance',
        sets: [cardio({ duration: null, distance: null })],
        activeSetId: '101',
      });
      const duration = getByLabelText(
        'Duration in minutes and seconds for Bench Press'
      );
      fireEvent.changeText(duration, '2000');
      fireEvent(duration, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        duration: 1200,
      });
      const distance = getByLabelText('Distance in km for Bench Press');
      fireEvent.changeText(distance, '3.5');
      fireEvent(distance, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        distance: 3.5,
      });
      fireEvent.press(getByLabelText('Complete Bench Press'));
      expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    });

    it('reports input focus with the set render key', () => {
      const { getByLabelText, callbacks } = renderSets({
        modality: 'duration_distance',
        sets: [cardio()],
      });
      fireEvent(
        getByLabelText('Duration in minutes and seconds for Bench Press'),
        'focus'
      );
      expect(callbacks.onActivateSet).toHaveBeenCalledWith(
        'key-101',
        'duration'
      );
      fireEvent(getByLabelText('Distance in km for Bench Press'), 'focus');
      expect(callbacks.onActivateSet).toHaveBeenCalledWith(
        'key-101',
        'distance'
      );
    });

    it('registers the form with the accessory bar under the render key', () => {
      const { callbacks } = renderSets({
        modality: 'duration_distance',
        sets: [cardio()],
      });
      expect(callbacks.onRegisterAccessoryHandle).toHaveBeenCalledWith(
        'key-101',
        expect.objectContaining({ log: expect.any(Function) })
      );
    });

    it('un-completes a logged set from the form', () => {
      const { getByLabelText, callbacks } = renderSets({
        modality: 'duration_distance',
        sets: [cardio()],
        completedSetIds: { '101': 1 },
      });
      fireEvent.press(getByLabelText('Mark Bench Press incomplete'));
      expect(callbacks.onUncomplete).toHaveBeenCalledWith('101');
    });

    it('bottom-aligns the swipe Delete pill with the cardio cell row', () => {
      const { getByTestId } = renderSets({
        modality: 'duration_distance',
        sets: [cardio()],
        withDelete: true,
      });
      expect(getByTestId('cardio-swipe-delete-slot').props.style).toEqual(
        expect.objectContaining({ marginTop: expect.any(Number) })
      );
    });

    it('keeps the set table for multi-set cardio', () => {
      const { queryByText, getAllByTestId } = renderSets({
        modality: 'duration_distance',
        sets: [cardio(), cardio({ id: 102, set_number: 2 })],
      });
      expect(queryByText('Duration (m:ss)')).toBeNull();
      expect(getAllByTestId('set-row')).toHaveLength(2);
    });
  });

  describe('bodyweight banner', () => {
    it('explains a bodyweight exercise with the body weight it counts', () => {
      const { getByTestId, getByText } = renderSets({
        modality: 'bodyweight_reps',
        sets: [makeSet({ weight: null })],
      });
      expect(getByTestId('bodyweight-banner')).toBeTruthy();
      expect(getByText(/counts your body weight \(80 kg\)/)).toBeTruthy();
    });

    it('uses the display unit', () => {
      const { getByText } = renderSets({
        modality: 'bodyweight_reps',
        weightUnit: 'lbs',
        sets: [makeSet({ weight: null })],
      });
      expect(getByText(/\(176\.4 lb\)/)).toBeTruthy();
    });

    it('is not shown for weighted or reps-only exercises', () => {
      expect(renderSets().queryByTestId('bodyweight-banner')).toBeNull();
      expect(
        renderSets({ modality: 'reps_only' }).queryByTestId('bodyweight-banner')
      ).toBeNull();
    });
  });
});

describe('start set tap (#2840)', () => {
  /** A live session; `stores` = the server returns `started_at` on its sets. */
  function serveSession(
    stores: boolean,
    setStartedAt: Record<string, number> = {}
  ) {
    useActiveWorkoutStore.setState({
      session: {
        exercises: [
          { sets: [stores ? { id: 101, started_at: null } : { id: 101 }] },
        ],
      } as unknown as PresetSessionResponse,
      steps: [
        {
          exerciseId: 'ex-1',
          setId: '101',
          exerciseName: 'Bench Press',
          exerciseImage: null,
          restSec: 90,
        },
      ],
      activeSetId: '101',
      setStartedAt,
    });
  }

  afterEach(() => {
    __resetActiveWorkoutStoreForTests();
  });

  it('shows a start chip on the current set and records the start', () => {
    serveSession(true);
    renderSets({ activeSetId: '101' });
    expect(screen.queryByTestId('set-started')).toBeNull();

    fireEvent.press(screen.getByTestId('start-set'));

    expect(useActiveWorkoutStore.getState().setStartedAt['101']).toEqual(
      expect.any(Number)
    );
    expect(screen.getByTestId('set-started')).toBeTruthy();
    expect(screen.queryByTestId('start-set')).toBeNull();
  });

  it('shows the started state once the set has a start', () => {
    serveSession(true, { '101': 1 });
    renderSets({ activeSetId: '101' });
    expect(screen.getByTestId('set-started')).toBeTruthy();
    expect(screen.queryByTestId('start-set')).toBeNull();
  });

  it('hides the chip on a server that does not store a start', () => {
    serveSession(false);
    renderSets({ activeSetId: '101' });
    expect(screen.queryByTestId('start-set')).toBeNull();
  });

  it('hides the chip on sets that are not current', () => {
    serveSession(true);
    renderSets({ tail: true });
    expect(screen.getAllByTestId('start-set')).toHaveLength(1);
    expect(screen.getByTestId('focus-active-set-card')).toBeTruthy();
  });

  it('leaves timed sets to their stopwatch', () => {
    serveSession(true);
    renderSets({ activeSetId: '101', modality: 'duration' });
    expect(screen.queryByTestId('start-set')).toBeNull();
  });
});

describe('column headings (#4825)', () => {
  beforeEach(mockRegularText);
  afterEach(() => jest.restoreAllMocks());
  afterEach(() => {
    act(() => {
      i18n.removeResourceBundle('de', 'translation');
      void i18n.changeLanguage('en');
    });
  });

  it('keeps long translations on one line with a short stand-in', async () => {
    i18n.addResourceBundle('de', 'translation', {
      workout: { set: 'Long set heading' },
      activeWorkout: { setRow: { reps: 'Long reps heading' } },
    });
    await act(async () => {
      await i18n.changeLanguage('de');
    });
    renderSets({ tail: true });
    const reps = screen.getByLabelText('Long reps heading');
    expect(reps).toHaveTextContent('Reps');
    expect(reps.props.numberOfLines).toBe(1);
    expect(screen.getByLabelText('Long set heading')).toHaveTextContent('#');
  });
});

describe('weight and reps wheels (#4825)', () => {
  const ITEM_HEIGHT = 48;
  const spin = (testID: string, event: string, index = 0) =>
    fireEvent(screen.getByTestId(testID), event, {
      nativeEvent: { contentOffset: { y: index * ITEM_HEIGHT } },
    });
  const options = (testID: string): { value: number }[] =>
    screen.getByTestId(testID).props.data.filter(Boolean);
  const logButtons = () => screen.getAllByText('Log set');

  beforeEach(() => {
    __resetActiveWorkoutStoreForTests();
    __resetAppPreferencesStoreForTests();
  });

  it('keeps the keyboard unless wheels are chosen', () => {
    renderSets();
    expect(screen.getAllByLabelText('Weight for set 1')).toHaveLength(1);
    expect(screen.queryByTestId('focus-wheel-weight')).toBeNull();
  });

  it('writes a pick to the set and logs it, waiting for a spinning wheel', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    const { callbacks } = renderSets();
    fireEvent.press(screen.getByRole('button', { name: 'Weight for set 1' }));

    const weights = options('focus-wheel-weight-list');
    const target = weights.findIndex((o) => o.value === 60) + 1;
    spin('focus-wheel-weight-list', 'scrollBeginDrag');
    fireEvent.press(logButtons().at(-1)!);
    expect(callbacks.onCompleteSet).not.toHaveBeenCalled();

    spin('focus-wheel-weight-list', 'momentumScrollEnd', target);
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: weights[target].value,
    });
    fireEvent.press(logButtons().at(-1)!);
    expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
  });

  it('steps with a screen reader and offers a typed weight off the grid', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    const { callbacks } = renderSets({ sets: [makeSet({ weight: 61.3 })] });
    fireEvent.press(screen.getByRole('button', { name: 'Reps for set 1' }));
    expect(
      options('focus-wheel-weight-list').some((o) => o.value === 61.3)
    ).toBe(true);
    fireEvent(screen.getByTestId('focus-wheel-reps'), 'accessibilityAction', {
      nativeEvent: { actionName: 'increment' },
    });
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 11 });
  });

  it('opens the whole set from the effort cell and can clear the rating', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    const { callbacks } = renderSets({
      metricColumn: 'rpe',
      onSwitchUnit: jest.fn(),
    });
    fireEvent.press(screen.getByRole('button', { name: 'RPE for set 1' }));
    for (const column of ['weight', 'unit', 'reps', 'effort']) {
      expect(screen.getByTestId(`focus-wheel-${column}`)).toBeTruthy();
    }
    // Unrated opens on the dash, and logging it there rates nothing.
    const efforts = options('focus-wheel-effort-list').map((o) => o.value);
    expect(efforts).toEqual([
      -1, 1, 2, 3, 4, 5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10,
    ]);
    spin('focus-wheel-effort-list', 'momentumScrollEnd', efforts.indexOf(8.5));
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      rpe: 8.5,
    });
    spin('focus-wheel-effort-list', 'momentumScrollEnd', 0);
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      rpe: null,
    });
  });

  it('logs an unrated set without rating it', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    const { callbacks } = renderSets({ metricColumn: 'rir' });
    fireEvent.press(screen.getByRole('button', { name: 'Reps for set 1' }));
    fireEvent.press(logButtons().at(-1)!);
    expect(callbacks.onCompleteSet).toHaveBeenCalledWith('101');
    expect(callbacks.onCommitField).not.toHaveBeenCalled();
  });

  it('leaves the effort and unit wheels out when the table has neither', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    renderSets({ metricColumn: 'volume' });
    fireEvent.press(screen.getByRole('button', { name: 'Reps for set 1' }));
    expect(screen.queryByTestId('focus-wheel-effort')).toBeNull();
    expect(screen.queryByTestId('focus-wheel-unit')).toBeNull();
  });

  it('switches the unit once a spinning weight has landed, in the new steps', () => {
    useAppPreferencesStore.setState({ focusSetInput: 'wheels' });
    const onSwitchUnit = jest.fn();
    const { callbacks, rerenderSets } = renderSets({ onSwitchUnit });
    fireEvent.press(screen.getByRole('button', { name: 'Weight for set 1' }));
    const kilos = options('focus-wheel-weight-list');
    const target = kilos.findIndex((o) => o.value === 60) + 1;

    spin('focus-wheel-weight-list', 'scrollBeginDrag');
    spin('focus-wheel-unit-list', 'momentumScrollEnd', 1);
    expect(onSwitchUnit).not.toHaveBeenCalled();
    spin('focus-wheel-weight-list', 'momentumScrollEnd', target);
    const picked = kilos[target].value;
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
      weight: picked,
    });
    expect(onSwitchUnit).toHaveBeenCalledTimes(1);
    expect(onSwitchUnit).toHaveBeenCalledWith('weight');

    rerenderSets({
      onSwitchUnit,
      weightUnit: 'lbs',
      sets: [makeSet({ weight: picked })],
    });
    expect(
      screen.getByTestId('focus-wheel-weight').props.accessibilityValue.text
    ).toBe(String(Math.round(picked * 2.20462 * 10) / 10));
    expect(options('focus-wheel-weight-list').length).not.toBe(kilos.length);
  });
});

describe('deleting sets', () => {
  const two = [makeSet(), makeSet({ id: 102, set_number: 2 })];

  it('deletes the current set from its card, whatever the exercise tracks', () => {
    for (const modality of ['weight_reps', 'duration'] as const) {
      const { callbacks, unmount } = renderSets({
        sets: two,
        modality,
        activeSetId: '101',
        withDelete: true,
      });
      fireEvent.press(screen.getByTestId('focus-set-delete'));
      expect(callbacks.onDeleteSet).toHaveBeenCalledWith('101');
      unmount();
    }
  });

  it('takes the last set off beside Add set, but never a logged one', () => {
    const { callbacks, rerenderSets } = renderSets({
      sets: two,
      activeSetId: '101',
      withDelete: true,
    });
    fireEvent.press(screen.getByTestId('focus-remove-last-set'));
    expect(callbacks.onDeleteSet).toHaveBeenCalledWith('102');
    rerenderSets({
      sets: two,
      activeSetId: '101',
      withDelete: true,
      completedSetIds: { '102': 1 },
    });
    expect(screen.getByTestId('focus-remove-last-set')).toBeDisabled();
  });
});

describe('live strength keypad', () => {
  const next = jest.fn();
  const done = jest.fn();
  function WithKeypad({ children }: React.PropsWithChildren) {
    const [target, setTarget] = React.useState<KeypadTarget | null>(null);
    const bind = React.useCallback((field: KeypadTarget) => {
      setTarget(field);
      return () => setTarget((current) => (current === field ? null : current));
    }, []);
    return (
      <WorkoutKeypadContext.Provider value={bind}>
        {children}
        {target && (
          <WorkoutKeypad
            target={target}
            onDone={done}
            scrollRef={{ current: null }}
            actions={[{ key: 'next', label: 'Next', onPress: next }]}
          />
        )}
      </WorkoutKeypadContext.Provider>
    );
  }
  const key = (name: string) => screen.getByRole('button', { name });
  const press = (...keys: string[]) =>
    keys.forEach((name) => fireEvent.press(key(name)));

  beforeAll(async () => {
    await initializeI18n('en');
  });
  beforeEach(() => {
    __resetAppPreferencesStoreForTests();
    jest.clearAllMocks();
  });

  it.each([false, true])(
    'replaces selected weight and edits at the caret without logging (compact: %s)',
    (tail) => {
      const { getByLabelText, callbacks } = renderSets({ tail }, WithKeypad);
      const weight = getByLabelText('Weight for set 1');
      expect(weight.props.showSoftInputOnFocus).toBe(false);
      fireEvent(weight, 'focus');
      press('2', '5', '.', '5', '.');
      expect(weight.props.value).toBe('25.5');
      fireEvent(weight, 'selectionChange', {
        nativeEvent: { selection: { start: 0, end: 1 } },
      });
      press('3', 'Backspace', '4', 'Next');
      expect(weight.props.value).toBe('45.5');
      expect(next).toHaveBeenCalledTimes(1);
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
      fireEvent(weight, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 45.5,
      });
      expect(screen.queryByLabelText('Backspace')).toBeNull();
      expect(callbacks.onCompleteSet).not.toHaveBeenCalled();
    }
  );

  it('uses the existing increment and integer-only keys for reps', () => {
    const { getByLabelText, callbacks } = renderSets({}, WithKeypad);
    const reps = getByLabelText('Reps for set 1');
    fireEvent(reps, 'focus');
    expect(key('.')).toBeDisabled();
    press('8', 'Increase value');
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      reps: 9,
    });
    press('Hide keyboard');
    expect(done).toHaveBeenCalledTimes(1);
    expect(callbacks.onCompleteSet).not.toHaveBeenCalled();
  });

  it('steps a typed RPE across the half-point threshold on the keypad', () => {
    const { getByLabelText, callbacks } = renderSets({}, WithKeypad);
    fireEvent(getByLabelText('RPE for set 1'), 'focus');
    press('6', 'Increase value');
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      rpe: 6.5,
    });
  });

  it('supports assisted weights and steps a negative draft', () => {
    const { getByLabelText, callbacks } = renderSets(
      { modality: 'bodyweight_reps' },
      WithKeypad
    );
    fireEvent(getByLabelText('Weight for set 1'), 'focus');
    press('5', 'Change sign', 'Decrease value');
    expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
      weight: -7.5,
    });
  });

  it('groups four-digit weights only outside the editor', () => {
    expect(formatFocusWeight(1000, 'kg')).toBe('1,000');
    const { getByLabelText } = renderSets(
      { sets: [makeSet({ weight: 1000 })] },
      WithKeypad
    );
    const weight = getByLabelText('Weight for set 1');
    expect(weight.props.value).toBe('1000');
    fireEvent(weight, 'focus');
    press('Backspace', '.', '5');
    expect(weight.props.value).toBe('0.5');
  });

  it.each([
    ['rpe', null, 1],
    ['rpe', 1, 1],
    ['rpe', 1.5, 1],
    ['rir', 1, 0],
  ] as const)(
    'respects the %s minimum when decrementing %s',
    (metricColumn, initial, minimum) => {
      const { getByLabelText, callbacks } = renderSets(
        { metricColumn, sets: [makeSet({ [metricColumn]: initial })] },
        WithKeypad
      );
      fireEvent(
        getByLabelText(metricColumn.toUpperCase() + ' for set 1'),
        'focus'
      );
      press('Decrease value');
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        [metricColumn]: minimum,
      });
    }
  );

  it.each(['Increase value', 'Increase reps for set 1'])(
    'reselects the whole adjusted value after %s and preserves rapid consecutive taps',
    (action) => {
      const { getByLabelText, rerenderSets } = renderSets(
        { sets: [makeSet({ reps: 9 })] },
        WithKeypad
      );
      const reps = getByLabelText('Reps for set 1');
      fireEvent(reps, 'focus');
      press(action);
      rerenderSets({ sets: [makeSet({ reps: 10 })] });
      expect(reps.props.selection).toEqual({ start: 0, end: 2 });
      act(() => press('3', '2'));
      expect(reps.props.value).toBe('32');
    }
  );

  it('commits a draft in its original unit before switching from kg to lb', () => {
    const { getByLabelText, rerenderSets, callbacks } = renderSets(
      { weightUnit: 'kg' },
      WithKeypad
    );
    const weight = getByLabelText('Weight for set 1');
    fireEvent(weight, 'focus');
    press('1', '5');
    rerenderSets({ weightUnit: 'lbs' });
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { weight: 15 });
  });

  it('replaces the full converted value when the weight unit changes mid-edit', () => {
    const { getByLabelText, rerenderSets } = renderSets(
      { weightUnit: 'kg' },
      WithKeypad
    );
    const weight = getByLabelText('Weight for set 1');
    fireEvent(weight, 'focus');
    rerenderSets({ weightUnit: 'lbs' });
    expect(weight.props.value).toBe('132.3');
    press('5');
    expect(weight.props.value).toBe('5');
  });

  it('keeps the sign at the start and accepts a pasted typographic minus', () => {
    const { getByLabelText, callbacks } = renderSets(
      { modality: 'bodyweight_reps' },
      WithKeypad
    );
    const weight = getByLabelText('Weight for set 1');
    fireEvent(weight, 'focus');
    fireEvent.changeText(weight, '−5');
    fireEvent(weight, 'selectionChange', {
      nativeEvent: { selection: { start: 0, end: 0 } },
    });
    press('1', 'Change sign');
    fireEvent(weight, 'blur');
    expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { weight: 15 });
  });

  it('uses the app decimal separator in German', async () => {
    await i18n.changeLanguage('de');
    try {
      const { getByDisplayValue, callbacks, unmount } = renderSets(
        {},
        WithKeypad
      );
      const weight = getByDisplayValue('60');
      fireEvent(weight, 'focus');
      press('1', '2', ',', '5');
      expect(weight.props.value).toBe('12,5');
      unmount();
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 12.5,
      });
    } finally {
      await i18n.changeLanguage('en');
    }
  });
});
