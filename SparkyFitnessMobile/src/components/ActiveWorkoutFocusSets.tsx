import { LOG_LOCKED_OPACITY, useFocusLogLocked } from './focusLogLock';
import { useLiveReps } from '../hooks/useLiveReps';
import React, {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Platform,
  Pressable,
  Text,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextStyle,
  type ViewInstance,
} from 'react-native';
import { useCSSVariable } from 'uniwind';
import { FocusScrollTargetContext } from './focusScrollTarget';
import {
  DEFAULT_WARMUP_PLATE_ROUNDING,
  isBodyweightModality,
  type ExerciseRecentSessionSet,
  ownDistanceUnit,
} from '@workspace/shared';
import { useWorkoutTableWidth } from '../hooks/useWorkoutTableWidth';
import { useBodyWeightKg } from '../hooks/useBodyWeightKg';
import { measureAnchoredMenuTrigger, type AnchorRect } from './AnchoredMenu';
import ActiveWorkoutSetDetail from './ActiveWorkoutSetDetail';
import ActiveWorkoutSetRow, {
  RPE_TONE_VARS,
  parseRirInput,
  parseRpeInput,
  weightMetricText,
} from './ActiveWorkoutSetRow';
import BodyweightBanner from './BodyweightBanner';
import CardioEffortForm from './CardioEffortForm';
import CardioSetTargets from './CardioSetTargets';
import Icon from './Icon';
import {
  HeroLabel,
  HeroStepper,
  TableCellInput,
  useStepperField,
} from './FocusSetCells';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import {
  SetSwipeDeleteAction,
  SwipeRevealedDelete,
  type SetInputField,
  type SetRowAccessoryHandle,
} from './SetRowChrome';
import { WorkoutKeypadContext } from './WorkoutKeypad';
import { focusWithAndroidImeRetry } from '../utils/keyboardFocus';
import {
  parseDecimalInput,
  parseSignedDecimalInput,
} from '../utils/numericInput';
import { storedWeightInUnit, weightToKg } from '../utils/unitConversions';
import {
  buildWorkingSetNumbers,
  formatRecentSessionSet,
  getRpeTone,
  isDurationModality,
  effectiveMetricColumn,
  isMetricClampedToRpe,
  isWeightDistanceModality,
  isWeightDurationModality,
  previousSetFillPatch,
  quantizeSetWeightKg,
  rendersCardioEffortForm,
  resolveSnapshotModality,
  storesSetStart,
  setDistanceUnitLabel,
  setTypeLetter,
  type AssumedSetValues,
  type WorkoutCardExercise,
  type WorkoutCardSet,
  stepRpe,
} from '../utils/workoutSession';
import {
  useActiveWorkoutStore,
  type ActiveSetPatch,
  type CompletedSetMap,
} from '../stores/activeWorkoutStore';
import {
  useAppPreferencesStore,
  type ActiveWorkoutMetricColumn,
} from '../stores/appPreferencesStore';
import FocusSetRestRow from './FocusSetRestRow';
import FocusSetWheelSheet, { useSetWheels } from './FocusSetWheelSheet';
import UnitChip from './UnitChip';
import type { ExerciseUnitKind } from '../utils/exerciseUnits';
import {
  EFFORT_WHEEL_RANGE,
  REPS_WHEEL_RANGE,
  formatWeightInput,
  formatSetInput,
  machineStackStepper,
  weightWheelRange,
} from '../utils/focusView';
import { resolveWarmupOptions } from '../utils/warmupSettings';

interface Props {
  exercise: WorkoutCardExercise;
  completedSetIds: CompletedSetMap;
  activeSetId: string | null;
  setRenderKeys: Record<string, string>;
  metricColumn: ActiveWorkoutMetricColumn;
  weightUnit: 'kg' | 'lbs';
  distanceUnit: 'km' | 'miles';
  /**
   * Switches this exercise between kg/lb or km/mi (#4049). With it the column
   * header unit is a chip; `unitSwitched` says which kinds differ from the
   * preference.
   */
  onSwitchUnit?: (kind: ExerciseUnitKind) => void;
  unitSwitched?: { weight: boolean; distance: boolean };
  /**
   * Per-set assumed values (grey placeholders), index-aligned with
   * `exercise.sets`; from `resolveLiveAssumedSetValues`, as in the list.
   */
  assumedSetValues?: (AssumedSetValues | null)[] | null;
  /**
   * Last session's sets paired with `exercise.sets` by position (see
   * `alignPreviousSets`): the Previous column, and what tapping it fills.
   * Omit to hide the column.
   */
  previousSets?: (ExerciseRecentSessionSet | undefined)[];
  onCompleteSet: (setId: string) => void;
  onUncomplete: (setId: string) => void;
  onCommitField: (setId: string, patch: ActiveSetPatch) => void;
  onAddSet: (entryId: string) => void;
  /** Receives the set's render key, like the list's `onActivateRpe`. */
  onActivateRpe: (setKey: string) => void;
  /** Deletes a set: from the detail panel, or by long-press without `onToggleSetDetail`. */
  onDeleteSet?: (setId: string) => void;
  /** Opens the Rest period page for the exercise. */
  onPressRest?: (entryId: string) => void;
  /** Change the shared effort / metric column; anchored to the header. */
  onPressMetricHeader: (anchor: AnchorRect, clampedToRpe: boolean) => void;
  /** Opens the set-type menu from a set's number. */
  onPressSetType?: (setId: string, anchor: AnchorRect) => void;
  /** Long-press expands a set's detail panel (per-set note); keyed by render key. */
  onToggleSetDetail?: (setKey: string) => void;
  expandedSetKey?: string | null;
  /** The set being held, and the hold card drawn in its place. */
  holdSetId?: string | null;
  holdCard?: React.ReactNode;
  /** The card for the held set before it starts, drawn in the row's place (not while a rest runs). */
  holdReadyCard?: React.ReactNode;
  /** The screen's keyboard focus (render key and field), as in the list. */
  focusedSetKey: string | null;
  focusedField: SetInputField;
  /** Receives the set's render key. */
  onActivateSet: (setKey: string, field: Exclude<SetInputField, 'rpe'>) => void;
  /** Lets the screen's sticky accessory bar act on the focused row. */
  onRegisterAccessoryHandle: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
}

/** Width of the set-number column, wide enough for its heading ("SATZ"). */
const SET_COLUMN_WIDTH = 36;
/** Longest reps heading that fits its column in capitals on a small phone. */
const REPS_HEADER_MAX = 7;
/** Longest set heading that fits its 36 pt column. */
const SET_HEADER_MAX = 5;

/** A column heading: always one line, a little smaller when it is long. */
function ColumnHeader({
  children,
  label,
  className = '',
  style,
}: {
  children: string;
  /** The full word, for a screen reader, when the heading is shortened. */
  label?: string;
  className?: string;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.75}
      accessibilityLabel={label}
      className={`text-center text-xs font-bold uppercase text-text-secondary ${className}`}
      style={style}
    >
      {children}
    </Text>
  );
}

/** Previous cell width weight (the kg and reps cells weigh 82 and 68). */
const PREV_FLEX = 74;

/**
 * Font size for the Previous cell: 15 normally, a little smaller for long
 * values ("102.5 × 12", "BW+20 × 8"). A fixed ladder, never auto-shrink,
 * which renders some rows tiny on iOS and never below 12.
 */
