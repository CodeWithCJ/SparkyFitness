import {
  isCanonicalMuscle,
  normalizeEquipmentList,
  normalizeMuscleList,
  type CanonicalMuscle,
} from '../constants/exerciseTaxonomy.ts';
import type {
  MuscleRecoveryLabel,
  MuscleRecoveryResponse,
  RunAhead,
  SessionAdjustmentChange,
} from '../schemas/api/WorkoutCoaching.api.zod.ts';
import { isWarmupOrDropSetType, isWarmupSetType } from './dropSetCalculator.ts';
import {
  isCardioModality,
  type ExerciseModality,
} from '../constants/exercise.ts';
import { WEEKLY_HARD_SETS_MIN } from './muscleVolume.ts';
import { HEAVY_LEG_SETS, plannedLegSets } from './trainingConflicts.ts';
import { estimateMinutesForSets, setsForMinutes } from './workoutTrainer.ts';

/**
 * Suggested changes to one planned session (a single saved workout): replace,
 * skip or shorten an exercise whose main muscle is still tired, and do fewer
 * sets of the accessories or skip them when time is short. Heavy leg work close
 * to a long or hard planned run gets fewer sets, to keep the legs fresh. On a day the
 * seven-night recovery trend is low, what is left gets fewer sets too. Rules only, and only suggestions: nothing here is saved, and
 * the saved workout never changes. A change names the exercise by its position
 * in the saved workout, so any of them can be undone on its own.
 */

/** The first exercises of a session are its main lifts. */
export const ADJUSTMENT_MAIN_LIFTS = 2;
/** A session is never cut below this many exercises. */
export const ADJUSTMENT_MIN_EXERCISES = 3;
/** An exercise done with fewer sets keeps at least this many. */
export const ADJUSTMENT_MIN_SETS = 2;
/** The share of its sets a leg exercise keeps ahead of a planned run. */
export const RUN_AHEAD_SET_SHARE: Record<RunAhead['kind'], number> = {
  long: 1 / 2,
  hard: 2 / 3,
};
/** The share of its sets an exercise keeps on a day of low readiness. */
export const LOW_READINESS_SET_SHARE = 2 / 3;

