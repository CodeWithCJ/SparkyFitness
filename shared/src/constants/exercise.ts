import { isIgnoredEquipment, normalizeEquipment } from './exerciseTaxonomy.ts';

/**
 * Exercise modality selects which per-set editor clients render
 * (issue #1903 stage 2):
 * - weight_reps: weight + reps inputs (default strength table)
 * - reps_only: reps input, no weight column
 * - bodyweight_reps: reps plus a signed weight for bodyweight movements —
 *   positive is load added (+20 kg on a dip belt), negative is assistance
 *   (−15 kg from a band or machine). Volume and estimated 1RM count the
 *   lifter's body weight plus that value (see `effectiveLoadKg`).
 * - weight_duration: weight plus a duration in seconds, for loaded holds
 *   (weighted plank, wall sit with a plate)
 * - weight_distance: weight plus a distance, for carries and sled work
 *   (farmer's walk, yoke, sandbag, sled push). The distance is stored in km
 *   like every other set distance; clients show metres or yards
 * - duration: single duration-in-seconds input
 * - duration_distance: cardio backed by a single set carrying duration
 *   (seconds) + distance (km); clients render a duration+distance form for
 *   entries with at most one set and fall back to a duration-style set
 *   table for multi-set entries
 */
/** Sets one exercise entry request may carry. */
export const EXERCISE_ENTRY_MAX_SETS = 200;

/** The most rounds an interval workout (Tabata, EMOM) builds, equal to the most sets an entry can save. */
export const INTERVAL_MAX_ROUNDS = EXERCISE_ENTRY_MAX_SETS;
/** Activity detail rows one exercise entry request may carry. */
export const EXERCISE_ENTRY_MAX_ACTIVITY_DETAILS = 100;
/** Exercises one grouped workout session request may carry. */
export const EXERCISE_SESSION_MAX_EXERCISES = 100;
/** Sets one grouped workout session request may carry across all exercises. */
export const WORKOUT_SESSION_MAX_TOTAL_SETS = 2000;
/** Planned sets one workout-plan request may carry in all. */
export const WORKOUT_PLAN_MAX_TOTAL_SETS = 2000;
/** Planned sets one workout-preset request may carry in all. */
export const WORKOUT_PRESET_MAX_TOTAL_SETS = 2000;
/** Sets a prefill workout plan may generate across its date range. */
export const WORKOUT_PLAN_MAX_GENERATED_SETS = 20000;
/** Trackpoints one workout ingest or GPS-track attach request may carry (~14 h at 1 Hz). */
export const MAX_WORKOUT_TRACK_POINTS = 50_000;
/** Lap windows one workout ingest or laps/GPS-track attach request may carry. */
export const MAX_WORKOUT_LAPS = 1_000;

/**
 * Optional per-workout telemetry series keys that a health sync client may
 * report as having failed to read (`incomplete_series`), so the server
 * preserves previously stored summaries and per-point series values instead
 * of overwriting them with fallback estimates or empty fields.
 */
export const WORKOUT_INCOMPLETE_SERIES_KEYS = [
  'hr',
  'speed',
  'power',
  'cad',
] as const;

export type WorkoutIncompleteSeriesKey =
  (typeof WORKOUT_INCOMPLETE_SERIES_KEYS)[number];

export const EXERCISE_MODALITIES = [
  'weight_reps',
  'reps_only',
  'bodyweight_reps',
  'weight_duration',
  'weight_distance',
  'duration',
  'duration_distance',
] as const;

export type ExerciseModality = (typeof EXERCISE_MODALITIES)[number];

export function isExerciseModality(value: unknown): value is ExerciseModality {
  return (
    typeof value === 'string' &&
    (EXERCISE_MODALITIES as readonly string[]).includes(value)
  );
}

/**
 * How an exercise's logged weight and reps turn into volume (issue #3157).
 * Only volume is affected: the weight stays as logged, and estimated 1RM and
 * weight PRs keep the logging convention.
 * - total: the logged weight is the whole external load and the reps are the
 *   total (a barbell, one dumbbell for a goblet squat). The default.
 * - per_hand: the logged weight is one of two dumbbells, so the set moved
 *   twice that.
 * - per_side: reps are for each side. A set logged once with no side did both
 *   sides, so its reps count twice; a set marked left or right counts once,
 *   so logging the two sides separately is not double counted.
 */
export const EXERCISE_LOAD_CONVENTIONS = [
  'total',
  'per_hand',
  'per_side',
] as const;

export type ExerciseLoadConvention = (typeof EXERCISE_LOAD_CONVENTIONS)[number];

