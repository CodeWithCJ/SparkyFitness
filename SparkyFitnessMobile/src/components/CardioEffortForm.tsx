import {
  exerciseDistanceDecimals,
  fillMinutesSeconds,
  filledSeconds,
  formatRaceTime,
  type ExerciseDistanceUnit,
} from '@workspace/shared';
import { LOG_LOCKED_OPACITY, useFocusLogLocked } from './focusLogLock';
import UnitChip from './UnitChip';
import type { ExerciseUnitKind } from '../utils/exerciseUnits';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Pressable,
  Text,
  View,
  useWindowDimensions,
  type TextInputInstance,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import { TableCellInput } from './FocusSetCells';
import CompletionCheck, { LogCircle } from './CompletionCheck';
import {
  SetCellInput,
  type SetInputField,
  type SetRowAccessoryHandle,
} from './SetRowChrome';
import type { SetRowState } from './ActiveWorkoutSetRow';
import { parseDecimalInput } from '../utils/numericInput';
import {
  setDistanceFromKm,
  setDistanceToKm,
  setDistanceUnitLabel,
  type AssumedSetValues,
  type WorkoutCardSet,
} from '../utils/workoutSession';
import type { ActiveSetPatch } from '../stores/activeWorkoutStore';

function durationDisplayText(durationSec: number | null | undefined): string {
  return durationSec != null ? formatRaceTime(durationSec) : '';
}

function distanceDisplayText(
  distanceKm: number | null | undefined,
  distanceUnit: ExerciseDistanceUnit
): string {
  return distanceKm != null
    ? String(
        parseFloat(
          setDistanceFromKm(distanceKm, distanceUnit).toFixed(
            exerciseDistanceDecimals(distanceUnit)
          )
        )
      )
    : '';
}

interface CardioEffortFormProps {
  /**
   * The single set backing the cardio effort (`sets[0]`), or null for a
   * legacy set-less entry in view mode. Duration is seconds, distance km.
   */
  set: WorkoutCardSet | null;
  exerciseName: string;
  mode: 'live' | 'view' | 'edit';
  distanceUnit: ExerciseDistanceUnit;
  /**
   * When set, the distance label shows a unit chip that switches this
   * exercise between km and mi (#4049); `unitSwitched` styles it.
   */
  onSwitchUnit?: (kind: ExerciseUnitKind) => void;
  unitSwitched?: boolean;
  /**
   * Live only: the set's row state, derived by the card exactly like a table
   * row's — it picks the same log affordance the set rows use (done check /
   * pulsing cursor ring / muted upcoming ring).
   */
  state?: SetRowState;
  /**
   * Live only: assumed duration/distance for still-empty fields (previous
   * session or the preset plan — the same sources the store's completion
   * adoption uses). An empty input renders the assumed value as its
   * placeholder, exactly like the set-table cells.
   */
  assumed?: AssumedSetValues | null;
  /**
   * Commit a duration (seconds) or distance (km) patch for the set. Live
   * commits to the store; the form lists convert back to draft text.
   */
  onCommitField?: (setId: string, patch: ActiveSetPatch) => void;
  /**
   * The distance text as typed, so a form can tell an empty distance from one
   * that does not parse (which is committed as no distance).
   */
  onDistanceText?: (text: string) => void;
  /** Live only: the completion affordance, so the workout cursor advances. */
  onComplete?: (setId: string) => void;
  onUncomplete?: (setId: string) => void;
  /**
   * Stable render key for the backing set (the store's `setRenderKeys`
   * mapping) — accessory-handle registration is keyed by it so the screen
   * bar keeps dispatching here across an autosave id churn. Defaults to the
   * set id.
   */
  renderKey?: string;
  /**
   * Live only: report a focused input so the screen can mark the focused set
   * and target its sticky accessory bar. The form's field walk is
   * duration → distance.
   */
  onActivateSet?: (setId: string, field: Exclude<SetInputField, 'rpe'>) => void;
  /** Live only: register the form's accessory handle, keyed by render key. */
  onRegisterAccessoryHandle?: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
}

/**
 * The Duration+Distance form a cardio (`duration_distance`) exercise renders
 * in place of a set table when it has at most one set. Duration is typed as
 * digits that fill in minutes and seconds (730 is 7:30) and stored as integer
 * seconds on the set; distance is entered in
 * the user's display unit and stored as km. Multi-set cardio entries (imports,
 * future intervals) keep the duration-style set table instead — see the
 * ≤1-set gate in ActiveWorkoutExerciseCard.
 */
