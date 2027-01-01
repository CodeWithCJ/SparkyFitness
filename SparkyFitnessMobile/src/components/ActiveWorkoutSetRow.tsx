import { LOG_LOCKED_OPACITY, useFocusLogLocked } from './focusLogLock';
import { useLiveReps } from '../hooks/useLiveReps';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Platform,
  Pressable,
  Text,
  View,
  type TextInputInstance,
  type ViewInstance,
} from 'react-native';
import ReanimatedSwipeable from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useCSSVariable } from 'uniwind';
import { RIR_MAX, RIR_MIN, isBodyweightModality } from '@workspace/shared';
import { measureAnchoredMenuTrigger, type AnchorRect } from './AnchoredMenu';
import CompletionCheck, { LogCircle } from './CompletionCheck';
import Icon from './Icon';
import { TableCellInput } from './FocusSetCells';
import {
  SetCellInput,
  SetSwipeDeleteAction,
  SwipeRevealedDelete,
  type SetInputField,
  type SetRowAccessoryHandle,
} from './SetRowChrome';
import { focusWithAndroidImeRetry } from '../utils/keyboardFocus';
import { withAlpha } from '../utils/colors';
import {
  parseDecimalInput,
  parseSignedDecimalInput,
} from '../utils/numericInput';
import {
  weightFromKg,
  storedWeightInUnit,
  weightToKg,
} from '../utils/unitConversions';
import { formatLocalizedNumber } from '../localization';
import { formatFocusWeight, formatWeightInput } from '../utils/focusView';
import {
  effectiveSetDurationSec,
  epley1RmKg,
  estimateRepMaxKg,
  formatRecentSessionSet,
  firstSetInputField,
  formatSetWeightText,
  getRpeTone,
  isDurationModality,
  isWeightDistanceModality,
  isWeightDurationModality,
  previousSetFillPatch,
  quantizeSetWeightKg,
  setDistanceFromKm,
  setDistanceUnitLabel,
  setDistanceToKm,
  setLoadKg,
  setTypeLetter,
  setVolumeKg,
  type AssumedSetValues,
  type RpeTone,
  type WorkoutCardSet,
} from '../utils/workoutSession';
import {
  useActiveWorkoutStore,
  type ActiveSetPatch,
} from '../stores/activeWorkoutStore';
import type { ActiveWorkoutMetricColumn } from '../stores/appPreferencesStore';
import type {
  ExerciseModality,
  ExerciseRecentSessionSet,
  ExerciseDistanceUnit,
} from '@workspace/shared';

export type SetRowState = 'done' | 'current' | 'upcoming';

export const RPE_TONE_VARS: Record<RpeTone, string> = {
  easy: '--color-icon-success',
  moderate: '--color-cat-amber',
  hard: '--color-cat-orange',
  max: '--color-icon-danger',
};

/** A stored distance (km) as the draft text of its cell, to two decimals. */
function formatDistanceDraft(
  km: number,
  distanceUnit: ExerciseDistanceUnit,
  modality: ExerciseModality
): string {
  return String(
    parseFloat(setDistanceFromKm(km, distanceUnit, modality).toFixed(2))
  );
}

function formatWeightDraft(
  weightKg: number | null,
  unit: 'kg' | 'lbs'
): string {
  if (weightKg == null) return '';
  return formatWeightInput(storedWeightInUnit(weightKg, unit), unit);
}

function formatMetricWeight(valueKg: number, unit: 'kg' | 'lbs'): string {
  if (valueKg <= 0) return '–';
  return formatLocalizedNumber(Math.round(weightFromKg(valueKg, unit)));
}

/** The read-only weight-derived metric cell (Vol / 1RM / 10RM), shared with the focus view. */
export function weightMetricText(
  column: 'volume' | 'e1rm' | 'tenrm',
  set: WorkoutCardSet,
  modality: ExerciseModality,
  bodyWeightKg: number | null,
  weightUnit: 'kg' | 'lbs',
  loadConvention?: string | null,
  bodyweightPercentage?: number | null
): string {
  switch (column) {
    case 'volume':
      return formatMetricWeight(
        setVolumeKg(
          set,
          modality,
          bodyWeightKg,
          loadConvention,
          bodyweightPercentage
        ),
        weightUnit
      );
    case 'e1rm':
      return formatMetricWeight(
        epley1RmKg(
          setLoadKg(set.weight, modality, bodyWeightKg, bodyweightPercentage),
          set.reps
        ),
        weightUnit
      );
    case 'tenrm':
      return formatMetricWeight(
        estimateRepMaxKg(
          setLoadKg(set.weight, modality, bodyWeightKg, bodyweightPercentage),
          set.reps,
          10
        ),
        weightUnit
      );
  }
}

export function formatRpe(rpe: number | null): string {
  if (rpe == null) return '–';
  return Number.isInteger(rpe)
    ? String(rpe)
    : formatLocalizedNumber(rpe, { maximumFractionDigits: 1 });
}

/** Clamp a typed RPE to 1–10 in 0.5 steps; empty/invalid → null. */
export function parseRpeInput(text: string): number | null {
  const value = parseDecimalInput(text);
  if (Number.isNaN(value)) return null;
  const snapped = Math.round(value * 2) / 2;
  return Math.min(10, Math.max(1, snapped));
}

/** Clamp a typed RIR to 0–10 in 0.5 steps; empty/invalid → null. */
export function parseRirInput(text: string): number | null {
  const value = parseDecimalInput(text);
  if (Number.isNaN(value)) return null;
  const snapped = Math.round(value * 2) / 2;
  return Math.min(RIR_MAX, Math.max(RIR_MIN, snapped));
}

export type SetRowMode = 'live' | 'view' | 'edit';

export type { SetRowAccessoryHandle } from './SetRowChrome';

