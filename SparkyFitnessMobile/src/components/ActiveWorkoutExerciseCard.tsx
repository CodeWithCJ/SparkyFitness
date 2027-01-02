import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import UnitChip from './UnitChip';
import { useWorkoutTableWidth } from '../hooks/useWorkoutTableWidth';
import type { ExerciseUnitKind } from '../utils/exerciseUnits';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View, type ViewInstance } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOutUp,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';
import ExerciseMachineLine from './ExerciseMachineLine';
import { useMachineSettingsEditor } from '../hooks/useMachineSettingsEditor';
import SafeImage from './SafeImage';
import ImageLightbox from './ImageLightbox';
import CompletionCheck from './CompletionCheck';
import FormInput from './FormInput';
import RestPeriodChip from './RestPeriodChip';
import PlateBarGraphic from './PlateBarGraphic';
import ActiveWorkoutSetRow, {
  type SetRowAccessoryHandle,
  type SetRowState,
} from './ActiveWorkoutSetRow';
import type { SetInputField } from './SetRowChrome';
import ActiveWorkoutSetDetail from './ActiveWorkoutSetDetail';
import BodyweightBanner from './BodyweightBanner';
import CardioEffortForm from './CardioEffortForm';
import CardioSetTargets, { type CardioTargetPatch } from './CardioSetTargets';
import ExerciseHeartRateChip from './ExerciseHeartRateChip';
import WorkoutNotesField from './WorkoutNotesField';
import { measureAnchoredMenuTrigger, type AnchorRect } from './AnchoredMenu';
import { useExerciseStats } from '../hooks/useExerciseStats';
import type { GetImageSource } from '../hooks/useExerciseImageSource';
import { storedWeightInUnit, weightToKg } from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization';
import { parseDecimalInput } from '../utils/numericInput';
import {
  CATEGORY_ICON_MAP,
  effectiveSetDurationSec,
  formatDurationSeconds,
  formatVolume,
  getExerciseVolumeKg,
  alignPreviousSets,
  buildWorkingSetNumbers,
  isDurationModality,
  effectiveMetricColumn,
  isMetricClampedToRpe,
  isWeightDistanceModality,
  isWeightDurationModality,
  setDistanceFromKm,
  setDistanceUnitLabel,
  plateTargetKg,
  rendersCardioEffortForm,
  resolveSnapshotModality,
  type WorkoutCardExercise,
} from '../utils/workoutSession';
import {
  AMRAP_BONUS_MULTIPLIER_MAX,
  AMRAP_BONUS_REPS_MAX,
  DEFAULT_AMRAP_BONUS_MULTIPLIER,
  defaultDeloadPercentFor,
  DEFAULT_DOUBLE_PROGRESSION_REP_RANGE,
  DEFAULT_DOUBLE_PROGRESSION_REP_STEP,
  DELOAD_PERCENT_MAX,
  DELOAD_PERCENT_MIN,
  FAILURES_ALLOWED_MAX,
  REP_STEP_MAX,
  boundedDoubleProgressionTop,
  boundedRepRangeMin,
  doubleProgressionBottom,
  gymMachineTitle,
  isBodyweightModality,
  type GymMachineResponse,
  ownDistanceUnit,
} from '@workspace/shared';
import { useBodyWeightKg } from '../hooks/useBodyWeightKg';
import {
  useCaptureLiveHistory,
  useExerciseBest,
  useLiveAdaptive,
  useLiveAssumedSetValues,
  useLiveProgression,
  useLiveSessionHistory,
} from '../hooks/useLiveExerciseCoaching';
import type { ExerciseProgressionPatch } from '../hooks/draftExercisesSlice';
import {
  useLiveHeartRate,
  useLiveHeartRateStore,
} from '../stores/liveHeartRateStore';
import { heartRateSourceLabel as heartRateSourceLabelFor } from '../utils/heartRateSourceLabel';
import { useHeartRateZoneColor } from '../hooks/useHeartRateZoneColor';
import { useActiveWorkoutStore } from '../stores/activeWorkoutStore';
import AdaptiveSuggestionBanner from './AdaptiveSuggestionBanner';
import ProgressionHintBanner from './ProgressionHintBanner';
import GymFitNotice from './GymFitNotice';
import type {
  ActiveSetPatch,
  CompletedSetMap,
  PrSetMap,
} from '../stores/activeWorkoutStore';
import type { ActiveWorkoutMetricColumn } from '../stores/appPreferencesStore';
import { energyUnitLabel, roundedEnergy } from '../utils/energyUnit';
import { useEnergyUnit } from '../hooks/useEnergyUnit';
import { useEnergyInputText } from '../hooks/useEnergyInputText';
import { useUsesPlates } from '../hooks/usePlateInventory';

interface ActiveWorkoutExerciseCardProps {
  exercise: WorkoutCardExercise;
  expanded: boolean;
  completedSetIds: CompletedSetMap;
  activeSetId: string | null;
  metricColumn: ActiveWorkoutMetricColumn;
  weightUnit: 'kg' | 'lbs';
  /**
   * The workout's day, for the body weight a bodyweight exercise counts.
   * Defaults to today (a live workout).
   */
  entryDate?: string | null;
  distanceUnit?: 'km' | 'miles';
  /**
   * Edit forms only (#4049): switches the whole workout between kg/lb or km/mi.
   * With it the weight and distance column headers are unit chips;
   * `unitSwitched` says which kinds differ from the account preference.
   */
  onSwitchUnit?: (kind: ExerciseUnitKind) => void;
  unitSwitched?: { weight: boolean; distance: boolean };
  /**
   * False keeps cardio (`duration_distance`) exercises on the duration-style
   * set table. When true (default), a cardio exercise with at most one set
   * renders the Duration+Distance form instead of a set table; multi-set
   * cardio entries (imports, future intervals) still fall back to the table
   * so no rows are hidden.
   */
  cardioFormEnabled?: boolean;
  /** Preset form only: shows target pace and RPE fields on cardio sets. */
  onCommitCardioTargets?: (setId: string, patch: CardioTargetPatch) => void;
  getImageSource: GetImageSource;
  /**
   * 'view' renders the read-only variant (workout detail): no logging,
   * editing, overflow menu, add-set, or PREV column; the Best line renders
   * when `excludePresetEntryId` is supplied; saved exercise/set notes render
   * as plain text. The metric column and its picker
   * stay live in all modes. 'edit' renders form-draft
   * rows (see ActiveWorkoutSetRow) with the overflow menu, add-set, rest chip,
   * and stats line active; completion state is display-only (completedBadge)
   * so completed sets stay editable.
   */
  mode?: 'live' | 'view' | 'edit';
  /**
   * The active/edited/viewed session's preset-entry id, forwarded to the
   * stats query so that session's own sets are excluded from the historical
   * best/last/recent-sessions baseline. In view mode it also gates the fetch:
   * when absent (e.g. preset detail) stats are skipped and no Best line
   * renders.
   */
  excludePresetEntryId?: string;
  /**
   * Live only: the preset this workout was started from, forwarded to the
   * stats query so recentSessions (the PREVIOUS column / placeholder source)
   * reflects this preset's own history instead of this exercise's history
   * from a different preset. Omitted for freeform (non-preset) workouts,
   * which keeps the exercise-global fallback unchanged.
   */
  sourcePresetId?: number;
  /**
   * Live only: false while `sourcePresetId` may still change (the screen is
   * still checking the preset belongs to the active server). The stats query
   * runs meanwhile, but its unscoped history is not captured into the store,
   * which keeps the first capture per exercise.
   */
  historyScopeSettled?: boolean;
  /**
   * Live only: the store's PR stamps. When any of this exercise's set ids is
   * stamped, the Best line goes gold and shows the new record (the server
   * best stays historical by design).
   */
  prSetIds?: PrSetMap;
  /** Hide the rest chip entirely (e.g. imported workouts without rest data). */
  showRestChip?: boolean;
  /** View only: seconds actually rested after this exercise's sets. */
  measuredRests?: readonly number[];
  /**
   * Edit only: enables the inline calories field in the chip row. The text
   * comes from `exercise.editCaloriesText`; view mode instead shows
   * `calories_burned` read-only when present.
   */
  onChangeCalories?: (entryId: string, text: string) => void;
  /** Tapping the exercise thumbnail opens its library detail. */
  onPressThumb?: (entryId: string) => void;
  onToggleExpanded: (entryId: string) => void;
  onPressRestChip?: (entryId: string, currentSec: number | null) => void;
  /**
   * `clampedToRpe` is true when this card's metric column is display-clamped
   * to RPE (duration-like tables, where the weight metrics are always empty);
   * owners restrict the shared MetricColumnMenu accordingly.
   */
  onPressMetricHeader: (anchor: AnchorRect, clampedToRpe: boolean) => void;
  onPressOverflow?: (entryId: string) => void;
  /** Live only: open ranked alternatives for this exercise (#1560). */
  onSeeAlternatives?: (entryId: string) => void;
  onComplete?: (setId: string) => void;
  onUncomplete?: (setId: string) => void;
  onCommitField?: (setId: string, patch: ActiveSetPatch) => void;
  onDeleteSet?: (setId: string) => void;
  onLongPressSet?: (setId: string) => void;
  /** Live/edit only: tap a set number (or long-press the row) to change its type. */
  onPressSetType?: (setId: string, anchor: AnchorRect) => void;
  onAddSet?: (entryId: string) => void;
  // --- per-set expand + notes (live and edit; view renders notes as plain text) ---
  /**
   * Live/edit: the render key whose inline note panel is expanded (toggled by
   * long-pressing the set row). A stale key that matches no row renders nothing,
   * so it's harmless after a delete/reconcile.
   */
  expandedSetKey?: string | null;
  /**
   * Live only: the store's set id → stable render key map. Absent in view/edit
   * (those key rows by set id). Drives the row's React key, the focus/expand
   * compares, and the id→key translation of activate/long-press callbacks so
   * set-keyed screen state survives an autosave that churns set ids.
   */
  setRenderKeys?: Record<string, string>;
  /**
   * Live/edit: the per-exercise note editor is open (card ⋮ → Notes). The note
   * field also shows whenever `exercise.notes` is already non-empty.
   */
  noteEditorOpen?: boolean;
  /**
   * Live/edit: commit the per-exercise note (raw text; the owner trims/clears).
   * The editable note field only renders when this is wired.
   */
  onCommitExerciseNote?: (entryId: string, text: string) => void;
  // --- edit + live editing props ---
  /**
   * Focused row's field. Edit: form-owned. Live: the screen-owned focused-cell
   * field, seeding the tapped row before its Next chain takes over (`'rpe'` is
   * live-only, set by tapping the RPE column).
   */
  activeField?: SetInputField;
  /**
   * Live only: the tap-focused render key (distinct from `activeSetId`, the
   * cursor). Marks which row renders inputs; the cursor still owns the log ring.
   */
  focusedSetKey?: string | null;
  /** False hides the RPE input on active rows (preset sets store no RPE). */
  rpeEditable?: boolean;
  /** Prefill the first empty set from "last time" once stats arrive. */
  eligibleForPrefill?: boolean;
  onActivateSet?: (setId: string, field: Exclude<SetInputField, 'rpe'>) => void;
  /** Live only: tap the RPE column to focus the RPE input on that row. */
  onActivateRpe?: (setId: string) => void;
  /** Edit only: tap the last-column check to toggle a set's completion. */
  onToggleComplete?: (setId: string) => void;
  onEditFieldChange?: (
    setId: string,
    field: Exclude<SetInputField, 'rpe'>,
    text: string
  ) => void;
  /** Live/edit: rows register their sticky-bar handles here (keyed by render key). */
  onRegisterAccessoryHandle?: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
  /** Preset edit only: renders the progression/ramp editor when present. */
  onUpdateProgression?: (
    exerciseId: string,
    patch: ExerciseProgressionPatch
  ) => void;
  /**
   * Preset edit only: the person's gym machines (#3990). With
   * onUpdateProgression, renders a machine picker.
   */
  machines?: readonly GymMachineResponse[];
  /**
   * `machines` comes from a server read made after the form opened, so a
   * linked machine missing from it really was deleted.
   */
  machinesConfirmed?: boolean;
}

