import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  GripVertical,
  Plus,
  X,
  ChevronDown,
  ChevronUp,
  Copy,
  CopyPlus,
  Repeat,
  Book,
  Dumbbell,
  HeartPulse,
  Trophy,
  Layers,
  Info, // <-- Added Info icon
} from 'lucide-react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import ExerciseHistoryDisplay from '@/components/ExerciseHistoryDisplay';
import { SortableSetItem } from './SortableWorkoutSet';
import { CardioLog } from './CardioLog';
import { kgToLbs, lbsToKg } from '@/utils/unitConversions';
import type {
  WorkoutPreset,
  SetFieldKey,
  SortableSetData,
  SortableExerciseItemData,
} from '@/types/workout';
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
  REP_RANGE_MIN_MAX,
  REP_STEP_MAX,
  boundedDoubleProgressionTop,
  boundedRepRangeMin,
  doubleProgressionBottom,
  gymMachineTitle,
  PresetSessionResponse,
  resolveExerciseModality,
  type GymMachineResponse,
  type PresetExerciseMachine,
  exerciseDistanceFromKm,
  exerciseDistanceToKm,
  ownDistanceUnit,
} from '@workspace/shared';
import { SetColumnHeaders } from './SetHeader';
import { toSetTableModality } from '@/constants/exercises';
import { usePreferences } from '@/contexts/PreferencesContext';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';

import i18n from 'i18next';
type PresetMetadata = WorkoutPreset | PresetSessionResponse;

const SUPERSET_COLORS: Record<
  number,
  { border: string; bg: string; text: string; label: string }
> = {
  1: {
    border: 'border-l-blue-500',
    bg: 'bg-blue-500/15',
    text: 'text-blue-400',
    get label() {
      return i18n.t('exercises.sortableExerciseItem.supersetA', 'SUPERSET A');
    },
  },
  2: {
    border: 'border-l-purple-500',
    bg: 'bg-purple-500/15',
    text: 'text-purple-400',
    get label() {
      return i18n.t('exercises.sortableExerciseItem.supersetB', 'SUPERSET B');
    },
  },
  3: {
    border: 'border-l-emerald-500',
    bg: 'bg-emerald-500/15',
    text: 'text-emerald-400',
    get label() {
      return i18n.t('exercises.sortableExerciseItem.supersetC', 'SUPERSET C');
    },
  },
  4: {
    border: 'border-l-amber-500',
    bg: 'bg-amber-500/15',
    text: 'text-amber-400',
    get label() {
      return i18n.t('exercises.sortableExerciseItem.supersetD', 'SUPERSET D');
    },
  },
};
export type WorkoutSetField =
  | 'id'
  | 'notes'
  | 'distance'
  | 'set_number'
  | 'set_type'
  | 'reps'
  | 'weight'
  | 'duration'
  | 'rest_time'
  | 'rpe'
  | 'target_pace'
  | 'target_rpe';
interface SortableExerciseItemProps {
  ex: SortableExerciseItemData & {
    progression_mode?:
      | 'rep_goal'
      | 'fixed'
      | 'step_load'
      | 'manual'
      | 'double_progression'
      | null;
    rep_goal?: number | null;
    increment_type?: 'weight' | 'reps' | null;
    increment_value?: number | null;
    equipment_brand?: string | null;
    ramp_increment?: number | null;
    failures_allowed?: number | null;
    deload_percent?: number | null;
    amrap_bonus_reps?: number | null;
    amrap_bonus_multiplier?: number | null;
    rep_range_min?: number | null;
    rep_step?: number | null;
    superset_group?: number | null;
    machine_id?: string | null;
    machine?: PresetExerciseMachine | null;
  };
  exerciseIndex: number;
  onRemoveExercise: (index: number) => void;
  /* eslint-disable @typescript-eslint/no-explicit-any */
  onSetChange: (
    exerciseIndex: number,
    setIndex: number,
    field: any,
    value: any
  ) => void;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  onDuplicateSet: (exerciseIndex: number, setIndex: number) => void;
  onRemoveSet: (exerciseIndex: number, setIndex: number) => void;
  onAddSet?: (exerciseIndex: number) => void;
  onCopyExercise?: (ex: SortableExerciseItemData) => void;
  onReplaceExercise?: (exerciseIndex: number) => void;
  onDuplicateExercise?: (exerciseIndex: number) => void;
  onReorderSets?: (
    exerciseIndex: number,
    oldIndex: number,
    newIndex: number
  ) => void;
  onExerciseFieldChange?: (
    exerciseIndex: number,
    field: string,
    value: string | number | null
  ) => void;
  weightUnit: string;
  workoutPresets?: PresetMetadata[];
  simplified?: boolean;
  /**
   * The person's gym machines (#3990). Given only where a machine can be
   * saved (the preset form); without it no machine picker is shown.
   */
  machines?: readonly GymMachineResponse[];
  /**
   * `machines` comes from a server read made after the form opened, so a
   * linked machine missing from it really was deleted.
   */
  machinesConfirmed?: boolean;
}

/** A stored kg increment in the lifter's unit, trimmed for an input. */
function formatKgIncrementForInput(kg: number, weightUnit: string): string {
  if (weightUnit === 'kg') return String(Math.round(kg * 100) / 100);
  // numeric(6,2) kg makes 10 lb read back as 10.009 lb; one decimal restores it.
  return String(Math.round(kgToLbs(kg) * 10) / 10);
}

function displayWeightToKg(value: number, weightUnit: string): number {
  return weightUnit === 'kg' ? value : lbsToKg(value);
}

/**
 * A typed failure-handling or AMRAP setting: empty or unreadable is null
 * (off, or the default), anything else is held within what the server takes.
 */
function boundedSetting(
  text: string,
  min: number,
  max: number,
  integer: boolean
): number | null {
  const num = integer ? parseInt(text, 10) : parseFloat(text);
  if (!text.trim() || isNaN(num)) return null;
  return Math.min(max, Math.max(min, num));
}

const optionalText = (value: number | null | undefined) =>
  value == null ? '' : String(value);

/** What each failure-handling field accepts; the multiple must be above 1. */
const FAILURE_SETTING_BOUNDS = {
  failures_allowed: { min: 0, max: FAILURES_ALLOWED_MAX, integer: true },
  deload_percent: {
    min: DELOAD_PERCENT_MIN,
    max: DELOAD_PERCENT_MAX,
    integer: false,
  },
  amrap_bonus_reps: { min: 1, max: AMRAP_BONUS_REPS_MAX, integer: true },
  amrap_bonus_multiplier: {
    min: 1.1,
    max: AMRAP_BONUS_MULTIPLIER_MAX,
    integer: false,
  },
  // Double progression: the rep step (the bottom is held under the top).
  rep_step: { min: 1, max: REP_STEP_MAX, integer: true },
} as const;

