import { tool } from 'ai';
import { z } from 'zod';
import {
  RIR_MAX,
  addDays,
  EXERCISE_ENTRY_MAX_SETS,
  entryOneRepMaxKg,
  isPlannedEntryRow,
  isWarmupSetType,
  RIR_MIN,
  DEFAULT_AMRAP_BONUS_MULTIPLIER,
  defaultDeloadPercentFor,
  doubleProgressionBottom,
  doubleProgressionRangeProblem,
  DOUBLE_PROGRESSION_RANGE_MESSAGES,
  DEFAULT_DOUBLE_PROGRESSION_REP_STEP,
  decideAdaptiveAdjustment,
  adaptiveAdjustmentForMode,
  gymMachineTitle,
  CANONICAL_EQUIPMENT,
  CANONICAL_MUSCLES,
  isBodyweightModality,
  isCanonicalEquipment,
  isCanonicalMuscle,
  resolveCanonicalOrCustomEquipment,
  resolveCanonicalOrCustomMuscle,
  shouldSuggestVariation,
  todayInZone,
  volumeMultiplier,
  type AdaptiveReason,
  type ExerciseAlternativeReason,
  type WorkoutFeedbackDifficulty,
  type ExerciseAlternativesResponse,
  type WorkoutCoachingSignalsResponse,
  type WorkoutSessionFeedbackResponse,
  type ExerciseModality,
  type WodScoreDetailData,
} from '@workspace/shared';
import { log } from '../../config/logging.js';
import exerciseService from '../../services/exerciseService.js';
import workoutPresetService from '../../services/workoutPresetService.js';
import { getExerciseAlternatives } from '../../services/exerciseAlternativesService.js';
import {
  WorkoutEntryNotInSessionError,
  WorkoutSessionNotFoundError,
  setWorkoutFeedbackForEntry,
  getWorkoutCoachingSettings,
} from '../../services/workoutCoachingService.js';
import { getWorkoutCoachingSignals } from '../../services/adaptiveWorkoutService.js';
import exerciseDb from '../../models/exercise.js';
import externalProviderRepository from '../../models/externalProviderRepository.js';
import exerciseEntryDb from '../../models/exerciseEntry.js';
import workoutPresetRepository from '../../models/workoutPresetRepository.js';
import {
  ACTIVE_CALORIES,
  fillEmptyEntryMusclesForUser,
  findOwnExercisesNamed,
  hasAssistedPlannedSets,
  mergeExercises,
  MergeExercisesError,
} from '../../models/exerciseMerge.js';
import { ERRORS, formatZodError, toolError } from './errors.js';
import { findExerciseByExactName } from './exerciseLookup.js';
import {
  compactRecord,
  dayString,
  formatConfirmation,
  formatJsonResult,
  formatList,
} from './formatting.js';
import { getResolvedExerciseCaloriesRange } from '../../services/exerciseCalorieRangeService.js';
import {
  normalizePagination,
  buildPaginatedResult,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  type PaginatedResult,
} from './pagination.js';
import {
  manageExerciseSchema,
  manageExerciseInput,
  type ManageExerciseInput,
  type PresetExerciseInput,
  type WodScoreInput,
  wodScoreInputSchema,
  presetExerciseArraySchema,
  presetExerciseSchema,
  presetSetSchema,
  workoutExerciseSchema,
  workoutExercisesSchema,
  workoutSetSchema,
  dropNotSetFields,
  type WorkoutExerciseInput,
} from './schemas/exercise.js';
import {
  MAX_TOOL_DATE_RANGE_DAYS,
  flagSchema,
  optionalDateSchema,
  toolDateRangeError,
} from './schemas/common.js';
import { normalizeActionArgs, normalizeDayKeywords } from './dates.js';
import { actorUserIdFor } from '../../db/poolManager.js';
import { ValidationError } from '../../utils/errors.js';

// Unrecognized root-level keys that are safe to drop in the small-model
// salvage: non-data-bearing flags/dates published on the shared flat input
// schema for OTHER actions (confirmed → update/delete_workout_preset,
// start_date/end_date → get_exercise_progress). Anything else — especially
// data-bearing keys like `sets` — must fail validation rather than be
// silently discarded (see #3341 review).
const SAFE_DISCARD_KEYS = new Set([
  'confirmed',
  'start_date',
  'end_date',
  'create_if_missing',
]);

// Per-action extra drops: entry_id is meaningless for preset creation, so a
// model echoing it from a diary-update action must not reject the create.
// Scoped to create_workout_preset ON PURPOSE: dropping entry_id globally
// would let log_exercise create a NEW entry when the model meant to update
// an existing one (maintainer review on #3341).
const PER_ACTION_DISCARD_KEYS: Record<string, Set<string>> = {
  create_workout_preset: new Set(['entry_id']),
};

const VALID_ACTIONS = [
  'search_exercises',
  'create_exercise',
  'update_exercise',
  'merge_exercises',
  'duplicate_exercise',
  'log_exercise',
  'list_exercise_diary',
  'get_workout_presets',
  'get_workout_preset',
  'log_workout_preset',
  'log_workout',
  'update_exercise_entry',
  'delete_exercise_entry',
  'get_exercise_details',
  'create_workout_preset',
  'update_workout_preset',
  'delete_workout_preset',
  'get_exercise_progress',
  'suggest_alternatives',
  'rate_workout',
  'get_workout_coaching',
  'search_free_exercise_db',
  'import_free_exercise_db',
];

type WorkoutPresetSetRow = {
  reps?: number | null;
  weight?: number | null;
  duration?: number | null;
  distance?: number | null;
  rest_time?: number | null;
  notes?: string | null;
  set_type?: string | null;
};

type WorkoutPresetExerciseRow = {
  exercise_name?: string;
  exercise_id?: string;
  superset_group?: number | null;
  progression_mode?: PresetProgressionSettings['progression_mode'];
  rep_goal?: number | null;
  increment_type?: PresetProgressionSettings['increment_type'];
  increment_value?: number | null;
  equipment_brand?: string | null;
  ramp_increment?: number | null;
  failures_allowed?: number | null;
  deload_percent?: number | null;
  amrap_bonus_reps?: number | null;
  amrap_bonus_multiplier?: number | null;
  rep_range_min?: number | null;
  rep_step?: number | null;
  machine?: {
    name: string;
    label: string | null;
    notes: string | null;
  } | null;
  sets?: WorkoutPresetSetRow[] | null;
};

// Only an effective configuration is shown: without a rep goal (and outside
// fixed mode) the engine never fires, so the stored defaults would be noise.
function formatPresetProgression(ex: WorkoutPresetExerciseRow): string | null {
  const mode = ex.progression_mode ?? 'rep_goal';
  if (
    mode === 'manual' ||
    (!isSet(ex.rep_goal) && mode !== 'fixed' && mode !== 'double_progression')
  ) {
    return null;
  }
  const parts = [`progression_mode ${mode}`];
  if (isSet(ex.rep_goal)) parts.push(`rep_goal ${ex.rep_goal}`);
  if (mode === 'double_progression') {
    parts.push(
      `rep_range_min ${doubleProgressionBottom(ex.rep_goal, ex.rep_range_min)}`,
      `rep_step ${ex.rep_step ?? DEFAULT_DOUBLE_PROGRESSION_REP_STEP}`
    );
  }
  if (isSet(ex.increment_value)) {
    // Double progression always raises the weight, whatever type is stored.
    const incrementType =
      mode === 'double_progression'
        ? 'weight'
        : (ex.increment_type ?? 'weight');
    const unit =
      incrementType === 'reps' || mode === 'step_load' ? ' reps' : 'kg';
    parts.push(
      `increment_type ${incrementType}`,
      `increment_value ${ex.increment_value}${unit}`
    );
  }
  if (isSet(ex.failures_allowed)) {
    parts.push(
      `failures_allowed ${ex.failures_allowed}`,
      `deload_percent ${ex.deload_percent ?? defaultDeloadPercentFor(mode)}`
    );
  }
  if (isSet(ex.amrap_bonus_reps)) {
    parts.push(
      `amrap_bonus_reps ${ex.amrap_bonus_reps}`,
      `amrap_bonus_multiplier ${ex.amrap_bonus_multiplier ?? DEFAULT_AMRAP_BONUS_MULTIPLIER}`
    );
  }
  return parts.join(', ');
}

function formatSeconds(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  return `${mins}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

// Mobile builds before the shared schema wrote `format` and no score_type.
type WodScoreDetail = Partial<WodScoreDetailData> & { format?: string };

// Minimal preset shape log_workout_preset needs to stamp a WOD score.
interface PresetFormatRow {
  id: number;
  workout_format?: string | null;
  time_cap_seconds?: number | null;
}

function findWodScore(
  details: { detail_type?: string; detail_data?: unknown }[] | undefined
): WodScoreDetail | undefined {
  const data = details?.find((d) => d.detail_type === 'wod_score')?.detail_data;
  return data && typeof data === 'object'
    ? (data as WodScoreDetail)
    : undefined;
}

function formatWodScore(detail: WodScoreDetail): string {
  const workoutFormat = detail.workout_format ?? detail.format;
  const formatName = workoutFormat
    ? String(workoutFormat).toUpperCase()
    : 'WOD';
  // Infer the score shape for details that carry no score_type.
  const scoreType =
    detail.score_type ??
    (workoutFormat === 'for_time' && isSet(detail.elapsed_seconds)
      ? 'time'
      : workoutFormat === 'amrap' || isSet(detail.rounds_completed)
        ? 'rounds_reps'
        : undefined);
  const capStr = detail.time_cap_seconds
    ? ` ${formatSeconds(detail.time_cap_seconds)} cap`
    : '';
  let scoreStr = '';
  if (scoreType === 'rounds_reps') {
    const r = detail.rounds_completed ?? 0;
    const reps = detail.reps_completed ?? 0;
    scoreStr = `${r} round${r === 1 ? '' : 's'} + ${reps} rep${reps === 1 ? '' : 's'}`;
  } else if (scoreType === 'time' && isSet(detail.elapsed_seconds)) {
    scoreStr = formatSeconds(detail.elapsed_seconds);
  } else if (scoreType === 'total_reps' && isSet(detail.reps_completed)) {
    scoreStr = `${detail.reps_completed} total reps`;
  } else if (scoreType === 'completion') {
    scoreStr = 'Completed';
  } else if (scoreType) {
    scoreStr = String(scoreType);
  }
  const statusStr = detail.status
    ? ` (${detail.status === 'rx' ? 'Rx' : 'Scaled'})`
    : '';
  const notesStr = detail.scaling_notes ? ` — ${detail.scaling_notes}` : '';
  return `${formatName}${capStr} — ${scoreStr}${statusStr}${notesStr}`;
}

// Optional inputs and nullable DB columns are treated alike: absent.
function isSet<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

// Text columns may hold JSON arrays, comma-separated values, or plain strings.
// The library fields duplicate_exercise copies. Array columns may come back
// as JSON strings, so they are read through safeParseJson.
interface ExerciseCopySource {
  name: string;
  category?: string | null;
  modality?: ExerciseModality | null;
  /** Health activity type override (#1750); a copy keeps it. */
  health_activity_type?: string | null;
  calories_per_hour?: number | null;
  description?: string | null;
  level?: string | null;
  force?: string | null;
  mechanic?: string | null;
  equipment?: unknown;
  primary_muscles?: unknown;
  secondary_muscles?: unknown;
  instructions?: unknown;
  images?: unknown;
}

function safeParseJson(value: unknown): string[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      // A stored "null" or a bare JSON string is not a list.
      if (Array.isArray(parsed)) return parsed;
      return typeof parsed === 'string' && parsed ? [parsed] : [];
    } catch {
      /* not JSON */
    }
    if (value.includes(',')) {
      return value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    return value ? [value] : [];
  }
  return [];
}

interface ExerciseSetInput {
  reps?: number;
  weight?: number;
  duration?: number;
  distance?: number;
  rest_time?: number;
  set_type?: string;
  rpe?: number;
  rir?: number;
  notes?: string;
  side?: 'left' | 'right' | null;
}

// The set rows the exercise-entry repository expects: 1-based set_number plus
// explicit nulls for absent fields (mirrors MCP's per-set INSERT defaults).
// JSON-string sets skip the schema, so a blank value can still arrive here.
const setValue = <T>(value: T | null | undefined) =>
  typeof value === 'string' && value.trim() === '' ? null : (value ?? null);

function toRepoSets(sets: ExerciseSetInput[]) {
  return sets.map((s, i) => ({
    set_number: i + 1,
    set_type: setValue(s.set_type) || 'Working Set',
    reps: setValue(s.reps),
    weight: setValue(s.weight),
    // Sets may arrive as a JSON string that bypasses schema validation, so
    // round here to keep the integer-seconds duration column safe.
    duration: typeof s.duration === 'number' ? Math.round(s.duration) : null,
    distance: setValue(s.distance),
    rest_time: setValue(s.rest_time),
    rpe: setValue(s.rpe),
    // JSON-string sets skip the schema, so clamp to the column's range here.
    rir:
      typeof s.rir === 'number'
        ? Math.min(RIR_MAX, Math.max(RIR_MIN, s.rir))
        : null,
    notes: setValue(s.notes),
  }));
}

// Progression and ramp settings exist only on preset exercises.
function hasPresetItemFields(value: unknown): boolean {
  let exercises = value;
  if (typeof value === 'string') {
    try {
      exercises = JSON.parse(value);
    } catch {
      return false;
    }
  }
  return (
    Array.isArray(exercises) &&
    exercises.some(
      (item) =>
        !!item &&
        typeof item === 'object' &&
        (PRESET_PROGRESSION_KEYS as readonly string[]).some(
          // null counts as absent, as on the array path, where null values
          // are dropped before the tool runs.
          (key) =>
            (item as Record<string, unknown>)[key] !== undefined &&
            (item as Record<string, unknown>)[key] !== null
        )
    )
  );
}

// Close matches for a name with no exact match: the substring search first,
// then its longest word, so "Row (Plate Loaded One Hand)" still finds "Row".
type ExerciseSearch = (term: string) => Promise<ExerciseSearchRow[]>;

// The library search for one call, cached by term: a workout that repeats an
// unresolved name doesn't run the same searches again for each item.
function cachedExerciseSearch(userId: string): ExerciseSearch {
  const cache = new Map<string, Promise<ExerciseSearchRow[]>>();
  return (term) => {
    let rows = cache.get(term);
    if (!rows) {
      rows = exerciseService.searchExercises(
        userId,
        term,
        userId,
        undefined,
        undefined
      ) as Promise<ExerciseSearchRow[]>;
      cache.set(term, rows);
    }
    return rows;
  };
}

async function closeExerciseMatches(
  name: string,
  search: ExerciseSearch
): Promise<Array<{ id: string; name: string }>> {
  const rows = await search(name);
  if (rows.length > 0) return rows.slice(0, 5);
  // No row has every word: search up to six of the longest words one by one and rank
  // by how many of them a row matches ("Row" for "Row (Plate Loaded)").
  const words = [
    ...new Set(
      name
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length >= 3)
    ),
  ]
    .sort((a, b) => b.length - a.length)
    .slice(0, 6)
    // A single word was already searched as the full name.
    .filter((word) => word !== name.toLowerCase());
  const hits = new Map<
    string,
    { row: { id: string; name: string }; n: number }
  >();
  for (const word of words) {
    for (const row of await search(word)) {
      const hit = hits.get(row.id);
      if (hit) hit.n += 1;
      else hits.set(row.id, { row, n: 1 });
    }
  }
  return [...hits.values()]
    .sort((x, y) => y.n - x.n)
    .slice(0, 5)
    .map((hit) => hit.row);
}

const nameWords = (s: string) =>
  s
    .normalize('NFC')
    .toLowerCase()
    // "Farmer's Walk" and "Farmers Walk" share a key.
    .replace(/['\u2019]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

// English plural to singular, enough for exercise names: "Squats" -> "squat",
// "Pull Ups" -> "pull up", "Lunges" -> "lunge", "Squeezes" -> "squeeze",
// "Crunches" -> "crunch", "Presses" -> "press", "Flies" -> "fly". Words of
// two letters and "-ss"/"-us"/"-is" endings ("Press") stay as they are.
function singularWord(word: string): string {
  if (word.length <= 2 || /(ss|us|is)$/.test(word)) return word;
  if (/(sses|ches|shes|xes)$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`; // "Flies" -> "fly"
  if (/[^aeiou]yes$/.test(word)) return word.slice(0, -2); // "Flyes" -> "fly"
  return word.endsWith('s') ? word.slice(0, -1) : word;
}

