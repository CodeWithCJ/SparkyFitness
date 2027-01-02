import { LOG_LOCKED_OPACITY, useFocusLogLocked } from './focusLogLock';
import { useLiveExerciseUnits } from '../hooks/useExerciseDisplayUnit';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Keyboard,
  Platform,
  Pressable,
  Text,
  View,
  type TextInputInstance,
} from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useCSSVariable } from 'uniwind';
import type { PresetSessionResponse } from '@workspace/shared';
import FocusHoldPanel from './FocusHoldPanel';
import GymFitNotice from './GymFitNotice';
import {
  HeroLabel,
  HeroStepper,
  TableCellInput,
  useStepperField,
} from './FocusSetCells';
import {
  RPE_TONE_VARS,
  formatRpe,
  parseRirInput,
  parseRpeInput,
} from './ActiveWorkoutSetRow';
import FocusHoldReadyCard from './FocusHoldReadyCard';
import FocusSetRestRow from './FocusSetRestRow';
import { SetSwipeDeleteAction, SwipeRevealedDelete } from './SetRowChrome';
import FocusRecentSessions from './FocusRecentSessions';
import FocusSetWheelSheet, { useSetWheels } from './FocusSetWheelSheet';
import Icon from './Icon';
import SafeImage from './SafeImage';
import { useExerciseStats } from '../hooks/useExerciseStats';
import type { GetImageSource } from '../hooks/useExerciseImageSource';
import { timedTargetForSet, type FocusHold } from '../hooks/useFocusHold';
import { useLiveAssumedSetValues } from '../hooks/useLiveExerciseCoaching';
import type {
  ActiveSetPatch,
  CompletedSetMap,
} from '../stores/activeWorkoutStore';
import type {
  ActivateSetOptions,
  SetInputField,
  SetRowAccessoryHandle,
} from './SetRowChrome';
import { WorkoutKeypadContext } from './WorkoutKeypad';
import { focusWithAndroidImeRetry } from '../utils/keyboardFocus';
import {
  DEFAULT_WARMUP_PLATE_ROUNDING,
  isBodyweightModality,
} from '@workspace/shared';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import {
  useAppPreferencesStore,
  type ActiveWorkoutMetricColumn,
} from '../stores/appPreferencesStore';
import { withAlpha } from '../utils/colors';
import { resolveWarmupOptions } from '../utils/warmupSettings';
import {
  HOLD_STEP_SEC,
  EFFORT_WHEEL_RANGE,
  HOLD_WHEEL_RANGE,
  REPS_WHEEL_RANGE,
  weightWheelRange,
  formatFocusWeight,
  formatWeightInput,
  formatSetInput,
  machineStackStepper,
} from '../utils/focusView';
import {
  parseDecimalInput,
  parseSignedDecimalInput,
} from '../utils/numericInput';
import { storedWeightInUnit, weightToKg } from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization';
import {
  alignPreviousSets,
  effectiveMetricColumn,
  getRpeTone,
  CATEGORY_ICON_MAP,
  effectiveSetDurationSec,
  formatDurationSeconds,
  isWeightDurationModality,
  quantizeSetWeightKg,
  rendersCardioEffortForm,
  resolveSnapshotModality,
  stepRpe,
} from '../utils/workoutSession';

type FocusExercise = PresetSessionResponse['exercises'][number];
type FocusSet = FocusExercise['sets'][number];

/** Modalities the round card's weight and reps steppers can edit. */
export function supersetPageSupports(exercise: FocusExercise): boolean {
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  return (
    modality === 'weight_reps' ||
    modality === 'reps_only' ||
    modality === 'bodyweight_reps'
  );
}

/** A timed hold (plank): its round card carries the hold timer, not steppers. */
export function isTimedHoldMember(exercise: FocusExercise): boolean {
  const snapshot = exercise.exercise_snapshot;
  const modality = resolveSnapshotModality(snapshot);
  return (
    (modality === 'duration' || isWeightDurationModality(modality)) &&
    !rendersCardioEffortForm(snapshot, exercise.sets.length)
  );
}

/** Members a superset's one page can run: weight and reps sets, or timed holds. */
export function supersetRunSupports(exercise: FocusExercise): boolean {
  return supersetPageSupports(exercise) || isTimedHoldMember(exercise);
}

/** Whether the exercise's sets carry a weight to edit. */
function carriesWeight(exercise: FocusExercise): boolean {
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  return modality !== 'reps_only' && modality !== 'duration';
}

export interface SupersetStep {
  /** The member's position in the run, 0 for A1. */
  memberIndex: number;
  /** 0-based round. */
  round: number;
  exercise: FocusExercise;
  set: FocusSet;
}

/** The run's sets in the order they are done: round by round, A1 then A2. */
export function buildSupersetSteps(members: FocusExercise[]): SupersetStep[] {
  const rounds = Math.max(0, ...members.map((m) => m.sets.length));
  const steps: SupersetStep[] = [];
  for (let round = 0; round < rounds; round++) {
    members.forEach((exercise, memberIndex) => {
      const set = exercise.sets[round];
      if (set != null) steps.push({ memberIndex, round, exercise, set });
    });
  }
  return steps;
}

/** The set the lifter is on: the cursor's when it is in the run, else the first not done. */
export function currentSupersetStep(
  steps: SupersetStep[],
  activeSetId: string | null,
  completedSetIds: CompletedSetMap
): SupersetStep | null {
  return (
    steps.find((s) => String(s.set.id) === activeSetId) ??
    steps.find((s) => !completedSetIds[String(s.set.id)]) ??
    null
  );
}

