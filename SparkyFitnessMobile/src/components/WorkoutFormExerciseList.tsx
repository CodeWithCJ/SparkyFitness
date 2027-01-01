import { useTranslation } from 'react-i18next';
import { warmupInventoryForExerciseUnit } from '../utils/exerciseUnits';
import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Keyboard,
  LayoutAnimation,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  LinearTransition,
} from 'react-native-reanimated';
import { useCSSVariable } from 'uniwind';
import Icon from './Icon';
import ActiveWorkoutExerciseCard from './ActiveWorkoutExerciseCard';
import type { CardioTargetPatch } from './CardioSetTargets';
import { MetricColumnMenu, SetTypeMenu } from './WorkoutMenus';
import PlateCalculatorSheet from './PlateCalculatorSheet';
import ActionSheet, {
  type ActionSheetItem,
  type ActionSheetRef,
} from './ActionSheet';
import { type AnchorRect } from './AnchoredMenu';
import ExerciseSetRestSheet, {
  type ExerciseSetRestSheetRef,
  type ExerciseSetRestUpdate,
} from './ExerciseSetRestSheet';
import { navigationRef } from './ActiveWorkoutBar';
import { setWorkoutReorderSource } from '../services/workoutReorderSource';
import { storedWeightInUnit } from '../utils/unitConversions';
import {
  draftExerciseToCardExercise,
  exerciseFromDraft,
  rendersCardioEffortForm,
  resolveSnapshotModality,
  draftDistanceUnit,
  setDistanceFromKm,
} from '../utils/workoutSession';
import { useAppPreferencesStore } from '../stores/appPreferencesStore';
import { buildWarmupDrafts, hasLoggedWarmup } from '../utils/warmupDrafts';
import {
  WARMUP_REST_SEC,
  usesPlates,
  type PresetExerciseMachine,
  type GymMachineResponse,
} from '@workspace/shared';
import type { SetInputField, SetRowAccessoryHandle } from './SetRowChrome';
import type {
  ActiveSetPatch,
  CompletedSetMap,
} from '../stores/activeWorkoutStore';
import { useSupersetBorders } from './ActiveWorkoutRail';
import type {
  WorkoutDraftExercise,
  WorkoutSetMetaPatch,
} from '../types/drafts';
import type { Exercise } from '../types/exercise';
import type { GetImageSource } from '../hooks/useExerciseImageSource';
import { usePlateInventory } from '../hooks/usePlateInventory';
import { useGymMachines } from '../hooks/useGymMachines';
import { useExerciseEquipmentLinks } from '../hooks/useExerciseEquipmentLinks';
import type { ExerciseProgressionPatch } from '../hooks/draftExercisesSlice';

