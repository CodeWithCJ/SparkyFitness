import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputInstance,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';
import { setWheelValues, WHEEL_EMPTY } from '../utils/focusView';
import {
  useNumericKeypadField,
  type KeypadField,
} from '../hooks/useNumericKeypadField';
import { WorkoutKeypadContext } from './WorkoutKeypad';

type FocusKeyboardType =
  'decimal-pad' | 'number-pad' | 'numbers-and-punctuation' | 'numeric';

interface CellInputProps {
  keypad?: KeypadField;
  value: string;
  onChangeText: (text: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  keyboardType?: FocusKeyboardType;
  placeholder?: string;
  accessibilityLabel: string;
  inputRef?: React.Ref<TextInputInstance>;
  /** Overrides the value color (an effort tone). */
  textColor?: string;
  /** Ring color while the cell does not hold the keyboard (the resting set). */
  ringColor?: string;
  /** False shows the value read-only (e.g. while a set stopwatch runs). */
  editable?: boolean;
  /** Opens the wheels from the number, in place of the keyboard. */
  onPressValue?: () => void;
}

/**
 * The tap target that opens the wheels. It lies over the input rather than in
 * its place, so the screen can still move the keyboard there (Next Set, Type
 * instead).
 */
function WheelTapTarget({
  onPress,
  accessibilityLabel,
  value,
  placeholder,
}: Pick<CellInputProps, 'accessibilityLabel' | 'value' | 'placeholder'> & {
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: value !== '' ? value : placeholder }}
      style={StyleSheet.absoluteFill}
    />
  );
}

/**
 * One editable cell of the focus view's set table: a 34 pt rounded control
 * whose number is centered and bold, ringed in the accent while it holds the
 * keyboard. The chrome sits on a wrapper and the input is bone stock (explicit
 * height, no padding), which keeps Android's EditText from mislaying its text.
 */
export function TableCellInput({
  value,
  onChangeText,
  keypad,
  onFocus,
  onBlur,
  keyboardType = 'decimal-pad',
  placeholder = '',
  accessibilityLabel,
  inputRef,
  textColor,
  ringColor,
  editable = true,
  onPressValue,
}: CellInputProps) {
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const { inputProps, selectAll } = useNumericKeypadField(
    React.useContext(WorkoutKeypadContext),
    keypad,
    focused,
    value,
    onChangeText
  );
  const [accent, muted, primary] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-secondary',
    '--color-text-primary',
  ]) as [string, string, string];
  return (
    <View
      className="min-h-[34px] justify-center rounded-[12px] bg-raised"
      style={{
        borderWidth: 2,
        borderColor: focused ? accent : (ringColor ?? 'transparent'),
      }}
    >
      <TextInput
        ref={inputRef}
        selectTextOnFocus
        value={value}
        onChangeText={onChangeText}
        {...inputProps}
        onFocus={() => {
          setFocused(true);
          selectAll();
          onFocus?.();
        }}
        onBlur={() => {
          setFocused(false);
          onBlur?.();
        }}
        keyboardType={keyboardType}
        editable={editable}
        placeholder={placeholder}
        placeholderTextColor={muted}
        accessibilityLabel={accessibilityLabel}
        accessibilityElementsHidden={onPressValue != null && !focused}
        importantForAccessibility={
          onPressValue != null && !focused ? 'no-hide-descendants' : 'auto'
        }
        style={{
          height: Math.max(30, Math.ceil(22 * fontScale)),
          padding: 0,
          textAlign: 'center',
          fontSize: 16,
          lineHeight: 19,
          fontWeight: '700',
          color: textColor ?? primary,
          fontVariant: ['tabular-nums'],
        }}
      />
      {onPressValue != null && (
        <WheelTapTarget
          onPress={onPressValue}
          accessibilityLabel={accessibilityLabel}
          value={value}
          placeholder={placeholder}
        />
      )}
    </View>
  );
}

interface HeroStepperProps extends CellInputProps {
  onIncrement: () => void;
  onDecrement: () => void;
  incrementLabel: string;
  decrementLabel: string;
}