/** Distance from the cardio card's top to its cell row's top (card p-2, label row, gap). */
const CARDIO_DELETE_TOP_OFFSET = 35;

function prevFontSize(text: string): number {
  if (text.length <= 7) return 15;
  if (text.length <= 9) return 14;
  return 12.5;
}

interface FocusSetRowProps {
  stackedMetricLabel?: string;
  set: WorkoutCardSet;
  displayNumber: number;
  renderKey: string;
  modality: ReturnType<typeof resolveSnapshotModality>;
  assumed: AssumedSetValues | null;
  /** This set's counterpart last session; null shows a dash, undefined hides the column. */
  previousSet?: ExerciseRecentSessionSet | null;
  state: 'done' | 'current' | 'upcoming';
  /** An earlier set that is open again: its tick still works during a rest. */
  reLogAllowed: boolean;
  metricColumn: ActiveWorkoutMetricColumn;
  weightUnit: 'kg' | 'lbs';
  /** +/- step for weight, in the display unit. */
  weightStep: number;
  /** +/- along the linked machine's weight stack (#3990), replacing the step. */
  weightStepFrom?: (base: number, direction: 1 | -1) => number | null;
  onCompleteSet: (setId: string) => void;
  onUncomplete: (setId: string) => void;
  onCommitField: (setId: string, patch: ActiveSetPatch) => void;
  onActivateRpe: (setKey: string) => void;
  onDeleteSet?: (setId: string) => void;
  /** Opens the Rest period page for the exercise. */
  onPressRest?: (entryId: string) => void;
  onPressSetType?: (setId: string, anchor: AnchorRect) => void;
  /** Long-press toggles the set's detail panel; without it, deletes the set. */
  onToggleSetDetail?: (setKey: string) => void;
  /** Read-only weight-derived column (Vol / 1RM / 10RM) in place of the effort input. */
  bodyWeightKg: number | null;
  /** How the exercise's weight and reps count toward volume (#3157). */
  loadConvention?: string | null;
  /** Percentage of bodyweight lifted for bodyweight exercises (1–200, default 100). */
  bodyweightPercentage?: number | null;
  /** This row holds the keyboard; `activeField` names the input. */
  isFocused: boolean;
  activeField: SetInputField;
  /** Render key of the following set, for Next Set; null on the last set. */
  nextSetKey: string | null;
  entryId: string;
  /** Sets in the exercise, for the active-set card's "Set 2 of 4". */
  setCount: number;
  /** Switches the workout between kg and lb, from the wheels. */
  onSwitchUnit?: (kind: ExerciseUnitKind) => void;
  onActivateSet: (setKey: string, field: Exclude<SetInputField, 'rpe'>) => void;
  onAddSet: (entryId: string) => void;
  onRegisterAccessoryHandle: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
}