/** What the rules need to know about an exercise. */
export interface AdjustableExercise {
  exercise_id: string;
  exercise_name: string;
  primary_muscles: readonly string[];
  secondary_muscles?: readonly string[];
  equipment: readonly string[];
  modality: ExerciseModality;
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
  /** The planned run a heavy leg day would get in the way of. Owner only. */
  runAhead?: RunAhead | null;
  /** The seven-night recovery trend is low. Only ever set for the owner. */
  lowReadiness?: boolean;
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

interface TypedSet {
  set_type?: string | null;
}

/** The sets a goal is judged on: no warm-ups, no drop sets. */
function goalSetCount(sets: readonly TypedSet[]): number {
  return sets.filter((set) => !isWarmupOrDropSetType(set.set_type)).length;
}

function shareOfSets(planned: number, share: number): number {
  return Math.max(ADJUSTMENT_MIN_SETS, Math.ceil(planned * share));
}

/** Working sets for the big leg muscles, as the training conflicts count them. */
export function sessionLegSets(
  exercises: readonly Pick<
    AdjustableExercise,
    'primary_muscles' | 'secondary_muscles' | 'sets'
  >[]
): number {
  return plannedLegSets(
    exercises.map((exercise) => ({
      primary_muscles: exercise.primary_muscles,
      secondary_muscles: exercise.secondary_muscles ?? [],
      set_types: exercise.sets.map((set) => set.set_type ?? null),
    }))
  );
}

/** An exercise that works the big leg muscles first of all. */
function isLegLift(exercise: AdjustableExercise): boolean {
  return sessionLegSets([{ ...exercise, secondary_muscles: [] }]) > 0;
}

/** The first `count` goal sets with their drop sets, and every warm-up. */
function keepSets<S extends TypedSet>(sets: readonly S[], count: number): S[] {
  let seen = 0;
  return sets.filter((set) => {
    if (isWarmupSetType(set.set_type)) return true;
    if (!isWarmupOrDropSetType(set.set_type)) seen += 1;
    return seen <= count;
  });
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
  runAhead = null,
  lowReadiness = false,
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

  /** Working sets left when only `count` goal sets of an exercise are done. */
  const setsWhenKept = (exercise: AdjustableExercise, count: number) =>
    workingSets({ sets: keepSets(exercise.sets, count) });
  const canShorten = (exercise: AdjustableExercise) =>
    !isFixedLift(exercise) &&
    !isCardioModality(exercise.modality) &&
    goalSetCount(exercise.sets) > ADJUSTMENT_MIN_SETS;
  const shorten = (
    position: number,
    count: number,
    why: Pick<Change<T>, 'reason'> &
      Partial<Pick<Change<T>, 'muscle' | 'cause' | 'run'>>
  ) => {
    const exercise = exercises[position]!;
    setCounts[position] = setsWhenKept(exercise, count);
    changes.set(position, {
      muscle: null,
      cause: null,
      run: null,
      ...why,
      position,
      exercise_id: exercise.exercise_id,
      exercise_name: exercise.exercise_name,
      kind: 'fewer_sets',
      replacement: null,
      sets: count,
      planned_sets: goalSetCount(exercise.sets),
    });
  };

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
          !(runAhead && isLegLift(exercise)) &&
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
      run: null,
      sets: null,
      planned_sets: null,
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
    } else if (
      canShorten(exercise) &&
      // A main lift stays in the session, and so does the last one that must.
      (position < ADJUSTMENT_MAIN_LIFTS || remaining <= minimum)
    ) {
      const planned = goalSetCount(exercise.sets);
      shorten(position, shareOfSets(planned, 1 / 2), base);
    } else if (position >= ADJUSTMENT_MAIN_LIFTS && remaining > minimum) {
      // A main lift that cannot be shortened stays as it is.
      remaining -= 1;
      setCounts[position] = 0;
      changes.set(position, { ...base, kind: 'skip', replacement: null });
    }
  });

  // Legs for the run: only when what is left is still a heavy leg session.
  if (
    runAhead &&
    sessionLegSets(
      exercises.flatMap((exercise, position) => {
        const change = changes.get(position);
        if (!change) return [exercise];
        return change.sets === null
          ? []
          : [{ ...exercise, sets: keepSets(exercise.sets, change.sets) }];
      })
    ) >= HEAVY_LEG_SETS
  ) {
    exercises.forEach((exercise, position) => {
      if (
        !isLegLift(exercise) ||
        changes.has(position) ||
        !canShorten(exercise)
      )
        return;
      shorten(
        position,
        shareOfSets(
          goalSetCount(exercise.sets),
          RUN_AHEAD_SET_SHARE[runAhead.kind]
        ),
        { reason: 'run_ahead', run: runAhead }
      );
    });
  }

  // Holding back: a little less of everything not already changed.
  if (lowReadiness) {
    exercises.forEach((exercise, position) => {
      if (changes.has(position) || !canShorten(exercise)) return;
      shorten(
        position,
        shareOfSets(goalSetCount(exercise.sets), LOW_READINESS_SET_SHARE),
        { reason: 'low_readiness' }
      );
    });
  }

  /** Whether time may still take sets off: untouched, or only held back. */
  const canTrimForTime = (position: number) => {
    const change = changes.get(position);
    return (
      position >= ADJUSTMENT_MAIN_LIFTS &&
      (!change ||
        (change.kind === 'fewer_sets' && change.reason !== 'muscle_tired')) &&
      canShorten(exercises[position]!)
    );
  };
  const total = () => setCounts.reduce((sum, count) => sum + count, 0);
  const budget = minutes == null ? null : setsForMinutes(minutes);
  /** Fewer sets of the accessories, from the end, until it fits. */
  const shortenAccessories = (limit: number) => {
    for (
      let position = exercises.length - 1;
      position >= ADJUSTMENT_MAIN_LIFTS && total() > limit;
      position -= 1
    ) {
      const exercise = exercises[position]!;
      if (!canTrimForTime(position)) continue;
      let count = changes.get(position)?.sets ?? goalSetCount(exercise.sets);
      while (count > ADJUSTMENT_MIN_SETS && total() > limit) {
        count -= 1;
        shorten(position, count, { reason: 'short_on_time' });
      }
    }
  };
  const mostSaved = () =>
    exercises.reduce(
      (sum, exercise, position) =>
        canTrimForTime(position)
          ? sum +
            setCounts[position]! -
            setsWhenKept(exercise, ADJUSTMENT_MIN_SETS)
          : sum,
      0
    );
  // Whole exercises go only until fewer sets of the others are enough.
  if (budget !== null) {
    for (
      let position = exercises.length - 1;
      position >= ADJUSTMENT_MAIN_LIFTS;
      position -= 1
    ) {
      if (total() - mostSaved() <= budget || remaining <= minimum) break;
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
        run: null,
        replacement: null,
        sets: null,
        planned_sets: null,
      });
    }
  }
  if (budget !== null) shortenAccessories(budget);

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
  sets?: readonly TypedSet[];
}