// Name key that ignores case, punctuation and plurals: "Squats" and "Squat"
// share one, "Bench Press (Barbell)" and "Bench Press" don't.
const nameKey = (s: string) => nameWords(s).map(singularWord).join(' ');

type ExerciseSearchRow = {
  id: string;
  name: string;
  user_id?: string | null;
  shared_with_public?: boolean;
};

// Name match: the user's own exercise first, then a System or public one, then
// anything else visible (family-shared). An exact (case-insensitive) name wins;
// otherwise a name that differs only by plural or punctuation ("Squats" for
// "Squat"), so create_if_missing doesn't add a copy of a library exercise.
async function findOwnFirstExactMatch(
  userId: string,
  name: string,
  search: ExerciseSearch
) {
  const pick = (rows: ExerciseSearchRow[]) =>
    rows.find((row) => row.user_id === userId) ??
    rows.find(
      (row) =>
        row.user_id === null ||
        row.user_id === undefined ||
        row.shared_with_public
    ) ??
    rows[0];
  const rows = await search(name);
  const exact = rows.filter(
    (row) => String(row.name).toLowerCase() === name.toLowerCase()
  );
  if (exact.length > 0) return pick(exact);
  const key = nameKey(name);
  if (!key) return undefined;
  const matching = (list: ExerciseSearchRow[]) =>
    list.filter((row) => nameKey(String(row.name)) === key);
  const found = matching(rows);
  if (found.some((row) => row.user_id === userId)) return pick(found);
  // The substring search misses plurals: "Squats" doesn't contain "Squat".
  // Search the singular key, its longest word ("Deadlifts (Barbell)" ->
  // "deadlift") and the -ies form of any -y word ("Dumbbell Fly" ->
  // "flies"), then pick across all of them so the user's own row still wins
  // (for "Chest Fly", a System "Chest Flys" must not beat an own "Chest
  // Flies" that only the "flies" search finds).
  const words = key.split(' ');
  const [longest] = [...words].sort((x, y) => y.length - x.length);
  // Only the two longest -y words: a long name must not turn one item into
  // dozens of library searches.
  const yWords = words
    .filter((w) => w.endsWith('y'))
    .sort((x, y) => y.length - x.length)
    .slice(0, 2);
  const terms = new Set([
    key,
    longest,
    ...yWords.map((w) => `${w.slice(0, -1)}ies`),
  ]);
  terms.delete(name.toLowerCase());
  for (const term of terms) found.push(...matching(await search(term)));
  return pick(found);
}

// A model often echoes a shorter label ("Bench Press" for "Bench Press
// (Barbell)"); a name unrelated to the ID's exercise, or one that adds a
// variant ("Incline Bench Press" for "Bench Press"), is a mistake.
function namesOverlap(stored: string, given: string): boolean {
  const a = stored.normalize('NFC').toLowerCase();
  const b = given.normalize('NFC').toLowerCase();
  if (a === b) return true;
  // A fragment this short would match almost anything.
  if (Math.min(a.length, b.length) < 3) return false;
  // Otherwise every word of the given name has to be a whole word of the
  // stored one, in any order: "Barbell Bench Press" fits "Bench Press
  // (Barbell)", "Press" doesn't fit "Compression Drill".
  // Plurals don't count: "Squats" fits "Squat".
  const words = (s: string) => nameWords(s).map(singularWord);
  const givenWords = words(b);
  // Each stored word can be used once ("Cable Row" doesn't fit "Row Row").
  const left = words(a);
  return (
    givenWords.length > 0 &&
    givenWords.every((word) => {
      const i = left.indexOf(word);
      if (i < 0) return false;
      left.splice(i, 1);
      return true;
    })
  );
}

/**
 * Resolves every exercise of a log_workout call before anything is written.
 * Returns the exercise ID per item, in input order (undefined for a name
 * still to be created), and the names to create, or an error text when any
 * item cannot be resolved. Writes nothing.
 */
async function resolveWorkoutExercises(
  userId: string,
  exercises: WorkoutExerciseInput[],
  createIfMissing: boolean
): Promise<
  | {
      ids: Array<string | undefined>;
      toCreate: Array<{ key: string; name: string }>;
    }
  | string
> {
  const ids: Array<string | undefined> = [];
  const toCreate = new Map<string, string>(); // nameKey -> name
  const search = cachedExerciseSearch(userId);
  const problems: string[] = [];
  // create_if_missing only helps a name with no match, never an ID problem.
  let nameMiss = false;
  for (const [i, exercise] of exercises.entries()) {
    const label = `${i + 1}.`;
    if (exercise.exercise_id) {
      const row = await exerciseDb.getExerciseById(
        exercise.exercise_id,
        userId
      );
      const givenName = exercise.exercise_name?.trim();
      if (!row) {
        problems.push(
          `${label} No exercise has exercise_id ${exercise.exercise_id}.`
        );
      } else if (givenName && !namesOverlap(String(row.name), givenName)) {
        problems.push(
          `${label} exercise_id ${exercise.exercise_id} is ${JSON.stringify(row.name)}, not ${JSON.stringify(givenName)}.`
        );
      }
      ids.push(exercise.exercise_id);
      continue;
    }
    const name = (exercise.exercise_name ?? '').trim();
    if (!nameKey(name)) {
      problems.push(
        `${label} ${JSON.stringify(name)} is not an exercise name.`
      );
      ids.push(undefined);
      continue;
    }
    const found = await findOwnFirstExactMatch(userId, name, search);
    if (found) {
      ids.push(found.id);
      continue;
    }
    ids.push(undefined);
    if (createIfMissing) {
      // The first spelling of a name is the one created.
      if (!toCreate.has(nameKey(name))) {
        toCreate.set(nameKey(name), name.replace(/\s+/g, ' '));
      }
      continue;
    }
    nameMiss = true;
    const matches = await closeExerciseMatches(name, search);
    problems.push(
      matches.length > 0
        ? `${label} No exercise matches ${JSON.stringify(name)}. Close matches:\n${matches
            .map((m) => `   - ${JSON.stringify(m.name)}, exercise_id: ${m.id}`)
            .join('\n')}`
        : `${label} No exercise is named ${JSON.stringify(name)}, and none is close.`
    );
  }
  if (problems.length > 0) {
    return toolError(
      'NOT_FOUND',
      `Nothing was logged.\n${problems.join('\n')}`,
      !nameMiss
        ? 'Fix each listed item: use a valid exercise_id from search_exercises, or give the exercise_name instead, then retry.'
        : actorUserIdFor(userId) === userId
          ? 'Ask the user which exercise they mean, then retry with its exercise_id, or set create_if_missing=true to create the missing names as custom exercises.'
          : 'Ask the user which exercise they mean, then retry with its exercise_id. create_if_missing is not available when logging for a family member.'
    );
  }
  return {
    ids,
    toCreate: [...toCreate].map(([key, name]) => ({ key, name })),
  };
}

// Creates the custom exercises a log_workout call needs.
async function createMissingExercises(
  userId: string,
  toCreate: Array<{ key: string; name: string }>,
  created: Array<{ id: string; name: string; key: string }>
): Promise<void> {
  for (const { key, name } of toCreate) {
    const row = await exerciseService.createExercise(userId, {
      name,
      category: 'custom',
      calories_per_hour: 300,
      is_custom: true,
      shared_with_public: false,
      source: 'manual',
    });
    created.push({ id: row.id, name, key });
  }
}

// Takes back exercises a failed log_workout call created. One that something
// already points at (a session whose commit we could not confirm, or a
// parallel call) is kept rather than detached from its entries.
async function removeCreatedExercises(
  userId: string,
  created: Array<{ id: string }>
): Promise<void> {
  for (const { id } of created) {
    try {
      const impact = await exerciseDb.getExerciseDeletionImpact(id, userId);
      if (impact.totalReferences > 0) continue;
      await exerciseService.deleteExercise(userId, id);
    } catch (error) {
      log(
        'warn',
        `[exerciseTools] Could not remove exercise ${id} after a failed log`,
        error
      );
    }
  }
}

interface LoggedWorkoutSession {
  id: string;
  name: string;
  exercises: Array<{
    id: string;
    exercise_id: string | null;
    exercise_snapshot?: { name?: string | null } | null;
    sets?: unknown[];
  }>;
}

function formatLoggedWorkout(
  session: LoggedWorkoutSession | null,
  entryDate: string,
  created: Array<{ id: string; name: string }>
): string {
  if (!session) {
    // Committed but not read back: say so, or a retry logs it twice.
    return formatConfirmation(
      `Workout logged for ${entryDate}, but it could not be read back. Check list_exercise_diary for ${entryDate} before logging it again.${formatCreatedExercises(created)}`
    );
  }
  // The session lists its entries by sort_order, which is the input order.
  const exercises = session.exercises;
  const lines = exercises.map((entry, i) => {
    const sets = entry.sets?.length ?? 0;
    // A line break in a stored name would push the IDs onto an unnumbered line.
    const name = String(entry.exercise_snapshot?.name ?? 'Exercise').replace(
      /\s*[\r\n]+\s*/g,
      ' '
    );
    return `${i + 1}. ${name} — ${sets} ${sets === 1 ? 'set' : 'sets'}, entry_id: ${entry.id}${entry.exercise_id ? `, exercise_id: ${entry.exercise_id}` : ''}`;
  });
  const text = formatConfirmation(
    `Logged workout ${JSON.stringify(session.name)} for ${entryDate} with ${exercises.length} ${exercises.length === 1 ? 'exercise' : 'exercises'}. session_id: ${session.id}\n${lines.join('\n')}`
  );
  return text + formatCreatedExercises(created);
}

function formatCreatedExercises(
  created: Array<{ id: string; name: string }>
): string {
  if (created.length === 0) return '';
  return `\nCreated as custom exercises: ${created
    .map((c) => `${JSON.stringify(c.name)} (exercise_id: ${c.id})`)
    .join(', ')}`;
}

const PRESET_PROGRESSION_KEYS = [
  'progression_mode',
  'rep_goal',
  'increment_type',
  'increment_value',
  'equipment_brand',
  'ramp_increment',
  'failures_allowed',
  'deload_percent',
  'amrap_bonus_reps',
  'amrap_bonus_multiplier',
  'rep_range_min',
  'rep_step',
] as const;

type PresetProgressionSettings = Pick<
  PresetExerciseInput,
  (typeof PRESET_PROGRESSION_KEYS)[number]
>;

// Maps create/update_workout_preset's exercise input into the shape
// workoutPresetRepository expects: sort_order from array position, sets run
// through toRepoSets (rpe is silently dropped — presets have no rpe column).
// `existing` (update only) is the preset's current exercise list: a
// progression or ramp field the model left out is carried over from the
// first not-yet-used existing exercise with the same exercise_id, so an edit
// that only touches sets doesn't reset them. An explicit null clears.
function toPresetExercises(
  exercises: PresetExerciseInput[],
  existing: readonly WorkoutPresetExerciseRow[] = []
) {
  const consumed = new Set<number>();
  return exercises.map((ex, i) => {
    const matchIndex = existing.findIndex(
      (candidate, j) =>
        !consumed.has(j) && candidate.exercise_id === ex.exercise_id
    );
    if (matchIndex >= 0) consumed.add(matchIndex);
    const matched = matchIndex >= 0 ? existing[matchIndex] : undefined;
    const settings: PresetProgressionSettings = {};
    for (const key of PRESET_PROGRESSION_KEYS) {
      const value = ex[key] !== undefined ? ex[key] : matched?.[key];
      if (value !== undefined) Object.assign(settings, { [key]: value });
    }
    // Double progression always ends in a weight increase, and the workout
    // reads its increment as kilograms. A rep increment kept from another
    // mode (or sent with one) is a count, not a weight: drop it so the
    // default weight step applies. A value the model sends in this call
    // without a type is meant for the new mode and kept as weight.
    if (
      settings.progression_mode === 'double_progression' &&
      settings.increment_type === 'reps'
    ) {
      const valueIsRepCount =
        ex.increment_value === undefined || ex.increment_type !== undefined;
      settings.increment_type = 'weight';
      if (valueIsRepCount) settings.increment_value = null;
    }
    return {
      exercise_id: ex.exercise_id,
      sort_order: i,
      superset_group: ex.superset_group ?? null,
      ...settings,
      // Zero means off; store null so it reads as "no ramp" everywhere.
      ramp_increment: settings.ramp_increment ? settings.ramp_increment : null,
      sets: ex.sets ? toRepoSets(ex.sets) : undefined,
    };
  });
}

// The preset API's double progression range rule, applied to the settings a
// preset will store (after merging what the model left out), so the AI tools
// can't save a range the editors and the preset API refuse.
function presetRangeError(
  exercises: readonly {
    progression_mode?: string | null;
    rep_goal?: number | null;
    rep_range_min?: number | null;
  }[]
): string | null {
  for (const [index, exercise] of exercises.entries()) {
    const problem = doubleProgressionRangeProblem(
      exercise.progression_mode,
      exercise.rep_goal,
      exercise.rep_range_min
    );
    if (problem) {
      return ERRORS.VALIDATION(
        `Exercise ${index + 1}: ${DOUBLE_PROGRESSION_RANGE_MESSAGES[problem]}`
      );
    }
  }
  return null;
}

// The log_workout fields presets have no column for. parsePresetExercises
// drops them from both encodings. Other unknown keys: an array has them
// stripped by keepPresetKeys, as the flat schema used to; a JSON string never
// went through the flat schema, so they still fail the strict preset schema.
const LOG_ONLY_ITEM_KEYS = [
  'notes',
  'duration_minutes',
  'calories_burned',
  'distance',
  'avg_heart_rate',
] as const;
const LOG_ONLY_SET_KEYS = ['rpe', 'rir'] as const;

// On log_workout items and sets, null and "" mean "not set" (see
// dropNotSetFields): the strict schema would reject a null note or an empty
// exercise_name next to an ID, and z.coerce turns a null or "" rir into 0.
const WORKOUT_ITEM_KEYS = new Set(Object.keys(workoutExerciseSchema.shape));
const WORKOUT_SET_KEYS = new Set(Object.keys(workoutSetSchema.shape));

function dropNullFields(items: unknown): unknown {
  if (!Array.isArray(items)) return items;
  // Only items carry sets; a set is filtered without looking inside it.
  return items.map((item) => {
    const copy = dropNotSetFields(item, WORKOUT_ITEM_KEYS) as Record<
      string,
      unknown
    >;
    if (copy && Array.isArray(copy.sets)) {
      copy.sets = copy.sets.map((set) =>
        dropNotSetFields(set, WORKOUT_SET_KEYS)
      );
    }
    return copy;
  });
}

function dropLogOnlyKeys(items: unknown[]): unknown[] {
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const copy: Record<string, unknown> = { ...item };
    for (const key of LOG_ONLY_ITEM_KEYS) delete copy[key];
    if (copy.exercise_id) delete copy.exercise_name;
    if (Array.isArray(copy.sets)) {
      copy.sets = copy.sets.map((set) => {
        if (!set || typeof set !== 'object' || Array.isArray(set)) return set;
        const setCopy: Record<string, unknown> = { ...set };
        for (const key of LOG_ONLY_SET_KEYS) delete setCopy[key];
        return setCopy;
      });
    }
    return copy;
  });
}

// The flat item and set objects keep unknown keys, so log_workout can reject
// a typo like "weigth" instead of losing the value. Preset arrays used to have
// them stripped there; keep doing that for them.
const PRESET_ITEM_KEYS = new Set(Object.keys(presetExerciseSchema.shape));
const PRESET_SET_KEYS = new Set(Object.keys(presetSetSchema.shape));

