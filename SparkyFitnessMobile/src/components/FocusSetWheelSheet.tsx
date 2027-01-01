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
const UNITS = ['kg', 'lbs'] as const;

type WheelField = 'weight' | 'reps' | 'seconds' | 'effort';

/** From this many columns on, the numbers are smaller so they all fit. */
const COMPACT_COLUMNS = 3;
/** Column widths relative to each other: a weight is the longest number. */
const COLUMN_FLEX = { weight: 1.5, unit: 0.85, reps: 1, seconds: 1, effort: 1 };

/**
 * Opens the wheels from an editor's weight, reps, seconds or effort, when Workout
 * settings ask for them; otherwise the press handlers are undefined and the numbers keep
 * the keyboard. `active` false (the set was logged elsewhere) closes them.
 */
export function useSetWheels(
  inputRefs: Partial<
    Record<WheelField, React.RefObject<TextInputInstance | null>>
  >,
  active = true
) {
  const enabled = useAppPreferencesStore((s) => s.focusSetInput === 'wheels');
  const [field, setField] = useState<WheelField | null>(null);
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
    onPressSeconds: enabled ? () => setField('seconds') : undefined,
    onPressEffort: enabled ? () => setField('effort') : undefined,
    onClose: () => setField(null),
    /** Hands over to the keyboard, on the number that was tapped. */
    onType: () => {
      const input = field != null ? inputRefs[field] : undefined;
      timerRef.current = setTimeout(
        () => input?.current?.focus(),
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
  flex,
  compact,
  onMovingChange,
  shownRef,
}: {
  wheel: SetWheel;
  testID: string;
  flex: number;
  compact: boolean;
  onMovingChange: (moving: boolean) => void;
  /** Kept at the value the wheel shows, for Log set to commit. */
  shownRef?: { current: number | null };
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
  useEffect(() => {
    if (shownRef != null) shownRef.current = value;
  }, [value, shownRef]);
  const select = (next: number) => {
    setValue(next);
    wheel.onChange(next);
  };
  const step = (delta: 1 | -1) => {
    const next = options[options.findIndex((o) => o.value === value) + delta];
    if (next != null) select(next.value);
  };
  return (
    <View className="min-w-0 gap-1" style={{ flex }}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className="text-center text-sm font-bold text-text-secondary"
      >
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
          fontSize: compact ? 24 : 28,
          fontWeight: '700',
          fontVariant: ['tabular-nums'],
        }}
        itemMaxFontSizeMultiplier={compact ? 1.1 : undefined}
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
  /** Adds a kg/lb wheel beside the weight; it switches the whole workout. */
  unit?: { value: 'kg' | 'lbs'; onSwitch: () => void };
  reps?: SetWheel;
  /** A timed hold's length. */
  seconds?: SetWheel;
  /** RPE or RIR, when the set table shows it. */
  effort?: SetWheel;
  /** Logs the set; left out while a logged set is being corrected. */
  onLog?: () => void;
  /** Names that button when it is not "Log set" (a hold starts instead). */
  logLabel?: string;
  logDisabled?: boolean;
  /** Closes the sheet and opens the keyboard for an exact value. */
  onType: () => void;
  onClose: () => void;
}

/**
 * The whole set on wheels side by side, for a tired thumb between sets (#4825):
 * weight, its unit, reps (or a hold's seconds) and effort. Mount it to open it. Each pick is written to the set at once, as the +/- buttons
 * do, so closing the sheet any way keeps it.
 */
function FocusSetWheelSheet({
  title,
  weight,
  unit,
  reps,
  seconds,
  effort,
  onLog,
  logLabel,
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
  // A wheel that a new unit replaces never reports that it stopped, so the
  // flag names the unit it was spinning in.
  const unitKey = unit?.value ?? '';
  const [weightMovingIn, setWeightMovingIn] = useState<string | null>(null);
  const weightMoving = weightMovingIn === unitKey;
  const [unitMovingIn, setUnitMovingIn] = useState<string | null>(null);
  const unitMoving = unitMovingIn === unitKey;
  const [repsMoving, setRepsMoving] = useState(false);
  const [secondsMoving, setSecondsMoving] = useState(false);
  const [effortMoving, setEffortMoving] = useState(false);
  const weightShown = useRef<number | null>(null);
  const repsShown = useRef<number | null>(null);
  const secondsShown = useRef<number | null>(null);
  const effortShown = useRef<number | null>(null);
  // A value that changed under the open wheel (the watch) is not what it
  // shows: write the shown one before logging or switching the unit, so the
  // set keeps it.
  const commitShown = () => {
    const columns = [
      { wheel: weight, shown: weightShown },
      { wheel: reps, shown: repsShown },
      { wheel: seconds, shown: secondsShown },
      { wheel: effort, shown: effortShown },
    ];
    for (const { wheel, shown } of columns) {
      if (wheel != null && shown.current != null) {
        if (shown.current !== wheel.value) wheel.onChange(shown.current);
      }
    }
  };
  // A switch redraws the weight wheel in the other unit, so one picked while
  // that wheel still spins waits until it has reported its weight. It keeps
  // the unit that was picked: an account preference that arrives meanwhile may
  // already have made it the current one.
  const [pendingUnit, setPendingUnit] = useState<'kg' | 'lbs' | null>(null);
  const handleWeightMoving = (moving: boolean) => {
    setWeightMovingIn(moving ? unitKey : null);
    if (!moving && pendingUnit != null) {
      setPendingUnit(null);
      if (unit != null && pendingUnit !== unit.value) {
        commitShown();
        unit.onSwitch();
      }
    }
  };
  const unitWheel: SetWheel | null =
    weight != null && unit != null
      ? {
          label: t('activeWorkout.focus.wheels.unit', { defaultValue: 'Unit' }),
          value: UNITS.indexOf(unit.value),
          values: () => UNITS.map((_, index) => index),
          format: (index) =>
            UNITS[index] === 'kg'
              ? t('workout.kg', { defaultValue: 'kg' })
              : t('workout.lbs', { defaultValue: 'lb' }),
          onChange: (index) => {
            const picked = UNITS[index];
            if (picked == null) return;
            const differs = picked !== unit.value;
            if (weightMoving) setPendingUnit(differs ? picked : null);
            else {
              // A pick made now replaces any earlier one that was waiting.
              setPendingUnit(null);
              if (differs) {
                commitShown();
                unit.onSwitch();
              }
            }
          },
        }
      : null;
  const compact =
    [weight, unitWheel, reps, seconds, effort].filter((w) => w != null)
      .length >= COMPACT_COLUMNS;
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
        <View className={compact ? 'flex-row gap-1.5' : 'flex-row gap-3'}>
          {weight != null && (
            <WheelColumn
              // The other unit has its own steps: start the wheel over.
              key={`weight:${unit?.value}`}
              wheel={
                unitWheel == null
                  ? weight
                  : {
                      ...weight,
                      // The unit has its own column, so this one is named.
                      label: t('activeWorkout.focus.wheels.weight', {
                        defaultValue: 'Weight',
                      }),
                    }
              }
              testID="focus-wheel-weight"
              flex={COLUMN_FLEX.weight}
              compact={compact}
              onMovingChange={handleWeightMoving}
              shownRef={weightShown}
            />
          )}
          {unitWheel != null && (
            <WheelColumn
              // An account unit that arrives later moves this wheel too.
              key={`unit:${unit?.value}`}
              wheel={unitWheel}
              testID="focus-wheel-unit"
              flex={COLUMN_FLEX.unit}
              compact={compact}
              onMovingChange={(moving) =>
                setUnitMovingIn(moving ? unitKey : null)
              }
            />
          )}
          {reps != null && (
            <WheelColumn
              wheel={reps}
              testID="focus-wheel-reps"
              flex={COLUMN_FLEX.reps}
              compact={compact}
              onMovingChange={setRepsMoving}
              shownRef={repsShown}
            />
          )}
          {seconds != null && (
            <WheelColumn
              wheel={seconds}
              testID="focus-wheel-seconds"
              flex={COLUMN_FLEX.seconds}
              compact={compact}
              onMovingChange={setSecondsMoving}
              shownRef={secondsShown}
            />
          )}
          {effort != null && (
            <WheelColumn
              wheel={effort}
              testID="focus-wheel-effort"
              flex={COLUMN_FLEX.effort}
              compact={compact}
              onMovingChange={setEffortMoving}
              shownRef={effortShown}
            />
          )}
        </View>
        {onLog != null ? (
          // A wheel still spinning has not reported its value yet.
          <Button
            variant="primary"
            disabled={
              logDisabled ||
              weightMoving ||
              unitMoving ||
              repsMoving ||
              secondsMoving ||
              effortMoving
            }
            onPress={() => {
              dismiss();
              commitShown();
              onLog();
            }}
          >
            {logLabel ??
              t('activeWorkout.focus.hero.logSet', { defaultValue: 'Log set' })}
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
