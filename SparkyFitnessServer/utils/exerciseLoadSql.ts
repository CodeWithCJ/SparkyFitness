import { isCalorieLinkWorkoutSource } from '@workspace/shared';
import { mobilityPredicateSql } from './mobilityActivities.js';

/**
 * SQL mirror of `effectiveLoadKg` / `bodyWeightOnDay` in @workspace/shared,
 * for volume sums done in the database. Keep the two in step: a bodyweight
 * set (`bodyweight_reps`) moves the lifter's body weight plus its signed
 * weight, floored at zero, and with no reading at all only its weight.
 */

/**
 * `LEFT JOIN LATERAL` giving `bw.weight`: the latest check-in weight on or
 * before the entry's day, else the earliest one after it, else null. Uses the
 * `(user_id, entry_date)` unique index on check_in_measurements.
 */
export function bodyWeightJoinSql(entryAlias: string): string {
  return `
      LEFT JOIN LATERAL (
        SELECT COALESCE(
          (SELECT cim.weight FROM public.check_in_measurements cim
            WHERE cim.user_id = ${entryAlias}.user_id AND cim.weight > 0
              AND cim.entry_date <= ${entryAlias}.entry_date
            ORDER BY cim.entry_date DESC LIMIT 1),
          (SELECT cim.weight FROM public.check_in_measurements cim
            WHERE cim.user_id = ${entryAlias}.user_id AND cim.weight > 0
              AND cim.entry_date > ${entryAlias}.entry_date
            ORDER BY cim.entry_date ASC LIMIT 1)
        ) AS weight
      ) bw ON true`;
}

/** The load one set moved, given `bw` from `bodyWeightJoinSql`. */
export function setLoadSql(entryAlias: string, setAlias: string): string {
  return `CASE WHEN ${entryAlias}.modality = 'bodyweight_reps'
          THEN GREATEST(0, (COALESCE(bw.weight, 0) * (COALESCE(${entryAlias}.bodyweight_percentage, 100) / 100.0)) + COALESCE(${setAlias}.weight, 0))
          ELSE ${setAlias}.weight END`;
}

/**
 * The volume one set contributed: its load times its reps times the entry's
 * load convention (`volumeMultiplier` in @workspace/shared, #3157). Estimated
 * 1RM and PRs use `setLoadSql` alone, so they keep the logging convention.
 * `setAlias` needs the set's `side`.
 */
export function setVolumeSql(entryAlias: string, setAlias: string): string {
  return `(${setLoadSql(entryAlias, setAlias)} * ${setAlias}.reps
          * CASE ${entryAlias}.load_convention
              WHEN 'per_hand' THEN 2
              WHEN 'per_side' THEN CASE WHEN ${setAlias}.side IS NULL THEN 2 ELSE 1 END
              ELSE 1
            END)`;
}

/**
 * Whether an exercise entry counts as cardio, the way Exercise Statistics'
 * Cardio view decides. `entryAlias` qualifies the columns; omit it when they
 * are in scope unqualified.
 *
 * Word boundaries, not substrings: "crunch" contains "run" and was showing up
 * as cardio. Strength is out even when an old row was stored with category
 * Cardio, or when a gym session has a little distance from walking between
 * sets. Mobility, stretching and flexibility stay out even when timed or
 * when an older device import stored them as Cardio. Past
 * those exclusions, any positive distance counts: a synced paddle can reuse
 * a "General" reps-only custom exercise and still carry a route.
 */
export function cardioPredicateSql(entryAlias?: string): string {
  const c = (column: string) =>
    entryAlias ? `${entryAlias}.${column}` : column;
  return `(
        COALESCE(${c('modality')}, '') NOT IN ('weight_reps', 'weight_duration', 'weight_distance')
        AND LOWER(COALESCE(${c('category')}, '')) NOT IN (
          'strength', 'powerlifting', 'olympic weightlifting', 'strongman'
        )
        AND NOT ${mobilityPredicateSql(entryAlias)}
        AND LOWER(${c('exercise_name')}) !~* '\\m(strength|crunch|sit-?up|plank)\\M'
        AND (
          COALESCE(${c('modality')}, '') IN ('duration', 'duration_distance')
          OR LOWER(COALESCE(${c('category')}, '')) IN ('cardio', 'running', 'cycling', 'walking', 'swimming', 'endurance', 'garmin')
          OR LOWER(${c('exercise_name')}) ~* '\\m(run(ning|s)?|walk(ing|s)?|cycl(e|ing)|bike|biking|swim(ming)?|hik(e|ing)|treadmill|elliptical|rower|rowing|cardio|stairs?)\\M'
          OR COALESCE(${c('distance')}, 0) > 0
        )
      )`;
}

