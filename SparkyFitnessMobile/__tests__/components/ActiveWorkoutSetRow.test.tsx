import React from 'react';
import {
  Dimensions,
  Platform,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { KeyboardController } from 'react-native-keyboard-controller';
import { act, render, fireEvent, within } from '@testing-library/react-native';
import { useCSSVariable } from 'uniwind';
import type {
  ExerciseEntrySetResponse,
  ExerciseModality,
  ExerciseRecentSessionSet,
} from '@workspace/shared';
import ActiveWorkoutSetRow, {
  parseRirInput,
  parseRpeInput,
  type SetRowMode,
  type SetRowState,
} from '../../src/components/ActiveWorkoutSetRow';
import type {
  AssumedSetValues,
  WorkoutCardSet,
} from '../../src/utils/workoutSession';
import type { ActiveWorkoutMetricColumn } from '../../src/stores/appPreferencesStore';
import i18n, { initializeI18n } from '../../src/localization/i18n';
import { catalogText } from '../helpers/catalogText';

jest.mock('../../src/components/Icon', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: ({ name }: any) => <View testID={`icon-${name}`} />,
  };
});

// Distinct values per CSS variable so RPE tone-color assertions mean something
// (the global uniwind mock returns the same color for everything).
const COLORS: Record<string, string> = {
  '--color-accent-primary': '#e11d48',
  '--color-icon-success': '#22c55e',
  '--color-text-muted': '#9ca3af',
  '--color-chrome': '#111111',
  '--color-chrome-border': '#222222',
  '--color-bg-danger': '#7f1d1d',
  '--color-border-subtle': '#333333',
  '--color-cat-amber': '#f59e0b',
  '--color-cat-orange': '#f97316',
  '--color-icon-danger': '#ef4444',
};