function keepPresetKeys(items: unknown[]): unknown[] {
  const pick = (value: unknown, keys: Set<string>) =>
    !value || typeof value !== 'object' || Array.isArray(value)
      ? value
      : Object.fromEntries(
          Object.entries(value).filter(([key]) => keys.has(key))
        );
  return items.map((item) => {
    const copy = pick(item, PRESET_ITEM_KEYS);
    if (
      copy &&
      typeof copy === 'object' &&
      Array.isArray((copy as { sets?: unknown }).sets)
    ) {
      const withSets = copy as { sets: unknown[] };
      withSets.sets = withSets.sets.map((set) => pick(set, PRESET_SET_KEYS));
    }
    return copy;
  });
}

function parseSetsInput(
  raw: unknown,
  options: { ignoreInvalidJson?: boolean } = {}
):
  | { ok: true; sets: ExerciseSetInput[] | undefined }
  | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, sets: undefined };
  }
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      if (options.ignoreInvalidJson) return { ok: true, sets: undefined };
      return {
        ok: false,
        error: ERRORS.VALIDATION('Invalid JSON format for sets'),
      };
    }
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      error: ERRORS.VALIDATION('sets must be a JSON array'),
    };
  }
  if (parsed.length > EXERCISE_ENTRY_MAX_SETS) {
    return {
      ok: false,
      error: ERRORS.VALIDATION(
        `sets must contain at most ${EXERCISE_ENTRY_MAX_SETS} items`
      ),
    };
  }
  if (
    parsed.some(
      (item) => !item || typeof item !== 'object' || Array.isArray(item)
    )
  ) {
    return {
      ok: false,
      error: ERRORS.VALIDATION('sets must be an array of objects'),
    };
  }
  return { ok: true, sets: parsed as ExerciseSetInput[] };
}

function parsePresetExercises(
  raw: unknown
):
  | { ok: true; exercises: PresetExerciseInput[] }
  | { ok: false; error: string } {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        ok: false,
        error: ERRORS.VALIDATION('Invalid JSON format for exercises'),
      };
    }
  }
  if (!Array.isArray(parsed)) {
    return {
      ok: false,
      error: ERRORS.VALIDATION('exercises must be a JSON array'),
    };
  }
  const result = presetExerciseArraySchema.safeParse(dropLogOnlyKeys(parsed));
  if (!result.success) {
    return { ok: false, error: formatZodError(result.error) };
  }
  return { ok: true, exercises: result.data };
}

// Trusted gate for update/delete. The tool description is not enough — without
// this, one call mutates. confirmed must be boolean true; otherwise return a
// prompt and do not call the service.
function presetMutationConfirmPrompt(
  confirmed: boolean | undefined,
  action: 'update' | 'delete',
  presetId: number
): string | null {
  if (confirmed === true) return null;
  if (action === 'delete') {
    return `Deleting workout preset ${presetId} is permanent. Confirm with the user first. If they agree, call delete_workout_preset again with preset_id=${presetId} and confirmed=true. Nothing was deleted.`;
  }
  return `Updating workout preset ${presetId} can overwrite its exercise list. Confirm with the user first. If they agree, call update_workout_preset again with the same fields and confirmed=true. Nothing was changed.`;
}

// MCP's date-range defaults: a single `date` overrides start/end; otherwise
// the range defaults to today (user timezone) / the start date.
function exerciseDateRange(
  query: {
    date?: string;
    start_date?: string;
    end_date?: string;
  },
  tz: string
): { startDate: string; endDate: string; error?: string } {
  const today = todayInZone(tz);
  const date = query.date || undefined;
  const startDate = date || query.start_date || today;
  const endDate = date || query.end_date || startDate;
  const error = toolDateRangeError(startDate, endDate, undefined, {
    allowDeferred: false,
  });
  return error ? { startDate, endDate, error } : { startDate, endDate };
}

// Progress defaults to a year of history instead of a single day: a new
// chat otherwise reports no progress for any exercise despite stored workouts.
function exerciseProgressDateRange(
  query: {
    date?: string;
    start_date?: string;
    end_date?: string;
  },
  tz: string
): { startDate: string; endDate: string; error?: string } {
  const today = todayInZone(tz);
  const date = query.date || undefined;
  const endDate =
    date || query.end_date || (query.start_date ? query.start_date : today);
  const startDate =
    date ||
    query.start_date ||
    addDays(endDate, -(MAX_TOOL_DATE_RANGE_DAYS - 1));
  const error = toolDateRangeError(startDate, endDate, undefined, {
    allowDeferred: false,
  });
  return error ? { startDate, endDate, error } : { startDate, endDate };
}

// Renders a row's bare-DATE entry_date as a calendar-day string for JSON
// output. entry_date is nullable; NULL stays JSON null, not the string "null".
function projectEntryDate<T extends { entry_date?: unknown }>(row: T) {
  if (!isSet(row.entry_date)) return row;
  return { ...row, entry_date: dayString(row.entry_date) };
}

// exercise_entries dumps (`SELECT ee.*`/`SELECT *`, used by the diary, recent,
// and usage tools) carry audit/ownership columns and internal surrogate keys.
// `id` (edit/delete) and `exercise_id` (lookups / re-logging) are kept, as are
// populated metrics and the denormalized catalog fields.
const EXERCISE_ENTRY_DROP: readonly string[] = [
  'user_id',
  'created_at',
  'updated_at',
  'created_by_user_id',
  'updated_by_user_id',
  'workout_plan_assignment_id',
  'exercise_preset_entry_id',
  'sort_order',
];
// exercise_entry_sets dumps (`SELECT *`): audit timestamps and per-set
// start and completion timestamps are token noise for the chatbot.
// `exercise_entry_id` is kept so the model can map sets back to their entry.
const EXERCISE_SET_DROP: readonly string[] = [
  'created_at',
  'updated_at',
  'completed_at',
  'started_at',
];
// exercises catalog rows (sparky_list_exercises) — drop the redundant caller id
// and audit columns; keep descriptive catalog fields.
const EXERCISE_CATALOG_DROP: readonly string[] = [
  'user_id',
  'created_at',
  'updated_at',
  'created_by_user_id',
  'updated_by_user_id',
];

interface ExerciseCatalogRow {
  id: string | number;
  name: string;
  category?: string | null;
  primary_muscles?: string[] | string | null;
  secondary_muscles?: string[] | string | null;
  equipment?: string[] | string | null;
  level?: string | null;
  mechanic?: string | null;
  calories_per_hour?: number | null;
  description?: string | null;
  is_custom?: boolean | null;
  user_id?: string | null;
  modality?: string | null;
  instructions?: string[] | string | null;
  images?: string[] | string | null;
}

interface ProjectedExercise {
  id: string | number;
  name: string;
  category?: string | null;
  muscle_groups?: string[] | null;
  equipment?: string[] | null;
  level?: string | null;
  calories_per_hour?: number | null;
  description?: string | null;
  is_custom?: boolean | null;
}

interface DiaryEntryItem {
  id: string | number;
  name?: string;
  type?: string;
  duration_minutes?: number | null;
  calories_burned?: number | null;
  distance?: number | null;
  avg_heart_rate?: number | null;
  steps?: number | null;
  notes?: string | null;
  created_at?: string | Date;
  sets?: ExerciseSetInput[];
  activity_details?: { detail_type?: string; detail_data?: unknown }[];
  preset_wod_score?: WodScoreDetail;
  preset_location?: string;
  exercises?: DiaryEntryItem[];
  location?: string | null;
}

interface WorkoutPresetListItem {
  id: number | string;
  name: string;
  workout_format?: string | null;
  time_cap_seconds?: number | null;
  exercises: unknown[];
}

// Synced rows carry long fractions (25.001942133903505 min). Four
// significant digits keep 2.82 km and 0.004 km as they are; from 1000 up,
// one decimal, so 12345.6 stays 12345.6.
function roundFraction(value: unknown): unknown {
  if (typeof value !== 'number' || Number.isInteger(value)) return value;
  return Math.abs(value) >= 1000
    ? Math.round(value * 10) / 10
    : Number(value.toPrecision(4));
}

function projectExerciseEntry(row: Record<string, unknown>) {
  const entry = compactRecord(projectEntryDate(row), EXERCISE_ENTRY_DROP);
  // The catalog fields only add something when they differ from the entry's
  // own name and category.
  if (entry.exercise_name_from_catalog === entry.exercise_name) {
    delete entry.exercise_name_from_catalog;
  }
  if (entry.exercise_category_from_catalog === entry.category) {
    delete entry.exercise_category_from_catalog;
  }
  for (const [key, value] of Object.entries(entry)) {
    entry[key] = roundFraction(value);
  }
  return entry;
}

// The column set MCP's exercise search exposed; richer server rows are
// projected down to it so the chat-visible output stays identical.
function projectExercise(row: ExerciseCatalogRow): ProjectedExercise {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    // Search rows carry these parsed into arrays.
    muscle_groups: row.primary_muscles as string[] | null | undefined,
    equipment: row.equipment as string[] | null | undefined,
    level: row.level,
    calories_per_hour: row.calories_per_hour,
    description: row.description,
    is_custom: row.is_custom,
  };
}

// Full details for one exercise by id or name, projected to MCP's shape.
// Throws "not found" errors for the callers' catch blocks to map.
const DIFFICULTY_TEXT: Record<WorkoutFeedbackDifficulty, string> = {
  too_easy: 'too easy',
  just_right: 'just right',
  too_hard: 'too hard',
};

function describeSavedFeedback(
  saved: WorkoutSessionFeedbackResponse,
  scope: 'session' | 'exercise',
  entryId: string
): string {
  const item =
    scope === 'session'
      ? saved.session
      : saved.exercises.find(
          (exercise) => exercise.exercise_entry_id === entryId
        );
  if (!item) {
    return scope === 'session'
      ? 'Workout feedback cleared.'
      : 'Exercise feedback cleared.';
  }
  const parts: string[] = [];
  if (item.difficulty) parts.push(DIFFICULTY_TEXT[item.difficulty]);
  if (item.pain) {
    parts.push(item.pain_note ? `pain: ${item.pain_note}` : 'pain reported');
  }
  const subject = scope === 'session' ? 'Workout' : 'Exercise';
  return `${subject} feedback saved (${parts.join(', ')}). Adaptive suggestions will use it next time.`;
}

const ADAPTIVE_REASON_TEXT: Record<AdaptiveReason, string> = {
  pain_reported: 'lighter (-10%): pain was reported in this exercise last time',
  pain_repeated:
    'lighter (-10%): pain two sessions running; an alternative is recommended (suggest_alternatives)',
  session_pain: 'hold weight: discomfort was reported in the last workout',
  too_hard: 'hold weight: last session felt too hard',
  too_hard_repeated: 'lighter (-10%): too hard two sessions running',
  high_effort: 'hold weight: last sets were logged at near-max effort',
  low_effort: 'one step heavier: last sets were logged as easy',
  too_easy_repeated: 'one step heavier: too easy two sessions running',
};

function formatCoaching(
  result: WorkoutCoachingSignalsResponse,
  targets: {
    id: string;
    name: string;
    mechanic: string | null;
    progressionMode?: string | null;
  }[],
  variationsOn: boolean
): string {
  const heading = '### Adaptive coaching';
  if (!result.adaptive_suggestions) {
    return `${heading}\n\nAdaptive suggestions are turned off in workout settings, so suggestions follow normal progression.`;
  }
  const signals = new Map(result.signals.map((s) => [s.exercise_id, s]));
  const lines = targets.map((target) => {
    const signal = signals.get(target.id) ?? null;
    const adjustment = adaptiveAdjustmentForMode(
      decideAdaptiveAdjustment(signal),
      target.progressionMode
    );
    const notes: string[] = [];
    if (adjustment.reason) notes.push(ADAPTIVE_REASON_TEXT[adjustment.reason]);
    if (variationsOn && shouldSuggestVariation(signal, target.mechanic)) {
      notes.push(
        'done in most recent workouts; consider a variation (suggest_alternatives)'
      );
    }
    if (notes.length === 0) {
      notes.push(
        signal
          ? 'no change: normal progression'
          : 'no recent history: normal progression'
      );
    }
    const last = signal ? ` (last done ${signal.last_performed_date})` : '';
    return `- **${target.name}**${last}: ${notes.join('; ')}`;
  });
  return `${heading}\n\n${lines.join('\n')}\n\nThe user can decline any change in the app ("Use my usual").`;
}

function splitCommaList(value: string | undefined): string[] {
  return value
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];
}

const ALTERNATIVE_REASON_TEXT: Record<ExerciseAlternativeReason, string> = {
  same_primary_muscles: 'same primary muscles',
  shares_primary_muscle: 'shares a primary muscle',
  same_equipment: 'same equipment',
  different_equipment: 'different equipment',
  same_movement: 'same movement pattern',
  recently_performed: 'done recently',
  in_library: 'in your library',
};

function formatAlternatives(result: ExerciseAlternativesResponse): string {
  const heading = `### Alternatives to ${result.source.name}`;
  if (!result.rankable) {
    return `${heading}\n\n${result.source.name} has no primary muscles recorded, so alternatives cannot be ranked. Use search_exercises instead.`;
  }
  if (result.alternatives.length === 0) {
    return `${heading}\n\nNo alternatives match these filters.`;
  }
  const lines = result.alternatives.map((alt, index) => {
    const origin =
      alt.origin === 'library'
        ? `ID: ${alt.id}`
        : `Free Exercise DB (not in library yet), catalog ID: ${alt.id}`;
    const lastDone = alt.last_performed_date
      ? ` | Last done: ${alt.last_performed_date}`
      : '';
    return (
      `${index + 1}. **${alt.name}**\n` +
      `   Muscles: ${alt.primary_muscles.join(', ') || 'N/A'} | Equipment: ${alt.equipment.join(', ') || 'None'}${lastDone}\n` +
      `   Why: ${alt.reasons.map((reason) => ALTERNATIVE_REASON_TEXT[reason]).join(', ')}\n` +
      `   ${origin}`
    );
  });
  const note = result.catalog_available
    ? ''
    : '\n\n_Free Exercise DB is unavailable right now, so only library exercises are listed._';
  return `${heading}\n\n${lines.join('\n')}${note}`;
}

// Muscle and equipment names as the exercise editors store them: canonical
// when the name is one or a synonym of one ("Pull-up bar" is "body only"),
// otherwise as typed. Repeats are dropped, case ignored.
function resolveNames(
  values: readonly string[] | undefined,
  resolve: (value: string) => string
): string[] | undefined {
  if (values === undefined) return undefined;
  const seen = new Set<string>();
  const names: string[] = [];
  for (const value of values) {
    const name = resolve(value);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push(name);
  }
  return names;
}

interface ExerciseMetadataInput {
  primary_muscles?: string[];
  secondary_muscles?: string[];
  equipment?: string[];
}

function resolveExerciseMetadata(args: ExerciseMetadataInput) {
  return {
    primary_muscles: resolveNames(
      args.primary_muscles,
      resolveCanonicalOrCustomMuscle
    ),
    secondary_muscles: resolveNames(
      args.secondary_muscles,
      resolveCanonicalOrCustomMuscle
    ),
    equipment: resolveNames(args.equipment, resolveCanonicalOrCustomEquipment),
  };
}

// Says which names were kept as typed: such a muscle counts nowhere, and
// only an own bar or machine name is expected among the equipment.
function customNamesNote(metadata: ExerciseMetadataInput): string {
  const muscles = [
    ...(metadata.primary_muscles ?? []),
    ...(metadata.secondary_muscles ?? []),
  ].filter((name) => !isCanonicalMuscle(name));
  const equipment = (metadata.equipment ?? []).filter(
    (name) => !isCanonicalEquipment(name)
  );
  const notes: string[] = [];
  if (muscles.length > 0) {
    notes.push(
      ` Kept as written, not a known muscle: ${muscles.join(', ')}. training_review and suggest_alternatives only count the known muscle names.`
    );
  }
  if (equipment.length > 0) {
    notes.push(
      ` Kept as written, not standard equipment: ${equipment.join(', ')} (fine for the user's own named bar or machine).`
    );
  }
  return notes.join('');
}

function describeMetadata(row: ExerciseCatalogRow): string {
  const list = (value: unknown) => safeParseJson(value).join(', ') || 'none';
  return `Primary muscles: ${list(row.primary_muscles)}; secondary: ${list(row.secondary_muscles)}; equipment: ${list(row.equipment)}.`;
}