/**
 * True for an exercise entry that is a workout. A device's daily
 * "Active Calories" summary is stored as an exercise entry (see
 * exercise.getOrCreateActiveCaloriesExercise) but is not a workout, so workout
 * counts leave it out. `IS DISTINCT FROM` keeps rows with a null name counted,
 * as the Reports workout heatmap (exerciseEntry.getWorkoutDayCounts) does.
 */
export function workoutEntryPredicateSql(entryAlias?: string): string {
  const column = entryAlias ? `${entryAlias}.exercise_name` : 'exercise_name';
  return `${column} IS DISTINCT FROM 'Active Calories'`;
}

/**
 * SQL mirror of `isCalorieLinkWorkoutSource` in @workspace/shared: true for an
 * entry logged in SparkyFitness or Hevy, the logged side of a calorie link.
 * Anything else was synced from a watch or provider.
 */
export function loggedSideSql(entryAlias: string): string {
  return `${normalizedSourceSql(entryAlias)} IN ('', 'manual', 'sparky', 'hevy')`;
}

/**
 * The entry's source lowercased with surrounding whitespace removed, tabs and
 * newlines included like `String.prototype.trim` (plain TRIM only removes
 * spaces).
 */
function normalizedSourceSql(entryAlias: string): string {
  return `LOWER(REGEXP_REPLACE(COALESCE(${entryAlias}.source, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'))`;
}

/**
 * Sources the app writes besides the logged side of a calorie link: a workout
 * started from a stored preset, and an exercise of a workout plan
 * (WORKOUT_PLAN_ENTRY_SOURCE). Lower case, as compared.
 */
const APP_EXERCISE_SOURCES = ['workout preset', 'workout plan'];

/**
 * True for an entry logged in the app rather than recorded by a device: the
 * logged side of a calorie link (`isCalorieLinkWorkoutSource`) or one of
 * APP_EXERCISE_SOURCES. Only device recordings are held to
 * MIN_SYNCED_SESSION_MINUTES. For calorie links see `linkRoleLoggedSql`.
 */
function appLoggedSql(entryAlias: string): string {
  const list = APP_EXERCISE_SOURCES.map((source) => `'${source}'`).join(', ');
  return `(${loggedSideSql(entryAlias)} OR ${normalizedSourceSql(entryAlias)} IN (${list}))`;
}

/**
 * The side of a calorie link an entry is on: an entry holding its own link
 * keeps the role the link service gave it (`loggedSideSql`; it can take a
 * preset or plan entry with a source_id as the synced side), any other entry
 * is logged when `appLoggedSql` says so.
 */
function linkRoleLoggedSql(entryAlias: string): string {
  return `(CASE WHEN ${entryAlias}.calorie_link_id IS NOT NULL
            THEN ${linkSideLoggedSql(entryAlias)}
            ELSE ${appLoggedSql(entryAlias)} END)`;
}

/**
 * The logged (manual) side of a link: a link between two synced workouts
 * stores it in `calorie_link_role` (`primary` is the logged side, as shared
 * `calorieLinkSideOf` reads it), any other link reads it from the source.
 */
function linkSideLoggedSql(entryAlias: string): string {
  return `(CASE ${entryAlias}.calorie_link_role
            WHEN 'primary' THEN TRUE
            WHEN 'secondary' THEN FALSE
            ELSE ${loggedSideSql(entryAlias)} END)`;
}