interface ActiveWorkoutSetRowProps {
  set: WorkoutCardSet;
  /** Focus view: an earlier set that is open again can be logged during a rest. */
  reLogAllowed?: boolean;
  /**
   * The owning exercise's resolved modality (see `resolveSnapshotModality`):
   * it decides which value cells the row renders — weight+reps, reps only, or
   * a duration-in-seconds cell (plus a read-only distance cell on
   * `duration_distance` view rows).
   */
  modality?: ExerciseModality;
  /** The owning exercise's volume counting (`total`, `per_hand`, `per_side`); absent counts once. */
  loadConvention?: string | null;
  /** Percentage of bodyweight lifted for bodyweight exercises (1–200, default 100). */
  bodyweightPercentage?: number | null;
  /**
   * The lifter's body weight (kg), for a bodyweight exercise's volume and
   * estimated maxes. Null when unknown: only the added weight counts then.
   */
  bodyWeightKg?: number | null;
  /** Display unit for the `duration_distance` view-mode distance cell. */
  distanceUnit?: ExerciseDistanceUnit;
  /**
   * Stable React render key for this row (from the store's `setRenderKeys`
   * map). Defaults to the set id. The accessory-handle registration is keyed
   * by it, so the screen bar keeps dispatching to this row across an id churn
   * on autosave.
   */
  renderKey?: string;
  /** Working-set number. Warmup/drop/failure rows show a `W`/`D`/`F` letter instead. */
  displayNumber: number;
  state: SetRowState;
  metricColumn: ActiveWorkoutMetricColumn;
  /** When the card no longer fits a table, label each value in the row. */
  stackedMetricLabel?: string;
  weightUnit: 'kg' | 'lbs';
  /**
   * Hevy-style PREVIOUS column: this set's counterpart (warm-ups with warm-ups, working sets with working sets, each by position) in the
   * exercise's most recent prior session. `null` renders a dash (no history
   * or fewer sets last time); leave it `undefined` to omit the column
   * entirely (view mode). Tapping the value copies its weight/reps into the
   * row, replacing anything already entered.
   */
  previousSet?: ExerciseRecentSessionSet | null;
  /**
   * Live only: assumed weight/reps for this set's still-empty fields
   * (Hevy-style placeholders, resolved by the card from the same sources the
   * store's completion adoption uses). An empty cell renders the assumed value
   * grayed — as the input's placeholder while editing, muted text otherwise —
   * and logging the set records it.
   */
  assumed?: AssumedSetValues | null;
  /**
   * 'view' renders without logging affordances: static check on done rows, no
   * un-complete control, no swipe-delete, no done-row dim.
   * 'edit' renders form-draft rows: always-mounted inputs controlled by the
   * form reducer (committed per keystroke), delete instead of log.
   * 'live' renders store-backed rows whose weight/reps inputs stay mounted on
   * every row — taps move keyboard focus natively (no input remount, so the
   * keyboard never dips) — while the cursor (next-unlogged) row carries the
   * pulsing log ring. The accessory bar is screen-owned (see
   * {@link SetRowAccessoryHandle}).
   */
  mode?: SetRowMode;
  /** Log a set (live). Receives the set id so any row can complete out of order. */
  onComplete?: (setId: string) => void;
  onUncomplete?: (setId: string) => void;
  onCommitField?: (setId: string, patch: ActiveSetPatch) => void;
  onDelete?: (setId: string) => void;
  onLongPress?: (setId: string) => void;
  /**
   * Live/edit only: change this set's type. Tapping the set number (or
   * long-pressing the row) opens a set-type menu anchored to the number. When
   * provided it takes over the row's long-press from `onLongPress`, so a
   * consumer wires exactly one of the two.
   */
  onPressSetType?: (setId: string, anchor: AnchorRect) => void;
  // --- edit-mode props (values come from the form reducer; see WorkoutCardSet) ---
  /**
   * Which field of the active row holds focus; drives the Next accessory. In
   * `live` this seeds the focused field when a cell is tapped; within-row Next
   * then advances a row-local field (which can reach RPE). `'rpe'` is only ever
   * set on the live path (tapping the RPE column).
   */
  activeField?: SetInputField;
  /**
   * Live only: this row is the tap-focused editing cell (distinct from the
   * cursor, which `state === 'current'` still marks). Non-null activates the
   * input variant so the keyboard edits it.
   */
  isFocused?: boolean;
  /** Id of the following set, for Next-to-next-row advance. Null on the last set. */
  nextSetId?: string | null;
  /** Owning entry id so the last row's Next can add a set. */
  entryId?: string;
  /** False hides the RPE input (preset sets store no RPE). */
  rpeEditable?: boolean;
  /** Drops the swipe-to-delete wrapper, for hosts whose own pan owns horizontal drags. */
  disableSwipeDelete?: boolean;
  /** Whether this set is completed (draft `completedAt`) — drives the check. */
  completedBadge?: boolean;
  /**
   * Edit only: tap the last-column check to toggle this set's completion. When
   * omitted the check is static (no completion UI, e.g. preset forms).
   */
  onToggleComplete?: (setId: string) => void;
  onActivateSet?: (setId: string, field: Exclude<SetInputField, 'rpe'>) => void;
  /** Live only: tap the RPE column to focus the RPE input on that row. */
  onActivateRpe?: (setId: string) => void;
  onEditFieldChange?: (
    setId: string,
    field: Exclude<SetInputField, 'rpe'>,
    text: string
  ) => void;
  onAddSet?: (entryId: string) => void;
  /**
   * The focus view's table look (Phone-OtherTypes board): 34 pt rounded value
   * cells like the stepper rows' instead of the list's flat ones. Same inputs,
   * drafts and handlers.
   */
  focusLook?: boolean;
  /**
   * Live and edit: register this row's {@link SetRowAccessoryHandle} (keyed by
   * its render key) so the screen's sticky accessory bar can dispatch
   * Next/Log/advance to the focused row. Called with `null` on unmount.
   */
  onRegisterAccessoryHandle?: (
    key: string,
    handle: SetRowAccessoryHandle | null
  ) => void;
}

type CellInputProps = React.ComponentProps<typeof SetCellInput>;

/** `SetCellInput`'s props on the focus view's 44 pt cell (the list's chip-only props are dropped). */
function FocusCellInput({
  className: _className,
  flat: _flat,
  keyboardType,
  placeholder,
  ...rest
}: CellInputProps) {
  // The cell fills its column: the list's cells are sized by their callers'
  // `w-16` / `w-11`, which would shrink these 44 pt chips around the value.
  return (
    <View
      style={{
        alignSelf: 'stretch',
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        paddingHorizontal: 2,
      }}
    >
      <TableCellInput
        {...rest}
        keyboardType={keyboardType}
        placeholder={placeholder}
      />
    </View>
  );
}

