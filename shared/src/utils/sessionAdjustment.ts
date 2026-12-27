import {
  isCanonicalMuscle,
  normalizeEquipmentList,
  normalizeMuscleList,
  type CanonicalMuscle,
} from '../constants/exerciseTaxonomy.ts';
import type {
  MuscleRecoveryLabel,
  MuscleRecoveryResponse,
  SessionAdjustmentChange,
} from '../schemas/api/WorkoutCoaching.api.zod.ts';
import { isWarmupSetType } from './dropSetCalculator.ts';
import { WEEKLY_HARD_SETS_MIN } from './muscleVolume.ts';
import { estimateMinutesForSets, setsForMinutes } from './workoutTrainer.ts';

/**
 * Suggested changes to one planned session (a single saved workout): replace or
 * skip an exercise whose main muscle is still tired, and skip accessories when
 * time is short. Rules only, and only suggestions: nothing here is saved, and
 * the saved workout never changes. A change names the exercise by its position
 * in the saved workout, so any of them can be undone on its own.
 */

/** The first exercises of a session are its main lifts. */
export const ADJUSTMENT_MAIN_LIFTS = 2;
/** A session is never cut below this many exercises. */
export const ADJUSTMENT_MIN_EXERCISES = 3;

/** What the rules need to know about an exercise. */
export interface AdjustableExercise {
  exercise_id: string;
  exercise_name: string;
  primary_muscles: readonly string[];
  equipment: readonly string[];
  modality: string;
  progression_mode?: string | null;
  sets: readonly { set_type?: string | null }[];
}

export interface AdjustmentCandidate<T> {
  /** Another workout of the same plan is preferred over older history. */
  source: 'plan' | 'history';
  exercise: AdjustableExercise;
  /** What the client starts instead: the exercise with its sets. */
  replacement: T;
}

export interface SessionAdjustmentInput<T> {
  exercises: readonly AdjustableExercise[];
  candidates: readonly AdjustmentCandidate<T>[];
  recovery: Pick<MuscleRecoveryResponse, 'muscles'>;
  /** Hard sets per muscle in the last week. */
  weeklySets: Readonly<Record<string, number>>;
  minutes?: number | null;
}

type Change<T> = Omit<SessionAdjustmentChange, 'replacement'> & {
  replacement: T | null;
};

export interface SessionAdjustmentPlan<T> {
  changes: Change<T>[];
  /** Null when no time was given. */
  fits_time: boolean | null;
  estimated_minutes: number;
}

function workingSets(exercise: Pick<AdjustableExercise, 'sets'>): number {
  return exercise.sets.filter((set) => !isWarmupSetType(set.set_type)).length;
}

/** A lift that adds weight every session (a linear 5x5) is never changed. */
function isFixedLift(exercise: AdjustableExercise): boolean {
  return exercise.progression_mode === 'fixed';
}