/** A member's values for the card and rows: last time's sets and the assumed (grey) values. */
function useMemberValues(
  exercise: FocusExercise,
  sessionId: string | null,
  verifiedSourcePresetId: number | undefined,
  weightUnit: 'kg' | 'lbs'
) {
  const { data: stats } = useExerciseStats(
    exercise.exercise_id,
    sessionId ?? undefined,
    verifiedSourcePresetId
  );
  const previousSessionSets = (stats?.recentSessions ?? [])[0]?.sets;
  const previousSets = useMemo(
    () => alignPreviousSets(exercise.sets, previousSessionSets),
    [exercise.sets, previousSessionSets]
  );
  const assumed = useLiveAssumedSetValues(
    exercise,
    previousSessionSets,
    weightUnit,
    true
  );
  return { previousSets, assumed };
}

/** Reports a field taking the keyboard, keyed by the set's stable render key. */
type ActivateSet = (
  setKey: string,
  field: Exclude<SetInputField, 'rpe'>,
  options?: ActivateSetOptions
) => void;

/** The set's stable identity: its render key, which survives a temp-to-server id swap. */
function stepKey(step: SupersetStep, setRenderKeys: Record<string, string>) {
  const setId = String(step.set.id);
  return setRenderKeys[setId] ?? setId;
}

type RegisterAccessoryHandle = (
  key: string,
  handle: SetRowAccessoryHandle | null
) => void;

/**
 * The effort (RPE or RIR) a weight and reps step's editor takes with the set,
 * or null when the metric column shows something else. A hold's effort is
 * asked after it, by the effort sheet.
 */
function effortFieldOf(
  exercise: FocusExercise,
  metricColumn: ActiveWorkoutMetricColumn
): 'rpe' | 'rir' | null {
  if (isTimedHoldMember(exercise)) return null;
  const column = effectiveMetricColumn(
    metricColumn,
    resolveSnapshotModality(exercise.exercise_snapshot)
  );
  return column === 'rpe' || column === 'rir' ? column : null;
}

/**
 * The inputs a step's editor shows, in the keyboard bar's Next order. The
 * round card of a hold leaves out the seconds, which its hold card edits.
 */
function editorFields(
  exercise: FocusExercise,
  omitDuration: boolean,
  metricColumn: ActiveWorkoutMetricColumn
): SetInputField[] {
  const fields: SetInputField[] = [];
  if (carriesWeight(exercise)) fields.push('weight');
  if (!isTimedHoldMember(exercise)) fields.push('reps');
  else if (!omitDuration) fields.push('duration');
  if (effortFieldOf(exercise, metricColumn) != null) fields.push('rpe');
  return fields;
}

function firstFieldOf(
  step: SupersetStep
): Exclude<SetInputField, 'rpe'> | null {
  if (carriesWeight(step.exercise)) return 'weight';
  return isTimedHoldMember(step.exercise) ? null : 'reps';
}

interface MemberProps {
  step: SupersetStep;
  /** The set's stable render key (see `stepKey`). */
  renderKey: string;
  onActivateSet: ActivateSet;
  /** The screen's focused set (render key) and field, for Next and Next Set. */
  focusedSetKey: string | null;
  focusedField: SetInputField;
  /** Lets the screen's keyboard bar (Next, Log, Next Set) act on the editor. */
  onRegisterAccessoryHandle: RegisterAccessoryHandle;
  /** Next Set: move the keyboard on to the set to do now. */
  onAdvance: () => void;
  /** The shared metric column; RPE or RIR puts an effort cell in the editor. */
  metricColumn: ActiveWorkoutMetricColumn;
  /** The effort cell taking the keyboard, by the set's render key. */
  onActivateRpe: (setKey: string) => void;
  badge: string;
  sessionId: string | null;
  verifiedSourcePresetId: number | undefined;
  /** The account's unit; each member's own switch wins over it (#4049). */
  weightUnit: 'kg' | 'lbs';
}

function formatLoad(
  weightKg: number | null,
  reps: number | null,
  weightUnit: 'kg' | 'lbs',
  showWeight: boolean
): string {
  const repsText = reps != null ? String(reps) : '–';
  if (!showWeight) return repsText;
  const weightText =
    weightKg != null
      ? formatFocusWeight(storedWeightInUnit(weightKg, weightUnit), weightUnit)
      : '–';
  return `${weightText} ${weightUnit} × ${repsText}`;
}

