/**
 * What a workout started from a preset is built from, before the suggested
 * targets are worked out (#4172): the sets of each exercise, the plan's values
 * per set, the progression settings, the warm-up options and the history.
 * The mobile app's live start and the server's suggested-targets endpoint
 * both build their inputs here, so the targets of `setTargets.ts` start from
 * the same sets on every client.
 */
import type {
  ExerciseEntrySetRequest,
  ExerciseRecentSessionSet,
  ExerciseStatsResponse,
  PresetSessionExerciseRequest,
} from '../schemas/api/ExerciseEntries.api.zod.ts';
import type {
  WorkoutFormat,
  WorkoutPresetResponse,
} from '../schemas/api/WorkoutPresets.api.zod.ts';
import {
  isCardioModality,
  resolveExerciseModality,
  type ExerciseModality,
} from '../constants/exercise.ts';
import {
  plannedTargetsFromTemplate,
  type TemplateSetTargets,
} from './cardioTargets.ts';
import type { MachineWeightStack } from './machineWeightStack.ts';
import type {
  ExerciseEquipmentLinkRef,
  PlateInventoryConfig,
} from './plateCalculator.ts';
import {
  DEFAULT_WARMUP_DUMBBELL_ROUNDING,
  DEFAULT_WARMUP_PLATE_ROUNDING,
  normalizeWarmupMethod,
  usesDumbbells,
  warmupBarWeightKg,
  type WarmupMethodStep,
  type WarmupOptions,
} from './warmupSets.ts';
import type { LiveExerciseConfig, PlannedSetValues } from './setTargets.ts';

/**
 * The empty first set an exercise without sets starts with. Cardio takes no
 * between-set rest; everything else the lifter's default rest.
 */
export function makeDefaultStartSet(
  setNumber: number,
  modality: ExerciseModality,
  defaultRestSec: number
): ExerciseEntrySetRequest {
  return {
    set_number: setNumber,
    set_type: 'normal',
    reps: null,
    weight: null,
    duration: null,
    distance: null,
    rest_time: isCardioModality(modality) ? 0 : defaultRestSec,
    notes: null,
    rpe: null,
    completed_at: null,
  };
}

function plannedField(
  set: TemplateSetTargets,
  modality: ExerciseModality
): Pick<ExerciseEntrySetRequest, 'planned'> {
  const planned = plannedTargetsFromTemplate(set, modality);
  return planned ? { planned } : {};
}

/**
 * A preset's exercises as a live session's exercises, with the plan's values
 * still on the sets ({@link extractPlannedSetValues} reads them before a
 * live start empties them). `defaultRestSec` is the rest of the empty set an
 * exercise without sets gets.
 */
export function buildPresetStartExercises(
  preset: Pick<WorkoutPresetResponse, 'workout_format'> & {
    /** `planned_set_count` marks one shortened by `adjustSession`. */
    exercises: readonly (WorkoutPresetResponse['exercises'][number] & {
      planned_set_count?: number;
    })[];
  },
  defaultRestSec: number
): PresetSessionExerciseRequest[] {
  // Interval presets schedule rest after each cardio work phase, so a cardio
  // set's configured rest must survive; elsewhere cardio takes no set rest.
  const keepCardioRest = preset.workout_format === 'interval';
  return preset.exercises.map((exercise, index) => {
    const modality = resolveExerciseModality(
      exercise.modality,
      exercise.category ?? null
    );
    return {
      exercise_id: exercise.exercise_id,
      sort_order: index,
      duration_minutes: 0,
      notes: null,
      // Live sessions started from a preset inherit its superset grouping.
      superset_group: exercise.superset_group ?? null,
      ...(exercise.planned_set_count !== undefined
        ? { planned_set_count: exercise.planned_set_count }
        : {}),
      sets:
        exercise.sets.length === 0
          ? [makeDefaultStartSet(1, modality, defaultRestSec)]
          : exercise.sets.map((set, setIndex) => ({
              set_number: setIndex + 1,
              set_type: set.set_type ?? 'normal',
              reps: set.reps ?? null,
              weight: set.weight ?? null,
              duration: set.duration ?? null,
              // Distance is only meaningful on cardio sets; elsewhere a stored
              // value is junk that must not seed the session.
              distance: isCardioModality(modality)
                ? (set.distance ?? null)
                : null,
              // Cardio takes no between-set rest, except in interval presets
              // where an explicit rest is the interval's rest phase.
              rest_time:
                isCardioModality(modality) && !keepCardioRest
                  ? 0
                  : (set.rest_time ?? (isCardioModality(modality) ? 0 : null)),
              notes: set.notes ?? null,
              rpe: null,
              completed_at: null,
              // Left out without a plan: older servers refuse the key.
              ...plannedField(set, modality),
            })),
    };
  });
}

