import { useEffect, useMemo, useRef } from 'react';
import type { Dispatch, MutableRefObject } from 'react';
import {
  isWarmupSetType,
  resolveExerciseModality,
  type PresetExerciseMachine,
  ownDistanceUnit,
  type ExerciseDistanceUnit,
} from '@workspace/shared';
import {
  getDefaultRestSec,
  isWeightDistanceModality,
  moveDraftExerciseItem,
  parseSetWeight,
  resolveSnapshotModality,
  setDistanceFromKm,
  setDistanceToKm,
  normalizeDraftSupersetGroups,
  supersetDraftExercises,
  ungroupDraftExercise,
} from '../utils/workoutSession';
import type { Exercise } from '../types/exercise';
import { newUuid } from '../utils/ids';
import { parseDecimalInput } from '../utils/numericInput';
import { weightFromKg, weightToKg } from '../utils/unitConversions';
import type {
  WorkoutDraftExercise,
  WorkoutDraftSet,
  WorkoutSetMetaPatch,
} from '../types/drafts';

/**
 * The exercise-array slice shared by the workout and preset form reducers.
 * Both forms edit the same `WorkoutDraftExercise[]` shape with the same
 * semantics; each form reducer handles its own actions (name, date,
 * populate, …) and delegates everything below to {@link draftExercisesReducer}.
 */

export function generateClientId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

export type ExerciseProgressionPatch = {
  progressionMode?:
    'rep_goal' | 'fixed' | 'step_load' | 'manual' | 'double_progression' | null;
  repGoal?: number | null;
  incrementType?: 'weight' | 'reps' | null;
  incrementValue?: number | null;
  equipmentBrand?: string | null;
  rampIncrement?: number | null;
  /** Failure handling and AMRAP bonus (#3834). Null = off / default. */
  failuresAllowed?: number | null;
  deloadPercent?: number | null;
  amrapBonusReps?: number | null;
  amrapBonusMultiplier?: number | null;
  /** Double progression: bottom of the rep range and the rep step. */
  repRangeMin?: number | null;
  repStep?: number | null;
  /** Gym machine (#3990) and its details for display; set together. */
  machineId?: string | null;
  machine?: PresetExerciseMachine | null;
};

export type DraftExercisesAction =
  | {
      type: 'ADD_EXERCISE';
      exercise: Exercise;
      exerciseClientId: string;
      setClientId: string;
      serverId: string;
    }
  | { type: 'REMOVE_EXERCISE'; clientId: string }
  | {
      type: 'REPLACE_EXERCISE';
      clientId: string;
      exercise: Exercise;
      setClientId: string;
      serverId: string;
      /**
       * Keep the entry's already-entered sets instead of resetting to one
       * empty set. Opt-in (preset form only) — the workout form still wants
       * a fresh set, since replacing a logged exercise's identity while
       * keeping its recorded numbers would misrepresent what was actually
       * performed.
       */
      preserveSets?: boolean;
    }
  | {
      type: 'DUPLICATE_EXERCISE';
      clientId: string;
      newExerciseClientId: string;
      setClientIds: string[];
      newServerId: string;
    }
  | { type: 'CLEAR_EXERCISE_COMPLETIONS'; clientId: string }
  | { type: 'ADD_SET'; exerciseClientId: string; setClientId: string }
  | {
      type: 'ADD_WARMUP_SETS';
      exerciseClientId: string;
      /** Display-unit weight text, as the draft set rows hold it. */
      sets: { clientId: string; weight: string; reps: string }[];
      restSec: number;
    }
  | { type: 'REMOVE_SET'; exerciseClientId: string; setClientId: string }
  | {
      /**
       * Switch the whole workout to the other weight (kg/lb) or distance (km/mi)
       * unit of this exercise (#4049). A carry flips both. `preferred` is the account's units, which
       * the draft leaves absent while it matches.
       */
      type: 'SWITCH_EXERCISE_UNIT';
      clientId: string;
      kind: 'weight' | 'distance';
      preferred: { weight: 'kg' | 'lbs'; distance: 'km' | 'miles' };
    }
  | {
      type: 'UPDATE_SET_FIELD';
      exerciseClientId: string;
      setClientId: string;
      field: 'weight' | 'reps' | 'duration' | 'distance';
      value: string;
    }
  | {
      type: 'UPDATE_SET_META';
      exerciseClientId: string;
      setClientId: string;
      patch: WorkoutSetMetaPatch;
    }
  | { type: 'SET_EXERCISE_REST'; exerciseClientId: string; seconds: number }
  | {
      type: 'SET_EXERCISE_CALORIES';
      exerciseClientId: string;
      calories: string;
    }
  | { type: 'SET_EXERCISE_NOTES'; exerciseClientId: string; notes: string }
  | {
      type: 'SET_EXERCISE_PROGRESSION';
      exerciseClientId: string;
      patch: ExerciseProgressionPatch;
    }
  | { type: 'SUPERSET_WITH'; currentClientId: string; pickedClientId: string }
  | { type: 'UNGROUP_EXERCISE'; clientId: string }
  | { type: 'REORDER_EXERCISES'; fromItemIndex: number; toItemIndex: number };