export default function CardioEffortForm({
  set,
  exerciseName,
  mode,
  distanceUnit,
  onSwitchUnit,
  unitSwitched = false,
  state = 'upcoming',
  assumed,
  onCommitField,
  onDistanceText,
  onComplete,
  onUncomplete,
  renderKey,
  onActivateSet,
  onRegisterAccessoryHandle,
}: CardioEffortFormProps) {
  const { t } = useTranslation();
  const [accentPrimary, textMuted] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-muted',
  ]) as [string, string];
  const completed = state === 'done';
  const distanceLabel = setDistanceUnitLabel(distanceUnit);

  const setId = set != null ? String(set.id) : null;
  // The typed distance text goes with the form: when it unmounts, such as on a
  // change of weekday, the field shows the stored value again, so the screen
  // must not keep a record of text nobody can see.
  const reportDistanceText = useRef(onDistanceText);
  useEffect(() => {
    reportDistanceText.current = onDistanceText;
  });
  useEffect(() => () => reportDistanceText.current?.(''), []);
  const [durationDraft, setDurationDraft] = useState(() =>
    durationDisplayText(set?.duration)
  );
  const [distanceDraft, setDistanceDraft] = useState(() =>
    distanceDisplayText(set?.distance, distanceUnit)
  );

  // Assumed values render as placeholders only while the field is empty, so
  // the gray value an input shows is exactly what logging the set adopts.
  const assumedDurationText =
    mode === 'live' && set?.duration == null && assumed?.duration != null
      ? durationDisplayText(assumed.duration)
      : null;
  const assumedDistanceText =
    mode === 'live' && set?.distance == null && assumed?.distance != null
      ? distanceDisplayText(assumed.distance, distanceUnit)
      : null;
  const [focusedField, setFocusedField] = useState<
    'duration' | 'distance' | null
  >(null);

  // Re-seed the drafts when the underlying set's values change externally
  // (autosave echo, unit change) — but never under the open keyboard, where
  // in-progress text is the source of truth.
  const signature = `${set?.duration}|${set?.distance}|${distanceUnit}`;
  const [prevSignature, setPrevSignature] = useState(signature);
  const [prevDistanceUnit, setPrevDistanceUnit] = useState(distanceUnit);
  const unitChanged = distanceUnit !== prevDistanceUnit;
  if (unitChanged) {
    setPrevDistanceUnit(distanceUnit);
  }
  if (signature !== prevSignature) {
    setPrevSignature(signature);
    if (focusedField !== 'duration')
      setDurationDraft(durationDisplayText(set?.duration));
    if (focusedField !== 'distance') {
      setDistanceDraft(distanceDisplayText(set?.distance, distanceUnit));
    } else if (unitChanged) {
      // The unit changed under pending text (a late settings response):
      // convert it so the typed value keeps its meaning instead of losing it.
      const typed = parseDecimalInput(distanceDraft);
      setDistanceDraft(
        Number.isNaN(typed)
          ? distanceDisplayText(set?.distance, distanceUnit)
          : distanceDisplayText(
              setDistanceToKm(typed, prevDistanceUnit),
              distanceUnit
            )
      );
    }
  }

  // A re-seeded distance replaces the text the screen was told about, so it
  // is told the new text rather than keeping a record of what is gone.
  const seededSignature = useRef(signature);
  useEffect(() => {
    if (seededSignature.current === signature) return;
    seededSignature.current = signature;
    if (focusedField !== 'distance') {
      reportDistanceText.current?.(
        distanceDisplayText(set?.distance, distanceUnit)
      );
    }
  }, [signature, focusedField, set?.distance, distanceUnit]);

  const commitDuration = useCallback(
    (text: string) => {
      if (setId == null) return;
      // Skip an unchanged value: the draft is seeded from the stored value's
      // display form, so committing it untouched writes nothing new.
      if (text === durationDisplayText(set?.duration)) return;
      const seconds = filledSeconds(text);
      if (seconds === (set?.duration ?? null)) return;
      onCommitField?.(setId, { duration: seconds });
    },
    [setId, set?.duration, onCommitField]
  );

  const commitDistance = useCallback(
    (text: string) => {
      if (setId == null) return;
      // The seeded text is rounded to two display decimals, so re-parsing it
      // untouched would drift the stored km (5 km shows as 3.11 mi, which
      // converts back to 5.005 km). Only a real edit reaches the store.
      if (text === distanceDisplayText(set?.distance, distanceUnit)) return;
      const value = parseDecimalInput(text);
      // Quantized so the stored km matches what the server echoes back and a
      // miles round-trip can't drift the value on every save.
      const km = Number.isNaN(value)
        ? null
        : Math.round(setDistanceToKm(value, distanceUnit) * 1000) / 1000;
      if (km === (set?.distance ?? null)) return;
      onCommitField?.(setId, { distance: km });
    },
    [setId, set?.distance, distanceUnit, onCommitField]
  );

  const handleDurationChange = useCallback(
    (typed: string) => {
      const text = fillMinutesSeconds(typed);
      setDurationDraft(text);
      // Edit-mode inputs keep the form reducer current on every keystroke so
      // a header Save that reads it synchronously can never persist stale text.
      if (mode === 'edit') commitDuration(text);
    },
    [mode, commitDuration]
  );

  const handleDistanceChange = useCallback(
    (text: string) => {
      setDistanceDraft(text);
      onDistanceText?.(text);
      if (mode === 'edit') commitDistance(text);
    },
    [mode, commitDistance, onDistanceText]
  );

  const logLocked = useFocusLogLocked();
  const locked = logLocked && !completed;
  const handleToggleComplete = useCallback(() => {
    if (setId == null) return;
    // Commit in-progress drafts first so completing adopts what's on screen.
    commitDuration(durationDraft);
    commitDistance(distanceDraft);
    if (completed) onUncomplete?.(setId);
    else onComplete?.(setId);
  }, [
    setId,
    durationDraft,
    distanceDraft,
    commitDuration,
    commitDistance,
    completed,
    onComplete,
    onUncomplete,
  ]);

  // Log from the accessory bar: adopt what's on screen, then complete. The
  // bar only offers Log while the set is uncompleted.
  const handleLog = useCallback(() => {
    if (setId == null) return;
    commitDuration(durationDraft);
    commitDistance(distanceDraft);
    if (!completed) onComplete?.(setId);
  }, [
    setId,
    durationDraft,
    distanceDraft,
    commitDuration,
    commitDistance,
    completed,
    onComplete,
  ]);
  const handleLogRef = useRef(handleLog);
  useEffect(() => {
    handleLogRef.current = handleLog;
  });

  const durationInputRef = useRef<TextInputInstance>(null);
  const distanceInputRef = useRef<TextInputInstance>(null);

  // Register the form's accessory handle (live only) so the screen's sticky
  // keyboard bar can dispatch Next/Log to the focused field, exactly like a
  // set row. `advance` is deliberately inert: the form owns exactly one set,
  // and adding another from the bar would flip the exercise to the fallback
  // set table.
  useEffect(() => {
    if (mode !== 'live' || onRegisterAccessoryHandle == null || setId == null)
      return;
    const key = renderKey ?? setId;
    onRegisterAccessoryHandle(key, {
      log: () => handleLogRef.current(),
      focusField: (field) => {
        const ref = field === 'distance' ? distanceInputRef : durationInputRef;
        ref.current?.focus();
      },
      advance: () => {},
    });
    return () => onRegisterAccessoryHandle(key, null);
  }, [mode, renderKey, setId, onRegisterAccessoryHandle]);

  const { fontScale } = useWindowDimensions();
  const fieldStyle = { flexBasis: 88 * fontScale };
  const cellWidth = fontScale > 1.15 ? 'w-full' : 'w-16 max-w-full';

  if (mode === 'view') {
    return (
      <View
        className="mt-2 px-1 pb-2 flex-row flex-wrap gap-3"
        accessibilityLabel={t('cardioEffort.effort', {
          defaultValue: '{{name}} effort',
          name: exerciseName,
        })}
      >
        <View className="grow shrink items-center" style={fieldStyle}>
          <Text className="text-center text-xs font-semibold uppercase text-text-muted mb-1">
            {t('cardioEffort.durationClock', {
              defaultValue: 'Duration (m:ss)',
            })}
          </Text>
          <View className="min-h-9 w-full items-center justify-center rounded-xl bg-raised">
            <Text
              className="text-center text-[15px] font-semibold text-text-primary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {durationDisplayText(set?.duration) || '–'}
            </Text>
          </View>
        </View>
        <View className="grow shrink items-center" style={fieldStyle}>
          <Text className="text-center text-xs font-semibold uppercase text-text-muted mb-1">
            {t('cardioEffort.distance', {
              defaultValue: 'Distance ({{unit}})',
              unit: distanceLabel,
            })}
          </Text>
          <View className="min-h-9 w-full items-center justify-center rounded-xl bg-raised">
            <Text
              className="text-center text-[15px] font-semibold text-text-primary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {distanceDisplayText(set?.distance, distanceUnit) || '–'}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className="mt-2 px-1 pb-2 flex-row flex-wrap items-end gap-3">
      <View className="grow shrink items-center" style={fieldStyle}>
        <Text className="text-center text-xs font-semibold uppercase text-text-muted mb-1">
          {t('cardioEffort.durationClock', { defaultValue: 'Duration (m:ss)' })}
        </Text>
        <CardioCellInput
          live={mode === 'live'}
          inputRef={durationInputRef}
          value={durationDraft}
          onChangeText={handleDurationChange}
          onFocus={() => {
            setFocusedField('duration');
            if (mode === 'live' && setId != null)
              onActivateSet?.(setId, 'duration');
          }}
          onBlur={() => {
            setFocusedField(null);
            commitDuration(durationDraft);
            // 0:90 reads 1:30 once typing ends.
            setDurationDraft(durationDisplayText(filledSeconds(durationDraft)));
          }}
          keyboardType="number-pad"
          accessibilityLabel={t('cardioEffort.durationClockHint', {
            defaultValue: 'Duration in minutes and seconds for {{name}}',
            name: exerciseName,
          })}
          className={cellWidth}
          placeholder={assumedDurationText ?? '–'}
          flat
        />
      </View>
      <View className="grow shrink items-center" style={fieldStyle}>
        {onSwitchUnit && distanceUnit !== 'm' ? (
          <View className="mb-1 flex-row flex-wrap items-center justify-center gap-1">
            <Text className="text-center text-xs font-semibold uppercase text-text-muted">
              {t('cardioEffort.distanceLabel', { defaultValue: 'Distance' })}
            </Text>
            <UnitChip
              kind="distance"
              weightUnit="kg"
              distanceUnit={distanceUnit}
              switched={unitSwitched}
              onPress={() => {
                commitDistance(distanceDraft);
                onSwitchUnit('distance');
              }}
            />
          </View>
        ) : (
          <Text className="text-center text-xs font-semibold uppercase text-text-muted mb-1">
            {t('cardioEffort.distance', {
              defaultValue: 'Distance ({{unit}})',
              unit: distanceLabel,
            })}
          </Text>
        )}
        <CardioCellInput
          live={mode === 'live'}
          inputRef={distanceInputRef}
          value={distanceDraft}
          onChangeText={handleDistanceChange}
          onFocus={() => {
            setFocusedField('distance');
            if (mode === 'live' && setId != null)
              onActivateSet?.(setId, 'distance');
          }}
          onBlur={() => {
            setFocusedField(null);
            commitDistance(distanceDraft);
          }}
          keyboardType="decimal-pad"
          accessibilityLabel={t('cardioEffort.distanceHint', {
            defaultValue: 'Distance in {{unit}} for {{name}}',
            unit: distanceLabel,
            name: exerciseName,
          })}
          className={cellWidth}
          placeholder={assumedDistanceText ?? '–'}
          flat
        />
      </View>
      {mode === 'live' && onComplete != null && (
        <Pressable
          onPress={handleToggleComplete}
          disabled={locked}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityState={{ checked: completed, disabled: locked }}
          accessibilityLabel={
            completed
              ? t('cardioEffort.markIncomplete', {
                  defaultValue: 'Mark {{name}} incomplete',
                  name: exerciseName,
                })
              : t('cardioEffort.complete', {
                  defaultValue: 'Complete {{name}}',
                  name: exerciseName,
                })
          }
          className="pb-1"
          style={locked ? { opacity: LOG_LOCKED_OPACITY } : undefined}
        >
          {completed ? (
            <CompletionCheck size={28} testID="cardio-complete-badge" />
          ) : state === 'current' ? (
            <View testID="cardio-log-ring">
              <LogCircle color={accentPrimary} />
            </View>
          ) : (
            <View
              testID="cardio-upcoming-ring"
              className="h-7 w-7 rounded-full border-2 items-center justify-center"
              style={{ borderColor: textMuted }}
            />
          )}
        </Pressable>
      )}
    </View>
  );
}

/** The filled table cell while logging live, the flat value cell in forms. */
function CardioCellInput({
  live,
  ...props
}: { live: boolean } & React.ComponentProps<typeof SetCellInput>) {
  if (live) {
    return (
      <View className="w-full">
        <TableCellInput
          inputRef={props.inputRef}
          value={props.value}
          onChangeText={props.onChangeText}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
          keyboardType={
            props.keyboardType === 'number-pad' ? 'number-pad' : 'decimal-pad'
          }
          placeholder={props.placeholder}
          accessibilityLabel={props.accessibilityLabel}
        />
      </View>
    );
  }
  return <SetCellInput {...props} />;
}