function ActiveWorkoutSetRow({
  set,
  reLogAllowed = false,
  modality = 'weight_reps',
  loadConvention,
  bodyweightPercentage,
  bodyWeightKg = null,
  distanceUnit = 'km',
  renderKey,
  displayNumber,
  state: stateProp,
  metricColumn,
  stackedMetricLabel,
  weightUnit,
  previousSet,
  assumed: plannedAssumed,
  mode = 'live',
  onComplete,
  onUncomplete,
  onCommitField,
  onDelete,
  onLongPress,
  onPressSetType,
  activeField = 'weight',
  isFocused = false,
  nextSetId,
  entryId,
  rpeEditable = true,
  disableSwipeDelete = false,
  completedBadge = false,
  onToggleComplete,
  onActivateSet,
  onActivateRpe,
  onEditFieldChange,
  onAddSet,
  focusLook = false,
  onRegisterAccessoryHandle,
}: ActiveWorkoutSetRowProps) {
  // The watch's count stands in for the planned reps until a number is typed.
  const liveReps = useLiveReps(String(set.id));
  const assumed =
    liveReps != null
      ? {
          ...plannedAssumed,
          weight: plannedAssumed?.weight ?? null,
          reps: liveReps,
        }
      : plannedAssumed;
  const { t } = useTranslation();
  const CellInput = focusLook ? FocusCellInput : SetCellInput;
  const readOnly = mode === 'view';
  const isEdit = mode === 'edit';
  const isLive = mode === 'live';
  // Read-only surfaces pass activeSetId={null}, so 'current' is unreachable
  // there — coerce anyway so the editing chrome can never render.
  const state = readOnly && stateProp === 'current' ? 'upcoming' : stateProp;

  // The row whose inputs currently own the keyboard. Every live and edit row
  // keeps its inputs mounted; in `edit` the cursor row (state === 'current')
  // is the focused cell, while in `live` this marks the row the user is
  // editing (drafts win over store re-seeds, deactivation flushes commits) —
  // distinct from the cursor, which can stay on the next set.
  const isFocusedRow = isEdit
    ? state === 'current'
    : isLive
      ? isFocused
      : false;

  const [accentPrimary, textMuted, rpeEasy, rpeModerate, rpeHard, rpeMax] =
    useCSSVariable([
      '--color-accent-primary',
      '--color-text-muted',
      RPE_TONE_VARS.easy,
      RPE_TONE_VARS.moderate,
      RPE_TONE_VARS.hard,
      RPE_TONE_VARS.max,
    ]) as [string, string, string, string, string, string];

  const [stopwatchRunningColor, surfaceColor] = useCSSVariable([
    '--color-icon-danger',
    '--color-surface',
  ]) as [string, string];

  const rpeToneColors: Record<RpeTone, string> = useMemo(
    () => ({
      easy: rpeEasy,
      moderate: rpeModerate,
      hard: rpeHard,
      max: rpeMax,
    }),
    [rpeEasy, rpeModerate, rpeHard, rpeMax]
  );

  const stacked = stackedMetricLabel != null;
  const cellWidth = stacked ? 'w-full' : 'flex-1';
  const setId = String(set.id);
  const durationLike = isDurationModality(modality);
  // Loaded holds and carries: a weight cell plus a duration or distance cell
  // in place of reps.
  const weightDuration = isWeightDurationModality(modality);
  const weightDistance = isWeightDistanceModality(modality);
  // A multi-set cardio row logs a distance next to its duration. Only a live
  // row edits it; view rows show it as text and edit rows keep the duration cell.
  const cardioDistance = isLive && modality === 'duration_distance';
  // Legacy-aware display seconds: `duration` modality falls back to
  // reps-as-seconds for pre-modality isometric rows (see
  // effectiveSetDurationSec). Editing writes `duration`; reps stay untouched.
  const effectiveDurationSec = effectiveSetDurationSec(
    { duration: set.duration ?? null, reps: set.reps },
    modality
  );
  const durationSeedText =
    effectiveDurationSec != null ? String(effectiveDurationSec) : '';

  // Local drafts while the row is current — committed on blur/step/log so the
  // store (kg) isn't rewritten on every keystroke of a decimal in progress.
  const [weightDraft, setWeightDraft] = useState(() =>
    formatWeightDraft(set.weight, weightUnit)
  );
  const [repsDraft, setRepsDraft] = useState(() =>
    set.reps != null ? String(set.reps) : ''
  );
  const [durationDraft, setDurationDraft] = useState(durationSeedText);
  const distanceSeedText =
    set.distance != null
      ? formatDistanceDraft(set.distance, distanceUnit, modality)
      : '';
  const [distanceDraft, setDistanceDraft] = useState(distanceSeedText);
  // The unit the distance draft is written in. A late settings response can
  // change the display unit under a pending edit, which must keep its meaning.
  const [distanceDraftUnit, setDistanceDraftUnit] = useState(distanceUnit);
  // Whether the user typed in each value draft since it was last committed or
  // re-seeded. Only an edited draft is ever written back: while the row was
  // focused a value may have changed under it (a set edited on the watch), and
  // writing an untouched draft on blur would undo that. It is a flag, not a
  // comparison of the text with some baseline, because a draft typed away and
  // back to its original text is still an edit.
  const [edited, setEdited] = useState({
    weight: false,
    reps: false,
    duration: false,
    distance: false,
    effort: false,
  });
  const handleWeightTyped = useCallback((text: string) => {
    setWeightDraft(text);
    setEdited((previous) => ({ ...previous, weight: true }));
  }, []);
  const handleRepsTyped = useCallback((text: string) => {
    setRepsDraft(text);
    setEdited((previous) => ({ ...previous, reps: true }));
  }, []);
  const handleDurationTyped = useCallback((text: string) => {
    setDurationDraft(text);
    setEdited((previous) => ({ ...previous, duration: true }));
  }, []);
  const handleDistanceTyped = useCallback(
    (text: string) => {
      setDistanceDraft(text);
      setDistanceDraftUnit(distanceUnit);
      setEdited((previous) => ({ ...previous, distance: true }));
    },
    [distanceUnit]
  );
  // The per-set effort input edits whichever effort metric the column shows:
  // RIR when the RIR column is picked, otherwise RPE. The draft, ref, focus
  // field ('rpe') and accessory-bar wiring are shared between the two.
  const isEffortColumn = metricColumn === 'rpe' || metricColumn === 'rir';
  const effortField: 'rpe' | 'rir' = metricColumn === 'rir' ? 'rir' : 'rpe';
  const effortValue = (effortField === 'rir' ? set.rir : set.rpe) ?? null;
  const parseEffortInput =
    effortField === 'rir' ? parseRirInput : parseRpeInput;
  const effortPatch = useCallback(
    (value: number | null): ActiveSetPatch =>
      effortField === 'rir' ? { rir: value } : { rpe: value },
    [effortField]
  );
  const [rpeDraft, setRpeDraft] = useState(() =>
    effortValue != null ? formatRpe(effortValue) : ''
  );
  const handleEffortTyped = useCallback((text: string) => {
    setRpeDraft(text);
    setEdited((previous) => ({ ...previous, effort: true }));
  }, []);

  // Re-seed drafts when the underlying set's VALUES change (unit change or an
  // external edit) — but deliberately NOT on `set.id`. A stable render key keeps
  // this row's instance alive across an autosave that only reassigns the id, so
  // keying the re-seed on the id would wipe in-progress text under a still-open
  // keyboard.
  const [prevEffortField, setPrevEffortField] = useState(effortField);
  const signature = `${set.weight}|${set.reps}|${set.duration}|${set.distance}|${set.rpe}|${set.rir}|${effortField}|${weightUnit}|${distanceUnit}`;
  const [prevSignature, setPrevSignature] = useState(signature);
  // A store change (an autosave echo normalizing a value, or a set edited on
  // the watch) re-seeds every draft the user has not typed in, even while this
  // row is focused, so an untouched field never shows or writes back a stale
  // value. A draft the user edited and has not committed yet is kept while the
  // row is focused and in the render where focus is lost (the deactivation
  // commit writes it), whatever the store holds: a watch value that happens to
  // match the draft is not a phone commit. Any later re-seed, including the one
  // that commit's own store write causes, replaces every draft. The flags only
  // mean something within one focus, so they are cleared when focus returns.
  const [wasFocused, setWasFocused] = useState(isFocusedRow);
  const justLostFocus = wasFocused && !isFocusedRow;
  const justGainedFocus = !wasFocused && isFocusedRow;
  if (wasFocused !== isFocusedRow) setWasFocused(isFocusedRow);
  if (justGainedFocus) {
    setEdited({
      weight: false,
      reps: false,
      duration: false,
      distance: false,
      effort: false,
    });
  }
  const liveEdited = justGainedFocus
    ? {
        weight: false,
        reps: false,
        duration: false,
        distance: false,
        effort: false,
      }
    : edited;
  if (signature !== prevSignature) {
    setPrevSignature(signature);
    const keepEdits = isFocusedRow || justLostFocus;
    // A metric switch never keeps the effort draft: it was flushed to the old
    // field (see effortFlushRef) and the new field starts from its own value.
    const effortSwitched = effortField !== prevEffortField;
    if (effortSwitched) setPrevEffortField(effortField);
    const fromStore = {
      weight: formatWeightDraft(set.weight, weightUnit),
      reps: set.reps != null ? String(set.reps) : '',
      duration: durationSeedText,
      distance: distanceSeedText,
    };
    const kept = {
      weight: keepEdits && liveEdited.weight,
      reps: keepEdits && liveEdited.reps,
      duration: keepEdits && liveEdited.duration,
      distance: keepEdits && liveEdited.distance,
      effort: keepEdits && liveEdited.effort && !effortSwitched,
    };
    if (!kept.weight) setWeightDraft(fromStore.weight);
    if (!kept.reps) setRepsDraft(fromStore.reps);
    if (!kept.duration) setDurationDraft(fromStore.duration);
    if (!kept.distance) {
      setDistanceDraft(fromStore.distance);
    } else if (distanceDraftUnit !== distanceUnit) {
      // Keep a pending edit's meaning when the display unit changed under it.
      const typed = parseDecimalInput(distanceDraft);
      if (!Number.isNaN(typed)) {
        setDistanceDraft(
          formatDistanceDraft(
            setDistanceToKm(typed, distanceDraftUnit, modality),
            distanceUnit,
            modality
          )
        );
      }
    }
    setDistanceDraftUnit(distanceUnit);
    setEdited({
      weight: kept.weight,
      reps: kept.reps,
      duration: kept.duration,
      distance: kept.distance,
      effort: kept.effort,
    });
    // RPE alone commits per keystroke in edit mode, so a re-seed can arrive
    // mid-typing: leave the draft alone while its parse already matches the
    // committed value (e.g. "0" clamps to 1 — rewriting would jump the text
    // under the user's cursor). Blur still snaps the text via commitRpe. A
    // draft the user typed is kept while focused; an untouched one follows the
    // store even under the keyboard, so a watch edit shows and is not undone.
    if (
      !kept.effort &&
      (effortSwitched || parseEffortInput(rpeDraft) !== effortValue)
    ) {
      setRpeDraft(effortValue != null ? formatRpe(effortValue) : '');
    }
  }

  const weightInputRef = useRef<TextInputInstance>(null);
  const repsInputRef = useRef<TextInputInstance>(null);
  const durationInputRef = useRef<TextInputInstance>(null);
  const distanceInputRef = useRef<TextInputInstance>(null);
  const rpeInputRef = useRef<TextInputInstance>(null);

  // Move the keyboard to the commanded input when this row is the focused
  // cell. All rows keep their inputs mounted, so this does the real work only
  // for programmatic moves (the accessory bar's Next Set landing on this row,
  // a rest expiry, a stopped stopwatch handing the duration cell back) — a
  // native input-to-input move, so the keyboard never dips — and those keep
  // the Android IME retry. A user tap has already focused the input natively,
  // and Android asked the IME to show as part of that tap: the effect stands
  // down, because a retry firing while a slow IME is still animating in
  // issues a second showSoftInput mid-animation and the keyboard stutters.
  useEffect(() => {
    if (!isFocusedRow) return;
    const ref =
      activeField === 'reps'
        ? repsInputRef
        : activeField === 'duration'
          ? durationInputRef
          : activeField === 'distance'
            ? distanceInputRef
            : activeField === 'rpe'
              ? rpeInputRef
              : weightInputRef;
    if (ref.current?.isFocused()) return;
    return focusWithAndroidImeRetry(ref);
  }, [isFocusedRow, activeField]);

  // Edit-mode inputs are CONTROLLED by the form reducer (raw draft strings),
  // so the reducer is always current when Save reads it — no flush step, and
  // raw keystrokes like "102.55" survive to save without a kg round-trip.
  const editWeightText = set.editWeightText ?? '';
  const editRepsText = set.editRepsText ?? '';
  const editDistanceText = set.editDistanceText ?? '';

  // Assumed-value display text for a still-empty field (live only): the gray
  // placeholder in the cell, and what logging the set will record.
  const assumedWeightText =
    isLive && set.weight == null && assumed?.weight != null
      ? formatWeightDraft(assumed.weight, weightUnit)
      : null;

  const assumedDurationText =
    isLive && effectiveDurationSec == null && assumed?.duration != null
      ? String(assumed.duration)
      : null;

  // Fill-from-previous replaces whatever the row holds with last time's
  // values. A field the previous set lacks (e.g. a weight-only set) is left
  // alone rather than cleared.
  const canFillFromPrevious = previousSet != null;
  const handleFillFromPrevious = useCallback(() => {
    if (previousSet == null) return;
    const patch = previousSetFillPatch(previousSet, modality);
    if (Object.keys(patch).length === 0) return;
    onCommitField?.(setId, patch);
    // A focused row skips the store-driven re-seed (drafts win under the
    // keyboard), so mirror the fill into the drafts here; on an unfocused row
    // the re-seed writes the same values. The fill is committed above, so
    // it is not an edit left to write back.
    if (patch.weight != null) {
      setWeightDraft(formatWeightDraft(patch.weight, weightUnit));
    }
    if (patch.duration != null) setDurationDraft(String(patch.duration));
    if (patch.distance != null) {
      setDistanceDraft(
        formatDistanceDraft(patch.distance, distanceUnit, modality)
      );
    }
    if (patch.reps != null) setRepsDraft(String(patch.reps));
    // What the fill wrote is committed, so a field typed in before the fill is
    // no longer an unwritten edit. Fields the fill did not touch keep theirs.
    setEdited((previous) => ({
      weight: patch.weight != null ? false : previous.weight,
      reps: patch.reps != null ? false : previous.reps,
      duration: patch.duration != null ? false : previous.duration,
      distance: patch.distance != null ? false : previous.distance,
      effort: previous.effort,
    }));
  }, [previousSet, modality, distanceUnit, onCommitField, setId, weightUnit]);

  // Commit the parsed+clamped value on every keystroke — including empty → null
  // — so WorkoutDetailScreen's header Save, which reads the reducer synchronously
  // without waiting for blur, can never persist a stale or out-of-range RPE (e.g.
  // a cleared field keeping the old value, or an unclamped "11"). Raw text stays
  // in rpeDraft for display; blur still echoes the snapped value via commitRpe.
  const handleEditRpeChange = useCallback(
    (text: string) => {
      handleEffortTyped(text);
      onCommitField?.(setId, effortPatch(parseEffortInput(text)));
    },
    [handleEffortTyped, onCommitField, setId, effortPatch, parseEffortInput]
  );

  // Advance past this row: activate the next set's first value cell, or add a
  // set when this is the last row. All rows of one exercise share a modality,
  // so the next row's first cell is this row's. In-row hops (weight → reps →
  // RPE) are native focusField moves the screen's accessory bar makes through
  // the handle.
  const firstField: Exclude<SetInputField, 'rpe'> =
    firstSetInputField(modality);
  const handleAdvance = useCallback(() => {
    if (nextSetId) {
      onActivateSet?.(nextSetId, firstField);
      return;
    }
    if (entryId) onAddSet?.(entryId);
  }, [entryId, nextSetId, firstField, onActivateSet, onAddSet]);

  const writeWeight = useCallback(
    (text: string): boolean => {
      // Skip an unchanged value: the draft is seeded from the stored weight's
      // display form, so re-committing it would round-trip through the unit
      // conversion and drift the stored kg (e.g. 60 kg → 60.01 kg for a lbs
      // user). Only a real edit — a draft that no longer matches — reaches the
      // store. This also spares an unedited log a spurious revision bump.
      if (text === formatWeightDraft(set.weight, weightUnit)) return false;
      // Never edited here: the store may have moved on under it.
      if (!edited.weight) return false;
      // A bodyweight set accepts a sign. Every other modality rejects it, so a
      // pasted minus does not become a negative load.
      const value = isBodyweightModality(modality)
        ? parseSignedDecimalInput(text)
        : parseDecimalInput(text);
      // Quantized so the stored kg matches what the server will echo back —
      // an unrounded lbs conversion would differ post-save and re-seed the
      // row's drafts (see quantizeSetWeightKg).
      const weightKg = Number.isNaN(value)
        ? null
        : quantizeSetWeightKg(weightToKg(value, weightUnit));
      // A draft that parses back to the stored kg (e.g. more display decimals
      // than the seeded form) is also unchanged — skip the spurious write.
      if (weightKg === (set.weight ?? null)) return false;
      onCommitField?.(setId, { weight: weightKg });
      return true;
    },
    [modality, onCommitField, setId, weightUnit, set.weight, edited.weight]
  );

  const writeReps = useCallback(
    (text: string): boolean => {
      // Unchanged reps need no re-commit — skip the spurious store write.
      if (text === (set.reps != null ? String(set.reps) : '')) return false;
      if (!edited.reps) return false;
      const value = parseInt(text, 10);
      const reps = Number.isNaN(value) ? null : value;
      // A draft that parses back to the stored reps ("08") is unchanged too.
      if (reps === (set.reps ?? null)) return false;
      onCommitField?.(setId, { reps });
      return true;
    },
    [onCommitField, setId, set.reps, edited.reps]
  );

  const writeDuration = useCallback(
    (text: string): boolean => {
      // The draft is seeded from the legacy-aware effective seconds, so an
      // untouched legacy reps-as-seconds row commits nothing — only a real
      // edit writes `duration` (reps are never migrated silently).
      if (text === durationSeedText) return false;
      if (!edited.duration) return false;
      const value = parseInt(text, 10);
      const seconds = Number.isNaN(value) ? null : value;
      if (seconds === (set.duration ?? null)) return false;
      onCommitField?.(setId, { duration: seconds });
      return true;
    },
    [onCommitField, setId, set.duration, durationSeedText, edited.duration]
  );

  const writeDistance = useCallback(
    (text: string): boolean => {
      if (text === distanceSeedText) return false;
      if (!edited.distance) return false;
      const value = parseDecimalInput(text);
      // Three decimals of km is a millimetre: enough that a metre or a yard
      // survives the round trip.
      const km = Number.isNaN(value)
        ? null
        : Math.round(setDistanceToKm(value, distanceUnit, modality) * 1e6) /
          1e6;
      if (km === (set.distance ?? null)) return false;
      onCommitField?.(setId, { distance: km });
      return true;
    },
    [
      onCommitField,
      setId,
      set.distance,
      distanceSeedText,
      distanceUnit,
      modality,
      edited.distance,
    ]
  );

  // What the row's own handlers (blur, log, the accessory bar) call: the write,
  // then the field is no longer an unwritten edit. The deactivation effect
  // below uses the plain `write*` helpers instead, since it cannot set state;
  // the row is unfocused there and the next re-seed clears the flags.
  const commitWeight = useCallback(
    (text: string) => {
      writeWeight(text);
      setEdited((previous) => ({ ...previous, weight: false }));
    },
    [writeWeight]
  );
  const commitReps = useCallback(
    (text: string) => {
      writeReps(text);
      setEdited((previous) => ({ ...previous, reps: false }));
    },
    [writeReps]
  );
  const commitDuration = useCallback(
    (text: string) => {
      writeDuration(text);
      setEdited((previous) => ({ ...previous, duration: false }));
    },
    [writeDuration]
  );
  const commitDistance = useCallback(
    (text: string) => {
      writeDistance(text);
      setEdited((previous) => ({ ...previous, distance: false }));
    },
    [writeDistance]
  );

  // Store-commit only, no draft echo — the deactivation effect below may call
  // this, and setting state from an effect is forbidden. Unchanged RPE needs
  // no re-commit; the draft already holds its snapped display form. A draft
  // that snaps to the stored value (an edit row's per-keystroke commit already
  // landed it) is unchanged too.
  const commitRpeValue = useCallback(
    (text: string) => {
      // Never typed here: the store may have moved on under it (a watch edit).
      if (!edited.effort) return;
      if (text === (effortValue != null ? formatRpe(effortValue) : '')) return;
      const value = parseEffortInput(text);
      if (value === effortValue) return;
      onCommitField?.(setId, effortPatch(value));
    },
    [
      onCommitField,
      setId,
      effortValue,
      effortPatch,
      parseEffortInput,
      edited.effort,
    ]
  );

  // Blur handler: commit, then snap the visible text to the committed form
  // (e.g. "8.3" → "8.5"). Event-handler only.
  const commitRpe = useCallback(
    (text: string) => {
      commitRpeValue(text);
      const value = parseEffortInput(text);
      setRpeDraft(value != null ? formatRpe(value) : '');
      // Committed, so a later store change (a watch edit) is not written over.
      setEdited((previous) => ({ ...previous, effort: false }));
    },
    [commitRpeValue, parseEffortInput]
  );

  // Live only: commit any in-progress drafts when this row stops being the
  // focused cell. Blur alone can't be trusted to land the commit — the
  // accessory Done button and a tap on another row's cell both deactivate
  // this row first. The unchanged-value guards inside each commit helper make
  // this idempotent with any blur that did fire. Edit rows don't flush:
  // they're controlled by the form reducer per keystroke, and this row's
  // local drafts can hold stale values there.
  const writeDrafts = useCallback(() => {
    if (durationLike) {
      writeDuration(durationDraft);
      if (cardioDistance) writeDistance(distanceDraft);
    } else if (weightDuration) {
      writeWeight(weightDraft);
      writeDuration(durationDraft);
    } else if (weightDistance) {
      writeWeight(weightDraft);
      writeDistance(distanceDraft);
    } else {
      writeWeight(weightDraft);
      writeReps(repsDraft);
    }
    if (isEffortColumn) commitRpeValue(rpeDraft);
  }, [
    durationLike,
    cardioDistance,
    weightDuration,
    weightDistance,
    writeWeight,
    writeReps,
    writeDuration,
    writeDistance,
    commitRpeValue,
    isEffortColumn,
    weightDraft,
    repsDraft,
    durationDraft,
    distanceDraft,
    rpeDraft,
  ]);
  useEffect(() => {
    if (!isLive || isFocusedRow) return;
    writeDrafts();
  }, [isLive, isFocusedRow, writeDrafts]);

  // A row unmounted while it holds the keyboard (the focus view paging to
  // another exercise) never sees a blur or a deactivation render, so flush
  // once on the way out. It reads the latest writers through a ref so the
  // cleanup runs on unmount only, not on every keystroke, and goes through
  // the same edited / unchanged guards: an untouched draft writes nothing.
  // A draft typed for RPE is committed to RPE when the column switches to RIR
  // (and vice versa): the previous render's writer still targets the field the
  // draft was typed for, like FocusSetRow's useStepperField commitKey flush.
  const effortFlushRef = useRef({ field: effortField, flush: () => {} });
  useEffect(() => {
    const previous = effortFlushRef.current;
    if (previous.field !== effortField) previous.flush();
    effortFlushRef.current = {
      field: effortField,
      flush: () => commitRpeValue(rpeDraft),
    };
  });

  const unmountFlushRef = useRef<() => void>(() => {});
  useEffect(() => {
    unmountFlushRef.current = isLive && isFocusedRow ? writeDrafts : () => {};
  });
  useEffect(() => () => unmountFlushRef.current(), []);

  // Commit every in-progress draft of the row, for the row's own Log and for
  // a Log pressed outside it (the bottom bar, through the accessory handle).
  const commitDrafts = useCallback(() => {
    if (durationLike) {
      commitDuration(durationDraft);
      if (cardioDistance) commitDistance(distanceDraft);
    } else if (weightDuration) {
      commitWeight(weightDraft);
      commitDuration(durationDraft);
    } else if (weightDistance) {
      commitWeight(weightDraft);
      commitDistance(distanceDraft);
    } else {
      commitWeight(weightDraft);
      commitReps(repsDraft);
    }
    if (isEffortColumn) commitRpe(rpeDraft);
  }, [
    durationLike,
    cardioDistance,
    weightDuration,
    weightDistance,
    commitWeight,
    commitReps,
    commitDuration,
    commitDistance,
    commitRpe,
    isEffortColumn,
    weightDraft,
    repsDraft,
    durationDraft,
    distanceDraft,
    rpeDraft,
  ]);
  // Log the set: flush any in-progress edits first so the values the user
  // sees are exactly what gets completed (and autosaved). The completion
  // haptic fires in the store (selection tick, or the stronger success buzz on
  // a PR), so it stays mutually exclusive.
  const handleLog = useCallback(() => {
    commitDrafts();
    onComplete?.(setId);
  }, [commitDrafts, onComplete, setId]);

  // Register this row's accessory handle for the screen's sticky bar (live
  // and edit — view rows have nothing to dispatch to). The handle is
  // registered once per key with stable closures — `log`/`advance` read the
  // latest handlers through refs so the registration doesn't churn on every
  // draft keystroke, and `focusField` moves focus via refs (a native
  // input-to-input move, so the keyboard stays attached).
  const handleLogRef = useRef(handleLog);
  const handleAdvanceRef = useRef(handleAdvance);
  const flushWeightRef = useRef(() => commitWeight(weightDraft));
  // Edit rows are written per keystroke by the form reducer and their local
  // drafts can be stale, so only a live row flushes every draft.
  const flushDraftsRef = useRef(() => {});
  useEffect(() => {
    handleLogRef.current = handleLog;
    handleAdvanceRef.current = handleAdvance;
    flushWeightRef.current = () => commitWeight(weightDraft);
    flushDraftsRef.current = isLive ? commitDrafts : () => {};
  });
  useEffect(() => {
    if (readOnly || !onRegisterAccessoryHandle) return;
    const key = renderKey ?? setId;
    onRegisterAccessoryHandle(key, {
      log: () => handleLogRef.current(),
      focusField: (field) => {
        const ref =
          field === 'reps'
            ? repsInputRef
            : field === 'duration'
              ? durationInputRef
              : field === 'distance'
                ? distanceInputRef
                : field === 'rpe'
                  ? rpeInputRef
                  : weightInputRef;
        ref.current?.focus();
      },
      advance: () => handleAdvanceRef.current(),
      flushWeight: () => flushWeightRef.current(),
      flushDrafts: () => flushDraftsRef.current(),
    });
    return () => onRegisterAccessoryHandle(key, null);
  }, [readOnly, renderKey, setId, onRegisterAccessoryHandle]);

  const metricValue = ((): { text: string; color?: string } => {
    switch (metricColumn) {
      case 'rpe': {
        if (set.rpe == null) return { text: '–' };
        return {
          text: formatRpe(set.rpe),
          color: rpeToneColors[getRpeTone(set.rpe)],
        };
      }
      case 'rir': {
        if (set.rir == null) return { text: '–' };
        return { text: formatRpe(set.rir) };
      }
      case 'volume':
      case 'e1rm':
      case 'tenrm':
        return {
          text: weightMetricText(
            metricColumn,
            set,
            modality,
            bodyWeightKg,
            weightUnit,
            loadConvention,
            bodyweightPercentage
          ),
        };
    }
  })();

  const sideLetter =
    set.side === 'left'
      ? t('workout.sideLeftShort', { defaultValue: 'L' })
      : set.side === 'right'
        ? t('workout.sideRightShort', { defaultValue: 'R' })
        : '';
  const setLabel = `${setTypeLetter(set.set_type) ?? String(displayNumber)}${sideLetter}`;

  const setIndicator = (
    <Text
      className={
        stacked ? 'text-sm text-text-secondary' : 'text-sm text-text-muted'
      }
      style={[
        { fontVariant: ['tabular-nums'] },
        state === 'current'
          ? { color: accentPrimary, fontWeight: '700' }
          : null,
      ]}
    >
      {setLabel}
    </Text>
  );

  // Tap the set number (or long-press the row) to change this set's type. The
  // menu anchors to the number cell, measured on demand.
  const setNumberRef = useRef<ViewInstance>(null);
  const openSetTypeMenu = useCallback(() => {
    if (!onPressSetType) return;
    measureAnchoredMenuTrigger(setNumberRef.current, (anchor) =>
      onPressSetType(setId, anchor)
    );
  }, [onPressSetType, setId]);

  // A wired long-press wins (live/edit: expand the row's note panel; view:
  // "Start workout here"); the set-type menu is otherwise the long-press
  // fallback for surfaces that only offer the type picker (the preset form).
  // The set-number tap always opens the type menu independently of this.
  const longPress = onLongPress
    ? () => onLongPress(setId)
    : onPressSetType
      ? openSetTypeMenu
      : undefined;

  const setNumberAnchor = (
    <View
      ref={setNumberRef}
      collapsable={false}
      className={stacked ? 'items-center' : 'w-9 items-center'}
    >
      {onPressSetType ? (
        <Pressable
          onPress={openSetTypeMenu}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.setRow.changeType', {
            defaultValue: 'Change type for set {{setNumber}}',
            setNumber: set.set_number,
          })}
        >
          {setIndicator}
        </Pressable>
      ) : (
        setIndicator
      )}
    </View>
  );
  // Duration tables spread their content columns equally (see the card's
  // header row); the anchor view stays w-9 so the set-type menu anchors to
  // the number itself, not the whole column.
  const setNumberControl =
    durationLike && !stacked ? (
      <View className="flex-1 items-center">{setNumberAnchor}</View>
    ) : (
      setNumberAnchor
    );

  // The focus table's check cell: a 44 pt rounded chip, accent once logged
  // (like the stepper rows'), a muted tick while it still waits.
  const logLocked = useFocusLogLocked() && !reLogAllowed;
  const focusCheckCell = (
    done: boolean,
    onPress: () => void,
    label: string
  ) => (
    <Pressable
      onPress={onPress}
      disabled={logLocked && !done}
      accessibilityState={{ disabled: logLocked && !done }}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      accessibilityRole="button"
      accessibilityLabel={label}
      className={`h-[34px] w-[34px] items-center justify-center rounded-[12px] active:opacity-80 ${done ? '' : 'bg-raised'}`}
      style={{
        ...(done ? { backgroundColor: accentPrimary } : null),
        ...(logLocked && !done ? { opacity: LOG_LOCKED_OPACITY } : null),
      }}
    >
      <Icon
        name="checkmark"
        size={17}
        color={done ? '#ffffff' : textMuted}
        weight="bold"
      />
    </Pressable>
  );

  const checkControl = (() => {
    if (focusLook && isLive && !readOnly) {
      const done = state === 'done';
      return focusCheckCell(
        done,
        done ? () => onUncomplete?.(setId) : handleLog,
        done
          ? t('activeWorkout.setRow.incomplete', {
              defaultValue: 'Un-complete set {{setNumber}}',
              setNumber: set.set_number,
            })
          : t('activeWorkout.setRow.log', {
              defaultValue: 'Log set {{setNumber}}',
              setNumber: set.set_number,
            })
      );
    }
    if (state === 'done') {
      if (readOnly) {
        return <CompletionCheck size={28} />;
      }
      return (
        <Pressable
          onPress={() => onUncomplete?.(setId)}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.setRow.incomplete', {
            defaultValue: 'Un-complete set {{setNumber}}',
            setNumber: set.set_number,
          })}
        >
          <CompletionCheck size={28} />
        </Pressable>
      );
    }
    if (state === 'current') {
      return (
        <Pressable
          onPress={handleLog}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={t('activeWorkout.setRow.log', {
            defaultValue: 'Log set {{setNumber}}',
            setNumber: set.set_number,
          })}
        >
          <LogCircle color={accentPrimary} />
        </Pressable>
      );
    }
    // Every upcoming set is independently loggable (tap its ring) so the user
    // can skip ahead — complete a later set without finishing the earlier ones,
    // which stay as re-loggable holes. Read-only surfaces have no logging, so
    // their upcoming rows keep a blank column (the w-10 wrapper aligns it).
    if (!isLive) return null;
    return (
      <Pressable
        onPress={handleLog}
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        accessibilityRole="button"
        accessibilityLabel={t('activeWorkout.setRow.log', {
          defaultValue: 'Log set {{setNumber}}',
          setNumber: set.set_number,
        })}
      >
        <View
          className="h-7 w-7 rounded-full border-2 items-center justify-center"
          style={{ borderColor: textMuted }}
        />
      </Pressable>
    );
  })();

  // Edit mode's last-column control. With a toggle handler it's a tappable
  // completion checkbox (green check when done, empty ring otherwise); without
  // one it's a static check (e.g. preset forms, which have no completion). Set
  // deletion in edit mode lives on swipe + the long-press menu, not here.
  const completedCheck = <CompletionCheck size={28} testID="completed-badge" />;
  const editLastCell = onToggleComplete ? (
    <Pressable
      onPress={() => onToggleComplete(setId)}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel={
        completedBadge
          ? t('activeWorkout.setRow.incomplete', {
              defaultValue: 'Un-complete set {{setNumber}}',
              setNumber: set.set_number,
            })
          : t('activeWorkout.setRow.complete', {
              defaultValue: 'Mark set {{setNumber}} complete',
              setNumber: set.set_number,
            })
      }
    >
      {completedBadge ? (
        completedCheck
      ) : (
        <View
          className="h-7 w-7 rounded-full border-2 items-center justify-center"
          style={{ borderColor: textMuted }}
        />
      )}
    </Pressable>
  ) : completedBadge ? (
    completedCheck
  ) : null;

  const showRpeInput = isEffortColumn && (!isEdit || rpeEditable);

  // PREVIOUS column (only when the consumer passes the prop). The value is a
  // tap target while it can still fill something; otherwise inert gray text.
  const previousCell =
    previousSet !== undefined ? (
      <Pressable
        className={`${stacked ? 'w-full' : durationLike ? 'flex-1' : 'flex-1 max-w-20'} items-center py-1`}
        onPress={handleFillFromPrevious}
        onLongPress={longPress}
        disabled={!canFillFromPrevious}
        accessibilityRole={canFillFromPrevious ? 'button' : undefined}
        accessibilityLabel={
          canFillFromPrevious
            ? t('activeWorkout.setRow.fillFromPrevious', {
                defaultValue: 'Fill set {{setNumber}} from previous',
                setNumber: set.set_number,
              })
            : undefined
        }
      >
        <Text
          className="text-center text-xs text-text-secondary"
          style={{ fontVariant: ['tabular-nums'] }}
        >
          {previousSet != null
            ? formatRecentSessionSet(
                previousSet,
                weightUnit,
                t,
                modality,
                distanceUnit
              )
            : '-'}
        </Text>
      </Pressable>
    ) : null;

  const displayWeight =
    set.weight != null
      ? formatSetWeightText(
          formatFocusWeight(
            storedWeightInUnit(set.weight, weightUnit),
            weightUnit
          ),
          set.weight,
          modality
        )
      : '–';
  const displayReps = set.reps != null ? String(set.reps) : '–';

  const reading = (value: string) => (
    <Text
      className={`${stacked ? 'max-w-full' : 'flex-1'} text-center text-sm text-text-primary`}
      style={{ fontVariant: ['tabular-nums'] }}
    >
      {value}
    </Text>
  );

  // Live and edit cells: always-mounted inputs. Focus lands natively on tap
  // and is reported up through onActivateSet/onActivateRpe so the screen can
  // mark the focused row and target its sticky accessory bar; because the
  // inputs never unmount, moving between cells — same row or another — never
  // leaves the keyboard without a responder, so it stays up. Live cells are
  // backed by this row's drafts (committed on blur/log) with the assumed
  // values as gray placeholders; edit cells are controlled by the form
  // reducer (weight/reps per keystroke; RPE snapped per keystroke) so a
  // header Save reads the draft synchronously with no flush step.
  // iOS's decimal pad has no minus key, and an assisted bodyweight set needs
  // one; Android's numeric pad carries it.
  const weightKeyboardType = !isBodyweightModality(modality)
    ? 'decimal-pad'
    : Platform.OS === 'ios'
      ? 'numbers-and-punctuation'
      : 'numeric';
  const weightInputCell = (
    <View className={stacked ? 'w-full items-center' : 'w-16 items-center'}>
      <CellInput
        inputRef={weightInputRef}
        value={isEdit ? editWeightText : weightDraft}
        onChangeText={
          isEdit
            ? (text) => onEditFieldChange?.(setId, 'weight', text)
            : handleWeightTyped
        }
        onBlur={isEdit ? undefined : () => commitWeight(weightDraft)}
        onFocus={() => onActivateSet?.(setId, 'weight')}
        keyboardType={weightKeyboardType}
        accessibilityLabel={t('activeWorkout.setRow.weight', {
          defaultValue: 'Weight',
        })}
        className="w-full"
        placeholder={isEdit ? '–' : (assumedWeightText ?? '–')}
        flat
      />
    </View>
  );
  const repsInputCell = (
    <View className={`${cellWidth} items-center`}>
      <CellInput
        inputRef={repsInputRef}
        value={isEdit ? editRepsText : repsDraft}
        onChangeText={
          isEdit
            ? (text) => onEditFieldChange?.(setId, 'reps', text)
            : handleRepsTyped
        }
        onBlur={isEdit ? undefined : () => commitReps(repsDraft)}
        onFocus={() => onActivateSet?.(setId, 'reps')}
        keyboardType="number-pad"
        accessibilityLabel={t('activeWorkout.setRow.reps', {
          defaultValue: 'Reps',
        })}
        className={stacked ? 'w-full' : 'w-16 max-w-full'}
        placeholder={
          isEdit ? '–' : assumed?.reps != null ? String(assumed.reps) : '–'
        }
        flat
      />
    </View>
  );
  const assumedDistanceText =
    isLive && set.distance == null && assumed?.distance != null
      ? formatDistanceDraft(assumed.distance, distanceUnit, modality)
      : null;
  const distanceInputCell = (
    <View className={`${cellWidth} items-center`}>
      <CellInput
        inputRef={distanceInputRef}
        value={isEdit ? editDistanceText : distanceDraft}
        onChangeText={
          isEdit
            ? (text) => onEditFieldChange?.(setId, 'distance', text)
            : handleDistanceTyped
        }
        onBlur={isEdit ? undefined : () => commitDistance(distanceDraft)}
        onFocus={() => onActivateSet?.(setId, 'distance')}
        keyboardType="decimal-pad"
        accessibilityLabel={t('activeWorkout.setRow.distance', {
          defaultValue: 'Distance',
        })}
        className={stacked ? 'w-full' : 'w-16 max-w-full'}
        placeholder={isEdit ? '–' : (assumedDistanceText ?? '–')}
        flat
      />
    </View>
  );

  // Timed/hold-set stopwatch. The start time lives in the persisted store
  // (keyed by set id), so it survives this row unmounting, a collapsed card
  // and a cold start; only the ticking display is local.
  const stopwatchStartedAt = useActiveWorkoutStore(
    (s) => s.setTimerStartedAt[setId] ?? null
  );
  const [stopwatchNowMs, setStopwatchNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (stopwatchStartedAt == null) return;
    const interval = setInterval(() => setStopwatchNowMs(Date.now()), 500);
    return () => clearInterval(interval);
  }, [stopwatchStartedAt]);
  const stopwatchElapsedSec =
    stopwatchStartedAt != null
      ? Math.max(0, Math.floor((stopwatchNowMs - stopwatchStartedAt) / 1000))
      : 0;
  // The focus view runs timed holds from its own Ready card and panel.
  const showStopwatch = isLive && !readOnly && state !== 'done' && !focusLook;

  const handleToggleStopwatch = useCallback(() => {
    const store = useActiveWorkoutStore.getState();
    if (stopwatchStartedAt == null) {
      setStopwatchNowMs(Date.now());
      store.startSetTimer(setId);
      return;
    }
    const elapsed = store.stopSetTimer(setId);
    if (elapsed == null) return;
    // Pre-fill the measured time and hand the cell back for a correction.
    setDurationDraft(String(elapsed));
    onActivateSet?.(setId, 'duration');
  }, [stopwatchStartedAt, setId, onActivateSet]);

  const durationInputCell = (
    <View
      className={
        stacked
          ? 'w-full items-center'
          : 'flex-1 flex-row flex-wrap items-center justify-center'
      }
      style={{ gap: 4 }}
    >
      <CellInput
        inputRef={durationInputRef}
        value={
          stopwatchStartedAt != null
            ? String(stopwatchElapsedSec)
            : isEdit
              ? set.duration != null
                ? String(set.duration)
                : ''
              : durationDraft
        }
        onChangeText={
          isEdit
            ? (text) => onEditFieldChange?.(setId, 'duration', text)
            : handleDurationTyped
        }
        onBlur={
          isEdit || stopwatchStartedAt != null
            ? undefined
            : () => commitDuration(durationDraft)
        }
        onFocus={() => onActivateSet?.(setId, 'duration')}
        editable={stopwatchStartedAt == null}
        keyboardType="number-pad"
        accessibilityLabel={t('activeWorkout.setRow.duration', {
          defaultValue: 'Duration',
        })}
        className={stacked ? 'w-full' : 'w-16 max-w-full'}
        placeholder={
          isEdit
            ? effectiveDurationSec != null
              ? String(effectiveDurationSec)
              : '–'
            : (assumedDurationText ?? '–')
        }
        flat
      />
      {showStopwatch && (
        <Pressable
          onPress={handleToggleStopwatch}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={
            stopwatchStartedAt != null
              ? t('activeWorkout.setRow.stopTimer', {
                  defaultValue: 'Stop stopwatch',
                })
              : t('activeWorkout.setRow.startTimer', {
                  defaultValue: 'Start stopwatch',
                })
          }
          className="p-1.5 rounded-full"
          style={{
            backgroundColor:
              stopwatchStartedAt != null
                ? stopwatchRunningColor
                : withAlpha(accentPrimary, 0.15),
          }}
        >
          <Icon
            name={stopwatchStartedAt != null ? 'stop' : 'play'}
            size={12}
            color={stopwatchStartedAt != null ? surfaceColor : accentPrimary}
          />
        </Pressable>
      )}
    </View>
  );
  // RPE stays a mounted input on every row like weight/reps; the committed
  // value's effort tone carries into the input text so the tint survives the
  // cell being an input.
  const rpeInputCell = showRpeInput ? (
    <View className={stacked ? 'w-full items-center' : 'w-14 items-center'}>
      <CellInput
        inputRef={rpeInputRef}
        value={rpeDraft}
        onChangeText={isEdit ? handleEditRpeChange : handleEffortTyped}
        onBlur={() => commitRpe(rpeDraft)}
        onFocus={() => onActivateRpe?.(setId)}
        keyboardType="decimal-pad"
        accessibilityLabel={
          effortField === 'rir'
            ? t('activeWorkout.setRow.rir', { defaultValue: 'RIR' })
            : t('activeWorkout.setRow.rpe', { defaultValue: 'RPE' })
        }
        className={stacked ? 'w-full' : 'w-11'}
        flat
        textColor={metricValue.color}
      />
    </View>
  ) : null;

  // Keep editable cells mounted across width and font changes so a draft
  // retains focus. Read-only fields can pair the label and value on one line.
  const field = (name: string | false | undefined, value: React.ReactNode) => {
    const label = name && (
      <Text className="max-w-full text-center text-xs font-semibold uppercase text-text-secondary">
        {name}
      </Text>
    );
    return readOnly && stacked ? (
      <View className="w-full flex-row flex-wrap items-center justify-between gap-x-2">
        {label}
        {value}
      </View>
    ) : (
      <>
        {label}
        {value}
      </>
    );
  };

  // Read-only surfaces don't dim done rows: a finished workout is all done
  // rows, and dimming everything would read as disabled. The cursor row is a
  // rounded accent pill (matching its focused input variant); done rows dim.
  const isCursor = state === 'current';
  const doneDim = !readOnly && state === 'done';
  const row = (
    <Pressable
      testID="set-row"
      accessible={readOnly}
      onLongPress={longPress}
      className={`${stacked ? 'gap-2 border-b border-border-subtle' : 'flex-row items-center'} ${focusLook ? 'py-1' : isLive ? 'py-2' : 'py-2.5'} px-1 ${isCursor && !focusLook ? 'rounded-xl' : focusLook ? '' : 'bg-background'}`}
      style={
        isCursor && !focusLook
          ? { backgroundColor: withAlpha(accentPrimary, 0.12) }
          : undefined
      }
    >
      {/* Done rows recede (opacity 0.62), but the completion check lives outside
          this wrapper so its green stays vivid and matches the card/rail badges. */}
      <View
        testID="set-row-content"
        className={
          stacked ? 'items-center gap-1' : 'flex-1 shrink flex-row items-center'
        }
        style={doneDim ? { opacity: 0.62 } : undefined}
      >
        {field(
          stacked && t('workout.set', { defaultValue: 'Set' }),
          setNumberControl
        )}
        {previousCell &&
          field(
            stacked && t('workout.prev', { defaultValue: 'Prev' }),
            previousCell
          )}
        {!durationLike &&
          modality !== 'reps_only' &&
          field(
            stacked &&
              (weightUnit === 'kg'
                ? t('workout.kg', { defaultValue: 'kg' })
                : t('workout.lbs', { defaultValue: 'lb' })),
            readOnly ? reading(displayWeight) : weightInputCell
          )}
        {(durationLike || weightDuration) &&
          field(
            stacked && t('workout.sec', { defaultValue: 'Sec' }),
            readOnly ? reading(durationSeedText || '–') : durationInputCell
          )}
        {(weightDistance ||
          cardioDistance ||
          (readOnly && modality === 'duration_distance')) &&
          field(
            stacked && setDistanceUnitLabel(distanceUnit, modality),
            readOnly
              ? reading(
                  set.distance != null
                    ? formatLocalizedNumber(
                        setDistanceFromKm(set.distance, distanceUnit, modality),
                        {
                          maximumFractionDigits: weightDistance ? 1 : 2,
                        }
                      )
                    : '–'
                )
              : distanceInputCell
          )}
        {!durationLike &&
          !weightDuration &&
          !weightDistance &&
          field(
            stacked && t('workout.reps', { defaultValue: 'Reps' }),
            readOnly ? reading(displayReps) : repsInputCell
          )}
        {field(
          stackedMetricLabel,
          !readOnly && rpeInputCell != null ? (
            rpeInputCell
          ) : (
            <Text
              className={
                stacked
                  ? 'max-w-full text-center text-sm'
                  : 'w-14 text-center text-sm'
              }
              style={[
                { fontVariant: ['tabular-nums'] },
                { color: metricValue.color ?? textMuted },
              ]}
            >
              {metricValue.text}
            </Text>
          )
        )}
      </View>
      <View
        className={
          stacked
            ? 'items-center'
            : focusLook
              ? 'w-[34px] items-center'
              : 'w-10 items-center'
        }
      >
        {isEdit ? editLastCell : checkControl}
      </View>
    </Pressable>
  );

  if (readOnly || disableSwipeDelete) return row;

  return (
    <ReanimatedSwipeable
      renderRightActions={(progress) => (
        <SwipeRevealedDelete progress={progress}>
          <SetSwipeDeleteAction
            onPress={() => onDelete?.(setId)}
            height={focusLook ? 34 : undefined}
            accessibilityLabel={t('activeWorkout.setRow.delete', {
              defaultValue: 'Delete set {{setNumber}}',
              setNumber: set.set_number,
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
}

export default React.memo(ActiveWorkoutSetRow);