const SupersetStepRow = React.memo(function SupersetStepRow({
  step,
  renderKey,
  onActivateSet,
  focusedSetKey,
  focusedField,
  onRegisterAccessoryHandle,
  onAdvance,
  metricColumn,
  onActivateRpe,
  badge,
  badgeColor,
  done,
  expanded,
  onToggle,
  onCommitField,
  onDelete,
  sessionId,
  verifiedSourcePresetId,
  weightUnit: preferredWeightUnit,
}: MemberProps & {
  badgeColor: string;
  done: boolean;
  expanded: boolean;
  /** Called with the row's render key. */
  onToggle: (renderKey: string) => void;
  onCommitField: (setId: string, patch: ActiveSetPatch) => void;
  onDelete?: (setId: string) => void;
}) {
  const { t } = useTranslation();
  // The member's own unit when the lifter switched it (#4049).
  const { weightUnit } = useLiveExerciseUnits(
    String(step.exercise.id),
    preferredWeightUnit
  );
  const { assumed } = useMemberValues(
    step.exercise,
    sessionId,
    verifiedSourcePresetId,
    weightUnit
  );
  const index = step.exercise.sets.findIndex((s) => s.id === step.set.id);
  const showWeight = carriesWeight(step.exercise);
  const timed = isTimedHoldMember(step.exercise);
  const seconds = effectiveSetDurationSec(
    step.set,
    resolveSnapshotModality(step.exercise.exercise_snapshot)
  );
  const name =
    step.exercise.exercise_snapshot?.name ??
    t('workout.exercise', { defaultValue: 'Exercise' });
  // The effort logged with the set: the metric the column shows when the set
  // has it (a set can hold an older RPE next to a newer RIR), else the other.
  const rpeText =
    step.set.rpe != null
      ? `${t('activeWorkout.setRow.rpe', { defaultValue: 'RPE' })} ${formatRpe(step.set.rpe)}`
      : null;
  const rirText =
    step.set.rir != null
      ? `${t('activeWorkout.setRow.rir', { defaultValue: 'RIR' })} ${formatRpe(step.set.rir)}`
      : null;
  const effortText =
    effortFieldOf(step.exercise, metricColumn) === 'rir'
      ? (rirText ?? rpeText)
      : (rpeText ?? rirText);
  const content = (
    <View
      className="flex-row items-center gap-3 py-1.5"
      style={{ opacity: done && !expanded ? 0.5 : 1 }}
    >
      <Text
        className="w-4 text-center text-[15px] font-bold text-text-secondary"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {step.round + 1}
      </Text>
      <View
        className="h-7 min-w-[40px] items-center justify-center rounded-full px-2"
        style={{ backgroundColor: badgeColor }}
      >
        <Text className="text-[13px] font-extrabold text-black">{badge}</Text>
      </View>
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 text-[17px] font-bold text-text-primary"
      >
        {name}
      </Text>
      <Text
        className="text-[15px] text-text-secondary"
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {timed
          ? seconds != null
            ? formatDurationSeconds(seconds)
            : '–'
          : formatLoad(
              // A logged set shows what was saved; only a set still to do
              // shows the planned or last-time values.
              step.set.weight ??
                (done ? null : assumed?.[index]?.weight) ??
                null,
              step.set.reps ?? (done ? null : assumed?.[index]?.reps) ?? null,
              weightUnit,
              showWeight
            )}
        {effortText != null && ` · ${effortText}`}
      </Text>
      {done && <Icon name="checkmark" size={18} color={badgeColor} />}
    </View>
  );
  const row = (
    <View testID={`focus-superset-step-${step.set.id}`}>
      {done ? (
        <Pressable
          onPress={() => onToggle(renderKey)}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          className="active:opacity-70"
        >
          {content}
        </Pressable>
      ) : (
        content
      )}
      {done && expanded && (
        <View className="gap-2 pb-2">
          <StepEditor
            step={step}
            renderKey={renderKey}
            onActivateSet={onActivateSet}
            focusedSetKey={focusedSetKey}
            focusedField={focusedField}
            onRegisterAccessoryHandle={onRegisterAccessoryHandle}
            onAdvance={onAdvance}
            metricColumn={metricColumn}
            onActivateRpe={onActivateRpe}
            sessionId={sessionId}
            verifiedSourcePresetId={verifiedSourcePresetId}
            weightUnit={preferredWeightUnit}
            onCommitField={onCommitField}
          />
        </View>
      )}
    </View>
  );
  if (onDelete == null) return row;
  return (
    <ReanimatedSwipeable
      renderRightActions={(progress) => (
        <SwipeRevealedDelete progress={progress}>
          <SetSwipeDeleteAction
            onPress={() => onDelete(String(step.set.id))}
            height={40}
            accessibilityLabel={t('activeWorkout.setRow.delete', {
              defaultValue: 'Delete set {{setNumber}}',
              setNumber: step.round + 1,
            })}
          />
        </SwipeRevealedDelete>
      )}
      overshootRight={false}
      rightThreshold={40}
    >
      {row}
    </ReanimatedSwipeable>
  );
});

/**
 * The weight and reps steppers of one set, committing through `onCommitField`;
 * shared by the current round card and an expanded finished row.
 */