/**
 * The sets a clock-driven workout runs: Tabata repeats each exercise's sets
 * to its 8 rounds (20 s work, 10 s rest unless planned otherwise), EMOM to
 * one round per minute of the time cap. Other formats keep their sets.
 */
export function expandTimedFormatSets(
  exercises: PresetSessionExerciseRequest[],
  workoutFormat: WorkoutFormat | null | undefined,
  timeCapSeconds: number | null | undefined
): PresetSessionExerciseRequest[] {
  if (workoutFormat === 'tabata') {
    return exercises.map((ex) => {
      if (ex.sets.length < 8 && ex.sets.length > 0) {
        const baseSets = ex.sets;
        const expandedSets = Array.from({ length: 8 }, (_, i) => {
          const templateSet = baseSets[i % baseSets.length]!;
          return {
            ...templateSet,
            set_number: i + 1,
            duration: templateSet.duration ?? 20,
            rest_time: templateSet.rest_time ?? 10,
          };
        });
        return { ...ex, sets: expandedSets };
      }
      return ex;
    });
  }
  if (
    workoutFormat === 'emom' &&
    timeCapSeconds != null &&
    timeCapSeconds >= 60
  ) {
    const emomRounds = Math.floor(timeCapSeconds / 60);
    if (emomRounds > 1) {
      return exercises.map((ex) => {
        if (ex.sets.length < emomRounds && ex.sets.length > 0) {
          const baseSets = ex.sets;
          const expandedSets = Array.from({ length: emomRounds }, (_, i) => {
            const templateSet = baseSets[i % baseSets.length]!;
            return {
              ...templateSet,
              set_number: i + 1,
            };
          });
          return { ...ex, sets: expandedSets };
        }
        return ex;
      });
    }
  }
  return exercises;
}

/**
 * The plan's values per set, positional with `exercises`, before a live
 * start empties them for the create payload. `preferOverHistory` marks every
 * captured set so its placeholders show the plan before the last session
 * (the mobile setting "Use planned values as placeholders", read once at
 * live start).
 */
export function extractPlannedSetValues(
  exercises: PresetSessionExerciseRequest[],
  opts?: { preferOverHistory?: boolean }
): PlannedSetValues[][] {
  const preferOverHistory = opts?.preferOverHistory === true;
  return exercises.map((exercise) =>
    (exercise.sets || []).map((set) => ({
      weight: set.weight ?? null,
      reps: set.reps ?? null,
      duration: set.duration ?? null,
      distance: set.distance ?? null,
      ...(preferOverHistory ? { preferOverHistory: true } : {}),
    }))
  );
}

/** The live session exercises the positional start inputs are keyed to. */
interface KeyedSessionExercise {
  id: string | number;
  sets: readonly { id: string | number }[];
}

/**
 * Key the positional live-start inputs to the started session's exercise and
 * set ids (same exercise and set order by construction). A planned set with
 * no value at all is left out.
 */
export function keyLiveStartInputs(
  exercises: readonly KeyedSessionExercise[],
  plannedSetValues: readonly (readonly PlannedSetValues[])[] | undefined,
  exerciseConfigs: readonly LiveExerciseConfig[] | undefined
): {
  plannedSetValues: Record<string, PlannedSetValues>;
  exerciseConfigs: Record<string, LiveExerciseConfig>;
} {
  const plannedById: Record<string, PlannedSetValues> = {};
  plannedSetValues?.forEach((plannedSets, exerciseIndex) => {
    exercises[exerciseIndex]?.sets.forEach((s, setIndex) => {
      const planned = plannedSets[setIndex];
      if (
        planned != null &&
        (planned.weight != null ||
          planned.reps != null ||
          planned.duration != null ||
          planned.distance != null)
      ) {
        plannedById[String(s.id)] = planned;
      }
    });
  });

  const configsById: Record<string, LiveExerciseConfig> = {};
  exerciseConfigs?.forEach((config, exerciseIndex) => {
    const exercise = exercises[exerciseIndex];
    if (exercise != null) configsById[String(exercise.id)] = config;
  });

  return { plannedSetValues: plannedById, exerciseConfigs: configsById };
}