interface UnitPair {
  weight: 'kg' | 'lbs';
  distance: ExerciseDistanceUnit;
}

function roundedText(value: number, decimals: number): string {
  const factor = 10 ** decimals;
  return String(Math.round(value * factor) / factor);
}

/**
 * One set's weight and distance text in the exercise's new units. Switching
 * back to the units the text started in, with the values untouched, restores
 * the exact original text, so toggling never drifts (60 kg -> 132.3 lb -> 60).
 */
function switchSetUnits(
  set: WorkoutDraftSet,
  modality: ReturnType<typeof resolveSnapshotModality>,
  from: UnitPair,
  to: UnitPair
): WorkoutDraftSet {
  const origin = set.unitOrigin;
  if (
    origin != null &&
    origin.weightUnit === to.weight &&
    origin.distanceUnit === to.distance
  ) {
    const { unitOrigin: _origin, ...restored } = set;
    return { ...restored, weight: origin.weight, distance: origin.distance };
  }
  const weightValue = parseSetWeight(set.weight, modality);
  const distanceValue = parseDecimalInput(set.distance ?? '');
  return {
    ...set,
    weight:
      from.weight === to.weight || Number.isNaN(weightValue)
        ? set.weight
        : roundedText(
            weightFromKg(weightToKg(weightValue, from.weight), to.weight),
            to.weight === 'lbs' ? 1 : 2
          ),
    distance:
      from.distance === to.distance || Number.isNaN(distanceValue)
        ? set.distance
        : roundedText(
            setDistanceFromKm(
              setDistanceToKm(distanceValue, from.distance, modality),
              to.distance,
              modality
            ),
            2
          ),
    unitOrigin: origin ?? {
      weightUnit: from.weight,
      weight: set.weight,
      distanceUnit: from.distance,
      distance: set.distance ?? '',
    },
  };
}