/** An exercise as it is started; marked when it has fewer sets than planned. */
export type AdjustedExercise<T> = T & { planned_set_count?: number };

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
 * the original's place: its row id, superset and plan assignment. One done with
 * fewer sets keeps its warm-ups and first sets, and remembers the planned count.
 */
export function applySessionAdjustment<T extends GroupedExercise>(
  exercises: readonly T[],
  changes: readonly (Pick<SessionAdjustmentChange, 'position' | 'kind'> & {
    replacement: T | null;
    sets?: number | null;
  })[]
): AdjustedExercise<T>[] {
  if (changes.length === 0) return [...exercises];
  const byPosition = new Map(changes.map((c) => [c.position, c]));
  const adjusted = exercises.flatMap(
    (exercise, position): AdjustedExercise<T>[] => {
      const change = byPosition.get(position);
      if (!change) return [exercise];
      if (change.kind === 'skip') return [];
      if (change.kind === 'fewer_sets') {
        if (change.sets == null || !exercise.sets) return [exercise];
        return [
          {
            ...exercise,
            sets: keepSets(exercise.sets, change.sets),
            planned_set_count: goalSetCount(exercise.sets),
          },
        ];
      }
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
    }
  );
  return withoutLoneSupersets(adjusted);
}

/** What a started workout remembers of its accepted changes. */
export interface AppliedSessionChange {
  position: number;
  /** The saved exercise at that place when it was accepted. */
  exerciseId?: string;
  /** The exercise done instead; null when it was skipped or shortened. */
  replacementExerciseId: string | null;
  /** Done, with fewer sets than the saved workout has. */
  fewerSets?: true;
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
  > & { replacement: T | null; sets?: number | null })[]
): { exercises: AdjustedExercise<T>[]; applied: AppliedSessionChange[] } {
  const changes = accepted.filter(
    (change) =>
      exercises[change.position]?.exercise_id === change.exercise_id &&
      (change.kind !== 'replace' || change.replacement !== null)
  );
  return {
    exercises: applySessionAdjustment(exercises, changes),
    applied: changes.map((change) => ({
      position: change.position,
      exerciseId: change.exercise_id,
      replacementExerciseId: change.replacement?.exercise_id ?? null,
      ...(change.kind === 'fewer_sets' ? { fewerSets: true as const } : {}),
    })),
  };
}

/** The performed exercise filled up with the saved sets it is short of. */
function withSavedSets<T extends GroupedExercise>(performed: T, saved: T): T {
  const missing =
    workingSets({ sets: saved.sets ?? [] }) -
    workingSets({ sets: performed.sets ?? [] });
  if (missing <= 0) return performed;
  // Walk the saved sets in order: one the person did stays, one we left out
  // goes back where it was, and what they added comes last.
  const done = [...(performed.sets ?? [])];
  const savedSets = saved.sets ?? [];
  const merged: typeof done = [];
  let used = 0;
  let restored = 0;
  for (const set of savedSets) {
    const next = done[used];
    if (next && next.set_type === set.set_type) {
      merged.push(next);
      used += 1;
    } else if (!isWarmupSetType(set.set_type) && restored < missing) {
      merged.push(set);
      restored += 1;
    }
  }
  // Those places hold only while the person's sets still follow the saved
  // ones. After a set put in front (a warm-up) or changed (a failure set) they
  // do not, so the sets we left out go last, in their own order.
  const aligned = used + restored === savedSets.length;
  const left = savedSets.filter((set) => !isWarmupSetType(set.set_type));
  const sets = aligned
    ? [...merged, ...done.slice(used)]
    : [...done, ...left.slice(-missing)];
  return {
    ...performed,
    sets: sets.map((set, index) =>
      'set_number' in set ? { ...set, set_number: index + 1 } : set
    ),
  };
}

/**
 * The finished workout as it would look without our changes, so "Update
 * preset?" only offers what the person changed: replaced and skipped exercises
 * go back to the saved ones, their superset is restored, and the sets we left
 * out come back. Every other edit stays.
 */
export function undoSessionAdjustment<T extends GroupedExercise>(
  performed: readonly T[],
  saved: readonly T[],
  changes: readonly AppliedSessionChange[]
): T[] {
  if (changes.length === 0) return [...performed];
  const known = changes.filter(
    (change) => saved[change.position] !== undefined
  );
  const shortened = new Set(
    known.filter((change) => change.fewerSets).map((change) => change.position)
  );
  const valid = known
    .filter((change) => !change.fewerSets)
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
  return result.map((item) => {
    const { position } = item;
    const original = position === null ? undefined : saved[position];
    const exercise =
      original && position !== null && shortened.has(position)
        ? withSavedSets(item.exercise, original)
        : item.exercise;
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