/**
 * Units an exercise's distance can be typed and shown in. Stored distances are
 * always km. 'm' is only ever an exercise's own setting (a rowing machine), so
 * the account preference stays km or miles.
 */
export const EXERCISE_DISTANCE_UNITS = ['km', 'miles', 'm'] as const;

export type ExerciseDistanceUnit = (typeof EXERCISE_DISTANCE_UNITS)[number];

export function isExerciseDistanceUnit(
  value: unknown
): value is ExerciseDistanceUnit {
  return (
    typeof value === 'string' &&
    (EXERCISE_DISTANCE_UNITS as readonly string[]).includes(value)
  );
}

export const DEFAULT_EXERCISE_LOAD_CONVENTION: ExerciseLoadConvention = 'total';

export function isExerciseLoadConvention(
  value: unknown
): value is ExerciseLoadConvention {
  return (
    typeof value === 'string' &&
    (EXERCISE_LOAD_CONVENTIONS as readonly string[]).includes(value)
  );
}

/**
 * Cardio: sets carry duration + distance and clients prefer the
 * duration+distance form over a set table. Distinct from duration-LIKE
 * (holds are duration-like but never cardio).
 */
export function isCardioModality(modality: ExerciseModality): boolean {
  return modality === 'duration_distance';
}

/** Loaded holds: a weight and a duration per set, no reps. */
export function isWeightDurationModality(modality: ExerciseModality): boolean {
  return modality === 'weight_duration';
}

/** Carries and sled work: a weight and a distance per set, no reps. */
export function isWeightDistanceModality(modality: ExerciseModality): boolean {
  return modality === 'weight_distance';
}

/**
 * Whether a set of this modality records reps. The two loaded-effort types
 * replace reps with a duration or a distance, so a rep count is not entered,
 * summed or used for volume and estimated 1RM on them.
 */
export function modalityRecordsReps(modality: ExerciseModality): boolean {
  return (
    modality === 'weight_reps' ||
    modality === 'reps_only' ||
    modality === 'bodyweight_reps'
  );
}

/** Whether sets of this modality carry a signed added/assisting weight. */
export function isBodyweightModality(modality: ExerciseModality): boolean {
  return modality === 'bodyweight_reps';
}

/**
 * Derive a modality from an exercise category and, when known, its equipment.
 * The category rules must stay in sync with the backfill CASE in the
 * `*_set_duration_seconds_modality_distance.sql` migration; the equipment
 * rule only applies to exercises created or imported after it.
 *
 * Equipment that is recorded and is bodyweight alone (pull-up bar, dip
 * station, "body only") gives `bodyweight_reps`. Blank equipment does not:
 * too many custom and cardio exercises leave it empty for that to mean
 * anything. An unrecognised name is not blank, so it keeps the exercise on
 * ordinary weight. A bench is an ignored accessory and does not.
 */
const DURATION_HOLD_NAME_RE =
  /\b(planks?|wall sit|hollow(?:\s+body)?\s+hold|superman\s+hold|dead\s+hang|l-sit|bridge\s+hold|side\s+bridge|isometric)\b/i;
const DYNAMIC_PLANK_RE =
  /\b(plank\s+(?:jack|jacks|row|rows|tap|taps|shoulder|push|to|walk|hop|hops|twist|up|ups|reach))\b/i;

export function isDurationHoldExerciseName(
  name: string | null | undefined
): boolean {
  if (!name) return false;
  if (DYNAMIC_PLANK_RE.test(name)) return false;
  return DURATION_HOLD_NAME_RE.test(name);
}

export const MOBILITY_EXERCISE_CATEGORIES = [
  'mobility',
  'stretching',
  'flexibility',
  'yoga',
  'pilates',
  'cooldown',
] as const;

export function isMobilityExerciseCategory(
  category: string | null | undefined
): boolean {
  const normalized = category?.trim().toLowerCase();
  return MOBILITY_EXERCISE_CATEGORIES.some((value) => value === normalized);
}

export function deriveExerciseModality(
  category: string | null | undefined,
  equipment?: readonly (string | null | undefined)[] | string | null,
  name?: string | null
): ExerciseModality {
  const normalized = category?.trim().toLowerCase();
  if (normalized === 'cardio') return 'duration_distance';
  if (
    isMobilityExerciseCategory(normalized) ||
    normalized === 'isometric' ||
    normalized === 'isometrics' ||
    isDurationHoldExerciseName(name)
  ) {
    return 'duration';
  }
  if (isBodyweightOnlyEquipment(equipment)) return 'bodyweight_reps';
  return 'weight_reps';
}

