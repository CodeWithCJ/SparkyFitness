import { useLayoutEffect, useRef, useState } from 'react';
import { Platform, TextInput, type TextInputProps } from 'react-native';
import { useAppLocale } from '../localization';

export function useKeypadDecimal() {
  const locale = useAppLocale();
  return (1.1).toLocaleString(locale, { numberingSystem: 'latn' }).includes(',')
    ? ','
    : '.';
}

type Mode = 'decimal' | 'signed' | 'integer' | 'expression';
export type QuantityOperator = '+' | '-' | '*' | '/' | '(' | ')';
type Selection = { start: number; end: number };
type TextKey = QuantityOperator | number | '.' | ',' | 'delete' | 'sign';
type EditKey = TextKey | 'plus' | 'minus';

export interface KeypadTarget {
  mode: Mode;
  input: ReturnType<typeof TextInput.State.currentlyFocusedInput>;
  press: (key: EditKey) => void;
}

export type BindKeypad = (target: KeypadTarget) => () => void;

export interface KeypadField {
  mode: Mode;
  hasDraft?: boolean;
  adjust: (direction: 1 | -1, text: string) => string | void;
}

// A sign stays in front of the digits, even when the cursor is to its left.
function editSelection(
  text: string,
  { start, end }: Selection,
  key: TextKey,
  mode: Mode
) {
  if (key === 'sign') {
    const next = /^[-−]/.test(text)
      ? text.slice(1)
      : '-' + text.replace(/^\+/, '');
    return { text: next, caret: next.length };
  }
  // Digits replace the selected quantity. Operators continue it, as do
  // parentheses when the selected text is already an expression.
  if (
    mode === 'expression' &&
    start === 0 &&
    end === text.length &&
    (/^[+*/-]$/.test(String(key)) ||
      ((key === '(' || key === ')') &&
        /[+*/()−-]/.test(text.replace(/^[+−-]/, ''))))
  ) {
    start = end;
  }
  const deleting = key === 'delete';
  let from = start;
  if (deleting && start === end) from = Math.max(0, start - 1);
  if (mode !== 'expression' && !deleting && end === 0 && /^[-−+]/.test(text))
    from = 1;
  const before = text.slice(0, from);
  const after = text.slice(Math.max(from, end));
  const decimal = key === '.' || key === ',';
  let insert = deleting ? '' : String(key);
  if (decimal) {
    // Decimal uniqueness applies to the operand being edited, not the sum.
    const left = before.split(/[+*/()−-]/).at(-1) ?? '';
    const right = after.split(/[+*/()−-]/)[0] ?? '';
    if (/[.,]/.test(left + right)) return null;
    if (!left.trim()) insert = '0' + insert;
  }
  return {
    text: before + insert + after,
    caret: before.length + insert.length,
  };
}

// Keep the real TextInput for selection, paste and hardware keyboards. Only
// the focused cell owns its draft; a key press need not render the screen.
export function useNumericKeypadField(
  bind: BindKeypad | null | undefined,
  field: KeypadField | undefined,
  focused: boolean,
  value: string,
  onChangeText: (text: string) => void
) {
  const mode = bind && field?.mode;
  const [cursor, setCursor] = useState<{
    text: string;
    range: Selection;
  } | null>(null);
  // A stepper, a unit switch or a filled set can replace the displayed value.
  // Never apply the old selection to a new number, e.g. 9 → 10 or 60 kg → 132.3 lb.
  // A pasted decimal point can render as a comma without moving the caret.
  const selection =
    cursor &&
    (cursor.text === value ||
      field?.hasDraft ||
      cursor.text.replace('.', ',') === value)
      ? cursor.range
      : { start: 0, end: value.length };
  // Native paste, selection and the next key can arrive before React renders.
  const current = useRef({ text: value, range: selection });
  const press = useRef<KeypadTarget['press']>(() => {});
  useLayoutEffect(() => {
    current.current = { text: value, range: selection };
    if (!focused || !field || !bind) return;
    // Keep consecutive taps in order even if React batches their updates.
    press.current = (key) => {
      let { text, range } = current.current;
      if (field.mode === 'expression') {
        if (key === 'plus') key = '+';
        if (key === 'minus') key = '-';
      }
      if (key === 'plus' || key === 'minus') {
        const adjusted = field.adjust(key === 'plus' ? 1 : -1, text);
        if (adjusted == null) {
          setCursor(null);
          return;
        }
        text = adjusted;
        range = { start: 0, end: text.length };
      } else {
        const edit = editSelection(text, range, key, field.mode);
        if (!edit) return;
        text = edit.text;
        range = { start: edit.caret, end: edit.caret };
        onChangeText(text);
      }
      current.current = { text, range };
      setCursor(current.current);
    };
  });

  useLayoutEffect(() => {
    if (!bind || !mode || !focused) return;
    return bind({
      mode,
      input: TextInput.State.currentlyFocusedInput(),
      press: (key) => press.current(key),
    });
  }, [bind, mode, focused]);

  const inputProps: TextInputProps | undefined = mode
    ? {
        showSoftInputOnFocus: false,
        // Android can replay selectAll on a later layout (e.g. hiding the
        // steppers after '+'). The controlled selection already handles focus.
        selectTextOnFocus: Platform.OS !== 'android',
        selection: focused ? selection : undefined,
        onChangeText: (text) => {
          current.current = { ...current.current, text };
          onChangeText(text);
        },
        onSelectionChange: ({ nativeEvent }) => {
          if (!focused) return;
          current.current = {
            text: current.current.text,
            range: nativeEvent.selection,
          };
          setCursor(current.current);
        },
      }
    : undefined;
  return {
    inputProps,
    selectAll: () => {
      if (mode) setCursor(null);
    },
  };
}