export function planSessionAdjustment<T>({
  exercises,
  candidates,
  recovery,
  weeklySets,
  minutes,
}: SessionAdjustmentInput<T>): SessionAdjustmentPlan<T> {
  const rows = new Map(recovery.muscles.map((row) => [row.muscle, row]));
  const labelOf = (muscle: CanonicalMuscle): MuscleRecoveryLabel | undefined =>
    rows.get(muscle)?.label;
  const minimum = Math.min(ADJUSTMENT_MIN_EXERCISES, exercises.length);
  const sessionEquipment = new Set<string>([
    'body only',
    ...exercises.flatMap((exercise) =>
      normalizeEquipmentList([...exercise.equipment])
    ),
  ]);
  const used = new Set(exercises.map((exercise) => exercise.exercise_id));
  const changes = new Map<number, Change<T>>();
  const setCounts = exercises.map(workingSets);
  let remaining = exercises.length;

  /** How far the candidate's neediest main muscle is below the weekly minimum. */
  const shortfall = (muscles: readonly string[]) =>
    Math.max(
      ...muscles.map((muscle) =>
        Math.max(0, WEEKLY_HARD_SETS_MIN - (weeklySets[muscle] ?? 0))
      )
    );
  const findReplacement = (original: AdjustableExercise) =>
    candidates
      .flatMap((candidate) => {
        const { exercise } = candidate;
        const muscles = normalizeMuscleList([...exercise.primary_muscles]);
        const equipment = normalizeEquipmentList([...exercise.equipment]);
        const fitsSession =
          !used.has(exercise.exercise_id) &&
          exercise.modality === original.modality &&
          workingSets(exercise) > 0 &&
          muscles.length > 0 &&
          muscles.every((muscle) => labelOf(muscle) === 'fresh') &&
          equipment.every((item) => sessionEquipment.has(item));
        return fitsSession ? [{ candidate, need: shortfall(muscles) }] : [];
      })
      .sort(
        (a, b) =>
          Number(b.candidate.source === 'plan') -
            Number(a.candidate.source === 'plan') ||
          b.need - a.need ||
          a.candidate.exercise.exercise_name.localeCompare(
            b.candidate.exercise.exercise_name
          )
      )[0]?.candidate;

  exercises.forEach((exercise, position) => {
    if (isFixedLift(exercise)) return;
    const muscle = normalizeMuscleList([...exercise.primary_muscles]).find(
      (name) => labelOf(name) === 'tired'
    );
    if (!muscle) return;
    const base = {
      position,
      exercise_id: exercise.exercise_id,
      exercise_name: exercise.exercise_name,
      reason: 'muscle_tired' as const,
      muscle,
      cause: rows.get(muscle)?.cause ?? null,
    };
    const found = findReplacement(exercise);
    if (found) {
      used.add(found.exercise.exercise_id);
      setCounts[position] = workingSets(found.exercise);
      changes.set(position, {
        ...base,
        kind: 'replace',
        replacement: found.replacement,
      });
    } else if (remaining > minimum) {
      remaining -= 1;
      setCounts[position] = 0;
      changes.set(position, { ...base, kind: 'skip', replacement: null });
    }
  });

  const total = () => setCounts.reduce((sum, count) => sum + count, 0);
  const budget = minutes == null ? null : setsForMinutes(minutes);
  if (budget !== null) {
    for (
      let position = exercises.length - 1;
      position >= ADJUSTMENT_MAIN_LIFTS;
      position -= 1
    ) {
      if (total() <= budget || remaining <= minimum) break;
      const exercise = exercises[position];
      if (
        !exercise ||
        isFixedLift(exercise) ||
        changes.get(position)?.kind === 'skip'
      ) {
        continue;
      }
      remaining -= 1;
      setCounts[position] = 0;
      changes.set(position, {
        position,
        exercise_id: exercise.exercise_id,
        exercise_name: exercise.exercise_name,
        kind: 'skip',
        reason: 'short_on_time',
        muscle: null,
        cause: null,
        replacement: null,
      });
    }
  }

  return {
    changes: [...changes.values()].sort((a, b) => a.position - b.position),
    fits_time: budget === null ? null : total() <= budget,
    estimated_minutes: estimateMinutesForSets(total()),
  };
}

interface GroupedExercise {
  exercise_id: string | null;
  superset_group?: number | null;
  workout_plan_assignment_id?: string | number | null;
}

/** A superset is a run of two or more; one left alone is an ordinary exercise. */
function withoutLoneSupersets<T extends GroupedExercise>(exercises: T[]): T[] {
  return exercises.map((exercise, index) => {
    const group = exercise.superset_group ?? null;
    if (
      group === null ||
      exercises[index - 1]?.superset_group === group ||
      exercises[index + 1]?.superset_group === group
    ) {
      return exercise;
    }
    return { ...exercise, superset_group: null };
  });
}

/**
 * The saved workout's exercises with the accepted changes. A replacement takes
 * the original's place: its row id, superset and plan assignment.
 */
export function applySessionAdjustment<T extends GroupedExercise>(
  exercises: readonly T[],
  changes: readonly (Pick<SessionAdjustmentChange, 'position' | 'kind'> & {
    replacement: T | null;
  })[]
): T[] {
  if (changes.length === 0) return [...exercises];
  const byPosition = new Map(changes.map((c) => [c.position, c]));
  const adjusted = exercises.flatMap((exercise, position): T[] => {
    const change = byPosition.get(position);
    if (!change) return [exercise];
    if (change.kind === 'skip') return [];
    return change.replacement
      ? [
          {
            ...change.replacement,
            ...('id' in exercise ? { id: exercise.id } : {}),
            ...('workout_plan_assignment_id' in exercise
              ? {
                  workout_plan_assignment_id:
                    exercise.workout_plan_assignment_id,
                }
              : {}),
            superset_group: exercise.superset_group ?? null,
          },
        ]
      : [exercise];
  });
  return withoutLoneSupersets(adjusted);
}

/** What a started workout remembers of its accepted changes. */
export interface AppliedSessionChange {
  position: number;
  /** The exercise done instead; null when it was skipped. */
  replacementExerciseId: string | null;
}

/**
 * A saved workout with the accepted changes, and what to remember of them. A
 * change for an exercise that is no longer at its place (the workout was
 * edited since it was suggested) is left out.
 */