/** A round 40 pt −/+ button inside an active-set card pill. */
function StepButton({
  icon,
  onPress,
  label,
}: {
  icon: 'add' | 'remove';
  onPress: () => void;
  label: string;
}) {
  const primary = String(useCSSVariable('--color-text-primary'));
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      className="h-10 w-10 items-center justify-center rounded-full bg-text-primary/10 active:opacity-70"
    >
      <Icon name={icon} size={20} color={primary} weight="bold" />
    </Pressable>
  );
}

/** The active-set card's pill: [−] big number [+], tinted while it holds the keyboard. */
export function HeroStepper({
  onIncrement,
  onDecrement,
  incrementLabel,
  decrementLabel,
  onPressValue,
  value,
  onChangeText,
  keypad,
  onFocus,
  onBlur,
  keyboardType = 'decimal-pad',
  placeholder,
  accessibilityLabel,
  inputRef,
  textColor,
}: HeroStepperProps) {
  const { fontScale } = useWindowDimensions();
  const [focused, setFocused] = useState(false);
  const { inputProps, selectAll } = useNumericKeypadField(
    React.useContext(WorkoutKeypadContext),
    keypad,
    focused,
    value,
    onChangeText
  );
  const [muted, primary] = useCSSVariable([
    '--color-text-secondary',
    '--color-text-primary',
  ]) as [string, string];
  const stacked = fontScale > 1.3;
  return (
    <View
      className={`min-h-[52px] items-center ${stacked ? 'gap-1 py-1' : 'flex-row'} rounded-[16px] px-1.5 ${focused ? 'bg-accent-primary/20' : 'bg-control'}`}
    >
      <StepButton icon="remove" onPress={onDecrement} label={decrementLabel} />
      <View className={stacked ? 'self-stretch' : 'min-w-0 flex-1'}>
        <TextInput
          ref={inputRef}
          selectTextOnFocus
          value={value}
          onChangeText={onChangeText}
          {...inputProps}
          onFocus={() => {
            setFocused(true);
            selectAll();
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          keyboardType={keyboardType}
          placeholder={placeholder}
          placeholderTextColor={muted}
          accessibilityLabel={accessibilityLabel}
          accessibilityElementsHidden={onPressValue != null && !focused}
          importantForAccessibility={
            onPressValue != null && !focused ? 'no-hide-descendants' : 'auto'
          }
          style={{
            height: Math.max(40, Math.ceil(32 * fontScale)),
            padding: 0,
            textAlign: 'center',
            fontSize: 24,
            lineHeight: 28,
            fontWeight: '700',
            color: textColor ?? primary,
            fontVariant: ['tabular-nums'],
          }}
        />
        {onPressValue != null && (
          <WheelTapTarget
            onPress={onPressValue}
            accessibilityLabel={accessibilityLabel}
            value={value}
            placeholder={placeholder}
          />
        )}
      </View>
      <StepButton icon="add" onPress={onIncrement} label={incrementLabel} />
    </View>
  );
}

/**
 * Label over a hero field: a small centred uppercase caption, or with `accent`
 * the card's bold accent "Set 2" heading in normal case.
 */
export function HeroLabel({
  children,
  accent = false,
}: {
  children: React.ReactNode;
  accent?: boolean;
}) {
  const accentInk = String(useCSSVariable('--color-accent-ink'));
  return accent ? (
    <Text className="text-[15px] font-extrabold" style={{ color: accentInk }}>
      {children}
    </Text>
  ) : (
    <Text
      className="text-center text-[10px] font-bold uppercase text-text-secondary"
      style={{ letterSpacing: 0.6 }}
    >
      {children}
    </Text>
  );
}

interface StepperFieldOptions {
  keypadMode?: KeypadField['mode'];
  /** Committed value in display units; null when empty. */
  value: number | null;
  /** Assumed value in display units, shown grey and stepped from while empty. */
  assumed: number | null;
  step: number;
  /**
   * Steps along a fixed list of values instead of by `step` (the weights of
   * a machine's weight stack, #3990): the next value from `base` in display
   * units, or null to keep the value where it is (past either end).
   */
  stepFrom?: (base: number, direction: 1 | -1) => number | null;
  min: number;
  /** Upper bound for +/- (RPE and RIR stop at 10). */
  max?: number;
  /** How far the wheel reaches; the field itself takes values past it. */
  wheelRange?: { min?: number; max: number };
  /** Starts the wheel with a dash, which clears the field (effort). */
  wheelClears?: boolean;
  format: (value: number) => string;
  parse: (text: string) => number;
  onCommit: (value: number | null) => void;
  /**
   * Flushes the draft when this changes (besides on unmount), while the commit
   * closure still targets what the draft was typed for.
   */
  commitKey?: string;
}

/**
 * Typing-friendly state for one stepper cell: keystrokes stay in a local draft
 * and commit on blur, unmount (a blur on an unmounting input is never
 * delivered), or flush; +/- commit immediately from the visible value
 * (typed, committed, or assumed). Both clamp to `min` / `max`.
 */
export function useStepperField({
  keypadMode,
  value,
  assumed,
  step,
  stepFrom,
  min,
  max = Infinity,
  wheelRange,
  wheelClears = false,
  format,
  parse,
  onCommit,
  commitKey,
}: StepperFieldOptions) {
  const [draft, setDraft] = useState<string | null>(null);

  const flush = useCallback(() => {
    if (draft === null) return;
    setDraft(null);
    const parsed = parse(draft);
    // A typed value obeys the same bounds as -/+; an empty field stays null.
    const next = Number.isNaN(parsed)
      ? null
      : Math.min(max, Math.max(min, parsed));
    const unchanged =
      next === null || value === null
        ? next === value
        : format(next) === format(value);
    if (!unchanged) onCommit(next);
  }, [draft, parse, value, format, onCommit, min, max]);

  // Navigating away unmounts the row with the keyboard still up; commit what
  // was typed. Synced in an effect so no ref is written during render.
  const latestFlushRef = useRef(flush);
  useEffect(() => {
    latestFlushRef.current = flush;
  });
  // Runs the previous render's flush when `commitKey` changes too, so a draft
  // typed for RPE is never routed to RIR after a metric switch.
  useEffect(() => () => latestFlushRef.current(), [commitKey]);

  // A keypad press can follow a digit before React has rendered its draft.
  const baseFrom = (text: string | null) => {
    const typed = text === null ? NaN : parse(text);
    return Number.isNaN(typed) ? (value ?? assumed ?? 0) : typed;
  };
  const base = baseFrom(draft);
  const commit = (next: number) => {
    setDraft(null);
    const clamped = Math.min(max, Math.max(min, next));
    onCommit(clamped);
    return clamped;
  };
  const adjust = (direction: 1 | -1, text = draft) => {
    const current = baseFrom(text);
    // Round to cents so 0.1 + 0.2 style float residue never reaches the store.
    const next = stepFrom
      ? (stepFrom(current, direction) ?? current)
      : Math.round((current + direction * step) * 100) / 100;
    return format(commit(next));
  };

  const wheelEmpty =
    wheelClears &&
    (draft === null ? value === null : Number.isNaN(parse(draft)));
  const wheelMin = wheelRange?.min ?? Math.max(min, 0);
  // An empty field walks its steps from the bottom of the range.
  const wheelBase = wheelEmpty ? wheelMin : base;

  return {
    flush,
    /** The same field on a wheel; a pick commits like a press of +/-. */
    wheel: {
      value: wheelEmpty ? WHEEL_EMPTY : base,
      values: () => {
        const values = setWheelValues({
          base: wheelBase,
          step,
          stepFrom,
          min: wheelMin,
          max: wheelRange?.max ?? Math.max(base, 0),
        });
        return wheelClears ? [WHEEL_EMPTY, ...values] : values;
      },
      format: (next: number) =>
        wheelClears && next === WHEEL_EMPTY ? '–' : format(next),
      onChange: (next: number) => {
        if (wheelClears && next === WHEEL_EMPTY) {
          setDraft(null);
          onCommit(null);
        } else commit(next);
      },
    },
    /** Drops the typed draft, e.g. when a fill has just committed the field. */
    reset: () => setDraft(null),
    inputProps: {
      keypad: keypadMode
        ? { mode: keypadMode, hasDraft: draft !== null, adjust }
        : undefined,
      value: draft ?? (value != null ? format(value) : ''),
      onChangeText: setDraft,
      onBlur: flush,
      onIncrement: () => adjust(1),
      onDecrement: () => adjust(-1),
      placeholder: assumed != null ? format(assumed) : '–',
    },
  };
}