/** `linkRoleLoggedSql` for an entry already read from the database. */
export function isLinkLoggedEntry(
  source: string | null | undefined,
  hasOwnLink: boolean,
  linkRole?: string | null
): boolean {
  if (hasOwnLink && linkRole === 'primary') return true;
  if (hasOwnLink && linkRole === 'secondary') return false;
  return hasOwnLink
    ? isCalorieLinkWorkoutSource(source)
    : isCalorieLinkWorkoutSource(source) ||
        APP_EXERCISE_SOURCES.includes((source ?? '').trim().toLowerCase());
}

/** Shortest device-recorded session that counts as a workout, in minutes. */
export const MIN_SYNCED_SESSION_MINUTES = 5;

/**
 * The calorie link an exercise entry belongs to: its own, or for an exercise
 * added to a linked session after the link was made (it has none), the link
 * of that session's other entries the same day. Null when there is none.
 */
export function effectiveLinkSql(entryAlias: string): string {
  const e = entryAlias;
  return `COALESCE(${e}.calorie_link_id, (
            SELECT sibling.calorie_link_id
            FROM public.exercise_entries sibling
            WHERE sibling.exercise_preset_entry_id = ${e}.exercise_preset_entry_id
              AND sibling.user_id = ${e}.user_id
              AND sibling.entry_date = ${e}.entry_date
              AND sibling.calorie_link_id IS NOT NULL
            ORDER BY sibling.calorie_link_id
            LIMIT 1))`;
}

/**
 * True for a strength exercise logged in the app. Timed and distance work is
 * left out: two runs on one day are two workouts. `weight_reps` is also the
 * default for a custom exercise nobody classified (a run that `log_exercise`
 * created, say), so it needs a strength category or a set with reps or weight.
 */
function looseStrengthSql(entryAlias: string): string {
  const e = entryAlias;
  return `(${appLoggedSql(e)} AND (
            ${e}.modality IN
              ('reps_only', 'bodyweight_reps', 'weight_duration', 'weight_distance')
            OR (${e}.modality = 'weight_reps' AND (
              LOWER(COALESCE(${e}.category, '')) IN (
                'strength', 'powerlifting', 'olympic weightlifting', 'strongman'
              )
              OR EXISTS (
                SELECT 1 FROM public.exercise_entry_sets loose
                WHERE loose.exercise_entry_id = ${e}.id
                  AND (loose.reps > 0 OR loose.weight > 0))))))`;
}

/**
 * The workout session an exercise entry belongs to, unique per day (#4062).
 * Entries the user linked to a synced workout (`effectiveLinkSql`, both
 * sides) are one session; otherwise the exercises of one logged or synced
 * session (`exercise_preset_entry_id`); otherwise the strength exercises
 * logged one by one in the app that day (`looseStrengthSql`), which are one
 * trip to the gym and not a workout each; otherwise the entry alone.
 */
export function workoutSessionKeySql(entryAlias: string): string {
  const e = entryAlias;
  return `(${e}.entry_date::text || '|' || COALESCE(
            'l' || ${effectiveLinkSql(e)}::text,
            'p' || ${e}.exercise_preset_entry_id::text,
            CASE WHEN ${looseStrengthSql(e)} THEN 'strength' END,
            'e' || ${e}.id::text))`;
}

/**
 * `HAVING` condition for a group of one session's entries: it is a workout
 * unless every entry was recorded by a device and together they last under
 * MIN_SYNCED_SESSION_MINUTES, like the 2-minute walks a phone records around a
 * run. A session with an entry of no recorded length (null or 0, as some
 * providers send) still counts, since its length is unknown.
 */
export function countedSessionHavingSql(entryAlias: string): string {
  return `(BOOL_OR(${appLoggedSql(entryAlias)})
          OR BOOL_OR(COALESCE(${entryAlias}.duration_minutes, 0) = 0)
          OR SUM(${entryAlias}.duration_minutes) >= ${MIN_SYNCED_SESSION_MINUTES})`;
}

/**
 * The groups of details an entry supplies to its linked workout
 * (`link_supplies`, shared `linkedWorkout.ts`). An entry with none stored takes
 * the default for its side: exercises from the logged side, the rest from the
 * synced one.
 */
function linkSuppliesSql(entryAlias: string): string {
  return `COALESCE(${entryAlias}.link_supplies,
            CASE WHEN ${linkRoleLoggedSql(entryAlias)}
              THEN ARRAY['exercises']::text[]
              ELSE ARRAY['route', 'heart_rate']::text[] END)`;
}