function StepEditor({
  step,
  renderKey,
  onActivateSet,
  focusedSetKey,
  focusedField,
  onRegisterAccessoryHandle,
  onAdvance,
  metricColumn,
  onActivateRpe,
  sessionId,
  verifiedSourcePresetId,
  weightUnit: preferredWeightUnit,
  onCommitField,
  omitDuration = false,
  holdTargetSec = null,
  holdSecondsInputRef,
  openWheelsRef,
  flushRef,
  onLog,
  footer,
}: Omit<MemberProps, 'badge'> & {
  onCommitField: (setId: string, patch: ActiveSetPatch) => void;
  /** Leave the seconds stepper out (the hold card edits the length). */
  omitDuration?: boolean;
  /** That card's length, which the wheels here show beside the weight. */
  holdTargetSec?: number | null;
  /** That card's seconds input, for Type instead. */
  holdSecondsInputRef?: React.RefObject<TextInputInstance | null>;
  /** Receives a function that opens the wheels here from that card's seconds. */
  openWheelsRef?: React.RefObject<(() => void) | null>;
  /** Receives a function that commits any typed drafts now (before Log set). */
  flushRef?: React.RefObject<(() => void) | null>;
  /** The keyboard bar's Log, after the drafts are committed; none on a logged set. */
  onLog?: () => void;
  /** Shown beside the effort cell (the round card's Log set button). */
  footer?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { exercise, set } = step;
  const { weightUnit, toggle: switchUnit } = useLiveExerciseUnits(
    String(exercise.id),
    preferredWeightUnit
  );
  // The +/- step is the lifter's own warm-up rounding for this equipment.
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
  const { assumed } = useMemberValues(
    exercise,
    sessionId,
    verifiedSourcePresetId,
    weightUnit
  );
  const setIndex = exercise.sets.findIndex((s) => s.id === set.id);
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  const showWeight = carriesWeight(exercise);
  const timed = isTimedHoldMember(exercise);
  // An assisted bodyweight set carries a negative weight.
  const bodyweight = isBodyweightModality(modality);
  const setId = String(set.id);
  const assumedWeightKg = assumed?.[setIndex]?.weight ?? null;
  const weight = useStepperField({
    keypadMode: bodyweight ? 'signed' : 'decimal',
    commitKey: weightUnit,
    value:
      set.weight != null ? storedWeightInUnit(set.weight, weightUnit) : null,
    assumed:
      assumedWeightKg != null
        ? storedWeightInUnit(assumedWeightKg, weightUnit)
        : null,
    step: weightStep,
    // A machine's stack holds added load only, never an assisted set's.
    stepFrom: bodyweight ? undefined : weightStepFrom,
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
  const reps = useStepperField({
    keypadMode: 'integer',
    value: set.reps ?? null,
    assumed: assumed?.[setIndex]?.reps ?? null,
    step: 1,
    min: 0,
    wheelRange: REPS_WHEEL_RANGE,
    format: String,
    parse: (text) => parseInt(text, 10),
    onCommit: (next) => onCommitField(setId, { reps: next }),
  });
  const seconds = useStepperField({
    value: omitDuration
      ? holdTargetSec
      : (effectiveSetDurationSec(set, modality) ?? null),
    // A hold with no length opens its wheel on the shortest one.
    assumed: omitDuration ? HOLD_STEP_SEC : null,
    step: HOLD_STEP_SEC,
    min: HOLD_STEP_SEC,
    wheelRange: HOLD_WHEEL_RANGE,
    format: String,
    parse: (text) => parseInt(text, 10),
    onCommit: (next) =>
      onCommitField(setId, {
        duration: next === null ? null : Math.max(HOLD_STEP_SEC, next),
      }),
  });
  const effortField = effortFieldOf(exercise, metricColumn);
  const effortValue = (effortField === 'rir' ? set.rir : set.rpe) ?? null;
  const effort = useStepperField({
    keypadMode: 'decimal',
    value: effortValue,
    assumed: null,
    step: 1,
    stepFrom: effortField === 'rpe' ? stepRpe : undefined,
    min: effortField === 'rir' ? 0 : 1,
    max: 10,
    wheelRange: EFFORT_WHEEL_RANGE[effortField ?? 'rpe'],
    wheelClears: true,
    format: formatSetInput,
    parse: (text) =>
      (effortField === 'rir' ? parseRirInput : parseRpeInput)(text) ?? NaN,
    commitKey: effortField ?? undefined,
    onCommit: (next) =>
      onCommitField(
        setId,
        effortField === 'rir' ? { rir: next } : { rpe: next }
      ),
  });
  const rpeTone = useCSSVariable(
    effortField === 'rpe' && effortValue != null
      ? RPE_TONE_VARS[getRpeTone(effortValue)]
      : '--color-text-primary'
  );
  // Log set and Start commit what was typed first: a tap on them keeps the
  // keyboard up, so the fields have not blurred yet.
  const flushDrafts = () => {
    if (showWeight) weight.flush();
    if (timed) seconds.flush();
    else reps.flush();
    if (effortField != null) effort.flush();
  };
  // The screen's keyboard bar acts on this editor through a handle that reads
  // the latest closures through a ref, so it registers once per render key.
  // Synced in an effect so no ref is written during render.
  const latestRef = useRef({
    flushDrafts,
    flushWeight: weight.flush,
    onLog,
    onAdvance,
  });
  useEffect(() => {
    latestRef.current = {
      flushDrafts,
      flushWeight: weight.flush,
      onLog,
      onAdvance,
    };
  });
  // Hands the page this editor's flush for Log set and Start, and takes it
  // back on unmount so a later Start never replays a gone editor's draft.
  useEffect(() => {
    if (flushRef == null) return;
    const flush = () => latestRef.current.flushDrafts();
    flushRef.current = flush;
    return () => {
      if (flushRef.current === flush) flushRef.current = null;
    };
  }, [flushRef]);
  const fields = editorFields(exercise, omitDuration, metricColumn);
  const activate = (field: Exclude<SetInputField, 'rpe'>) =>
    onActivateSet(renderKey, field, { fields });
  const weightInputRef = useRef<TextInputInstance>(null);
  const repsInputRef = useRef<TextInputInstance>(null);
  const secondsInputRef = useRef<TextInputInstance>(null);
  const effortInputRef = useRef<TextInputInstance>(null);
  const wheels = useSetWheels({
    weight: weightInputRef,
    reps: repsInputRef,
    seconds: holdSecondsInputRef ?? secondsInputRef,
    effort: effortInputRef,
  });
  const openWheels = wheels.onPressSeconds;
  useEffect(() => {
    if (openWheelsRef == null) return;
    openWheelsRef.current = openWheels ?? null;
    return () => {
      openWheelsRef.current = null;
    };
  }, [openWheelsRef, openWheels]);
  const logLocked = useFocusLogLocked();
  const inputRefFor = useCallback(
    (field: SetInputField) =>
      field === 'weight'
        ? weightInputRef
        : field === 'reps'
          ? repsInputRef
          : field === 'duration'
            ? secondsInputRef
            : field === 'rpe'
              ? effortInputRef
              : null,
    []
  );
  useEffect(() => {
    onRegisterAccessoryHandle(renderKey, {
      log: () => {
        latestRef.current.flushDrafts();
        latestRef.current.onLog?.();
      },
      // A field this editor does not show (reps on a hold) ends editing.
      focusField: (field) => {
        const ref = inputRefFor(field);
        if (ref?.current != null) ref.current.focus();
        else Keyboard.dismiss();
      },
      advance: () => latestRef.current.onAdvance(),
      flushWeight: () => latestRef.current.flushWeight(),
      flushDrafts: () => latestRef.current.flushDrafts(),
    });
    return () => onRegisterAccessoryHandle(renderKey, null);
  }, [renderKey, onRegisterAccessoryHandle, inputRefFor]);
  // Move the keyboard here when the screen focuses this set on its own (Next
  // Set, or a rest running out); a tap has already focused the input.
  const isFocused = focusedSetKey === renderKey;
  const keypad = React.useContext(WorkoutKeypadContext);
  useEffect(() => {
    if (!isFocused) return;
    const ref = inputRefFor(focusedField);
    if (ref?.current == null || ref.current.isFocused()) return;
    if (keypad && focusedField !== 'duration') return ref.current?.focus();
    return focusWithAndroidImeRetry(ref);
  }, [isFocused, focusedField, inputRefFor, keypad]);
  const weightLabel =
    weightUnit === 'kg'
      ? t('workout.kg', { defaultValue: 'kg' })
      : t('workout.lbs', { defaultValue: 'lb' });
  const repsLabel = t('activeWorkout.focus.preview.reps', {
    defaultValue: 'Reps',
  });
  const secondsLabel = t('activeWorkout.focus.superset.seconds', {
    defaultValue: 'Sec',
  });
  const effortLabel =
    effortField === 'rir'
      ? t('activeWorkout.setRow.rir', { defaultValue: 'RIR' })
      : t('activeWorkout.setRow.rpe', { defaultValue: 'RPE' });
  return (
    <>
      <View className="flex-row gap-3">
        {showWeight && (
          <View className="min-w-0 flex-1 gap-1">
            <HeroLabel>{weightLabel}</HeroLabel>
            <HeroStepper
              {...weight.inputProps}
              inputRef={weightInputRef}
              onPressValue={wheels.onPressWeight}
              onFocus={() => activate('weight')}
              keyboardType={
                !bodyweight
                  ? 'decimal-pad'
                  : Platform.OS === 'ios'
                    ? 'numbers-and-punctuation'
                    : 'numeric'
              }
              accessibilityLabel={weightLabel}
              decrementLabel={`${weightLabel} −`}
              incrementLabel={`${weightLabel} +`}
            />
          </View>
        )}
        {timed ? (
          !omitDuration && (
            <View className="min-w-0 flex-1 gap-1">
              <HeroLabel>{secondsLabel}</HeroLabel>
              <HeroStepper
                {...seconds.inputProps}
                inputRef={secondsInputRef}
                onPressValue={wheels.onPressSeconds}
                onFocus={() => activate('duration')}
                keyboardType="number-pad"
                accessibilityLabel={secondsLabel}
                decrementLabel={`${secondsLabel} −`}
                incrementLabel={`${secondsLabel} +`}
              />
            </View>
          )
        ) : (
          <View className="min-w-0 flex-1 gap-1">
            <HeroLabel>{repsLabel}</HeroLabel>
            <HeroStepper
              {...reps.inputProps}
              inputRef={repsInputRef}
              onPressValue={wheels.onPressReps}
              onFocus={() => activate('reps')}
              keyboardType="number-pad"
              accessibilityLabel={repsLabel}
              decrementLabel={`${repsLabel} −`}
              incrementLabel={`${repsLabel} +`}
            />
          </View>
        )}
      </View>
      {(effortField != null || footer != null) && (
        <View className="flex-row items-center gap-2">
          {/* The effort goes in with the weight and reps, so one Log set saves
            all three; the column's label is its placeholder. */}
          {effortField != null && (
            <View className="w-16">
              <TableCellInput
                {...effort.inputProps}
                placeholder={effortLabel}
                inputRef={effortInputRef}
                onPressValue={wheels.onPressEffort}
                onFocus={() => onActivateRpe(renderKey)}
                accessibilityLabel={t('activeWorkout.focus.sets.effortInput', {
                  defaultValue: '{{metric}} for set {{setNumber}}',
                  metric: effortLabel,
                  setNumber: set.set_number,
                })}
                textColor={effortField === 'rpe' ? String(rpeTone) : undefined}
              />
            </View>
          )}
          {footer != null && <View className="flex-1">{footer}</View>}
        </View>
      )}
      {wheels.open && (
        <FocusSetWheelSheet
          title={
            exercise.exercise_snapshot?.name ??
            t('workout.exercise', { defaultValue: 'Exercise' })
          }
          weight={
            showWeight ? { ...weight.wheel, label: weightLabel } : undefined
          }
          unit={{ value: weightUnit, onSwitch: () => switchUnit('weight') }}
          reps={timed ? undefined : { ...reps.wheel, label: repsLabel }}
          seconds={
            timed
              ? {
                  ...seconds.wheel,
                  format: formatLocalizedNumber,
                  label: secondsLabel,
                }
              : undefined
          }
          effort={
            effortField != null
              ? { ...effort.wheel, label: effortLabel }
              : undefined
          }
          onLog={
            onLog != null
              ? () => {
                  // With no length set the wheel shows the shortest: start that.
                  if (omitDuration && holdTargetSec == null)
                    seconds.wheel.onChange(seconds.wheel.value);
                  onLog();
                }
              : undefined
          }
          logLabel={
            timed
              ? t('activeWorkout.focus.hold.startHold', {
                  defaultValue: 'Start hold',
                })
              : undefined
          }
          logDisabled={logLocked}
          onType={wheels.onType}
          onClose={wheels.onClose}
        />
      )}
    </>
  );
}

interface Props {
  members: FocusExercise[];
  /** A for the first superset of the workout, B for the next. */
  letter: string;
  color: string;
  completedSetIds: CompletedSetMap;
  activeSetId: string | null;
  /** Stable per-set keys, so an autosave id swap does not remount an editor. */
  setRenderKeys: Record<string, string>;
  onActivateSet: ActivateSet;
  focusedSetKey: string | null;
  focusedField: SetInputField;
  onRegisterAccessoryHandle: RegisterAccessoryHandle;
  metricColumn: ActiveWorkoutMetricColumn;
  onActivateRpe: (setKey: string) => void;
  sessionId: string | null;
  verifiedSourcePresetId: number | undefined;
  weightUnit: 'kg' | 'lbs';
  /** The focus view's timed hold, which a timed member's round card runs. */
  hold: FocusHold;
  getImageSource: GetImageSource;
  /** Runs before a hold is started from this page, with the exercise held. */
  onBeforeHoldStart: (entryId: string) => void;
  onCompleteSet: (setId: string) => void;
  onCommitField: (setId: string, patch: ActiveSetPatch) => void;
  onAddSet: (entryId: string) => void;
  onDeleteSet: (setId: string) => void;
  /** Opens the Rest period page for the run. */
  onPressRest: (entryId: string) => void;
  onPressOverflow: (entryId: string) => void;
  onSeeAlternatives?: (entryId: string) => void;
}

/**
 * One page for a whole superset: every set in its real order (round by round,
 * A1 then A2) with the round card, the set to do now (weight and reps and a
 * Log set button that hands over to the partner), in place among them.
 * Finished rows are compact and tap open to edit or un-log. Logging walks
 * A1, A2, A1, A2.
 */
function FocusSupersetPage({
  members,
  letter,
  color,
  completedSetIds,
  activeSetId,
  setRenderKeys,
  onActivateSet,
  focusedSetKey,
  focusedField,
  onRegisterAccessoryHandle,
  metricColumn,
  onActivateRpe,
  sessionId,
  verifiedSourcePresetId,
  weightUnit: preferredWeightUnit,
  hold,
  getImageSource,
  onBeforeHoldStart,
  onCompleteSet,
  onCommitField,
  onAddSet,
  onDeleteSet,
  onPressRest,
  onPressOverflow,
  onSeeAlternatives,
}: Props) {
  const { t } = useTranslation();
  const logLocked = useFocusLogLocked();
  const plannedSetValues = useActiveWorkoutStore((st) => st.plannedSetValues);
  const [textSecondary, accent, accentFill] = useCSSVariable([
    '--color-text-secondary',
    '--color-accent-primary',
    '--color-accent-fill',
  ]) as [string, string, string];
  const steps = useMemo(() => buildSupersetSteps(members), [members]);
  const current = currentSupersetStep(steps, activeSetId, completedSetIds);
  const rounds = Math.max(0, ...members.map((m) => m.sets.length));
  const badgeOf = (memberIndex: number) => `${letter}${memberIndex + 1}`;
  const order = members
    .map((_, i) => badgeOf(i))
    .join(
      ` ${t('activeWorkout.focus.superset.then', { defaultValue: 'then' })} `
    );

  const currentExercise = current?.exercise ?? members[0];
  const { weightUnit } = useLiveExerciseUnits(
    String(currentExercise.id),
    preferredWeightUnit
  );
  const flushCurrentRef = useRef<(() => void) | null>(null);
  const openHoldWheelsRef = useRef<(() => void) | null>(null);
  const holdSecondsInputRef = useRef<TextInputInstance>(null);
  // Next Set from a finished row moves the keyboard to the set to do now.
  const handleAdvance = () => {
    const field = current != null ? firstFieldOf(current) : null;
    if (current == null || field == null) {
      Keyboard.dismiss();
      return;
    }
    onActivateSet(stepKey(current, setRenderKeys), field, {
      fields: editorFields(
        current.exercise,
        isTimedHoldMember(current.exercise),
        metricColumn
      ),
    });
  };
  const editorWiring = {
    onActivateSet,
    focusedSetKey,
    focusedField,
    onRegisterAccessoryHandle,
    onAdvance: handleAdvance,
    metricColumn,
    onActivateRpe,
  };
  // One finished row is open for editing at a time, by render key so an
  // autosave id swap does not collapse it mid-edit.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const toggleExpanded = useCallback(
    (setId: string) => setExpandedId((prev) => (prev === setId ? null : setId)),
    []
  );
  const { previousSets } = useMemberValues(
    currentExercise,
    sessionId,
    verifiedSourcePresetId,
    weightUnit
  );
  const setIndex =
    current != null
      ? current.exercise.sets.findIndex((s) => s.id === current.set.id)
      : -1;
  const previous = setIndex >= 0 ? previousSets[setIndex] : undefined;
  const showWeight = carriesWeight(currentExercise);

  const next =
    current != null
      ? steps.find(
          (s) =>
            !completedSetIds[String(s.set.id)] &&
            steps.indexOf(s) > steps.indexOf(current)
        )
      : undefined;
  const logLabel =
    next != null && next.exercise.id !== current?.exercise.id
      ? t('activeWorkout.focus.superset.logGoTo', {
          defaultValue: 'Log set · go to {{badge}}',
          badge: badgeOf(next.memberIndex),
        })
      : t('activeWorkout.focus.superset.log', { defaultValue: 'Log set' });

  const image = currentExercise.exercise_snapshot?.images?.[0] ?? null;
  const fallbackIcon =
    (currentExercise.exercise_snapshot?.category &&
      CATEGORY_ICON_MAP[currentExercise.exercise_snapshot.category]) ||
    'exercise-weights';
  const currentName =
    currentExercise.exercise_snapshot?.name ??
    t('workout.exercise', { defaultValue: 'Exercise' });

  // One more round for every member; when the members have unequal sets, the
  // short ones are topped up to the longest instead.
  const uneven = members.some((m) => m.sets.length < rounds);
  const handleAddRound = () => {
    for (const member of members) {
      const missing = uneven ? rounds - member.sets.length : 1;
      for (let i = 0; i < missing; i++) onAddSet(member.id);
    }
  };

  // The last round goes as a whole, while nothing in it is logged.
  const lastRound = steps.filter((s) => s.round === rounds - 1);
  const canRemoveRound =
    rounds > 1 &&
    hold.phase === 'idle' &&
    lastRound.every((s) => completedSetIds[String(s.set.id)] == null);
  const handleRemoveRound = () => {
    for (const s of lastRound) onDeleteSet(String(s.set.id));
  };

  // Start commits a typed weight first, so the logged set and its PR check
  // see it; the keyboard can still be up.
  const startHold = (s: SupersetStep) => {
    const setId = String(s.set.id);
    flushCurrentRef.current?.();
    onBeforeHoldStart(s.exercise.id);
    hold.start(hold.setId === setId ? undefined : setId);
  };

  // A timed member's round: the hold timer in place of steppers and Log set.
  const holdTargetOf = (s: SupersetStep) => {
    const setId = String(s.set.id);
    return hold.setId === setId
      ? hold.targetSec
      : (timedTargetForSet(s.exercise, setId, plannedSetValues)?.targetSec ??
          null);
  };
  const renderHold = (s: SupersetStep) => {
    const setId = String(s.set.id);
    const setLabel = t('activeWorkout.focus.hold.setNumber', {
      defaultValue: 'Set {{number}}',
      number: s.round + 1,
    });
    if (hold.setId === setId && hold.phase !== 'idle') {
      return <FocusHoldPanel compact hold={hold} setLabel={setLabel} />;
    }
    return (
      <FocusHoldReadyCard
        compact
        setLabel={setLabel}
        targetSec={holdTargetOf(s)}
        inputRef={holdSecondsInputRef}
        // A weighted hold's weight and length share the editor's wheels.
        onOpenWheels={
          carriesWeight(s.exercise)
            ? () => openHoldWheelsRef.current?.()
            : undefined
        }
        onChangeSeconds={(seconds) =>
          onCommitField(setId, { duration: seconds })
        }
        onStart={() => startHold(s)}
      />
    );
  };

  return (
    <View testID="focus-superset-page" className="gap-3">
      <View className="flex-row items-center">
        <View className="min-w-0 flex-1">
          <Text
            accessibilityRole="header"
            className="text-[22px] font-extrabold text-text-primary"
          >
            {t('activeWorkout.focus.superset.title', {
              defaultValue: 'Superset {{letter}}',
              letter,
            })}
          </Text>
          <Text className="text-[14px] text-text-secondary">
            {t('activeWorkout.focus.superset.summary', {
              count: rounds,
              order,
              last: badgeOf(members.length - 1),
              defaultValue: '{{count}} rounds · {{order}}, rest after {{last}}',
              defaultValue_one:
                '{{count}} round · {{order}}, rest after {{last}}',
              defaultValue_other:
                '{{count}} rounds · {{order}}, rest after {{last}}',
            })}
          </Text>
        </View>
        <Pressable
          onPress={() => onPressOverflow(currentExercise.id)}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.exercise.moreOptions', {
            defaultValue: 'More options for {{name}}',
            name: currentName,
          })}
          className="h-11 w-11 items-center justify-center rounded-full bg-raised active:opacity-70"
        >
          <Icon name="ellipsis-horizontal" size={22} color={textSecondary} />
        </Pressable>
      </View>

      {members.map((member) => (
        <GymFitNotice
          key={member.id}
          entryId={String(member.id)}
          exerciseName={member.exercise_snapshot?.name ?? ''}
          equipment={member.exercise_snapshot?.equipment}
          onSwap={
            onSeeAlternatives
              ? () => onSeeAlternatives(String(member.id))
              : undefined
          }
        />
      ))}

      <View>
        {steps.map((s) =>
          s === current ? (
            <View
              key={stepKey(s, setRenderKeys)}
              testID="focus-superset-round-card"
              className="my-1.5 gap-3 rounded-3xl p-3"
              style={{ backgroundColor: withAlpha(accent, 0.14) }}
            >
              <View className="flex-row items-center gap-2.5">
                <View
                  className="h-10 w-10 items-center justify-center overflow-hidden rounded-[10px] bg-raised"
                  accessible={false}
                >
                  <SafeImage
                    source={image ? getImageSource(image) : null}
                    style={{ width: 40, height: 40 }}
                    fallback={
                      <Icon
                        name={fallbackIcon}
                        size={20}
                        color={textSecondary}
                      />
                    }
                  />
                </View>
                <View className="min-w-0 flex-1">
                  <Text
                    className="text-[13px] font-bold uppercase"
                    style={{ color: accent, letterSpacing: 0.8 }}
                  >
                    {t('activeWorkout.focus.superset.round', {
                      defaultValue: 'Round {{round}} · {{badge}}',
                      round: s.round + 1,
                      badge: badgeOf(s.memberIndex),
                    })}
                  </Text>
                  <Text
                    numberOfLines={2}
                    className="text-[19px] font-bold text-text-primary"
                  >
                    {currentName}
                  </Text>
                </View>
                {previous?.reps != null && (
                  <Text
                    className="text-[13px] text-text-secondary"
                    style={{ fontVariant: ['tabular-nums'] }}
                  >
                    {t('activeWorkout.focus.superset.prev', {
                      defaultValue: 'Prev {{value}}',
                      value:
                        previous.weight != null && showWeight
                          ? `${formatFocusWeight(storedWeightInUnit(previous.weight, weightUnit), weightUnit)}×${previous.reps}`
                          : String(previous.reps),
                    })}
                  </Text>
                )}
              </View>
              {isTimedHoldMember(s.exercise) ? (
                <>
                  {carriesWeight(s.exercise) && (
                    <StepEditor
                      step={s}
                      renderKey={stepKey(s, setRenderKeys)}
                      {...editorWiring}
                      sessionId={sessionId}
                      verifiedSourcePresetId={verifiedSourcePresetId}
                      weightUnit={preferredWeightUnit}
                      onCommitField={onCommitField}
                      omitDuration
                      holdTargetSec={holdTargetOf(s)}
                      holdSecondsInputRef={holdSecondsInputRef}
                      openWheelsRef={openHoldWheelsRef}
                      flushRef={flushCurrentRef}
                      onLog={
                        hold.phase === 'idle' ? () => startHold(s) : undefined
                      }
                    />
                  )}
                  {renderHold(s)}
                </>
              ) : (
                <>
                  <StepEditor
                    step={s}
                    renderKey={stepKey(s, setRenderKeys)}
                    {...editorWiring}
                    sessionId={sessionId}
                    verifiedSourcePresetId={verifiedSourcePresetId}
                    weightUnit={preferredWeightUnit}
                    onCommitField={onCommitField}
                    flushRef={flushCurrentRef}
                    onLog={() => onCompleteSet(String(s.set.id))}
                    footer={
                      <Pressable
                        testID="focus-superset-log"
                        onPress={() => {
                          flushCurrentRef.current?.();
                          onCompleteSet(String(s.set.id));
                        }}
                        disabled={logLocked}
                        accessibilityRole="button"
                        accessibilityState={{ disabled: logLocked }}
                        className="min-h-14 items-center justify-center rounded-full active:opacity-80"
                        style={{
                          backgroundColor: accentFill,
                          opacity: logLocked ? LOG_LOCKED_OPACITY : 1,
                        }}
                      >
                        <Text className="text-[19px] font-bold text-white">
                          {logLabel}
                        </Text>
                      </Pressable>
                    }
                  />
                </>
              )}
              <FocusSetRestRow
                setId={String(s.set.id)}
                onOpenRest={() => onPressRest(s.exercise.id)}
                onDelete={
                  hold.phase === 'idle'
                    ? () => onDeleteSet(String(s.set.id))
                    : undefined
                }
                setNumber={s.round + 1}
              />
            </View>
          ) : (
            <SupersetStepRow
              key={stepKey(s, setRenderKeys)}
              step={s}
              renderKey={stepKey(s, setRenderKeys)}
              {...editorWiring}
              badge={badgeOf(s.memberIndex)}
              badgeColor={color}
              done={completedSetIds[String(s.set.id)] != null}
              expanded={expandedId === stepKey(s, setRenderKeys)}
              onToggle={toggleExpanded}
              onCommitField={onCommitField}
              onDelete={hold.phase === 'idle' ? onDeleteSet : undefined}
              sessionId={sessionId}
              verifiedSourcePresetId={verifiedSourcePresetId}
              weightUnit={preferredWeightUnit}
            />
          )
        )}
      </View>

      <View className="flex-row gap-2">
        <Pressable
          testID="focus-superset-add-round"
          onPress={handleAddRound}
          accessibilityRole="button"
          className="h-11 flex-1 flex-row items-center justify-center gap-2 rounded-full bg-raised active:opacity-70"
        >
          <Icon name="add" size={18} color={textSecondary} weight="bold" />
          <Text className="text-[15px] font-semibold text-text-secondary">
            {uneven
              ? t('activeWorkout.focus.superset.matchRounds', {
                  defaultValue_one: 'Match sets to {{count}} round',
                  defaultValue_other: 'Match sets to {{count}} rounds',
                  defaultValue: 'Match sets to {{count}} rounds',
                  count: rounds,
                })
              : t('activeWorkout.focus.superset.addRound', {
                  defaultValue: 'Add round',
                })}
          </Text>
        </Pressable>
        <Pressable
          testID="focus-superset-remove-round"
          onPress={handleRemoveRound}
          disabled={!canRemoveRound}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canRemoveRound }}
          accessibilityLabel={t('activeWorkout.focus.superset.removeRound', {
            defaultValue: 'Remove last round',
          })}
          className={`h-11 w-11 items-center justify-center rounded-full bg-raised active:opacity-70 ${canRemoveRound ? '' : 'opacity-40'}`}
        >
          <Icon name="remove" size={18} color={textSecondary} weight="bold" />
        </Pressable>
      </View>

      {current == null && (
        <View
          testID="focus-superset-done"
          className="items-center rounded-3xl bg-raised p-4"
        >
          <Text className="text-[17px] font-bold text-text-primary">
            {t('activeWorkout.focus.superset.done', {
              defaultValue: 'Superset done',
            })}
          </Text>
        </View>
      )}

      {members.map((member) => (
        <FocusRecentSessions
          key={member.id}
          exercise={member}
          sessionId={sessionId}
          verifiedSourcePresetId={verifiedSourcePresetId}
          weightUnit={weightUnit}
          named
        />
      ))}
    </View>
  );
}

export default React.memo(FocusSupersetPage);