function isBodyweightOnlyEquipment(
  equipment: readonly (string | null | undefined)[] | string | null | undefined
): boolean {
  const values =
    typeof equipment === 'string' ? [equipment] : (equipment ?? []);
  const present = values.filter(
    (value): value is string =>
      value != null && value.trim() !== '' && !isIgnoredEquipment(value)
  );
  // An unknown name is not "no equipment". Dropping it would leave "body
  // only" and mark a loaded custom attachment as bodyweight.
  return (
    present.length > 0 &&
    present.every((value) => normalizeEquipment(value) === 'body only')
  );
}

/**
 * Explicit modality when valid, else derived from category. The first arg is
 * a plain string so unknown values (old servers, third-party callers) funnel
 * through the guard; the server create path uses this as its sanitize+derive
 * and clients use it as their old-server fallback.
 */
export function resolveExerciseModality(
  modality: string | null | undefined,
  category: string | null | undefined,
  equipment?: readonly (string | null | undefined)[] | string | null,
  name?: string | null
): ExerciseModality {
  return isExerciseModality(modality)
    ? modality
    : deriveExerciseModality(category, equipment, name);
}

// Workout sources that support nested exercise editing after creation.
const EDITABLE_SOURCES = new Set(['manual', 'sparky', 'workout plan']);

/**
 * A stored source in one form for comparing: trimmed and lower case. Exercise
 * entries default to 'Manual', presets and plans are Title Case and other
 * tables use lower case, so never compare a source with `===`.
 */
export function normalizeSource(
  source: string | null | undefined
): string | null {
  if (source == null) return null;
  return source.trim().toLowerCase();
}

/**
 * Whether a workout source supports nested exercise editing.
 *
 * Returns true for `manual`, `sparky`, `workout plan`, and `null`/`undefined`
 * (legacy local records). Returns false for external sync sources (HealthKit,
 * Garmin, Strava, etc.).
 */
export function canEditGroupedWorkout(
  source: string | null | undefined
): boolean {
  const normalized = normalizeSource(source);
  if (normalized == null) {
    return true;
  }
  return EDITABLE_SOURCES.has(normalized);
}

// --- Workout session lifecycle status (#1995 phase 1) ---

export const WORKOUT_SESSION_STATUSES = [
  'planned',
  'in_progress',
  'partial',
  'completed',
] as const;

export type WorkoutSessionStatus = (typeof WORKOUT_SESSION_STATUSES)[number];

export function isWorkoutSessionStatus(
  value: unknown
): value is WorkoutSessionStatus {
  return (
    typeof value === 'string' &&
    (WORKOUT_SESSION_STATUSES as readonly string[]).includes(value)
  );
}

/** Source stamped on diary rows a prefill workout plan generates. */
export const WORKOUT_PLAN_ENTRY_SOURCE = 'Workout Plan';

/** Whether the session was generated by a scheduled workout plan. */
export function isWorkoutPlanGeneratedSource(
  source: string | null | undefined
): boolean {
  return normalizeSource(source) === 'workout plan';
}

/** Whether the session is a live workout started from the mobile app. */
export function isLiveWorkoutSource(
  source: string | null | undefined
): boolean {
  return normalizeSource(source) === 'sparky';
}

/**
 * Minimal per-set completion shape the status derivation needs, so callers can
 * feed preset-session children, diary rows or live snapshots alike.
 */
export interface WorkoutSessionStatusSet {
  completed_at?: string | Date | null;
}

export interface WorkoutSessionStatusInput {
  /** The session's stored source, verbatim ('Workout Plan', 'sparky', ...). */
  source: string | null | undefined;
  /** exercise_preset_entries.finished_at; NULL while planned or in progress. */
  finishedAt: string | Date | null | undefined;
  /** Whether any child exercise is linked to a workout plan assignment. */
  hasPlanAssignment: boolean;
  /** Every set across the session, in any order. */
  sets: readonly WorkoutSessionStatusSet[];
}

/**
 * Derives a grouped workout session's lifecycle status from persisted data.
 *
 * The status is never stored; the server derives it per request from the same
 * rows that define it, and clients can reuse this helper as an old-server
 * fallback (see #1995):
 * - finished + every set checked off -> completed
 * - finished + at least one set missing -> partial
 * - unfinished + at least one checked-off set -> in_progress
 * - plan-generated or plan-linked, untouched -> planned
 * - live-started (source 'sparky'), untouched -> in_progress; manual
 *   form logs now stamp finished_at at creation, so an unfinished sparky
 *   session is a live workout that was started and not yet ended
 * - finished + no set checked off -> completed: form logs, imports and
 *   provider syncs record what was done without per-set timestamps
 * - everything else (imports, provider syncs, legacy manual entries) ->
 *   completed; those rows are done by definition
 */