export function adjustSession<T extends GroupedExercise>(
  exercises: readonly T[],
  accepted: readonly (Pick<
    SessionAdjustmentChange,
    'position' | 'kind' | 'exercise_id'
  > & { replacement: T | null })[]
): { exercises: T[]; applied: AppliedSessionChange[] } {
  const changes = accepted.filter(
    (change) =>
      exercises[change.position]?.exercise_id === change.exercise_id &&
      (change.kind === 'skip' || change.replacement !== null)
  );
  return {
    exercises: applySessionAdjustment(exercises, changes),
    applied: changes.map((change) => ({
      position: change.position,
      replacementExerciseId: change.replacement?.exercise_id ?? null,
    })),
  };
}

/**
 * The finished workout as it would look without our changes, so "Update
 * preset?" only offers what the person changed: replaced and skipped exercises
 * go back to the saved ones and their superset is restored. Every other edit
 * stays.
 */
export function undoSessionAdjustment<T extends GroupedExercise>(
  performed: readonly T[],
  saved: readonly T[],
  changes: readonly AppliedSessionChange[]
): T[] {
  if (changes.length === 0) return [...performed];
  const valid = [...changes]
    .filter((change) => saved[change.position] !== undefined)
    .sort((a, b) => a.position - b.position);
  const changedPositions = new Set(valid.map((change) => change.position));
  const result = performed.map((exercise) => ({
    exercise,
    position: null as number | null,
  }));

  // Which saved exercise each performed one is, in order, leaving ours out.
  for (const change of valid) {
    if (change.replacementExerciseId === null) continue;
    const item = result.find(
      ({ exercise, position }) =>
        position === null &&
        exercise.exercise_id === change.replacementExerciseId
    );
    const original = saved[change.position];
    if (item && original) {
      item.exercise = original;
      item.position = change.position;
    }
  }
  saved.forEach((original, position) => {
    if (changedPositions.has(position)) return;
    const item = result.find(
      (candidate) =>
        candidate.position === null &&
        candidate.exercise.exercise_id === original.exercise_id
    );
    if (item) item.position = position;
  });

  // A skipped exercise, or a replacement that was removed, goes back after the
  // saved exercise it followed.
  for (const { position } of valid) {
    const original = saved[position];
    if (!original || result.some((item) => item.position === position)) {
      continue;
    }
    let index = 0;
    for (let before = position - 1; before >= 0; before -= 1) {
      const at = result.findIndex((item) => item.position === before);
      if (at >= 0) {
        index = at + 1;
        break;
      }
    }
    result.splice(index, 0, { exercise: original, position });
  }

  // Skipping can leave a superset partner alone; its group comes back with it.
  const restoredGroups = new Set(
    valid
      .filter((change) => change.replacementExerciseId === null)
      .map(({ position }) => saved[position]?.superset_group ?? null)
  );
  return result.map(({ exercise, position }) => {
    const group =
      position === null ? null : (saved[position]?.superset_group ?? null);
    return group !== null &&
      restoredGroups.has(group) &&
      (exercise.superset_group ?? null) === null
      ? { ...exercise, superset_group: group }
      : exercise;
  });
}

/** Labels the person set by hand, for one day. */
export type MuscleRecoveryCorrections = Partial<
  Record<CanonicalMuscle, MuscleRecoveryLabel>
>;

export interface StoredRecoveryCorrections {
  /** The profile-timezone day they were made, YYYY-MM-DD. */
  day: string;
  labels: MuscleRecoveryCorrections;
}

const LABELS: readonly unknown[] = ['fresh', 'recovering', 'tired'];

/** Stored corrections that still hold: made today, for known muscles. */
export function correctionsForDay(
  stored: unknown,
  today: string
): MuscleRecoveryCorrections {
  if (typeof stored !== 'object' || stored === null) return {};
  const { day, labels } = stored as { day?: unknown; labels?: unknown };
  if (day !== today || typeof labels !== 'object' || labels === null) return {};
  return Object.fromEntries(
    Object.entries(labels).filter(
      ([muscle, label]) => isCanonicalMuscle(muscle) && LABELS.includes(label)
    )
  ) as MuscleRecoveryCorrections;
}

/** The labels with today's corrections. A corrected muscle has no cause. */
export function withRecoveryCorrections<
  T extends Pick<MuscleRecoveryResponse, 'muscles'>,
>(recovery: T, corrections: MuscleRecoveryCorrections): T {
  return {
    ...recovery,
    muscles: recovery.muscles.map((row) => {
      const label = isCanonicalMuscle(row.muscle)
        ? corrections[row.muscle]
        : undefined;
      return label === undefined || label === row.label
        ? row
        : { ...row, label, cause: null };
    }),
  };
}
