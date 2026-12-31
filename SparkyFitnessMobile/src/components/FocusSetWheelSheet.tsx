import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  Platform,
  Text,
  View,
  type TextInputInstance,
} from 'react-native';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useCSSVariable } from 'uniwind';

import Button from './ui/Button';
import {
  SheetScrollBody,
  useSheetBackdrop,
  useSheetEdgeInsets,
  useSheetHardwareBack,
} from './ui/sheetChrome';
import WheelPicker from './ui/wheel-picker';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';

const ITEM_HEIGHT = 48;
/** Time the sheet needs to slide away before the keyboard opens. */
const SHEET_CLOSE_MS = 350;

/**
 * Opens the wheels from an editor's weight or reps, when Workout settings ask
 * for them; otherwise the press handlers are undefined and the numbers keep
 * the keyboard. `active` false (the set was logged elsewhere) closes them.
 */
export function useSetWheels(
  weightInputRef: React.RefObject<TextInputInstance | null>,
  repsInputRef: React.RefObject<TextInputInstance | null>,
  active = true
) {
  const enabled = useAppPreferencesStore((s) => s.focusSetInput === 'wheels');
  const [field, setField] = useState<'weight' | 'reps' | null>(null);
  // Adjusted during render, so un-logging the set later does not reopen them.
  if (!active && field != null) setField(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
    },
    []
  );
  return {
    open: field != null,
    onPressWeight: enabled ? () => setField('weight') : undefined,
    onPressReps: enabled ? () => setField('reps') : undefined,
    onClose: () => setField(null),
    /** Hands over to the keyboard, on the number that was tapped. */
    onType: () => {
      const input = field === 'reps' ? repsInputRef : weightInputRef;
      timerRef.current = setTimeout(
        () => input.current?.focus(),
        SHEET_CLOSE_MS
      );
    },
  };
}

/** One wheel: the value it opens on, what it offers and where a pick goes. */
export interface SetWheel {
  label: string;
  value: number;
  /** Read once, when the sheet opens. */
  values: () => number[];
  format: (value: number) => string;
  onChange: (value: number) => void;
}

function WheelColumn({
  wheel,
  testID,
  onMovingChange,
}: {
  wheel: SetWheel;
  testID: string;
  onMovingChange: (moving: boolean) => void;
}) {
  const [textPrimary, control] = useCSSVariable([
    '--color-text-primary',
    '--color-control',
  ]) as [string, string];
  // Fixed while the sheet is open: a set changed elsewhere (the watch) must
  // not pull the list out from under a finger.
  const [options] = useState(() =>
    wheel.values().map((value) => ({ value, text: wheel.format(value) }))
  );
  const [value, setValue] = useState(wheel.value);
  const select = (next: number) => {
    setValue(next);
    wheel.onChange(next);
  };
  const step = (delta: 1 | -1) => {
    const next = options[options.findIndex((o) => o.value === value) + delta];
    if (next != null) select(next.value);
  };
  return (
    <View className="flex-1 gap-1">
      <Text className="text-center text-sm font-bold text-text-secondary">
        {wheel.label}
      </Text>
      <WheelPicker
        value={value}
        options={options}
        onChange={(next) => select(Number(next))}
        onMovingChange={onMovingChange}
        itemHeight={ITEM_HEIGHT}
        decelerationRate="fast"
        selectedIndicatorStyle={{ backgroundColor: control, borderRadius: 14 }}
        itemTextStyle={{
          color: textPrimary,
          fontSize: 28,
          fontWeight: '700',
          fontVariant: ['tabular-nums'],
        }}
        flatListProps={{ testID: `${testID}-list` }}
        containerProps={{
          testID,
          accessible: true,
          accessibilityRole: 'adjustable',
          accessibilityLabel: wheel.label,
          accessibilityValue: { text: wheel.format(value) },
          accessibilityActions: [{ name: 'increment' }, { name: 'decrement' }],
          onAccessibilityAction: (event) =>
            step(event.nativeEvent.actionName === 'increment' ? 1 : -1),
        }}
      />
    </View>
  );
}

interface Props {
  title: string;
  weight?: SetWheel;
  reps: SetWheel;
  /** Logs the set; left out while a logged set is being corrected. */
  onLog?: () => void;
  logDisabled?: boolean;
  /** Closes the sheet and opens the keyboard for an exact value. */
  onType: () => void;
  onClose: () => void;
}

/**
 * Weight and reps on two wheels, for a tired thumb between sets (#4825). Mount
 * it to open it. Each pick is written to the set at once, as the +/- buttons
 * do, so closing the sheet any way keeps it.
 */
function FocusSetWheelSheet({
  title,
  weight,
  reps,
  onLog,
  logDisabled = false,
  onType,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const sheetRef = useRef<BottomSheetModal>(null);
  const { sheetStyle } = useSheetEdgeInsets();
  const renderBackdrop = useSheetBackdrop();
  const [surfaceBg, textMuted] = useCSSVariable([
    '--color-surface',
    '--color-text-muted',
  ]) as [string, string];
  const [weightMoving, setWeightMoving] = useState(false);
  const [repsMoving, setRepsMoving] = useState(false);
  const dismiss = useCallback(() => sheetRef.current?.dismiss(), []);
  useSheetHardwareBack(true, dismiss);
  useEffect(() => {
    Keyboard.dismiss();
    sheetRef.current?.present();
  }, []);

  return (
    <BottomSheetModal
      ref={sheetRef}
      style={sheetStyle}
      enableDynamicSizing
      // On Android a content drag would fight the wheels, as in TimeSheet.
      enableContentPanningGesture={Platform.OS !== 'android'}
      backdropComponent={renderBackdrop}
      backgroundStyle={{ backgroundColor: surfaceBg }}
      handleIndicatorStyle={{ backgroundColor: textMuted }}
      onDismiss={onClose}
    >
      <SheetScrollBody className="gap-3 px-4 pb-safe-or-5">
        <Text
          numberOfLines={2}
          accessibilityRole="header"
          className="text-center text-lg font-bold text-text-primary"
        >
          {title}
        </Text>
        <View className="flex-row gap-3">
          {weight != null && (
            <WheelColumn
              wheel={weight}
              testID="focus-wheel-weight"
              onMovingChange={setWeightMoving}
            />
          )}
          <WheelColumn
            wheel={reps}
            testID="focus-wheel-reps"
            onMovingChange={setRepsMoving}
          />
        </View>
        {onLog != null ? (
          // A wheel still spinning has not reported its value yet.
          <Button
            variant="primary"
            disabled={logDisabled || weightMoving || repsMoving}
            onPress={() => {
              dismiss();
              onLog();
            }}
          >
            {t('activeWorkout.focus.hero.logSet', { defaultValue: 'Log set' })}
          </Button>
        ) : (
          <Button variant="primary" onPress={dismiss}>
            {t('common.done', { defaultValue: 'Done' })}
          </Button>
        )}
        <Button
          variant="ghost"
          onPress={() => {
            dismiss();
            onType();
          }}
        >
          {t('activeWorkout.focus.wheels.type', {
            defaultValue: 'Type instead',
          })}
        </Button>
      </SheetScrollBody>
    </BottomSheetModal>
  );
}

export default FocusSetWheelSheet;