export function deriveWorkoutSessionStatus(
  input: WorkoutSessionStatusInput
): WorkoutSessionStatus {
  const { source, finishedAt, hasPlanAssignment, sets } = input;
  const completedSets = sets.filter((set) => set.completed_at != null).length;
  if (finishedAt != null) {
    if (completedSets === 0) {
      // Finished with nothing checked off: a manual form log, import or
      // provider sync recorded what was done without per-set timestamps, so
      // it is completed rather than a half-done live workout (#1995).
      return 'completed';
    }
    return completedSets === sets.length ? 'completed' : 'partial';
  }
  if (completedSets > 0) {
    return 'in_progress';
  }
  if (isWorkoutPlanGeneratedSource(source) || hasPlanAssignment) {
    return 'planned';
  }
  if (isLiveWorkoutSource(source)) {
    return 'in_progress';
  }
  return 'completed';
}

/**
 * Sources of data a person created in SparkyFitness itself, as opposed to a
 * provider sync or a health-store import. Exercise entries default to
 * 'Manual' (capital M) and presets/plans are Title Case while other tables use
 * lowercase, so compare with `isUserOriginatedSource`, never `===`. If a new
 * user-originated source tag is introduced, add it here: the synced-data
 * delete never offers these, and health write-back (#1750) writes only these.
 */
export const USER_ORIGINATED_SOURCES = [
  'manual',
  'sparky',
  'workout preset',
  'workout plan',
] as const;

/**
 * Source tag of a workout imported from a GPX or TCX file. FIT files keep their
 * own `garmin_fit` tag.
 */
export const WORKOUT_FILE_SOURCE = 'workout_file';

/** True when a source string represents user-created data, regardless of casing. */
export function isUserOriginatedSource(
  source: string | null | undefined
): boolean {
  return (USER_ORIGINATED_SOURCES as readonly string[]).includes(
    (source ?? '').trim().toLowerCase()
  );
}

/** What `isPlannedEntryRow` reads from a diary row. */
export interface PlannedEntryRowInput {
  /** The row's stored source ('Workout Plan', 'Manual', ...). */
  source: string | null;
  /** updated_at after created_at: the member changed the row. */
  edited: boolean;
  sets:
    | readonly {
        completed_at?: string | null;
        started_at?: string | null;
      }[]
    | null;
  /** The grouped session the row belongs to, when it has one. */
  session: {
    source: string | null;
    finished_at: string | null;
    /** The session or one of its exercises was changed after it was created. */
    edited: boolean;
    /** Whether any exercise of the session is linked to a plan assignment. */
    has_plan_assignment: boolean;
    /** Every set of the session, for its lifecycle status. */
    sets: readonly {
      completed_at?: string | null;
      started_at?: string | null;
    }[];
  } | null;
}

/**
 * A diary row that is only planned, so it counts for nothing yet: what a
 * prefill plan generated and nobody has touched. A row in a grouped session is
 * planned while the session's lifecycle status is 'planned' (no set checked
 * off, not finished) and neither the session nor any of its exercises was
 * edited. A single generated row is planned until the member edits it or
 * starts or checks off a set. "Edited" is the test the plan regeneration
 * uses before it removes generated rows (updated_at after created_at), so a
 * workout the plan keeps as the member's own also counts. Challenges score
 * and the exercise trend charts count by this one rule.
 */
export function isPlannedEntryRow(row: PlannedEntryRowInput): boolean {
  if (row.session) {
    return (
      !row.session.edited &&
      // A started set means the session is under way, though not checked off
      !row.session.sets.some((s) => (s.started_at ?? null) !== null) &&
      deriveWorkoutSessionStatus({
        source: row.session.source,
        finishedAt: row.session.finished_at,
        hasPlanAssignment: row.session.has_plan_assignment,
        sets: row.session.sets,
      }) === 'planned'
    );
  }
  return (
    isWorkoutPlanGeneratedSource(row.source) &&
    !row.edited &&
    !(row.sets ?? []).some(
      (s) =>
        (s.completed_at ?? null) !== null || (s.started_at ?? null) !== null
    )
  );
}

/**
 * `kind` on a For Time workout's `wod_score` detail when it was timed part by
 * part. Its runs count toward distance, but not toward records, race
 * predictions or fitness estimates: they are run tired, between stations.
 */
export const SPLIT_CLOCK_KINDS = ['split_clock', 'hybrid_race'] as const;
export type SplitClockKind = (typeof SPLIT_CLOCK_KINDS)[number];

/**
 * The name of a synced daily active-calorie total. Such a row holds the day's
 * calories, not a workout.
 */
export const DAILY_SUMMARY_EXERCISE_NAME = 'Active Calories';