// The muscle names in a stored list; a legacy `[null]` holds none.
function muscleNames(value: unknown): string[] {
  return safeParseJson(value).filter(
    (muscle): muscle is string =>
      typeof muscle === 'string' && muscle.trim() !== ''
  );
}

// Close-named exercises that have muscles, for an exercise created without
// any: the model can copy their muscles or use one of them instead.
async function similarExercisesWithMuscles(
  userId: string,
  name: string,
  createdId: string
): Promise<string> {
  const search = cachedExerciseSearch(userId);
  // Left out before matching, so the word-by-word search still runs when the
  // full name finds only the new exercise or ones without muscles.
  const withMuscles: ExerciseSearch = async (term) =>
    (await search(term)).filter(
      (row) =>
        String(row.id) !== createdId &&
        muscleNames((row as ExerciseCatalogRow).primary_muscles).length > 0
    );
  const rows = (await closeExerciseMatches(
    name,
    withMuscles
  )) as ExerciseCatalogRow[];
  const similar = rows
    .slice(0, 3)
    .map(
      (row) =>
        `"${row.name}" (ID: ${row.id}): ${muscleNames(row.primary_muscles).join(', ')}`
    );
  return similar.length > 0 ? ` Similar exercises: ${similar.join('; ')}.` : '';
}

async function getExerciseDetails(
  userId: string,
  params: { exercise_id?: string; exercise_name?: string }
) {
  let row: ExerciseCatalogRow | null | undefined;
  if (params.exercise_id) {
    row = (await exerciseService.getExerciseById(
      userId,
      params.exercise_id
    )) as ExerciseCatalogRow | null;
  } else if (params.exercise_name) {
    row = (await findExerciseByExactName(
      userId,
      params.exercise_name
    )) as ExerciseCatalogRow | null;
  } else {
    throw new Error('Either exercise_id or exercise_name must be provided');
  }
  if (!row) {
    throw new Error('Exercise not found');
  }
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    muscle_groups: safeParseJson(row.primary_muscles),
    secondary_muscles: safeParseJson(row.secondary_muscles),
    equipment: safeParseJson(row.equipment),
    modality: row.modality,
    level: row.level,
    calories_per_hour: row.calories_per_hour,
    description: row.description,
    is_custom: row.is_custom,
    // update_exercise and merge_exercises only change the user's own.
    own: row.user_id === userId && actorUserIdFor(userId) === userId,
    instructions: safeParseJson(row.instructions),
    images: safeParseJson(row.images),
  };
}

interface ProgressTopSet {
  weight: number | null;
  reps: number;
  rpe?: number;
}

interface ProgressDay {
  entry_date: string;
  // Highest weight / rep count of ANY set that day, warm-ups included.
  max_weight: number | null;
  max_reps: number | null;
  // Volume of every set, warm-ups included.
  total_volume: number | null;
  // Heaviest non-warm-up set (ties broken by reps). A day with only warm-ups
  // falls back to its heaviest warm-up so it still has a top set.
  top_set?: ProgressTopSet;
  // Same estimate as training_review. Omitted when no entry qualifies.
  e1rm?: number;
  working_sets: number;
  working_volume: number;
  notes?: string;
}

// Shared by the manage_exercise action list and the standalone tool.
const EXERCISE_PROGRESS_FIELDS =
  'max_weight, max_reps (highest rep count of any set that day, not the reps at max_weight) and total_volume include every row and every set, warm-ups too. top_set is the heaviest working set (ties broken by reps; a day with only warm-ups falls back to its heaviest warm-up). e1rm is the same estimate as training_review (Epley, sets of 1-12 reps, raw weight, none for entries logged as bodyweight). working_sets, working_volume, top_set, e1rm and notes leave out planned-but-not-performed rows and interval/WOD rows.';

const PROGRESS_NOTES_MAX = 80;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function truncateNote(text: string): string {
  return text.length > PROGRESS_NOTES_MAX
    ? `${text.slice(0, PROGRESS_NOTES_MAX - 1).trimEnd()}…`
    : text;
}

// A weight that is missing or not a finite number counts as 0.
function weightOf(s: ExerciseSetInput): number {
  const weight = Number(s.weight);
  return Number.isFinite(weight) ? weight : 0;
}

function repsOf(s: ExerciseSetInput): number {
  const reps = Number(s.reps);
  return Number.isFinite(reps) ? reps : 0;
}

function pickTopSet(candidates: ExerciseSetInput[]): ExerciseSetInput | null {
  let best: ExerciseSetInput | null = null;
  for (const s of candidates) {
    if (
      !best ||
      weightOf(s) > weightOf(best) ||
      (weightOf(s) === weightOf(best) && repsOf(s) > repsOf(best))
    ) {
      best = s;
    }
  }
  return best;
}

// Per-date set aggregates for one exercise, paginated over the grouped days.
// Days whose entries have no sets are excluded. max_*/total_volume cover every
// set; top_set/e1rm/working_*/notes skip planned-but-not-performed rows and
// interval/WOD sessions.
async function getExerciseProgress(
  userId: string,
  params: {
    exercise_id?: string;
    exercise_name?: string;
    start_date?: string;
    end_date?: string;
    limit?: number;
    offset?: number;
  },
  tz: string
): Promise<PaginatedResult<ProgressDay>> {
  const range = exerciseProgressDateRange(params, tz);
  if (range.error) throw new ValidationError(range.error);
  let exerciseId = params.exercise_id;
  if (!exerciseId && params.exercise_name) {
    const exercise = await findExerciseByExactName(
      userId,
      params.exercise_name
    );
    exerciseId = exercise?.id;
  }
  if (!exerciseId) throw new Error('Exercise not found');

  const entries = await exerciseService.getExerciseProgressData(
    userId,
    exerciseId,
    range.startDate,
    range.endDate
  );

  // Repository rows arrive in entry_date ASC order; the Map keeps it.
  const byDate = new Map<string, ProgressDay>();
  const countedByDate = new Map<string, ExerciseSetInput[]>();
  const notesByDate = new Map<string, string[]>();
  const e1rmByDate = new Map<string, number>();
  // How many times each set's weight x reps counts toward volume: the entry's
  // load convention and the set's side (volumeMultiplier in @workspace/shared).
  const volumeFactor = new WeakMap<ExerciseSetInput, number>();
  for (const entry of entries) {
    const sets: ExerciseSetInput[] = entry.sets ?? [];
    if (sets.length === 0) continue;
    const key = dayString(entry.entry_date);
    let day = byDate.get(key);
    if (!day) {
      day = {
        entry_date: key,
        max_weight: null,
        max_reps: null,
        total_volume: null,
        working_sets: 0,
        working_volume: 0,
      };
      byDate.set(key, day);
      countedByDate.set(key, []);
      notesByDate.set(key, []);
    }

    // A prefilled plan nobody started, or a non-standard (interval/WOD)
    // session, is no strength effort. `edited`/`session` are optional in the
    // contract; without them the row is assumed performed.
    const planned =
      entry.edited !== undefined &&
      entry.session !== undefined &&
      isPlannedEntryRow({
        source: entry.provider_name ?? null,
        edited: entry.edited,
        sets: entry.sets as { completed_at?: string | null }[],
        session: entry.session,
      });
    const format = String(entry.workout_format ?? '')
      .trim()
      .toLowerCase();
    const counts = !planned && (format === '' || format === 'standard');

    if (counts) {
      const note =
        typeof entry.notes === 'string'
          ? entry.notes.replace(/\s+/g, ' ').trim()
          : '';
      const notes = notesByDate.get(key)!;
      if (note && !notes.includes(note)) notes.push(note);
      // Estimate per entry, selected like training_review does (raw entry
      // modality, not the exercise's fallback).
      const e1rm = entryOneRepMaxKg({
        exercise_name: entry.exercise_name ?? null,
        exercise_modality: entry.entry_modality ?? null,
        sets,
      });
      if (e1rm > (e1rmByDate.get(key) ?? 0)) e1rmByDate.set(key, e1rm);
    }
    for (const s of sets) {
      volumeFactor.set(s, volumeMultiplier(entry.load_convention, s.side));
      if (isSet(s.weight)) {
        day.max_weight = isSet(day.max_weight)
          ? Math.max(day.max_weight, weightOf(s))
          : weightOf(s);
      }
      if (isSet(s.reps)) {
        day.max_reps = isSet(day.max_reps)
          ? Math.max(day.max_reps, repsOf(s))
          : repsOf(s);
        day.total_volume =
          (day.total_volume ?? 0) +
          repsOf(s) * weightOf(s) * (volumeFactor.get(s) ?? 1);
      }
      if (counts && repsOf(s) > 0) countedByDate.get(key)!.push(s);
    }
  }

  for (const [key, day] of byDate) {
    if (day.total_volume !== null) day.total_volume = round1(day.total_volume);
    const counted = countedByDate.get(key) ?? [];
    const working = counted.filter((s) => !isWarmupSetType(s.set_type));
    day.working_sets = working.length;
    day.working_volume = round1(
      working.reduce(
        (sum, s) => sum + weightOf(s) * repsOf(s) * (volumeFactor.get(s) ?? 1),
        0
      )
    );
    const top = pickTopSet(working.length > 0 ? working : counted);
    if (top) {
      day.top_set = {
        weight: isSet(top.weight) ? weightOf(top) : null,
        reps: repsOf(top),
        ...(isSet(top.rpe) ? { rpe: top.rpe } : {}),
      };
    }
    const e1rm = e1rmByDate.get(key) ?? 0;
    if (e1rm > 0) day.e1rm = round1(e1rm);
    const notes = notesByDate.get(key) ?? [];
    if (notes.length > 0) day.notes = truncateNote(notes.join(' | '));
  }

  const days = [...byDate.values()];
  const { limit, offset } = normalizePagination(params.limit, params.offset);
  return buildPaginatedResult(
    days.slice(offset, offset + limit),
    days.length,
    offset
  );
}

// Standalone domain tools.
export const exerciseDateRangeSchema = z
  .object({
    date: optionalDateSchema,
    start_date: optionalDateSchema,
    end_date: optionalDateSchema,
  })
  .refine(
    (value) =>
      !!value.date ||
      !value.start_date ||
      !value.end_date ||
      toolDateRangeError(value.start_date, value.end_date) === null,
    {
      message: `Date range too large (maximum ${MAX_TOOL_DATE_RANGE_DAYS} days).`,
      path: ['end_date'],
    }
  );

const exercisePaginationSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
});

// Models often send whole numbers as strings ("20"), or null for "not set".
// Other strings are left for z.number() to reject.
const pageNumber = (schema: z.ZodNumber) =>
  z.preprocess((value) => {
    if (value === null) return undefined;
    if (typeof value !== 'string') return value;
    const text = value.trim();
    if (text === '') return undefined;
    return /^\d+$/.test(text) ? Number(text) : value;
  }, schema.optional());

const exerciseDiarySchema = exerciseDateRangeSchema.extend({
  // Above MAX_PAGE_SIZE is clamped by normalizePagination, as elsewhere.
  limit: pageNumber(z.number().int().min(1)).describe(
    `Entries per page, a whole number. Default ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE}.`
  ),
  offset: pageNumber(z.number().int().min(0)).describe(
    'Entries to skip, a whole number: next_offset from the previous page.'
  ),
  include_daily_energy: flagSchema.describe(
    'Also list the daily "Active Calories" summary a watch or health app syncs. Default false.'
  ),
});

const listExercisesSchema = exercisePaginationSchema.extend({
  search: z.string().optional(),
});

const getExerciseDetailsSchema = z.object({
  exercise_id: z.string().optional(),
  exercise_name: z.string().optional(),
});

const searchExercisesSchema = exercisePaginationSchema.extend({
  query: z.string().min(1),
  muscle_group: z.string().optional(),
  equipment: z.string().optional(),
});

const recentExerciseEntriesSchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
});

const exerciseUsageSchema = exerciseDateRangeSchema
  .safeExtend(exercisePaginationSchema.shape)
  .extend({
    exercise_id: z.string().min(1),
  });

const exerciseProgressSchema = exerciseDateRangeSchema
  .safeExtend(exercisePaginationSchema.shape)
  .extend({
    exercise_id: z.string().optional(),
    exercise_name: z.string().optional(),
  });