interface WorkoutFormExerciseListProps {
  exercises: WorkoutDraftExercise[];
  weightUnit: 'kg' | 'lbs';
  /** Defaults to km; the workout forms pass the user's preference. */
  distanceUnit?: 'km' | 'miles';
  /**
   * Switches one exercise between kg/lb or km/mi (#4049). With it each card
   * shows unit chips; an exercise's own `weightUnit` / `distanceUnit` wins
   * over the preference above.
   */
  switchExerciseUnit?: (
    exerciseClientId: string,
    kind: 'weight' | 'distance',
    preferred: { weight: 'kg' | 'lbs'; distance: 'km' | 'miles' }
  ) => void;
  /**
   * False keeps cardio exercises on the duration-style set table — the preset
   * form, whose sets have no distance column. See ActiveWorkoutExerciseCard.
   */
  cardioFormEnabled?: boolean;
  /** The preset form: cardio sets get target pace and RPE fields (#4344). */
  cardioTargetsEditable?: boolean;
  getImageSource: GetImageSource;
  /**
   * When editing a saved workout: its preset-entry id, forwarded to every card
   * so the stats/history baseline excludes the workout being edited. Absent in
   * create mode and the preset form.
   */
  excludePresetEntryId?: string;
  /** `${exerciseClientId}:${setClientId}` from useExerciseSetEditing. */
  activeSetKey: string | null;
  activeSetField: SetInputField;
  onActivateSet: (setKey: string, field: SetInputField) => void;
  onDeactivateSet: () => void;
  /**
   * From the screen's useSetEditAccessoryBar: rows register their handles here
   * (keyed by set clientId) so the screen's sticky Done/Next bar can dispatch
   * to the focused row.
   */
  onRegisterAccessoryHandle?: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
  updateSetField: (
    exerciseClientId: string,
    setClientId: string,
    field: 'weight' | 'reps' | 'duration' | 'distance',
    value: string
  ) => void;
  updateSetMeta: (
    exerciseClientId: string,
    setClientId: string,
    patch: WorkoutSetMetaPatch
  ) => void;
  removeSet: (exerciseClientId: string, setClientId: string) => void;
  onAddSet: (exerciseClientId: string) => void;
  onRemoveExercise: (exercise: WorkoutDraftExercise) => void;
  setExerciseRest: (exerciseClientId: string, seconds: number) => void;
  setExerciseProgression?: (
    exerciseClientId: string,
    patch: ExerciseProgressionPatch
  ) => void;
  /** Preset form only: the person's gym machines for the machine picker (#3990). */
  machines?: readonly GymMachineResponse[];
  /** `machines` was read after the form opened (see the card). */
  machinesConfirmed?: boolean;
  /**
   * Enables the per-exercise inline calories field (workout edit). Absent for
   * the create and preset forms, which have no stored calories to override.
   */
  setExerciseCalories?: (exerciseClientId: string, calories: string) => void;
  /**
   * Enables the notes UI (workout forms): a ⋮ "Notes" item revealing the
   * per-exercise note field, and a long-press per-set note panel. Absent for
   * the preset form, whose exercises store no notes — its set long-press keeps
   * the set-type-menu fallback instead.
   */
  setExerciseNotes?: (exerciseClientId: string, notes: string) => void;
  /**
   * Enables the ⋮ "Replace exercise" item: swaps the exercise identity in
   * place, keeping the entry's position and superset grouping. The owning
   * screen sets its replace target and routes the ExerciseSearch return.
   */
  onReplaceExercise?: (clientId: string) => void;
  /**
   * Enables the ⋮ "Duplicate exercise" item: adds an independent copy of the
   * entry (same sets, notes, calories) right after it, ungrouped even if the
   * original is in a superset. Preset form only.
   */
  onDuplicateExercise?: (clientId: string) => void;
  /**
   * Enables the ⋮ "Add warm-ups" item: puts the lifter's warm-up ramp (their
   * method and rounding, from Workout Settings → Warm-up calculator) ahead of
   * the exercise's working sets. Shown only while the calculator is on and the
   * first working set has a weight. Replaces unlogged warm-ups already there.
   */
  addWarmupSets?: (
    clientId: string,
    warmups: { weight: string; reps: string }[],
    restSec: number
  ) => void;
  /**
   * Enables the ⋮ "Clear logged sets" item, shown only when the exercise has
   * a completed set and renders a set table — cardio-effort-form exercises
   * hide it (workout edit). Absent for forms whose drafts never carry
   * completions.
   */
  clearExerciseCompletions?: (clientId: string) => void;
  supersetWith: (currentClientId: string, pickedClientId: string) => void;
  ungroupExercise: (clientId: string) => void;
  /** Move a draggable item (solo or whole run) from one item index to another. */
  onReorderExercises: (fromItemIndex: number, toItemIndex: number) => void;
  onAddExercisePress: () => void;
  /**
   * Open the library Exercise Detail for a row (its thumbnail and a "View
   * exercise" ⋮-menu item). Omit to leave both off.
   */
  onViewExercise?: (exercise: Exercise) => void;
  isEligibleForPrefill?: (clientId: string) => boolean;
  /** False for the preset form — preset sets store no RPE. */
  rpeEditable?: boolean;
  /**
   * Enables the per-set completion toggle (workout sessions). Off for the
   * preset form, which has no completion concept.
   */
  showCompletion?: boolean;
  /**
   * Deleting an exercise's last remaining set removes the exercise instead
   * (routed through `onRemoveExercise`, which confirms when data would be
   * lost) — matching the live workout screen. On for workout forms, whose
   * save path drops zero-set exercises; off for the preset form, where
   * zero-set exercises are valid and kept.
   */
  removeExerciseOnLastSetDelete?: boolean;
}

/** Imperative handle so the owning screen's header can open the reorder overlay. */
export interface WorkoutFormExerciseListHandle {
  openReorder: () => void;
}

/**
 * Card-based exercise list for the workout/preset form screens: renders the
 * shared ActiveWorkoutExerciseCard stack in edit mode over form-draft state,
 * owning the draft→card mapping, expansion, superset rails and grouping menu,
 * the shared metric column, set-type long-press, the rest sheet, and the
 * reorder overlay (opened from the screen header via the imperative handle).
 */
const WorkoutFormExerciseList = forwardRef<
  WorkoutFormExerciseListHandle,
  WorkoutFormExerciseListProps
