import React from 'react';
import { Dimensions } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import FocusEffortSheet from '../../src/components/FocusEffortSheet';
import { useActiveWorkoutStore } from '../../src/stores/activeWorkoutStore';
import { stepRpe } from '../../src/utils/workoutSession';
import FocusPrCard, { PR_CARD_MS } from '../../src/components/FocusPrCard';

// The slider is adjusted the way a screen reader would: higher effort or lower.
const adjust = (
  utils: { getByTestId: (id: string) => never },
  action: 'increment' | 'decrement'
) =>
  fireEvent(utils.getByTestId('focus-effort-slider'), 'accessibilityAction', {
    nativeEvent: { actionName: action },
  });

describe('FocusEffortSheet', () => {
  const setup = (metric: 'rpe' | 'rir' = 'rpe', initialValue = 8) => {
    const onSave = jest.fn();
    const onSkip = jest.fn();
    const utils = render(
      <FocusEffortSheet
        visible
        title="Bench Press"
        setLabel="Set 2"
        summary="82.5 kg × 8"
        metric={metric}
        initialValue={initialValue}
        onSave={onSave}
        onSkip={onSkip}
      />
    );
    return { ...utils, onSave, onSkip };
  };

  it('keeps the set description and the adjustable effort control accessible at the largest text size', () => {
    const size = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 320, height: 640, scale: 3, fontScale: 3.571 });
    try {
      const row = setup('rpe', 9.5);
      expect(
        row.getByTestId('focus-effort-summary').props.numberOfLines
      ).toBeUndefined();
      for (const id of ['focus-effort-skip', 'focus-effort-save']) {
        expect(row.getByTestId(id).props.className).toContain('min-h-14');
      }
      adjust(row, 'increment');
      expect(
        row.getByTestId('focus-effort-slider').props.accessibilityValue.now
      ).toBe(10);
      fireEvent.press(row.getByTestId('focus-effort-save'));
      expect(row.onSave).toHaveBeenCalledWith(10);
    } finally {
      size.mockRestore();
    }
  });

  it('starts at the given RPE with the reps left and saves the value', () => {
    const utils = setup();
    const { getByText, getByTestId, onSave } = utils;
    expect(getByText('Bench Press')).toBeTruthy();
    expect(getByTestId('focus-effort-summary').props.children).toBe(
      'Set 2 · 82.5 kg × 8'
    );
    expect(getByText('2 reps left')).toBeTruthy();
    expect(getByText('· Hard')).toBeTruthy();
    adjust(utils, 'increment');
    expect(getByText('1.5 reps left')).toBeTruthy();
    adjust(utils, 'increment');
    expect(getByText('1 rep left')).toBeTruthy();
    adjust(utils, 'increment');
    adjust(utils, 'increment');
    adjust(utils, 'increment');
    expect(getByText('Max effort')).toBeTruthy();
    expect(getByTestId('focus-effort-value').props.children).toBe('10');
    fireEvent.press(getByTestId('focus-effort-save'));
    expect(onSave).toHaveBeenCalledWith(10);
  });

  it('moves in half points above RPE 6 and whole points below, as the watches do', () => {
    const utils = setup('rpe', 7);
    adjust(utils, 'decrement');
    fireEvent.press(utils.getByTestId('focus-effort-save'));
    expect(utils.onSave).toHaveBeenLastCalledWith(6.5);
    adjust(utils, 'decrement');
    adjust(utils, 'decrement');
    fireEvent.press(utils.getByTestId('focus-effort-save'));
    expect(utils.onSave).toHaveBeenLastCalledWith(5);
  });

  it('shows the logged load and the running rest, and no reps left for a hold', () => {
    useActiveWorkoutStore.setState({
      rest: {
        ...useActiveWorkoutStore.getState().rest,
        state: 'resting',
        endsAt: Date.now() + 88_000,
        durationSec: 90,
        pausedRemainingMs: null,
      },
    });
    const utils = render(
      <FocusEffortSheet
        visible
        title="Plank"
        setLabel="Set 2"
        summary="0:45"
        timed
        metric="rpe"
        initialValue={8}
        onSave={jest.fn()}
        onSkip={jest.fn()}
      />
    );
    expect(utils.getByTestId('focus-effort-summary').props.children).toBe(
      'Set 2 · 0:45'
    );
    expect(utils.getByText(/^Rest 1:2\d$|^Rest 1:28$/)).toBeTruthy();
    expect(utils.getByText('How hard was that hold?')).toBeTruthy();
    expect(utils.queryByText(/reps? left/)).toBeNull();
    useActiveWorkoutStore.setState({
      rest: { ...useActiveWorkoutStore.getState().rest, state: 'ready' },
    });
  });

  it('asks a neutral question for a cardio set, not the hold wording', () => {
    const { getByText, queryByText } = render(
      <FocusEffortSheet
        visible
        title="Run"
        setLabel="Set 1"
        summary="25:00"
        timed
        cardio
        metric="rpe"
        initialValue={8}
        onSave={jest.fn()}
        onSkip={jest.fn()}
      />
    );
    expect(getByText('How hard was that?')).toBeTruthy();
    expect(queryByText('How hard was that hold?')).toBeNull();
    expect(getByText('Set 1 · 25:00')).toBeTruthy();
  });

  it('stays inside 1 to 10 and can be skipped', () => {
    const utils = setup('rpe', 1);
    const { getByTestId, onSkip, onSave } = utils;
    adjust(utils, 'decrement');
    expect(getByTestId('focus-effort-value').props.children).toBe('1');
    fireEvent.press(getByTestId('focus-effort-skip'));
    expect(onSkip).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('uses the 0 to 5 reps in reserve scale for RIR', () => {
    const utils = setup('rir', 2);
    const { getByText, getByTestId, onSave } = utils;
    // Higher effort is fewer reps in reserve.
    adjust(utils, 'increment');
    adjust(utils, 'increment');
    adjust(utils, 'increment');
    expect(getByText('Nothing left')).toBeTruthy();
    fireEvent.press(getByTestId('focus-effort-save'));
    expect(onSave).toHaveBeenCalledWith(0);
  });
});

