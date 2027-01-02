import { LOG_LOCKED_OPACITY, useFocusLogLocked } from './focusLogLock';
import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View, type TextInputInstance } from 'react-native';
import { useCSSVariable } from 'uniwind';

import { HeroLabel, HeroStepper } from './FocusSetCells';
import FocusSetWheelSheet, { useSetWheels } from './FocusSetWheelSheet';
import FocusTimerRing from './FocusTimerRing';
import Icon from './Icon';
import { formatLocalizedNumber } from '../localization';
import { withAlpha } from '../utils/colors';
import {
  HOLD_STEP_SEC,
  HOLD_WHEEL_RANGE,
  setWheelValues,
} from '../utils/focusView';
import { formatRestCountdown } from '../utils/workoutSession';

const RING_SIZE = 208;
/** Inside a superset's round card the timer is smaller. */
const COMPACT_RING_SIZE = 120;
const MIN_SEC = HOLD_WHEEL_RANGE.min;

interface FocusHoldReadyCardProps {
  /** "Set 2", shown with "Ready" above the ring. */
  setLabel: string;
  /** Planned length in seconds; null runs a stopwatch instead. */
  targetSec: number | null;
  /** Writes the planned length (seconds) to the set. */
  onChangeSeconds: (seconds: number) => void;
  /** Begins the hold (Get ready first when the watch setting has it on). */
  onStart: () => void;
  /** A smaller timer without its own frame, for a superset's round card. */
  compact?: boolean;
  /** The seconds input, for a parent whose wheels hand back to the keyboard. */
  inputRef?: React.RefObject<TextInputInstance | null>;
  /** Opens wheels the parent owns (weight and seconds together) in place of this card's. */
  onOpenWheels?: () => void;
}

/**
 * The timed hold's current-set card before it starts: the planned length in
 * the ring, a seconds stepper to change it and a full-width Start hold button.
 * Once started, `FocusHoldPanel` takes the same place.
 */