>(function WorkoutFormExerciseList(
  {
    exercises,
    weightUnit,
    distanceUnit = 'km',
    switchExerciseUnit,
    cardioFormEnabled = true,
    cardioTargetsEditable = false,
    getImageSource,
    excludePresetEntryId,
    activeSetKey,
    activeSetField,
    onActivateSet,
    onDeactivateSet,
    onRegisterAccessoryHandle,
    updateSetField,
    updateSetMeta,
    removeSet,
    onAddSet,
    onRemoveExercise,
    setExerciseRest,
    setExerciseProgression,
    machines,
    machinesConfirmed,
    setExerciseCalories,
    setExerciseNotes,
    onReplaceExercise,
    onDuplicateExercise,
    addWarmupSets,
    clearExerciseCompletions,
    supersetWith,
    ungroupExercise,
    onReorderExercises,
    onAddExercisePress,
    onViewExercise,
    isEligibleForPrefill,
    rpeEditable = true,
    showCompletion = false,
    removeExerciseOnLastSetDelete = false,
  },
  ref
) {
  const { t } = useTranslation();
  const accentPrimary = useCSSVariable('--color-accent-primary') as string;

  const cardExercises = useMemo(
    () =>
      exercises.map((exercise) =>
        draftExerciseToCardExercise(exercise, weightUnit, distanceUnit)
      ),
    [exercises, weightUnit, distanceUnit]
  );

  // Reorder screen. The open trigger lives in the owning screen's header
  // (gated there on ≥2 draggable items via canReorderDraftExercises); this
  // component hands its exercises to the native modal through the imperative
  // handle.
  useImperativeHandle(
    ref,
    () => ({
      openReorder: () => {
        // Commit a focused set input's edit before the modal covers it.
        onDeactivateSet();
        Keyboard.dismiss();
        if (!navigationRef.isReady()) return;
        setWorkoutReorderSource({
          exercises: cardExercises,
          onMove: onReorderExercises,
        });
        navigationRef.navigate('WorkoutReorder');
      },
    }),
    [onDeactivateSet, cardExercises, onReorderExercises]
  );

  // Form cards default expanded; the map tracks explicit collapses.
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const toggleExpanded = useCallback((entryId: string) => {
    setCollapsedIds((prev) => ({ ...prev, [entryId]: !prev[entryId] }));
  }, []);

  const setOwnerByClientId = useMemo(() => {
    const map = new Map<string, string>();
    for (const exercise of exercises) {
      for (const set of exercise.sets) map.set(set.clientId, exercise.clientId);
    }
    return map;
  }, [exercises]);

  // Completion is display-only in the forms (static badge); completedAt
  // round-trips through the draft untouched.
  const completedSetIds = useMemo(() => {
    const map: CompletedSetMap = {};
    for (const exercise of exercises) {
      for (const set of exercise.sets) {
        if (set.completedAt) map[set.clientId] = Date.parse(set.completedAt);
      }
    }
    return map;
  }, [exercises]);

  // Superset rails, same presentation as the live/detail screens but keyed by
  // draft clientIds.
  const exercisesForBorders = useMemo(
    () =>
      exercises.map((e) => ({
        id: e.clientId,
        superset_group: e.supersetGroup ?? null,
      })),
    [exercises]
  );
  const { runs: supersetRuns, borders: supersetBorders } =
    useSupersetBorders(exercisesForBorders);

  const handleActivateSet = useCallback(
    (setId: string, field: Exclude<SetInputField, 'rpe'>) => {
      const owner = setOwnerByClientId.get(setId);
      if (owner) onActivateSet(`${owner}:${setId}`, field);
    },
    [setOwnerByClientId, onActivateSet]
  );

  // Tapping the RPE column makes the row active and focuses its RPE input.
  const handleActivateRpe = useCallback(
    (setId: string) => {
      const owner = setOwnerByClientId.get(setId);
      if (owner) onActivateSet(`${owner}:${setId}`, 'rpe');
    },
    [setOwnerByClientId, onActivateSet]
  );

  const handleEditFieldChange = useCallback(
    (setId: string, field: Exclude<SetInputField, 'rpe'>, text: string) => {
      const owner = setOwnerByClientId.get(setId);
      if (owner) updateSetField(owner, setId, field, text);
    },
    [setOwnerByClientId, updateSetField]
  );

  // Programmatic commits (prefill weight/reps in kg, RPE from the row input)
  // are converted to the reducer's display-string/meta form here.
  const handleCommitField = useCallback(
    (setId: string, patch: ActiveSetPatch) => {
      const owner = setOwnerByClientId.get(setId);
      if (!owner) return;
      const ownerExercise = exercises.find((e) => e.clientId === owner);
      const ownerModality = resolveSnapshotModality({
        modality: ownerExercise?.exerciseModality,
        category: ownerExercise?.exerciseCategory,
      });
      const ownerWeightUnit = ownerExercise?.weightUnit ?? weightUnit;
      const ownerDistanceUnit = draftDistanceUnit(ownerExercise, distanceUnit);
      if (patch.weight !== undefined) {
        const text =
          patch.weight == null
            ? ''
            : String(storedWeightInUnit(patch.weight, ownerWeightUnit));
        updateSetField(owner, setId, 'weight', text);
      }
      if (patch.reps !== undefined) {
        updateSetField(
          owner,
          setId,
          'reps',
          patch.reps == null ? '' : String(patch.reps)
        );
      }
      if (patch.duration !== undefined) {
        updateSetField(
          owner,
          setId,
          'duration',
          patch.duration == null ? '' : String(patch.duration)
        );
      }
      if (patch.distance !== undefined) {
        const text =
          patch.distance == null
            ? ''
            : String(
                parseFloat(
                  setDistanceFromKm(
                    patch.distance,
                    ownerDistanceUnit,
                    ownerModality
                  ).toFixed(2)
                )
              );
        updateSetField(owner, setId, 'distance', text);
      }
      if (patch.rpe !== undefined) {
        updateSetMeta(owner, setId, { rpe: patch.rpe });
      }
      if (patch.rir !== undefined) {
        updateSetMeta(owner, setId, { rir: patch.rir });
      }
      if (patch.notes !== undefined) {
        updateSetMeta(owner, setId, { notes: patch.notes });
      }
    },
    [
      setOwnerByClientId,
      exercises,
      updateSetField,
      updateSetMeta,
      weightUnit,
      distanceUnit,
    ]
  );

  const handleCommitCardioTargets = useCallback(
    (setId: string, patch: CardioTargetPatch) => {
      const owner = setOwnerByClientId.get(setId);
      if (owner) updateSetMeta(owner, setId, patch);
    },
    [setOwnerByClientId, updateSetMeta]
  );

  const handleDeleteSet = useCallback(
    (setId: string) => {
      const owner = setOwnerByClientId.get(setId);
      if (!owner) return;
      if (removeExerciseOnLastSetDelete) {
        const exercise = exercises.find((e) => e.clientId === owner);
        if (exercise != null && exercise.sets.length <= 1) {
          onRemoveExercise(exercise);
          return;
        }
      }
      removeSet(owner, setId);
    },
    [
      setOwnerByClientId,
      removeSet,
      removeExerciseOnLastSetDelete,
      exercises,
      onRemoveExercise,
    ]
  );

  // Notes (workout forms only, gated on `setExerciseNotes`): which exercise's
  // note field the ⋮ "Notes" item revealed, and which set's inline note panel
  // is expanded (toggled by long-pressing its row). Mirrors the live screen.
  const [noteEditorClientId, setNoteEditorClientId] = useState<string | null>(
    null
  );
  const [expandedSetClientId, setExpandedSetClientId] = useState<string | null>(
    null
  );
  const handleToggleSetDetail = useCallback((setId: string) => {
    // Animate the panel and the rows it pushes, matching the card wrapper's
    // 300ms LinearTransition (same idiom as the live screen).
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setExpandedSetClientId((prev) => (prev === setId ? null : setId));
  }, []);
  const handleToggleExerciseNote = useCallback(
    (clientId: string) => {
      const opening = noteEditorClientId !== clientId;
      setNoteEditorClientId(opening ? clientId : null);
      // Opening reveals the field, so make sure the card is expanded to show it.
      if (opening) {
        setCollapsedIds((prev) =>
          prev[clientId] ? { ...prev, [clientId]: false } : prev
        );
      }
    },
    [noteEditorClientId]
  );
  const handleCommitExerciseNote = useCallback(
    (clientId: string, text: string) => {
      if (!setExerciseNotes) return;
      // Skip an unchanged commit (e.g. a blur without an edit, or the field's
      // unmount flush) so a mere focus can't mark the exercises as modified
      // and force the save to send an identical payload.
      const trimmed = text.trim();
      const nextNotes = trimmed.length > 0 ? trimmed : null;
      const draft = exercises.find((e) => e.clientId === clientId);
      if (draft == null || (draft.notes ?? null) === nextNotes) return;
      setExerciseNotes(clientId, text);
    },
    [exercises, setExerciseNotes]
  );

  // Toggle a set's completion (stamp/clear completedAt), which round-trips to
  // the server through the draft on save.
  const handleToggleComplete = useCallback(
    (setId: string) => {
      const owner = exercises.find((e) =>
        e.sets.some((s) => s.clientId === setId)
      );
      const set = owner?.sets.find((s) => s.clientId === setId);
      if (!owner || !set) return;
      updateSetMeta(owner.clientId, setId, {
        completedAt: set.completedAt ? null : new Date().toISOString(),
      });
    },
    [exercises, updateSetMeta]
  );

  // Set-type menu: tapping a set number (or long-pressing the row) anchors
  // the shared SetTypeMenu (with its Delete-set item). Replaces an Alert,
  // which capped at 3 buttons on Android and hid most of the options.
  const [setTypeMenu, setSetTypeMenu] = useState<{
    setId: string;
    anchor: AnchorRect;
  } | null>(null);
  const handlePressSetType = useCallback(
    (setId: string, anchor: AnchorRect) => {
      setSetTypeMenu({ setId, anchor });
    },
    []
  );
  const setTypeTarget = useMemo(() => {
    if (setTypeMenu == null) return null;
    const owner = exercises.find((e) =>
      e.sets.some((s) => s.clientId === setTypeMenu.setId)
    );
    const set = owner?.sets.find((s) => s.clientId === setTypeMenu.setId);
    if (!owner || !set) return null;
    return {
      ownerClientId: owner.clientId,
      setId: setTypeMenu.setId,
      currentType: set.setType ?? 'normal',
      equipment: owner.exerciseEquipment ?? null,
      machine: owner.machine ?? null,
      exerciseId: owner.exerciseId,
      // The draft holds the weight as typed, in the display unit.
      weightText: set.weight,
      weightUnit: owner.weightUnit ?? weightUnit,
    };
  }, [setTypeMenu, exercises, weightUnit]);
  // The set the plate calculator is open for.
  const [plateCalc, setPlateCalc] = useState<{
    targetWeight: number | null;
    equipment: readonly string[] | null;
    machine: PresetExerciseMachine | null;
    exerciseId: string | null;
    weightUnit: 'kg' | 'lbs';
  } | null>(null);
  // The plate-loaded machines and bars the person linked to exercises.
  const { machines: savedMachines } = useGymMachines();
  const { links: equipmentLinks, isLoading: equipmentLinksLoading } =
    useExerciseEquipmentLinks();

  // Open the library Exercise Detail for a draft row (thumbnail tap + ⋮ menu).
  // Existing-session drafts carry a full snapshot; freshly-added ones are
  // sparse and the detail screen hydrates the rest by id.
  const handleViewExercise = useCallback(
    (clientId: string) => {
      if (!onViewExercise) return;
      const draft = exercises.find((e) => e.clientId === clientId);
      if (draft) onViewExercise(exerciseFromDraft(draft, t));
    },
    [exercises, onViewExercise, t]
  );

  // Rest sheet (All/per-set rest duration, committed on Done).
  const restSheetRef = useRef<ExerciseSetRestSheetRef>(null);
  const restSheetEntryIdRef = useRef<string | null>(null);
  const handlePressRestChip = useCallback(
    (entryId: string, _currentSec: number | null) => {
      const exercise = exercises.find((e) => e.clientId === entryId);
      if (!exercise) return;
      restSheetEntryIdRef.current = entryId;
      const isSupersetMember = exercise.supersetGroup != null;
      restSheetRef.current?.present(
        exercise.exerciseName,
        exercise.sets.map((set, index) => ({
          setId: set.clientId,
          setNumber: index + 1,
          restSec: set.restTime,
        })),
        isSupersetMember
      );
    },
    [exercises]
  );
  const handleRestApply = useCallback(
    (updates: ExerciseSetRestUpdate[]) => {
      const owner = restSheetEntryIdRef.current;
      if (!owner) return;
      const exercise = exercises.find((e) => e.clientId === owner);
      if (!exercise) return;

      // Superset members: always use setExerciseRest to harmonize all members
      if (exercise.supersetGroup != null) {
        if (updates.length > 0) {
          // All updates should have the same value for superset members
          setExerciseRest(owner, updates[0].seconds);
        }
        return;
      }

      // Solo exercise: check if all sets have the same rest, then use setExerciseRest
      if (updates.length === exercise.sets.length && updates.length > 0) {
        const [first, ...rest] = updates;
        if (rest.every((u) => u.seconds === first.seconds)) {
          setExerciseRest(owner, first.seconds);
          return;
        }
      }

      // Otherwise update individual sets
      for (const update of updates) {
        updateSetMeta(owner, update.setId, { restTime: update.seconds });
      }
    },
    [exercises, setExerciseRest, updateSetMeta]
  );

  // Metric column is shared with the active-workout screen (intended).
  // Preset sets store no RPE, so the preset form hides RPE from the column
  // picker and falls the shared 'rpe' selection back to volume for display.
  const metricColumn = useAppPreferencesStore(
    (s) => s.activeWorkoutMetricColumn
  );
  // Presets store no RPE or RIR, so both effort columns fall back to volume.
  const effectiveMetricColumn =
    !rpeEditable && (metricColumn === 'rpe' || metricColumn === 'rir')
      ? 'volume'
      : metricColumn;
  const [metricMenu, setMetricMenu] = useState<{
    anchor: AnchorRect;
    clampedToRpe: boolean;
  } | null>(null);
  const handlePressMetricHeader = useCallback(
    (anchor: AnchorRect, clampedToRpe: boolean) => {
      setMetricMenu({ anchor, clampedToRpe });
    },
    []
  );

  // Card ⋮ menu, presented as a bottom sheet titled with the exercise name.
  // 'main' offers grouping + remove; 'pick' swaps the candidate list
  // (ungrouped exercises other than the current one) into the same sheet.
  // This menu is the only place preset supersets can be created.
  const [overflowMenu, setOverflowMenu] = useState<{
    clientId: string;
    mode: 'main' | 'pick';
  } | null>(null);
  const overflowSheetRef = useRef<ActionSheetRef>(null);
  const handlePressOverflow = useCallback((entryId: string) => {
    // The sheet slides into the keyboard's space — drop the keyboard first.
    Keyboard.dismiss();
    setOverflowMenu({ clientId: entryId, mode: 'main' });
    overflowSheetRef.current?.present();
  }, []);

  const warmupCalculatorEnabled = useAppPreferencesStore(
    (s) => s.warmupCalculatorEnabled
  );
  const warmupMethod = useAppPreferencesStore((s) => s.warmupMethod);
  const warmupPlateRounding = useAppPreferencesStore(
    (s) => s.warmupPlateRounding
  );
  const warmupDumbbellRounding = useAppPreferencesStore(
    (s) => s.warmupDumbbellRounding
  );
  const warmupPreferences = useMemo(
    () => ({
      warmupCalculatorEnabled,
      warmupMethod,
      warmupPlateRounding,
      warmupDumbbellRounding,
    }),
    [
      warmupCalculatorEnabled,
      warmupMethod,
      warmupPlateRounding,
      warmupDumbbellRounding,
    ]
  );
  // The bar a barbell exercise's warm-ups never go under.
  const { inventory: plateInventory, isLoading: plateInventoryLoading } =
    usePlateInventory(weightUnit);

  const overflowMenuItems = useMemo<ActionSheetItem[]>(() => {
    if (overflowMenu == null) return [];
    const { clientId, mode } = overflowMenu;
    const groupedIds = new Set(supersetRuns.flatMap((run) => run.entryIds));
    const candidates = exercises.filter(
      (e) => e.clientId !== clientId && !groupedIds.has(e.clientId)
    );

    if (mode === 'pick') {
      return candidates.map((candidate) => ({
        key: candidate.clientId,
        label: candidate.exerciseName,
        onPress: () => supersetWith(clientId, candidate.clientId),
      }));
    }

    const items: ActionSheetItem[] = [];
    if (onViewExercise) {
      items.push({
        key: 'view',
        label: t('workoutForm.viewExercise', { defaultValue: 'View exercise' }),
        onPress: () => handleViewExercise(clientId),
      });
    }
    if (setExerciseNotes) {
      items.push({
        key: 'notes',
        label: t('workoutForm.notes', { defaultValue: 'Notes' }),
        onPress: () => handleToggleExerciseNote(clientId),
      });
    }
    if (candidates.length > 0) {
      items.push({
        key: 'superset-with',
        label: t('workoutForm.supersetWith', {
          defaultValue: 'Superset with…',
        }),
        // Keeps the sheet presented; the candidate list swaps in place.
        dismissOnPress: false,
        onPress: () => {
          setOverflowMenu((prev) => (prev ? { ...prev, mode: 'pick' } : prev));
        },
      });
    }
    if (groupedIds.has(clientId)) {
      items.push({
        key: 'ungroup',
        label: t('workoutForm.removeFromSuperset', {
          defaultValue: 'Remove from superset',
        }),
        onPress: () => ungroupExercise(clientId),
      });
    }
    if (onReplaceExercise) {
      items.push({
        key: 'replace',
        label: t('workoutForm.replaceExercise', {
          defaultValue: 'Replace exercise',
        }),
        onPress: () => onReplaceExercise(clientId),
      });
    }
    // Until the plates and bars and the links are read, the person's own bar
    // and the one remembered for the exercise are unknown.
    if (addWarmupSets && !plateInventoryLoading && !equipmentLinksLoading) {
      const target = exercises.find((e) => e.clientId === clientId);
      const card = cardExercises.find((c) => c.id === clientId);
      const targetUnit = target?.weightUnit ?? weightUnit;
      const link = target?.exerciseId
        ? equipmentLinks.get(target.exerciseId)
        : null;
      const warmups =
        card != null && target != null && !hasLoggedWarmup(target.sets)
          ? buildWarmupDrafts(
              card,
              targetUnit,
              warmupPreferences,
              warmupInventoryForExerciseUnit(
                plateInventory,
                targetUnit,
                weightUnit,
                link
              ),
              link
            )
          : [];
      if (warmups.length > 0) {
        items.push({
          key: 'warmups',
          label: t('workout.addWarmups', {
            defaultValue: 'Add warm-ups',
          }),
          onPress: () => addWarmupSets(clientId, warmups, WARMUP_REST_SEC),
        });
      }
    }
    if (onDuplicateExercise) {
      items.push({
        key: 'duplicate',
        label: t('workoutForm.duplicateExercise', {
          defaultValue: 'Duplicate exercise',
        }),
        onPress: () => onDuplicateExercise(clientId),
      });
    }
    if (clearExerciseCompletions) {
      const target = exercises.find((e) => e.clientId === clientId);
      // The cardio effort form shows no completion state in the forms, so a
      // Clear item there would toggle something invisible.
      const card = cardExercises.find((c) => c.id === clientId);
      const cardioForm =
        cardioFormEnabled &&
        card != null &&
        rendersCardioEffortForm(card.exercise_snapshot, card.sets.length);
      if (!cardioForm && target?.sets.some((s) => s.completedAt != null)) {
        items.push({
          key: 'clear',
          label: t('workoutForm.clearLoggedSets', {
            defaultValue: 'Clear logged sets',
          }),
          destructive: true,
          onPress: () => clearExerciseCompletions(clientId),
        });
      }
    }
    items.push({
      key: 'remove',
      label: t('workoutForm.removeExercise', {
        defaultValue: 'Remove exercise',
      }),
      destructive: true,
      onPress: () => {
        const exercise = exercises.find((e) => e.clientId === clientId);
        if (exercise) onRemoveExercise(exercise);
      },
    });
    return items;
  }, [
    overflowMenu,
    exercises,
    cardExercises,
    cardioFormEnabled,
    supersetRuns,
    supersetWith,
    ungroupExercise,
    onReplaceExercise,
    onDuplicateExercise,
    addWarmupSets,
    weightUnit,
    warmupPreferences,
    plateInventory,
    plateInventoryLoading,
    equipmentLinks,
    equipmentLinksLoading,
    clearExerciseCompletions,
    onRemoveExercise,
    onViewExercise,
    handleViewExercise,
    setExerciseNotes,
    handleToggleExerciseNote,
    t,
  ]);

  return (
    <Animated.View layout={LinearTransition.duration(300)}>
      {cardExercises.map((cardExercise) => {
        const clientId = cardExercise.id;
        const isExpanded = !collapsedIds[clientId];
        const supersetBorder = supersetBorders.get(clientId) ?? null;
        const setPrefix = `${clientId}:`;
        const cardActiveSetId = activeSetKey?.startsWith(setPrefix)
          ? activeSetKey.slice(setPrefix.length)
          : null;

        // An exercise switched on the form reads and types in its own unit.
        const draftExercise = exercises.find((e) => e.clientId === clientId);
        const cardWeightUnit = draftExercise?.weightUnit ?? weightUnit;
        const cardDistanceUnit = draftExercise?.distanceUnit ?? distanceUnit;

        const card = (
          <ActiveWorkoutExerciseCard
            exercise={cardExercise}
            mode="edit"
            excludePresetEntryId={excludePresetEntryId}
            expanded={isExpanded}
            completedSetIds={completedSetIds}
            activeSetId={cardActiveSetId}
            activeField={cardActiveSetId != null ? activeSetField : undefined}
            metricColumn={effectiveMetricColumn}
            weightUnit={cardWeightUnit}
            distanceUnit={cardDistanceUnit}
            onSwitchUnit={
              switchExerciseUnit
                ? (kind) =>
                    switchExerciseUnit(clientId, kind, {
                      weight: weightUnit,
                      distance: distanceUnit,
                    })
                : undefined
            }
            unitSwitched={{
              weight: cardWeightUnit !== weightUnit,
              distance: cardDistanceUnit !== distanceUnit,
            }}
            cardioFormEnabled={cardioFormEnabled}
            onCommitCardioTargets={
              cardioTargetsEditable ? handleCommitCardioTargets : undefined
            }
            getImageSource={getImageSource}
            rpeEditable={rpeEditable}
            eligibleForPrefill={isEligibleForPrefill?.(clientId) ?? false}
            onPressThumb={onViewExercise ? handleViewExercise : undefined}
            onToggleExpanded={toggleExpanded}
            onChangeCalories={setExerciseCalories}
            noteEditorOpen={noteEditorClientId === clientId}
            onCommitExerciseNote={
              setExerciseNotes ? handleCommitExerciseNote : undefined
            }
            expandedSetKey={expandedSetClientId}
            onLongPressSet={
              setExerciseNotes ? handleToggleSetDetail : undefined
            }
            onPressRestChip={handlePressRestChip}
            onPressMetricHeader={handlePressMetricHeader}
            onPressOverflow={handlePressOverflow}
            onCommitField={handleCommitField}
            onDeleteSet={handleDeleteSet}
            onPressSetType={handlePressSetType}
            onAddSet={onAddSet}
            onActivateSet={handleActivateSet}
            onActivateRpe={handleActivateRpe}
            onToggleComplete={showCompletion ? handleToggleComplete : undefined}
            onEditFieldChange={handleEditFieldChange}
            onRegisterAccessoryHandle={onRegisterAccessoryHandle}
            onUpdateProgression={setExerciseProgression}
            machines={machines}
            machinesConfirmed={machinesConfirmed}
          />
        );

        return (
          <Animated.View
            key={clientId}
            entering={FadeIn.duration(200)}
            exiting={FadeOut.duration(150)}
            layout={LinearTransition.duration(300)}
          >
            {supersetBorder ? (
              // Grouped members carry a flat 3px left rail. Interior rails run
              // the full wrapper height, meeting the next member's rail at the
              // divider so consecutive members read as one continuous line; the
              // run's last member stops ~8px short to end at the card content.
              <View style={{ paddingLeft: 10 }}>
                <View
                  testID={`superset-rail-${clientId}`}
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    bottom: supersetBorder.isLast && isExpanded ? 8 : 0,
                    width: 3,
                    backgroundColor: supersetBorder.color,
                  }}
                />
                {card}
              </View>
            ) : (
              card
            )}
          </Animated.View>
        );
      })}

      <Animated.View className="py-4" layout={LinearTransition.duration(300)}>
        <TouchableOpacity
          className="flex-row items-center self-center py-2 px-3 rounded-lg"
          onPress={onAddExercisePress}
          activeOpacity={0.6}
        >
          <Icon name="add-circle" size={20} color={accentPrimary} />
          <Text
            className="text-lg font-medium ml-2"
            style={{ color: accentPrimary }}
          >
            {t('workoutForm.addExercise', { defaultValue: 'Add Exercise' })}
          </Text>
        </TouchableOpacity>
      </Animated.View>

      <ExerciseSetRestSheet ref={restSheetRef} onApply={handleRestApply} />

      <MetricColumnMenu
        anchor={metricMenu?.anchor ?? null}
        onClose={() => setMetricMenu(null)}
        includeRpe={rpeEditable}
        includeWeightMetrics={!metricMenu?.clampedToRpe}
      />

      <ActionSheet
        ref={overflowSheetRef}
        title={
          overflowMenu?.mode === 'pick'
            ? t('workoutForm.supersetWith', { defaultValue: 'Superset with…' })
            : (exercises.find((e) => e.clientId === overflowMenu?.clientId)
                ?.exerciseName ??
              t('workoutForm.exercise', { defaultValue: 'Exercise' }))
        }
        items={overflowMenuItems}
        onBack={
          overflowMenu?.mode === 'pick'
            ? () =>
                setOverflowMenu((prev) =>
                  prev ? { ...prev, mode: 'main' } : prev
                )
            : undefined
        }
        onDismiss={() => setOverflowMenu(null)}
      />

      <SetTypeMenu
        anchor={setTypeTarget != null ? (setTypeMenu?.anchor ?? null) : null}
        currentType={setTypeTarget?.currentType}
        onClose={() => setSetTypeMenu(null)}
        onSelect={(type) => {
          if (setTypeTarget != null) {
            updateSetMeta(setTypeTarget.ownerClientId, setTypeTarget.setId, {
              setType: type,
            });
          }
        }}
        onOpenPlateCalculator={
          setTypeTarget != null &&
          usesPlates(
            setTypeTarget.equipment,
            setTypeTarget.machine,
            setTypeTarget.exerciseId
              ? equipmentLinks.get(setTypeTarget.exerciseId)
              : null,
            savedMachines
          )
            ? () => {
                const typed = Number(
                  setTypeTarget.weightText.replace(',', '.').trim()
                );
                setPlateCalc({
                  targetWeight:
                    setTypeTarget.weightText.trim() !== '' &&
                    Number.isFinite(typed) &&
                    typed > 0
                      ? typed
                      : null,
                  equipment: setTypeTarget.equipment,
                  machine: setTypeTarget.machine,
                  exerciseId: setTypeTarget.exerciseId,
                  weightUnit: setTypeTarget.weightUnit,
                });
                setSetTypeMenu(null);
              }
            : undefined
        }
        // Through handleDeleteSet so the last-set → remove-exercise guard applies.
        onDelete={() => {
          if (setTypeTarget != null) handleDeleteSet(setTypeTarget.setId);
        }}
      />

      {plateCalc != null && (
        <PlateCalculatorSheet
          visible
          onClose={() => setPlateCalc(null)}
          targetWeight={plateCalc?.targetWeight ?? null}
          weightUnit={plateCalc.weightUnit}
          preferredWeightUnit={weightUnit}
          equipment={plateCalc?.equipment}
          machine={plateCalc?.machine}
          exerciseId={plateCalc?.exerciseId}
        />
      )}
    </Animated.View>
  );
});

export default React.memo(WorkoutFormExerciseList);