/** An entry's minutes: its own, or the time of its sets when it has none. */
export function entryDurationSql(entryAlias: string): string {
  const e = entryAlias;
  return `COALESCE(
            NULLIF(${e}.duration_minutes, 0),
            (SELECT SUM(COALESCE(timed.duration, 0)) / 60.0
               FROM public.exercise_entry_sets timed
              WHERE timed.exercise_entry_id = ${e}.id),
            0)`;
}

/**
 * True for a linked entry whose `column` (distance, duration or steps) is
 * already counted by the side of its link that supplies that group (heart rate,
 * or route, distance and
 * time) (its own link or its session's, `effectiveLinkSql`), so sums that add
 * both sides would count it twice. Only a supplying side with a positive value
 * for that column replaces it. `partnerSql` narrows which supplying entry
 * counts, e.g. to one on the same shoe.
 */
export function coveredByLinkedSyncSql(
  entryAlias: string,
  column:
    | 'distance'
    | 'duration_minutes'
    | 'steps'
    | 'elevation_gain_meters'
    | 'avg_heart_rate'
    | 'water_estimated',
  partnerSql?: (partnerAlias: string) => string,
  // What the supplying entry has for the column, when the caller counts more
  // than the stored value (a duration taken from set timing).
  partnerValueSql: (partnerAlias: string) => string = (partner) =>
    `${partner}.${column}`
): string {
  const e = entryAlias;
  const group = column === 'avg_heart_rate' ? 'heart_rate' : 'route';
  return `(NOT ('${group}' = ANY(${linkSuppliesSql(e)})) AND EXISTS (
            SELECT 1 FROM public.exercise_entries linked
            WHERE linked.user_id = ${e}.user_id
              AND linked.calorie_link_id = ${effectiveLinkSql(e)}
              AND linked.entry_date = ${e}.entry_date
              AND ${partnerValueSql('linked')} > 0
              ${partnerSql ? `AND ${partnerSql('linked')}` : ''}
              AND '${group}' = ANY(${linkSuppliesSql('linked')})))`;
}

/**
 * True for a linked entry whose sets must not be counted: the other side
 * supplies the exercises and has sets, so counting both would double them.
 */
export function supersededSetsSql(entryAlias: string): string {
  const e = entryAlias;
  return `(NOT ('exercises' = ANY(${linkSuppliesSql(e)})) AND EXISTS (
            SELECT 1 FROM public.exercise_entries linked
            JOIN public.exercise_entry_sets linked_set
              ON linked_set.exercise_entry_id = linked.id
            WHERE linked.user_id = ${e}.user_id
              AND linked.calorie_link_id = ${effectiveLinkSql(e)}
              AND linked.entry_date = ${e}.entry_date
              AND 'exercises' = ANY(${linkSuppliesSql('linked')})
              AND (linked_set.reps > 0 OR linked_set.weight > 0
                OR linked_set.duration > 0)))`;
}

/**
 * True for a linked entry that is the other copy of the workout shown: the
 * other side supplies the exercises. For counting rows rather than sessions.
 */
export function linkedCopySql(entryAlias: string): string {
  const e = entryAlias;
  return `(NOT ('exercises' = ANY(${linkSuppliesSql(e)})) AND EXISTS (
            SELECT 1 FROM public.exercise_entries linked
            WHERE linked.user_id = ${e}.user_id
              AND linked.calorie_link_id = ${effectiveLinkSql(e)}
              AND linked.entry_date = ${e}.entry_date
              AND 'exercises' = ANY(${linkSuppliesSql('linked')})))`;
}

/**
 * Subquery listing the counted workout sessions of the entries `whereSql`
 * selects (alias `e`), one row per session with its `entry_date`. Active
 * Calories rows are left out before grouping.
 */
export function countedSessionsSql(whereSql: string): string {
  return `SELECT MIN(e.entry_date) AS entry_date
          FROM public.exercise_entries e
          WHERE ${whereSql} AND ${workoutEntryPredicateSql('e')}
          GROUP BY ${workoutSessionKeySql('e')}
          HAVING ${countedSessionHavingSql('e')}`;
}
