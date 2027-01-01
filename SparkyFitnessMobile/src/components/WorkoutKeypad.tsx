import React, { createContext } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { KeyboardAwareScrollViewRef } from 'react-native-keyboard-controller';
import { useTranslation } from 'react-i18next';
import type { BindKeypad, KeypadTarget } from '../hooks/useNumericKeypadField';
import NumericKeypad from './NumericKeypad';
import type { SetAccessoryAction } from './SetRowChrome';

export const WorkoutKeypadContext = createContext<BindKeypad | null>(null);

export default function WorkoutKeypad({
  target,
  actions,
  restSlot,
  onDone,
  scrollRef,
}: {
  target: KeypadTarget;
  actions: SetAccessoryAction[];
  restSlot?: React.ReactNode;
  onDone: () => void;
  scrollRef: React.RefObject<KeyboardAwareScrollViewRef | null>;
}) {
  const { t } = useTranslation();
  const next = actions.find((action) => action.key === 'next');
  // Logging stays on the set itself. Advancing or hiding never logs a set.
  const controls = actions.filter(
    (action) => action.key !== 'log' && action !== next
  );
  return (
    <NumericKeypad
      target={target}
      next={next}
      onDone={onDone}
      scrollRef={scrollRef}
    >
      {restSlot}
      <View className="flex-row items-center justify-end">
        {target.mode === 'signed' && (
          <Pressable
            onPress={() => target.press('sign')}
            accessibilityRole="button"
            accessibilityLabel={t('workout.keypadSign', {
              defaultValue: 'Change sign',
            })}
            className="mr-auto min-h-11 min-w-12 items-center justify-center active:opacity-60"
          >
            <Text className="text-xl text-text-primary">±</Text>
          </Pressable>
        )}
        {controls.map((action) => (
          <Pressable
            key={action.key}
            accessibilityRole="button"
            onPress={action.onPress}
            className="min-h-11 min-w-12 shrink items-center justify-center px-3 active:opacity-60"
          >
            <Text className="text-center font-semibold text-accent-primary">
              {action.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </NumericKeypad>
  );
}
