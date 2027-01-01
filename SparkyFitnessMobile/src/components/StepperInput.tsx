import React, { useEffect, useState } from 'react';
import {
  View,
  Keyboard,
  TextInput,
  TouchableOpacity,
  type FocusEvent,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import {
  useKeypadDecimal,
  useNumericKeypadField,
  type BindKeypad,
} from '../hooks/useNumericKeypadField';
import Icon from './Icon';

interface StepperDraftOptions {
  /** Committed value, shown whenever the field is not mid-edit. */
  value: number;
  min: number;
  max: number;
  /** Amount the +/- buttons move by. Defaults to 1. */
  step?: number;
  onCommit: (value: number) => void;
  /** Called when an optional field is left empty. Required fields omit this. */
  onClear?: () => void;
}

interface StepperDraftProps {
  value: string;
  onChangeText: (text: string) => void;
  onBlur: () => void;
  onIncrement: () => void;
  onDecrement: () => void;
}

/**
 * Holds keystrokes for a bounded integer field in local state so a partial
 * entry ("2" on the way to "28") is never clamped or pushed to a caller that
 * rejects out-of-range values. In-range text commits as it is typed; anything
 * still out of range is clamped and committed on blur. Empty text restores a
 * required field or invokes the optional field's clear handler.
 */
export function useStepperDraft({
  value,
  min,
  max,
  step = 1,
  onCommit,
  onClear,
}: StepperDraftOptions): StepperDraftProps {
  const [draft, setDraft] = useState<string | null>(null);

  const handleChangeText = (text: string) => {
    if (text !== '' && !/^\d+$/.test(text)) return;
    setDraft(text);
    const parsed = parseInt(text, 10);
    if (
      !Number.isNaN(parsed) &&
      parsed >= min &&
      parsed <= max &&
      parsed !== value
    ) {
      onCommit(parsed);
    }
  };

  const handleBlur = () => {
    if (draft === null) return;
    setDraft(null);
    if (draft === '') {
      onClear?.();
      return;
    }
    const parsed = parseInt(draft, 10);
    const clamped = Math.max(min, Math.min(max, parsed));
    if (clamped !== value) onCommit(clamped);
  };

  const adjust = (delta: number) => {
    const parsed = draft === null ? NaN : parseInt(draft, 10);
    const base = Number.isNaN(parsed) ? value : parsed;
    setDraft(null);
    const next = Math.max(min, Math.min(max, base + delta));
    if (next !== value) onCommit(next);
  };

  return {
    value: draft ?? String(value),
    onChangeText: handleChangeText,
    onBlur: handleBlur,
    onIncrement: () => adjust(step),
    onDecrement: () => adjust(-step),
  };
}

export const STEPPER_BUTTON_ROW_HEIGHT = 44;

interface StepperInputProps {
  value: string;
  onChangeText: (text: string) => void;
  onBlur?: () => void;
  /** Return the stepped text for consecutive keypad taps in the same frame. */
  onIncrement: (text: string) => string | void;
  onDecrement: (text: string) => string | void;
  keypad?: { mode: 'decimal' | 'expression'; bind: BindKeypad };
  keyboardType?:
    'decimal-pad' | 'number-pad' | 'numbers-and-punctuation' | 'numeric';
  placeholder?: string;
  selectTextOnFocus?: boolean;
  /** Override the TextInput component (e.g., BottomSheetTextInput) */
  InputComponent?: React.ComponentType<any>;
  /** Extra props forwarded to the text input */
  inputProps?: Partial<TextInputProps>;
  /** Ref forwarded to the underlying text input for imperative focus control */
  inputRef?: React.Ref<TextInputInstance>;
  /** Accessibility labels for the decrement, input, and increment controls. */
  accessibilityLabels?: {
    decrement?: string;
    input?: string;
    increment?: string;
  };
  /** Compact size for inline use in set rows */
  compact?: boolean;
  inputWidth?: number;
  controlHeight?: number;
  /**
   * Stretch to the parent's width with a flexible input, keeping the compact
   * buttons but padding their hit area to 44pt tall. For dense set rows.
   */
  fill?: boolean;
  /**
   * Drop the −/+ buttons and let the input take the full width. Used when the
   * value is an arithmetic expression, where stepping is meaningless.
   */
  hideSteppers?: boolean;
  /** Move the two buttons below the input if the row is too narrow. */
  stacked?: boolean;
}

function StepperInput({
  value: rawValue,
  onChangeText,
  onBlur,
  onIncrement,
  onDecrement,
  keypad,
  keyboardType = 'decimal-pad',
  placeholder = '0',
  selectTextOnFocus = true,
  InputComponent = TextInput,
  inputProps,
  inputRef,
  accessibilityLabels,
  compact = false,
  inputWidth = compact ? 48 : 56,
  controlHeight,
  fill = false,
  hideSteppers = false,
  stacked = false,
}: StepperInputProps) {
  const [accentColor, borderSubtle] = useCSSVariable([
    '--color-accent-primary',
    '--color-border-subtle',
  ]) as [string, string];
  const decimal = useKeypadDecimal();
  const mode = keypad ? 'pad' : 'native';
  const [focusMode, setFocusMode] = useState<typeof mode | null>(null);
  // Rotation or text scaling can change the keyboard while this field is active.
  useEffect(() => {
    if (focusMode && focusMode !== mode) Keyboard.dismiss();
  }, [focusMode, mode]);
  // Localize a saved decimal without rounding it or touching grouped values.
  const value =
    keypad && /^\d+\.\d+$/.test(rawValue)
      ? rawValue.replace('.', decimal)
      : rawValue;
  const keys = useNumericKeypadField(
    keypad?.bind,
    keypad && inputProps?.editable !== false
      ? {
          mode: keypad.mode,
          adjust: (direction, text) =>
            direction === 1 ? onIncrement(text) : onDecrement(text),
        }
      : undefined,
    focusMode === 'pad',
    value,
    onChangeText
  );

  const size = compact || fill ? 32 : 40;
  const height = controlHeight ?? size;
  const iconSize = compact || fill ? 18 : 20;
  const fontSize = compact || fill ? 16 : 20;
  const buttonHitSlop = fill ? { top: 6, bottom: 6 } : undefined;
  // When the steppers are hidden, keep the box the same footprint as with them
  // (two stepper slots + the input) and let the input fill the freed space.
  const reserveStepperSpace = hideSteppers && !fill;
  const inputFlex = fill || reserveStepperSpace;
  const stackButtons = stacked && !hideSteppers;

  const borderColor = focusMode ? accentColor : borderSubtle;
  const lowerButton = stackButtons
    ? {
        flex: 1,
        height: STEPPER_BUTTON_ROW_HEIGHT,
        borderTopColor: borderColor,
        borderTopWidth: 1,
      }
    : null;
  const {
    onFocus: externalOnFocus,
    onBlur: externalOnBlur,
    ...restInputProps
  } = inputProps ?? {};

  return (
    <View
      className={`flex-row items-center bg-raised rounded-lg overflow-hidden ${fill ? 'flex-1' : ''}`}
      style={{
        borderWidth: 1,
        borderColor,
        width: stacked
          ? '100%'
          : reserveStepperSpace
            ? size * 2 + inputWidth
            : undefined,
        paddingTop: stackButtons ? height : undefined,
      }}
    >
      {!hideSteppers && (
        <TouchableOpacity
          onPress={() => onDecrement(value)}
          style={{
            width: size,
            height,
            borderRightWidth: 1,
            borderRightColor: borderColor,
            ...lowerButton,
          }}
          className="items-center justify-center"
          activeOpacity={0.7}
          hitSlop={buttonHitSlop}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabels?.decrement}
        >
          <Icon name="remove" size={iconSize} color={accentColor} />
        </TouchableOpacity>
      )}
      <InputComponent
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        onFocus={(e: FocusEvent) => {
          keys.selectAll();
          setFocusMode(mode);
          externalOnFocus?.(e);
        }}
        onBlur={(e: FocusEvent) => {
          setFocusMode(null);
          onBlur?.();
          externalOnBlur?.(e);
        }}
        keyboardType={keyboardType}
        placeholder={placeholder}
        selectTextOnFocus={selectTextOnFocus}
        className="text-text-primary text-base text-center"
        style={{
          ...(inputFlex ? { flex: 1, minWidth: 0 } : { width: inputWidth }),
          height,
          fontSize,
          lineHeight: fontSize + 2,
          padding: 0,
          fontVariant: ['tabular-nums'],
          // Keep the input mounted while expressions hide the buttons.
          ...(stackButtons
            ? { position: 'absolute', top: 0, width: '100%' }
            : null),
        }}
        accessibilityLabel={accessibilityLabels?.input}
        {...keys.inputProps}
        {...restInputProps}
      />
      {!hideSteppers && (
        <TouchableOpacity
          onPress={() => onIncrement(value)}
          style={{
            width: size,
            height,
            borderLeftWidth: 1,
            borderLeftColor: borderColor,
            ...lowerButton,
          }}
          className="items-center justify-center"
          activeOpacity={0.7}
          hitSlop={buttonHitSlop}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabels?.increment}
        >
          <Icon name="add" size={iconSize} color={accentColor} />
        </TouchableOpacity>
      )}
    </View>
  );
}

export default React.memo(StepperInput);