describe('FocusPrCard', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows the record and closes on its own after about five seconds', () => {
    const onClose = jest.fn();
    const { getByText, getByTestId } = render(
      <FocusPrCard
        visible
        exerciseName="Bench Press"
        load="85 kg × 8"
        detail={{ gain: '+2.5 kg', previous: '82.5 kg' }}
        onClose={onClose}
      />
    );
    expect(getByText('New PR!')).toBeTruthy();
    expect(getByTestId('focus-pr-load').props.children).toBe('85 kg × 8');
    expect(
      getByText('+2.5 kg over your previous best of 82.5 kg')
    ).toBeTruthy();
    act(() => {
      jest.advanceTimersByTime(PR_CARD_MS - 1);
    });
    expect(onClose).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(2);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes at once on Continue', () => {
    const onClose = jest.fn();
    const { getByTestId } = render(
      <FocusPrCard
        visible
        exerciseName="Bench Press"
        load="85 kg × 8"
        detail={null}
        onClose={onClose}
      />
    );
    fireEvent.press(getByTestId('focus-pr-continue'));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('stepRpe', () => {
  it('steps by half from 6 up and stops at both ends', () => {
    expect(stepRpe(5, 1)).toBe(6);
    expect(stepRpe(6, 1)).toBe(6.5);
    expect(stepRpe(6.5, -1)).toBe(6);
    expect(stepRpe(6, -1)).toBe(5);
    expect(stepRpe(10, 1)).toBeNull();
    expect(stepRpe(1, -1)).toBeNull();
    // Unrated, and a typed value between two steps.
    expect(stepRpe(0, 1)).toBe(1);
    expect(stepRpe(0, -1)).toBe(1);
    expect(stepRpe(4.5, -1)).toBe(4);
  });
});