const FocusSetRow = React.memo(function FocusSetRow({
  stackedMetricLabel,
  set,
  displayNumber,
  renderKey,
  modality,
  assumed,
  previousSet,
  state,
  reLogAllowed,
  metricColumn,
  weightUnit,
  onSwitchUnit,
  weightStep,
  weightStepFrom,
  onCompleteSet,
  onUncomplete,
  onCommitField,
  onActivateRpe,
  onDeleteSet,
  onPressRest,
  onPressSetType,
  onToggleSetDetail,
  bodyWeightKg,
  loadConvention,
  bodyweightPercentage,
  isFocused,
  activeField,
  nextSetKey,
  entryId,
  setCount,
  onActivateSet,
  onAddSet,
  onRegisterAccessoryHandle,
}: FocusSetRowProps) {
  const { t } = useTranslation();
  const stacked = stackedMetricLabel != null;
  const scrollTargetRef = useContext(FocusScrollTargetContext)?.card;
  const [
    accentPrimary,
    textSecondary,
    warmupColor,
    dangerColor,
    dropColor,
    rpeEasy,
    rpeModerate,
    rpeHard,
    rpeMax,
  ] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-secondary',
    '--color-cat-amber',
    '--color-icon-danger',
    '--color-cat-violet',
    RPE_TONE_VARS.easy,
    RPE_TONE_VARS.moderate,
    RPE_TONE_VARS.hard,
    RPE_TONE_VARS.max,
  ]) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const rpeToneColors = {
    easy: rpeEasy,
    moderate: rpeModerate,
    hard: rpeHard,
    max: rpeMax,
  };

  const setId = String(set.id);
  const setNumber = set.set_number;
  const isDone = state === 'done';
  const showWeight = modality !== 'reps_only';
  const bodyweight = isBodyweightModality(modality);
  // Optional start tap for the current set (#2840): records when the set
  // began and ends a rest still counting down before it. Only weight/reps
  // rows come here; timed and hold sets take their stopwatch start. Hidden
  // on a server that doesn't store a set's start, so the tap never records
  // something that can't be saved.
  const setStarted = useActiveWorkoutStore(
    (s) => s.setStartedAt[setId] != null
  );
  const serverStoresStart = useActiveWorkoutStore(storesSetStart);
  const handleStartSet = useCallback(() => {
    useActiveWorkoutStore.getState().startSet(setId);
  }, [setId]);

  const weight = useStepperField({
    keypadMode: bodyweight ? 'signed' : 'decimal',
    commitKey: weightUnit,
    value:
      set.weight != null ? storedWeightInUnit(set.weight, weightUnit) : null,
    assumed:
      assumed?.weight != null
        ? storedWeightInUnit(assumed.weight, weightUnit)
        : null,
    step: weightStep,
    // A machine's stack holds added load only, never an assisted set's.
    stepFrom: bodyweight ? undefined : weightStepFrom,
    // An assisted bodyweight set carries a negative weight.
    min: bodyweight ? -Infinity : 0,
    wheelRange: weightWheelRange(weightUnit, bodyweight),
    format: (value) => formatWeightInput(value, weightUnit),
    parse: bodyweight ? parseSignedDecimalInput : parseDecimalInput,
    onCommit: (next) =>
      onCommitField(setId, {
        weight:
          next === null
            ? null
            : quantizeSetWeightKg(weightToKg(next, weightUnit)),
      }),
  });
  // The watch's count stands in for the planned reps until a number is typed.
  const liveReps = useLiveReps(setId);
  const reps = useStepperField({
    keypadMode: 'integer',
    value: set.reps ?? null,
    assumed: liveReps ?? assumed?.reps ?? null,
    step: 1,
    min: 0,
    wheelRange: REPS_WHEEL_RANGE,
    format: String,
    parse: (text) => parseInt(text, 10),
    onCommit: (next) => onCommitField(setId, { reps: next }),
  });

  const isEffortColumn = metricColumn === 'rpe' || metricColumn === 'rir';
  const effortField = metricColumn === 'rir' ? 'rir' : 'rpe';
  const effort = (effortField === 'rir' ? set.rir : set.rpe) ?? null;
  const parseEffort = effortField === 'rir' ? parseRirInput : parseRpeInput;
  const effortInput = useStepperField({
    keypadMode: 'decimal',
    value: effort,
    assumed: null,
    step: 1,
    stepFrom: effortField === 'rpe' ? stepRpe : undefined,
    min: effortField === 'rir' ? 0 : 1,
    max: 10,
    wheelRange: EFFORT_WHEEL_RANGE[effortField],
    wheelClears: true,
    format: formatSetInput,
    parse: (text) => parseEffort(text) ?? NaN,
    commitKey: effortField,
    onCommit: (next) =>
      onCommitField(
        setId,
        effortField === 'rir' ? { rir: next } : { rpe: next }
      ),
  });

  const flushDrafts = () => {
    if (showWeight) weight.flush();
    reps.flush();
    effortInput.flush();
  };
  const logLocked = useFocusLogLocked() && !reLogAllowed;
  const handleComplete = () => {
    flushDrafts();
    onCompleteSet(setId);
  };

  // Tapping Previous writes last session's values, replacing what the row
  // holds; a typed draft for a filled field is dropped so it cannot overwrite
  // the fill on blur.
  const canFillFromPrevious = previousSet != null;
  const handleFillFromPrevious = () => {
    if (previousSet == null) return;
    const patch = previousSetFillPatch(previousSet, modality);
    if (Object.keys(patch).length === 0) return;
    if (patch.weight != null) weight.reset();
    if (patch.reps != null) reps.reset();
    onCommitField(setId, patch);
  };

  const firstField = showWeight ? 'weight' : 'reps';
  const handleAdvance = () => {
    if (nextSetKey != null) onActivateSet(nextSetKey, firstField);
    else onAddSet(entryId);
  };

  // The screen's sticky accessory bar (Next, Log, Next Set, plate calculator)
  // acts on the focused row through this handle, as with the list's rows. The
  // handle reads the latest closures through a ref so it registers once.
  const weightInputRef = useRef<TextInputInstance>(null);
  const repsInputRef = useRef<TextInputInstance>(null);
  const effortInputRef = useRef<TextInputInstance>(null);
  const inputRefFor = useCallback(
    (field: SetInputField) =>
      field === 'reps'
        ? repsInputRef
        : field === 'rpe'
          ? effortInputRef
          : weightInputRef,
    []
  );
  const latestRef = useRef({
    handleComplete,
    handleAdvance,
    flushWeight: weight.flush,
    flushDrafts,
  });
  useEffect(() => {
    latestRef.current = {
      handleComplete,
      handleAdvance,
      flushWeight: weight.flush,
      flushDrafts,
    };
  });
  useEffect(() => {
    onRegisterAccessoryHandle(renderKey, {
      log: () => latestRef.current.handleComplete(),
      focusField: (field) => inputRefFor(field).current?.focus(),
      advance: () => latestRef.current.handleAdvance(),
      flushWeight: () => latestRef.current.flushWeight(),
      flushDrafts: () => latestRef.current.flushDrafts(),
    });
    return () => onRegisterAccessoryHandle(renderKey, null);
  }, [renderKey, onRegisterAccessoryHandle, inputRefFor]);

  // Move the keyboard here when the screen focuses this row on its own (Next
  // Set, or a rest running out); a tap has already focused the input.
  const keypad = React.useContext(WorkoutKeypadContext);
  useEffect(() => {
    if (!isFocused) return;
    const ref = inputRefFor(activeField);
    if (ref.current?.isFocused()) return;
    if (keypad) return ref.current?.focus();
    return focusWithAndroidImeRetry(ref);
  }, [isFocused, activeField, inputRefFor, keypad]);
  const isCurrent = state === 'current';
  const wheels = useSetWheels(
    { weight: weightInputRef, reps: repsInputRef, effort: effortInputRef },
    isCurrent
  );
  const effortLabel =
    effortField === 'rir'
      ? t('activeWorkout.setRow.rir', { defaultValue: 'RIR' })
      : t('activeWorkout.setRow.rpe', { defaultValue: 'RPE' });
  const effortColor =
    effortField === 'rpe' && effort != null
      ? rpeToneColors[getRpeTone(effort)]
      : undefined;

  const letter = setTypeLetter(set.set_type);
  // L or R after the number for a set done on one side, as in the list view.
  const sideLetter =
    set.side === 'left'
      ? t('workout.sideLeftShort', { defaultValue: 'L' })
      : set.side === 'right'
        ? t('workout.sideRightShort', { defaultValue: 'R' })
        : '';
  const unitLabel =
    weightUnit === 'kg'
      ? t('workout.kg', { defaultValue: 'kg' })
      : t('workout.lbs', { defaultValue: 'lb' });
  const weightKeyboard = !bodyweight
    ? 'decimal-pad'
    : Platform.OS === 'ios'
      ? 'numbers-and-punctuation'
      : 'numeric';
  // Tap the set number to change this set's type; the menu anchors to it.
  const setNumberRef = useRef<ViewInstance>(null);
  const openSetTypeMenu = () => {
    if (!onPressSetType) return;
    measureAnchoredMenuTrigger(setNumberRef.current, (anchor) =>
      onPressSetType(setId, anchor)
    );
  };
  const checkLabel = isDone
    ? t('activeWorkout.setRow.incomplete', {
        defaultValue: 'Un-complete set {{setNumber}}',
        setNumber,
      })
    : t('activeWorkout.setRow.complete', {
        defaultValue: 'Mark set {{setNumber}} complete',
        setNumber,
      });
  const weightLabels = {
    decrement: t('activeWorkout.focus.sets.decreaseWeight', {
      defaultValue: 'Decrease weight for set {{setNumber}}',
      setNumber,
    }),
    input: t('activeWorkout.focus.sets.weightInput', {
      defaultValue: 'Weight for set {{setNumber}}',
      setNumber,
    }),
    increment: t('activeWorkout.focus.sets.increaseWeight', {
      defaultValue: 'Increase weight for set {{setNumber}}',
      setNumber,
    }),
  };
  const repsLabels = {
    decrement: t('activeWorkout.focus.sets.decreaseReps', {
      defaultValue: 'Decrease reps for set {{setNumber}}',
      setNumber,
    }),
    input: t('activeWorkout.focus.sets.repsInput', {
      defaultValue: 'Reps for set {{setNumber}}',
      setNumber,
    }),
    increment: t('activeWorkout.focus.sets.increaseReps', {
      defaultValue: 'Increase reps for set {{setNumber}}',
      setNumber,
    }),
  };
  const effortInputLabel = t('activeWorkout.focus.sets.effortInput', {
    defaultValue: '{{metric}} for set {{setNumber}}',
    metric: effortLabel,
    setNumber,
  });

  const longPress = onToggleSetDetail
    ? () => onToggleSetDetail(renderKey)
    : onDeleteSet
      ? () => onDeleteSet(setId)
      : undefined;

  // The set currently being done opens into a card with big steppers; every
  // other set is one compact line of the table.
  if (isCurrent) {
    const fillText =
      previousSet != null
        ? formatRecentSessionSet(previousSet, weightUnit, t, modality)
        : null;
    const plannedReps = assumed?.reps ?? null;
    return (
      <View
        ref={scrollTargetRef}
        collapsable={false}
        testID="focus-active-set-card"
        accessibilityLabel={t('activeWorkout.focus.hero.label', {
          defaultValue: 'Set {{setNumber}} of {{total}}',
          setNumber: displayNumber,
          total: setCount,
        })}
        className="-mx-1 my-0.5 gap-2 rounded-[14px] bg-accent-primary/10 p-2"
      >
        <View className="flex-row flex-wrap items-center gap-2">
          <Pressable
            onPress={openSetTypeMenu}
            disabled={!onPressSetType}
            accessibilityRole={onPressSetType ? 'button' : undefined}
            accessibilityLabel={t('activeWorkout.setRow.changeType', {
              defaultValue: 'Change type for set {{setNumber}}',
              setNumber,
            })}
            className="min-h-9 justify-center"
          >
            <View ref={setNumberRef} collapsable={false}>
              <HeroLabel accent>
                {(letter != null
                  ? t('activeWorkout.focus.hero.typedSet', {
                      defaultValue: 'Set {{letter}}',
                      letter,
                    })
                  : t('activeWorkout.focus.hero.setNumber', {
                      defaultValue: 'Set {{setNumber}}',
                      setNumber: displayNumber,
                    })) + (sideLetter ? ` · ${sideLetter}` : '')}
              </HeroLabel>
            </View>
          </Pressable>
          {fillText != null && canFillFromPrevious && (
            <Pressable
              onPress={handleFillFromPrevious}
              accessibilityRole="button"
              accessibilityLabel={t('activeWorkout.focus.hero.fillLabel', {
                defaultValue: 'Fill set {{setNumber}} with {{value}}',
                setNumber,
                value: fillText,
              })}
              className="min-h-[26px] max-w-full justify-center rounded-full bg-control px-2.5 active:opacity-70"
            >
              <Text
                className="text-xs font-semibold text-text-secondary"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {t('activeWorkout.focus.hero.fill', {
                  defaultValue: 'Prev {{value}}',
                  value: fillText,
                })}
              </Text>
            </Pressable>
          )}
          {liveReps != null && set.reps == null ? (
            <Text
              testID="watch-reps"
              className="ml-auto text-xs font-semibold text-accent-primary"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {t('activeWorkout.focus.hero.watchReps', {
                defaultValue_one: 'Watch: about {{count}} rep',
                defaultValue_other: 'Watch: about {{count}} reps',
                defaultValue: 'Watch: about {{count}} reps',
                count: liveReps,
              })}
            </Text>
          ) : (
            plannedReps != null && (
              <Text
                className="ml-auto text-xs text-text-secondary"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {t('activeWorkout.focus.hero.planReps', {
                  defaultValue_one: 'Plan {{count}} rep',
                  defaultValue_other: 'Plan {{count}} reps',
                  defaultValue: 'Plan {{count}} reps',
                  count: plannedReps,
                })}
              </Text>
            )
          )}
          {serverStoresStart &&
            (setStarted ? (
              <View
                testID="set-started"
                accessible
                accessibilityLabel={t('activeWorkout.focus.hero.setStarted', {
                  defaultValue: 'Set {{setNumber}} started',
                  setNumber: displayNumber,
                })}
                className={`${plannedReps == null ? 'ml-auto ' : ''}min-h-[26px] max-w-full flex-row items-center gap-1 rounded-full bg-accent-primary/10 px-2.5`}
              >
                <Icon name="timer" size={12} color={accentPrimary} />
                <Text className="shrink text-xs font-semibold text-accent-primary">
                  {t('activeWorkout.focus.hero.started', {
                    defaultValue: 'Started',
                  })}
                </Text>
              </View>
            ) : (
              <Pressable
                testID="start-set"
                onPress={handleStartSet}
                hitSlop={{ top: 9, bottom: 9, left: 4, right: 4 }}
                accessibilityRole="button"
                accessibilityLabel={t('activeWorkout.focus.hero.startSet', {
                  defaultValue: 'Start set {{setNumber}}',
                  setNumber: displayNumber,
                })}
                className={`${plannedReps == null ? 'ml-auto ' : ''}min-h-[26px] max-w-full flex-row items-center gap-1 rounded-full bg-accent-primary/15 px-2.5 active:opacity-70`}
              >
                <Icon name="play" size={12} color={accentPrimary} />
                <Text className="shrink text-xs font-semibold text-accent-primary">
                  {t('activeWorkout.focus.hero.start', {
                    defaultValue: 'Start',
                  })}
                </Text>
              </Pressable>
            ))}
        </View>
        <View className={stacked ? 'gap-2' : 'flex-row gap-2'}>
          {showWeight && (
            <View className={stacked ? 'gap-1' : 'flex-1 gap-1'}>
              <HeroLabel>{unitLabel}</HeroLabel>
              <HeroStepper
                {...weight.inputProps}
                inputRef={weightInputRef}
                onPressValue={wheels.onPressWeight}
                onFocus={() => onActivateSet(renderKey, 'weight')}
                keyboardType={weightKeyboard}
                accessibilityLabel={weightLabels.input}
                decrementLabel={weightLabels.decrement}
                incrementLabel={weightLabels.increment}
              />
            </View>
          )}
          <View className={stacked ? 'gap-1' : 'flex-1 gap-1'}>
            <HeroLabel>
              {t('activeWorkout.setRow.reps', { defaultValue: 'Reps' })}
            </HeroLabel>
            <HeroStepper
              {...reps.inputProps}
              inputRef={repsInputRef}
              onPressValue={wheels.onPressReps}
              onFocus={() => onActivateSet(renderKey, 'reps')}
              keyboardType="number-pad"
              accessibilityLabel={repsLabels.input}
              decrementLabel={repsLabels.decrement}
              incrementLabel={repsLabels.increment}
            />
          </View>
        </View>
        <View className={stacked ? 'gap-2' : 'flex-row items-center gap-2'}>
          {/* The effort goes in with the weight and reps, so one Log set
              saves all three; the column's label is its placeholder. */}
          {isEffortColumn && (
            <View className={stacked ? 'w-full' : 'w-16'}>
              <TableCellInput
                {...effortInput.inputProps}
                placeholder={effortLabel}
                inputRef={effortInputRef}
                onPressValue={wheels.onPressEffort}
                onFocus={() => onActivateRpe(renderKey)}
                accessibilityLabel={effortInputLabel}
                textColor={effortColor}
              />
            </View>
          )}
          <Pressable
            onPress={handleComplete}
            disabled={logLocked}
            accessibilityRole="button"
            accessibilityState={{ disabled: logLocked }}
            accessibilityLabel={t('activeWorkout.focus.hero.logSet', {
              defaultValue: 'Log set',
            })}
            className={`${stacked ? 'w-full' : 'flex-1'} min-h-11 items-center justify-center rounded-full bg-accent-fill active:opacity-80`}
            style={logLocked ? { opacity: LOG_LOCKED_OPACITY } : undefined}
          >
            <Text className="text-lg font-bold text-white">
              {t('activeWorkout.focus.hero.logSet', {
                defaultValue: 'Log set',
              })}
            </Text>
          </Pressable>
        </View>
        <FocusSetRestRow
          setId={setId}
          onOpenRest={onPressRest ? () => onPressRest(entryId) : undefined}
          onDelete={onDeleteSet ? () => onDeleteSet(setId) : undefined}
          setNumber={setNumber}
        />
        {wheels.open && (
          <FocusSetWheelSheet
            title={t('activeWorkout.focus.hero.label', {
              defaultValue: 'Set {{setNumber}} of {{total}}',
              setNumber: displayNumber,
              total: setCount,
            })}
            weight={
              showWeight ? { ...weight.wheel, label: unitLabel } : undefined
            }
            unit={
              onSwitchUnit != null
                ? {
                    value: weightUnit,
                    onSwitch: () => onSwitchUnit('weight'),
                  }
                : undefined
            }
            reps={{
              ...reps.wheel,
              label: t('activeWorkout.setRow.reps', { defaultValue: 'Reps' }),
            }}
            effort={
              isEffortColumn
                ? { ...effortInput.wheel, label: effortLabel }
                : undefined
            }
            onLog={handleComplete}
            logDisabled={logLocked}
            onType={wheels.onType}
            onClose={wheels.onClose}
          />
        )}
      </View>
    );
  }

  const letterColor =
    letter === 'W'
      ? warmupColor
      : letter === 'F'
        ? dangerColor
        : letter === 'D'
          ? dropColor
          : textSecondary;
  const setIndicator = (
    <Text
      className="text-[15px] font-bold"
      style={{ color: letterColor, fontVariant: ['tabular-nums'] }}
    >
      {letter ?? displayNumber}
      {sideLetter}
    </Text>
  );

  const prevText =
    previousSet != null
      ? formatRecentSessionSet(previousSet, weightUnit, t, modality)
      : '-';

  const rowElement = (
    <Pressable
      testID="focus-set-row"
      onLongPress={longPress}
      accessibilityLabel={
        onDeleteSet && !onToggleSetDetail
          ? t('activeWorkout.setRow.delete', {
              defaultValue: 'Delete set {{setNumber}}',
              setNumber,
            })
          : undefined
      }
      className={
        stacked
          ? 'gap-1 border-b border-border-subtle py-2'
          : 'flex-row items-center gap-1'
      }
    >
      {stacked && (
        <HeroLabel>{t('workout.set', { defaultValue: 'Set' })}</HeroLabel>
      )}
      <View
        ref={setNumberRef}
        collapsable={false}
        style={stacked ? undefined : { width: SET_COLUMN_WIDTH }}
      >
        {onPressSetType ? (
          <Pressable
            onPress={openSetTypeMenu}
            accessibilityRole="button"
            accessibilityLabel={t('activeWorkout.setRow.changeType', {
              defaultValue: 'Change type for set {{setNumber}}',
              setNumber,
            })}
            hitSlop={{ top: 5, bottom: 5 }}
            className="min-h-[34px] items-center justify-center"
          >
            {setIndicator}
          </Pressable>
        ) : (
          <View className="min-h-[34px] items-center justify-center">
            {setIndicator}
          </View>
        )}
      </View>
      {stacked && previousSet !== undefined && (
        <HeroLabel>{t('workout.prev', { defaultValue: 'Prev' })}</HeroLabel>
      )}
      {previousSet !== undefined && (
        <Pressable
          onPress={handleFillFromPrevious}
          onLongPress={longPress}
          disabled={!canFillFromPrevious}
          accessibilityRole={canFillFromPrevious ? 'button' : undefined}
          accessibilityLabel={
            canFillFromPrevious
              ? t('activeWorkout.setRow.fillFromPrevious', {
                  defaultValue: 'Fill set {{setNumber}} from previous',
                  setNumber,
                })
              : undefined
          }
          hitSlop={{ top: 5, bottom: 5 }}
          className="min-h-[34px] items-center justify-center rounded-[12px] border border-dashed border-border-strong"
          style={stacked ? undefined : { flex: PREV_FLEX }}
        >
          <Text
            className="text-center font-semibold text-text-secondary"
            style={{
              fontVariant: ['tabular-nums'],
              fontSize: prevFontSize(prevText),
            }}
          >
            {prevText}
          </Text>
        </Pressable>
      )}
      <View
        testID="focus-set-values"
        className={stacked ? 'gap-1' : 'flex-row gap-1'}
        style={stacked ? undefined : { flex: 198 }}
      >
        {showWeight && (
          <View style={stacked ? undefined : { flex: 82 }}>
            {stacked && <HeroLabel>{unitLabel}</HeroLabel>}
            <TableCellInput
              {...weight.inputProps}
              inputRef={weightInputRef}
              onFocus={() => onActivateSet(renderKey, 'weight')}
              keyboardType={weightKeyboard}
              accessibilityLabel={weightLabels.input}
            />
          </View>
        )}
        <View style={stacked ? undefined : { flex: showWeight ? 68 : 150 }}>
          {stacked && (
            <HeroLabel>
              {t('activeWorkout.setRow.reps', { defaultValue: 'Reps' })}
            </HeroLabel>
          )}
          <TableCellInput
            {...reps.inputProps}
            inputRef={repsInputRef}
            onFocus={() => onActivateSet(renderKey, 'reps')}
            keyboardType="number-pad"
            accessibilityLabel={repsLabels.input}
          />
        </View>
        <View style={stacked ? undefined : { flex: 48 }}>
          {stacked && <HeroLabel>{stackedMetricLabel}</HeroLabel>}
          {!isEffortColumn ? (
            <View className="min-h-[34px] items-center justify-center rounded-[12px] bg-raised">
              <Text
                className="text-center text-[15px] text-text-secondary"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {weightMetricText(
                  metricColumn,
                  set,
                  modality,
                  bodyWeightKg,
                  weightUnit,
                  loadConvention,
                  bodyweightPercentage
                )}
              </Text>
            </View>
          ) : (
            <TableCellInput
              {...effortInput.inputProps}
              placeholder=""
              inputRef={effortInputRef}
              onFocus={() => onActivateRpe(renderKey)}
              keyboardType="decimal-pad"
              accessibilityLabel={effortInputLabel}
              textColor={effortColor}
            />
          )}
        </View>
      </View>
      <Pressable
        onPress={isDone ? () => onUncomplete(setId) : handleComplete}
        disabled={logLocked && !isDone ? true : undefined}
        accessibilityRole="checkbox"
        accessibilityState={
          logLocked && !isDone
            ? { checked: isDone, disabled: true }
            : { checked: isDone }
        }
        accessibilityLabel={checkLabel}
        hitSlop={5}
        className={`h-[34px] w-[34px] items-center justify-center rounded-[12px] active:opacity-70 ${
          isDone ? '' : 'bg-raised'
        }`}
        style={{
          ...(isDone ? { backgroundColor: accentPrimary } : null),
          ...(logLocked && !isDone ? { opacity: LOG_LOCKED_OPACITY } : null),
        }}
      >
        <Icon
          name="checkmark"
          size={17}
          color={isDone ? '#ffffff' : textSecondary}
          weight="bold"
        />
      </Pressable>
    </Pressable>
  );
  // A horizontal swipe on a row reveals Delete (the row's own pan outranks the
  // exercise pager's, so it never turns the page).
  if (onDeleteSet == null) return rowElement;
  return (
    <ReanimatedSwipeable
      renderRightActions={(progress) => (
        <SwipeRevealedDelete progress={progress}>
          <SetSwipeDeleteAction
            onPress={() => onDeleteSet(setId)}
            height={34}
            accessibilityLabel={t('activeWorkout.setRow.delete', {
              defaultValue: 'Delete set {{setNumber}}',
              setNumber,
            })}
          />
        </SwipeRevealedDelete>
      )}
      overshootRight={false}
      rightThreshold={40}
    >
      {rowElement}
    </ReanimatedSwipeable>
  );
});