/**
 * The sets of each recent session before the last one, newest first, which
 * progression reads to count consecutive failed sessions (#3834).
 */
export function earlierSessionSetsOf(
  stats: Pick<ExerciseStatsResponse, 'recentSessions'> | null | undefined
): ExerciseRecentSessionSet[][] {
  return (stats?.recentSessions ?? []).slice(1).map((s) => s.sets);
}

/**
 * The lifter's warm-up settings. The mobile app keeps them on the device; a
 * client without them (the server) passes an empty object and gets the
 * defaults.
 */
export interface WarmupPreferences {
  warmupMethod?: readonly WarmupMethodStep[] | null;
  warmupPlateRounding?: { kg: number; lbs: number } | null;
  warmupDumbbellRounding?: { kg: number; lbs: number } | null;
}

/**
 * What `calculateWarmupSets` is given for one exercise: the lifter's ramp and
 * the step to round to. A dumbbell exercise rounds to the dumbbell step, every
 * other to the plate step, each in the lifter's display unit. A value that was
 * never set or is not a usable step falls back to the default. With the plate
 * inventory, a barbell exercise also gets its bar's weight (the bar linked to
 * the exercise, else the one its equipment suggests), so no warm-up goes
 * under the empty bar. On a gym machine with a weight stack (#3990), the
 * warm-ups are lowered to weights the machine has instead.
 */
export function resolveWarmupOptions(
  preferences: WarmupPreferences,
  unit: 'kg' | 'lbs',
  equipment: readonly string[] | string | null | undefined,
  inventory?: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null,
  machineStack?: MachineWeightStack | null,
  link?: ExerciseEquipmentLinkRef | null
): WarmupOptions {
  const dumbbells = usesDumbbells(equipment);
  const chosen = dumbbells
    ? preferences.warmupDumbbellRounding?.[unit]
    : preferences.warmupPlateRounding?.[unit];
  const fallback = dumbbells
    ? DEFAULT_WARMUP_DUMBBELL_ROUNDING[unit]
    : DEFAULT_WARMUP_PLATE_ROUNDING[unit];
  const barWeightKg = warmupBarWeightKg(equipment, inventory, link);
  return {
    method: normalizeWarmupMethod(preferences.warmupMethod),
    increment: chosen != null && chosen > 0 ? chosen : fallback,
    ...(barWeightKg != null ? { barWeightKg } : {}),
    ...(machineStack != null ? { machineStack } : {}),
  };
}

/**
 * Each exercise's live config with how its planned warm-ups follow the
 * working weight (#3835): the lifter's warm-up rounding step and, for a
 * barbell exercise, the bar from `inventory` (the one linked to the
 * exercise in `linkByExercise`, else the one its equipment suggests).
 * Positional with `equipmentByExercise` and `linkByExercise`.
 */
export function withWarmupScaling(
  configs: LiveExerciseConfig[] | undefined,
  equipmentByExercise: readonly (readonly string[] | null | undefined)[],
  preferences: WarmupPreferences,
  inventory: Pick<PlateInventoryConfig, 'unit' | 'bars'> | null,
  unit: 'kg' | 'lbs',
  linkByExercise?: readonly (ExerciseEquipmentLinkRef | null | undefined)[]
): LiveExerciseConfig[] | undefined {
  if (configs == null) return configs;
  return configs.map((config, index) => {
    const options = resolveWarmupOptions(
      preferences,
      unit,
      equipmentByExercise[index],
      inventory,
      undefined,
      linkByExercise?.[index]
    );
    return {
      ...config,
      warmup_increment: options.increment ?? null,
      warmup_bar_kg: options.barWeightKg ?? null,
    };
  });
}
