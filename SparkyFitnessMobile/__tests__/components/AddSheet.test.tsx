import React from 'react';
import { BackHandler, Dimensions, Platform } from 'react-native';
import { render, fireEvent, act } from '@testing-library/react-native';
import AddSheet, { type AddSheetRef } from '../../src/components/AddSheet';
import {
  __resetAppPreferencesStoreForTests,
  useAppPreferencesStore,
} from '../../src/stores/appPreferencesStore';
import { catalogText } from '../helpers/catalogText';

let mockAiServiceSetting: { service_type: string } | null = {
  service_type: 'openai',
};
jest.mock('../../src/hooks/useActiveAiServiceSetting', () => ({
  useActiveAiServiceSetting: () => ({
    data: mockAiServiceSetting,
    isLoading: false,
  }),
}));

const mockBottomSheetControls = {
  openCount: 0,
  isPresentBlocked: false,
  present: jest.fn(() => {
    if (mockBottomSheetControls.isPresentBlocked) {
      return;
    }
    mockBottomSheetControls.openCount += 1;
  }),
  dismiss: jest.fn(),
  onDismiss: undefined as (() => void) | undefined,
  onAnimate: undefined as
    ((fromIndex: number, toIndex: number) => void) | undefined,
  onChange: undefined as ((index: number) => void) | undefined,
};

jest.mock('@gorhom/bottom-sheet', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    BottomSheetModal: React.forwardRef(
      (
        { children, onDismiss, onAnimate, onChange, backdropComponent }: any,
        ref
      ) => {
        // Test mock stashes the latest handlers for assertions; writing to the
        // module-scoped controls during the mock's render is intentional.
        mockBottomSheetControls.onDismiss = onDismiss;
        mockBottomSheetControls.onAnimate = onAnimate;
        mockBottomSheetControls.onChange = onChange;

        React.useImperativeHandle(ref, () => ({
          present: mockBottomSheetControls.present,
          dismiss: mockBottomSheetControls.dismiss,
        }));

        return React.createElement(
          View,
          { testID: 'add-sheet-modal' },
          backdropComponent ? backdropComponent({}) : null,
          children
        );
      }
    ),
    BottomSheetView: ({ children }: any) =>
      React.createElement(View, null, children),
    BottomSheetScrollView: ({ children }: any) =>
      React.createElement(View, null, children),
    BottomSheetBackdrop: () => null,
  };
});

// Items of features turned off in Settings → Features.
let mockUnavailableItems = new Set<string>();
jest.mock('../../src/hooks/useAddMenuItemAvailable', () => ({
  useAddMenuItemAvailable: () => (key: string) =>
    !mockUnavailableItems.has(key),
}));

// The sync items' state and what a tap does.
const mockSyncItem = jest.fn();
let mockSyncStates: Record<
  string,
  {
    status: 'idle' | 'running' | 'ok' | 'partial' | 'failed';
    syncedAt: number | null;
  }
> = {};
jest.mock('../../src/hooks/useManualSyncItems', () => ({
  useManualSyncItems: () => ({
    stateOf: (key: string) =>
      mockSyncStates[key] ?? { status: 'idle', syncedAt: null },
    syncItem: (key: string) => mockSyncItem(key),
  }),
}));

function renderAddSheet(
  overrides: Partial<React.ComponentProps<typeof AddSheet>> = {}
) {
  const ref = React.createRef<AddSheetRef>();
  const props = {
    onAddFood: jest.fn(),
    onStartWorkout: jest.fn(),
    onAddActivity: jest.fn(),
    onLogWorkout: jest.fn(),
    onSyncHealthData: jest.fn(),
    onBarcodeScan: jest.fn(),
    onAddMeasurements: jest.fn(),
    onAddProgressPhotos: jest.fn(),
    onAddSymptoms: jest.fn(),
    onAskSparky: jest.fn(),
    onAddJournal: jest.fn(),
    ...overrides,
  };
  const utils = render(<AddSheet ref={ref} {...props} />);
  return { ref, props, ...utils };
}