function makeSet(
  overrides?: Partial<ExerciseEntrySetResponse>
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

interface RenderOverrides {
  set?: Partial<WorkoutCardSet>;
  modality?: ExerciseModality;
  state?: SetRowState;
  metricColumn?: ActiveWorkoutMetricColumn;
  stackedMetricLabel?: string;
  weightUnit?: 'kg' | 'lbs';
  distanceUnit?: 'km' | 'miles';
  displayNumber?: number;
  readOnly?: boolean;
  mode?: SetRowMode;
  activeField?: 'weight' | 'reps' | 'duration' | 'rpe';
  isFocused?: boolean;
  nextSetId?: string | null;
  entryId?: string;
  rpeEditable?: boolean;
  completedBadge?: boolean;
  previousSet?: ExerciseRecentSessionSet | null;
  assumed?: AssumedSetValues | null;
  /** Wire the edit-mode completion toggle (otherwise the check is static). */
  enableToggle?: boolean;
  /** Wire the set-type handler (makes the set number a menu trigger). */
  enableSetType?: boolean;
  disableSwipeDelete?: boolean;
}

function renderRow(overrides?: RenderOverrides) {
  const callbacks = {
    onComplete: jest.fn(),
    onUncomplete: jest.fn(),
    onCommitField: jest.fn(),
    onDelete: jest.fn(),
    onLongPress: jest.fn(),
    onActivateSet: jest.fn(),
    onActivateRpe: jest.fn(),
    onToggleComplete: jest.fn(),
    onEditFieldChange: jest.fn(),
    onAddSet: jest.fn(),
    onPressSetType: jest.fn(),
    onRegisterAccessoryHandle: jest.fn(),
  };
  // onToggleComplete and onPressSetType are opt-in (via enableToggle /
  // enableSetType) so most tests exercise the static-check + onLongPress
  // fallbacks.
  const { onToggleComplete, onPressSetType, ...spreadCallbacks } = callbacks;
  const buildElement = (current?: RenderOverrides) => (
    <ActiveWorkoutSetRow
      set={makeSet(current?.set as Partial<ExerciseEntrySetResponse>)}
      modality={current?.modality}
      displayNumber={current?.displayNumber ?? 1}
      state={current?.state ?? 'current'}
      metricColumn={current?.metricColumn ?? 'rpe'}
      stackedMetricLabel={current?.stackedMetricLabel}
      weightUnit={current?.weightUnit ?? 'kg'}
      distanceUnit={current?.distanceUnit}
      mode={current?.mode ?? (current?.readOnly ? 'view' : undefined)}
      activeField={current?.activeField}
      isFocused={current?.isFocused}
      nextSetId={current?.nextSetId}
      entryId={current?.entryId}
      rpeEditable={current?.rpeEditable}
      disableSwipeDelete={current?.disableSwipeDelete}
      completedBadge={current?.completedBadge}
      previousSet={current?.previousSet}
      assumed={current?.assumed}
      {...spreadCallbacks}
      onToggleComplete={current?.enableToggle ? onToggleComplete : undefined}
      onPressSetType={current?.enableSetType ? onPressSetType : undefined}
    />
  );
  const utils = render(buildElement(overrides));
  /** Re-render the same row (same callbacks) with updated overrides — e.g. the committed set flowing back. */
  const rerenderRow = (next: RenderOverrides) =>
    utils.rerender(buildElement(next));
  return { ...utils, callbacks, rerenderRow };
}

function textColor(element: { props: { style: unknown } }) {
  return StyleSheet.flatten(element.props.style as any).color;
}

describe('parseRirInput', () => {
  it('snaps to halves within 0-10 and treats blank as cleared', () => {
    expect(parseRirInput('')).toBeNull();
    expect(parseRirInput('0')).toBe(0);
    expect(parseRirInput('2.3')).toBe(2.5);
    expect(parseRirInput('14')).toBe(10);
    expect(parseRirInput('abc')).toBeNull();
  });
});

describe('parseRpeInput', () => {
  it('returns null for empty or non-numeric input', () => {
    expect(parseRpeInput('')).toBeNull();
    expect(parseRpeInput('abc')).toBeNull();
  });

  it('snaps to 0.5 steps', () => {
    expect(parseRpeInput('7')).toBe(7);
    expect(parseRpeInput('7.3')).toBe(7.5);
    expect(parseRpeInput('7.2')).toBe(7);
    expect(parseRpeInput('8.75')).toBe(9);
  });

  it('clamps to the 1–10 range', () => {
    expect(parseRpeInput('0.2')).toBe(1);
    expect(parseRpeInput('12')).toBe(10);
  });
});

describe('ActiveWorkoutSetRow', () => {
  beforeEach(() => {
    (useCSSVariable as jest.Mock).mockImplementation(
      (vars: string | string[]) =>
        Array.isArray(vars)
          ? vars.map((v) => COLORS[v] ?? '#888888')
          : (COLORS[vars] ?? '#888888')
    );
  });

  describe('done state', () => {
    it('dims the row content to 0.62 opacity but keeps the check vivid', () => {
      const { getByTestId, getByLabelText } = renderRow({ state: 'done' });
      expect(
        StyleSheet.flatten(getByTestId('set-row-content').props.style).opacity
      ).toBe(0.62);
      // The completion check sits outside the dimmed content so its green
      // matches the card/rail badges instead of fading with the row.
      expect(
        StyleSheet.flatten(getByLabelText('Un-complete set 1').props.style)
          ?.opacity
      ).toBeUndefined();
    });

    it('keeps the swipe Delete invisible at rest on a logged row', () => {
      const { getByTestId } = renderRow({ state: 'done' });
      const wrapper = getByTestId('swipeable-right-actions');
      expect(
        wrapper.findAll((node) => {
          const style = node.props.style as { opacity?: number } | undefined;
          return style?.opacity === 0;
        }).length
      ).toBeGreaterThan(0);
    });

    it('un-completes on check press', () => {
      const { getByLabelText, callbacks } = renderRow({ state: 'done' });
      fireEvent.press(getByLabelText('Un-complete set 1'));
      expect(callbacks.onUncomplete).toHaveBeenCalledWith('101');
    });

    it('drops the swipe wrapper when the host owns horizontal drags', () => {
      const { queryByTestId } = renderRow({ disableSwipeDelete: true });
      expect(queryByTestId('reanimated-swipeable')).toBeNull();
      expect(queryByTestId('set-row')).toBeTruthy();
    });

    it('exposes swipe delete', () => {
      const { getByLabelText, callbacks } = renderRow({ state: 'done' });
      fireEvent.press(getByLabelText('Delete set 1'));
      expect(callbacks.onDelete).toHaveBeenCalledWith('101');
    });
  });

  // The cursor (next-unlogged) row when the keyboard is elsewhere: it shows
  // planned values as tap-to-edit display cells plus the pulsing log ring.
  describe('current state — cursor, not focused', () => {
    it('logs an unedited row without re-committing its values (no drift)', () => {
      // lbs so a re-commit would be visible: the seeded weight display round-
      // trips lbs↔kg and drifts the stored value (60 kg → ~60.01 kg). Nothing
      // was edited, so no field commits — only completion fires.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        weightUnit: 'lbs',
      });
      fireEvent.press(getByLabelText('Log set 1'));
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
      expect(callbacks.onComplete).toHaveBeenCalledWith('101');
    });

    it('keeps inputs mounted while unfocused and reports focus up', () => {
      // Always-mounted inputs are what keep the keyboard from dipping when
      // the user taps between rows: focus lands natively and only the report
      // goes through screen state.
      const { getByLabelText, callbacks } = renderRow({ state: 'current' });
      const weight = getByLabelText('Weight');
      expect(weight.props.value).toBe('60');
      fireEvent(weight, 'focus');
      expect(callbacks.onActivateSet).toHaveBeenCalledWith('101', 'weight');
      fireEvent(getByLabelText('Reps'), 'focus');
      expect(callbacks.onActivateSet).toHaveBeenCalledWith('101', 'reps');
    });

    it('renders cells as plain text until focused — no chip chrome on the resting grid', () => {
      const { getByLabelText } = renderRow({ state: 'current' });
      const input = getByLabelText('Weight');
      expect(StyleSheet.flatten(input.props.style).backgroundColor).toBe(
        'transparent'
      );
      expect(StyleSheet.flatten(input.props.style).borderColor).toBe(
        'transparent'
      );

      // The chip + ring come back on the focused cell to mark the keyboard target.
      fireEvent(input, 'focus');
      expect(StyleSheet.flatten(input.props.style).backgroundColor).not.toBe(
        'transparent'
      );
    });

    it('reports RPE focus when the RPE column input is focused', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        metricColumn: 'rpe',
      });
      fireEvent(getByLabelText('RPE'), 'focus');
      expect(callbacks.onActivateRpe).toHaveBeenCalledWith('101');
    });

    it('renders no RPE input for a non-RPE metric column', () => {
      const { queryByLabelText, getByText } = renderRow({
        state: 'current',
        metricColumn: 'volume',
      });
      expect(queryByLabelText('RPE')).toBeNull();
      expect(getByText('600')).toBeTruthy();
    });
  });

  describe('current state — focused, editing', () => {
    it('preserves the mounted input and its uncommitted draft when the table reflows', () => {
      const row = renderRow({ isFocused: true });
      const input = row.getByLabelText('Weight');
      fireEvent.changeText(input, '123.5');
      row.rerenderRow({ isFocused: true, stackedMetricLabel: 'RPE' });
      expect(row.getByLabelText('Weight')).toBe(input);
      expect(row.getByTestId('set-row').props.accessible).toBe(false);
      expect(input.props.value).toBe('123.5');
      expect(row.getByText('kg')).toBeOnTheScreen();
      expect(row.getByText('Reps')).toBeOnTheScreen();
      expect(row.getByText('RPE')).toBeOnTheScreen();
      row.rerenderRow({ isFocused: true });
      // The old stacked height can exceed the row width after a font change.
      expect(row.getByTestId('set-row-content').props.className).toContain(
        'shrink'
      );
      expect(row.getByLabelText('Weight')).toBe(input);
      expect(input.props.value).toBe('123.5');
      expect(row.getByLabelText('Reps')).toBeOnTheScreen();
      expect(row.getByLabelText('RPE')).toBeOnTheScreen();
      expect(row.callbacks.onCommitField).not.toHaveBeenCalled();
      fireEvent(input, 'blur');
      expect(row.callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 123.5,
      });
    });

    it('keeps seconds, distance and effort labels on a stacked read-only set', () => {
      const row = renderRow({
        readOnly: true,
        displayNumber: 12,
        modality: 'duration_distance',
        distanceUnit: 'miles',
        stackedMetricLabel: 'RPE',
        set: { duration: 4525, distance: 1.609344, rpe: 8.5 },
      });
      const fields = row
        .getByTestId('set-row-content')
        .findAllByType(View)
        .filter((node) => node.props.className?.includes('flex-wrap'))
        .map((node) => within(node));
      for (const [label, value] of [
        ['Sec', '4525'],
        ['mi', '1'],
        ['RPE', '8.5'],
      ]) {
        const pair = fields.find((field) => field.queryByText(label));
        expect(pair?.getByText(value)).toBeOnTheScreen();
      }
    });

    it('commits weight in kg on blur', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        weightUnit: 'kg',
      });
      const input = getByLabelText('Weight');
      expect(input.props.value).toBe('60');
      fireEvent.changeText(input, '105');
      fireEvent(input, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 105,
      });
    });

    it('converts a typed lbs weight to kg quantized to the server precision', () => {
      // DECIMAL(10,2) storage: committing the raw conversion (61.23496995…)
      // would make the autosave echo differ and re-seed the row's drafts.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        weightUnit: 'lbs',
      });
      const input = getByLabelText('Weight');
      expect(input.props.value).toBe('132.3');
      fireEvent.changeText(input, '135');
      fireEvent(input, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 61.23,
      });
    });

    it('does not re-commit a draft that parses back to the stored weight', () => {
      // The draft can legally hold more decimals than the seeded display form
      // (it survives under focus without re-seeding). If it still quantizes to
      // the stored kg, committing it would only bump the revision.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        weightUnit: 'lbs',
        set: { weight: 61.26 },
      });
      const input = getByLabelText('Weight');
      fireEvent.changeText(input, '135.05'); // 61.2576… kg → quantizes to 61.26
      fireEvent(input, 'blur');
      const weightCommits = callbacks.onCommitField.mock.calls.filter(
        ([, patch]) => 'weight' in patch
      );
      expect(weightCommits).toHaveLength(0);
    });

    it('commits a cleared weight as null', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
      });
      const input = getByLabelText('Weight');
      fireEvent.changeText(input, '');
      fireEvent(input, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: null,
      });
    });

    it('does not re-commit an untouched weight on blur (no lbs↔kg drift)', () => {
      // Tap a set to peek, then leave without editing. The seeded display value
      // must not round-trip back through the unit conversion and drift the kg.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        weightUnit: 'lbs',
      });
      const input = getByLabelText('Weight');
      expect(input.props.value).toBe('132.3'); // 60 kg shown in lbs
      fireEvent(input, 'blur');
      const weightCommits = callbacks.onCommitField.mock.calls.filter(
        ([, patch]) => 'weight' in patch
      );
      expect(weightCommits).toHaveLength(0);
    });

    it('does not re-commit reps or RPE drafts that parse back to the stored values', () => {
      // The Android hide blurs the focused cell; a draft that only differs in
      // spelling from what is stored must not write anything.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        metricColumn: 'rpe',
        set: { reps: 8, rpe: 8 },
      });
      fireEvent.changeText(getByLabelText('Reps'), '08');
      fireEvent(getByLabelText('Reps'), 'blur');
      fireEvent.changeText(getByLabelText('RPE'), '8.0');
      fireEvent(getByLabelText('RPE'), 'blur');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('commits reps on blur', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
      });
      const input = getByLabelText('Reps');
      expect(input.props.value).toBe('10');
      fireEvent.changeText(input, '12');
      fireEvent(input, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 12 });
    });

    it('logging commits all drafts, then completes the set', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        metricColumn: 'rpe',
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      fireEvent.changeText(getByLabelText('Reps'), '8');
      fireEvent.changeText(getByLabelText('RPE'), '8.2');

      fireEvent.press(getByLabelText('Log set 1'));

      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 8 });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 8 });
      expect(callbacks.onComplete).toHaveBeenCalledWith('101');
      // Draft commits must land before completion so the completed set holds
      // exactly what the user saw.
      const completeOrder = callbacks.onComplete.mock.invocationCallOrder[0];
      for (const order of callbacks.onCommitField.mock.invocationCallOrder) {
        expect(order).toBeLessThan(completeOrder);
      }
    });

    it('commits in-progress drafts when the row deactivates without a blur', () => {
      // The accessory Done button and a tap on another row both deactivate the
      // row before the input's native blur event can reach JS — the commit
      // must not depend on blur firing.
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      fireEvent.changeText(getByLabelText('Reps'), '8');
      fireEvent.changeText(getByLabelText('RPE'), '8');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();

      rerenderRow({ ...base, isFocused: false });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 8 });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 8 });
    });

    it('commits an effort draft to the metric it was typed for when the column switches', () => {
      const base = { state: 'current' as const, isFocused: true };
      const { getByLabelText, queryByLabelText, callbacks, rerenderRow } =
        renderRow({ ...base, metricColumn: 'rpe', set: { rpe: null } });
      fireEvent.changeText(getByLabelText('RPE'), '8');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();

      rerenderRow({ ...base, metricColumn: 'rir', set: { rpe: null } });

      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 8 });
      expect(queryByLabelText('RPE')).toBeNull();
      expect(getByLabelText('RIR').props.value).toBe('');
    });

    it('does not write an effort value it was never typed back over a watch edit', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        isFocused: true,
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        set: { rpe: 8 },
      });
      expect(getByLabelText('RPE').props.value).toBe('8');

      // The watch sets RPE 7 while the row is focused.
      rerenderRow({ ...base, set: { rpe: 7 } });
      expect(getByLabelText('RPE').props.value).toBe('7');

      rerenderRow({ ...base, isFocused: false, set: { rpe: 7 } });
      fireEvent(getByLabelText('RPE'), 'blur');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('keeps an effort value typed on the phone over a later store change while focused', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        isFocused: true,
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        set: { rpe: 8 },
      });
      fireEvent.changeText(getByLabelText('RPE'), '9');
      rerenderRow({ ...base, set: { rpe: 7 } });
      expect(getByLabelText('RPE').props.value).toBe('9');

      rerenderRow({ ...base, isFocused: false, set: { rpe: 7 } });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { rpe: 9 });
    });

    it('shows kg to two decimals and lbs to one in the row', () => {
      const kg = renderRow({ set: { weight: 61.25 }, weightUnit: 'kg' });
      expect(kg.getByLabelText('Weight').props.value).toBe('61.25');
      kg.unmount();

      // 61.25 kg is 135.03 lb; the list shows what a lb lifter would type.
      const lbs = renderRow({ set: { weight: 61.25 }, weightUnit: 'lbs' });
      expect(lbs.getByLabelText('Weight').props.value).toBe('135');
    });

    it('commits typed drafts when a focused live row unmounts without a blur', () => {
      // The focus view pages to another exercise with the keyboard up.
      const { getByLabelText, callbacks, unmount } = renderRow({
        state: 'current',
        isFocused: true,
        modality: 'weight_distance',
        set: { weight: 60, distance: null },
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();

      unmount();
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
    });

    it('commits a typed duration on unmount', () => {
      const { getByLabelText, callbacks, unmount } = renderRow({
        state: 'current',
        isFocused: true,
        modality: 'duration',
        set: { weight: null, reps: null, duration: null },
      });
      fireEvent.changeText(getByLabelText('Duration'), '45');
      unmount();
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        duration: 45,
      });
    });

    it('writes nothing on unmount for an untouched draft, an unfocused row or a read-only row', () => {
      const untouched = renderRow({
        state: 'current',
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      untouched.unmount();
      expect(untouched.callbacks.onCommitField).not.toHaveBeenCalled();

      const unfocused = renderRow({
        state: 'current',
        isFocused: false,
        set: { weight: 60, reps: 10 },
      });
      unfocused.unmount();
      expect(unfocused.callbacks.onCommitField).not.toHaveBeenCalled();

      const edit = renderRow({
        state: 'current',
        mode: 'edit',
        set: { weight: 60, reps: 10 },
      });
      edit.unmount();
      expect(edit.callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('does not write an untouched draft over a watch edit when it unmounts', () => {
      const base = { state: 'current' as const, isFocused: true };
      const { getByLabelText, callbacks, rerenderRow, unmount } = renderRow({
        ...base,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Reps'), '12');
      // The watch changes the weight under the open keyboard.
      rerenderRow({ ...base, set: { weight: 65, reps: 10 } });
      unmount();
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        reps: 12,
      });
      expect(callbacks.onCommitField).not.toHaveBeenCalledWith(
        '101',
        expect.objectContaining({ weight: expect.anything() })
      );
    });

    it('does not write an untouched draft back over a value changed under the keyboard', () => {
      // A set edited on the watch lands while the phone row is focused.
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      rerenderRow({ ...base, isFocused: true, set: { weight: 65, reps: 12 } });
      rerenderRow({ ...base, isFocused: false, set: { weight: 65, reps: 12 } });
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('shows a value changed from elsewhere in a field that was not typed in, even while focused', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      rerenderRow({ ...base, isFocused: true, set: { weight: 65, reps: 12 } });
      expect(getByLabelText('Weight').props.value).toBe('65');
      expect(getByLabelText('Reps').props.value).toBe('12');
      rerenderRow({ ...base, isFocused: false, set: { weight: 65, reps: 12 } });
      expect(getByLabelText('Weight').props.value).toBe('65');
    });

    it('leaves a field that was typed in alone when another field changes under the keyboard', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '7');
      rerenderRow({ ...base, isFocused: true, set: { weight: 60, reps: 12 } });
      expect(getByLabelText('Weight').props.value).toBe('7');
      expect(getByLabelText('Reps').props.value).toBe('12');
    });

    it('keeps what was typed when the value also changed under the keyboard', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      rerenderRow({ ...base, isFocused: true, set: { weight: 65, reps: 10 } });
      rerenderRow({ ...base, isFocused: false, set: { weight: 65, reps: 10 } });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
    });

    it('commits a value typed back to the original after an earlier commit in the same focus', () => {
      // Blur on weight commits 80 while focus moves on to reps in the same row,
      // so the row stays focused. Typing 60 again must still commit.
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      fireEvent(getByLabelText('Weight'), 'blur');
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 80,
      });
      // The store takes the committed value; the row is still focused.
      rerenderRow({ ...base, isFocused: true, set: { weight: 80, reps: 10 } });
      fireEvent.changeText(getByLabelText('Weight'), '60');
      fireEvent(getByLabelText('Weight'), 'blur');
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 60,
      });
    });

    it('commits a value typed away and back to the original after the store changed under the keyboard', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      // A watch update lands while the row is focused.
      rerenderRow({ ...base, isFocused: true, set: { weight: 80, reps: 10 } });
      fireEvent.changeText(getByLabelText('Weight'), '70');
      fireEvent.changeText(getByLabelText('Weight'), '60');
      fireEvent(getByLabelText('Weight'), 'blur');
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 60,
      });
    });

    it('does not keep an old draft across a later change once the row is unfocused', () => {
      // Typed "60" (the same number the store held), so nothing was written;
      // a later watch edit must still be shown, not overwritten.
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '60');
      fireEvent(getByLabelText('Weight'), 'blur');
      rerenderRow({ ...base, isFocused: false, set: { weight: 60, reps: 10 } });
      rerenderRow({ ...base, isFocused: false, set: { weight: 80, reps: 10 } });
      expect(getByLabelText('Weight').props.value).toBe('80');
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('keeps a typed draft when a watch value happens to match it and then changes again', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '80');
      // The watch sets 80 (not a phone commit), then changes it again.
      rerenderRow({ ...base, isFocused: true, set: { weight: 80, reps: 10 } });
      rerenderRow({ ...base, isFocused: true, set: { weight: 90, reps: 10 } });
      expect(getByLabelText('Weight').props.value).toBe('80');
      rerenderRow({ ...base, isFocused: false, set: { weight: 90, reps: 10 } });
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 80,
      });
    });

    it('clears a stale edited flag when focus returns to the row', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { getByLabelText, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      // Typed the value the set already holds; focus leaves without a blur
      // event, so the flag is not cleared by a commit.
      fireEvent.changeText(getByLabelText('Weight'), '60');
      rerenderRow({ ...base, isFocused: false, set: { weight: 60, reps: 10 } });
      rerenderRow({ ...base, isFocused: true, set: { weight: 60, reps: 10 } });
      // A change from elsewhere in the new focus must show.
      rerenderRow({ ...base, isFocused: true, set: { weight: 80, reps: 10 } });
      expect(getByLabelText('Weight').props.value).toBe('80');
    });

    it('commits nothing when an untouched row deactivates', () => {
      const base = { state: 'current' as const, metricColumn: 'rpe' as const };
      const { callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
      });
      rerenderRow({ ...base, isFocused: false });
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
    });

    it('hides the RPE input for non-RPE metric columns', () => {
      const { queryByLabelText, getByText } = renderRow({
        state: 'current',
        isFocused: true,
        metricColumn: 'volume',
      });
      expect(queryByLabelText('RPE')).toBeNull();
      expect(getByText('600')).toBeTruthy();
    });

    it('keeps swipe-delete on the focused row (inputs never unmount)', () => {
      const { getByTestId } = renderRow({ state: 'current', isFocused: true });
      expect(getByTestId('reanimated-swipeable')).toBeTruthy();
    });

    it('attaches no per-input accessory ids — the live bar is screen-owned', () => {
      const { getByLabelText } = renderRow({
        state: 'current',
        isFocused: true,
        metricColumn: 'rpe',
      });
      expect(
        getByLabelText('Weight').props.inputAccessoryViewID
      ).toBeUndefined();
      expect(getByLabelText('Reps').props.inputAccessoryViewID).toBeUndefined();
      expect(getByLabelText('RPE').props.inputAccessoryViewID).toBeUndefined();
    });

    it('registers a sticky-bar handle whose log flushes drafts, then completes', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
      });
      const [key, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
      expect(key).toBe('101');
      expect(handle).not.toBeNull();

      fireEvent.changeText(getByLabelText('Weight'), '80');
      act(() => handle.log());

      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 80,
      });
      expect(callbacks.onComplete).toHaveBeenCalledWith('101');
    });

    it('flushDrafts commits every typed field without completing the set', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
      });
      const [, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];

      fireEvent.changeText(getByLabelText('Reps'), '12');
      act(() => handle.flushDrafts());

      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        reps: 12,
      });
      expect(callbacks.onComplete).not.toHaveBeenCalled();
    });

    it('unregisters the sticky-bar handle on unmount', () => {
      const { unmount, callbacks } = renderRow({ state: 'current' });
      unmount();
      expect(callbacks.onRegisterAccessoryHandle).toHaveBeenLastCalledWith(
        '101',
        null
      );
    });
  });

  describe('activation focus on Android', () => {
    const mockedIsVisible = KeyboardController.isVisible as jest.Mock;
    const mockedSetFocusTo = KeyboardController.setFocusTo as jest.Mock;
    // The RN preset mocks these as jest.fn()s shared by every TextInput.
    const mockedInputIsFocused = TextInput.prototype.isFocused as jest.Mock;
    const mockedInputFocus = TextInput.prototype.focus as jest.Mock;
    let osSpy: ReturnType<typeof jest.replaceProperty>;

    beforeEach(() => {
      osSpy = jest.replaceProperty(Platform, 'OS', 'android');
      jest.useFakeTimers();
      // A slow IME: the keyboard has not reported itself visible yet.
      mockedIsVisible.mockReturnValue(false);
      mockedSetFocusTo.mockClear();
      mockedInputFocus.mockClear();
      mockedInputIsFocused.mockReset();
    });

    afterEach(() => {
      jest.useRealTimers();
      mockedIsVisible.mockReturnValue(true);
      mockedInputIsFocused.mockReset();
      osSpy.restore();
    });

    it('leaves a tapped cell alone: no second focus, no IME re-show mid-animation', () => {
      // The tap focused the input natively and Android already asked the IME
      // to show; a retry would issue a second showSoftInput while it animates.
      mockedInputIsFocused.mockReturnValue(true);
      renderRow({ state: 'current', isFocused: true, activeField: 'weight' });
      act(() => jest.runAllTimers());
      expect(mockedInputFocus).not.toHaveBeenCalled();
      expect(mockedSetFocusTo).not.toHaveBeenCalled();
    });

    it('focuses a programmatic target and keeps the IME retry for it', () => {
      // Next Set / rest expiry land on an unfocused input: focus it, and
      // re-show the keyboard if the IME dropped the request.
      mockedInputIsFocused.mockReturnValueOnce(false).mockReturnValue(true);
      renderRow({ state: 'current', isFocused: true, activeField: 'reps' });
      expect(mockedInputFocus).toHaveBeenCalledTimes(1);
      act(() => jest.runAllTimers());
      expect(mockedSetFocusTo).toHaveBeenCalledWith('current');
    });
  });

  describe('upcoming state', () => {
    it('logs out of order from its own ring', () => {
      // Skip-ahead logging: an upcoming set carries a tappable ring so the user
      // can complete it without finishing the sets before it. An unedited row
      // logs its stored values as-is (no lossy re-commit).
      const { getByLabelText, callbacks } = renderRow({ state: 'upcoming' });
      fireEvent.press(getByLabelText('Log set 1'));
      expect(callbacks.onCommitField).not.toHaveBeenCalled();
      expect(callbacks.onComplete).toHaveBeenCalledWith('101');
    });

    it('keeps its inputs mounted for direct editing (pre-fill by typing)', () => {
      const { getByLabelText, callbacks } = renderRow({ state: 'upcoming' });
      fireEvent(getByLabelText('Weight'), 'focus');
      expect(callbacks.onActivateSet).toHaveBeenCalledWith('101', 'weight');
    });

    it('logs out of order through the registered sticky-bar handle', () => {
      // Out-of-order logging: any uncompleted row is loggable from the
      // screen's accessory bar, or the last field dead-ends on Done.
      const { callbacks } = renderRow({ state: 'upcoming', isFocused: true });
      const [, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
      act(() => handle.log());
      expect(callbacks.onComplete).toHaveBeenCalledWith('101');
    });

    it('is not dimmed', () => {
      const { getByTestId } = renderRow({ state: 'upcoming' });
      expect(
        StyleSheet.flatten(getByTestId('set-row').props.style)?.opacity
      ).toBeUndefined();
    });
  });

  describe('readOnly', () => {
    it('registers no sticky-bar handle (nothing to dispatch to)', () => {
      const { callbacks } = renderRow({ state: 'done', readOnly: true });
      expect(callbacks.onRegisterAccessoryHandle).not.toHaveBeenCalled();
    });

    it('renders a static checkmark on done rows with no un-complete control', () => {
      const { getByTestId, queryByLabelText } = renderRow({
        state: 'done',
        readOnly: true,
      });
      expect(getByTestId('icon-checkmark')).toBeTruthy();
      expect(queryByLabelText('Un-complete set 1')).toBeNull();
    });

    it('does not dim done rows', () => {
      const { getByTestId } = renderRow({ state: 'done', readOnly: true });
      expect(
        StyleSheet.flatten(getByTestId('set-row').props.style)?.opacity
      ).toBeUndefined();
    });

    it('offers no swipe-delete and no completion control', () => {
      const done = renderRow({ state: 'done', readOnly: true });
      expect(done.queryByTestId('reanimated-swipeable')).toBeNull();
      expect(done.queryByLabelText('Delete set 1')).toBeNull();

      const upcoming = renderRow({ state: 'upcoming', readOnly: true });
      expect(upcoming.queryByLabelText('Mark set 1 complete')).toBeNull();
      // View mode has no logging, so upcoming rows keep a blank last column.
      expect(upcoming.queryByLabelText('Log set 1')).toBeNull();
    });

    it('coerces a current state to a plain row with no editing chrome', () => {
      const { queryByLabelText, getByText } = renderRow({
        state: 'current',
        readOnly: true,
      });
      expect(queryByLabelText('Weight')).toBeNull();
      expect(queryByLabelText('Reps')).toBeNull();
      expect(queryByLabelText('Log set 1')).toBeNull();
      expect(queryByLabelText('RPE')).toBeNull();
      // Read-only cells are flat text, not tap-to-activate.
      expect(queryByLabelText('Edit weight for set 1')).toBeNull();
      expect(getByText('60')).toBeTruthy();
    });

    it('still fires onLongPress with the set id', () => {
      const { getByTestId, callbacks } = renderRow({
        state: 'done',
        readOnly: true,
      });
      fireEvent(getByTestId('set-row'), 'longPress');
      expect(callbacks.onLongPress).toHaveBeenCalledWith('101');
    });

    it('renders the metric column', () => {
      const { getByText } = renderRow({
        state: 'done',
        readOnly: true,
        metricColumn: 'volume',
      });
      expect(getByText('600')).toBeTruthy();
    });

    it('renders without the mutating callbacks', () => {
      const { getByTestId } = render(
        <ActiveWorkoutSetRow
          set={makeSet()}
          displayNumber={1}
          state="done"
          metricColumn="rpe"
          weightUnit="kg"
          mode="view"
          onLongPress={jest.fn()}
        />
      );
      expect(getByTestId('set-row')).toBeTruthy();
    });

    it('renders without onLongPress (preset detail passes none)', () => {
      const { getByTestId } = render(
        <ActiveWorkoutSetRow
          set={makeSet()}
          displayNumber={1}
          state="upcoming"
          metricColumn="rpe"
          weightUnit="kg"
          mode="view"
        />
      );
      fireEvent(getByTestId('set-row'), 'longPress');
      expect(getByTestId('set-row')).toBeTruthy();
    });

    it('shows dashes for a weight_reps set that only stored a duration', () => {
      // Time-based sets are duration-modality now; a stray duration on a
      // weight_reps set is invisible structure, not a weight-cell fallback.
      const { getAllByText } = renderRow({
        state: 'upcoming',
        readOnly: true,
        set: { weight: null, reps: null, duration: 90 },
      });
      expect(getAllByText('–').length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('modality matrix', () => {
    describe('reps_only', () => {
      it('drops the weight cell in live mode but keeps reps', () => {
        const { queryByLabelText, getByLabelText } = renderRow({
          modality: 'reps_only',
          state: 'current',
          set: { weight: null, reps: 12 },
        });
        expect(queryByLabelText('Weight')).toBeNull();
        expect(getByLabelText('Reps').props.value).toBe('12');
      });

      it('drops the weight cell in view mode', () => {
        const { queryByText, getByText } = renderRow({
          modality: 'reps_only',
          state: 'done',
          readOnly: true,
          set: { weight: 60, reps: 12 },
        });
        expect(getByText('12')).toBeTruthy();
        expect(queryByText('60')).toBeNull();
      });
    });

    describe.each(['duration', 'duration_distance'] as const)(
      '%s',
      (modality) => {
        it('renders a single seconds input in live mode', () => {
          const { queryByLabelText, getByLabelText } = renderRow({
            modality,
            state: 'current',
            set: { weight: null, reps: null, duration: 45 },
          });
          expect(queryByLabelText('Weight')).toBeNull();
          expect(queryByLabelText('Reps')).toBeNull();
          expect(getByLabelText('Duration').props.value).toBe('45');
        });

        it('renders flat seconds text in view mode', () => {
          const { getByText } = renderRow({
            modality,
            state: 'done',
            readOnly: true,
            set: { weight: null, reps: null, duration: 90 },
          });
          expect(getByText('90')).toBeTruthy();
        });

        it('commits an edited duration on blur', () => {
          const { getByLabelText, callbacks } = renderRow({
            modality,
            state: 'current',
            set: { weight: null, reps: null, duration: null },
          });
          const input = getByLabelText('Duration');
          fireEvent.changeText(input, '75');
          fireEvent(input, 'blur');
          expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
            duration: 75,
          });
        });

        it('shows the assumed duration as the gray placeholder', () => {
          const { getByLabelText } = renderRow({
            modality,
            state: 'current',
            set: { weight: null, reps: null, duration: null },
            assumed: { weight: null, reps: null, duration: 60 },
          });
          expect(getByLabelText('Duration').props.placeholder).toBe('60');
        });

        it('fills the duration from the previous set on PREV tap', () => {
          const { getByLabelText, callbacks } = renderRow({
            modality,
            state: 'current',
            set: { weight: null, reps: null, duration: null },
            previousSet: {
              setNumber: 1,
              setType: 'normal',
              weight: null,
              reps: null,
              duration: 45,
            },
          });
          fireEvent.press(getByLabelText('Fill set 1 from previous'));
          expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
            duration: 45,
          });
        });
      }
    );

    describe('duration_distance live distance input', () => {
      const ddSet = { weight: null, reps: null, duration: 300, distance: null };

      it('renders an editable distance next to the duration for a live row', () => {
        const { getByLabelText } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: { ...ddSet, distance: 1.25 },
        });
        expect(getByLabelText('Duration').props.value).toBe('300');
        expect(getByLabelText('Distance').props.value).toBe('1.25');
      });

      it('has no distance input on plain duration, view or edit rows', () => {
        for (const overrides of [
          { modality: 'duration' as const, state: 'current' as const },
          {
            modality: 'duration_distance' as const,
            state: 'done' as const,
            readOnly: true,
          },
          {
            modality: 'duration_distance' as const,
            state: 'current' as const,
            mode: 'edit' as const,
          },
        ]) {
          const view = renderRow({ ...overrides, set: ddSet });
          expect(view.queryByLabelText('Distance')).toBeNull();
          view.unmount();
        }
      });

      it('commits a typed distance in km on blur', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: ddSet,
        });
        const input = getByLabelText('Distance');
        fireEvent.changeText(input, '2.5');
        fireEvent(input, 'blur');
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          distance: 2.5,
        });
      });

      it('converts a typed distance from miles to km', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          distanceUnit: 'miles',
          set: ddSet,
        });
        const input = getByLabelText('Distance');
        fireEvent.changeText(input, '1');
        fireEvent(input, 'blur');
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          distance: 1.60934,
        });
      });

      it('writes the typed distance when the set is logged', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: ddSet,
        });
        fireEvent.changeText(getByLabelText('Distance'), '3');
        fireEvent.press(getByLabelText('Log set 1'));
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          distance: 3,
        });
        expect(callbacks.onComplete).toHaveBeenCalledWith('101');
      });

      it('commits a typed distance when a focused row unmounts', () => {
        const { getByLabelText, callbacks, unmount } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          isFocused: true,
          set: ddSet,
        });
        fireEvent.changeText(getByLabelText('Distance'), '4');
        unmount();
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          distance: 4,
        });
      });

      it('writes nothing for an untouched distance', () => {
        const { callbacks, unmount } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          isFocused: true,
          set: { ...ddSet, distance: 1.25 },
        });
        unmount();
        expect(callbacks.onCommitField).not.toHaveBeenCalled();
      });

      it('shows the assumed distance as the placeholder', () => {
        const { getByLabelText } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: ddSet,
          assumed: { weight: null, reps: null, duration: null, distance: 5 },
        });
        expect(getByLabelText('Distance').props.placeholder).toBe('5');
      });

      it('fills duration and distance from the previous set', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: ddSet,
          previousSet: {
            setNumber: 1,
            setType: 'normal',
            weight: null,
            reps: null,
            duration: 600,
            distance: 2,
          },
        });
        fireEvent.press(getByLabelText('Fill set 1 from previous'));
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          duration: 600,
          distance: 2,
        });
        expect(getByLabelText('Distance').props.value).toBe('2');
      });
    });

    describe('duration_distance view-mode distance cell', () => {
      it('renders the distance next to the seconds', () => {
        const { getByText } = renderRow({
          modality: 'duration_distance',
          state: 'done',
          readOnly: true,
          set: { weight: null, reps: null, duration: 300, distance: 1.25 },
        });
        expect(getByText('300')).toBeTruthy();
        expect(getByText('1.25')).toBeTruthy();
      });

      it('converts the distance into miles for a miles user', () => {
        const { getByText } = renderRow({
          modality: 'duration_distance',
          state: 'done',
          readOnly: true,
          distanceUnit: 'miles',
          set: { weight: null, reps: null, duration: 300, distance: 3.218688 },
        });
        expect(getByText('2')).toBeTruthy();
      });

      it('shows a dash when the set has no distance', () => {
        const { getByText } = renderRow({
          modality: 'duration_distance',
          state: 'done',
          readOnly: true,
          set: {
            weight: null,
            reps: null,
            duration: 300,
            distance: null,
            rpe: 5,
          },
        });
        expect(getByText('–')).toBeTruthy();
      });

      it('renders no distance cell on plain duration rows', () => {
        const { queryByText } = renderRow({
          modality: 'duration',
          state: 'done',
          readOnly: true,
          set: { weight: null, reps: null, duration: 300, distance: 1.25 },
        });
        expect(queryByText('1.25')).toBeNull();
      });

      it('keeps the single seconds input in live mode', () => {
        const { getByLabelText, queryByText } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: { weight: null, reps: null, duration: 300, distance: 1.25 },
        });
        expect(getByLabelText('Duration')).toBeTruthy();
        expect(queryByText('1.25')).toBeNull();
      });
    });

    describe('legacy reps-as-seconds fallback (duration modality only)', () => {
      it('seeds the live cell from legacy reps and commits nothing untouched', () => {
        const { getByLabelText, callbacks, rerenderRow } = renderRow({
          modality: 'duration',
          state: 'current',
          isFocused: true,
          activeField: 'duration',
          set: { weight: null, reps: 45, duration: null },
        });
        expect(getByLabelText('Duration').props.value).toBe('45');

        // Deactivating without edits flushes the drafts; the seeded legacy
        // text must not write a duration (no silent reps → duration migration).
        rerenderRow({
          modality: 'duration',
          state: 'current',
          isFocused: false,
          set: { weight: null, reps: 45, duration: null },
        });
        expect(callbacks.onCommitField).not.toHaveBeenCalled();
      });

      it('commits nothing when an untouched legacy cell blurs', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration',
          state: 'current',
          isFocused: true,
          activeField: 'duration',
          set: { weight: null, reps: 45, duration: null },
        });
        fireEvent(getByLabelText('Duration'), 'blur');
        expect(callbacks.onCommitField).not.toHaveBeenCalled();
      });

      it('writes duration (reps untouched) once the user edits the legacy value', () => {
        const { getByLabelText, callbacks } = renderRow({
          modality: 'duration',
          state: 'current',
          set: { weight: null, reps: 45, duration: null },
        });
        const input = getByLabelText('Duration');
        fireEvent.changeText(input, '50');
        fireEvent(input, 'blur');
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          duration: 50,
        });
      });

      it('never applies the fallback on duration_distance (seeded cardio reps)', () => {
        const { getByLabelText } = renderRow({
          modality: 'duration_distance',
          state: 'current',
          set: { weight: null, reps: 10, duration: null },
        });
        expect(getByLabelText('Duration').props.value).toBe('');
      });

      it('shows legacy seconds in the PREV column', () => {
        const { getByText } = renderRow({
          modality: 'duration',
          state: 'current',
          set: { weight: null, reps: null, duration: null },
          previousSet: {
            setNumber: 1,
            setType: 'normal',
            weight: null,
            reps: 45,
          },
        });
        expect(getByText('45s')).toBeTruthy();
      });
    });
  });

  describe('edit mode', () => {
    const editSet = (
      overrides?: Partial<WorkoutCardSet>
    ): Partial<WorkoutCardSet> => ({
      editWeightText: '100',
      editRepsText: '5',
      ...overrides,
    });

    describe('active row (controlled inputs)', () => {
      it('renders the raw draft strings and dispatches per keystroke', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          set: editSet({ editWeightText: '102.55' }),
        });
        const weightInput = getByLabelText('Weight');
        expect(weightInput.props.value).toBe('102.55');

        fireEvent.changeText(weightInput, '102.556');
        expect(callbacks.onEditFieldChange).toHaveBeenCalledWith(
          '101',
          'weight',
          '102.556'
        );
        // No commit path on typing — the reducer is the single source.
        expect(callbacks.onCommitField).not.toHaveBeenCalled();

        fireEvent.changeText(getByLabelText('Reps'), '6');
        expect(callbacks.onEditFieldChange).toHaveBeenCalledWith(
          '101',
          'reps',
          '6'
        );
      });

      it('shows no log ring; delete stays on the swipe action, active row included', () => {
        const { queryByLabelText, getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          set: editSet(),
        });
        expect(queryByLabelText('Log set 1')).toBeNull();
        fireEvent.press(getByLabelText('Delete set 1'));
        expect(callbacks.onDelete).toHaveBeenCalledWith('101');
      });

      it('toggles completion from the last-column check when enabled', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          enableToggle: true,
          set: editSet(),
        });
        fireEvent.press(getByLabelText('Mark set 1 complete'));
        expect(callbacks.onToggleComplete).toHaveBeenCalledWith('101');
      });

      // The Done/Next accessory is the screen-owned sticky bar (both
      // platforms); it dispatches to the handle the focused row registers.
      // In-row hops (weight → reps → RPE) go through the handle's focusField;
      // advance is the row-crossing hop.
      it('registers a sticky-bar handle whose advance activates the next set', () => {
        const { callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          activeField: 'reps',
          nextSetId: '202',
          entryId: 'entry-1',
          set: editSet(),
        });
        const [key, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
        expect(key).toBe('101');
        act(() => handle.advance());
        expect(callbacks.onActivateSet).toHaveBeenCalledWith('202', 'weight');
        expect(callbacks.onAddSet).not.toHaveBeenCalled();
      });

      it('advance on the last set adds a set to the owning exercise', () => {
        const { callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          activeField: 'reps',
          nextSetId: null,
          entryId: 'entry-1',
          set: editSet(),
        });
        const [, handle] = callbacks.onRegisterAccessoryHandle.mock.calls[0];
        act(() => handle.advance());
        expect(callbacks.onAddSet).toHaveBeenCalledWith('entry-1');
      });

      // The header Save path reads the reducer synchronously, so edit-mode RPE
      // must commit an already-snapped/clamped value on every keystroke — not
      // wait for blur like the live screen.
      it('commits the snapped+clamped RPE on every keystroke', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          metricColumn: 'rpe',
          set: editSet(),
        });
        const rpe = getByLabelText('RPE');
        fireEvent.changeText(rpe, '8.');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: 8,
        });
        // Snaps to 0.5 steps live (8.3 → 8.5), not just on blur.
        fireEvent.changeText(rpe, '8.3');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: 8.5,
        });
        fireEvent(rpe, 'blur');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: 8.5,
        });
      });

      it('commits null when the RPE field is cleared, so Save drops a stale value', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          metricColumn: 'rpe',
          set: editSet({ rpe: 8 }),
        });
        fireEvent.changeText(getByLabelText('RPE'), '');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: null,
        });
      });

      it('clamps an out-of-range RPE on keystroke, so Save can never persist 11', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          metricColumn: 'rpe',
          set: editSet(),
        });
        fireEvent.changeText(getByLabelText('RPE'), '11');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: 10,
        });
      });

      it('does not rewrite the RPE text mid-typing when the clamp changes the committed value', () => {
        const base = {
          mode: 'edit' as const,
          state: 'current' as const,
          metricColumn: 'rpe' as const,
        };
        const { getByLabelText, callbacks, rerenderRow } = renderRow({
          ...base,
          set: editSet(),
        });
        const rpe = getByLabelText('RPE');
        fireEvent.changeText(rpe, '0');
        expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
          rpe: 1,
        });
        // The committed (clamped) value flows back into the row; the visible
        // text must stay what the user typed, not jump "0" → "1".
        rerenderRow({ ...base, set: editSet({ rpe: 1 }) });
        expect(getByLabelText('RPE').props.value).toBe('0');
        // Blur still snaps the display to the committed form.
        fireEvent(getByLabelText('RPE'), 'blur');
        expect(getByLabelText('RPE').props.value).toBe('1');
      });

      it('hides the RPE input when rpeEditable is false', () => {
        const { queryByLabelText } = renderRow({
          mode: 'edit',
          state: 'current',
          metricColumn: 'rpe',
          rpeEditable: false,
          set: editSet(),
        });
        expect(queryByLabelText('RPE')).toBeNull();
      });

      it.each([
        [1, 32],
        [1.15, 32],
        [3.2, 71],
      ])(
        'gives Android cells the StepperInput shape at %f font scale',
        (fontScale, height) => {
          const dimensions = jest
            .spyOn(Dimensions, 'get')
            .mockReturnValue({ width: 320, height: 800, scale: 3, fontScale });
          // Android EditText mislays its text on the first focus — half-clipped
          // digits, persisting after blur — unless the input is bone-stock:
          // explicit height, zero vertical padding, lineHeight = fontSize + 2,
          // and NO border or background (the chip chrome lives on a wrapper
          // View instead, the shape StepperInput has proven on-device; borders,
          // vertical padding, includeFontPadding: false, textAlignVertical, and
          // a forced 18px line box each broke it).
          const osSpy = jest.replaceProperty(Platform, 'OS', 'android');
          try {
            const { getByLabelText } = renderRow({
              mode: 'edit',
              state: 'current',
              set: editSet(),
            });
            const style = StyleSheet.flatten(
              getByLabelText('Weight').props.style
            );
            expect(style.height).toBe(height);
            expect(style.paddingTop).toBe(0);
            expect(style.paddingBottom).toBe(0);
            expect(style.borderWidth).toBe(0);
            expect(style.backgroundColor).toBe('transparent');
            expect(style.fontSize).toBe(14);
            expect(style.lineHeight).toBe(16);
            expect(style.includeFontPadding).toBeUndefined();
            expect(style.textAlignVertical).toBeUndefined();
          } finally {
            dimensions.mockRestore();
            osSpy.restore();
          }
        }
      );

      it('attaches no per-input accessory ids — the edit bar is screen-owned too', () => {
        const { getByLabelText } = renderRow({
          mode: 'edit',
          state: 'current',
          metricColumn: 'rpe',
          set: editSet(),
        });
        expect(
          getByLabelText('Weight').props.inputAccessoryViewID
        ).toBeUndefined();
        expect(
          getByLabelText('Reps').props.inputAccessoryViewID
        ).toBeUndefined();
        expect(
          getByLabelText('RPE').props.inputAccessoryViewID
        ).toBeUndefined();
      });

      it('unregisters the sticky-bar handle on unmount', () => {
        const { unmount, callbacks } = renderRow({
          mode: 'edit',
          state: 'current',
          set: editSet(),
        });
        unmount();
        expect(callbacks.onRegisterAccessoryHandle).toHaveBeenLastCalledWith(
          '101',
          null
        );
      });
    });

    describe('inactive rows', () => {
      it('keeps inputs mounted with the draft strings; focus reports activation', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          set: editSet({ editWeightText: '102.55', editRepsText: '8' }),
        });
        expect(getByLabelText('Weight').props.value).toBe('102.55');
        expect(getByLabelText('Reps').props.value).toBe('8');
        fireEvent(getByLabelText('Weight'), 'focus');
        expect(callbacks.onActivateSet).toHaveBeenCalledWith('101', 'weight');
        fireEvent(getByLabelText('Reps'), 'focus');
        expect(callbacks.onActivateSet).toHaveBeenCalledWith('101', 'reps');
      });

      it('activates RPE when the RPE input takes focus (rpeEditable)', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          metricColumn: 'rpe',
          rpeEditable: true,
          set: editSet(),
        });
        fireEvent(getByLabelText('RPE'), 'focus');
        expect(callbacks.onActivateRpe).toHaveBeenCalledWith('101');
      });

      it('renders no RPE input when RPE is not editable (preset)', () => {
        const { queryByLabelText } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          metricColumn: 'rpe',
          rpeEditable: false,
          set: editSet(),
        });
        expect(queryByLabelText('RPE')).toBeNull();
      });

      it('renders a static completed badge when the toggle is disabled', () => {
        const { getByTestId, queryByLabelText } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          completedBadge: true,
          set: editSet(),
        });
        expect(getByTestId('completed-badge')).toBeTruthy();
        expect(queryByLabelText('Un-complete set 1')).toBeNull();
        expect(queryByLabelText('Mark set 1 complete')).toBeNull();
      });

      it('un-completes a completed set via the toggle when enabled', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          completedBadge: true,
          enableToggle: true,
          set: editSet(),
        });
        fireEvent.press(getByLabelText('Un-complete set 1'));
        expect(callbacks.onToggleComplete).toHaveBeenCalledWith('101');
      });

      it('keeps swipe-delete and does not dim', () => {
        const { getByLabelText, getByTestId, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          set: editSet(),
        });
        expect(
          StyleSheet.flatten(getByTestId('set-row').props.style)?.opacity
        ).toBeUndefined();
        fireEvent.press(getByLabelText('Delete set 1'));
        expect(callbacks.onDelete).toHaveBeenCalledWith('101');
      });

      it('long-presses the row through onLongPress', () => {
        const { getByTestId, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          set: editSet(),
        });
        fireEvent(getByTestId('set-row'), 'longPress');
        expect(callbacks.onLongPress).toHaveBeenCalledWith('101');
      });

      it('renders a reducer-controlled duration cell on duration-modality rows', () => {
        const { getByLabelText, queryByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          modality: 'duration',
          set: { weight: null, reps: null, duration: 45 },
        });
        expect(queryByLabelText('Weight')).toBeNull();
        expect(queryByLabelText('Reps')).toBeNull();
        const input = getByLabelText('Duration');
        expect(input.props.value).toBe('45');
        fireEvent.changeText(input, '50');
        expect(callbacks.onEditFieldChange).toHaveBeenCalledWith(
          '101',
          'duration',
          '50'
        );
      });

      it('surfaces the legacy reps-as-seconds value as the duration placeholder', () => {
        const { getByLabelText } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          modality: 'duration',
          set: { weight: null, reps: 45, duration: null },
        });
        const input = getByLabelText('Duration');
        expect(input.props.value).toBe('');
        expect(input.props.placeholder).toBe('45');
      });
    });
  });

  it('fires onLongPress with the set id', () => {
    const { getByTestId, callbacks } = renderRow({ state: 'upcoming' });
    fireEvent(getByTestId('set-row'), 'longPress');
    expect(callbacks.onLongPress).toHaveBeenCalledWith('101');
  });

  describe('set-type menu', () => {
    it('opens the set-type menu when the set number is tapped', () => {
      const { getByLabelText, callbacks } = renderRow({
        state: 'upcoming',
        enableSetType: true,
      });
      fireEvent.press(getByLabelText('Change type for set 1'));
      expect(callbacks.onPressSetType).toHaveBeenCalledWith(
        '101',
        expect.any(Object)
      );
    });

    it('routes the row long-press to onLongPress (not the set-type menu) when both are wired', () => {
      // Live wires both: long-press expands the row detail, the set-number tap
      // still opens the type menu.
      const { getByTestId, callbacks } = renderRow({
        state: 'upcoming',
        enableSetType: true,
      });
      fireEvent(getByTestId('set-row'), 'longPress');
      expect(callbacks.onLongPress).toHaveBeenCalledWith('101');
      expect(callbacks.onPressSetType).not.toHaveBeenCalled();
    });

    it('falls back to the set-type menu on long-press when no onLongPress is wired (edit form)', () => {
      const onPressSetType = jest.fn();
      const { getByTestId } = render(
        <ActiveWorkoutSetRow
          set={makeSet()}
          displayNumber={1}
          state="upcoming"
          metricColumn="rpe"
          weightUnit="kg"
          mode="edit"
          onPressSetType={onPressSetType}
        />
      );
      fireEvent(getByTestId('set-row'), 'longPress');
      expect(onPressSetType).toHaveBeenCalledWith('101', expect.any(Object));
    });

    it('leaves the set number inert without a set-type handler', () => {
      const { queryByLabelText } = renderRow({ state: 'upcoming' });
      expect(queryByLabelText('Change type for set 1')).toBeNull();
    });
  });

  it.each([
    ['warmup', 'W'],
    ['drop', 'D'],
    ['failure', 'F'],
  ])(
    'shows %s sets as a plain %s instead of the set number',
    (setType, letter) => {
      const { getByText, queryByText } = renderRow({
        state: 'upcoming',
        set: { set_type: setType, reps: 15, weight: 20 },
        displayNumber: 3,
      });
      expect(getByText(letter)).toBeTruthy();
      expect(queryByText('3')).toBeNull();
    }
  );

  describe('metric column display', () => {
    it('shows an en-dash placeholder when RPE is missing', () => {
      const { getByLabelText } = renderRow({
        state: 'upcoming',
        metricColumn: 'rpe',
      });
      const input = getByLabelText('RPE');
      expect(input.props.value).toBe('');
      expect(input.props.placeholder).toBe('–');
    });

    it.each([
      [6, COLORS['--color-icon-success']],
      [8, COLORS['--color-cat-amber']],
      [9.5, COLORS['--color-cat-orange']],
      [10, COLORS['--color-icon-danger']],
    ])('tints RPE %s with its effort tone', (rpe, expectedColor) => {
      const { getByLabelText } = renderRow({
        state: 'upcoming',
        metricColumn: 'rpe',
        set: { rpe: rpe as number, reps: 3 },
      });
      const input = getByLabelText('RPE');
      const label = Number.isInteger(rpe)
        ? String(rpe)
        : (rpe as number).toFixed(1);
      expect(input.props.value).toBe(label);
      expect(textColor(input)).toBe(expectedColor);
    });

    it('formats volume per weight unit', () => {
      const kg = renderRow({
        state: 'upcoming',
        metricColumn: 'volume',
        weightUnit: 'kg',
      });
      expect(kg.getByText('600')).toBeTruthy();

      const lbs = renderRow({
        state: 'upcoming',
        metricColumn: 'volume',
        weightUnit: 'lbs',
      });
      expect(lbs.getByText('1,323')).toBeTruthy();
    });

    it('formats estimated 1RM and 10RM', () => {
      // 90 kg × 6 reps: Epley 1RM = 108, estimated 10RM = 81 — values that
      // can't collide with the weight/reps cells.
      const set = { weight: 90, reps: 6 };
      const e1rm = renderRow({ state: 'upcoming', metricColumn: 'e1rm', set });
      expect(e1rm.getByText('108')).toBeTruthy();

      const tenrm = renderRow({
        state: 'upcoming',
        metricColumn: 'tenrm',
        set,
      });
      expect(tenrm.getByText('81')).toBeTruthy();
    });

    it('shows an en-dash when a metric cannot be computed', () => {
      // weight 0 keeps the weight/reps cells populated ("0" / "10") so the only
      // en-dash on the row is the uncomputable volume metric.
      const { getByText } = renderRow({
        state: 'upcoming',
        metricColumn: 'volume',
        set: { weight: 0, reps: 10 },
      });
      expect(getByText('–')).toBeTruthy();
    });
  });

  describe('previous column', () => {
    const prev = (
      o?: Partial<ExerciseRecentSessionSet>
    ): ExerciseRecentSessionSet => ({
      setNumber: 1,
      setType: null,
      weight: 100,
      reps: 5,
      ...o,
    });

    it('commits the original weight typed back after a fill from previous in the same focus', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        previousSet: prev({ weight: 100, reps: 5 }),
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 100,
        reps: 5,
      });
      // The store takes the fill; the row is still focused.
      rerenderRow({
        ...base,
        isFocused: true,
        set: { weight: 100, reps: 5 },
      });
      expect(getByLabelText('Weight').props.value).toBe('100');
      fireEvent.changeText(getByLabelText('Weight'), '60');
      fireEvent(getByLabelText('Weight'), 'blur');
      expect(callbacks.onCommitField).toHaveBeenLastCalledWith('101', {
        weight: 60,
      });
    });

    it('does not write a filled value back over a later watch edit after typing before the fill', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        previousSet: prev({ weight: 100, reps: 5 }),
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '70');
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      rerenderRow({ ...base, isFocused: true, set: { weight: 100, reps: 5 } });
      // A watch edit lands while the row is still focused.
      rerenderRow({ ...base, isFocused: true, set: { weight: 90, reps: 5 } });
      rerenderRow({ ...base, isFocused: false, set: { weight: 90, reps: 5 } });
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
      expect(getByLabelText('Weight').props.value).toBe('90');
    });

    it('shows a watch edit under the keyboard after a fill cleared the edited flag', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        previousSet: prev({ weight: 100, reps: 5 }),
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.changeText(getByLabelText('Weight'), '70');
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      rerenderRow({ ...base, isFocused: true, set: { weight: 100, reps: 5 } });
      // A watch edit lands while the row is still focused.
      rerenderRow({ ...base, isFocused: true, set: { weight: 90, reps: 5 } });
      expect(getByLabelText('Weight').props.value).toBe('90');
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
    });

    it('follows the store back to the original value after a fill, while focused', () => {
      const base = {
        state: 'current' as const,
        metricColumn: 'rpe' as const,
        previousSet: prev({ weight: 100, reps: 10 }),
      };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { weight: 60, reps: 10 },
      });
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      rerenderRow({ ...base, isFocused: true, set: { weight: 100, reps: 10 } });
      // A watch edit sets the weight back to 60 while the row is focused.
      rerenderRow({ ...base, isFocused: true, set: { weight: 60, reps: 10 } });
      rerenderRow({ ...base, isFocused: false, set: { weight: 60, reps: 10 } });
      expect(getByLabelText('Weight').props.value).toBe('60');
      expect(callbacks.onCommitField).toHaveBeenCalledTimes(1);
    });

    it('renders weight × reps in the display unit', () => {
      const kg = renderRow({ state: 'upcoming', previousSet: prev() });
      expect(kg.getByText('100 × 5')).toBeTruthy();

      const lbs = renderRow({
        state: 'upcoming',
        previousSet: prev(),
        weightUnit: 'lbs',
      });
      expect(lbs.getByText('220.5 × 5')).toBeTruthy();
    });

    it('prefixes warmup sets and handles one-sided values', () => {
      const warm = renderRow({
        state: 'upcoming',
        previousSet: prev({ setType: 'warmup', weight: 50, reps: 8 }),
      });
      expect(warm.getByText('W 50 × 8')).toBeTruthy();

      const weightOnly = renderRow({
        state: 'upcoming',
        previousSet: prev({ reps: null }),
      });
      expect(weightOnly.getByText('100')).toBeTruthy();

      const repsOnly = renderRow({
        state: 'upcoming',
        previousSet: prev({ weight: null, reps: 8 }),
      });
      expect(repsOnly.getByText('8 reps')).toBeTruthy();
    });

    it('localizes previous presentation and accessibility in Polish', async () => {
      await initializeI18n('pl');
      await i18n.changeLanguage('pl');
      try {
        const { getByLabelText, getByText } = renderRow({
          state: 'upcoming',
          previousSet: prev({ weight: null, reps: 2 }),
        });
        expect(
          getByLabelText(
            catalogText('pl', 'activeWorkout.setRow.fillFromPrevious', {
              setNumber: 1,
            })
          )
        ).toBeTruthy();
        expect(
          getByText(
            catalogText('pl', 'workout.repCount_few', { formattedCount: 2 })
          )
        ).toBeTruthy();
      } finally {
        await i18n.changeLanguage('en');
      }
    });

    it('uses Polish decimal seeds and preserves numeric commit semantics', async () => {
      await initializeI18n('pl');
      await i18n.changeLanguage('pl');
      try {
        const { getByLabelText, callbacks } = renderRow({
          state: 'current',
          isFocused: true,
          activeField: 'weight',
          set: { weight: 132.3, rpe: 7.5 },
        });
        const weight = getByLabelText(
          catalogText('pl', 'activeWorkout.setRow.weight')
        );
        const rpe = getByLabelText('RPE');
        expect(weight.props.value).toContain(',');
        expect(rpe.props.value).toBe('7,5');
        fireEvent.changeText(weight, '132,3');
        fireEvent(weight, 'blur');
        fireEvent.changeText(rpe, '7,5');
        fireEvent(rpe, 'blur');
        expect(callbacks.onCommitField).not.toHaveBeenCalledWith('101', {
          weight: expect.anything(),
        });
        expect(callbacks.onCommitField).not.toHaveBeenCalledWith('101', {
          rpe: expect.anything(),
        });
      } finally {
        await i18n.changeLanguage('en');
      }
    });

    it('renders a dash when this row has no previous counterpart', () => {
      const { getByText } = renderRow({ state: 'upcoming', previousSet: null });
      expect(getByText('-')).toBeTruthy();
    });

    it('omits the column when the prop is not passed', () => {
      const { queryByText } = renderRow({ state: 'upcoming' });
      expect(queryByText('-')).toBeNull();
    });
    describe('tap-to-fill', () => {
      it('replaces already-entered values with the previous ones', () => {
        const { getByLabelText, callbacks } = renderRow({
          state: 'upcoming',
          set: { weight: 60, reps: 10 },
          previousSet: prev(),
        });

        fireEvent.press(getByLabelText('Fill set 1 from previous'));

        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          weight: 100,
          reps: 5,
        });
      });

      it('fills an empty set in kg regardless of display unit', () => {
        const { getByLabelText, callbacks } = renderRow({
          state: 'upcoming',
          weightUnit: 'lbs',
          set: { weight: null, reps: null },
          previousSet: prev(),
        });

        fireEvent.press(getByLabelText('Fill set 1 from previous'));

        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          weight: 100,
          reps: 5,
        });
      });

      it('leaves a field alone when the previous set lacks it', () => {
        const { getByLabelText, callbacks } = renderRow({
          state: 'upcoming',
          set: { weight: 60, reps: 10 },
          previousSet: prev({ reps: null }),
        });

        fireEvent.press(getByLabelText('Fill set 1 from previous'));

        // Weight replaced; reps untouched rather than cleared to null.
        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          weight: 100,
        });
      });

      it('replaces in edit mode through the same kg commit path', () => {
        const { getByLabelText, callbacks } = renderRow({
          mode: 'edit',
          state: 'upcoming',
          set: { weight: 70, reps: 3, editWeightText: '70', editRepsText: '3' },
          previousSet: prev(),
        });

        fireEvent.press(getByLabelText('Fill set 1 from previous'));

        expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
          weight: 100,
          reps: 5,
        });
      });

      it('offers no fill target on a dash row', () => {
        const { queryByLabelText } = renderRow({
          state: 'upcoming',
          previousSet: null,
        });
        expect(queryByLabelText('Fill set 1 from previous')).toBeNull();
      });
    });
  });

  describe('assumed placeholders (live)', () => {
    const assumed: AssumedSetValues = { weight: 100, reps: 8 };

    it('renders assumed values as input placeholders, converting for the display unit', () => {
      const kg = renderRow({
        state: 'upcoming',
        set: { weight: null, reps: null },
        assumed,
      });
      expect(kg.getByLabelText('Weight').props.placeholder).toBe('100');
      expect(kg.getByLabelText('Reps').props.placeholder).toBe('8');

      const lbs = renderRow({
        state: 'upcoming',
        set: { weight: null, reps: null },
        assumed,
        weightUnit: 'lbs',
      });
      expect(lbs.getByLabelText('Weight').props.placeholder).toBe('220.5');
    });

    it('never covers an entered value, per field', () => {
      const { getByLabelText } = renderRow({
        state: 'upcoming',
        set: { weight: 105, reps: null },
        assumed,
      });
      expect(getByLabelText('Weight').props.value).toBe('105');
      expect(getByLabelText('Weight').props.placeholder).toBe('–');
      expect(getByLabelText('Reps').props.placeholder).toBe('8'); // reps still assumed
    });

    it('uses the assumed values as input placeholders on the focused row', () => {
      const { getByLabelText } = renderRow({
        state: 'current',
        isFocused: true,
        set: { weight: null, reps: null },
        assumed,
      });
      expect(getByLabelText('Weight').props.placeholder).toBe('100');
      expect(getByLabelText('Reps').props.placeholder).toBe('8');
    });

    it('falls back to dash placeholders when nothing resolves, and is inert outside live mode', () => {
      const empty = renderRow({
        state: 'upcoming',
        set: { weight: null, reps: null },
        assumed: { weight: null, reps: null },
      });
      expect(empty.getByLabelText('Weight').props.placeholder).toBe('–');
      expect(empty.getByLabelText('Reps').props.placeholder).toBe('–');

      const view = renderRow({
        state: 'upcoming',
        mode: 'view',
        set: { weight: null, reps: null },
        assumed,
      });
      expect(view.queryByText('100')).toBeNull();
    });
  });

  describe('draft re-seed signature (survives an id churn)', () => {
    it('keeps an in-progress draft when only the set id churns', () => {
      const { getByLabelText, rerenderRow } = renderRow({
        state: 'current',
        isFocused: true,
        set: { id: -1, weight: 60 },
      });
      const input = getByLabelText('Weight');
      expect(input.props.value).toBe('60'); // seeded from stored weight
      // Uncommitted edit (no blur) — the local draft holds "105".
      fireEvent.changeText(input, '105');
      expect(input.props.value).toBe('105');

      // An autosave churns the id (-1 → 777) while the values are unchanged and
      // the instance survives (stable render key). The signature dropped set.id,
      // so the draft must NOT re-seed and wipe the typed text.
      rerenderRow({
        state: 'current',
        isFocused: true,
        set: { id: 777, weight: 60 },
      });
      expect(getByLabelText('Weight').props.value).toBe('105');
    });

    it('re-seeds an unfocused row when the set VALUES change (external edit)', () => {
      const base = { state: 'current' as const };
      const { getByLabelText, rerenderRow } = renderRow({
        ...base,
        isFocused: false,
        set: { id: 101, weight: 60 },
      });
      // The value changes while the row shows display cells; the next focus
      // must seed the input from the fresh store value, not a stale draft.
      rerenderRow({ ...base, isFocused: false, set: { id: 101, weight: 80 } });
      rerenderRow({ ...base, isFocused: true, set: { id: 101, weight: 80 } });
      expect(getByLabelText('Weight').props.value).toBe('80');
    });

    it('does not rewrite drafts under a focused row when a store value changes', () => {
      // THE mid-edit clobber: fill-from-previous, edit lbs (blur commits a kg
      // the server rounds), then type reps — the autosave echo adopts the
      // rounded weight while reps is still an uncommitted draft. The re-seed
      // must not snap the typed reps back to the previous value.
      const base = { state: 'current' as const, weightUnit: 'lbs' as const };
      const { getByLabelText, callbacks, rerenderRow } = renderRow({
        ...base,
        isFocused: true,
        set: { id: 101, weight: 45.36, reps: 10 }, // filled from previous
      });
      const weight = getByLabelText('Weight');
      fireEvent.changeText(weight, '135');
      fireEvent(weight, 'blur');
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 61.23,
      });

      fireEvent.changeText(getByLabelText('Reps'), '12');

      // Autosave echo lands mid-typing: the committed weight flows back (any
      // server normalization would change the signature the same way).
      rerenderRow({
        ...base,
        isFocused: true,
        set: { id: 101, weight: 61.23, reps: 10 },
      });
      expect(getByLabelText('Reps').props.value).toBe('12');
      expect(getByLabelText('Weight').props.value).toBe('135');

      // Deactivating flushes the surviving draft to the store.
      rerenderRow({
        ...base,
        isFocused: false,
        set: { id: 101, weight: 61.23, reps: 10 },
      });
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', { reps: 12 });
      const weightCommits = callbacks.onCommitField.mock.calls.filter(
        ([, patch]) => 'weight' in patch
      );
      expect(weightCommits).toHaveLength(1);
    });

    it('fill-from-previous updates the visible inputs on a focused row', () => {
      // The focused row skips the store-driven re-seed, so the fill handler
      // mirrors the values into the drafts itself.
      const { getByLabelText, callbacks } = renderRow({
        state: 'current',
        isFocused: true,
        set: { id: 101, weight: 60, reps: 10 },
        previousSet: { setNumber: 1, setType: null, weight: 100, reps: 5 },
      });
      fireEvent.changeText(getByLabelText('Reps'), '12'); // typed, then overridden by fill
      fireEvent.press(getByLabelText('Fill set 1 from previous'));
      expect(callbacks.onCommitField).toHaveBeenCalledWith('101', {
        weight: 100,
        reps: 5,
      });
      expect(getByLabelText('Weight').props.value).toBe('100');
      expect(getByLabelText('Reps').props.value).toBe('5');
    });
  });
});