export function buildExerciseTools(userId: string, tz: string) {
  return {
    sparky_manage_exercise: tool({
      description: `Fitness tracking: search exercises, log workouts with sets, manage workout presets and interval/WOD formats.

Actions:
- search_exercises(searchTerm, muscleGroup?, equipment?, limit?, offset?)
- create_exercise(name, category?, calories_per_hour?, description?, modality?:weight_reps|reps_only|bodyweight_reps|weight_duration|weight_distance|duration|duration_distance, force?:pull|push|static, level?:beginner|intermediate|expert, mechanic?:isolation|compound, health_activity_type?, primary_muscles?, secondary_muscles?, equipment?, instructions?, images?, shared_with_public?) — use category Mobility for stretches and mobility drills, then log them by exercise_id. force/level/mechanic are closed lists (case-insensitive, stored lowercase) and muscles/equipment are canonicalised to the app's taxonomy. primary_muscles, secondary_muscles and equipment take an array or a comma-separated string; instructions takes an array or newline-separated text; images takes an array of URLs or local paths. Always set primary_muscles (and equipment): training_review and suggest_alternatives skip an exercise without them. Muscle names: ${CANONICAL_MUSCLES.join(', ')}. Equipment: ${CANONICAL_EQUIPMENT.join(', ')}. Returns the ID; an existing exercise of that name is returned instead and left unchanged.
- search_free_exercise_db(searchTerm, muscleGroup?, equipment?, limit?, offset?) — searches the Free Exercise DB library (read-only) and returns each hit's name, category, muscles, equipment, level/force/mechanic and its ID
- import_free_exercise_db(free_exercise_db_id) — imports that Free Exercise DB sheet as the user's own exercise, filling every field (muscles, equipment, force/level/mechanic, instructions, images); idempotent, re-importing returns the existing copy
- update_exercise(exercise_id?|exercise_name?, name?, category?, calories_per_hour?, description?, modality?, health_activity_type?, primary_muscles?, secondary_muscles?, equipment?, force?, level?, mechanic?, instructions?, images?, shared_with_public?) — changes the user's own exercise; fields left out stay as they are, a list replaces the stored one ([] clears it), and health_activity_type null sets it back to automatic. Logged entries without muscles take the new ones. Library and shared exercises can't be edited: duplicate_exercise first.
- merge_exercises(keep_exercise_id, remove_exercise_ids) — folds duplicates (e.g. "Deadlift" and "Deadlift (Barbell)") into keep_exercise_id: their diary entries with sets, workout preset items and workout plan items move to it, the moved entries take its name so progress and personal records show one series, and the duplicates are deleted. keep_exercise_id may be the user's own or a library exercise; only the user's own, non-public exercises can be removed, and not one a family member used in their own account. Up to 20 ids. Not in a family member's account. No undo: show the user what will be merged and get a yes first.
- duplicate_exercise(exercise_id?|exercise_name?, name?) — copies any visible exercise (own, System or public) into a new private custom exercise, e.g. to make a variation; name defaults to "<original> (copy)"
- log_exercise(entry_date, exercise_id?|exercise_name?, duration_minutes?, calories_burned?, notes?, distance?, avg_heart_rate?, steps?, sets?:JSON string or array of [{reps,weight,duration,distance,rest_time,set_type,rpe,rir,notes}]) — distance/avg_heart_rate/steps are for cardio; rpe is effort 0-10, rir is reps in reserve (0 = failure). Returns the new entry_id
- log_workout(exercises, entry_date?, entry_time?, name?, notes?, location?, create_if_missing?) — logs a whole session in one call; prefer it over several log_exercise calls. The session is logged whole or not at all: an exercise_name needs a matching name (case, punctuation and English plural -s ignored), otherwise nothing is logged and the reply names each problem item, with close matches when there are any (create_if_missing=true creates it as a custom exercise instead, except when logging for a family member). name defaults to "Workout", notes is the session note. Returns the session ID and each exercise's entry_id in input order.
- list_exercise_diary(entry_date) — returns diary entries with sets and WOD scores
- get_workout_presets() — lists saved workout presets with format and exercise counts
- get_workout_preset(preset_id?|preset_name?) — full detail for one preset: format, time cap, every exercise's ID, its sets, its superset_group, and its progression and ramp_increment settings. Call this BEFORE update_workout_preset so you know the current exercise list. preset_name resolves own or family-shared presets only; public presets must use preset_id.
- log_workout_preset(entry_date, preset_id?|preset_name?, location?, wod_score?:{score_type:time|rounds_reps|total_reps|completion, rounds_completed?, reps_completed?, elapsed_seconds?, status?:rx|scaled, scaling_notes?}) — location is an optional gym name for the session. preset_name is own or family-shared only; public presets must use preset_id. wod_score is only for non-standard formats; the preset's format and time cap are copied onto the score. Typical score_type: AMRAP → rounds_reps; For Time → time (rounds_reps if the cap was hit); EMOM/Tabata/Interval → completion or total_reps.
- update_exercise_entry(entry_id, entry_date?, duration_minutes?, calories_burned?, notes?, distance?, avg_heart_rate?, steps?, sets?) — only the provided fields change; sets, when provided, replace all existing sets
- delete_exercise_entry(entry_id)
- get_exercise_details(exercise_id?|exercise_name?) — muscles, equipment, modality, and own (true when update_exercise / merge_exercises can change it)
- create_workout_preset(name, exercises, description?, is_public?, workout_format?, time_cap_seconds?) — exercises: array or JSON string of [{exercise_id, sets?:[{reps,weight,duration,distance,rest_time,set_type,notes}], superset_group?, progression_mode?, rep_goal?, increment_type?, increment_value?, equipment_brand?, ramp_increment?, failures_allowed?, deload_percent?, amrap_bonus_reps?, amrap_bonus_multiplier?, rep_range_min?, rep_step?}]; items sharing the same superset_group are grouped as a superset; progression_mode/rep_goal/increment_type/increment_value (kg for weight) are between-session overload; ramp_increment (kg, may be negative) pre-fills each successive working set that much heavier within one session — e.g. "+10 lb per set" is 4.54 — distinct from between-session progression
- update_workout_preset(preset_id, confirmed, name?, description?, is_public?, workout_format?, time_cap_seconds?, exercises?) — only the provided fields change; exercises, when provided, REPLACES the entire exercise list (same shape as create_workout_preset), so call get_workout_preset first and include every exercise that should remain, not just the ones being changed. Progression and ramp fields left out on an exercise keep their current values; send null to clear one. confirmed=true is required to apply; without it the tool returns a prompt and does not change anything. Get the user's go-ahead first, especially if YOU decided what to change (e.g. "review my workouts and improve them").
- delete_workout_preset(preset_id, confirmed) — permanently deletes the preset. confirmed=true is required; without it the tool returns a prompt and does not delete. Confirm with the user first.
- get_exercise_progress(exercise_id?|exercise_name?, start_date?, end_date?, limit?, offset?) — returns paginated performance history per day. ${EXERCISE_PROGRESS_FIELDS}
- rate_workout(entry_id, scope?:session|exercise, difficulty?:too_easy|just_right|too_hard, pain?, pain_note?) — records how a logged workout felt; entry_id is any exercise entry ID from list_exercise_diary (scope=session rates its whole workout, scope=exercise just that exercise). Only the fields given change: omitted fields keep what is already recorded (difficulty=null clears it, pain=false clears pain and its note). Adaptive suggestions learn from it: pain makes that exercise lighter next time, never heavier. Only workouts logged as sessions (log_workout, presets, live workouts) can be rated.
- get_workout_coaching(exercise_id?|exercise_name?|preset_id?|preset_name?) — how the next session's suggestions will adapt to recent feedback for one exercise or every exercise in a preset, with the reason for each (lighter after pain, hold after "too hard", a step up after "too easy" twice, variation hints). Changes are suggestions the user can decline in the app.
- suggest_alternatives(exercise_id?|exercise_name?, alternative_mode?:similar|different_equipment, equipment?, avoid_muscles?, limit?) — ranked substitutes that train the same primary muscles, with the reason for each. Use for "what can I do instead of X", a busy machine, missing equipment (equipment = comma-separated list of what they have), or an injury (avoid_muscles, or alternative_mode=different_equipment). Results marked "Free Exercise DB" are not in the user's library yet; they can add one from exercise search in the app.

Workout formats (workout_format, default standard) drive the in-app timer:
- standard — normal sets and rest.
- interval — each set's duration = work seconds, rest_time = rest seconds.
- tabata — 20s work / 10s rest × 8 rounds by default.
- emom — one round per minute; rounds = time_cap_seconds / 60, or the set count.
- amrap — as many rounds as possible within time_cap_seconds (REQUIRED).
- for_time — finish the work as fast as possible; time_cap_seconds is an optional cut-off.

For personal records, stalled lifts and sessions per week, use sparky_get_exercise_stats (personal_records, training_review).`,
      inputSchema: manageExerciseInput,
      execute: async (rawArgs) => {
        const normalized = normalizeActionArgs(
          rawArgs,
          tz,
          VALID_ACTIONS,
          (args) => {
            if (args.searchTerm) {
              return 'search_exercises';
            }
            if (args.exercises && args.preset_id) {
              return 'update_workout_preset';
            }
            // Presets take no date, so a dated exercise list is a session,
            // unless preset-only fields say otherwise.
            if (
              args.exercises &&
              args.entry_date &&
              !args.preset_name &&
              !args.workout_format &&
              !args.time_cap_seconds &&
              args.is_public === undefined &&
              !args.description &&
              !hasPresetItemFields(args.exercises)
            ) {
              return 'log_workout';
            }
            if (args.exercises) {
              return 'create_workout_preset';
            }
            if (args.sets || args.duration_minutes || args.calories_burned) {
              return 'log_exercise';
            }
            if (args.preset_id || args.preset_name) {
              return 'log_workout_preset';
            }
            if (args.entry_id) {
              return 'update_exercise_entry';
            }
            if (args.start_date || args.end_date) {
              return 'get_exercise_progress';
            }
            if (args.entry_date) {
              return 'list_exercise_diary';
            }
            return 'list_exercise_diary'; // fallback
          }
        ) as Record<string, unknown>;

        // A blank session name, notes or location means "not set", as on
        // items and sets.
        if (normalized.action === 'log_workout') {
          for (const key of ['name', 'notes', 'location']) {
            const value = normalized[key];
            if (typeof value === 'string' && value.trim() === '') {
              delete normalized[key];
            }
          }
        }

        // Default missing entry_date to today's date string for logging actions.
        // If a date arrived under a cross-action key (start_date / end_date
        // belong to get_exercise_progress), the intended meaning for a
        // date-consuming action (logging or entry update) is unambiguous:
        // remap a single misfiled date to entry_date (mirrors foodTools).
        // When BOTH are present the meaning is ambiguous — do NOT default to
        // today (that would silently file the entry on the wrong day). For
        // log actions entry_date is then reported missing by validation; for
        // update_exercise_entry the dates are kept OUT of the salvage so the
        // unrecognized-key error surfaces instead of the entry silently not
        // moving (maintainer review on #3341).
        const dateRemapActions = [
          'log_exercise',
          'log_workout_preset',
          'log_workout',
          'update_exercise_entry',
        ];
        let ambiguousMisfiledDates = false;
        if (
          normalized.entry_date === undefined &&
          typeof normalized.action === 'string' &&
          dateRemapActions.includes(normalized.action)
        ) {
          const misfiledDates = [normalized.start_date, normalized.end_date];
          const supplied = misfiledDates.filter(
            (d) => typeof d === 'string' && d.length > 0
          );
          if (supplied.length === 1) {
            normalized.entry_date = supplied[0];
            delete normalized.start_date;
            delete normalized.end_date;
            log(
              'info',
              `[exerciseTools] Remapped misfiled date '${supplied[0]}' to entry_date for ${normalized.action}`
            );
          } else if (supplied.length === 2) {
            ambiguousMisfiledDates = true;
          } else if (
            normalized.action === 'log_exercise' ||
            normalized.action === 'log_workout_preset' ||
            normalized.action === 'log_workout'
          ) {
            normalized.entry_date = todayInZone(tz);
          }
        }

        if (
          normalized.action === 'create_workout_preset' ||
          normalized.action === 'update_workout_preset'
        ) {
          const raw = normalized.exercises;
          // A JSON string is left as is: parsePresetExercises decodes it and
          // drops the log-only keys. Re-encoding it here would turn a decoded
          // Infinity (1e400) into null, which clears a saved value.
          if (Array.isArray(raw)) {
            normalized.exercises = keepPresetKeys(raw);
          }
        }

        let parsed = manageExerciseSchema.safeParse(normalized);
        if (!parsed.success) {
          // Small-model salvage: models bleed fields across actions (e.g.
          // confirmed / start_date / end_date, which the flat input schema
          // publishes for update/delete_workout_preset and
          // get_exercise_progress, echoed onto create_workout_preset).
          // Only root-level unrecognized keys are considered, and only keys
          // that are safe to discard are dropped: flags/dates the action
          // simply doesn't consume. Data-bearing keys (e.g. a top-level
          // `sets` on a preset write) are NEVER dropped — the validation
          // error is returned so the model can re-send the call correctly,
          // mirroring the foodTools behavior without discarding workout data.
          const badRootKeys = parsed.error.issues.flatMap((i) =>
            i.code === 'unrecognized_keys' && i.path.length === 0 ? i.keys : []
          );
          const droppableKeys = badRootKeys.filter(
            (key) =>
              (SAFE_DISCARD_KEYS.has(key) &&
                !(
                  ambiguousMisfiledDates &&
                  (key === 'start_date' || key === 'end_date')
                )) ||
              PER_ACTION_DISCARD_KEYS[normalized.action as string]?.has(key)
          );
          if (droppableKeys.length > 0) {
            for (const key of droppableKeys) delete normalized[key];
            log(
              'info',
              `[exerciseTools] Dropped unrecognized keys for ${normalized.action}: ${droppableKeys.join(', ')}`
            );
            parsed = manageExerciseSchema.safeParse(normalized);
          }
        }
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        const args: ManageExerciseInput = parsed.data;
        try {
          switch (args.action) {
            case 'search_exercises': {
              const { limit, offset } = normalizePagination(
                args.limit,
                args.offset
              );
              const { exercises, totalCount } =
                await exerciseService.searchExercisesPaginated(
                  userId,
                  args.searchTerm,
                  userId,
                  // Each listed name is a filter of its own.
                  Array.isArray(args.equipment)
                    ? args.equipment.length > 0
                      ? args.equipment
                      : undefined
                    : args.equipment
                      ? [args.equipment]
                      : undefined,
                  args.muscleGroup ? [args.muscleGroup] : undefined,
                  limit,
                  offset
                );
              const result = buildPaginatedResult(
                exercises.map(projectExercise),
                totalCount,
                offset
              );
              return formatList(
                result.data,
                `Exercise Search: "${args.searchTerm}"`,
                (e: ProjectedExercise) =>
                  `**${e.name}** (${e.category || 'Uncategorized'})\n  Muscles: ${e.muscle_groups?.join(', ') || 'N/A'} | Equipment: ${e.equipment?.join(', ') || 'None'}\n  ID: ${e.id}`,

                {
                  total_count: result.total_count,
                  has_more: result.has_more,
                  next_offset: result.next_offset,
                }
              );
            }

            case 'create_exercise': {
              const metadata = resolveExerciseMetadata(args);
              const given =
                metadata.primary_muscles !== undefined ||
                metadata.secondary_muscles !== undefined ||
                metadata.equipment !== undefined;
              // An exercise that already has the name (case ignored) is
              // reused, not created again.
              const existing = (await findExerciseByExactName(
                userId,
                args.name
              )) as ExerciseCatalogRow | undefined;
              if (existing) {
                const hint = !given
                  ? ''
                  : existing.user_id === userId
                    ? actorUserIdFor(userId) === userId
                      ? ' Nothing was changed on it: use update_exercise to set its muscles or equipment.'
                      : ' Nothing was changed on it: only the account owner can edit its muscles or equipment.'
                    : " It is not the user's own (a library or shared exercise) and was not changed: log it by this ID, or duplicate_exercise for an own copy to edit.";
                return formatConfirmation(
                  `Exercise "${existing.name}" already exists (ID: ${existing.id}); nothing was created.${hint}`
                );
              }
              const exercise = await exerciseService.createExercise(userId, {
                name: args.name,
                category: args.category || 'custom',
                calories_per_hour: args.calories_per_hour || 300,
                description: args.description || null,
                modality: args.modality,
                health_activity_type: args.health_activity_type,
                ...(metadata.primary_muscles && {
                  primary_muscles: metadata.primary_muscles,
                }),
                ...(metadata.secondary_muscles && {
                  secondary_muscles: metadata.secondary_muscles,
                }),
                ...(metadata.equipment && { equipment: metadata.equipment }),
                // Omitted attributes stay undefined, exactly like modality
                // above: the repository writes NULL for them, which is what a
                // bare creation used to do.
                force: args.force,
                level: args.level,
                mechanic: args.mechanic,
                instructions: args.instructions,
                images: args.images,
                is_custom: true,
                shared_with_public: args.shared_with_public ?? false,
                source: 'manual',
              });
              const noMuscles =
                (metadata.primary_muscles ?? []).length === 0
                  ? ` No primary muscles set, so its sets don't count toward muscle coverage in training_review and suggest_alternatives can't match on it until update_exercise sets primary_muscles.${await similarExercisesWithMuscles(userId, args.name, String(exercise.id)).catch(() => '')}`
                  : '';
              return formatConfirmation(
                `Exercise "${exercise.name}" created (ID: ${exercise.id}).${noMuscles}${customNamesNote(metadata)}`
              );
            }

            case 'update_exercise': {
              // Only the account owner edits the library: row-level security
              // refuses a delegate's change to the owner's exercises.
              if (actorUserIdFor(userId) !== userId) {
                return ERRORS.OWN_ACCOUNT_ONLY();
              }
              if (!args.exercise_id && !args.exercise_name) {
                return ERRORS.VALIDATION(
                  'Either exercise_id or exercise_name must be provided'
                );
              }
              const metadata = resolveExerciseMetadata(args);
              const update = Object.fromEntries(
                Object.entries({
                  name: args.name,
                  category: args.category,
                  calories_per_hour: args.calories_per_hour,
                  description: args.description,
                  modality: args.modality,
                  health_activity_type: args.health_activity_type,
                  force: args.force,
                  level: args.level,
                  mechanic: args.mechanic,
                  instructions: args.instructions,
                  images: args.images,
                  shared_with_public: args.shared_with_public,
                  ...metadata,
                }).filter(([, value]) => value !== undefined)
              );
              if (Object.keys(update).length === 0) {
                return ERRORS.VALIDATION(
                  'Nothing to update: pass name, category, calories_per_hour, description, modality, health_activity_type, force, level, mechanic, primary_muscles, secondary_muscles, equipment, instructions, images or shared_with_public.'
                );
              }
              let row: ExerciseCatalogRow | undefined;
              if (args.exercise_id) {
                row = (await exerciseDb.getExerciseById(
                  args.exercise_id,
                  userId
                )) as ExerciseCatalogRow | undefined;
              } else {
                // The user's own exercise of that name first, hidden ones
                // included: a library one of the same name can't be edited.
                const own = await findOwnExercisesNamed(
                  userId,
                  String(args.exercise_name)
                );
                if (own.length > 1) {
                  return ERRORS.VALIDATION(
                    `Several of the user's exercises are named "${args.exercise_name}": ${own.map((r) => r.id).join(', ')}. Pass exercise_id, or merge_exercises them first.`
                  );
                }
                if (own.length === 1) {
                  row = (await exerciseDb.getExerciseById(
                    own[0].id,
                    userId
                  )) as ExerciseCatalogRow | undefined;
                } else {
                  row = (
                    (await exerciseService.searchExercises(
                      userId,
                      args.exercise_name,
                      userId,
                      undefined,
                      undefined
                    )) as ExerciseCatalogRow[]
                  ).find(
                    (r) =>
                      String(r.name).toLowerCase() ===
                      String(args.exercise_name).toLowerCase()
                  );
                }
              }
              if (!row) {
                return ERRORS.NOT_FOUND(
                  'Exercise',
                  String(args.exercise_id ?? args.exercise_name)
                );
              }
              if (row.user_id !== userId) {
                return ERRORS.FORBIDDEN(
                  `"${row.name}" is a library exercise or another account's, so it can't be edited. duplicate_exercise makes the user's own copy to edit, and merge_exercises can then fold an old duplicate into it.`
                );
              }
              // Health imports find the day's calories by this name.
              if (
                args.name !== undefined &&
                args.name !== row.name &&
                (row.name === ACTIVE_CALORIES || args.name === ACTIVE_CALORIES)
              ) {
                return ERRORS.VALIDATION(
                  `"${ACTIVE_CALORIES}" holds the calories health data imports; it can't be renamed, and no other exercise can take its name.`
                );
              }
              if (
                args.name !== undefined &&
                args.name.toLowerCase() !== String(row.name).toLowerCase()
              ) {
                // Hidden exercises too, which searches leave out.
                const taken = (
                  await findOwnExercisesNamed(userId, args.name)
                ).find((r) => String(r.id) !== String(row.id));
                if (taken) {
                  return ERRORS.VALIDATION(
                    `The user already has ${taken.is_quick_exercise ? 'a hidden exercise' : 'an exercise'} named "${taken.name}" (ID: ${taken.id}). Nothing was changed; to combine the two, use merge_exercises.`
                  );
                }
              }
              if (
                args.modality !== undefined &&
                !isBodyweightModality(args.modality) &&
                (await hasAssistedPlannedSets(userId, String(row.id)))
              ) {
                return ERRORS.VALIDATION(
                  `A workout preset or plan has a negative (assisted) weight for "${row.name}", which only a bodyweight modality can take. Nothing was changed; change those sets first, or keep a bodyweight modality.`
                );
              }
              const updated = (await exerciseService.updateExercise(
                userId,
                row.id,
                update
              )) as ExerciseCatalogRow;
              // The training review reads muscles from the logged entries,
              // so entries logged without any take the new ones.
              let entriesNote = '';
              if (
                metadata.primary_muscles !== undefined ||
                metadata.secondary_muscles !== undefined
              ) {
                try {
                  const filled = await fillEmptyEntryMusclesForUser(
                    userId,
                    String(row.id)
                  );
                  if (filled > 0) {
                    entriesNote = ` ${filled} logged ${filled === 1 ? 'entry' : 'entries'} without muscles took these.`;
                  }
                } catch (error) {
                  log(
                    'warn',
                    `[exerciseTools] Muscles of exercise ${row.id} saved, but its entries were not filled:`,
                    error
                  );
                  entriesNote = ` The logged entries without muscles could not be given them this time. To retry, read the muscles now saved with get_exercise_details and send those to update_exercise with exercise_id=${updated.id}.`;
                }
              }
              if (args.name !== undefined && args.name !== row.name) {
                entriesNote += ` Entries logged before keep the name "${row.name}".`;
              }
              return formatConfirmation(
                `Exercise "${updated.name}" updated (ID: ${updated.id}). ${describeMetadata(updated)}${entriesNote}${customNamesNote(metadata)}`
              );
            }

            case 'merge_exercises': {
              // Only the account owner may merge: the merge deletes
              // exercises, as with merge_foods.
              if (actorUserIdFor(userId) !== userId) {
                return ERRORS.OWN_ACCOUNT_ONLY();
              }
              try {
                const merged = await mergeExercises(
                  userId,
                  args.keep_exercise_id,
                  args.remove_exercise_ids
                );
                const count = (n: number, one: string, many: string) =>
                  `${n} ${n === 1 ? one : many}`;
                const moved = (
                  [
                    [
                      merged.moved_diary_entries,
                      'diary entry',
                      'diary entries',
                    ],
                    [
                      merged.moved_preset_items,
                      'workout preset item',
                      'workout preset items',
                    ],
                    [
                      merged.moved_plan_items,
                      'workout plan item',
                      'workout plan items',
                    ],
                  ] as const
                )
                  .filter(([n]) => n > 0)
                  .map(([n, one, many]) => count(n, one, many));
                const removed = merged.removed_exercise_ids.length;
                return formatConfirmation(
                  `Merged ${count(removed, 'exercise', 'exercises')} into "${merged.keep_name}" (${merged.keep_exercise_id}) and deleted ${removed === 1 ? 'it' : 'them'}.${moved.length > 0 ? ` Moved: ${moved.join(', ')}.` : ` Nothing referenced ${removed === 1 ? 'it' : 'them'}.`}${merged.moved_diary_entries > 0 ? ` The moved entries now carry the name "${merged.keep_name}", so progress shows one series and personal records count them with the kept exercise's entries of that name; their sets are as logged.` : ''}${merged.filled_entry_muscles > 0 ? ` ${count(merged.filled_entry_muscles, 'entry', 'entries')} without muscles took the kept exercise's.` : ''}${merged.other_modality_entries > 0 ? ` ${count(merged.other_modality_entries, 'moved entry was', 'moved entries were')} logged with another modality than the kept exercise's and ${merged.other_modality_entries === 1 ? 'keeps' : 'keep'} it.` : ''}`
                );
              } catch (error) {
                if (error instanceof MergeExercisesError) {
                  if (error.code === 'NOT_FOUND' || error.code === 'BUSY') {
                    return toolError(error.code, error.message);
                  }
                  return error.code === 'FORBIDDEN'
                    ? ERRORS.FORBIDDEN(error.message)
                    : ERRORS.VALIDATION(error.message);
                }
                throw error;
              }
            }

            case 'search_free_exercise_db': {
              // The provider row is per user: resolve it instead of pinning an
              // id, which would drift for any other account.
              const providers =
                await externalProviderRepository.getActiveProvidersByTypes(
                  userId,
                  ['free-exercise-db']
                );
              const provider = providers[0];
              if (!provider) {
                return ERRORS.VALIDATION(
                  'No active "free-exercise-db" provider for this user. Add it in Settings → External providers first.'
                );
              }
              const { limit, offset } = normalizePagination(
                args.limit,
                args.offset
              );
              // The provider pages by (page, pageSize), but a caller may ask
              // for any offset: formatList returns a continuation offset that
              // stops after the items it showed, which is rarely a page
              // boundary. So the window is read from the page covering the
              // offset (and the one after it when the offset falls inside it)
              // and sliced to the exact positions asked for.
              const page = Math.floor(offset / limit) + 1;
              const skip = offset - (page - 1) * limit;
              const readPage = (pageNumber: number) =>
                exerciseService.searchExternalExercises(
                  userId,
                  args.searchTerm,
                  provider.id,
                  'free-exercise-db',
                  args.equipment ? splitCommaList(args.equipment) : [],
                  args.muscleGroup ? [args.muscleGroup] : [],
                  'en',
                  pageNumber,
                  limit
                );
              const first = await readPage(page);
              let totalCount = first.pagination.totalCount;
              let items = (
                skip > 0 ? first.items.slice(skip) : first.items
              ) as Array<{
                id: string;
                name: string;
                category?: string | null;
                force?: string | null;
                level?: string | null;
                mechanic?: string | null;
                equipment?: string[] | null;
                primary_muscles?: string[] | null;
                secondary_muscles?: string[] | null;
              }>;
              if (
                skip > 0 &&
                items.length < limit &&
                offset + items.length < totalCount
              ) {
                const next = await readPage(page + 1);
                items = items
                  .concat(next.items as typeof items)
                  .slice(0, limit);
                totalCount = next.pagination.totalCount;
              }
              const hasMore = offset + items.length < totalCount;
              return formatList(
                items,
                `Free Exercise DB: "${args.searchTerm}"`,
                (e) =>
                  `**${e.name}** (${e.category || 'Uncategorized'})\n  Muscles: ${e.primary_muscles?.join(', ') || 'N/A'} | Equipment: ${e.equipment?.join(', ') || 'None'}\n  Level: ${e.level || 'N/A'} | Force: ${e.force || 'N/A'} | Mechanic: ${e.mechanic || 'N/A'}\n  ID (for import_free_exercise_db): ${e.id}`,
                {
                  total_count: totalCount,
                  has_more: hasMore,
                  next_offset: hasMore ? offset + items.length : null,
                }
              );
            }

            case 'import_free_exercise_db': {
              // Idempotent server-side: re-importing returns the existing copy.
              const exercise =
                await exerciseService.addFreeExerciseDBExerciseToUserExercises(
                  userId,
                  args.free_exercise_db_id
                );
              return formatConfirmation(
                `Exercise "${exercise.name}" imported from Free Exercise DB (source id "${args.free_exercise_db_id}") with its muscles, equipment, force/level/mechanic, instructions and images.`
              );
            }

            case 'duplicate_exercise': {
              if (!args.exercise_id && !args.exercise_name) {
                return ERRORS.VALIDATION(
                  'Either exercise_id or exercise_name must be provided'
                );
              }
              let original: ExerciseCopySource | undefined;
              try {
                original = args.exercise_id
                  ? await exerciseService.getExerciseById(
                      userId,
                      args.exercise_id
                    )
                  : await findExerciseByExactName(
                      userId,
                      args.exercise_name as string
                    );
              } catch {
                original = undefined;
              }
              if (!original) {
                return ERRORS.NOT_FOUND(
                  'Exercise',
                  String(args.exercise_id ?? args.exercise_name)
                );
              }
              // A copy is always the user's own private custom exercise: the
              // library fields and image references carry over, but never the
              // original's provider ids or public sharing.
              const copy = await exerciseService.createExercise(userId, {
                name: args.name ?? `${original.name} (copy)`,
                category: original.category ?? 'general',
                modality: original.modality ?? undefined,
                health_activity_type: original.health_activity_type ?? null,
                calories_per_hour: original.calories_per_hour ?? 0,
                description: original.description ?? null,
                level: original.level ?? null,
                force: original.force ?? null,
                mechanic: original.mechanic ?? null,
                equipment: safeParseJson(original.equipment),
                primary_muscles: safeParseJson(original.primary_muscles),
                secondary_muscles: safeParseJson(original.secondary_muscles),
                instructions: safeParseJson(original.instructions),
                images: safeParseJson(original.images),
                source: 'custom',
                source_id: null,
                is_custom: true,
                shared_with_public: false,
              });
              return formatConfirmation(
                `Exercise "${copy.name}" created as a copy of "${original.name}" (ID: ${copy.id}).`
              );
            }

            case 'log_exercise': {
              if (!args.exercise_id && !args.exercise_name) {
                args.exercise_name = 'General Exercise';
              }
              // Parse sets if it arrives as a JSON string (LLM serialisation quirk)
              const parsedSetsResult = parseSetsInput(args.sets, {
                ignoreInvalidJson: true,
              });
              if (!parsedSetsResult.ok) return parsedSetsResult.error;
              const parsedSets = parsedSetsResult.sets;
              let exerciseId = args.exercise_id;
              // Set when this call creates the exercise, so a refused insert
              // doesn't leave it behind.
              let createdId: string | undefined;
              if (!exerciseId && args.exercise_name) {
                // Exact match first, then fuzzy, then auto-create — MCP's
                // resolution order.
                const rows = (await exerciseService.searchExercises(
                  userId,
                  args.exercise_name,
                  userId,
                  undefined,
                  undefined
                )) as Array<{ id: string; name: string }>;
                const name = args.exercise_name.toLowerCase();
                const found =
                  rows.find((e) => String(e.name).toLowerCase() === name) ??
                  rows[0];
                if (found) {
                  exerciseId = found.id;
                } else if (
                  (Array.isArray(parsedSets) ? parsedSets : []).some(
                    (set) => Number(set?.weight) < 0
                  )
                ) {
                  // A new exercise is never a bodyweight one, so a negative
                  // (assisted) weight on it can only fail. Say so before
                  // creating it.
                  return toolError(
                    'VALIDATION',
                    'Nothing was logged. Negative weight is only valid on a bodyweight exercise.',
                    `No exercise matches ${JSON.stringify(args.exercise_name)}. For assisted (negative) weight, create it first with create_exercise(modality: bodyweight_reps), then retry.`
                  );
                } else {
                  const created = await exerciseService.createExercise(userId, {
                    name: args.exercise_name,
                    category: 'custom',
                    calories_per_hour: 300,
                    is_custom: true,
                    shared_with_public: false,
                    source: 'manual',
                  });
                  exerciseId = created.id;
                  createdId = created.id;
                }
              }
              // skipDuplicateCheck: logging the same exercise twice in a day
              // must create two entries (MCP always inserted), not merge into
              // the server's manual same-exercise/same-date upsert.
              let entry;
              try {
                entry = await exerciseService.createExerciseEntry(
                  userId,
                  actorUserIdFor(userId),
                  {
                    exercise_id: exerciseId,
                    entry_date: args.entry_date,
                    entry_time: args.entry_time,
                    duration_minutes: args.duration_minutes,
                    calories_burned: args.calories_burned,
                    notes: args.notes,
                    distance: args.distance,
                    avg_heart_rate: args.avg_heart_rate,
                    steps: args.steps,
                    sets: parsedSets ? toRepoSets(parsedSets) : undefined,
                  },
                  { skipDuplicateCheck: true }
                );
              } catch (error) {
                // A rule the insert checks, such as a negative weight on an
                // exercise that is not bodyweight.
                if (createdId) {
                  await removeCreatedExercises(userId, [{ id: createdId }]);
                }
                if (error instanceof ValidationError) {
                  return toolError(
                    'VALIDATION',
                    `Nothing was logged. ${error.message}`,
                    'Fix that value and retry.'
                  );
                }
                throw error;
              }
              return formatConfirmation(
                `Exercise logged for ${args.entry_date}.${entry?.id ? `\nentry_id: ${entry.id}` : ''}`
              );
            }

            case 'list_exercise_diary': {
              const grouped = (await exerciseService.getExerciseEntriesByDate(
                actorUserIdFor(userId),
                userId,
                args.entry_date
              )) as DiaryEntryItem[];
              // Flatten preset sessions into their member entries and attach preset WOD details
              // The score lives on the preset session, so it is shown once, on
              // the session's first exercise.
              const entries = grouped.flatMap((item: DiaryEntryItem) => {
                if (item.type !== 'preset') return [item];
                const score = findWodScore(item.activity_details);
                return (item.exercises ?? []).map(
                  (ex: DiaryEntryItem, idx: number) =>
                    idx === 0
                      ? {
                          ...ex,
                          ...(score ? { preset_wod_score: score } : {}),
                          ...(item.location
                            ? { preset_location: item.location }
                            : {}),
                        }
                      : ex
                );
              });
              entries.sort(
                (a: DiaryEntryItem, b: DiaryEntryItem) =>
                  new Date(a.created_at ?? 0).getTime() -
                  new Date(b.created_at ?? 0).getTime()
              );
              return formatList(
                entries,
                `Exercise Diary: ${args.entry_date}`,
                (e: DiaryEntryItem) => {
                  let text = `**${e.name}**`;
                  const sets: ExerciseSetInput[] = e.sets ?? [];
                  if (sets.length > 0)
                    text += ` — ${sets.length} ${sets.length === 1 ? 'set' : 'sets'}`;
                  const minutes = Math.round(Number(e.duration_minutes));
                  if (minutes > 0) text += ` | ${minutes} min`;
                  const kcal = Math.round(Number(e.calories_burned));
                  if (kcal > 0) text += ` | ${kcal} kcal`;
                  const dist = Number(e.distance);
                  if (Number.isFinite(dist) && dist > 0)
                    text += ` | ${Math.round(dist * 100) / 100} dist`;
                  const hr = Math.round(Number(e.avg_heart_rate));
                  if (Number.isFinite(hr) && hr > 0) text += ` | ${hr} bpm`;
                  if (isSet(e.steps)) text += ` | ${e.steps} steps`;
                  if (sets.length > 0) {
                    const setLine = sets
                      .map((s) => {
                        const parts: string[] = [];
                        if (isSet(s.reps)) parts.push(`${s.reps}r`);
                        if (isSet(s.weight)) parts.push(`${s.weight}kg`);
                        if (isSet(s.duration)) parts.push(`${s.duration}s`);
                        if (isSet(s.distance)) parts.push(`${s.distance}km`);
                        if (isSet(s.rpe)) parts.push(`RPE ${s.rpe}`);
                        if (isSet(s.rir)) parts.push(`RIR ${s.rir}`);
                        let str = parts.join('×');
                        if (isSet(s.rest_time))
                          str += ` (rest ${s.rest_time}s)`;
                        if (s.notes) str += ` (${s.notes})`;
                        return str;
                      })
                      .filter(Boolean)
                      .join('; ');
                    if (setLine) text += `\n  Sets: ${setLine}`;
                  }
                  const wodDetail: WodScoreDetail | undefined =
                    e.preset_wod_score ?? findWodScore(e.activity_details);
                  if (wodDetail) {
                    text += `\n  Score: ${formatWodScore(wodDetail)}`;
                  }
                  if (e.preset_location)
                    text += `\n  Location: ${e.preset_location}`;
                  if (e.notes) text += `\n  Notes: ${e.notes}`;
                  text += `\n  ID: ${e.id}`;
                  return text;
                }
              );
            }

            case 'get_workout_presets': {
              const { presets } = await workoutPresetService.getWorkoutPresets(
                userId,
                1,
                1000
              );
              return formatList(
                presets as WorkoutPresetListItem[],
                'Workout Presets',
                (p: WorkoutPresetListItem) => {
                  let formatStr = '';
                  if (p.workout_format && p.workout_format !== 'standard') {
                    const cap = p.time_cap_seconds
                      ? `, ${formatSeconds(p.time_cap_seconds)} cap`
                      : '';
                    formatStr = ` (${p.workout_format}${cap})`;
                  }
                  return `**${p.name}**${formatStr} — ${p.exercises.length} exercises\n  ID: ${p.id}`;
                }
              );
            }

            case 'get_workout_preset': {
              if (!args.preset_id && !args.preset_name) {
                return ERRORS.VALIDATION(
                  'Either preset_id or preset_name must be provided'
                );
              }
              let presetId = args.preset_id;
              if (!presetId && args.preset_name) {
                const found =
                  await workoutPresetRepository.getWorkoutPresetByName(
                    userId,
                    args.preset_name
                  );
                if (!found) {
                  return ERRORS.NOT_FOUND('Resource', 'unknown');
                }
                presetId = found.id;
              }
              let preset;
              try {
                preset = await workoutPresetService.getWorkoutPresetById(
                  userId,
                  presetId
                );
              } catch (error) {
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND('Workout preset', String(presetId));
                }
                throw error;
              }
              let text = `### ${preset.name} (ID: ${preset.id})\n\n`;
              if (preset.description) text += `${preset.description}\n\n`;
              if (
                preset.workout_format &&
                preset.workout_format !== 'standard'
              ) {
                const cap = preset.time_cap_seconds
                  ? ` (Cap: ${formatSeconds(preset.time_cap_seconds)})`
                  : '';
                text += `Format: **${preset.workout_format}**${cap}\n\n`;
              }
              text += `Public: ${preset.is_public ? 'yes' : 'no'}\n\n`;
              if (!preset.exercises || preset.exercises.length === 0) {
                return `${text}_No exercises in this preset._`;
              }
              preset.exercises.forEach(
                (ex: WorkoutPresetExerciseRow, i: number) => {
                  const superset = ex.superset_group
                    ? ` [superset group ${ex.superset_group}]`
                    : '';
                  text += `${i + 1}. **${ex.exercise_name}**${superset}\n   exercise_id: ${ex.exercise_id}\n`;
                  const progression = formatPresetProgression(ex);
                  if (progression) text += `   progression: ${progression}\n`;
                  if (ex.equipment_brand) {
                    text += `   equipment_brand: ${ex.equipment_brand}\n`;
                  }
                  if (ex.machine) {
                    text += `   machine: ${gymMachineTitle(ex.machine)}\n`;
                    if (ex.machine.notes) {
                      text += `   machine settings: ${ex.machine.notes}\n`;
                    }
                  }
                  if (ex.ramp_increment) {
                    text += `   ramp_increment: ${ex.ramp_increment > 0 ? '+' : ''}${ex.ramp_increment}kg per working set\n`;
                  }
                  if (ex.sets && ex.sets.length > 0) {
                    ex.sets.forEach((s: WorkoutPresetSetRow, si: number) => {
                      const details: string[] = [];
                      if (isSet(s.reps)) details.push(`${s.reps} reps`);
                      if (isSet(s.weight)) details.push(`${s.weight}kg`);
                      if (isSet(s.duration)) details.push(`${s.duration}s`);
                      if (isSet(s.distance)) details.push(`${s.distance}km`);
                      if (isSet(s.rest_time))
                        details.push(`rest ${s.rest_time}s`);
                      if (s.notes) details.push(s.notes);
                      text += `   Set ${si + 1} (${s.set_type || 'Working Set'}): ${details.join(', ') || 'no detail'}\n`;
                    });
                  } else {
                    text += '   No sets recorded\n';
                  }
                }
              );
              return text;
            }

            case 'log_workout_preset': {
              if (!args.preset_id && !args.preset_name) {
                return ERRORS.VALIDATION(
                  'Either preset_id or preset_name must be provided'
                );
              }
              // A JSON-string score skips the published schema; validate both forms.
              let wodScore: WodScoreInput | undefined;
              if (args.wod_score !== undefined) {
                let raw: unknown = args.wod_score;
                if (typeof raw === 'string') {
                  try {
                    raw = JSON.parse(raw);
                  } catch {
                    return ERRORS.VALIDATION(
                      'Invalid JSON format for wod_score'
                    );
                  }
                }
                const scoreResult = wodScoreInputSchema.safeParse(raw);
                if (!scoreResult.success) {
                  return formatZodError(scoreResult.error);
                }
                wodScore = scoreResult.data;
              }

              let presetId = args.preset_id;
              let preset: PresetFormatRow | null = null;
              if (!presetId && args.preset_name) {
                preset = await workoutPresetRepository.getWorkoutPresetByName(
                  userId,
                  args.preset_name
                );
                if (!preset) {
                  return ERRORS.NOT_FOUND('Resource', 'unknown');
                }
                presetId = preset.id;
              } else if (presetId && wodScore) {
                preset = await workoutPresetService.getWorkoutPresetById(
                  userId,
                  presetId
                );
              }

              let options: Record<string, unknown> = args.location
                ? { location: args.location }
                : {};
              if (wodScore) {
                const format = preset?.workout_format ?? 'standard';
                if (format === 'standard') {
                  return ERRORS.VALIDATION(
                    'wod_score only applies to interval/WOD presets (interval, tabata, amrap, emom, for_time). This preset uses the standard format; log it without wod_score.'
                  );
                }
                const detailData: WodScoreDetailData = {
                  workout_format:
                    format as WodScoreDetailData['workout_format'],
                  time_cap_seconds: preset?.time_cap_seconds ?? null,
                  score_type: wodScore.score_type,
                  rounds_completed: wodScore.rounds_completed ?? null,
                  reps_completed: wodScore.reps_completed ?? null,
                  elapsed_seconds: wodScore.elapsed_seconds ?? null,
                  status: wodScore.status ?? null,
                  scaling_notes: wodScore.scaling_notes ?? null,
                };
                options = {
                  ...options,
                  activity_details: [
                    {
                      provider_name: 'SparkyFitness',
                      detail_type: 'wod_score',
                      detail_data: detailData,
                    },
                  ],
                };
              }

              const session = await exerciseService.logWorkoutPresetGrouped(
                userId,
                actorUserIdFor(userId),
                presetId,
                args.entry_date,
                options
              );
              return formatConfirmation(
                `Workout preset logged for ${args.entry_date}. ${session?.exercises.length ?? 0} exercises added.`
              );
            }

            case 'log_workout': {
              let rawExercises: unknown = args.exercises;
              if (typeof rawExercises === 'string') {
                try {
                  rawExercises = JSON.parse(rawExercises);
                } catch {
                  return ERRORS.VALIDATION('Invalid JSON format for exercises');
                }
              }
              const exercisesResult = workoutExercisesSchema.safeParse(
                dropNullFields(rawExercises)
              );
              if (!exercisesResult.success) {
                return formatZodError(exercisesResult.error);
              }
              const resolved = await resolveWorkoutExercises(
                userId,
                exercisesResult.data,
                args.create_if_missing === true
              );
              if (typeof resolved === 'string') return resolved;
              // createExercise writes to the profile being logged for, so a
              // family member would get custom exercises they never made.
              if (
                resolved.toCreate.length > 0 &&
                actorUserIdFor(userId) !== userId
              ) {
                return toolError(
                  'VALIDATION',
                  `Nothing was logged. create_if_missing can't create exercises for a family member: ${resolved.toCreate
                    .map((c) => JSON.stringify(c.name))
                    .join(', ')}.`,
                  'Resolve each of these names to an existing exercise_id with search_exercises, then retry.'
                );
              }

              // An exercise create_if_missing would make is never a bodyweight
              // one, so a negative (assisted) weight on it can only fail.
              // Say so before creating anything.
              const assistedNew = exercisesResult.data
                .filter(
                  (exercise, i) =>
                    resolved.ids[i] === undefined &&
                    (exercise.sets ?? []).some((set) => (set.weight ?? 0) < 0)
                )
                .map((exercise) => JSON.stringify(exercise.exercise_name));
              if (assistedNew.length > 0) {
                return toolError(
                  'VALIDATION',
                  'Nothing was logged. Negative weight is only valid on a bodyweight exercise.',
                  `${assistedNew.join(', ')} would be created by create_if_missing, which never makes a bodyweight exercise. For assisted (negative) weight, create it first with create_exercise(modality: bodyweight_reps), then retry.`
                );
              }

              const entryTime = args.entry_time ?? null;
              const created: Array<{ id: string; name: string; key: string }> =
                [];
              let session;
              try {
                await createMissingExercises(
                  userId,
                  resolved.toCreate,
                  created
                );
                const createdIds = new Map(
                  created.map((c) => [c.key, c.id] as const)
                );
                const exerciseIds = resolved.ids.map(
                  (id, i) =>
                    id ??
                    (createdIds.get(
                      nameKey(exercisesResult.data[i].exercise_name ?? '')
                    ) as string)
                );
                session = await exerciseService.createGroupedWorkoutSession(
                  userId,
                  actorUserIdFor(userId),
                  {
                    entry_date: args.entry_date,
                    name: args.name || 'Workout',
                    notes: args.notes?.trim() || null,
                    location: args.location ?? null,
                    source: 'manual',
                    // No finished_at: a 'manual' session with no checked-off
                    // sets derives as completed without it, and the current
                    // time would be wrong for a past day.
                    exercises: exercisesResult.data.map((exercise, i) => ({
                      exercise_id: exerciseIds[i],
                      sort_order: i,
                      notes: exercise.notes ?? null,
                      superset_group: exercise.superset_group ?? null,
                      entry_time: entryTime,
                      ...(exercise.duration_minutes !== undefined
                        ? { duration_minutes: exercise.duration_minutes }
                        : {}),
                      ...(exercise.calories_burned !== undefined
                        ? { calories_burned: exercise.calories_burned }
                        : {}),
                      ...(exercise.distance !== undefined
                        ? { distance: exercise.distance }
                        : {}),
                      ...(exercise.avg_heart_rate !== undefined
                        ? { avg_heart_rate: exercise.avg_heart_rate }
                        : {}),
                      sets: toRepoSets(exercise.sets ?? []),
                    })),
                  }
                );
              } catch (error) {
                // Nothing of the session was kept; take back the exercises
                // this call created.
                await removeCreatedExercises(userId, created);
                // A rule the insert checks per exercise, such as a negative
                // weight on an exercise that is not bodyweight.
                if (error instanceof ValidationError) {
                  return toolError(
                    'VALIDATION',
                    `Nothing was logged. ${error.message}`,
                    'Fix that value and retry the whole call.'
                  );
                }
                throw error;
              }
              return formatLoggedWorkout(session, args.entry_date, created);
            }

            case 'update_exercise_entry': {
              // Parse sets if it arrives as a JSON string, matching log_exercise.
              const parsedSetsResult = parseSetsInput(args.sets);
              if (!parsedSetsResult.ok) return parsedSetsResult.error;
              const parsedSets = parsedSetsResult.sets;
              try {
                await exerciseService.updateExerciseEntry(
                  userId,
                  actorUserIdFor(userId),
                  args.entry_id,
                  {
                    entry_date: args.entry_date,
                    entry_time: args.entry_time,
                    duration_minutes: args.duration_minutes,
                    calories_burned: args.calories_burned,
                    notes: args.notes,
                    distance: args.distance,
                    avg_heart_rate: args.avg_heart_rate,
                    steps: args.steps,
                    sets: parsedSets ? toRepoSets(parsedSets) : undefined,
                  }
                );
              } catch (error) {
                if (error instanceof ValidationError) {
                  return toolError(
                    'VALIDATION',
                    `Nothing was changed. ${error.message}`,
                    'Fix that value and retry.'
                  );
                }
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND('Exercise Entry', args.entry_id);
                }
                throw error;
              }
              return formatConfirmation('Exercise entry updated.');
            }

            case 'delete_exercise_entry': {
              try {
                await exerciseService.deleteExerciseEntry(
                  userId,
                  args.entry_id
                );
              } catch (error) {
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND('Exercise Entry', args.entry_id);
                }
                throw error;
              }
              return formatConfirmation('Exercise entry deleted.');
            }

            case 'get_exercise_details': {
              const exercise = await getExerciseDetails(userId, {
                exercise_id: args.exercise_id,
                exercise_name: args.exercise_name,
              });
              let text = `### ${exercise.name}\n\n`;
              if (exercise.description) text += `*${exercise.description}*\n\n`;
              text += `**ID:** ${exercise.id} (${exercise.own ? "the user's own; update_exercise can change it" : 'read-only here: a library or shared exercise, or the user acts for another account'})\n`;
              text += `**Category:** ${exercise.category}\n`;
              if (exercise.modality) {
                text += `**Modality:** ${exercise.modality}\n`;
              }
              text += `**Equipment:** ${exercise.equipment?.join(', ') || 'None'}\n`;
              text += `**Muscles:** ${exercise.muscle_groups?.join(', ') || 'N/A'}\n`;
              if (exercise.secondary_muscles.length > 0) {
                text += `**Secondary muscles:** ${exercise.secondary_muscles.join(', ')}\n`;
              }
              text += '\n';

              if (exercise.instructions && exercise.instructions.length > 0) {
                text += '#### Instructions\n';
                exercise.instructions.forEach((ins, i) => {
                  text += `${i + 1}. ${ins}\n`;
                });
              }

              return text;
            }

            case 'create_workout_preset': {
              if (args.workout_format === 'amrap' && !args.time_cap_seconds) {
                return ERRORS.VALIDATION(
                  'AMRAP workout presets require time_cap_seconds to be specified.'
                );
              }
              const parsed = parsePresetExercises(args.exercises);
              if (!parsed.ok) return parsed.error;
              const createExercises = toPresetExercises(parsed.exercises);
              const createRangeError = presetRangeError(createExercises);
              if (createRangeError) return createRangeError;
              const preset = await workoutPresetService.createWorkoutPreset(
                userId,
                {
                  user_id: userId,
                  name: args.name,
                  description: args.description ?? null,
                  is_public: args.is_public ?? false,
                  workout_format: args.workout_format || 'standard',
                  time_cap_seconds: args.time_cap_seconds ?? null,
                  exercises: createExercises,
                }
              );
              return formatConfirmation(
                `Workout preset "${preset.name}" created with ${preset.exercises.length} exercises.`
              );
            }

            case 'update_workout_preset': {
              const blocked = presetMutationConfirmPrompt(
                args.confirmed,
                'update',
                args.preset_id
              );
              if (blocked) return blocked;
              let exercises: PresetExerciseInput[] | undefined;
              if (args.exercises !== undefined) {
                const parsed = parsePresetExercises(args.exercises);
                if (!parsed.ok) return parsed.error;
                exercises = parsed.exercises;
              }
              if (args.workout_format === 'amrap' && !args.time_cap_seconds) {
                try {
                  const existing =
                    await workoutPresetService.getWorkoutPresetById(
                      userId,
                      args.preset_id
                    );
                  if (!existing?.time_cap_seconds) {
                    return ERRORS.VALIDATION(
                      'AMRAP workout presets require time_cap_seconds to be specified.'
                    );
                  }
                } catch (error) {
                  if (
                    error instanceof Error &&
                    error.message.includes('not found')
                  ) {
                    return ERRORS.NOT_FOUND(
                      'Workout preset',
                      String(args.preset_id)
                    );
                  }
                  throw error;
                }
              }
              try {
                // Merged with the settings the model left out, then checked
                // as a whole, so a new bottom can't land above a kept top.
                const updateExercises = exercises
                  ? toPresetExercises(
                      exercises,
                      (
                        await workoutPresetService.getWorkoutPresetById(
                          userId,
                          args.preset_id
                        )
                      )?.exercises ?? []
                    )
                  : undefined;
                const updateRangeError = updateExercises
                  ? presetRangeError(updateExercises)
                  : null;
                if (updateRangeError) return updateRangeError;
                const preset = await workoutPresetService.updateWorkoutPreset(
                  userId,
                  args.preset_id,
                  {
                    name: args.name,
                    description: args.description,
                    is_public: args.is_public,
                    workout_format: args.workout_format,
                    time_cap_seconds: args.time_cap_seconds,
                    exercises: updateExercises,
                  }
                );
                return formatConfirmation(
                  `Workout preset "${preset.name}" updated.`
                );
              } catch (error) {
                if (
                  error instanceof Error &&
                  error.message.includes('Forbidden')
                ) {
                  return ERRORS.NOT_FOUND(
                    'Workout preset',
                    String(args.preset_id)
                  );
                }
                if (
                  error instanceof Error &&
                  error.message.includes('not found')
                ) {
                  return ERRORS.NOT_FOUND(
                    'Workout preset',
                    String(args.preset_id)
                  );
                }
                throw error;
              }
            }

            case 'delete_workout_preset': {
              const blocked = presetMutationConfirmPrompt(
                args.confirmed,
                'delete',
                args.preset_id
              );
              if (blocked) return blocked;
              try {
                await workoutPresetService.deleteWorkoutPreset(
                  userId,
                  args.preset_id
                );
              } catch (error) {
                if (
                  error instanceof Error &&
                  (error.message.includes('Forbidden') ||
                    error.message.includes('not found'))
                ) {
                  return ERRORS.NOT_FOUND(
                    'Workout preset',
                    String(args.preset_id)
                  );
                }
                throw error;
              }
              return formatConfirmation('Workout preset deleted.');
            }

            case 'get_exercise_progress': {
              const range = exerciseProgressDateRange(
                {
                  start_date: args.start_date,
                  end_date: args.end_date,
                },
                tz
              );
              if (range.error) return ERRORS.VALIDATION(range.error);
              const progress = await getExerciseProgress(
                userId,
                {
                  exercise_id: args.exercise_id,
                  exercise_name: args.exercise_name,
                  start_date: range.startDate,
                  end_date: range.endDate,
                  limit: args.limit,
                  offset: args.offset,
                },
                tz
              );
              return formatList(
                progress.data,
                `Exercise Progress: ${args.exercise_name || args.exercise_id}`,
                (p: ProgressDay) => {
                  let text = `**${p.entry_date}**: Max Weight: ${p.max_weight}kg | Max Reps: ${p.max_reps} | Volume: ${p.total_volume}kg`;
                  if (p.top_set) {
                    text += ` | Top set: ${
                      p.top_set.weight
                        ? `${p.top_set.weight}kg×${p.top_set.reps}`
                        : `${p.top_set.reps} reps`
                    }`;
                    if (isSet(p.top_set.rpe)) text += ` @RPE ${p.top_set.rpe}`;
                  }
                  if (isSet(p.e1rm)) text += ` | e1RM: ${p.e1rm}kg`;
                  text += ` | Working: ${p.working_sets} ${p.working_sets === 1 ? 'set' : 'sets'}, ${p.working_volume}kg`;
                  if (p.notes) text += ` | Notes: ${p.notes}`;
                  return text;
                },
                {
                  total_count: progress.total_count,
                  has_more: progress.has_more,
                  next_offset: progress.next_offset,
                }
              );
            }

            case 'suggest_alternatives': {
              const exercise = await getExerciseDetails(userId, {
                exercise_id: args.exercise_id,
                exercise_name: args.exercise_name,
              });
              const result = await getExerciseAlternatives(
                userId,
                actorUserIdFor(userId),
                String(exercise.id),
                {
                  mode: args.alternative_mode ?? 'similar',
                  equipment: splitCommaList(args.equipment),
                  excludeMuscles: splitCommaList(args.avoid_muscles),
                  excludeIds: [],
                  includeCatalog: true,
                  limit: args.limit ?? 10,
                }
              );
              return formatAlternatives(result);
            }

            case 'rate_workout': {
              try {
                const saved = await setWorkoutFeedbackForEntry(
                  userId,
                  actorUserIdFor(userId),
                  args.entry_id,
                  args.scope,
                  {
                    difficulty: args.difficulty,
                    pain: args.pain,
                    pain_note: args.pain_note,
                  }
                );
                return formatConfirmation(
                  describeSavedFeedback(saved, args.scope, args.entry_id)
                );
              } catch (error) {
                if (error instanceof WorkoutEntryNotInSessionError) {
                  return ERRORS.VALIDATION(error.message);
                }
                if (error instanceof WorkoutSessionNotFoundError) {
                  return ERRORS.NOT_FOUND('Exercise entry', args.entry_id);
                }
                throw error;
              }
            }

            case 'get_workout_coaching': {
              let targets: {
                id: string;
                name: string;
                mechanic: string | null;
                progressionMode?: string | null;
              }[];
              if (args.preset_id || args.preset_name) {
                let presetId = args.preset_id;
                if (!presetId && args.preset_name) {
                  const found =
                    await workoutPresetRepository.getWorkoutPresetByName(
                      userId,
                      args.preset_name
                    );
                  if (!found) return ERRORS.NOT_FOUND('Resource', 'unknown');
                  presetId = found.id;
                }
                const preset = (await workoutPresetService.getWorkoutPresetById(
                  userId,
                  presetId
                )) as {
                  exercises?: {
                    exercise_id: string;
                    exercise_name?: string | null;
                    progression_mode?: string | null;
                    exercise?: {
                      name?: string;
                      mechanic?: string | null;
                    } | null;
                  }[];
                };
                targets = (preset.exercises ?? []).map((exercise) => ({
                  id: exercise.exercise_id,
                  name:
                    exercise.exercise_name ??
                    exercise.exercise?.name ??
                    'Exercise',
                  mechanic: exercise.exercise?.mechanic ?? null,
                  progressionMode: exercise.progression_mode ?? null,
                }));
              } else {
                // The raw row, not getExerciseDetails' projection: the
                // variation hint needs `mechanic`, and that projection is an
                // MCP parity contract.
                const row = (
                  args.exercise_id
                    ? await exerciseService.getExerciseById(
                        userId,
                        args.exercise_id
                      )
                    : args.exercise_name
                      ? await findExerciseByExactName(
                          userId,
                          args.exercise_name
                        )
                      : null
                ) as ExerciseCatalogRow | null | undefined;
                if (!row) {
                  if (!args.exercise_id && !args.exercise_name) {
                    return ERRORS.VALIDATION(
                      'Provide exercise_id, exercise_name, preset_id or preset_name'
                    );
                  }
                  return ERRORS.NOT_FOUND('Resource', 'unknown');
                }
                targets = [
                  {
                    id: String(row.id),
                    name: row.name,
                    mechanic: row.mechanic ?? null,
                  },
                ];
              }
              if (targets.length === 0) {
                return 'This preset has no exercises.';
              }
              const result = await getWorkoutCoachingSignals(
                userId,
                actorUserIdFor(userId),
                targets.map((target) => target.id),
                null
              );
              // The switch that hides the in-workout prompt (#3167) applies
              // to the assistant too.
              const settings = await getWorkoutCoachingSettings(
                userId,
                actorUserIdFor(userId)
              );
              return formatCoaching(
                result,
                targets,
                settings.variation_suggestions !== false
              );
            }

            default:
              return ERRORS.INVALID_ACTION(
                String((args as { action?: unknown }).action),
                VALID_ACTIONS
              );
          }
        } catch (error) {
          log('error', '[Exercise Tool] Error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Resource', 'unknown');
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_list_exercises: tool({
      description:
        'Returns a paginated exercise catalog for the authenticated user.',
      inputSchema: listExercisesSchema,
      execute: async (rawArgs) => {
        const parsed = listExercisesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { limit, offset } = normalizePagination(
            parsed.data.limit,
            parsed.data.offset
          );
          const search = parsed.data.search?.trim() || undefined;
          const [rows, totalCount] = await Promise.all([
            exerciseDb.getExercisesWithPagination(
              userId,
              search,
              null,
              null,
              null,
              null,
              limit,
              offset
            ),
            exerciseDb.countExercises(userId, search, null, null, null, null),
          ]);
          const data = buildPaginatedResult(
            rows.map((r: Record<string, unknown>) =>
              compactRecord(r, EXERCISE_CATALOG_DROP)
            ),
            totalCount,
            offset
          );
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Exercise Tool] sparky_list_exercises error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Exercise', 'unknown');
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_exercise_details: tool({
      description:
        'Returns full details for one exercise by exercise_id or exercise_name.',
      inputSchema: getExerciseDetailsSchema,
      execute: async (rawArgs) => {
        const parsed = getExerciseDetailsSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const data = await getExerciseDetails(userId, parsed.data);
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_exercise_details error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Exercise',
              parsed.data.exercise_id || parsed.data.exercise_name || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_search_exercises: tool({
      description: 'Searches exercises by name and optional filters.',
      inputSchema: searchExercisesSchema,
      execute: async (rawArgs) => {
        const parsed = searchExercisesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const args = parsed.data;
          const { limit, offset } = normalizePagination(
            args.limit,
            args.offset
          );
          const { exercises, totalCount } =
            await exerciseService.searchExercisesPaginated(
              userId,
              args.query,
              userId,
              args.equipment ? [args.equipment] : undefined,
              args.muscle_group ? [args.muscle_group] : undefined,
              limit,
              offset
            );
          const data = buildPaginatedResult(
            exercises.map(projectExercise),
            totalCount,
            offset
          );
          return formatJsonResult(data);
        } catch (error) {
          log('error', '[Exercise Tool] sparky_search_exercises error:', error);
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Exercise', parsed.data.query);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_exercise_diary: tool({
      description: `Returns exercise diary entries for a date or date range, oldest first, with their sets (each set names its exercise_entry_id). Paged: limit (default ${DEFAULT_PAGE_SIZE}, at most ${MAX_PAGE_SIZE} are returned) and offset; total_count and next_offset say whether more entries exist. For the latest entries use a short range or sparky_get_recent_exercise_entries. A device's daily "Active Calories" summary is left out unless include_daily_energy is true; its calories still count in sparky_get_daily_exercise_totals.`,
      inputSchema: exerciseDiarySchema,
      execute: async (rawArgs) => {
        const parsed = exerciseDiarySchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { startDate, endDate, error } = exerciseDateRange(
            parsed.data,
            tz
          );
          if (error) return ERRORS.VALIDATION(error);
          const { limit, offset } = normalizePagination(
            parsed.data.limit,
            parsed.data.offset
          );
          const { entries, sets, totalCount } =
            await exerciseEntryDb.getExerciseDiaryPage(
              userId,
              startDate,
              endDate,
              {
                limit,
                offset,
                includeDailyEnergy: parsed.data.include_daily_energy ?? false,
              }
            );
          const { has_more, next_offset, total_count } = buildPaginatedResult(
            entries,
            totalCount,
            offset
          );
          const data = {
            start_date: startDate,
            end_date: endDate,
            total_count,
            has_more,
            next_offset,
            entries: entries.map(projectExerciseEntry),
            sets: sets.map((s: Record<string, unknown>) =>
              compactRecord(s, EXERCISE_SET_DROP)
            ),
          };
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_exercise_diary error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Exercise diary',
              parsed.data.date || parsed.data.start_date || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_daily_exercise_totals: tool({
      description:
        "Returns daily exercise totals for a date or range. entry_count counts sessions, not exercise rows: the exercises of one logged or synced session, and a logged workout linked to the synced one on the same day, count once (strength exercises logged one by one on a day are one session; other separate rows are separate sessions); a session recorded by a device under 5 minutes is not a workout (one with no length recorded is), and the device's daily Active Calories summary is excluded; a day with only that summary has entry_count 0 but still reports its calories_burned. duration_minutes, distance and steps add up every row of the day, except that a logged workout linked to a synced one counts once, with the synced side's value when it has one.",
      inputSchema: exerciseDateRangeSchema,
      execute: async (rawArgs) => {
        const parsed = exerciseDateRangeSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { startDate, endDate, error } = exerciseDateRange(
            parsed.data,
            tz
          );
          if (error) return ERRORS.VALIDATION(error);
          const rows = await exerciseEntryDb.getDailyExerciseTotalsRange(
            userId,
            startDate,
            endDate
          );
          // `calories_burned` reports the resolved figure — max(device summary,
          // logged + background steps) — so it matches the Diary. The raw row sum
          // double-counts a device summary against the workouts it already includes.
          const resolvedByDate = await getResolvedExerciseCaloriesRange(
            userId,
            startDate,
            endDate
          );
          const data = {
            start_date: startDate,
            end_date: endDate,
            rows: rows.map((row: { entry_date?: unknown }) => {
              const projected = projectEntryDate(row) as Record<
                string,
                unknown
              >;
              const resolved = resolvedByDate.get(String(projected.entry_date));
              return resolved
                ? { ...projected, calories_burned: resolved.calories }
                : projected;
            }),
          };
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_daily_exercise_totals error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Exercise totals',
              parsed.data.date || parsed.data.start_date || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_recent_exercise_entries: tool({
      description:
        'Returns recent entry-level exercise diary rows for the authenticated user.',
      inputSchema: recentExerciseEntriesSchema,
      execute: async (rawArgs) => {
        const parsed = recentExerciseEntriesSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const limit = Math.min(Math.max(parsed.data.limit ?? 50, 1), 200);
          const rows = await exerciseEntryDb.getRecentExerciseEntries(
            userId,
            limit
          );
          return formatJsonResult(rows.map(projectExerciseEntry));
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_recent_exercise_entries error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Exercise entries', 'recent');
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_exercise_usage: tool({
      description:
        'Shows where a specific exercise_id was used in the exercise diary.',
      inputSchema: exerciseUsageSchema,
      execute: async (rawArgs) => {
        const parsed = exerciseUsageSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const { exercise_id, ...query } = parsed.data;
          const { startDate, endDate, error } = exerciseDateRange(query, tz);
          if (error) return ERRORS.VALIDATION(error);
          const { limit, offset } = normalizePagination(
            query.limit,
            query.offset
          );
          const { rows, totalCount } = await exerciseEntryDb.getExerciseUsage(
            userId,
            exercise_id,
            startDate,
            endDate,
            limit,
            offset
          );
          const data = buildPaginatedResult(
            rows.map(projectExerciseEntry),
            totalCount,
            offset
          );
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_exercise_usage error:',
            error
          );
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND('Exercise', parsed.data.exercise_id);
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),

    sparky_get_exercise_progress: tool({
      description: `Returns paginated performance history for an exercise, one row per day. ${EXERCISE_PROGRESS_FIELDS}`,
      inputSchema: exerciseProgressSchema,
      execute: async (rawArgs) => {
        const parsed = exerciseProgressSchema.safeParse(
          normalizeDayKeywords(rawArgs, tz)
        );
        if (!parsed.success) {
          return formatZodError(parsed.error);
        }
        try {
          const data = await getExerciseProgress(userId, parsed.data, tz);
          return formatJsonResult(data);
        } catch (error) {
          log(
            'error',
            '[Exercise Tool] sparky_get_exercise_progress error:',
            error
          );
          if (error instanceof ValidationError) {
            return ERRORS.VALIDATION(error.message);
          }
          if (error instanceof Error && error.message.includes('not found')) {
            return ERRORS.NOT_FOUND(
              'Exercise',
              parsed.data.exercise_id || parsed.data.exercise_name || 'unknown'
            );
          }
          return ERRORS.DB_ERROR(error);
        }
      },
    }),
  };
}