describe('AddSheet', () => {
  let requestAnimationFrameSpy: jest.SpyInstance<
    number,
    [FrameRequestCallback]
  >;
  let cancelAnimationFrameSpy: jest.SpyInstance<void, [number]>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockUnavailableItems = new Set();
    mockSyncStates = {};
    mockBottomSheetControls.openCount = 0;
    mockBottomSheetControls.isPresentBlocked = false;
    mockBottomSheetControls.onDismiss = undefined;
    mockBottomSheetControls.onAnimate = undefined;
    mockBottomSheetControls.onChange = undefined;
    requestAnimationFrameSpy = jest
      .spyOn(global, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        callback(0);
        return 1;
      });
    cancelAnimationFrameSpy = jest
      .spyOn(global, 'cancelAnimationFrame')
      .mockImplementation(() => {});
  });

  afterEach(() => {
    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  it('re-presents after dismiss if present is requested while a close is still winding down', () => {
    const { ref } = renderAddSheet();

    act(() => ref.current?.present());
    expect(mockBottomSheetControls.openCount).toBe(1);

    mockBottomSheetControls.isPresentBlocked = true;
    mockBottomSheetControls.onAnimate?.(0, -1);
    act(() => ref.current?.present());

    expect(mockBottomSheetControls.openCount).toBe(1);

    mockBottomSheetControls.isPresentBlocked = false;
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(mockBottomSheetControls.openCount).toBe(2);
  });

  it('does not re-present after dismiss when no new present was requested', () => {
    const onDismissWithoutAction = jest.fn();
    const { ref } = renderAddSheet({ onDismissWithoutAction });

    act(() => ref.current?.present());
    expect(mockBottomSheetControls.openCount).toBe(1);

    mockBottomSheetControls.onAnimate?.(0, -1);
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(mockBottomSheetControls.openCount).toBe(1);
    expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
  });

  it('shows the rows in the saved order and leaves out hidden ones', () => {
    __resetAppPreferencesStoreForTests();
    useAppPreferencesStore.setState({
      addMenuOrder: ['syncHealth', 'askSparky'],
      hiddenAddMenuItems: ['progressPhotos'],
    });
    const { queryByText, toJSON } = renderAddSheet();

    expect(queryByText('Progress Photos')).toBeNull();
    const text = JSON.stringify(toJSON());
    // Saved rows first, then the rest in their usual order.
    expect(text.indexOf('Sync Health')).toBeLessThan(
      text.indexOf('Ask Sparky')
    );
    __resetAppPreferencesStoreForTests();
  });

  it('puts a chosen item on a big card and the old card in the rows', () => {
    __resetAppPreferencesStoreForTests();
    useAppPreferencesStore.setState({
      addMenuCards: ['askSparky', 'exercise', 'measurements', 'scanFood'],
    });
    const onAskSparky = jest.fn();
    const { getByText } = renderAddSheet({ onAskSparky });

    // Ask Sparky is a card now, Food is a row, and both still work.
    fireEvent.press(getByText('Ask Sparky'));
    expect(onAskSparky).toHaveBeenCalled();
    expect(getByText('Food')).toBeTruthy();
    __resetAppPreferencesStoreForTests();
  });

  it('shows an item as the style the person chose', () => {
    __resetAppPreferencesStoreForTests();
    useAppPreferencesStore.getState().setAddMenuRowStyle('symptoms', 'action');
    const onAddSymptoms = jest.fn();
    const { getByText } = renderAddSheet({ onAddSymptoms });

    // A button now, and it still works.
    fireEvent.press(getByText('Symptoms & Health'));
    expect(onAddSymptoms).toHaveBeenCalledTimes(1);
    __resetAppPreferencesStoreForTests();
  });

  it('keeps action button labels single-line and auto-fitted after menu rows change (#3873)', () => {
    __resetAppPreferencesStoreForTests();
    const { getByText } = renderAddSheet({ onAddMood: jest.fn() });

    expect(getByText('Mood').props.className).toBe(
      'text-text-primary text-base font-medium'
    );
    const askSparkyBefore = getByText('Ask Sparky');
    expect(askSparkyBefore.props.numberOfLines).toBe(1);
    expect(askSparkyBefore.props.adjustsFontSizeToFit).toBe(true);
    expect(askSparkyBefore.props.minimumFontScale).toBe(0.8);

    // Change the menu's rows while the sheet stays mounted.
    act(() => {
      useAppPreferencesStore.getState().setAddMenuRowStyle('mood', 'list');
    });

    expect(getByText('Mood').props.className).toBe(
      'flex-1 text-text-primary text-base font-medium ml-3'
    );
    const askSparkyAfter = getByText('Ask Sparky');
    expect(askSparkyAfter.props.numberOfLines).toBe(1);
    expect(askSparkyAfter.props.adjustsFontSizeToFit).toBe(true);
    expect(askSparkyAfter.props.minimumFontScale).toBe(0.8);

    const syncHealthAfter = getByText('Sync Health');
    expect(syncHealthAfter.props.numberOfLines).toBe(1);
    expect(syncHealthAfter.props.adjustsFontSizeToFit).toBe(true);
    __resetAppPreferencesStoreForTests();
  });

  it('opens the exercise sub-menu from a row', () => {
    __resetAppPreferencesStoreForTests();
    useAppPreferencesStore.setState({
      addMenuCards: ['food', 'mood', 'measurements', 'scanFood'],
    });
    const { getByText } = renderAddSheet({ onAddMood: jest.fn() });

    fireEvent.press(getByText('Exercise'));
    expect(getByText('Workout')).toBeTruthy();
    __resetAppPreferencesStoreForTests();
  });

  it('renders the quick action tiles with their short names', () => {
    const { ref, getByText } = renderAddSheet();

    act(() => ref.current?.present());
    expect(getByText('Quick Actions')).toBeTruthy();
    expect(getByText('Measure')).toBeTruthy();
    expect(getByText('Scan')).toBeTruthy();
  });

  it('invokes onAddProgressPhotos when the Progress Photos row is pressed', () => {
    const onAddProgressPhotos = jest.fn();
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddProgressPhotos,
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Progress Photos'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onAddProgressPhotos).toHaveBeenCalledTimes(1);
    expect(onDismissWithoutAction).not.toHaveBeenCalled();
  });

  it('invokes onAddJournal when the Journal row is pressed', () => {
    const onAddJournal = jest.fn();
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddJournal,
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Journal'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onAddJournal).toHaveBeenCalledTimes(1);
    expect(onDismissWithoutAction).not.toHaveBeenCalled();
  });

  it('leaves the Journal row out when it has no handler', () => {
    const { queryByText } = renderAddSheet({ onAddJournal: undefined });

    expect(queryByText('Journal')).toBeNull();
  });

  it('invokes onSyncHealthData when the Sync Health button is pressed', () => {
    const onSyncHealthData = jest.fn();
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onSyncHealthData,
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Sync Health'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onSyncHealthData).toHaveBeenCalledTimes(1);
    expect(onDismissWithoutAction).not.toHaveBeenCalled();
  });

  it('invokes onAddSymptoms when the Symptoms & Health row is pressed', () => {
    const onAddSymptoms = jest.fn();
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddSymptoms,
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Symptoms & Health'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onAddSymptoms).toHaveBeenCalledTimes(1);
    expect(onDismissWithoutAction).not.toHaveBeenCalled();
  });

  it('invokes onAddMood when the secondary Mood row is pressed', () => {
    const onAddMood = jest.fn();
    const { ref, getByText } = renderAddSheet({ onAddMood });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Mood'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onAddMood).toHaveBeenCalledTimes(1);
  });

  it('invokes onCopyFromYesterday when the Copy from yesterday row is pressed', () => {
    const onCopyFromYesterday = jest.fn();
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onCopyFromYesterday,
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Copy from yesterday'));
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onCopyFromYesterday).toHaveBeenCalledTimes(1);
    expect(onDismissWithoutAction).not.toHaveBeenCalled();
  });

  it('leaves the Copy from yesterday row out when it has no handler', () => {
    const { ref, queryByText } = renderAddSheet();

    act(() => ref.current?.present());

    expect(queryByText('Copy from yesterday')).toBeNull();
  });

  describe('describe meal (#1703)', () => {
    afterEach(() => {
      mockAiServiceSetting = { service_type: 'openai' };
    });

    it('is offered while AI is configured and runs its handler', () => {
      mockAiServiceSetting = { service_type: 'openai' };
      const onDescribeMeal = jest.fn();
      const { getByText } = renderAddSheet({ onDescribeMeal });
      fireEvent.press(getByText('Describe Meal'));
      expect(onDescribeMeal).toHaveBeenCalledTimes(1);
    });

    it('is left out when no AI provider is configured', () => {
      mockAiServiceSetting = null;
      // The handler is passed, so only the missing AI provider hides it.
      const { queryByText } = renderAddSheet({ onDescribeMeal: jest.fn() });
      expect(queryByText('Describe Meal')).toBeNull();
    });
  });

  describe('items of optional features', () => {
    afterEach(() => __resetAppPreferencesStoreForTests());

    it('offers the Oral care row while oral care is on, and leaves it out while it is off', () => {
      const onAddOralCare = jest.fn();
      const shown = renderAddSheet({ onAddOralCare });
      fireEvent.press(shown.getByText('Oral care'));
      expect(onAddOralCare).toHaveBeenCalledTimes(1);
      shown.unmount();

      mockUnavailableItems = new Set(['oralCare']);
      const hidden = renderAddSheet({ onAddOralCare });
      expect(hidden.queryByText('Oral care')).toBeNull();
      // The rest of the sheet is untouched.
      expect(hidden.getByText('Symptoms & Health')).toBeTruthy();
    });

    it('leaves the card slot of a turned-off item empty, keeping the other cards', () => {
      __resetAppPreferencesStoreForTests();
      useAppPreferencesStore.setState({
        addMenuCards: ['oralCare', 'exercise', 'measurements', 'scanFood'],
      });
      mockUnavailableItems = new Set(['oralCare']);
      const { queryByText, getByText, getByTestId } = renderAddSheet({
        onAddOralCare: jest.fn(),
      });
      expect(queryByText('Oral care')).toBeNull();
      // Its slot stays, empty, so the other cards keep their width.
      expect(getByTestId('add-sheet-empty-card-oralCare')).toBeTruthy();
      expect(getByText('Measure')).toBeTruthy();
      // Food, moved off the cards, is still offered below them.
      expect(getByText('Food')).toBeTruthy();
    });

    it('offers the cycle row only while cycle is on', () => {
      const onOpenCycle = jest.fn();
      const shown = renderAddSheet({ onOpenCycle, cycleLabel: 'Cycle' });
      fireEvent.press(shown.getByText('Cycle'));
      expect(onOpenCycle).toHaveBeenCalledTimes(1);
      shown.unmount();

      mockUnavailableItems = new Set(['wellness']);
      const hidden = renderAddSheet({ onOpenCycle, cycleLabel: 'Cycle' });
      expect(hidden.queryByText('Cycle')).toBeNull();
    });

    it('offers the Blood Pressure row while it is on, and leaves it out while it is off', () => {
      const onAddBloodPressure = jest.fn();
      const shown = renderAddSheet({ onAddBloodPressure });
      fireEvent.press(shown.getByText('Blood Pressure'));
      expect(onAddBloodPressure).toHaveBeenCalledTimes(1);
      shown.unmount();

      mockUnavailableItems = new Set(['bloodPressure']);
      const hidden = renderAddSheet({ onAddBloodPressure });
      expect(hidden.queryByText('Blood Pressure')).toBeNull();
      expect(hidden.getByText('Symptoms & Health')).toBeTruthy();
    });

    it('offers the Lab Results row while it is on, and leaves it out while it is off', () => {
      const shown = renderAddSheet({ onAddLabResult: jest.fn() });
      expect(shown.getByText('Lab Results')).toBeTruthy();
      shown.unmount();

      mockUnavailableItems = new Set(['labResults']);
      const hidden = renderAddSheet({ onAddLabResult: jest.fn() });
      expect(hidden.queryByText('Lab Results')).toBeNull();
      expect(hidden.getByText('Symptoms & Health')).toBeTruthy();
    });
  });

  it('opens the Lab Results chooser from a row, without dismissing the sheet', () => {
    const { ref, getByText, queryByText } = renderAddSheet({
      onAddLabResult: jest.fn(),
      onImportLabResult: jest.fn(),
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Lab Results'));

    expect(getByText('Add manually')).toBeTruthy();
    expect(getByText('Import from a report')).toBeTruthy();
    expect(queryByText('Food')).toBeNull();
    expect(mockBottomSheetControls.dismiss).not.toHaveBeenCalled();
  });

  it('fires onAddLabResult from the Lab Results chooser and dismisses the sheet', () => {
    const onAddLabResult = jest.fn();
    const onImportLabResult = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddLabResult,
      onImportLabResult,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Lab Results'));
    fireEvent.press(getByText('Add manually'));

    expect(onAddLabResult).toHaveBeenCalledTimes(1);
    expect(onImportLabResult).not.toHaveBeenCalled();
    expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
  });

  it('fires onImportLabResult from the Lab Results chooser and dismisses the sheet', () => {
    const onAddLabResult = jest.fn();
    const onImportLabResult = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddLabResult,
      onImportLabResult,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Lab Results'));
    fireEvent.press(getByText('Import from a report'));

    expect(onImportLabResult).toHaveBeenCalledTimes(1);
    expect(onAddLabResult).not.toHaveBeenCalled();
    expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
  });

  it('closes the whole sheet from Done while the Lab Results chooser is open', () => {
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({
      onAddLabResult: jest.fn(),
      onImportLabResult: jest.fn(),
      onDismissWithoutAction,
    });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Lab Results'));
    expect(getByText('Add manually')).toBeTruthy();

    fireEvent.press(getByText('Done'));
    expect(mockBottomSheetControls.dismiss).toHaveBeenCalled();
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
  });

  it('dismisses from Done without counting as an action', () => {
    const onDismissWithoutAction = jest.fn();
    const { ref, getByText } = renderAddSheet({ onDismissWithoutAction });

    act(() => ref.current?.present());
    fireEvent.press(getByText('Done'));
    expect(mockBottomSheetControls.dismiss).toHaveBeenCalled();
    act(() => mockBottomSheetControls.onDismiss?.());

    expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
  });

  describe('rotation while open (#4438)', () => {
    const portrait = { width: 400, height: 800, scale: 2, fontScale: 1 };
    const landscape = { width: 800, height: 400, scale: 2, fontScale: 1 };
    const setWindow = (size: typeof portrait) =>
      act(() => {
        Dimensions.set({ window: size, screen: size });
      });

    beforeEach(() => setWindow(portrait));
    afterEach(() => setWindow(portrait));

    function openAndRotate() {
      const view = renderAddSheet();
      act(() => view.ref.current?.present());
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));
      expect(mockBottomSheetControls.openCount).toBe(1);
      setWindow(landscape);
      return view;
    }

    it('dismisses and presents again on the same menu', () => {
      __resetAppPreferencesStoreForTests();
      useAppPreferencesStore.setState({
        addMenuCards: ['food', 'mood', 'measurements', 'scanFood'],
      });
      const { ref, getByText } = renderAddSheet({ onAddMood: jest.fn() });
      act(() => ref.current?.present());
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));
      fireEvent.press(getByText('Exercise'));
      setWindow(landscape);

      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(mockBottomSheetControls.openCount).toBe(2);
      expect(getByText('Workout')).toBeTruthy();
      __resetAppPreferencesStoreForTests();
    });

    it('presents again after the close finishes', () => {
      openAndRotate();

      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(mockBottomSheetControls.openCount).toBe(2);
    });

    it('stays closed when the backdrop is tapped during the reopen', () => {
      const onDismissWithoutAction = jest.fn();
      const view = renderAddSheet({ onDismissWithoutAction });
      act(() => view.ref.current?.present());
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));
      setWindow(landscape);
      fireEvent.press(view.getByTestId('add-sheet-rotation-backdrop'));
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(mockBottomSheetControls.openCount).toBe(1);
      expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
    });

    it('stays closed when Done is pressed during the reopen', () => {
      const onDismissWithoutAction = jest.fn();
      const view = renderAddSheet({ onDismissWithoutAction });
      act(() => view.ref.current?.present());
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));
      setWindow(landscape);
      fireEvent.press(view.getByText('Done'));
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(mockBottomSheetControls.openCount).toBe(1);
      expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
    });

    it('is not cancelled by a late onAnimate or onChange for the old open', () => {
      openAndRotate();

      act(() => mockBottomSheetControls.onChange?.(0));
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));
      act(() => mockBottomSheetControls.onAnimate?.(0, -1));
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(mockBottomSheetControls.openCount).toBe(2);
    });
  });

  describe('guided check-in row', () => {
    it('shows with no setting to turn on, as soon as there is a handler', () => {
      const onStartCheckIn = jest.fn();
      const { ref, getByText } = renderAddSheet({ onStartCheckIn });

      act(() => ref.current?.present());

      expect(getByText('Daily Check-In')).toBeTruthy();
      expect(onStartCheckIn).not.toHaveBeenCalled();
    });

    it('is left out when hidden in Quick Actions, like any other item', () => {
      __resetAppPreferencesStoreForTests();
      useAppPreferencesStore.setState({ hiddenAddMenuItems: ['checkIn'] });
      const { ref, getByText, queryByText } = renderAddSheet({
        onStartCheckIn: jest.fn(),
      });

      act(() => ref.current?.present());

      expect(queryByText('Daily Check-In')).toBeNull();
      expect(getByText('Progress Photos')).toBeTruthy();
      __resetAppPreferencesStoreForTests();
    });

    it('shows the Check-In row before Progress Photos, first among the secondary rows', () => {
      const { ref, getAllByText } = renderAddSheet({
        onStartCheckIn: jest.fn(),
        onAddMood: jest.fn(),
      });

      act(() => ref.current?.present());

      const rowLabels = getAllByText(
        /^(Daily Check-In|Progress Photos|Mood)$/
      ).map((node) => node.props.children);
      expect(rowLabels).toEqual(['Daily Check-In', 'Progress Photos', 'Mood']);
    });

    it('invokes onStartCheckIn when the Check-In row is pressed', () => {
      const onStartCheckIn = jest.fn();
      const onAddMood = jest.fn();
      const onDismissWithoutAction = jest.fn();
      const { ref, getByText } = renderAddSheet({
        onStartCheckIn,
        onAddMood,
        onDismissWithoutAction,
      });

      act(() => ref.current?.present());
      fireEvent.press(getByText('Daily Check-In'));
      act(() => mockBottomSheetControls.onDismiss?.());

      expect(onStartCheckIn).toHaveBeenCalledTimes(1);
      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
      expect(onAddMood).not.toHaveBeenCalled();
      expect(onDismissWithoutAction).not.toHaveBeenCalled();
    });
  });

  it('offers live start, activity, and past logging in the exercise submenu', () => {
    const { ref, props, getByText, queryByText } = renderAddSheet();

    act(() => ref.current?.present({ initialMenu: 'exercise' }));

    expect(getByText('Workout')).toBeTruthy();
    expect(getByText('Live sets & reps')).toBeTruthy();
    expect(getByText('Activity')).toBeTruthy();
    expect(getByText('Log Workout')).toBeTruthy();
    expect(getByText('Past sets & reps')).toBeTruthy();
    expect(queryByText('Preset')).toBeNull();

    fireEvent.press(getByText('Workout'));
    expect(props.onStartWorkout).toHaveBeenCalledTimes(1);
    expect(props.onLogWorkout).not.toHaveBeenCalled();
  });

  it('renders Polish labels when the active i18n language is Polish', async () => {
    const {
      default: i18n,
      initializeI18n,
    } = require('../../src/localization/i18n');
    await initializeI18n('en');
    const { ref, getByText } = renderAddSheet();
    await i18n.changeLanguage('pl');
    act(() => ref.current?.present({ initialMenu: 'exercise' }));
    expect(getByText(catalogText('pl', 'addSheet.workout'))).toBeTruthy();
    expect(getByText(catalogText('pl', 'addSheet.liveSets'))).toBeTruthy();
    expect(getByText(catalogText('pl', 'addSheet.exercise'))).toBeTruthy();
    expect(getByText(catalogText('pl', 'common.done'))).toBeTruthy();
    await i18n.changeLanguage('en');
  });

  it('fires onLogWorkout from the Log Workout submenu option', () => {
    const { ref, props, getByText } = renderAddSheet();

    act(() => ref.current?.present({ initialMenu: 'exercise' }));
    fireEvent.press(getByText('Log Workout'));

    expect(props.onLogWorkout).toHaveBeenCalledTimes(1);
    expect(props.onStartWorkout).not.toHaveBeenCalled();
  });

  // BottomSheetModal does not handle Android's hardware Back, so before the
  // sheet took it the press reached navigation and closed the app from the
  // Dashboard (#2868).
  describe('Android hardware Back', () => {
    let listeners: (() => boolean | null | undefined)[];
    let remove: jest.Mock;
    let addEventListenerSpy: jest.SpyInstance;
    let osSpy: jest.ReplaceProperty<typeof Platform.OS>;

    beforeEach(() => {
      listeners = [];
      remove = jest.fn();
      osSpy = jest.replaceProperty(Platform, 'OS', 'android');
      addEventListenerSpy = jest
        .spyOn(BackHandler, 'addEventListener')
        .mockImplementation(((_event, handler) => {
          listeners.push(handler);
          return { remove };
        }) as typeof BackHandler.addEventListener);
    });

    afterEach(() => {
      addEventListenerSpy.mockRestore();
      osSpy.restore();
    });

    const pressBack = () => {
      let handled: boolean | null | undefined;
      act(() => {
        handled = listeners[listeners.length - 1]();
      });
      return handled;
    };

    const fireOpened = () =>
      act(() => mockBottomSheetControls.onAnimate?.(-1, 0));

    it('returns from the Exercise menu to the main menu', () => {
      const { ref, getByText, queryByText } = renderAddSheet();

      act(() => ref.current?.present());
      fireOpened();
      fireEvent.press(getByText('Exercise'));
      expect(getByText('Live sets & reps')).toBeTruthy();

      expect(pressBack()).toBe(true);

      expect(queryByText('Live sets & reps')).toBeNull();
      expect(getByText('Food')).toBeTruthy();
      expect(mockBottomSheetControls.dismiss).not.toHaveBeenCalled();
    });

    it('returns from the Lab Results chooser to the main menu', () => {
      const { ref, getByText, queryByText } = renderAddSheet({
        onAddLabResult: jest.fn(),
        onImportLabResult: jest.fn(),
      });

      act(() => ref.current?.present());
      fireOpened();
      fireEvent.press(getByText('Lab Results'));
      expect(getByText('Add manually')).toBeTruthy();

      expect(pressBack()).toBe(true);

      expect(queryByText('Add manually')).toBeNull();
      expect(getByText('Food')).toBeTruthy();
      expect(mockBottomSheetControls.dismiss).not.toHaveBeenCalled();
    });

    it('returns to the main menu when the sheet opened on the Exercise menu', () => {
      const { ref, getByText, queryByText } = renderAddSheet();

      act(() => ref.current?.present({ initialMenu: 'exercise' }));
      fireOpened();

      expect(pressBack()).toBe(true);

      expect(queryByText('Live sets & reps')).toBeNull();
      expect(getByText('Food')).toBeTruthy();
      expect(mockBottomSheetControls.dismiss).not.toHaveBeenCalled();
    });

    it('closes the sheet from the main menu, like tapping outside it', () => {
      const onDismissWithoutAction = jest.fn();
      const { ref } = renderAddSheet({ onDismissWithoutAction });

      act(() => ref.current?.present());
      fireOpened();

      expect(pressBack()).toBe(true);
      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);

      act(() => mockBottomSheetControls.onDismiss?.());
      expect(onDismissWithoutAction).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalled();
    });

    it('takes Back when the open reports only onChange', () => {
      // With Android's "Remove animations" the open finishes before onAnimate
      // reaches JS and the library drops it; onChange still arrives.
      const { ref, getByText, queryByText } = renderAddSheet();

      act(() => ref.current?.present({ initialMenu: 'exercise' }));
      act(() => mockBottomSheetControls.onChange?.(0));
      expect(listeners).toHaveLength(1);

      expect(pressBack()).toBe(true);
      expect(queryByText('Live sets & reps')).toBeNull();
      expect(getByText('Food')).toBeTruthy();
    });

    it('only listens while the sheet is open', () => {
      const { ref } = renderAddSheet();

      act(() => ref.current?.present());
      expect(listeners).toHaveLength(0);

      fireOpened();
      expect(listeners).toHaveLength(1);

      act(() => mockBottomSheetControls.onDismiss?.());
      expect(remove).toHaveBeenCalled();
    });

    it('swallows Back while the sheet closes without changing its menu', () => {
      const { ref, props, getByText } = renderAddSheet();

      act(() => ref.current?.present({ initialMenu: 'exercise' }));
      fireOpened();
      fireEvent.press(getByText('Workout'));
      expect(props.onStartWorkout).toHaveBeenCalledTimes(1);
      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);

      expect(pressBack()).toBe(true);

      expect(getByText('Live sets & reps')).toBeTruthy();
      expect(mockBottomSheetControls.dismiss).toHaveBeenCalledTimes(1);
    });
  });

  describe('sync items (#3621)', () => {
    const turnOn = (...keys: string[]) => {
      __resetAppPreferencesStoreForTests();
      useAppPreferencesStore.setState({
        shownOptInAddMenuItems: keys as never,
      });
    };
    afterEach(() => __resetAppPreferencesStoreForTests());

    it('leaves a sync item out until it is turned on', () => {
      const { queryByText } = renderAddSheet();
      expect(queryByText('Sync Garmin')).toBeNull();
      expect(queryByText('Sync all')).toBeNull();
    });

    it('shows a turned-on sync item as a button with its last sync under the label', () => {
      turnOn('sync:garmin');
      mockSyncStates['sync:garmin'] = {
        status: 'ok',
        syncedAt: Date.now() - 2 * 60 * 1000,
      };
      const { getByText, getByTestId } = renderAddSheet();

      expect(getByText('Sync Garmin')).toBeTruthy();
      expect(getByText('Synced 2m ago')).toBeTruthy();
      expect(getByTestId('add-menu-status-ok')).toBeTruthy();
    });

    it('says a partial sync was partial, not plainly synced', () => {
      turnOn('sync:garmin');
      mockSyncStates['sync:garmin'] = {
        status: 'partial',
        syncedAt: Date.now() - 5 * 1000,
      };
      const { getByText, queryByText, getByTestId } = renderAddSheet();
      expect(getByText('Partly synced just now')).toBeTruthy();
      expect(queryByText(/^Synced/)).toBeNull();
      expect(getByTestId('add-menu-status-partial')).toBeTruthy();
    });

    it('says the last attempt failed beside the warning, even with no earlier sync', () => {
      turnOn('sync:hevy');
      mockSyncStates['sync:hevy'] = { status: 'failed', syncedAt: null };
      const { getByText, queryByText, getByTestId } = renderAddSheet();
      expect(getByText('Last attempt failed')).toBeTruthy();
      expect(queryByText('Not synced yet')).toBeNull();
      expect(getByTestId('add-menu-status-failed')).toBeTruthy();
    });

    it('says when it never synced', () => {
      turnOn('sync:hevy');
      const { getByText } = renderAddSheet();
      expect(getByText('Sync Hevy')).toBeTruthy();
      expect(getByText('Not synced yet')).toBeTruthy();
    });

    it('syncs on a tap and keeps the sheet open', () => {
      turnOn('sync:garmin');
      const { ref, getByText } = renderAddSheet();
      act(() => ref.current?.present());

      fireEvent.press(getByText('Sync Garmin'));

      expect(mockSyncItem).toHaveBeenCalledWith('sync:garmin');
      expect(mockBottomSheetControls.dismiss).not.toHaveBeenCalled();
    });

    it('shows a spinner and ignores taps while it runs', () => {
      turnOn('sync:garmin');
      mockSyncStates['sync:garmin'] = { status: 'running', syncedAt: null };
      const { getByText, getByTestId } = renderAddSheet();

      expect(getByText('Syncing…')).toBeTruthy();
      expect(getByTestId('add-menu-status-running')).toBeTruthy();
      fireEvent.press(getByText('Sync Garmin'));
      expect(mockSyncItem).not.toHaveBeenCalled();
    });

    it('shows a warning badge for a sync that finished with a problem', () => {
      turnOn('sync:garmin');
      mockSyncStates['sync:garmin'] = {
        status: 'partial',
        syncedAt: Date.now(),
      };
      const { getByTestId } = renderAddSheet();
      expect(getByTestId('add-menu-status-partial')).toBeTruthy();
    });

    it('offers Sync all when it is turned on', () => {
      turnOn('syncAll');
      const { getByText } = renderAddSheet();
      fireEvent.press(getByText('Sync all'));
      expect(mockSyncItem).toHaveBeenCalledWith('syncAll');
    });

    it('leaves out a sync item whose service is not connected', () => {
      turnOn('sync:garmin');
      mockUnavailableItems = new Set(['sync:garmin']);
      const { queryByText } = renderAddSheet();
      expect(queryByText('Sync Garmin')).toBeNull();
    });
  });
});