export function draftExercisesReducer(
  exercises: WorkoutDraftExercise[],
  action: DraftExercisesAction
): WorkoutDraftExercise[] {
  switch (action.type) {
    case 'ADD_EXERCISE':
      return [
        ...exercises,
        {
          // A new exercise starts in the workout's current units (#4049).
          ...(exercises[0]?.weightUnit
            ? { weightUnit: exercises[0].weightUnit }
            : {}),
          ...(exercises[0]?.distanceUnit
            ? { distanceUnit: exercises[0].distanceUnit }
            : {}),
          clientId: action.exerciseClientId,
          serverId: action.serverId,
          exerciseId: action.exercise.id,
          exerciseName: action.exercise.name,
          exerciseCategory: action.exercise.category,
          exerciseModality: action.exercise.modality ?? null,
          ownDistanceUnit: ownDistanceUnit(action.exercise),
          loadConvention: action.exercise.load_convention ?? null,
          bodyweightPercentage: action.exercise.bodyweight_percentage ?? null,
          exerciseEquipment: action.exercise.equipment ?? null,
          images: action.exercise.images ?? [],
          progressionMode: 'rep_goal',
          repGoal: null,
          incrementType: 'weight',
          incrementValue: 5,
          equipmentBrand: null,
          rampIncrement: null,
          failuresAllowed: null,
          deloadPercent: null,
          amrapBonusReps: null,
          amrapBonusMultiplier: null,
          repRangeMin: null,
          repStep: null,
          sets: [
            {
              clientId: action.setClientId,
              weight: '',
              reps: '',
              distance: '',
              restTime: getDefaultRestSec(),
            },
          ],
        },
      ];

    case 'REMOVE_EXERCISE':
      return normalizeDraftSupersetGroups(
        exercises.filter((e) => e.clientId !== action.clientId)
      );

    // Mirrors the live store's replaceExercise: swap the exercise identity in
    // place (keeping clientId, position, and superset grouping). A new
    // serverId makes this a new occurrence, so watch telemetry from the old
    // movement is not inherited, while the payload still has an id. Siblings
    // keep theirs. Sets are only preserved when the replacement's effective modality matches the
    // original's — otherwise a duration set's null reps, or a weight_reps
    // set's stale duration, would carry into a UI that hides those fields
    // but the server would still persist them. When preserveSets isn't
    // requested, there's nothing to preserve, or the modality changed, reset
    // to one default set — the old sets no longer describe the new movement.
    case 'REPLACE_EXERCISE':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.clientId) return exercise;
        const modalityUnchanged =
          resolveExerciseModality(
            exercise.exerciseModality,
            exercise.exerciseCategory
          ) ===
          resolveExerciseModality(
            action.exercise.modality,
            action.exercise.category
          );
        // Kept distances are text in the old exercise's unit: with another
        // unit the same number would be another distance, so they are cleared.
        const distanceUnitChanged =
          (exercise.ownDistanceUnit ?? null) !==
          ownDistanceUnit(action.exercise);
        const sets =
          action.preserveSets && exercise.sets.length > 0 && modalityUnchanged
            ? distanceUnitChanged
              ? exercise.sets.map(({ unitOrigin: _origin, ...set }) => ({
                  ...set,
                  distance: '',
                }))
              : exercise.sets
            : [
                {
                  clientId: action.setClientId,
                  weight: '',
                  reps: '',
                  distance: '',
                  restTime: getDefaultRestSec(),
                },
              ];
        return {
          ...exercise,
          serverId: action.serverId,
          snapshot: null,
          exerciseId: action.exercise.id,
          exerciseName: action.exercise.name,
          exerciseCategory: action.exercise.category,
          exerciseModality: action.exercise.modality ?? null,
          ownDistanceUnit: ownDistanceUnit(action.exercise),
          loadConvention: action.exercise.load_convention ?? null,
          bodyweightPercentage: action.exercise.bodyweight_percentage ?? null,
          exerciseEquipment: action.exercise.equipment ?? null,
          images: action.exercise.images ?? [],
          // The equipment belonged to the replaced exercise (#3990).
          machineId: null,
          machine: null,
          equipmentBrand: null,
          sets,
        };
      });

    // Adds an independent copy of the exercise (same sets, notes, calories)
    // right after its own run so a duplicate can never visually split an
    // existing superset's border. The copy starts ungrouped — silently
    // joining the original's superset would change the original's structure.
    case 'DUPLICATE_EXERCISE': {
      const index = exercises.findIndex((e) => e.clientId === action.clientId);
      if (index === -1) return exercises;
      const original = exercises[index];
      const duplicate: WorkoutDraftExercise = {
        ...original,
        clientId: action.newExerciseClientId,
        serverId: action.newServerId,
        snapshot: null,
        supersetGroup: null,
        sets: original.sets.map((set, i) => ({
          ...set,
          // setClientIds is precomputed against exercisesRef before dispatch
          // (see useDraftExerciseActions); fall back to a deterministic id if
          // it and the live reducer state ever desync on set count.
          clientId:
            action.setClientIds[i] ?? `${action.newExerciseClientId}-${i}`,
          completedAt: null,
          isPr: false,
        })),
      };
      let insertAt = index + 1;
      const groupId = original.supersetGroup ?? null;
      if (groupId != null) {
        while (
          insertAt < exercises.length &&
          (exercises[insertAt].supersetGroup ?? null) === groupId
        ) {
          insertAt++;
        }
      }
      const next = [...exercises];
      next.splice(insertAt, 0, duplicate);
      return next;
    }

    // Mirrors the live store's clearExerciseCompletions: un-log every set,
    // dropping the stale PR flags with the completions. Identity return when
    // nothing is logged.
    case 'CLEAR_EXERCISE_COMPLETIONS': {
      const target = exercises.find((e) => e.clientId === action.clientId);
      if (target == null || !target.sets.some((s) => s.completedAt != null))
        return exercises;
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.clientId) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.map((set) =>
            set.completedAt != null
              ? { ...set, completedAt: null, isPr: false }
              : set
          ),
        };
      });
    }

    case 'ADD_WARMUP_SETS': {
      const target = exercises.find(
        (e) => e.clientId === action.exerciseClientId
      );
      // A warm-up already logged means the ramp is under way: leave it be.
      if (
        target == null ||
        action.sets.length === 0 ||
        target.sets.some(
          (s) => isWarmupSetType(s.setType) && s.completedAt != null
        )
      ) {
        return exercises;
      }
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        // The new ramp replaces any unlogged warm-ups and leads the rest.
        const working = exercise.sets.filter(
          (s) => !isWarmupSetType(s.setType)
        );
        const warmups: WorkoutDraftSet[] = action.sets.map((s) => ({
          clientId: s.clientId,
          weight: s.weight,
          reps: s.reps,
          distance: '',
          duration: null,
          restTime: action.restSec,
          setType: 'warmup',
        }));
        return { ...exercise, sets: [...warmups, ...working] };
      });
    }

    case 'ADD_SET':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        const lastSet = exercise.sets[exercise.sets.length - 1];
        const firstSet = exercise.sets[0];
        const newSet: WorkoutDraftSet = {
          clientId: action.setClientId,
          weight: lastSet?.weight ?? '',
          reps: lastSet?.reps ?? '',
          // A distance is a recorded result, never structure — cloning it
          // would fabricate data on the new set.
          distance: '',
          duration: lastSet?.duration ?? null,
          ...(lastSet?.targetPace != null
            ? { targetPace: lastSet.targetPace }
            : {}),
          ...(lastSet?.targetRpe != null
            ? { targetRpe: lastSet.targetRpe }
            : {}),
          restTime: firstSet?.restTime ?? getDefaultRestSec(),
        };
        return { ...exercise, sets: [...exercise.sets, newSet] };
      });

    case 'REMOVE_SET':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.filter((s) => s.clientId !== action.setClientId),
        };
      });

    // Workout-wide: the target units come from the tapped exercise, and every
    // exercise is converted to them. Each keeps its own unitOrigin, so a
    // switch back restores the exact text.
    case 'SWITCH_EXERCISE_UNIT': {
      const tapped = exercises.find((e) => e.clientId === action.clientId);
      if (tapped == null) return exercises;
      const tappedModality = resolveSnapshotModality({
        modality: tapped.exerciseModality,
        category: tapped.exerciseCategory,
      });
      const both = isWeightDistanceModality(tappedModality);
      const tappedWeight = tapped.weightUnit ?? action.preferred.weight;
      const tappedDistance = tapped.distanceUnit ?? action.preferred.distance;
      const toWeight =
        both || action.kind === 'weight'
          ? tappedWeight === 'kg'
            ? ('lbs' as const)
            : ('kg' as const)
          : null;
      const toDistance =
        both || action.kind === 'distance'
          ? tappedDistance === 'km'
            ? ('miles' as const)
            : ('km' as const)
          : null;
      return exercises.map((exercise) => {
        const modality = resolveSnapshotModality({
          modality: exercise.exerciseModality,
          category: exercise.exerciseCategory,
        });
        const from = {
          weight: exercise.weightUnit ?? action.preferred.weight,
          distance: exercise.distanceUnit ?? action.preferred.distance,
        };
        const to = {
          weight: toWeight ?? from.weight,
          distance: toDistance ?? from.distance,
        };
        const {
          weightUnit: _weightUnit,
          distanceUnit: _distanceUnit,
          ...rest
        } = exercise;
        return {
          ...rest,
          ...(to.weight !== action.preferred.weight
            ? { weightUnit: to.weight }
            : {}),
          ...(to.distance !== action.preferred.distance
            ? { distanceUnit: to.distance }
            : {}),
          sets: exercise.sets.map((set) =>
            switchSetUnits(
              set,
              modality,
              { ...from, distance: exercise.ownDistanceUnit ?? from.distance },
              { ...to, distance: exercise.ownDistanceUnit ?? to.distance }
            )
          ),
        };
      });
    }

    case 'UPDATE_SET_FIELD':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.map((set) => {
            if (set.clientId !== action.setClientId) return set;
            // A typed weight or distance is the new truth: the original text
            // from before a unit switch no longer applies.
            if (action.field === 'weight' || action.field === 'distance') {
              const { unitOrigin: _origin, ...edited } = set;
              return { ...edited, [action.field]: action.value };
            }
            // Drafts hold duration as `number | null` (not a display string),
            // so the seconds text parses here and the persisted draft shape
            // stays unchanged.
            if (action.field === 'duration') {
              const parsed = parseInt(action.value, 10);
              return { ...set, duration: Number.isNaN(parsed) ? null : parsed };
            }
            return { ...set, [action.field]: action.value };
          }),
        };
      });

    case 'UPDATE_SET_META':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.map((set) =>
            set.clientId === action.setClientId
              ? { ...set, ...action.patch }
              : set
          ),
        };
      });

    case 'SET_EXERCISE_REST':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          sets: exercise.sets.map((set) => ({
            ...set,
            restTime: action.seconds,
          })),
        };
      });

    case 'SET_EXERCISE_CALORIES':
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          calories: action.calories,
          caloriesManuallySet: true,
        };
      });

    // Mirrors the live store's setExerciseNotes: trim, empty → null, identity
    // return when nothing changes.
    case 'SET_EXERCISE_NOTES': {
      const trimmed = action.notes.trim();
      const nextNotes = trimmed.length > 0 ? trimmed : null;
      const target = exercises.find(
        (e) => e.clientId === action.exerciseClientId
      );
      if (target == null || (target.notes ?? null) === nextNotes)
        return exercises;
      return exercises.map((exercise) =>
        exercise.clientId === action.exerciseClientId
          ? { ...exercise, notes: nextNotes }
          : exercise
      );
    }

    case 'SET_EXERCISE_PROGRESSION': {
      return exercises.map((exercise) => {
        if (exercise.clientId !== action.exerciseClientId) return exercise;
        return {
          ...exercise,
          ...action.patch,
        };
      });
    }

    case 'SUPERSET_WITH':
      return supersetDraftExercises(
        exercises,
        action.currentClientId,
        action.pickedClientId
      );

    case 'UNGROUP_EXERCISE':
      return ungroupDraftExercise(exercises, action.clientId);

    // Runs move atomically and the mover pre-clears stale group values, so no
    // remainders can form — normalizeDraftSupersetGroups is unnecessary here.
    case 'REORDER_EXERCISES':
      return moveDraftExerciseItem(
        exercises,
        action.fromItemIndex,
        action.toItemIndex
      );

    default:
      return exercises;
  }
}

