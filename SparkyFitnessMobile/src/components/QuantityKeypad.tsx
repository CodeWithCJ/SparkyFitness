import { useCallback, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import type { KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import type {
  KeypadTarget,
  QuantityOperator,
} from '../hooks/useNumericKeypadField';
import NumericKeypad, { useSystemNumberKeyboard } from './NumericKeypad';
import Button from './ui/Button';

export function QuantityOperators({
  onAppend,
  compact = false,
}: {
  onAppend: (key: QuantityOperator) => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const operators = [
    ['+', '+', t('foodEntryAdd.quantity.chips.plus', { defaultValue: 'Plus' })],
    [
      '-',
      '−',
      t('foodEntryAdd.quantity.chips.minus', { defaultValue: 'Minus' }),
    ],
    [
      '*',
      '×',
      t('foodEntryAdd.quantity.chips.multiply', { defaultValue: 'Multiply' }),
    ],
    [
      '/',
      '÷',
      t('foodEntryAdd.quantity.chips.divide', { defaultValue: 'Divide' }),
    ],
    [
      '(',
      '(',
      t('foodEntryAdd.quantity.chips.parenOpen', {
        defaultValue: 'Open parenthesis',
      }),
    ],
    [
      ')',
      ')',
      t('foodEntryAdd.quantity.chips.parenClose', {
        defaultValue: 'Close parenthesis',
      }),
    ],
  ] as const;
  // The number pad already has + and − in its right column.
  return (compact ? operators.slice(2) : operators).map(
    ([key, symbol, label]) => (
      <Button
        key={key}
        variant="secondary"
        onPress={() => onAppend(key)}
        accessibilityRole="button"
        accessibilityLabel={label}
        className="min-h-11 flex-1 px-0 py-1.5"
        style={compact ? { paddingVertical: 6 } : undefined}
        textClassName="text-base font-bold"
      >
        {symbol}
      </Button>
    )
  );
}

// Only Add Food supports expressions. Other food steppers keep their own
// increments, units, validation and rounding.
export function useQuantityKeypad({
  confirmExpression,
  bottomInset,
}: {
  confirmExpression?: () => void;
  bottomInset?: number;
} = {}) {
  const system = useSystemNumberKeyboard();
  const scrollRef = useRef<KeyboardAwareScrollViewRef>(null);
  const [target, setTarget] = useState<KeypadTarget | null>(null);
  const bind = useCallback((active: KeypadTarget) => {
    setTarget(active);
    return () => setTarget((current) => (current === active ? null : current));
  }, []);
  const hide = useCallback(() => {
    setTarget(null);
    Keyboard.dismiss();
  }, []);

  const mode = confirmExpression ? 'expression' : 'decimal';
  const field = system ? undefined : ({ bind, mode } as const);
  const pad = field && target && (
    <NumericKeypad
      target={target}
      scrollRef={scrollRef}
      bottomOffset={44}
      bottomInset={bottomInset}
      onHide={hide}
      onDone={() => {
        if (confirmExpression) {
          setTarget(null);
          confirmExpression();
        } else hide();
      }}
    >
      {confirmExpression && (
        <View
          className="flex-row gap-1 pt-2"
          style={{ direction: 'ltr' }}
          testID="quantity-operator-chips"
        >
          <QuantityOperators compact onAppend={target.press} />
        </View>
      )}
    </NumericKeypad>
  );
  return { field, pad, scrollRef, hide };
}