export const SortableExerciseItem = ({
  ex,
  exerciseIndex,
  onRemoveExercise,
  onSetChange,
  onDuplicateSet,
  onRemoveSet,
  onAddSet,
  onCopyExercise,
  onReplaceExercise,
  onDuplicateExercise,
  onReorderSets,
  onExerciseFieldChange,
  weightUnit,
  workoutPresets,
  simplified = false,
  machines,
  machinesConfirmed = false,
}: SortableExerciseItemProps) => {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(true);
  const [isGuideOpen, setIsGuideOpen] = useState(false);
  const { distanceUnit: accountDistanceUnit } = usePreferences();

  // Local React State
  const [progressionMode, setProgressionMode] = useState<
    'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression'
  >(ex.progression_mode ?? 'rep_goal');
  const [repGoal, setRepGoal] = useState<string>(
    ex.rep_goal != null ? String(ex.rep_goal) : ''
  );
  const [incrementType, setIncrementType] = useState<'weight' | 'reps'>(
    ex.increment_type ?? 'weight'
  );
  // Weight increments are stored kg and edited in the lifter's unit.
  const [incrementValue, setIncrementValue] = useState<string>(() =>
    ex.increment_value == null
      ? ''
      : (ex.increment_type === 'reps' &&
            ex.progression_mode !== 'double_progression') ||
          ex.progression_mode === 'step_load'
        ? String(ex.increment_value)
        : formatKgIncrementForInput(ex.increment_value, weightUnit)
  );
  const [rampIncrement, setRampIncrement] = useState<string>(() =>
    ex.ramp_increment
      ? formatKgIncrementForInput(ex.ramp_increment, weightUnit)
      : ''
  );
  // Failure handling and AMRAP bonus (#3834): empty = off / default.
  const [failuresAllowed, setFailuresAllowed] = useState<string>(() =>
    optionalText(ex.failures_allowed)
  );
  const [deloadPercent, setDeloadPercent] = useState<string>(() =>
    optionalText(ex.deload_percent)
  );
  const [amrapBonusReps, setAmrapBonusReps] = useState<string>(() =>
    optionalText(ex.amrap_bonus_reps)
  );
  const [amrapBonusMultiplier, setAmrapBonusMultiplier] = useState<string>(() =>
    optionalText(ex.amrap_bonus_multiplier)
  );
  // Double progression: empty range = 8 to 12 (the bottom always under the
  // top), empty step = 1.
  const [repRangeMin, setRepRangeMin] = useState<string>(() =>
    optionalText(ex.rep_range_min)
  );
  const [repStep, setRepStep] = useState<string>(() =>
    optionalText(ex.rep_step)
  );
  const [equipmentBrand, setEquipmentBrand] = useState<string>(
    ex.equipment_brand ?? ''
  );
  const [supersetGroup, setSupersetGroup] = useState<number | null>(
    ex.superset_group ?? null
  );

  const sortableId = ex.id?.toString() || `ex-${exerciseIndex}`;

  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: sortableId });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const modality = resolveExerciseModality(
    'exercise_snapshot' in ex ? ex.exercise_snapshot?.modality : ex.modality,
    ex.category
  );
  const isCardio = modality === 'duration_distance';
  const exerciseInfo =
    ('exercise_snapshot' in ex ? ex.exercise_snapshot : undefined) ??
    ('exercise' in ex ? ex.exercise : undefined);
  const cardioDistanceUnit =
    ownDistanceUnit({
      distance_unit:
        ('distance_unit' in ex ? ex.distance_unit : undefined) ??
        exerciseInfo?.distance_unit,
      modality,
    }) ?? accountDistanceUnit;
  const setTableModality = toSetTableModality(modality);
  const hasSets = Array.isArray(ex.sets) && ex.sets.length > 0;

  const displayName =
    ('exercise_name' in ex && ex.exercise_name) ||
    ('workout_preset_name' in ex && ex.workout_preset_name) ||
    ('exercise_snapshot' in ex && ex.exercise_snapshot?.name) ||
    'Workout';

  const isWorkoutPreset =
    'workout_preset_id' in ex && !!ex.workout_preset_id && !ex.exercise_id;

  const linkedPreset = useMemo(
    () =>
      workoutPresets?.find((p) => {
        const pId = p.id.toString();
        const exPresetId =
          ('workout_preset_id' in ex && ex.workout_preset_id?.toString()) ||
          ('exercise_preset_entry_id' in ex &&
            ex.exercise_preset_entry_id?.toString());
        return pId === exPresetId;
      }),
    [workoutPresets, ex]
  );

  const cardioSet = ex.sets?.[0];
  const cardioDuration =
    ('duration_minutes' in ex ? ex.duration_minutes : undefined) ??
    (cardioSet?.duration != null ? cardioSet.duration / 60 : undefined) ??
    '';
  const cardioDistanceKm =
    cardioSet?.distance ?? ('distance' in ex ? ex.distance : undefined);
  const cardioDistance =
    cardioDistanceKm != null
      ? exerciseDistanceFromKm(Number(cardioDistanceKm), cardioDistanceUnit)
      : '';
  const cardioCalories =
    ('calories_burned' in ex ? ex.calories_burned : undefined) ?? '';
  const cardioHr =
    ('avg_heart_rate' in ex ? ex.avg_heart_rate : undefined) ?? '';
  const cardioRpe = cardioSet?.rpe ?? '';
  const targetPace =
    (cardioSet && 'target_pace' in cardioSet ? cardioSet.target_pace : null) ??
    null;
  const targetRpe =
    (cardioSet && 'target_rpe' in cardioSet ? cardioSet.target_rpe : null) ??
    null;

  const handleCardioSetChange = (
    field: SetFieldKey,
    value: string | number | null | undefined
  ) => {
    onSetChange(exerciseIndex, 0, field, value);
  };

  const handleModeChange = (
    val: 'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression'
  ) => {
    setProgressionMode(val);
    // Step-load always raises reps; double progression always ends in a
    // weight increase, so its increment is the weight step.
    const nextType =
      val === 'step_load'
        ? 'reps'
        : val === 'double_progression'
          ? 'weight'
          : incrementType;
    if (nextType !== incrementType) {
      setIncrementType(nextType);
      onExerciseFieldChange?.(exerciseIndex, 'increment_type', nextType);
    }
    onExerciseFieldChange?.(exerciseIndex, 'progression_mode', val);
    if (val === 'double_progression') {
      // A total rep goal (24 for 3 x 8) is no top of a per-set range: start
      // from the default range instead. A kept per-set target becomes the
      // top, held at 2 or more, and a kept bottom stays under it, so the
      // preset can be saved without touching the fields.
      if (progressionMode === 'rep_goal' || progressionMode === 'step_load') {
        setRepGoal('');
        onExerciseFieldChange?.(exerciseIndex, 'rep_goal', null);
        setRepRangeMin('');
        onExerciseFieldChange?.(exerciseIndex, 'rep_range_min', null);
      } else {
        const kept = parsedRepGoal();
        const top = boundedDoubleProgressionTop(kept);
        if (top !== kept) {
          setRepGoal(optionalText(top));
          onExerciseFieldChange?.(exerciseIndex, 'rep_goal', top);
        }
        if (repRangeMin.trim()) {
          setRepRangeMin(optionalText(commitRepRangeMin(repRangeMin, top)));
        }
      }
    }
    commitIncrementValue(incrementValue, nextType, val);
  };

  // Double progression: the bottom stays at least one rep under the top. A
  // bottom typed too high is held there; a top lowered under a set bottom
  // takes the bottom with it once the field is left.
  const parsedRepGoal = () => {
    const num = parseInt(repGoal, 10);
    return isNaN(num) ? null : num;
  };
  const commitRepRangeMin = (text: string, top: number | null) => {
    const bounded = boundedRepRangeMin(
      text.trim() ? parseInt(text, 10) : null,
      top
    );
    onExerciseFieldChange?.(exerciseIndex, 'rep_range_min', bounded);
    return bounded;
  };
  // The top needs room for a range (2 or more); a bottom set above the new
  // top goes with it.
  const handleRepRangeTopBlur = () => {
    if (!isDoubleProgression) return;
    const typed = parsedRepGoal();
    const top = boundedDoubleProgressionTop(typed);
    if (top !== typed) {
      setRepGoal(optionalText(top));
      onExerciseFieldChange?.(exerciseIndex, 'rep_goal', top);
    }
    if (repRangeMin.trim()) {
      setRepRangeMin(optionalText(commitRepRangeMin(repRangeMin, top)));
    }
  };

  const handleRepGoalChange = (text: string) => {
    setRepGoal(text);
    const num = text ? parseInt(text, 10) : null;
    const cleanNum = isNaN(num as number) ? null : num;
    onExerciseFieldChange?.(exerciseIndex, 'rep_goal', cleanNum);
  };

  const commitIncrementValue = (
    text: string,
    type: 'weight' | 'reps',
    mode: typeof progressionMode
  ) => {
    const num = text ? parseFloat(text) : NaN;
    // Double progression always raises the weight, whatever type is stored.
    const isWeight =
      mode === 'double_progression' ||
      (type === 'weight' && mode !== 'step_load');
    // A Double preset saved with a rep type (by an older app or the API)
    // stores its weight step as weight from the first edit on, or the
    // server would read the kilograms as a whole number of reps.
    if (mode === 'double_progression' && type !== 'weight') {
      setIncrementType('weight');
      onExerciseFieldChange?.(exerciseIndex, 'increment_type', 'weight');
    }
    onExerciseFieldChange?.(
      exerciseIndex,
      'increment_value',
      isNaN(num) ? null : isWeight ? displayWeightToKg(num, weightUnit) : num
    );
  };

  const handleIncrementTypeChange = (type: 'weight' | 'reps') => {
    setIncrementType(type);
    onExerciseFieldChange?.(exerciseIndex, 'increment_type', type);
    // The typed amount now means something else (kg vs reps); re-store it.
    commitIncrementValue(incrementValue, type, progressionMode);
  };

  const handleIncrementValueChange = (text: string) => {
    setIncrementValue(text);
    commitIncrementValue(text, incrementType, progressionMode);
  };

  const handleRampIncrementChange = (text: string) => {
    setRampIncrement(text);
    const num = text ? parseFloat(text) : NaN;
    onExerciseFieldChange?.(
      exerciseIndex,
      'ramp_increment',
      isNaN(num) || num === 0 ? null : displayWeightToKg(num, weightUnit)
    );
  };

  // Typed text is kept while typing and stored bounded; on blur the field
  // shows the bounded value, so what is shown is what will be saved.
  const failureSettingInput = (
    field: keyof typeof FAILURE_SETTING_BOUNDS,
    text: string,
    setText: (value: string) => void
  ) => {
    const bounds = FAILURE_SETTING_BOUNDS[field];
    const stored = () =>
      boundedSetting(text, bounds.min, bounds.max, bounds.integer);
    return {
      value: text,
      onChange: (e: ChangeEvent<HTMLInputElement>) => {
        const next = e.target.value;
        setText(next);
        onExerciseFieldChange?.(
          exerciseIndex,
          field,
          boundedSetting(next, bounds.min, bounds.max, bounds.integer)
        );
      },
      onBlur: () => setText(optionalText(stored())),
    };
  };

  // Failure handling and the AMRAP bonus apply to weight progression only.
  const isDoubleProgression = progressionMode === 'double_progression';
  const isWeightProgression =
    isDoubleProgression ||
    ((progressionMode === 'rep_goal' || progressionMode === 'fixed') &&
      incrementType === 'weight');

  const handleEquipmentChange = (text: string) => {
    setEquipmentBrand(text);
    onExerciseFieldChange?.(
      exerciseIndex,
      'equipment_brand',
      text.trim() || null
    );
  };

  // Controlled by the form state, so a replaced exercise shows its cleared link.
  const machineId = ex.machine_id ?? null;
  const handleMachineChange = (val: string) => {
    onExerciseFieldChange?.(
      exerciseIndex,
      'machine_id',
      val === 'none' ? null : val
    );
  };

  // A linked machine missing from a confirmed (fresh) list was deleted
  // meanwhile; clear the link so the save is not rejected.
  const linkedMachineMissing =
    machines != null &&
    machineId != null &&
    !machines.some((machine) => machine.id === machineId);
  const linkedMachineDeleted = machinesConfirmed && linkedMachineMissing;
  // Until then a cached list may just not know the machine yet: keep it listed.
  const machineOptions: { id: string; name: string; label?: string | null }[] =
    linkedMachineMissing && !linkedMachineDeleted && ex.machine
      ? [ex.machine, ...(machines ?? [])]
      : [...(machines ?? [])];
  useEffect(() => {
    if (linkedMachineDeleted) {
      onExerciseFieldChange?.(exerciseIndex, 'machine_id', null);
    }
  }, [linkedMachineDeleted, exerciseIndex, onExerciseFieldChange]);

  // Picking a machine is saved with the preset, so it shows only where
  // the edits can be saved (the preset form, which passes `machines`).
  const machinePicker =
    onExerciseFieldChange && !isWorkoutPreset && machines ? (
      <div>
        <Label
          htmlFor={`machine-${sortableId}`}
          className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block"
        >
          {t('machines.machine', 'Machine')}
        </Label>
        <select
          id={`machine-${sortableId}`}
          className="h-8 w-full text-xs rounded-md border border-input bg-background px-2 py-1 text-foreground"
          value={linkedMachineDeleted ? 'none' : (machineId ?? 'none')}
          onChange={(e) => handleMachineChange(e.target.value)}
        >
          <option value="none">{t('machines.noMachine', 'No machine')}</option>
          {machineOptions.map((machine) => (
            <option key={machine.id} value={machine.id}>
              {gymMachineTitle(machine)}
            </option>
          ))}
        </select>
      </div>
    ) : null;

  const handleSupersetChange = (val: string) => {
    const groupNum = val === 'none' ? null : parseInt(val, 10);
    setSupersetGroup(groupNum);
    onExerciseFieldChange?.(exerciseIndex, 'superset_group', groupNum);
  };

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const handleSetDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (over && active.id !== over.id && ex.sets) {
      const oldIndex = ex.sets.findIndex((s, i) => {
        const setWithId = s as typeof s & {
          _dndId?: string;
          id?: string | number;
        };
        return (
          (setWithId._dndId ||
            setWithId.id?.toString() ||
            `set-${exerciseIndex}-${i}`) === active.id
        );
      });
      const newIndex = ex.sets.findIndex((s, i) => {
        const setWithId = s as typeof s & {
          _dndId?: string;
          id?: string | number;
        };
        return (
          (setWithId._dndId ||
            setWithId.id?.toString() ||
            `set-${exerciseIndex}-${i}`) === over.id
        );
      });

      if (oldIndex !== -1 && newIndex !== -1 && onReorderSets) {
        onReorderSets(exerciseIndex, oldIndex, newIndex);
      }
    }
  };

  const supersetConfig = supersetGroup
    ? (SUPERSET_COLORS[supersetGroup] ?? null)
    : null;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`border p-3 rounded-md space-y-3 bg-card transition-colors ${
        supersetConfig ? `border-l-4 ${supersetConfig.border}` : ''
      }`}
      {...attributes}
    >
      <div className="flex justify-between items-center">
        <div className="flex items-center space-x-2">
          <div {...listeners}>
            <GripVertical className="h-5 w-5 text-muted-foreground cursor-grab" />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              {isWorkoutPreset ? (
                <Book className="h-4 w-4 text-primary" />
              ) : isCardio ? (
                <HeartPulse className="h-4 w-4 text-red-500" />
              ) : (
                <Dumbbell className="h-4 w-4 text-muted-foreground" />
              )}
              <h4 className="font-bold text-sm leading-tight">{displayName}</h4>
              {supersetConfig && (
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${supersetConfig.bg} ${supersetConfig.text}`}
                >
                  {supersetConfig.label}
                </span>
              )}
            </div>
            {linkedPreset && (
              <div className="flex items-center text-[10px] text-muted-foreground uppercase mt-0.5 font-medium">
                {linkedPreset.name}
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center space-x-1">
          {(hasSets || isCardio) && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => setIsExpanded(!isExpanded)}
            >
              {isExpanded ? (
                <ChevronUp className="h-4 w-4" />
              ) : (
                <ChevronDown className="h-4 w-4" />
              )}
            </Button>
          )}
          {onReplaceExercise && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              title={t(
                'workoutPresetForm.replaceExerciseButton',
                'Replace exercise'
              )}
              aria-label={t(
                'workoutPresetForm.replaceExerciseButton',
                'Replace exercise'
              )}
              onClick={() => onReplaceExercise(exerciseIndex)}
            >
              <Repeat className="h-4 w-4" />
            </Button>
          )}
          {onDuplicateExercise && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              title={t(
                'workoutPresetForm.duplicateExerciseButton',
                'Duplicate exercise'
              )}
              aria-label={t(
                'workoutPresetForm.duplicateExerciseButton',
                'Duplicate exercise'
              )}
              onClick={() => onDuplicateExercise(exerciseIndex)}
            >
              <CopyPlus className="h-4 w-4" />
            </Button>
          )}
          {onCopyExercise && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => onCopyExercise(ex)}
            >
              <Copy className="h-4 w-4" />
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-destructive"
            onClick={() => onRemoveExercise(exerciseIndex)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Per-Exercise Progression, Superset & Notes Settings Bar. Only where
          the edits can be saved (the preset form); plan assignments have no
          columns for any of these. */}
      {/* Cardio and timed exercises have no progression settings, but can
          still be done on a machine (#3990). */}
      {machinePicker && isExpanded && (isCardio || modality === 'duration') && (
        <div className="bg-muted/40 p-3 rounded-lg border border-border/50">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
            {machinePicker}
          </div>
        </div>
      )}

      {onExerciseFieldChange &&
        !isWorkoutPreset &&
        !isCardio &&
        modality !== 'duration' &&
        isExpanded && (
          <div className="bg-muted/40 p-3 rounded-lg border border-border/50 space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2.5 items-end">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase">
                    {t(
                      'exercises.sortableExerciseItem.progressionMode',
                      'Progression Mode'
                    )}
                  </Label>
                  <button
                    type="button"
                    onClick={() => setIsGuideOpen(true)}
                    className="text-muted-foreground hover:text-primary transition-colors p-0.5 rounded"
                    title={t(
                      'exercises.sortableExerciseItem.progressionOverloadGuide',
                      'Progression & Overload Guide'
                    )}
                  >
                    <Info className="h-3.5 w-3.5" />
                  </button>
                </div>
                <select
                  className="h-8 w-full text-xs rounded-md border border-input bg-background px-2 py-1 text-foreground"
                  value={progressionMode}
                  onChange={(e) =>
                    handleModeChange(
                      e.target.value as
                        | 'rep_goal'
                        | 'fixed'
                        | 'step_load'
                        | 'manual'
                        | 'double_progression'
                    )
                  }
                >
                  <option value="rep_goal">
                    {t(
                      'exercises.sortableExerciseItem.totalRepGoal',
                      'Total Rep Goal'
                    )}
                  </option>
                  <option value="fixed">
                    {t(
                      'exercises.sortableExerciseItem.fixedTarget',
                      'Fixed Target'
                    )}
                  </option>
                  <option value="step_load">
                    {t(
                      'exercises.sortableExerciseItem.stepLoadRepsOnly',
                      'Step-Load (Reps Only)'
                    )}
                  </option>
                  <option value="double_progression">
                    {t(
                      'exercises.sortableExerciseItem.doubleProgression',
                      'Double Progression'
                    )}
                  </option>
                  <option value="manual">
                    {t(
                      'exercises.sortableExerciseItem.manualNoOverload',
                      'Manual (No Overload)'
                    )}
                  </option>
                </select>
              </div>
              {/* Rep Goal Input: Only for rep_goal & step_load */}
              {progressionMode !== 'manual' && (
                <div>
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase flex items-center gap-1 mb-1">
                    <Trophy className="h-3 w-3 text-primary" />
                    {isDoubleProgression
                      ? t(
                          'exercises.sortableExerciseItem.repRange',
                          'Rep Range / Set'
                        )
                      : progressionMode === 'fixed'
                        ? t(
                            'exercises.sortableExerciseItem.targetRepsSet',
                            'Target Reps / Set'
                          )
                        : t(
                            'exercises.sortableExerciseItem.repGoalTotal',
                            'Rep Goal (Total)'
                          )}
                  </Label>
                  {isDoubleProgression ? (
                    <div className="flex items-center gap-1">
                      <Input
                        type="number"
                        min={1}
                        max={REP_RANGE_MIN_MAX}
                        step={1}
                        className="h-8 text-xs bg-background"
                        aria-label={t(
                          'exercises.sortableExerciseItem.repRangeMin',
                          'Bottom of the range'
                        )}
                        placeholder={String(
                          doubleProgressionBottom(parsedRepGoal(), null)
                        )}
                        value={repRangeMin}
                        onChange={(e) => {
                          setRepRangeMin(e.target.value);
                          commitRepRangeMin(e.target.value, parsedRepGoal());
                        }}
                        onBlur={() =>
                          setRepRangeMin(
                            optionalText(
                              commitRepRangeMin(repRangeMin, parsedRepGoal())
                            )
                          )
                        }
                      />
                      <span className="text-xs text-muted-foreground">–</span>
                      <Input
                        type="number"
                        className="h-8 text-xs bg-background"
                        aria-label={t(
                          'exercises.sortableExerciseItem.repRangeMax',
                          'Top of the range'
                        )}
                        placeholder={String(
                          DEFAULT_DOUBLE_PROGRESSION_REP_RANGE.max
                        )}
                        value={repGoal}
                        onChange={(e) => handleRepGoalChange(e.target.value)}
                        onBlur={handleRepRangeTopBlur}
                      />
                    </div>
                  ) : (
                    <Input
                      type="number"
                      className="h-8 text-xs bg-background"
                      placeholder="e.g. 24"
                      value={repGoal}
                      onChange={(e) => handleRepGoalChange(e.target.value)}
                    />
                  )}
                </div>
              )}

              {/* Rep step: double progression only */}
              {isDoubleProgression && (
                <div>
                  <Label
                    htmlFor={`rep-step-${sortableId}`}
                    className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block"
                  >
                    {t(
                      'exercises.sortableExerciseItem.repStep',
                      'Rep step / session'
                    )}
                  </Label>
                  <Input
                    id={`rep-step-${sortableId}`}
                    type="number"
                    min={1}
                    max={REP_STEP_MAX}
                    step={1}
                    className="h-8 text-xs bg-background"
                    placeholder={String(DEFAULT_DOUBLE_PROGRESSION_REP_STEP)}
                    {...failureSettingInput('rep_step', repStep, setRepStep)}
                  />
                </div>
              )}

              {/* Increment Type: Only for overload modes */}
              {progressionMode !== 'manual' &&
                progressionMode !== 'step_load' &&
                !isDoubleProgression && (
                  <div>
                    <Label className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block">
                      {t(
                        'exercises.sortableExerciseItem.incrementType',
                        'Increment Type'
                      )}
                    </Label>
                    <select
                      className="h-8 w-full text-xs rounded-md border border-input bg-background px-2 py-1 text-foreground disabled:opacity-50"
                      value={incrementType}
                      onChange={(e) =>
                        handleIncrementTypeChange(
                          e.target.value as 'weight' | 'reps'
                        )
                      }
                    >
                      <option value="weight">
                        {t(
                          'exercises.sortableExerciseItem.weight',
                          'Weight ({{weightUnit}})',
                          { weightUnit }
                        )}
                      </option>
                      <option value="reps">
                        {t(
                          'exercises.sortableExerciseItem.repsRepCount',
                          'Reps (Rep Count)'
                        )}
                      </option>
                    </select>
                  </div>
                )}

              {/* Increment Amount */}
              {progressionMode !== 'manual' && (
                <div>
                  <Label className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block">
                    {progressionMode === 'step_load' ||
                    (incrementType === 'reps' && !isDoubleProgression)
                      ? t(
                          'exercises.sortableExerciseItem.incrementReps',
                          'Increment (Reps)'
                        )
                      : t(
                          'exercises.sortableExerciseItem.increment',
                          'Increment ({{weightUnit}})',
                          { weightUnit }
                        )}
                  </Label>
                  <Input
                    type="number"
                    step="any"
                    className="h-8 text-xs bg-background"
                    placeholder="+5"
                    value={incrementValue}
                    onChange={(e) => handleIncrementValueChange(e.target.value)}
                  />
                </div>
              )}

              {/* Deload after repeated misses (weight progression only) */}
              {isWeightProgression && (
                <div>
                  <Label
                    htmlFor={`failures-allowed-${sortableId}`}
                    className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block"
                    title={
                      isDoubleProgression
                        ? t(
                            'exercises.sortableExerciseItem.deloadHintDouble',
                            'Misses in a row before a deload (0 = after the first miss, empty = just hold the weight). Missed: a set below the bottom, or no more reps than last time at this weight. A deload takes 5% off if left empty, and the reps keep climbing.'
                          )
                        : t(
                            'exercises.sortableExerciseItem.deloadHint',
                            'How many sessions in a row may miss the goal (holding the weight) before the next one drops by the deload percentage. 0 deloads after the first miss. Leave empty to just hold the weight.'
                          )
                    }
                  >
                    {t(
                      'exercises.sortableExerciseItem.deloadAfterMisses',
                      'Misses before deload'
                    )}
                  </Label>
                  <div className="flex items-center gap-1">
                    <Input
                      id={`failures-allowed-${sortableId}`}
                      type="number"
                      min={0}
                      max={FAILURES_ALLOWED_MAX}
                      step={1}
                      className="h-8 text-xs bg-background"
                      placeholder={t(
                        'workoutPresetForm.rampPlaceholder',
                        'Off'
                      )}
                      {...failureSettingInput(
                        'failures_allowed',
                        failuresAllowed,
                        setFailuresAllowed
                      )}
                    />
                    <span className="text-xs text-muted-foreground">−</span>
                    <Input
                      type="number"
                      min={DELOAD_PERCENT_MIN}
                      max={DELOAD_PERCENT_MAX}
                      step="any"
                      className="h-8 w-16 shrink-0 text-xs bg-background"
                      aria-label={t(
                        'exercises.sortableExerciseItem.deloadPercent',
                        'Deload %'
                      )}
                      placeholder={String(
                        defaultDeloadPercentFor(progressionMode)
                      )}
                      disabled={failuresAllowed.trim() === ''}
                      {...failureSettingInput(
                        'deload_percent',
                        deloadPercent,
                        setDeloadPercent
                      )}
                    />
                    <span className="text-xs text-muted-foreground">%</span>
                  </div>
                </div>
              )}

              {/* Bigger jump after a strong AMRAP last set */}
              {isWeightProgression && (
                <div>
                  <Label
                    htmlFor={`amrap-bonus-${sortableId}`}
                    className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block"
                    title={t(
                      'exercises.sortableExerciseItem.amrapBonusHint',
                      'When the last working set is an AMRAP set and reaches this many reps, the next increase is the increment times this multiple.'
                    )}
                  >
                    {t(
                      'exercises.sortableExerciseItem.amrapBonus',
                      'AMRAP bonus at reps'
                    )}
                  </Label>
                  <div className="flex items-center gap-1">
                    <Input
                      id={`amrap-bonus-${sortableId}`}
                      type="number"
                      min={1}
                      max={AMRAP_BONUS_REPS_MAX}
                      step={1}
                      className="h-8 text-xs bg-background"
                      placeholder={t(
                        'workoutPresetForm.rampPlaceholder',
                        'Off'
                      )}
                      {...failureSettingInput(
                        'amrap_bonus_reps',
                        amrapBonusReps,
                        setAmrapBonusReps
                      )}
                    />
                    <span className="text-xs text-muted-foreground">×</span>
                    <Input
                      type="number"
                      min={FAILURE_SETTING_BOUNDS.amrap_bonus_multiplier.min}
                      max={AMRAP_BONUS_MULTIPLIER_MAX}
                      step={0.1}
                      className="h-8 w-16 shrink-0 text-xs bg-background"
                      aria-label={t(
                        'exercises.sortableExerciseItem.amrapBonusMultiplier',
                        'Increment multiple'
                      )}
                      placeholder={String(DEFAULT_AMRAP_BONUS_MULTIPLIER)}
                      disabled={amrapBonusReps.trim() === ''}
                      {...failureSettingInput(
                        'amrap_bonus_multiplier',
                        amrapBonusMultiplier,
                        setAmrapBonusMultiplier
                      )}
                    />
                  </div>
                </div>
              )}

              {/* Superset Grouping */}
              <div>
                <Label className="text-[11px] font-semibold text-muted-foreground uppercase flex items-center gap-1 mb-1">
                  <Layers className="h-3 w-3 text-primary" />
                  {t(
                    'exercises.sortableExerciseItem.supersetGroup',
                    'Superset Group'
                  )}
                </Label>
                <select
                  className="h-8 w-full text-xs rounded-md border border-input bg-background px-2 py-1 text-foreground"
                  value={supersetGroup ? String(supersetGroup) : 'none'}
                  onChange={(e) => handleSupersetChange(e.target.value)}
                >
                  <option value="none">
                    {t(
                      'exercises.sortableExerciseItem.soloNoSuperset',
                      'Solo (No Superset)'
                    )}
                  </option>
                  <option value="1">
                    {t(
                      'exercises.sortableExerciseItem.supersetABlue',
                      'Superset A (Blue)'
                    )}
                  </option>
                  <option value="2">
                    {t(
                      'exercises.sortableExerciseItem.supersetBPurple',
                      'Superset B (Purple)'
                    )}
                  </option>
                  <option value="3">
                    {t(
                      'exercises.sortableExerciseItem.supersetCGreen',
                      'Superset C (Green)'
                    )}
                  </option>
                  <option value="4">
                    {t(
                      'exercises.sortableExerciseItem.supersetDAmber',
                      'Superset D (Amber)'
                    )}
                  </option>
                </select>
              </div>

              {/* Equipment / Brand */}
              <div>
                <Label className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block">
                  {t(
                    'exercises.sortableExerciseItem.equipmentBrand',
                    'Equipment / Brand'
                  )}
                </Label>
                <Input
                  type="text"
                  className="h-8 text-xs bg-background"
                  placeholder={t(
                    'exercises.sortableExerciseItem.eGHammerStrength',
                    'e.g. Hammer Strength'
                  )}
                  value={equipmentBrand}
                  onChange={(e) => handleEquipmentChange(e.target.value)}
                />
              </div>

              {/* Gym machine (#3990) */}
              {machinePicker}

              {/* Per-set ramp within one workout (not between sessions) */}
              {modality !== 'reps_only' && (
                <div>
                  <Label
                    htmlFor={`ramp-increment-${sortableId}`}
                    className="text-[11px] font-semibold text-muted-foreground uppercase mb-1 block"
                    title={t(
                      'workoutPresetForm.rampHint',
                      'Each working set after the first pre-fills this much heavier in the same workout; use a negative number to ramp down. Warm-up and drop sets are skipped.'
                    )}
                  >
                    {t('workoutPresetForm.rampLabel', {
                      defaultValue: 'Add per set (this workout, {{unit}})',
                      // Stone users enter pounds, like the rounding.
                      unit: weightUnit === 'kg' ? 'kg' : 'lbs',
                    })}
                  </Label>
                  <Input
                    id={`ramp-increment-${sortableId}`}
                    type="number"
                    step="any"
                    className="h-8 text-xs bg-background"
                    placeholder={t('workoutPresetForm.rampPlaceholder', 'Off')}
                    value={rampIncrement}
                    onChange={(e) => handleRampIncrementChange(e.target.value)}
                  />
                </div>
              )}
            </div>
            {/* Below the row, so the hint doesn't lift the rep step field */}
            {isDoubleProgression && (
              <p className="text-[10px] text-muted-foreground">
                {t(
                  'exercises.sortableExerciseItem.repStepHint',
                  'Reps go up at most to the top of the range. RPE and RIR are saved for your reports but do not change these suggestions.'
                )}
              </p>
            )}
          </div>
        )}

      {isExpanded && isCardio && (
        <CardioLog
          simplified={simplified}
          durationMinutes={cardioDuration as number | ''}
          distance={cardioDistance}
          caloriesBurned={cardioCalories as number | ''}
          avgHeartRate={cardioHr as number | ''}
          rpe={cardioRpe as number | ''}
          distanceUnit={cardioDistanceUnit}
          onDurationChange={(v) =>
            handleCardioSetChange(
              'duration',
              v === '' ? undefined : Math.round(Number(v) * 60)
            )
          }
          onDistanceChange={(v) =>
            handleCardioSetChange(
              'distance',
              v === ''
                ? null
                : exerciseDistanceToKm(Number(v), cardioDistanceUnit)
            )
          }
          onCaloriesChange={(v) =>
            handleCardioSetChange(
              'calories' as SetFieldKey,
              v === '' ? null : Number(v)
            )
          }
          onAvgHeartRateChange={(v) =>
            handleCardioSetChange(
              'avg_heart_rate' as SetFieldKey,
              v === '' ? null : Number(v)
            )
          }
          onRpeChange={(v) =>
            handleCardioSetChange('rpe', v === '' ? null : Number(v))
          }
          targetPace={targetPace}
          targetRpe={targetRpe}
          onTargetPaceChange={(v) =>
            handleCardioSetChange('target_pace' as SetFieldKey, v)
          }
          onTargetRpeChange={(v) =>
            handleCardioSetChange('target_rpe' as SetFieldKey, v)
          }
        />
      )}

      {isExpanded && !isCardio && hasSets && (
        <div className="space-y-3">
          <SetColumnHeaders modality={setTableModality} />
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={handleSetDragEnd}
          >
            <SortableContext
              items={(ex.sets || []).map((s, i) => {
                const setWithId = s as typeof s & {
                  _dndId?: string;
                  id?: string | number;
                };
                return (
                  setWithId._dndId ||
                  setWithId.id?.toString() ||
                  `set-${exerciseIndex}-${i}`
                );
              })}
            >
              <div className="space-y-2">
                {(ex.sets || []).map((s, setIndex) => {
                  const setWithId = s as typeof s & {
                    _dndId?: string;
                    id?: string | number;
                  };
                  const dndId =
                    setWithId._dndId ||
                    setWithId.id?.toString() ||
                    `set-${exerciseIndex}-${setIndex}`;
                  return (
                    <SortableSetItem
                      key={dndId}
                      id={dndId}
                      set={s as SortableSetData}
                      exerciseIndex={exerciseIndex}
                      setIndex={setIndex}
                      onSetChange={onSetChange}
                      onDuplicateSet={onDuplicateSet}
                      onRemoveSet={onRemoveSet}
                      weightUnit={weightUnit}
                      modality={setTableModality}
                    />
                  );
                })}
              </div>
            </SortableContext>
          </DndContext>

          <div className="flex justify-between items-center mt-2 border-t pt-2">
            {onAddSet && !isWorkoutPreset ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-8 text-xs font-semibold"
                onClick={() => onAddSet(exerciseIndex)}
              >
                <Plus className="h-3 w-3 mr-2" />{' '}
                {t('exercises.sortableExerciseItem.addSet', 'Add Set')}
              </Button>
            ) : (
              <div />
            )}
            {ex.exercise_id && (
              <ExerciseHistoryDisplay exerciseId={ex.exercise_id} />
            )}
          </div>
        </div>
      )}

      {isWorkoutPreset && (
        <p className="text-[11px] text-muted-foreground italic px-7">
          {t(
            'exercises.sortableExerciseItem.workoutPresetBlockEditIndividual',
            'Workout Preset block: Edit individual exercises within the preset manager.'
          )}
        </p>
      )}
      {/* Progression & Overload Information Dialog */}
      <Dialog open={isGuideOpen} onOpenChange={setIsGuideOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <Trophy className="h-5 w-5 text-primary" />
              {t(
                'exercises.sortableExerciseItem.progressionOverloadGuide',
                'Progression & Overload Guide'
              )}
            </DialogTitle>
            <DialogDescription>
              {t(
                'exercises.sortableExerciseItem.understandProgressionTechniquesAndConfig',
                'Understand progression techniques and configure automatic overload targets for your routine.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs leading-relaxed text-foreground">
            {/* Progression Modes */}
            <div className="space-y-2">
              <h4 className="font-bold text-sm text-primary uppercase tracking-wider">
                {t(
                  'exercises.sortableExerciseItem.n1ProgressionModes',
                  '1. Progression Modes'
                )}
              </h4>

              <div className="p-3 rounded-lg border border-border/60 bg-muted/30 space-y-1.5">
                <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-blue-500" />
                  {t(
                    'exercises.sortableExerciseItem.totalRepGoalCumulativeAutoregulation',
                    'Total Rep Goal (Cumulative / Autoregulation)'
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    'exercises.sortableExerciseItem.aimForATotalRep',
                    'Aim for a total rep threshold across all sets combined. As sets progress and fatigue sets in (e.g. 18, 15, 15, 15, 15 = 78 reps), reaching your total rep goal automatically triggers an overload weight bump for your next workout.'
                  )}
                </p>
                <p className="text-primary font-medium">
                  {t(
                    'exercises.sortableExerciseItem.bestForMachinesCablesDumbbells',
                    '• Best for: Machines, cables, dumbbells, and hypertrophy accessories.'
                  )}
                </p>
                <p className="text-muted-foreground italic">
                  {t(
                    'exercises.sortableExerciseItem.exampleGoalIs75Reps',
                    '• Example: Goal is 75 reps at 7.5 lbs. You hit 78 reps → Next session auto-bumps to 10.0 lbs!'
                  )}
                </p>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-muted/30 space-y-1.5">
                <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-purple-500" />
                  {t(
                    'exercises.sortableExerciseItem.fixedTargetAllSetsHit',
                    'Fixed Target (All Sets Hit)'
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    'exercises.sortableExerciseItem.everyWorkingSetMustReach',
                    'Every working set must reach or exceed the target rep number. If any set falls short (e.g. 8, 8, 7 on an 8-rep target), the load stays the same until all sets hit the target.'
                  )}
                </p>
                <p className="text-primary font-medium">
                  {t(
                    'exercises.sortableExerciseItem.bestForHeavyBarbellCompound',
                    '• Best for: Heavy barbell compound lifts (Bench Press, Squats, Overhead Press).'
                  )}
                </p>
                <p className="text-muted-foreground italic">
                  {t(
                    'exercises.sortableExerciseItem.exampleTarget8RepsYou',
                    '• Example: Target 8 reps. You hit 8, 8, 8 → Next session increases by your increment (+5 lbs).'
                  )}
                </p>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-muted/30 space-y-1.5">
                <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                  {t(
                    'exercises.sortableExerciseItem.stepLoadProgressRepsOnly',
                    'Step-Load (Progress Reps Only)'
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    'exercises.sortableExerciseItem.keepsTheLoadFixedE',
                    'Keeps the load fixed (e.g. bodyweight or fixed dumbbells) and increments the target reps each time you achieve your rep goal before moving to heavier equipment.'
                  )}
                </p>
                <p className="text-primary font-medium">
                  {t(
                    'exercises.sortableExerciseItem.bestForCalisthenicsPullUps',
                    '• Best for: Calisthenics (Pull-ups, Dips, Pushups) and core exercises.'
                  )}
                </p>
                <p className="text-muted-foreground italic">
                  {t(
                    'exercises.sortableExerciseItem.exampleTarget40RepsAt',
                    '• Example: Target 40 reps at bodyweight, Increment 3 reps → Next session targets 43 reps!'
                  )}
                </p>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-muted/30 space-y-1.5">
                <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-primary" />
                  {t(
                    'exercises.sortableExerciseItem.doubleProgressionTitle',
                    'Double Progression (Rep Range, Then Weight)'
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    'exercises.sortableExerciseItem.doubleProgressionExplained',
                    "Work through a rep range set by set. Each set aims for last time's reps plus the rep step, up to the top of the range. Once every working set reaches the top, the weight goes up by your increment and the sets start again at the bottom."
                  )}
                </p>
                <p className="text-primary font-medium">
                  {t(
                    'exercises.sortableExerciseItem.bestForDoubleProgression',
                    '• Best for: Machines, dumbbells and accessories where small weight jumps are hard.'
                  )}
                </p>
                <p className="text-muted-foreground italic">
                  {t(
                    'exercises.sortableExerciseItem.exampleDoubleProgression',
                    '• Example: Range 8–12 at 40 kg. 8, 8, 8 → next time 9, 9, 9. Once you hit 12, 12, 12 → 42.5 kg and back to 8 reps.'
                  )}
                </p>
              </div>

              <div className="p-3 rounded-lg border border-border/60 bg-muted/30 space-y-1.5">
                <div className="font-semibold text-foreground text-xs flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-muted-foreground" />
                  {t(
                    'exercises.sortableExerciseItem.manualNoOverload',
                    'Manual (No Overload)'
                  )}
                </div>
                <p className="text-muted-foreground">
                  {t(
                    'exercises.sortableExerciseItem.disablesAutomatedOverloadMathFor',
                    'Disables automated overload math for warmups, deload weeks, or freeform sessions.'
                  )}
                </p>
              </div>
            </div>

            {/* Input Fields Explained */}
            <div className="space-y-2 pt-2 border-t">
              <h4 className="font-bold text-sm text-primary uppercase tracking-wider">
                {t(
                  'exercises.sortableExerciseItem.n2ConfigurationFieldsExamples',
                  '2. Configuration Fields & Examples'
                )}
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="p-2.5 rounded-lg border border-border/50 bg-background space-y-1">
                  <span className="font-semibold text-foreground">
                    {t(
                      'exercises.sortableExerciseItem.repGoalTotal',
                      'Rep Goal (Total)'
                    )}
                  </span>
                  <p className="text-muted-foreground">
                    {t(
                      'exercises.sortableExerciseItem.theTotalRepCeilingFor',
                      'The total rep ceiling for the exercise.'
                    )}
                  </p>
                  <p className="text-primary italic">
                    {t(
                      'exercises.sortableExerciseItem.examples24For38',
                      'Examples: 24 (for 3×8), 45 (for 3×15), 75 (for 5×15).'
                    )}
                  </p>
                </div>

                <div className="p-2.5 rounded-lg border border-border/50 bg-background space-y-1">
                  <span className="font-semibold text-foreground">
                    {t(
                      'exercises.sortableExerciseItem.incrementAmount',
                      'Increment Amount'
                    )}
                  </span>
                  <p className="text-muted-foreground">
                    {t(
                      'exercises.sortableExerciseItem.theWeightOrRepJump',
                      'The weight or rep jump applied once the goal is hit.'
                    )}
                  </p>
                  <p className="text-primary italic">
                    {t(
                      'exercises.sortableExerciseItem.examples25LbsCables',
                      'Examples: +2.5 lbs (cables/micro-plates), +5.0 lbs (dumbbells), +10.0 lbs (deadlifts).'
                    )}
                  </p>
                </div>

                <div className="p-2.5 rounded-lg border border-border/50 bg-background space-y-1">
                  <span className="font-semibold text-foreground">
                    {t(
                      'exercises.sortableExerciseItem.equipmentBrand',
                      'Equipment / Brand'
                    )}
                  </span>
                  <p className="text-muted-foreground">
                    {t(
                      'exercises.sortableExerciseItem.theMachineOrStationBranding',
                      'The machine or station branding. Leverages vary drastically between manufacturers.'
                    )}
                  </p>
                  <p className="text-primary italic">
                    {t(
                      'exercises.sortableExerciseItem.examplesHammerStrengthLifeFitnessCable',
                      'Examples: Hammer Strength, LifeFitness, Cable Stack, Dumbbell, Power Rack.'
                    )}
                  </p>
                </div>

                <div className="p-2.5 rounded-lg border border-border/50 bg-background space-y-1">
                  <span className="font-semibold text-foreground">
                    {t(
                      'exercises.sortableExerciseItem.deloadAfterMisses',
                      'Misses before deload'
                    )}
                  </span>
                  <p className="text-muted-foreground">
                    {t(
                      'exercises.sortableExerciseItem.deloadGuide',
                      'Weight progression only. A missed session holds the weight; once more sessions in a row miss than you allow, the next one drops by the deload percentage (10% if left empty), rounded down to a loadable weight. A success or a weight change starts the count again.'
                    )}
                  </p>
                  <p className="text-primary italic">
                    {t(
                      'exercises.sortableExerciseItem.deloadGuideExample',
                      'Examples: 0 deloads after the first miss; 3 and 10% (StrongLifts 5×5).'
                    )}
                  </p>
                </div>

                <div className="p-2.5 rounded-lg border border-border/50 bg-background space-y-1">
                  <span className="font-semibold text-foreground">
                    {t(
                      'exercises.sortableExerciseItem.amrapBonus',
                      'AMRAP bonus at reps'
                    )}
                  </span>
                  <p className="text-muted-foreground">
                    {t(
                      'exercises.sortableExerciseItem.amrapBonusGuide',
                      'Weight progression only. When the last working set is an AMRAP set and reaches this many reps, the next increase is the increment times the multiple (2× if left empty).'
                    )}
                  </p>
                  <p className="text-primary italic">
                    {t(
                      'exercises.sortableExerciseItem.amrapBonusGuideExample',
                      'Example: 10 reps, 2× (GreySkull LP doubles the jump after 10+ reps on the last set).'
                    )}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
