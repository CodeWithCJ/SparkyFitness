import React, { useEffect, useState } from 'react';
import {
  BackHandler,
  I18nManager,
  Pressable,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { useCSSVariable } from 'uniwind';
import {
  useKeypadDecimal,
  type KeypadTarget,
} from '../hooks/useNumericKeypadField';
import { useScreenReaderEnabled } from '../hooks/useScreenReaderEnabled';
import Icon from './Icon';

// Keep the OS keyboard for assistive input and when a pad would crowd the form.
export function useSystemNumberKeyboard() {
  const { height, fontScale } = useWindowDimensions();
  const screenReader = useScreenReaderEnabled();
  return screenReader || height < 540 || fontScale > 1.6;
}

const rows = [
  [1, 2, 3, 'hide'],
  [4, 5, 6, 'plus'],
  [7, 8, 9, 'minus'],
  ['decimal', 0, 'delete', 'forward'],
] as const;

export default function NumericKeypad({
  target,
  next,
  onDone,
  onHide = onDone,
  scrollRef,
  bottomOffset = 20,
  bottomInset = 0,
  children,
}: {
  target: KeypadTarget;
  next?: { label: string; onPress: () => void };
  onDone: () => void;
  onHide?: () => void;
  scrollRef?: React.RefObject<ScrollViewInstance | null>;
  bottomOffset?: number;
  bottomInset?: number;
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const primary = String(useCSSVariable('--color-text-primary'));
  const decimal = useKeypadDecimal();
  const icons = {
    hide: 'keyboard-hide',
    plus: 'add',
    minus: 'remove',
    delete: 'backspace',
    forward: !next
      ? 'checkmark'
      : I18nManager.isRTL
        ? 'arrow-back'
        : 'arrow-forward',
  } as const;
  const labels = {
    hide: t('numericKeypad.hide', { defaultValue: 'Hide keyboard' }),
    delete: t('numericKeypad.backspace', { defaultValue: 'Backspace' }),
    plus:
      target.mode === 'expression'
        ? t('foodEntryAdd.quantity.chips.plus', { defaultValue: 'Plus' })
        : t('numericKeypad.increase', { defaultValue: 'Increase value' }),
    minus:
      target.mode === 'expression'
        ? t('foodEntryAdd.quantity.chips.minus', { defaultValue: 'Minus' })
        : t('numericKeypad.decrease', { defaultValue: 'Decrease value' }),
    forward: next?.label ?? t('common.done', { defaultValue: 'Done' }),
  };

  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onHide();
      return true;
    });
    return () => back.remove();
  }, [onHide]);

  // Wait for the resized viewport before revealing a field. The pad can also
  // move while typing, e.g. when a rest ends. Android animates its focus
  // scroll during resize and can overwrite an immediate scroll command.
  const reducedMotion = useReducedMotion();
  const [padTop, setPadTop] = useState<number>();
  useEffect(() => {
    if (padTop == null) return;
    const scroll = scrollRef?.current;
    const viewport = scroll?.getNativeScrollRef?.();
    const content = scroll?.getInnerViewRef?.();
    const input = target.input;
    if (!scroll || !viewport || !content || !input) return;
    viewport.measureInWindow((_, top, __, height) => {
      input.measureInWindow((_, y, __, h) => {
        if (y >= top && y + h + bottomOffset <= top + height) return;
        input.measureLayout(content, (_, offset) => {
          if (input === TextInput.State.currentlyFocusedInput()) {
            scroll.scrollTo({
              y: Math.max(
                0,
                y < top ? offset - 20 : offset + h + bottomOffset - height
              ),
              animated: !reducedMotion,
            });
          }
        });
      });
    });
  }, [bottomOffset, padTop, reducedMotion, scrollRef, target]);

  return (
    <View
      className="rounded-t-2xl bg-surface light:bg-control px-2 pb-safe-or-4"
      onLayout={(event) => setPadTop(event.nativeEvent.layout.y)}
      style={{ marginBottom: bottomInset }}
    >
      {children}
      <View style={{ direction: 'ltr' }} className="gap-1 pt-1">
        {rows.map((row) => (
          <View key={row[0]} className="flex-row gap-1">
            {row.map((key) => {
              const disabled = key === 'decimal' && target.mode === 'integer';
              const title =
                typeof key === 'number'
                  ? String(key)
                  : key === 'decimal'
                    ? decimal
                    : labels[key];
              const fill =
                typeof key === 'number'
                  ? 'bg-control light:bg-raised'
                  : key === 'forward'
                    ? 'bg-accent-fill'
                    : key === 'delete' || key === 'decimal'
                      ? ''
                      : 'bg-raised light:bg-border-strong';
              return (
                <Pressable
                  key={key}
                  className={`min-h-12 items-center justify-center rounded-lg active:opacity-60 ${fill}`}
                  style={{
                    flex: key === row[3] ? 0.78 : 1,
                    opacity: disabled ? 0.35 : undefined,
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={title}
                  accessibilityState={{ disabled }}
                  disabled={disabled}
                  onPress={() => {
                    if (key === 'hide') onHide();
                    else if (key === 'forward') (next?.onPress ?? onDone)();
                    else target.press(key === 'decimal' ? decimal : key);
                  }}
                >
                  {typeof key === 'number' || key === 'decimal' ? (
                    <Text className="text-2xl text-text-primary tabular-nums">
                      {title}
                    </Text>
                  ) : (
                    <Icon
                      name={icons[key]}
                      size={24}
                      color={key === 'forward' ? '#fff' : primary}
                    />
                  )}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}