/**
 * Focus view set editor: one row per set with weight and reps steppers, an
 * effort cell and a completion circle. Modalities without a weight/reps pair
 * (timed, distance, loaded holds and carries) keep the list's set row.
 */
function ActiveWorkoutFocusSets({
  exercise,
  completedSetIds,
  activeSetId,
  setRenderKeys,
  metricColumn,
  weightUnit,
  distanceUnit: workoutDistanceUnit,
  onSwitchUnit,
  unitSwitched,
  assumedSetValues,
  previousSets,
  onCompleteSet,
  onUncomplete,
  onCommitField,
  onAddSet,
  onActivateRpe,
  onDeleteSet,
  onPressRest,
  onPressMetricHeader,
  onPressSetType,
  onToggleSetDetail,
  expandedSetKey = null,
  holdSetId = null,
  holdCard,
  holdReadyCard,
  focusedSetKey,
  focusedField,
  onActivateSet,
  onRegisterAccessoryHandle,
}: Props) {
  const { stackSets: stacked, onLayout: measureSets } = useWorkoutTableWidth(
    previousSets != null
  );
  const scrollTargets = useContext(FocusScrollTargetContext);
  const { t } = useTranslation();
  const [accentPrimary, textPrimary] = useCSSVariable([
    '--color-accent-primary',
    '--color-text-primary',
  ]) as [string, string];
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  // The exercise's own distance unit (#4307) wins over the workout's switch.
  const ownUnit = ownDistanceUnit(exercise.exercise_snapshot);
  const distanceUnit = ownUnit ?? workoutDistanceUnit;
  const stepperRows =
    !isDurationModality(modality) &&
    !isWeightDurationModality(modality) &&
    !isWeightDistanceModality(modality);
  const workingSetNumbers = useMemo(
    () => buildWorkingSetNumbers(exercise.sets),
    [exercise.sets]
  );
  // The list's set rows report set ids; the screen keys focus by render key.
  const activateSetById = useCallback(
    (id: string, field: Exclude<SetInputField, 'rpe'>) =>
      onActivateSet(setRenderKeys[id] ?? id, field),
    [onActivateSet, setRenderKeys]
  );
  const activateRpeById = useCallback(
    (id: string) => onActivateRpe(setRenderKeys[id] ?? id),
    [onActivateRpe, setRenderKeys]
  );
  // Same clamp as the list card: weight-derived columns mean nothing for
  // reps-only tables, so they show RPE there (never written back).
  const clampedToRpe = isMetricClampedToRpe(modality);
  const effectiveColumn = effectiveMetricColumn(metricColumn, modality);
  // The +/- step is the lifter's own warm-up rounding for this equipment
  // (dumbbell step for dumbbells, plate step for everything else).
  const warmupMethod = useAppPreferencesStore((s) => s.warmupMethod);
  const warmupPlateRounding = useAppPreferencesStore(
    (s) => s.warmupPlateRounding
  );
  const warmupDumbbellRounding = useAppPreferencesStore(
    (s) => s.warmupDumbbellRounding
  );
  const weightStep =
    resolveWarmupOptions(
      { warmupMethod, warmupPlateRounding, warmupDumbbellRounding },
      weightUnit,
      exercise.exercise_snapshot?.equipment
    ).increment ?? DEFAULT_WARMUP_PLATE_ROUNDING[weightUnit];
  // On a machine with a weight stack (#3990), +/- moves one position along it.
  const machineStack = useActiveWorkoutStore(
    (s) => s.exerciseConfigs[String(exercise.id)]?.machine?.weight_stack
  );
  const weightStepFrom = useMemo(
    () => machineStackStepper(machineStack, weightUnit),
    [machineStack, weightUnit]
  );
  const bodyweightExercise = isBodyweightModality(modality);
  const bodyWeightKg = useBodyWeightKg(undefined, bodyweightExercise);
  const activeSetIndex = exercise.sets.findIndex(
    (set) => String(set.id) === activeSetId
  );
  // The card opens on this exercise's current set: the cursor's when it is
  // here, else the first set still to do, so every exercise (and its first
  // set, before anything is logged) gets the big steppers, not just the one
  // the cursor sits in.
  const firstToDo = exercise.sets.find(
    (set) => !completedSetIds[String(set.id)]
  );
  const currentSetId =
    activeSetIndex >= 0
      ? activeSetId
      : firstToDo != null
        ? String(firstToDo.id)
        : null;
  // Only a set nothing is logged on goes in one tap; the held one stays.
  const lastSet = exercise.sets.at(-1);
  const canRemoveLast =
    lastSet != null &&
    exercise.sets.length > 1 &&
    holdCard == null &&
    completedSetIds[String(lastSet.id)] == null;
  const effortHeader = (() => {
    switch (effectiveColumn) {
      case 'rir':
        return t('workout.metricRir', { defaultValue: 'RIR' });
      case 'volume':
        return t('workout.metricVolumeShort', { defaultValue: 'Vol' });
      case 'e1rm':
        return t('workout.metricE1rmShort', { defaultValue: '1RM' });
      case 'tenrm':
        return t('workout.metricTenrmShort', { defaultValue: '10RM' });
      default:
        return t('workout.metricRpe', { defaultValue: 'RPE' });
    }
  })();
  const metricAnchorRef = useRef<ViewInstance>(null);
  const openMetricMenu = () =>
    measureAnchoredMenuTrigger(metricAnchorRef.current, (anchor) =>
      onPressMetricHeader(anchor, clampedToRpe)
    );
  const metricTrigger = (
    <View
      ref={metricAnchorRef}
      collapsable={false}
      className={stacked || stepperRows ? 'items-center' : 'w-14 items-center'}
      style={!stacked && stepperRows ? { flex: 48 } : undefined}
    >
      <Pressable
        onPress={openMetricMenu}
        hitSlop={{ left: 4, right: 4, top: 10, bottom: 10 }}
        accessibilityRole="button"
        accessibilityLabel={t('activeWorkout.exercise.changeMetric', {
          defaultValue: 'Change metric column',
        })}
        className="min-h-6 flex-row items-center justify-center gap-0.5"
      >
        <Text
          className="text-xs font-bold uppercase"
          style={{ color: accentPrimary }}
        >
          {effortHeader}
        </Text>
        <Icon name="chevron-down" size={10} color={accentPrimary} />
      </Pressable>
    </View>
  );
  // Long translations get a short stand-in ("Wiederholungen" is "Reps", as
  // lifters say), since a heading must not wrap or push the columns about.
  const setText = t('workout.set', { defaultValue: 'Set' });
  const setHeader = (
    className?: string,
    style?: StyleProp<TextStyle>
  ): React.ReactElement => (
    <ColumnHeader label={setText} className={className} style={style}>
      {setText.length > SET_HEADER_MAX ? '#' : setText}
    </ColumnHeader>
  );
  const repsText = t('activeWorkout.setRow.reps', { defaultValue: 'Reps' });

  // A cardio exercise with one set logs duration and distance in the form the
  // list card shows, in place of a set table.
  if (
    rendersCardioEffortForm(exercise.exercise_snapshot, exercise.sets.length)
  ) {
    const cardioSet = exercise.sets[0] ?? null;
    const cardioSetId = cardioSet != null ? String(cardioSet.id) : null;
    const cardioElement = (
      <View className="rounded-2xl bg-transparent p-2">
        <CardioEffortForm
          set={cardioSet}
          exerciseName={
            exercise.exercise_snapshot?.name ??
            t('workout.exercise', { defaultValue: 'Exercise' })
          }
          mode="live"
          distanceUnit={distanceUnit}
          onSwitchUnit={ownUnit != null ? undefined : onSwitchUnit}
          unitSwitched={unitSwitched?.distance}
          assumed={assumedSetValues?.[0] ?? null}
          state={
            cardioSetId == null
              ? 'upcoming'
              : completedSetIds[cardioSetId]
                ? 'done'
                : cardioSetId === currentSetId
                  ? 'current'
                  : 'upcoming'
          }
          renderKey={
            cardioSetId != null
              ? (setRenderKeys[cardioSetId] ?? cardioSetId)
              : undefined
          }
          onCommitField={onCommitField}
          onComplete={onCompleteSet}
          onUncomplete={onUncomplete}
          onActivateSet={activateSetById}
          onRegisterAccessoryHandle={onRegisterAccessoryHandle}
        />
        {cardioSet != null && (
          <CardioSetTargets
            set={cardioSet}
            mode="live"
            distanceUnit={distanceUnit}
            accountDistanceUnit={workoutDistanceUnit}
            exerciseName={
              exercise.exercise_snapshot?.name ??
              t('workout.exercise', { defaultValue: 'Exercise' })
            }
            onCommitField={onCommitField}
          />
        )}
      </View>
    );
    // A horizontal swipe reveals Delete, like the strength rows; the only set
    // going removes the exercise (the screen confirms).
    if (cardioSetId == null || onDeleteSet == null) return cardioElement;
    return (
      <ReanimatedSwipeable
        renderRightActions={(progress) => (
          <SwipeRevealedDelete progress={progress}>
            {/* The swipe's action area only wraps the pill, so it sits at the
                top of the row; drop it onto the cells under the labels. */}
            <View
              testID="cardio-swipe-delete-slot"
              style={{ marginTop: CARDIO_DELETE_TOP_OFFSET }}
            >
              <SetSwipeDeleteAction
                onPress={() => onDeleteSet(cardioSetId)}
                height={34}
                accessibilityLabel={t('activeWorkout.setRow.delete', {
                  defaultValue: 'Delete set {{setNumber}}',
                  setNumber: cardioSet?.set_number ?? 1,
                })}
              />
            </View>
          </SwipeRevealedDelete>
        )}
        overshootRight={false}
        rightThreshold={40}
      >
        {cardioElement}
      </ReanimatedSwipeable>
    );
  }

  return (
    <View testID="focus-set-table" onLayout={measureSets} className="gap-1.5">
      {stacked && (stepperRows || exercise.sets.length > 0) && (
        <View
          ref={scrollTargets?.header}
          collapsable={false}
          className="flex-row flex-wrap items-center justify-center gap-3"
        >
          {onSwitchUnit &&
            !isDurationModality(modality) &&
            modality !== 'reps_only' && (
              <UnitChip
                kind="weight"
                weightUnit={weightUnit}
                distanceUnit={workoutDistanceUnit}
                carry={isWeightDistanceModality(modality)}
                switched={unitSwitched?.weight ?? false}
                onPress={() => onSwitchUnit('weight')}
              />
            )}
          {onSwitchUnit &&
            (isWeightDistanceModality(modality) ||
              (modality === 'duration_distance' && ownUnit == null)) && (
              <UnitChip
                kind="distance"
                weightUnit={weightUnit}
                distanceUnit={workoutDistanceUnit}
                carry={isWeightDistanceModality(modality)}
                switched={unitSwitched?.distance ?? false}
                onPress={() => onSwitchUnit('distance')}
              />
            )}
          {metricTrigger}
        </View>
      )}
      {!stacked && stepperRows && (
        <View
          ref={scrollTargets?.header}
          collapsable={false}
          className="-mb-1.5 flex-row items-center gap-1"
        >
          {setHeader(undefined, { width: SET_COLUMN_WIDTH })}
          {previousSets != null && (
            <ColumnHeader style={{ flex: PREV_FLEX }}>
              {t('workout.prev', { defaultValue: 'Prev' })}
            </ColumnHeader>
          )}
          <View className="flex-row items-center gap-1" style={{ flex: 198 }}>
            {modality !== 'reps_only' &&
              (onSwitchUnit ? (
                <UnitChip
                  kind="weight"
                  weightUnit={weightUnit}
                  distanceUnit={workoutDistanceUnit}
                  switched={unitSwitched?.weight ?? false}
                  onPress={() => onSwitchUnit('weight')}
                  style={{ flex: 82 }}
                />
              ) : (
                <ColumnHeader style={{ flex: 82 }}>
                  {weightUnit === 'kg'
                    ? t('workout.kg', { defaultValue: 'kg' })
                    : t('workout.lbs', { defaultValue: 'lb' })}
                </ColumnHeader>
              ))}
            <ColumnHeader
              label={repsText}
              style={{ flex: modality !== 'reps_only' ? 68 : 150 }}
            >
              {repsText.length > REPS_HEADER_MAX
                ? t('activeWorkout.focus.sets.repsShort', {
                    defaultValue: 'Reps',
                  })
                : repsText}
            </ColumnHeader>
            {metricTrigger}
          </View>
          <View className="w-[34px]" />
        </View>
      )}
      {!stacked && !stepperRows && exercise.sets.length > 0 && (
        // Same columns as the list card's header for these tables.
        <View
          ref={scrollTargets?.header}
          collapsable={false}
          className="-mb-2 flex-row items-center px-1"
        >
          {setHeader(isDurationModality(modality) ? 'flex-1' : 'w-9')}
          {previousSets != null && (
            <ColumnHeader
              className={
                isDurationModality(modality) ? 'flex-1' : 'flex-1 max-w-20'
              }
            >
              {t('workout.prev', { defaultValue: 'Prev' })}
            </ColumnHeader>
          )}
          {isDurationModality(modality) ? (
            <>
              <ColumnHeader className="flex-1">
                {t('workout.sec', { defaultValue: 'Sec' })}
              </ColumnHeader>
              {modality === 'duration_distance' &&
                (onSwitchUnit && ownUnit == null ? (
                  <UnitChip
                    kind="distance"
                    weightUnit={weightUnit}
                    distanceUnit={workoutDistanceUnit}
                    switched={unitSwitched?.distance ?? false}
                    onPress={() => onSwitchUnit('distance')}
                    className="flex-1"
                  />
                ) : (
                  <ColumnHeader className="flex-1">
                    {setDistanceUnitLabel(distanceUnit, modality)}
                  </ColumnHeader>
                ))}
            </>
          ) : (
            <>
              {onSwitchUnit ? (
                <UnitChip
                  kind="weight"
                  weightUnit={weightUnit}
                  distanceUnit={workoutDistanceUnit}
                  carry={isWeightDistanceModality(modality)}
                  switched={unitSwitched?.weight ?? false}
                  onPress={() => onSwitchUnit('weight')}
                  className="w-16"
                />
              ) : (
                <ColumnHeader className="w-16">
                  {weightUnit === 'kg'
                    ? t('workout.kg', { defaultValue: 'kg' })
                    : t('workout.lbs', { defaultValue: 'lb' })}
                </ColumnHeader>
              )}
              {isWeightDurationModality(modality) ? (
                <ColumnHeader className="flex-1">
                  {t('workout.sec', { defaultValue: 'Sec' })}
                </ColumnHeader>
              ) : onSwitchUnit ? (
                <UnitChip
                  kind="distance"
                  weightUnit={weightUnit}
                  distanceUnit={workoutDistanceUnit}
                  carry={isWeightDistanceModality(modality)}
                  switched={unitSwitched?.distance ?? false}
                  onPress={() => onSwitchUnit('distance')}
                  className="flex-1"
                />
              ) : (
                <ColumnHeader className="flex-1">
                  {setDistanceUnitLabel(distanceUnit, modality)}
                </ColumnHeader>
              )}
            </>
          )}
          {metricTrigger}
          <View className="w-10" />
        </View>
      )}
      {exercise.sets.map((set, index) => {
        const setId = String(set.id);
        const renderKey = setRenderKeys[setId] ?? setId;
        const nextSet = exercise.sets[index + 1];
        const nextSetId = nextSet != null ? String(nextSet.id) : null;
        const isFocused = focusedSetKey === renderKey;
        const state = completedSetIds[setId]
          ? 'done'
          : setId === currentSetId
            ? 'current'
            : 'upcoming';
        // During a rest only the current set and the ones after it wait; an
        // earlier set that is open again can be re-marked.
        const reLogAllowed = activeSetIndex >= 0 && index < activeSetIndex;
        const assumed = assumedSetValues?.[index] ?? null;
        // null shows a dash for a set with no counterpart; undefined (no
        // `previousSets`) hides the column.
        const previousSet =
          previousSets != null ? (previousSets[index] ?? null) : undefined;
        const row = stepperRows ? (
          <FocusSetRow
            stackedMetricLabel={stacked ? effortHeader : undefined}
            key={renderKey}
            set={set}
            displayNumber={workingSetNumbers[index]}
            renderKey={renderKey}
            modality={modality}
            assumed={assumed}
            previousSet={previousSet}
            state={state}
            reLogAllowed={reLogAllowed}
            metricColumn={effectiveColumn}
            weightUnit={weightUnit}
            onSwitchUnit={onSwitchUnit}
            weightStep={weightStep}
            weightStepFrom={weightStepFrom}
            bodyWeightKg={bodyWeightKg}
            loadConvention={exercise.exercise_snapshot?.load_convention}
            bodyweightPercentage={
              exercise.exercise_snapshot?.bodyweight_percentage
            }
            onPressSetType={onPressSetType}
            onToggleSetDetail={onToggleSetDetail}
            onCompleteSet={onCompleteSet}
            onUncomplete={onUncomplete}
            onCommitField={onCommitField}
            onActivateRpe={onActivateRpe}
            onDeleteSet={onDeleteSet}
            onPressRest={onPressRest}
            isFocused={isFocused}
            activeField={focusedField}
            nextSetKey={
              nextSetId != null ? (setRenderKeys[nextSetId] ?? nextSetId) : null
            }
            entryId={exercise.id}
            setCount={exercise.sets.length}
            onActivateSet={onActivateSet}
            onAddSet={onAddSet}
            onRegisterAccessoryHandle={onRegisterAccessoryHandle}
          />
        ) : (
          <ActiveWorkoutSetRow
            stackedMetricLabel={stacked ? effortHeader : undefined}
            key={renderKey}
            set={set}
            modality={modality}
            distanceUnit={distanceUnit}
            renderKey={renderKey}
            displayNumber={workingSetNumbers[index]}
            state={state}
            reLogAllowed={reLogAllowed}
            metricColumn={metricColumn === 'rir' ? 'rir' : 'rpe'}
            weightUnit={weightUnit}
            assumed={assumed}
            previousSet={previousSet}
            onComplete={onCompleteSet}
            onUncomplete={onUncomplete}
            onCommitField={onCommitField}
            onDelete={onDeleteSet}
            focusLook
            onPressSetType={onPressSetType}
            onLongPress={
              onToggleSetDetail
                ? (id) => onToggleSetDetail(setRenderKeys[id] ?? id)
                : undefined
            }
            activeField={isFocused ? focusedField : undefined}
            isFocused={isFocused}
            nextSetId={nextSetId}
            entryId={exercise.id}
            onAddSet={onAddSet}
            onActivateSet={activateSetById}
            onActivateRpe={activateRpeById}
            onRegisterAccessoryHandle={onRegisterAccessoryHandle}
          />
        );
        return (
          <React.Fragment key={renderKey}>
            {holdSetId === setId ? (holdCard ?? holdReadyCard ?? row) : row}
            {/* The stepper card carries its own. */}
            {!stepperRows && setId === currentSetId && (
              <FocusSetRestRow
                setId={setId}
                onOpenRest={
                  onPressRest ? () => onPressRest(exercise.id) : undefined
                }
                onDelete={
                  onDeleteSet && holdCard == null
                    ? () => onDeleteSet(setId)
                    : undefined
                }
                setNumber={set.set_number}
              />
            )}
            {modality === 'duration_distance' && (
              <CardioSetTargets
                set={set}
                mode="live"
                distanceUnit={distanceUnit}
                accountDistanceUnit={workoutDistanceUnit}
                exerciseName={
                  exercise.exercise_snapshot?.name ??
                  t('workout.exercise', { defaultValue: 'Exercise' })
                }
                setNumber={index + 1}
              />
            )}
            {expandedSetKey === renderKey && (
              <ActiveWorkoutSetDetail
                set={set}
                onCommitField={onCommitField}
                onDelete={onDeleteSet}
              />
            )}
          </React.Fragment>
        );
      })}
      <View className="mt-1 flex-row gap-2">
        <Pressable
          onPress={() => onAddSet(exercise.id)}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.exercise.addSet', {
            defaultValue: 'Add set to {{name}}',
            name:
              exercise.exercise_snapshot?.name ??
              t('workout.exercise', { defaultValue: 'Exercise' }),
          })}
          className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-full bg-raised active:opacity-70"
        >
          <Icon name="add" size={18} color={textPrimary} weight="bold" />
          <Text className="text-base font-bold text-text-primary">
            {t('activeWorkout.exercise.addSetLabel', {
              defaultValue: 'Add set',
            })}
          </Text>
        </Pressable>
        {onDeleteSet != null && lastSet != null && (
          <Pressable
            testID="focus-remove-last-set"
            onPress={() => onDeleteSet(String(lastSet.id))}
            disabled={!canRemoveLast}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canRemoveLast }}
            accessibilityLabel={t('activeWorkout.focus.sets.removeLast', {
              defaultValue: 'Remove the last set',
            })}
            className={`h-12 w-12 items-center justify-center rounded-full bg-raised active:opacity-70 ${canRemoveLast ? '' : 'opacity-40'}`}
          >
            <Icon name="remove" size={18} color={textPrimary} weight="bold" />
          </Pressable>
        )}
      </View>
      {/* Below the table so the current-set card stays near the top. */}
      {bodyweightExercise && (
        <BodyweightBanner bodyWeightKg={bodyWeightKg} weightUnit={weightUnit} />
      )}
    </View>
  );
}

export default React.memo(ActiveWorkoutFocusSets);