/**
 * The matching dispatch wrappers, memoized once. Every wrapper flips
 * `exercisesModifiedRef` so the owning form's save knows to include the
 * exercises payload (reorder-only edits included — the preset save silently
 * goBack()s on an empty payload otherwise).
 */
export function useDraftExerciseActions(
  dispatch: Dispatch<DraftExercisesAction>,
  exercises: WorkoutDraftExercise[],
  options?: {
    /** See REPLACE_EXERCISE's `preserveSets`. Off by default (workout form). */
    preserveSetsOnReplace?: boolean;
  }
): {
  exercisesModifiedRef: MutableRefObject<boolean>;
  addExercise: (exercise: Exercise) => {
    exerciseClientId: string;
    setClientId: string;
  };
  removeExercise: (clientId: string) => void;
  replaceExercise: (
    clientId: string,
    exercise: Exercise
  ) => { exerciseClientId: string; setClientId: string | null };
  duplicateExercise: (clientId: string) => { exerciseClientId: string };
  clearExerciseCompletions: (clientId: string) => void;
  addSet: (exerciseClientId: string) => string;
  addWarmupSets: (
    exerciseClientId: string,
    warmups: { weight: string; reps: string }[],
    restSec: number
  ) => void;
  removeSet: (exerciseClientId: string, setClientId: string) => void;
  updateSetField: (
    exerciseClientId: string,
    setClientId: string,
    field: 'weight' | 'reps' | 'duration' | 'distance',
    value: string
  ) => void;
  /** Switch the whole workout to the other unit (#4049); see SWITCH_EXERCISE_UNIT. */
  switchExerciseUnit: (
    exerciseClientId: string,
    kind: 'weight' | 'distance',
    preferred: { weight: 'kg' | 'lbs'; distance: 'km' | 'miles' }
  ) => void;
  updateSetMeta: (
    exerciseClientId: string,
    setClientId: string,
    patch: WorkoutSetMetaPatch
  ) => void;
  setExerciseRest: (exerciseClientId: string, seconds: number) => void;
  setExerciseCalories: (exerciseClientId: string, calories: string) => void;
  setExerciseNotes: (exerciseClientId: string, notes: string) => void;
  setExerciseProgression: (
    exerciseClientId: string,
    patch: ExerciseProgressionPatch
  ) => void;
  supersetWith: (currentClientId: string, pickedClientId: string) => void;
  ungroupExercise: (clientId: string) => void;
  reorderExercises: (fromItemIndex: number, toItemIndex: number) => void;
} {
  const exercisesModifiedRef = useRef(false);
  // Read inside the memoized wrappers below without joining the useMemo deps
  // (which would churn every wrapper's identity on every draft edit) — only
  // replaceExercise/duplicateExercise need the current array, to look up a
  // target's existing sets synchronously before dispatch. Synced in an
  // effect (not inline) since writing a ref during render is disallowed; by
  // the time a user action calls replaceExercise/duplicateExercise, the
  // effect from the latest render has already run.
  const exercisesRef = useRef(exercises);
  useEffect(() => {
    exercisesRef.current = exercises;
  });
  const preserveSetsOnReplace = options?.preserveSetsOnReplace ?? false;
  return useMemo(
    () => ({
      exercisesModifiedRef,
      addExercise: (exercise: Exercise) => {
        exercisesModifiedRef.current = true;
        const exerciseClientId = generateClientId();
        const setClientId = generateClientId();
        const serverId = newUuid();
        dispatch({
          type: 'ADD_EXERCISE',
          exercise,
          exerciseClientId,
          setClientId,
          serverId,
        });
        return { exerciseClientId, setClientId };
      },
      removeExercise: (clientId: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'REMOVE_EXERCISE', clientId });
      },
      replaceExercise: (clientId: string, exercise: Exercise) => {
        exercisesModifiedRef.current = true;
        const setClientId = generateClientId();
        const serverId = newUuid();
        dispatch({
          type: 'REPLACE_EXERCISE',
          clientId,
          exercise,
          setClientId,
          serverId,
          preserveSets: preserveSetsOnReplace,
        });
        // Mirrors REPLACE_EXERCISE's own preserve/reset decision: sets are
        // preserved (nothing new to focus) only when preserving was
        // requested, there was something to preserve, and the modality is
        // unchanged. Otherwise a fresh single set was created; focus it.
        const target = exercisesRef.current.find(
          (e) => e.clientId === clientId
        );
        const hadExistingSets = (target?.sets.length ?? 0) > 0;
        const modalityUnchanged =
          target != null &&
          resolveExerciseModality(
            target.exerciseModality,
            target.exerciseCategory
          ) === resolveExerciseModality(exercise.modality, exercise.category);
        const setsWerePreserved =
          preserveSetsOnReplace && hadExistingSets && modalityUnchanged;
        return {
          exerciseClientId: clientId,
          setClientId: setsWerePreserved ? null : setClientId,
        };
      },
      duplicateExercise: (clientId: string) => {
        exercisesModifiedRef.current = true;
        const newExerciseClientId = generateClientId();
        const newServerId = newUuid();
        const target = exercisesRef.current.find(
          (e) => e.clientId === clientId
        );
        const setClientIds = (target?.sets ?? []).map(() => generateClientId());
        dispatch({
          type: 'DUPLICATE_EXERCISE',
          clientId,
          newExerciseClientId,
          setClientIds,
          newServerId,
        });
        return { exerciseClientId: newExerciseClientId };
      },
      clearExerciseCompletions: (clientId: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'CLEAR_EXERCISE_COMPLETIONS', clientId });
      },
      addWarmupSets: (
        exerciseClientId: string,
        warmups: { weight: string; reps: string }[],
        restSec: number
      ) => {
        exercisesModifiedRef.current = true;
        dispatch({
          type: 'ADD_WARMUP_SETS',
          exerciseClientId,
          sets: warmups.map((w) => ({ ...w, clientId: generateClientId() })),
          restSec,
        });
      },
      addSet: (exerciseClientId: string) => {
        exercisesModifiedRef.current = true;
        const setClientId = generateClientId();
        dispatch({ type: 'ADD_SET', exerciseClientId, setClientId });
        return setClientId;
      },
      removeSet: (exerciseClientId: string, setClientId: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'REMOVE_SET', exerciseClientId, setClientId });
      },
      updateSetField: (
        exerciseClientId: string,
        setClientId: string,
        field: 'weight' | 'reps' | 'duration' | 'distance',
        value: string
      ) => {
        exercisesModifiedRef.current = true;
        dispatch({
          type: 'UPDATE_SET_FIELD',
          exerciseClientId,
          setClientId,
          field,
          value,
        });
      },
      switchExerciseUnit: (
        exerciseClientId: string,
        kind: 'weight' | 'distance',
        preferred: { weight: 'kg' | 'lbs'; distance: 'km' | 'miles' }
      ) => {
        exercisesModifiedRef.current = true;
        dispatch({
          type: 'SWITCH_EXERCISE_UNIT',
          clientId: exerciseClientId,
          kind,
          preferred,
        });
      },
      updateSetMeta: (
        exerciseClientId: string,
        setClientId: string,
        patch: WorkoutSetMetaPatch
      ) => {
        exercisesModifiedRef.current = true;
        dispatch({
          type: 'UPDATE_SET_META',
          exerciseClientId,
          setClientId,
          patch,
        });
      },
      setExerciseRest: (exerciseClientId: string, seconds: number) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'SET_EXERCISE_REST', exerciseClientId, seconds });
      },
      setExerciseCalories: (exerciseClientId: string, calories: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'SET_EXERCISE_CALORIES', exerciseClientId, calories });
      },
      setExerciseNotes: (exerciseClientId: string, notes: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'SET_EXERCISE_NOTES', exerciseClientId, notes });
      },
      setExerciseProgression: (
        exerciseClientId: string,
        patch: ExerciseProgressionPatch
      ) => {
        exercisesModifiedRef.current = true;
        dispatch({
          type: 'SET_EXERCISE_PROGRESSION',
          exerciseClientId,
          patch,
        });
      },
      supersetWith: (currentClientId: string, pickedClientId: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'SUPERSET_WITH', currentClientId, pickedClientId });
      },
      ungroupExercise: (clientId: string) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'UNGROUP_EXERCISE', clientId });
      },
      reorderExercises: (fromItemIndex: number, toItemIndex: number) => {
        exercisesModifiedRef.current = true;
        dispatch({ type: 'REORDER_EXERCISES', fromItemIndex, toItemIndex });
      },
    }),
    [dispatch, preserveSetsOnReplace]
  );
}