/** A stored kg increment shown in the lifter's unit, trimmed for an input. */
function formatIncrementForInput(kg: number, unit: 'kg' | 'lbs'): string {
  return String(storedWeightInUnit(kg, unit));
}

const optionalText = (value: number | null | undefined) =>
  value == null ? '' : String(value);

/** What each failure-handling field (#3834) accepts; the multiple is above 1. */
const FAILURE_SETTING_BOUNDS = {
  failuresAllowed: { min: 0, max: FAILURES_ALLOWED_MAX, integer: true },
  deloadPercent: {
    min: DELOAD_PERCENT_MIN,
    max: DELOAD_PERCENT_MAX,
    integer: false,
  },
  amrapBonusReps: { min: 1, max: AMRAP_BONUS_REPS_MAX, integer: true },
  amrapBonusMultiplier: {
    min: 1.1,
    max: AMRAP_BONUS_MULTIPLIER_MAX,
    integer: false,
  },
  // Double progression: the rep step (the bottom is held under the top).
  repStep: { min: 1, max: REP_STEP_MAX, integer: true },
} as const;

type FailureSettingField = keyof typeof FAILURE_SETTING_BOUNDS;

/**
 * A typed failure-handling or AMRAP setting: unreadable or empty is null
 * (off, or the default), anything else is held within what the server takes.
 */
function boundedSetting(
  text: string,
  field: FailureSettingField
): number | null {
  const bounds = FAILURE_SETTING_BOUNDS[field];
  const num = bounds.integer ? parseInt(text, 10) : parseDecimalInput(text);
  return isNaN(num) ? null : Math.min(bounds.max, Math.max(bounds.min, num));
}

/**
 * Exercise image with a category-icon fallback. Exported so the reorder list
 * can reuse the exact thumbnail treatment.
 */
export function ExerciseThumb({
  exercise,
  getImageSource,
  size,
}: {
  exercise: WorkoutCardExercise;
  getImageSource: GetImageSource;
  size: number;
}) {
  const textMuted = String(useCSSVariable('--color-text-muted'));
  const snapshot = exercise.exercise_snapshot;
  const image = snapshot?.images?.[0] ?? null;
  const fallbackIcon =
    (snapshot?.category && CATEGORY_ICON_MAP[snapshot.category]) ||
    'exercise-weights';

  return (
    <SafeImage
      source={image ? getImageSource(image) : null}
      style={{ width: size, height: size, borderRadius: 8 }}
      fallback={
        <View
          className="bg-raised items-center justify-center"
          style={{ width: size, height: size, borderRadius: 8 }}
        >
          <Icon name={fallbackIcon} size={size * 0.55} color={textMuted} />
        </View>
      }
    />
  );
}