function FocusHoldReadyCard({
  setLabel,
  targetSec,
  onChangeSeconds,
  onStart,
  compact = false,
  inputRef: parentInputRef,
  onOpenWheels,
}: FocusHoldReadyCardProps) {
  const { t } = useTranslation();
  const logLocked = useFocusLogLocked();
  const [holdColor, onHold, holdText] = useCSSVariable([
    '--color-hold',
    '--color-on-hold',
    '--color-hold-text',
  ]) as [string, string, string];
  const seedText = targetSec != null ? String(targetSec) : '';
  // Null while the field is not being typed in: it shows the set's length.
  const [draft, setDraft] = useState<string | null>(null);

  const commitDraft = () => {
    const parsed = Math.round(Number(draft));
    setDraft(null);
    if (draft == null || !Number.isFinite(parsed) || parsed < MIN_SEC) return;
    if (parsed !== targetSec) onChangeSeconds(parsed);
  };
  const step = (delta: number) => {
    setDraft(null);
    const next = Math.max(MIN_SEC, (targetSec ?? 0) + delta);
    if (next !== targetSec) onChangeSeconds(next);
  };
  const ownInputRef = useRef<TextInputInstance>(null);
  const inputRef = parentInputRef ?? ownInputRef;
  const wheels = useSetWheels({ seconds: inputRef });
  const wheelBase = targetSec ?? MIN_SEC;
  const timeLabel = t('activeWorkout.focus.hold.timeSeconds', {
    defaultValue: 'Time (s)',
  });
  const startLabel = t('activeWorkout.focus.hold.startHold', {
    defaultValue: 'Start hold',
  });

  return (
    <View
      testID="focus-hold-ready"
      className={
        compact
          ? 'items-center gap-2'
          : 'mb-0.5 items-center gap-2.5 rounded-[20px] p-2'
      }
      style={
        compact
          ? undefined
          : {
              backgroundColor: withAlpha(holdColor, 0.1),
              borderWidth: 2,
              borderColor: holdColor,
            }
      }
    >
      <View className="w-full flex-row items-center justify-between">
        <Text
          className="text-[17px] font-bold"
          style={{ color: holdText }}
          accessibilityRole="header"
        >
          {`${setLabel} · ${t('activeWorkout.focus.hold.ready', {
            defaultValue: 'Ready',
          })}`}
        </Text>
        {targetSec != null && (
          <Text
            className="text-[14px] text-text-secondary"
            style={{ fontVariant: ['tabular-nums'] }}
          >
            {t('activeWorkout.focus.hold.plan', {
              defaultValue: 'Plan {{time}}',
              time: formatRestCountdown(targetSec * 1000),
            })}
          </Text>
        )}
      </View>
      <FocusTimerRing
        size={compact ? COMPACT_RING_SIZE : RING_SIZE}
        strokeWidth={compact ? 10 : 14}
        progress={1}
        color={holdColor}
        trackColor={withAlpha(holdColor, 0.22)}
      >
        <Text
          className={
            compact ? 'text-[38px] font-bold' : 'text-[64px] font-bold'
          }
          style={{
            color: holdText,
            fontVariant: ['tabular-nums'],
            lineHeight: compact ? 44 : 72,
          }}
        >
          {formatRestCountdown((targetSec ?? 0) * 1000)}
        </Text>
        <Text
          className={
            compact
              ? 'text-[13px] text-text-secondary'
              : 'text-[16px] text-text-secondary'
          }
        >
          {targetSec != null
            ? t('activeWorkout.focus.hold.planWord', { defaultValue: 'plan' })
            : t('activeWorkout.focus.hold.stopwatch', {
                defaultValue: 'stopwatch',
              })}
        </Text>
      </FocusTimerRing>
      <View className="w-full gap-1">
        <HeroLabel>{timeLabel}</HeroLabel>
        <HeroStepper
          inputRef={inputRef}
          onPressValue={
            wheels.onPressSeconds && (onOpenWheels ?? wheels.onPressSeconds)
          }
          value={draft ?? seedText}
          onChangeText={setDraft}
          onBlur={commitDraft}
          keyboardType="number-pad"
          placeholder="–"
          accessibilityLabel={t('activeWorkout.focus.hold.timeInput', {
            defaultValue: 'Hold time in seconds',
          })}
          decrementLabel={t('activeWorkout.focus.hold.decreaseTime', {
            defaultValue: 'Decrease hold time',
          })}
          incrementLabel={t('activeWorkout.focus.hold.increaseTime', {
            defaultValue: 'Increase hold time',
          })}
          onDecrement={() => step(-HOLD_STEP_SEC)}
          onIncrement={() => step(HOLD_STEP_SEC)}
        />
      </View>
      <Pressable
        testID="focus-hold-start"
        onPress={onStart}
        disabled={logLocked}
        accessibilityRole="button"
        accessibilityState={{ disabled: logLocked }}
        accessibilityLabel={startLabel}
        className="h-14 w-full flex-row items-center justify-center gap-2.5 rounded-full active:opacity-80"
        style={{
          backgroundColor: holdColor,
          opacity: logLocked ? LOG_LOCKED_OPACITY : 1,
        }}
      >
        <Icon name="play" size={20} color={onHold} />
        <Text className="text-[20px] font-bold" style={{ color: onHold }}>
          {startLabel}
        </Text>
      </Pressable>
      {wheels.open && (
        <FocusSetWheelSheet
          title={setLabel}
          seconds={{
            label: timeLabel,
            value: wheelBase,
            values: () =>
              setWheelValues({
                base: wheelBase,
                step: HOLD_STEP_SEC,
                ...HOLD_WHEEL_RANGE,
              }),
            format: formatLocalizedNumber,
            onChange: onChangeSeconds,
          }}
          onLog={() => {
            // With no length set the wheel shows its first stop: start that.
            if (targetSec == null) onChangeSeconds(wheelBase);
            onStart();
          }}
          logLabel={startLabel}
          logDisabled={logLocked}
          onType={wheels.onType}
          onClose={wheels.onClose}
        />
      )}
    </View>
  );
}

export default React.memo(FocusHoldReadyCard);