function ActiveWorkoutExerciseCard({
  exercise,
  expanded,
  completedSetIds,
  activeSetId,
  metricColumn,
  weightUnit,
  entryDate,
  distanceUnit: workoutDistanceUnit = 'km',
  onSwitchUnit,
  unitSwitched,
  cardioFormEnabled = true,
  onCommitCardioTargets,
  getImageSource,
  mode = 'live',
  excludePresetEntryId,
  sourcePresetId,
  historyScopeSettled = true,
  prSetIds,
  showRestChip = true,
  measuredRests,
  onChangeCalories,
  onPressThumb,
  onToggleExpanded,
  onPressRestChip,
  onPressMetricHeader,
  onPressOverflow,
  onSeeAlternatives,
  onComplete,
  onUncomplete,
  onCommitField,
  onDeleteSet,
  onLongPressSet,
  onPressSetType,
  onAddSet,
  expandedSetKey,
  setRenderKeys,
  noteEditorOpen = false,
  onCommitExerciseNote,
  activeField,
  focusedSetKey,
  rpeEditable,
  eligibleForPrefill = false,
  onActivateSet,
  onActivateRpe,
  onToggleComplete,
  onEditFieldChange,
  onRegisterAccessoryHandle,
  onUpdateProgression,
  machines,
  machinesConfirmed = false,
}: ActiveWorkoutExerciseCardProps) {
  const { t } = useTranslation();
  const readOnly = mode === 'view';
  const {
    stackSets: stacked,
    stackSummary,
    onLayout: measureSets,
  } = useWorkoutTableWidth(!readOnly);
  const isEdit = mode === 'edit';
  const isLive = mode === 'live';
  const [
    textMuted,
    accentPrimary,
    textSecondary,
    prColor,
    heartRateColor,
    activeEnergyColor,
  ] = useCSSVariable([
    '--color-text-muted',
    '--color-accent-primary',
    '--color-text-secondary',
    '--color-pr',
    '--color-heart-rate',
    '--color-active-energy',
  ]) as [string, string, string, string, string, string];

  const name =
    exercise.exercise_snapshot?.name ??
    t('workout.exercise', { defaultValue: 'Exercise' });
  const metricColumnLabel = (column: ActiveWorkoutMetricColumn): string => {
    switch (column) {
      case 'rpe':
        return t('workout.metricRpe', { defaultValue: 'RPE' });
      case 'rir':
        return t('workout.metricRir', { defaultValue: 'RIR' });
      case 'volume':
        return t('workout.metricVolumeShort', { defaultValue: 'Vol' });
      case 'e1rm':
        return t('workout.metricE1rmShort', { defaultValue: '1RM' });
      case 'tenrm':
        return t('workout.metricTenrmShort', { defaultValue: '10RM' });
    }
  };
  const unitLabel =
    weightUnit === 'kg'
      ? t('workout.kg', { defaultValue: 'kg' })
      : t('workout.lbs', { defaultValue: 'lb' });
  // Resolved once per exercise; every row and the column header derive from it.
  const modality = resolveSnapshotModality(exercise.exercise_snapshot);
  // Only fetched for a bodyweight exercise; everything else ignores it.
  const bodyWeightKg = useBodyWeightKg(
    entryDate,
    isBodyweightModality(modality)
  );
  const durationLike = isDurationModality(modality);
  // The exercise's own distance unit (#4307) wins over the workout's switch.
  const ownUnit = ownDistanceUnit(exercise.exercise_snapshot);
  const distanceUnit = ownUnit ?? workoutDistanceUnit;
  const cardioForm =
    cardioFormEnabled &&
    rendersCardioEffortForm(exercise.exercise_snapshot, exercise.sets.length);
  // Vol/1RM/10RM are weight-derived and always empty on duration-like and
  // reps-only tables (both keep weight null); clamp the display to RPE, or
  // keep RIR when that's the chosen effort column. Never written back to the
  // shared preference.
  const weightDuration = isWeightDurationModality(modality);
  const weightDistance = isWeightDistanceModality(modality);
  // Loaded holds and carries log no reps, so volume and 1RM stay empty there too.
  const clampedToRpe = isMetricClampedToRpe(modality);
  // The per-set ramp only means something where sets carry a weight.
  const weightRampApplies = !durationLike && modality !== 'reps_only';
  const effectiveColumn = effectiveMetricColumn(metricColumn, modality);
  // Live, edit, and preview fetch the stats baseline so progression overload evaluates
  const shouldFetchStats = mode !== 'view' || Boolean(excludePresetEntryId);
  const { data: stats } = useExerciseStats(
    shouldFetchStats ? exercise.exercise_id : null,
    excludePresetEntryId,
    sourcePresetId
  );
  const lastSet = stats?.lastSet ?? null;
  const bestSet = stats?.bestSet ?? null;

  // PREVIOUS column source: the most recent prior session's sets, matched to
  // the current rows by position (Hevy-style).
  // Live, the captured snapshot completion uses; else the stats query.
  const { previousSessionSets, earlierSessions } = useLiveSessionHistory(
    exercise,
    stats,
    isLive
  );
  // Warm-ups pair with last time's warm-ups and working sets with its working
  // sets, so warm-ups added ahead of them do not take their history.
  const alignedPreviousSets = useMemo(
    () => alignPreviousSets(exercise.sets, previousSessionSets),
    [exercise.sets, previousSessionSets]
  );

  const progressionResult = useLiveProgression(
    exercise,
    previousSessionSets,
    weightUnit,
    isLive,
    earlierSessions
  );
  const {
    adaptiveAdjustment,
    adaptiveDeclined,
    suggestVariation,
    adaptiveOverridesProgression,
  } = useLiveAdaptive(exercise, isLive, progressionResult);

  // Apple-style collapsible progression settings (Preset Edit Mode)
  const [progressionEditorOpen, setProgressionEditorOpen] = useState(false);
  // Live workouts open the exercise's images full-screen from the thumbnail
  // (#1691); "View exercise" stays in the ⋯ menu. Other modes keep the
  // thumbnail → details behaviour.
  const [imageViewerOpen, setImageViewerOpen] = useState(false);
  const thumbImages = exercise.exercise_snapshot?.images ?? [];
  const opensImageViewer = isLive && thumbImages.length > 0;
  const [editMode, setEditMode] = useState<
    'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression'
  >(exercise.progression_mode ?? 'rep_goal');
  const [editRepGoal, setEditRepGoal] = useState<string>(
    exercise.rep_goal != null ? String(exercise.rep_goal) : ''
  );
  // Weight increments are stored kg and edited in the lifter's unit.
  const [editIncrementValue, setEditIncrementValue] = useState<string>(() =>
    exercise.increment_value == null
      ? ''
      : (exercise.increment_type === 'reps' &&
            exercise.progression_mode !== 'double_progression') ||
          exercise.progression_mode === 'step_load'
        ? String(exercise.increment_value)
        : formatIncrementForInput(exercise.increment_value, weightUnit)
  );
  // The amount is unsigned (decimal pads have no minus key); direction is a
  // separate toggle so back-off ramps are enterable on every keyboard.
  const [editRampIncrement, setEditRampIncrement] = useState<string>(() =>
    exercise.ramp_increment
      ? formatIncrementForInput(Math.abs(exercise.ramp_increment), weightUnit)
      : ''
  );
  const [editRampDown, setEditRampDown] = useState<boolean>(
    (exercise.ramp_increment ?? 0) < 0
  );

  const [editIncrementType, setEditIncrementType] = useState<'weight' | 'reps'>(
    exercise.increment_type ?? 'weight'
  );
  const [editEquipmentBrand, setEditEquipmentBrand] = useState<string>(
    exercise.equipment_brand ?? ''
  );
  // Failure handling and AMRAP bonus (#3834): empty = off / default.
  const [editFailuresAllowed, setEditFailuresAllowed] = useState<string>(() =>
    optionalText(exercise.failures_allowed)
  );
  const [editDeloadPercent, setEditDeloadPercent] = useState<string>(() =>
    optionalText(exercise.deload_percent)
  );
  const [editAmrapBonusReps, setEditAmrapBonusReps] = useState<string>(() =>
    optionalText(exercise.amrap_bonus_reps)
  );
  const [editAmrapBonusMultiplier, setEditAmrapBonusMultiplier] =
    useState<string>(() => optionalText(exercise.amrap_bonus_multiplier));
  // Double progression: empty range = 8 to 12 (the bottom always under the
  // top), empty step = 1.
  const [editRepRangeMin, setEditRepRangeMin] = useState<string>(() =>
    optionalText(exercise.rep_range_min)
  );
  const [editRepStep, setEditRepStep] = useState<string>(() =>
    optionalText(exercise.rep_step)
  );
  const isDoubleProgression = editMode === 'double_progression';
  const isWeightProgression =
    isDoubleProgression ||
    ((editMode === 'rep_goal' || editMode === 'fixed') &&
      editIncrementType === 'weight');
  // The machine comes with the card in forms, and from the preset captured at
  // start in a live workout (#3990); it replaces the free-text equipment.
  const liveConfig = useActiveWorkoutStore((s) =>
    isLive ? s.exerciseConfigs[String(exercise.id)] : undefined
  );
  const machine = exercise.machine ?? liveConfig?.machine ?? null;
  const machineSettingsEditor = useMachineSettingsEditor();
  const equipmentBrand =
    exercise.equipment_brand ?? liveConfig?.equipment_brand ?? null;
  const linkedMachineMissing =
    machines != null &&
    exercise.machine_id != null &&
    !machines.some((m) => m.id === exercise.machine_id);
  // Only a fresh list proves a deletion: clear that link so the save isn't
  // rejected. Until then a cached list may just not know the machine yet.
  const linkedMachineDeleted = machinesConfirmed && linkedMachineMissing;
  useEffect(() => {
    if (linkedMachineDeleted && onUpdateProgression) {
      onUpdateProgression(exercise.id, { machineId: null, machine: null });
    }
  }, [linkedMachineDeleted, onUpdateProgression, exercise.id]);
  const machineOptions = useMemo(
    () =>
      linkedMachineMissing && !linkedMachineDeleted && exercise.machine
        ? [exercise.machine, ...(machines ?? [])]
        : [...(machines ?? [])],
    [linkedMachineMissing, linkedMachineDeleted, exercise.machine, machines]
  );

  const handleCommitProgression = useCallback(
    (patch: ExerciseProgressionPatch) => {
      onUpdateProgression?.(exercise.id, patch);
    },
    [exercise.id, onUpdateProgression]
  );
  // A typed increment means kg-in-your-unit for weight and a count for reps;
  // re-stored whenever the mode changes what it means.
  const commitIncrementValue = useCallback(
    (text: string, mode: typeof editMode, type: 'weight' | 'reps') => {
      const num = parseDecimalInput(text);
      // Double progression always raises the weight, whatever type is stored.
      const isWeight =
        mode === 'double_progression' ||
        (mode !== 'step_load' && type === 'weight');
      // A Double preset saved with a rep type (by an older app or the API)
      // stores its weight step as weight from the first edit on, or the
      // server would read the kilograms as a whole number of reps.
      const normalizeType = mode === 'double_progression' && type !== 'weight';
      if (normalizeType) setEditIncrementType('weight');
      handleCommitProgression({
        ...(normalizeType ? { incrementType: 'weight' as const } : {}),
        incrementValue: isNaN(num)
          ? null
          : isWeight
            ? weightToKg(num, weightUnit)
            : num,
      });
    },
    [handleCommitProgression, weightUnit]
  );
  const commitRamp = useCallback(
    (text: string, down: boolean) => {
      const num = parseDecimalInput(text);
      handleCommitProgression({
        rampIncrement:
          isNaN(num) || num === 0
            ? null
            : weightToKg(down ? -num : num, weightUnit),
      });
    },
    [handleCommitProgression, weightUnit]
  );
  // Double progression: the bottom stays at least one rep under the top. A
  // bottom typed too high is held there; a top lowered under a set bottom
  // takes the bottom with it once the field is left.
  const parsedRepGoal = () => {
    const num = parseInt(editRepGoal, 10);
    return isNaN(num) ? null : num;
  };
  const commitRepRangeMin = (
    text: string,
    top: number | null
  ): number | null => {
    const bounded = boundedRepRangeMin(
      text.trim() ? parseInt(text, 10) : null,
      top
    );
    handleCommitProgression({ repRangeMin: bounded });
    return bounded;
  };

  // Typed text is kept while typing and stored bounded; on blur the field
  // shows the bounded value, so what is shown is what will be saved.
  const failureSettingInput = (
    field: FailureSettingField,
    text: string,
    setText: (value: string) => void
  ) => ({
    value: text,
    onChangeText: (val: string) => {
      setText(val);
      handleCommitProgression({ [field]: boundedSetting(val, field) });
    },
    onBlur: () => setText(optionalText(boundedSetting(text, field))),
  });
  const offPlaceholder = t('activeWorkout.progression.optionOff', {
    defaultValue: 'Off',
  });

  // Assumed (placeholder) weight/reps per row — live only.
  const assumedSetValues = useLiveAssumedSetValues(
    exercise,
    previousSessionSets,
    weightUnit,
    isLive,
    earlierSessions
  );
  // Ramp rounding for store-side resolution (lock-screen completes, the HUD)
  // follows the unit the rows render in.
  const setStoreWeightUnit = useActiveWorkoutStore((s) => s.setWeightUnit);
  useEffect(() => {
    if (isLive) setStoreWeightUnit(weightUnit);
  }, [isLive, weightUnit, setStoreWeightUnit]);

  useCaptureLiveHistory(
    exercise.exercise_id,
    stats,
    historyScopeSettled,
    isLive
  );

  // The set the plates graphic shows: the active one, else the first working
  // set, using the weight it would log (typed or assumed).
  const plateEquipment = exercise.exercise_snapshot?.equipment ?? null;
  const platesUsed = useUsesPlates(
    plateEquipment,
    machine,
    exercise.exercise_id
  );
  const showPlates = mode !== 'view' && !cardioForm && platesUsed;
  const plateTargetKgValue = useMemo(
    () =>
      showPlates
        ? plateTargetKg(exercise.sets, activeSetId, assumedSetValues)
        : null,
    [showPlates, exercise.sets, activeSetId, assumedSetValues]
  );

  const { bestDisplay, bestIsPr, bestText } = useExerciseBest(
    exercise,
    bestSet,
    prSetIds,
    weightUnit,
    isLive
  );

  // Chip-row calories: an editable field in edit mode (when the form wires a
  // handler), a read-only value in view mode. Live mode shows neither — the
  // value churns with every autosave recompute.
  const caloriesField = isEdit && onChangeCalories != null;
  const [caloriesEditing, setCaloriesEditing] = useState(false);
  const energyUnit = useEnergyUnit();
  // The draft stays in kcal; the field shows and takes the account's unit.
  const caloriesInput = useEnergyInputText(
    exercise.editCaloriesText ?? '',
    (text) => onChangeCalories?.(exercise.id, text)
  );
  const caloriesText =
    readOnly && exercise.calories_burned != null && exercise.calories_burned > 0
      ? String(roundedEnergy(exercise.calories_burned, energyUnit))
      : null;

  // Heart rate for this exercise, read-only: there is no UI for typing one,
  // it only ever arrives from a paired watch or a synced workout. Max is
  // appended in parentheses when it differs from the average, so a steady
  // effort reads as one number instead of the same one twice.
  // During a live workout, the newest reading the watch sent for this
  // exercise instead; the saved average only exists once the workout is.
  const liveBpm = useLiveHeartRate(isLive ? String(exercise.id) : null);
  // What measured it, when known: a live reading says so itself (the phone's
  // own reading is marked, the watch's is not); a saved one carries the entry's
  // `hr_source`, which stays empty for synced and older workouts.
  const liveHeartRateSource = useLiveHeartRateStore((s) =>
    s.reading?.source === 'phone' ? 'headphones' : 'watch'
  );
  const heartRateSource = readOnly
    ? (exercise.hr_source ?? null)
    : liveBpm != null
      ? liveHeartRateSource
      : null;
  const heartRateSourceLabel = heartRateSourceLabelFor(t, heartRateSource);
  // Live readings take the person's heart rate zone color, as on the watch.
  const liveZoneColor = useHeartRateZoneColor(liveBpm);
  const heartRateText = (() => {
    if (!readOnly) return liveBpm != null ? String(liveBpm) : null;
    const avg = exercise.avg_heart_rate;
    if (avg == null || avg <= 0) return null;
    const max = exercise.max_heart_rate;
    const avgRounded = Math.round(avg);
    const maxRounded = max != null && max > 0 ? Math.round(max) : null;
    return maxRounded != null && maxRounded !== avgRounded
      ? `${avgRounded} (${maxRounded})`
      : String(avgRounded);
  })();

  // Edit-only: seed the first still-empty set from "last time" once, when
  // stats arrive. Weight and reps fill independently — a null lastSet field
  // must not clobber a value the user already typed.
  const prefilledExerciseIdRef = useRef<string | null>(null);
  const firstSet = exercise.sets[0];
  const firstSetId = firstSet != null ? String(firstSet.id) : null;
  const firstSetWeightEmpty = firstSet != null && firstSet.weight == null;
  const firstSetRepsEmpty = firstSet != null && firstSet.reps == null;
  useEffect(() => {
    if (!isEdit || prefilledExerciseIdRef.current === exercise.exercise_id)
      return;
    if (!eligibleForPrefill || !lastSet || firstSetId == null) return;

    prefilledExerciseIdRef.current = exercise.exercise_id;
    const patch: ActiveSetPatch = {};
    if (firstSetWeightEmpty && lastSet.weight != null)
      patch.weight = lastSet.weight;
    if (firstSetRepsEmpty && lastSet.reps != null) patch.reps = lastSet.reps;
    if (Object.keys(patch).length > 0) onCommitField?.(firstSetId, patch);
  }, [
    isEdit,
    eligibleForPrefill,
    exercise.exercise_id,
    lastSet,
    firstSetId,
    firstSetWeightEmpty,
    firstSetRepsEmpty,
    onCommitField,
  ]);

  const isDone =
    exercise.sets.length > 0 &&
    exercise.sets.every((s) => completedSetIds[String(s.id)]);
  const anyComplete = exercise.sets.some((s) => completedSetIds[String(s.id)]);

  const rotation = useSharedValue(expanded ? 0 : -90);
  useEffect(() => {
    rotation.value = withTiming(expanded ? 0 : -90, { duration: 200 });
  }, [expanded, rotation]);
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${rotation.value}deg` }],
  }));

  const [hasRenderedCollapsed, setHasRenderedCollapsed] = useState(!expanded);
  if (!expanded && !hasRenderedCollapsed) setHasRenderedCollapsed(true);

  const metricAnchorRef = useRef<ViewInstance>(null);
  const openMetricMenu = () => {
    measureAnchoredMenuTrigger(metricAnchorRef.current, (anchor) =>
      onPressMetricHeader(anchor, clampedToRpe)
    );
  };

  const openOverflowMenu = () => onPressOverflow?.(exercise.id);
  const longPressMenu =
    isLive && onPressOverflow ? openOverflowMenu : undefined;

  const translateSetKey = useCallback(
    (id: string) => setRenderKeys?.[id] ?? id,
    [setRenderKeys]
  );
  const onActivateSetKeyed = useMemo(
    () =>
      onActivateSet
        ? (id: string, field: Exclude<SetInputField, 'rpe'>) =>
            onActivateSet(translateSetKey(id), field)
        : undefined,
    [onActivateSet, translateSetKey]
  );
  const onActivateRpeKeyed = useMemo(
    () =>
      onActivateRpe
        ? (id: string) => onActivateRpe(translateSetKey(id))
        : undefined,
    [onActivateRpe, translateSetKey]
  );
  const onLongPressSetKeyed = useMemo(
    () =>
      onLongPressSet
        ? (id: string) => onLongPressSet(translateSetKey(id))
        : undefined,
    [onLongPressSet, translateSetKey]
  );

  const thumb = (
    <View>
      <ExerciseThumb
        exercise={exercise}
        getImageSource={getImageSource}
        size={42}
      />
      {isDone && !isEdit && (
        <View className="absolute" style={{ right: -3, top: -3 }}>
          <CompletionCheck size={15} iconSize={9} />
        </View>
      )}
    </View>
  );

  if (!expanded) {
    const volumeKg = getExerciseVolumeKg(exercise, bodyWeightKg);
    const cardioParts: string[] = [];
    if (cardioForm) {
      const firstCardioSet = exercise.sets[0];
      if (firstCardioSet?.duration != null) {
        cardioParts.push(formatDurationSeconds(firstCardioSet.duration));
      }
      if (firstCardioSet?.distance != null) {
        const dist = formatLocalizedNumber(
          setDistanceFromKm(firstCardioSet.distance, distanceUnit),
          { maximumFractionDigits: 2 }
        );
        cardioParts.push(`${dist} ${setDistanceUnitLabel(distanceUnit)}`);
      }
    }
    const totalDurationSec = durationLike
      ? exercise.sets.reduce(
          (sum, s) =>
            sum +
            (effectiveSetDurationSec(
              { duration: s.duration ?? null, reps: s.reps },
              modality
            ) ?? 0),
          0
        )
      : 0;
    const detail = durationLike
      ? totalDurationSec > 0
        ? ` · ${formatDurationSeconds(totalDurationSec)}`
        : ''
      : volumeKg > 0
        ? ` · ${formatVolume(volumeKg, weightUnit)}`
        : '';
    const subtitle = cardioForm
      ? cardioParts.join(' · ')
      : readOnly || isEdit || anyComplete
        ? `${exercise.sets.length} sets${detail}`
        : `${exercise.sets.length} sets`;

    return (
      <View className="border-b border-border-subtle">
        <View className="flex-row items-center gap-3 px-2 py-3">
          <Pressable
            onPress={() => onToggleExpanded(exercise.id)}
            onLongPress={longPressMenu}
            accessible={false}
          >
            {thumb}
          </Pressable>
          <Pressable
            onPress={() => onToggleExpanded(exercise.id)}
            onLongPress={longPressMenu}
            hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel={t('activeWorkout.exercise.expand', {
              defaultValue: 'Expand {{name}}',
              name,
            })}
            className={
              stackSummary
                ? 'flex-1 self-stretch gap-1'
                : 'flex-1 self-stretch flex-row items-center gap-3'
            }
          >
            <View className={stackSummary ? undefined : 'flex-1 shrink'}>
              <Text
                numberOfLines={stackSummary ? undefined : 2}
                className={`text-base ${isDone ? 'text-text-secondary' : 'text-text-primary'}`}
              >
                {name}
              </Text>
              <ExerciseMachineLine
                machine={machine}
                equipmentBrand={equipmentBrand}
                showNotes={false}
              />
            </View>
            <View
              className={
                stackSummary
                  ? 'flex-row items-center gap-2'
                  : 'max-w-[60%] flex-row items-center gap-3'
              }
            >
              <Text
                className="shrink text-sm text-text-muted"
                style={{ fontVariant: ['tabular-nums'] }}
              >
                {subtitle}
              </Text>
              <Icon name="chevron-forward" size={16} color={textMuted} />
            </View>
          </Pressable>
        </View>
      </View>
    );
  }

  const workingSetNumbers = buildWorkingSetNumbers(exercise.sets);

  return (
    <View className="border-b border-border-subtle px-2 pt-3 pb-2">
      <View className="flex-row items-center gap-3">
        <Pressable
          onPress={
            opensImageViewer
              ? () => setImageViewerOpen(true)
              : onPressThumb
                ? () => onPressThumb(exercise.id)
                : undefined
          }
          accessible={opensImageViewer || onPressThumb != null}
          accessibilityRole={
            opensImageViewer || onPressThumb != null ? 'button' : undefined
          }
          accessibilityLabel={
            opensImageViewer
              ? t('activeWorkout.exercise.viewImages', {
                  defaultValue: 'View {{name}} images',
                  name,
                })
              : onPressThumb != null
                ? t('activeWorkout.exercise.viewDetails', {
                    defaultValue: 'View {{name}} details',
                    name,
                  })
                : undefined
          }
        >
          {thumb}
        </Pressable>
        {opensImageViewer ? (
          <ImageLightbox
            visible={imageViewerOpen}
            images={thumbImages}
            initialIndex={0}
            title={name}
            onClose={() => setImageViewerOpen(false)}
            getImageSource={getImageSource}
            autoPlay={false}
          />
        ) : null}
        {isLive && !readOnly ? machineSettingsEditor.modal : null}
        <Pressable
          onPress={() => onToggleExpanded(exercise.id)}
          onLongPress={longPressMenu}
          hitSlop={{ top: 10, bottom: 4 }}
          className="flex-1 self-stretch justify-center"
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.exercise.collapse', {
            defaultValue: 'Collapse {{name}}',
            name,
          })}
        >
          <Text
            numberOfLines={stacked ? undefined : 2}
            className="text-base font-semibold text-text-primary"
          >
            {name}
          </Text>
          <ExerciseMachineLine
            machine={machine}
            equipmentBrand={equipmentBrand}
            onEditSettings={
              isLive && !readOnly ? machineSettingsEditor.openEditor : undefined
            }
          />
        </Pressable>
        {!readOnly && (
          <Pressable
            onPress={openOverflowMenu}
            hitSlop={{ top: 10, bottom: 10, left: 6, right: 6 }}
            accessibilityRole="button"
            accessibilityLabel={t('activeWorkout.exercise.moreOptions', {
              defaultValue: 'More options for {{name}}',
              name,
            })}
            className="p-1"
          >
            <Icon name="ellipsis-horizontal" size={18} color={textMuted} />
          </Pressable>
        )}
        <Pressable
          onPress={() => onToggleExpanded(exercise.id)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.exercise.collapse', {
            defaultValue: 'Collapse {{name}}',
            name,
          })}
          className="p-1"
        >
          <Animated.View style={chevronStyle}>
            <Icon name="chevron-down" size={18} color={textMuted} />
          </Animated.View>
        </Pressable>
      </View>

      <Animated.View
        entering={hasRenderedCollapsed ? FadeInDown.duration(200) : undefined}
        exiting={FadeOutUp.duration(150)}
      >
        {/* Apple-Style Modern Progression Configuration (Preset Edit Mode) */}
        {isEdit && onUpdateProgression != null && (
          <View className="mt-2 mb-1 px-1">
            {machines != null && (
              <View className="mb-2" testID="exercise-machine-picker">
                <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                  {t('machines.machine', { defaultValue: 'Machine' })}
                </Text>
                <View className="flex-row flex-wrap gap-1.5">
                  {[
                    {
                      id: null,
                      title: t('machines.noMachine', {
                        defaultValue: 'No machine',
                      }),
                    },
                    ...machineOptions.map((option) => ({
                      id: option.id,
                      title: gymMachineTitle(option),
                    })),
                  ].map((option) => {
                    const selected =
                      (exercise.machine_id ?? null) === option.id;
                    return (
                      <Pressable
                        key={option.id ?? 'none'}
                        onPress={() => {
                          const picked =
                            option.id == null
                              ? null
                              : (machineOptions.find(
                                  (m) => m.id === option.id
                                ) ?? null);
                          handleCommitProgression({
                            machineId: option.id,
                            machine: picked
                              ? {
                                  id: picked.id,
                                  name: picked.name,
                                  label: picked.label,
                                  brand: picked.brand,
                                  notes: picked.notes,
                                  // The plate calculator loads a plate-loaded
                                  // machine at once, as after a reload.
                                  plate_loaded: picked.plate_loaded,
                                  base_weight_kg: picked.base_weight_kg,
                                  weight_horns: picked.weight_horns,
                                }
                              : null,
                          });
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={option.title}
                        className={`px-2.5 py-1.5 rounded-lg border ${
                          selected
                            ? 'bg-accent-primary/15 border-accent-primary'
                            : 'bg-raised border-border-subtle'
                        }`}
                      >
                        <Text
                          numberOfLines={1}
                          className={`text-xs ${
                            selected
                              ? 'font-semibold text-text-primary'
                              : 'text-text-secondary'
                          }`}
                        >
                          {option.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}
            <Pressable
              onPress={() => setProgressionEditorOpen((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={t(
                'activeWorkout.progression.toggleSettings',
                {
                  defaultValue: 'Toggle progression settings',
                }
              )}
              className="flex-row items-center justify-between px-3 py-2 rounded-lg bg-surface border border-border-subtle"
            >
              <View className="flex-row items-center gap-2 flex-1 mr-2">
                <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                  {t('activeWorkout.progression.title', {
                    defaultValue: 'Progression',
                  })}
                </Text>
                <Text
                  numberOfLines={1}
                  className="text-xs font-medium text-text-primary flex-1"
                >
                  {editMode === 'manual'
                    ? t('activeWorkout.progression.manualOff', {
                        defaultValue: 'Manual (Off)',
                      })
                    : isDoubleProgression
                      ? t('activeWorkout.progression.doubleSummary', {
                          defaultValue:
                            'Double · {{min}}–{{max}} reps · +{{value}} {{unit}}',
                          min:
                            editRepRangeMin ||
                            String(
                              doubleProgressionBottom(parsedRepGoal(), null)
                            ),
                          max:
                            editRepGoal ||
                            String(DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.max),
                          value: editIncrementValue,
                          unit: weightUnit,
                        })
                      : editMode === 'fixed'
                        ? t('activeWorkout.progression.fixedSummary', {
                            defaultValue: 'Fixed Target · +{{value}} {{unit}}',
                            value: editIncrementValue,
                            unit: weightUnit,
                          })
                        : editMode === 'step_load'
                          ? t('activeWorkout.progression.stepLoadSummary', {
                              defaultValue:
                                'Step-Load · {{reps}} reps · +{{value}} reps',
                              reps: editRepGoal || '–',
                              value: editIncrementValue,
                            })
                          : t('activeWorkout.progression.repGoalSummary', {
                              defaultValue:
                                'Rep Goal · {{reps}} reps · +{{value}} {{unit}}',
                              reps: editRepGoal || '–',
                              value: editIncrementValue,
                              unit: weightUnit,
                            })}
                </Text>
              </View>
              <Icon
                name={progressionEditorOpen ? 'chevron-up' : 'chevron-down'}
                size={14}
                color={textMuted}
              />
            </Pressable>

            {progressionEditorOpen && (
              <View className="mt-2 p-3 rounded-xl bg-surface border border-border-subtle gap-3">
                <View>
                  <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1.5">
                    {t('activeWorkout.progression.overloadMode', {
                      defaultValue: 'Overload Mode',
                    })}
                  </Text>
                  <View className="flex-row bg-raised rounded-lg p-0.5 border border-border-subtle">
                    {(
                      [
                        {
                          key: 'rep_goal',
                          label: t('activeWorkout.progression.modeRepGoal', {
                            defaultValue: 'Rep Goal',
                          }),
                        },
                        {
                          key: 'fixed',
                          label: t('activeWorkout.progression.modeFixed', {
                            defaultValue: 'Fixed',
                          }),
                        },
                        {
                          key: 'step_load',
                          label: t('activeWorkout.progression.modeStepLoad', {
                            defaultValue: 'Step-Load',
                          }),
                        },
                        {
                          key: 'double_progression',
                          label: t('activeWorkout.progression.modeDouble', {
                            defaultValue: 'Double',
                          }),
                        },
                        {
                          key: 'manual',
                          label: t('activeWorkout.progression.modeOff', {
                            defaultValue: 'Off',
                          }),
                        },
                      ] as const
                    ).map((tab) => {
                      const isActive = editMode === tab.key;
                      return (
                        <Pressable
                          key={tab.key}
                          onPress={() => {
                            setEditMode(tab.key);
                            // Step-load always raises reps; double
                            // progression always ends in a weight increase.
                            const newIncType =
                              tab.key === 'step_load'
                                ? 'reps'
                                : tab.key === 'double_progression'
                                  ? 'weight'
                                  : editIncrementType;
                            setEditIncrementType(newIncType);
                            handleCommitProgression({
                              progressionMode: tab.key,
                              incrementType: newIncType,
                            });
                            if (tab.key === 'double_progression') {
                              // A total rep goal (24 for 3 x 8) is no top of a
                              // per-set range: start from the default range. A
                              // kept per-set target becomes the top, held at 2
                              // or more, and a kept bottom stays under it, so
                              // the preset saves without touching the fields.
                              if (
                                editMode === 'rep_goal' ||
                                editMode === 'step_load'
                              ) {
                                setEditRepGoal('');
                                setEditRepRangeMin('');
                                handleCommitProgression({
                                  repGoal: null,
                                  repRangeMin: null,
                                });
                              } else {
                                const kept = parsedRepGoal();
                                const top = boundedDoubleProgressionTop(kept);
                                if (top !== kept) {
                                  setEditRepGoal(optionalText(top));
                                  handleCommitProgression({ repGoal: top });
                                }
                                if (editRepRangeMin.trim()) {
                                  setEditRepRangeMin(
                                    optionalText(
                                      commitRepRangeMin(editRepRangeMin, top)
                                    )
                                  );
                                }
                              }
                            }
                            commitIncrementValue(
                              editIncrementValue,
                              tab.key,
                              newIncType
                            );
                          }}
                          className={`flex-1 py-1.5 rounded-md items-center justify-center ${
                            isActive ? 'bg-surface shadow-sm' : ''
                          }`}
                        >
                          <Text
                            className={`text-xs font-medium ${
                              isActive
                                ? 'text-text-primary font-semibold'
                                : 'text-text-muted'
                            }`}
                          >
                            {tab.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                {editMode !== 'manual' && (
                  <View className="flex-row items-center gap-3">
                    <View className="flex-1">
                      <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                        {isDoubleProgression
                          ? t('activeWorkout.progression.repRange', {
                              defaultValue: 'Rep Range / Set',
                            })
                          : editMode === 'fixed'
                            ? t('activeWorkout.progression.targetRepsPerSet', {
                                defaultValue: 'Target Reps / Set',
                              })
                            : t('activeWorkout.progression.targetRepsTotal', {
                                defaultValue: 'Target Reps (Total)',
                              })}
                      </Text>
                      <View className="flex-row items-center gap-1">
                        {isDoubleProgression && (
                          <>
                            <View className="flex-1">
                              <FormInput
                                value={editRepRangeMin}
                                onChangeText={(val) => {
                                  setEditRepRangeMin(val);
                                  commitRepRangeMin(val, parsedRepGoal());
                                }}
                                onBlur={() =>
                                  setEditRepRangeMin(
                                    optionalText(
                                      commitRepRangeMin(
                                        editRepRangeMin,
                                        parsedRepGoal()
                                      )
                                    )
                                  )
                                }
                                keyboardType="number-pad"
                                accessibilityLabel={t(
                                  'activeWorkout.progression.repRangeMin',
                                  { defaultValue: 'Bottom of the range' }
                                )}
                                placeholder={String(
                                  doubleProgressionBottom(parsedRepGoal(), null)
                                )}
                                style={{
                                  height: 38,
                                  fontSize: 14,
                                  paddingHorizontal: 10,
                                }}
                              />
                            </View>
                            <Text className="text-xs text-text-muted">–</Text>
                          </>
                        )}
                        <View className="flex-1">
                          <FormInput
                            value={editRepGoal}
                            onChangeText={(val) => {
                              setEditRepGoal(val);
                              const num = parseInt(val, 10);
                              handleCommitProgression({
                                repGoal: isNaN(num) ? null : num,
                              });
                            }}
                            onBlur={() => {
                              if (!isDoubleProgression) return;
                              // The top needs room for a range (2 or more);
                              // a bottom set above the new top goes with it.
                              const typed = parsedRepGoal();
                              const top = boundedDoubleProgressionTop(typed);
                              if (top !== typed) {
                                setEditRepGoal(optionalText(top));
                                handleCommitProgression({ repGoal: top });
                              }
                              if (editRepRangeMin.trim()) {
                                setEditRepRangeMin(
                                  optionalText(
                                    commitRepRangeMin(editRepRangeMin, top)
                                  )
                                );
                              }
                            }}
                            keyboardType="number-pad"
                            accessibilityLabel={
                              isDoubleProgression
                                ? t('activeWorkout.progression.repRangeMax', {
                                    defaultValue: 'Top of the range',
                                  })
                                : undefined
                            }
                            placeholder={
                              isDoubleProgression
                                ? String(
                                    DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.max
                                  )
                                : editMode === 'fixed'
                                  ? '8'
                                  : '75'
                            }
                            style={{
                              height: 38,
                              fontSize: 14,
                              paddingHorizontal: 10,
                            }}
                          />
                        </View>
                      </View>
                    </View>

                    <View className="flex-1">
                      <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                        {editMode === 'step_load' ||
                        (editIncrementType === 'reps' && !isDoubleProgression)
                          ? t('activeWorkout.progression.incrementReps', {
                              defaultValue: 'Increment (Reps)',
                            })
                          : t('activeWorkout.progression.incrementWeight', {
                              defaultValue: 'Increment ({{unit}})',
                              unit: weightUnit,
                            })}
                      </Text>
                      <FormInput
                        value={editIncrementValue}
                        onChangeText={(val) => {
                          setEditIncrementValue(val);
                          commitIncrementValue(
                            val,
                            editMode,
                            editIncrementType
                          );
                        }}
                        keyboardType="decimal-pad"
                        placeholder={weightUnit === 'lbs' ? '5' : '2.5'}
                        style={{
                          height: 38,
                          fontSize: 14,
                          paddingHorizontal: 10,
                        }}
                      />
                    </View>
                  </View>
                )}

                {isDoubleProgression && (
                  <View>
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                      {t('activeWorkout.progression.repStep', {
                        defaultValue: 'Rep step / session',
                      })}
                    </Text>
                    <FormInput
                      {...failureSettingInput(
                        'repStep',
                        editRepStep,
                        setEditRepStep
                      )}
                      keyboardType="number-pad"
                      accessibilityLabel={t(
                        'activeWorkout.progression.repStep',
                        { defaultValue: 'Rep step / session' }
                      )}
                      placeholder={String(DEFAULT_DOUBLE_PROGRESSION_REP_STEP)}
                      style={{
                        height: 38,
                        fontSize: 14,
                        paddingHorizontal: 10,
                      }}
                    />
                    <Text className="mt-1 text-[11px] text-text-muted">
                      {t('activeWorkout.progression.repStepHint', {
                        defaultValue:
                          'Reps go up at most to the top of the range. RPE and RIR are saved for your reports but do not change these suggestions.',
                      })}
                    </Text>
                  </View>
                )}

                {/* Failure handling and AMRAP bonus (#3834): weight
                    progression only; empty is off */}
                {isWeightProgression && (
                  <View className="gap-2">
                    <View className="flex-row items-end gap-3">
                      <View className="flex-1">
                        <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                          {t('activeWorkout.progression.deloadAfterMisses', {
                            defaultValue: 'Misses before deload',
                          })}
                        </Text>
                        <FormInput
                          {...failureSettingInput(
                            'failuresAllowed',
                            editFailuresAllowed,
                            setEditFailuresAllowed
                          )}
                          keyboardType="number-pad"
                          accessibilityLabel={t(
                            'activeWorkout.progression.deloadAfterMisses',
                            {
                              defaultValue: 'Misses before deload',
                            }
                          )}
                          placeholder={offPlaceholder}
                          style={{
                            height: 38,
                            fontSize: 14,
                            paddingHorizontal: 10,
                          }}
                        />
                      </View>
                      <View className="flex-1">
                        <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                          {t('activeWorkout.progression.deloadPercent', {
                            defaultValue: 'Deload %',
                          })}
                        </Text>
                        <FormInput
                          {...failureSettingInput(
                            'deloadPercent',
                            editDeloadPercent,
                            setEditDeloadPercent
                          )}
                          keyboardType="decimal-pad"
                          accessibilityLabel={t(
                            'activeWorkout.progression.deloadPercent',
                            {
                              defaultValue: 'Deload %',
                            }
                          )}
                          placeholder={String(
                            defaultDeloadPercentFor(editMode)
                          )}
                          style={{
                            height: 38,
                            fontSize: 14,
                            paddingHorizontal: 10,
                          }}
                        />
                      </View>
                    </View>
                    <View className="flex-row items-end gap-3">
                      <View className="flex-1">
                        <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                          {t('activeWorkout.progression.amrapBonusReps', {
                            defaultValue: 'AMRAP bonus at reps',
                          })}
                        </Text>
                        <FormInput
                          {...failureSettingInput(
                            'amrapBonusReps',
                            editAmrapBonusReps,
                            setEditAmrapBonusReps
                          )}
                          keyboardType="number-pad"
                          accessibilityLabel={t(
                            'activeWorkout.progression.amrapBonusReps',
                            {
                              defaultValue: 'AMRAP bonus at reps',
                            }
                          )}
                          placeholder={offPlaceholder}
                          style={{
                            height: 38,
                            fontSize: 14,
                            paddingHorizontal: 10,
                          }}
                        />
                      </View>
                      <View className="flex-1">
                        <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                          {t('activeWorkout.progression.amrapBonusMultiplier', {
                            defaultValue: 'Increment multiple',
                          })}
                        </Text>
                        <FormInput
                          {...failureSettingInput(
                            'amrapBonusMultiplier',
                            editAmrapBonusMultiplier,
                            setEditAmrapBonusMultiplier
                          )}
                          keyboardType="decimal-pad"
                          accessibilityLabel={t(
                            'activeWorkout.progression.amrapBonusMultiplier',
                            {
                              defaultValue: 'Increment multiple',
                            }
                          )}
                          placeholder={String(DEFAULT_AMRAP_BONUS_MULTIPLIER)}
                          style={{
                            height: 38,
                            fontSize: 14,
                            paddingHorizontal: 10,
                          }}
                        />
                      </View>
                    </View>
                    <Text className="text-[11px] text-text-muted">
                      {isDoubleProgression
                        ? t('activeWorkout.progression.failureHintDouble', {
                            defaultValue:
                              'Missed: a set below the bottom, or no more reps than last time at this weight. After more misses in a row than allowed, the next session drops by the deload % (5% if empty) and the reps keep climbing. An AMRAP (or failure) last set reaching the bonus reps multiplies the next increase (2× if empty).',
                          })
                        : t('activeWorkout.progression.failureHint', {
                            defaultValue:
                              'A missed session holds the weight; once more sessions in a row miss than allowed, the next one drops by the deload % (10% if empty). An AMRAP (or failure) last set reaching the bonus reps multiplies the next increase (2× if empty).',
                          })}
                    </Text>
                  </View>
                )}

                {weightRampApplies && (
                  <View>
                    <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                      {t('activeWorkout.progression.rampTitle', {
                        defaultValue: 'Add per set (this workout)',
                      })}
                    </Text>
                    <View className="flex-row items-center gap-2">
                      <View className="flex-row bg-raised rounded-lg p-0.5 border border-border-subtle">
                        {(
                          [
                            {
                              down: false,
                              label: t('activeWorkout.progression.rampUp', {
                                defaultValue: 'Up',
                              }),
                            },
                            {
                              down: true,
                              label: t('activeWorkout.progression.rampDown', {
                                defaultValue: 'Down',
                              }),
                            },
                          ] as const
                        ).map((option) => {
                          const isActive = editRampDown === option.down;
                          return (
                            <Pressable
                              key={option.label}
                              onPress={() => {
                                setEditRampDown(option.down);
                                commitRamp(editRampIncrement, option.down);
                              }}
                              accessibilityRole="button"
                              accessibilityState={{ selected: isActive }}
                              className={`px-3 py-1.5 rounded-md items-center justify-center ${
                                isActive ? 'bg-surface shadow-sm' : ''
                              }`}
                            >
                              <Text
                                className={`text-xs font-medium ${
                                  isActive
                                    ? 'text-text-primary font-semibold'
                                    : 'text-text-muted'
                                }`}
                              >
                                {option.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                      <View className="flex-1">
                        <FormInput
                          value={editRampIncrement}
                          onChangeText={(val) => {
                            setEditRampIncrement(val);
                            commitRamp(val, editRampDown);
                          }}
                          keyboardType="decimal-pad"
                          accessibilityLabel={t(
                            'activeWorkout.progression.rampAmountLabel',
                            {
                              defaultValue: 'Weight added per set ({{unit}})',
                              unit: weightUnit,
                            }
                          )}
                          placeholder={t(
                            'activeWorkout.progression.rampPlaceholder',
                            {
                              defaultValue: 'Off ({{unit}})',
                              unit: weightUnit,
                            }
                          )}
                          style={{
                            height: 38,
                            fontSize: 14,
                            paddingHorizontal: 10,
                          }}
                        />
                      </View>
                    </View>
                    <Text className="text-[11px] text-text-muted mt-1">
                      {t('activeWorkout.progression.rampHint', {
                        defaultValue:
                          'Each working set after the first pre-fills this much heavier (or lighter) in the same workout. Warm-up and drop sets are skipped.',
                      })}
                    </Text>
                  </View>
                )}

                <View>
                  <Text className="text-[10px] font-semibold uppercase tracking-wider text-text-muted mb-1">
                    {t('activeWorkout.progression.equipmentBrand', {
                      defaultValue: 'Equipment / Machine Brand',
                    })}
                  </Text>
                  <FormInput
                    value={editEquipmentBrand}
                    onChangeText={(val) => {
                      setEditEquipmentBrand(val);
                      handleCommitProgression({
                        equipmentBrand: val.trim() || null,
                      });
                    }}
                    autoCapitalize="words"
                    placeholder={t(
                      'activeWorkout.progression.equipmentBrandPlaceholder',
                      { defaultValue: 'e.g. Hammer Strength, Cable Stack' }
                    )}
                    style={{ height: 38, fontSize: 14, paddingHorizontal: 10 }}
                  />
                </View>
              </View>
            )}
          </View>
        )}

        {/* What the chosen gym cannot do; the exercise itself stays. */}
        {isLive && !readOnly && (
          <GymFitNotice
            entryId={String(exercise.id)}
            exerciseName={exercise.exercise_snapshot?.name ?? ''}
            equipment={exercise.exercise_snapshot?.equipment}
            onSwap={
              onSeeAlternatives
                ? () => onSeeAlternatives(String(exercise.id))
                : undefined
            }
          />
        )}

        {/* Adaptive coaching (#1560): why today's suggestion changed */}
        {isLive && (
          <AdaptiveSuggestionBanner
            adjustment={adaptiveAdjustment}
            declined={adaptiveDeclined}
            suggestVariation={suggestVariation}
            onDecline={() =>
              useActiveWorkoutStore
                .getState()
                .setAdaptiveDeclined(String(exercise.id), true)
            }
            onRestore={() =>
              useActiveWorkoutStore
                .getState()
                .setAdaptiveDeclined(String(exercise.id), false)
            }
            onSeeAlternatives={
              onSeeAlternatives
                ? () => onSeeAlternatives(String(exercise.id))
                : undefined
            }
          />
        )}

        {/* Live Progression Overload Banner — replaced by the adaptive one
            when feedback cancelled or changed the increase it describes */}
        {isLive && progressionResult && !adaptiveOverridesProgression && (
          <ProgressionHintBanner
            result={progressionResult}
            unitLabel={unitLabel}
          />
        )}

        {!readOnly &&
          onCommitExerciseNote != null &&
          (!!exercise.notes || noteEditorOpen) && (
            <View className="mt-2 px-1">
              <WorkoutNotesField
                value={exercise.notes}
                onCommit={(text) => onCommitExerciseNote(exercise.id, text)}
                label=""
                placeholder={t('activeWorkout.exercise.notePlaceholder', {
                  defaultValue: 'Add a note for this exercise…',
                })}
                accessibilityLabel={t('activeWorkout.exercise.notesFor', {
                  defaultValue: 'Notes for {{name}}',
                  name,
                })}
              />
            </View>
          )}
        {readOnly && !!exercise.notes && (
          <View className="mt-2 px-1">
            <Text
              className="text-sm text-text-secondary"
              accessibilityLabel={t('activeWorkout.exercise.notesFor', {
                defaultValue: 'Notes for {{name}}',
                name,
              })}
            >
              {exercise.notes}
            </Text>
          </View>
        )}

        {((showRestChip && !cardioForm) ||
          showPlates ||
          bestDisplay != null ||
          caloriesField ||
          caloriesText != null ||
          heartRateText != null) && (
          <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1 mt-2 mb-1 px-1">
            {showRestChip && !cardioForm && (
              <RestPeriodChip
                value={exercise.sets[0]?.rest_time}
                values={exercise.sets.map((set) => set.rest_time)}
                readOnly={readOnly}
                measuredRests={measuredRests}
                onPress={
                  readOnly
                    ? undefined
                    : () =>
                        onPressRestChip?.(
                          exercise.id,
                          exercise.sets[0]?.rest_time ?? null
                        )
                }
              />
            )}
            {caloriesField &&
              (caloriesEditing ? (
                <View className="flex-row items-center gap-1">
                  <Icon name="flame" size={14} color={accentPrimary} />
                  <FormInput
                    value={caloriesInput.text}
                    onChangeText={caloriesInput.onChangeText}
                    onBlur={() => setCaloriesEditing(false)}
                    keyboardType="decimal-pad"
                    autoFocus
                    selectTextOnFocus
                    placeholder="–"
                    accessibilityLabel={t(
                      'activeWorkout.exercise.caloriesFor',
                      { defaultValue: 'Calories burned for {{name}}', name }
                    )}
                    className="text-center"
                    style={{
                      paddingTop: 4,
                      paddingBottom: 4,
                      paddingLeft: 6,
                      paddingRight: 6,
                      fontSize: 14,
                      lineHeight: 18,
                      minWidth: 52,
                    }}
                  />
                  <Text className="text-sm text-text-secondary">
                    {energyUnitLabel(energyUnit, t)}
                  </Text>
                </View>
              ) : (
                <Pressable
                  onPress={() => setCaloriesEditing(true)}
                  className="flex-row items-center gap-1"
                  hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={t(
                    'activeWorkout.exercise.editCaloriesFor',
                    { defaultValue: 'Edit calories burned for {{name}}', name }
                  )}
                >
                  <Icon name="flame" size={14} color={accentPrimary} />
                  <Text className="text-sm" style={{ color: accentPrimary }}>
                    {caloriesInput.text !== '' ? caloriesInput.text : '–'}{' '}
                    {energyUnitLabel(energyUnit, t)}
                  </Text>
                  <Icon name="chevron-down" size={10} color={accentPrimary} />
                </Pressable>
              ))}
            {caloriesText != null && (
              <View className="flex-row items-center">
                <Icon name="flame" size={14} color={activeEnergyColor} />
                <Text className="text-sm text-text-secondary ml-1">
                  {caloriesText} {energyUnitLabel(energyUnit, t)}
                </Text>
              </View>
            )}
            {heartRateText != null && (
              <ExerciseHeartRateChip
                text={heartRateText}
                color={
                  !readOnly ? (liveZoneColor ?? heartRateColor) : heartRateColor
                }
                valueColor={
                  !readOnly ? (liveZoneColor ?? undefined) : undefined
                }
                sourceLabel={heartRateSourceLabel}
                accessibilityLabel={
                  readOnly
                    ? t('activeWorkout.exercise.heartRateFor', {
                        defaultValue: 'Average heart rate for {{name}}',
                        name,
                      })
                    : t('activeWorkout.exercise.liveHeartRateFor', {
                        defaultValue: 'Current heart rate for {{name}}',
                        name,
                      })
                }
              />
            )}
            {showPlates && plateTargetKgValue != null && (
              <PlateBarGraphic
                targetWeight={storedWeightInUnit(
                  plateTargetKgValue,
                  weightUnit
                )}
                weightUnit={weightUnit}
                // The account's unit when this exercise is switched, so the
                // graphic loads the same plates as the calculator (#4049).
                preferredWeightUnit={
                  unitSwitched?.weight
                    ? weightUnit === 'kg'
                      ? 'lbs'
                      : 'kg'
                    : undefined
                }
                equipment={plateEquipment}
                machine={machine}
                exerciseId={exercise.exercise_id}
              />
            )}
            {bestDisplay != null && (
              <View
                className="flex-row items-center"
                accessibilityLabel={t('activeWorkout.exercise.best', {
                  defaultValue: 'Best {{value}}',
                  value: bestText,
                })}
              >
                <Icon
                  name="trophy-outline"
                  size={14}
                  color={bestIsPr ? prColor : textMuted}
                />
                <Text
                  className="text-sm ml-1"
                  style={{
                    color: bestIsPr ? prColor : textSecondary,
                    fontVariant: ['tabular-nums'],
                  }}
                >
                  {bestText}
                </Text>
              </View>
            )}
          </View>
        )}

        {cardioForm && (
          <CardioEffortForm
            set={exercise.sets[0] ?? null}
            exerciseName={name}
            mode={mode}
            distanceUnit={distanceUnit}
            onSwitchUnit={
              readOnly || ownUnit != null ? undefined : onSwitchUnit
            }
            unitSwitched={unitSwitched?.distance}
            assumed={assumedSetValues?.[0] ?? null}
            state={((): SetRowState => {
              const set = exercise.sets[0];
              if (set == null) return 'upcoming';
              if (completedSetIds[String(set.id)]) return 'done';
              return String(set.id) === activeSetId ? 'current' : 'upcoming';
            })()}
            renderKey={
              exercise.sets[0] != null
                ? translateSetKey(String(exercise.sets[0].id))
                : undefined
            }
            onCommitField={onCommitField}
            onComplete={isLive ? onComplete : undefined}
            onUncomplete={isLive ? onUncomplete : undefined}
            onActivateSet={onActivateSetKeyed}
            onRegisterAccessoryHandle={onRegisterAccessoryHandle}
          />
        )}
        {cardioForm && exercise.sets[0] != null && (
          <CardioSetTargets
            set={exercise.sets[0]}
            mode={mode}
            distanceUnit={distanceUnit}
            accountDistanceUnit={workoutDistanceUnit}
            exerciseName={name}
            onCommitField={onCommitField}
            onCommitTargets={onCommitCardioTargets}
          />
        )}

        {!cardioForm && isBodyweightModality(modality) && (
          <BodyweightBanner
            bodyWeightKg={bodyWeightKg}
            weightUnit={weightUnit}
          />
        )}

        {!cardioForm && exercise.sets.length > 0 && (
          <View
            testID="workout-set-header"
            onLayout={measureSets}
            className={
              stacked
                ? 'flex-row flex-wrap items-center justify-center gap-3 px-1 py-1.5'
                : 'flex-row items-center px-1 py-1.5'
            }
          >
            {!stacked && (
              <>
                <Text
                  className={`${durationLike ? 'flex-1' : 'w-9'} text-center text-xs font-semibold uppercase text-text-muted`}
                >
                  {t('workout.set', { defaultValue: 'Set' })}
                </Text>
                {!readOnly && (
                  <Text
                    className={`${durationLike ? 'flex-1' : 'flex-1 max-w-20'} text-center text-xs font-semibold uppercase text-text-muted`}
                  >
                    {t('workout.prev', { defaultValue: 'Prev' })}
                  </Text>
                )}
              </>
            )}
            {durationLike ? (
              !stacked && (
                <>
                  <Text className="flex-1 text-center text-xs font-semibold uppercase text-text-muted">
                    {t('workout.sec', { defaultValue: 'Sec' })}
                  </Text>
                  {(readOnly || isLive) && modality === 'duration_distance' && (
                    <Text className="flex-1 text-center text-xs font-semibold uppercase text-text-muted">
                      {setDistanceUnitLabel(distanceUnit)}
                    </Text>
                  )}
                </>
              )
            ) : (
              <>
                {modality !== 'reps_only' &&
                  (onSwitchUnit && !readOnly ? (
                    <UnitChip
                      kind="weight"
                      weightUnit={weightUnit}
                      distanceUnit={workoutDistanceUnit}
                      carry={weightDistance}
                      switched={unitSwitched?.weight ?? false}
                      onPress={() => onSwitchUnit('weight')}
                      className={stacked ? undefined : 'w-16'}
                    />
                  ) : (
                    !stacked && (
                      <Text
                        className={`${readOnly ? 'flex-1' : 'w-16'} text-center text-xs font-semibold uppercase text-text-muted`}
                      >
                        {unitLabel}
                      </Text>
                    )
                  ))}
                {weightDistance && onSwitchUnit && !readOnly ? (
                  <UnitChip
                    kind="distance"
                    weightUnit={weightUnit}
                    distanceUnit={workoutDistanceUnit}
                    carry
                    switched={unitSwitched?.distance ?? false}
                    onPress={() => onSwitchUnit('distance')}
                    className={stacked ? undefined : 'flex-1'}
                  />
                ) : (
                  !stacked && (
                    <Text className="flex-1 text-center text-xs font-semibold uppercase text-text-muted">
                      {weightDuration
                        ? t('workout.sec', { defaultValue: 'Sec' })
                        : weightDistance
                          ? setDistanceUnitLabel(distanceUnit, modality)
                          : t('workout.reps', { defaultValue: 'Reps' })}
                    </Text>
                  )
                )}
              </>
            )}
            <View
              ref={metricAnchorRef}
              collapsable={false}
              className={
                stacked ? 'max-w-full items-center' : 'w-14 items-center'
              }
            >
              <Pressable
                onPress={openMetricMenu}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t('activeWorkout.exercise.changeMetric', {
                  defaultValue: 'Change metric column',
                })}
                className="flex-row items-center gap-0.5"
              >
                <Text
                  className="shrink text-xs font-semibold uppercase"
                  style={{ color: accentPrimary }}
                >
                  {metricColumnLabel(effectiveColumn)}
                </Text>
                <Icon name="chevron-down" size={10} color={accentPrimary} />
              </Pressable>
            </View>
            {!stacked && <View className="w-10" />}
          </View>
        )}

        {!cardioForm &&
          exercise.sets.map((set, index) => {
            const setId = String(set.id);
            const renderKey = setRenderKeys?.[setId] ?? setId;
            const state = isEdit
              ? setId === activeSetId
                ? 'current'
                : 'upcoming'
              : completedSetIds[setId]
                ? 'done'
                : setId === activeSetId
                  ? 'current'
                  : 'upcoming';
            const nextSet = exercise.sets[index + 1];
            const isFocusedRow = isLive && focusedSetKey === renderKey;
            // Only the row holding the keyboard reads activeField (the edit
            // cursor row, or live's tap-focused row); the rest get a stable
            // undefined so a field move does not re-render them.
            const ownsActiveField = isEdit
              ? setId === activeSetId
              : isFocusedRow;

            // In preview mode ('view'), display the calculated progression weight if goal was hit
            const effectiveSet = set;

            return (
              <React.Fragment key={renderKey}>
                <ActiveWorkoutSetRow
                  set={effectiveSet}
                  modality={modality}
                  loadConvention={exercise.exercise_snapshot?.load_convention}
                  bodyweightPercentage={
                    exercise.exercise_snapshot?.bodyweight_percentage
                  }
                  bodyWeightKg={bodyWeightKg}
                  distanceUnit={distanceUnit}
                  renderKey={renderKey}
                  displayNumber={workingSetNumbers[index]}
                  state={state}
                  metricColumn={effectiveColumn}
                  stackedMetricLabel={
                    stacked ? metricColumnLabel(effectiveColumn) : undefined
                  }
                  weightUnit={weightUnit}
                  previousSet={
                    readOnly ? undefined : (alignedPreviousSets[index] ?? null)
                  }
                  assumed={assumedSetValues?.[index] ?? null}
                  mode={mode}
                  onComplete={onComplete}
                  onUncomplete={onUncomplete}
                  onCommitField={onCommitField}
                  onDelete={onDeleteSet}
                  onLongPress={onLongPressSetKeyed}
                  onPressSetType={onPressSetType}
                  activeField={ownsActiveField ? activeField : undefined}
                  isFocused={isFocusedRow}
                  nextSetId={nextSet != null ? String(nextSet.id) : null}
                  entryId={exercise.id}
                  rpeEditable={rpeEditable}
                  completedBadge={isEdit && !!completedSetIds[setId]}
                  onToggleComplete={onToggleComplete}
                  onActivateSet={onActivateSetKeyed}
                  onActivateRpe={onActivateRpeKeyed}
                  onEditFieldChange={onEditFieldChange}
                  onAddSet={onAddSet}
                  onRegisterAccessoryHandle={onRegisterAccessoryHandle}
                />
                {modality === 'duration_distance' && (
                  <CardioSetTargets
                    set={set}
                    mode={mode}
                    distanceUnit={distanceUnit}
                    accountDistanceUnit={workoutDistanceUnit}
                    exerciseName={name}
                    setNumber={index + 1}
                    onCommitTargets={onCommitCardioTargets}
                  />
                )}
                {!readOnly &&
                  expandedSetKey === renderKey &&
                  onCommitField != null && (
                    <ActiveWorkoutSetDetail
                      set={set}
                      onCommitField={onCommitField}
                    />
                  )}
                {readOnly && !!set.notes && (
                  <View className="px-1 pb-2">
                    <Text
                      className="text-xs text-text-secondary"
                      accessibilityLabel={t(
                        'activeWorkout.exercise.notesForSet',
                        {
                          defaultValue: 'Notes for set {{number}}',
                          number: set.set_number,
                        }
                      )}
                    >
                      {set.notes}
                    </Text>
                  </View>
                )}
              </React.Fragment>
            );
          })}

        {!readOnly && !cardioForm && (
          <Pressable
            onPress={() => onAddSet?.(exercise.id)}
            accessibilityRole="button"
            accessibilityLabel={t('activeWorkout.exercise.addSet', {
              defaultValue: 'Add set to {{name}}',
              name,
            })}
            className="flex-row items-center justify-center gap-1.5 py-2.5 mt-1"
          >
            <Icon name="add" size={15} color={accentPrimary} />
            <Text
              className="text-sm font-medium"
              style={{ color: accentPrimary }}
            >
              {t('activeWorkout.exercise.addSetLabel', {
                defaultValue: 'Add set',
              })}
            </Text>
          </Pressable>
        )}
      </Animated.View>
    </View>
  );
}

export default React.memo(ActiveWorkoutExerciseCard);
