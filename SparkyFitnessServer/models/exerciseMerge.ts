import type { PoolClient } from 'pg';
import { exerciseLockKey } from '../utils/exerciseLockKey.js';
import { isBodyweightModality, isExerciseModality } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { log } from '../config/logging.js';
import { emptyMuscleColumnSql } from '../utils/muscleColumnSql.js';
import {
  normalizeToStringArray,
  parseJsonArrayField,
} from '../utils/exerciseJsonFields.js';

// The exercise health data imports log calories against, found by this name
// (getOrCreateActiveCaloriesExercise); reports leave its entries out by name.
export const ACTIVE_CALORIES = 'Active Calories';

/**
 * Gives the profile's own diary entries of an exercise its muscles where the
 * entry's copy has none, as the Liftosaur import does for its entries: the
 * training review reads muscles from the entries. The muscles are read from
 * the exercise in the same statement, so an older edit that finishes late
 * never fills entries with muscles a newer edit replaced. An entry with
 * primary muscles is left alone, and so are muscles already on an entry and
 * other accounts' entries. `updated_at` stays: a planned entry nobody
 * started must still read as unstarted. Runs inside a transaction: it
 * first waits for entries being logged for the exercise (they hold the
 * shared side of this lock while they copy its muscles), so one that read
 * the old muscles is committed and filled here. Returns how many entries
 * changed.
 */
async function fillEmptyEntryMuscles(
  client: PoolClient,
  userId: string,
  exerciseId: string
): Promise<number> {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
    [exerciseLockKey(exerciseId)]
  );
  const result = await client.query(
    `WITH x AS (
       SELECT primary_muscles, secondary_muscles,
              NOT (${emptyMuscleColumnSql('primary_muscles')}) AS has_primary,
              NOT (${emptyMuscleColumnSql('secondary_muscles')}) AS has_secondary
       FROM exercises WHERE id = $2
     )
     UPDATE exercise_entries e SET
       primary_muscles = CASE WHEN x.has_primary
         THEN x.primary_muscles ELSE e.primary_muscles END,
       secondary_muscles = CASE WHEN x.has_secondary
         AND ${emptyMuscleColumnSql('secondary_muscles', 'e')}
         THEN x.secondary_muscles ELSE e.secondary_muscles END
     FROM x
     WHERE e.user_id = $1 AND e.exercise_id = $2
       AND ${emptyMuscleColumnSql('primary_muscles', 'e')}
       AND (x.has_primary OR (x.has_secondary
         AND ${emptyMuscleColumnSql('secondary_muscles', 'e')}))`,
    [userId, exerciseId]
  );
  return result.rowCount ?? 0;
}

/** fillEmptyEntryMuscles on its own connection. */
async function fillEmptyEntryMusclesForUser(
  userId: string,
  exerciseId: string
): Promise<number> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Don't hang the reply behind a long workout save; the caller says how
    // to retry.
    await client.query("SET LOCAL lock_timeout = '5s'");
    const filled = await fillEmptyEntryMuscles(client, userId, exerciseId);
    await client.query('COMMIT');
    return filled;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The profile's own exercises with this name (case ignored), hidden ones
 * included, which exercise searches leave out; shown ones first.
 */
async function findOwnExercisesNamed(
  userId: string,
  name: string
): Promise<Array<{ id: string; name: string; is_quick_exercise: boolean }>> {
  const client = await getClient(userId);
  try {
    return (
      await client.query(
        `SELECT id, name, is_quick_exercise FROM exercises
         WHERE user_id = $1 AND LOWER(name) = LOWER($2)
         ORDER BY is_quick_exercise, created_at, id`,
        [userId, name]
      )
    ).rows;
  } finally {
    client.release();
  }
}

// A negative set weight is assistance, valid only on a bodyweight exercise.
const ASSISTED_PLANNED_SETS_SQL = `
  SELECT 1 FROM workout_preset_exercise_sets s
    JOIN workout_preset_exercises wpe ON wpe.id = s.workout_preset_exercise_id
    JOIN workout_presets wp ON wp.id = wpe.workout_preset_id
  WHERE wpe.exercise_id = ANY($1::uuid[]) AND wp.user_id = $2 AND s.weight < 0
  UNION ALL
  SELECT 1 FROM workout_plan_assignment_sets s
    JOIN workout_plan_template_assignments a ON a.id = s.assignment_id
    JOIN workout_plan_templates t ON t.id = a.template_id
  WHERE a.exercise_id = ANY($1::uuid[]) AND t.user_id = $2 AND s.weight < 0
  LIMIT 1`;

/**
 * Whether one of the profile's workout presets or plans holds a negative
 * (assisted) set weight for this exercise: such a set fails to log once the
 * exercise is no longer a bodyweight one.
 */
async function hasAssistedPlannedSets(
  userId: string,
  exerciseId: string
): Promise<boolean> {
  const client = await getClient(userId);
  try {
    return (
      (await client.query(ASSISTED_PLANNED_SETS_SQL, [[exerciseId], userId]))
        .rows.length > 0
    );
  } finally {
    client.release();
  }
}

export interface MergeExercisesResult {
  keep_exercise_id: string;
  keep_name: string;
  removed_exercise_ids: string[];
  moved_diary_entries: number;
  moved_preset_items: number;
  moved_plan_items: number;
  filled_entry_muscles: number;
  /** Moved entries logged with another modality (set editor) than the kept exercise's. */
  other_modality_entries: number;
}

interface MergeExerciseRow {
  id: string;
  name: string;
  user_id: string | null;
  shared_with_public: boolean;
  is_quick_exercise: boolean;
  modality: string;
  primary_muscles: string | null;
  secondary_muscles: string | null;
}

export class MergeExercisesError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'FORBIDDEN' | 'VALIDATION' | 'BUSY',
    message: string
  ) {
    super(message);
    this.name = 'MergeExercisesError';
  }
}

// Blank names are left out, as the fill of an exercise's own entries does.
const muscles = (value: string | null, label: string) =>
  normalizeToStringArray(parseJsonArrayField(value, label)).filter(
    (name) => name.trim() !== ''
  );

/**
 * Folds duplicate exercises into one, in one transaction: every diary entry,
 * workout preset item and workout plan item of a removed exercise moves to
 * the kept one, and the removed exercises are deleted. Sets, workout feedback
 * and the rest of an entry's details hang off the entry, so they move with
 * it. The moved entries take the kept exercise's name, so progress shows
 * one series and personal records (grouped by the logged name) count them
 * with the kept exercise's entries of that name, and its muscles where they
 * had none; their sets, calories, modality and volume counting stay as
 * logged. Entries logged under an earlier name of the kept exercise keep it.
 *
 * The kept exercise may be the profile's own or a library one (System or
 * public); only the profile's own, non-public exercises can be removed, and
 * only while no other account uses them (a family member may have logged one
 * in their own diary or put it in their own preset or plan). Deleting the
 * exercise would change their rows, so the merge is refused. Everything runs
 * on the user's own connection, under row-level security; the check for
 * other accounts is the SECURITY DEFINER function
 * exercises_used_by_other_accounts.
 */
async function mergeExercises(
  userId: string,
  keepExerciseId: string,
  removeExerciseIds: string[]
): Promise<MergeExercisesResult> {
  // Postgres returns ids in lower case; an upper-case UUID is still valid.
  const keepId = keepExerciseId.toLowerCase();
  const removeIds = [
    ...new Set(removeExerciseIds.map((id) => id.toLowerCase())),
  ].filter((id) => id !== keepId);
  if (removeIds.length === 0) {
    throw new MergeExercisesError(
      'VALIDATION',
      'remove_exercise_ids must name at least one exercise other than keep_exercise_id.'
    );
  }
  const allIds = [keepId, ...removeIds];
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // Fail fast instead of queueing behind a long diary or preset write.
    await client.query("SET LOCAL lock_timeout = '5s'");
    // Before any row lock, in the order a diary insert takes them: it holds
    // the shared side of this key, then its foreign key needs the exercise
    // row. Taken the other way round, the two would deadlock once the
    // muscle fill below asks for this key.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      [exerciseLockKey(keepId)]
    );
    // The profile's own exercises among them, locked in id order so two
    // merges can't deadlock. The lock also blocks a new entry, preset or plan
    // item for them (its foreign key check needs the row) until the merge is
    // done. Another account's exercise looks the same as a missing one.
    const own = await client.query(
      `SELECT id, name, user_id, shared_with_public, is_quick_exercise,
              modality, primary_muscles, secondary_muscles
       FROM exercises WHERE id = ANY($1::uuid[]) AND user_id = $2
       ORDER BY id
       FOR UPDATE`,
      [allIds, userId]
    );
    const byId = new Map<string, MergeExerciseRow>(
      own.rows.map((row: MergeExerciseRow) => [row.id, row])
    );
    const missing = removeIds.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new MergeExercisesError(
        'NOT_FOUND',
        `Not found among your own exercises: ${missing.join(', ')}. Only your own exercises can be removed. If merge_exercises already ran with these ids, the merge is done.`
      );
    }
    // A library exercise can't be locked by this user (row-level security
    // allows it to be read, not changed); moving rows to it still holds it
    // through their foreign keys, and a foreign key error below means it was
    // deleted meanwhile.
    let keep = byId.get(keepId);
    if (!keep) {
      keep = (
        await client.query(
          `SELECT id, name, user_id, shared_with_public, is_quick_exercise,
                  modality, primary_muscles, secondary_muscles
           FROM exercises WHERE id = $1`,
          [keepId]
        )
      ).rows[0] as MergeExerciseRow | undefined;
      if (!keep) {
        throw new MergeExercisesError(
          'NOT_FOUND',
          `Exercise not found: ${keepId}. If merge_exercises already ran with these ids, the merge is done.`
        );
      }
      if (keep.user_id !== null && !keep.shared_with_public) {
        throw new MergeExercisesError(
          'FORBIDDEN',
          "keep_exercise_id is another account's exercise. Keep your own exercise or a library one."
        );
      }
    }
    if (keep.is_quick_exercise) {
      throw new MergeExercisesError(
        'VALIDATION',
        'keep_exercise_id is hidden from the exercise list. Keep an exercise that is shown instead.'
      );
    }
    const shared = removeIds.filter((id) => byId.get(id)!.shared_with_public);
    if (shared.length > 0) {
      throw new MergeExercisesError(
        'FORBIDDEN',
        `Exercises shared publicly cannot be merged away: ${shared.join(', ')}`
      );
    }
    // Health imports find the day's summary by the exercise's id or by the
    // entry name, so an exercise holding such entries is refused even after
    // a rename (update_exercise refuses that rename too).
    const activeCalories =
      [keep, ...removeIds.map((id) => byId.get(id)!)].some(
        (row) => row.name === ACTIVE_CALORIES
      ) ||
      (
        await client.query(
          `SELECT 1 FROM exercise_entries
           WHERE exercise_id = ANY($1::uuid[]) AND user_id = $2
             AND exercise_name = $3
           LIMIT 1`,
          [allIds, userId, ACTIVE_CALORIES]
        )
      ).rows.length > 0;
    if (activeCalories) {
      throw new MergeExercisesError(
        'VALIDATION',
        `"${ACTIVE_CALORIES}" holds the calories health data imports and cannot be merged.`
      );
    }

    // Row-level security hides other accounts' rows; this function sees
    // them but only answers for the profile's own exercises.
    const usedElsewhere: string[] = (
      await client.query(
        'SELECT exercise_id FROM exercises_used_by_other_accounts($1::uuid[]) AS exercise_id',
        [removeIds]
      )
    ).rows.map((row: { exercise_id: string }) => row.exercise_id);
    if (usedElsewhere.length > 0) {
      const one = usedElsewhere.length === 1;
      throw new MergeExercisesError(
        'FORBIDDEN',
        `Another account uses ${usedElsewhere.join(', ')}: a family member logged ${one ? 'it' : 'them'} in their own diary or put ${one ? 'it' : 'them'} in their own workout preset or plan. Merging would change their data, so nothing was merged. Merge the other exercises and leave ${one ? 'this one' : 'these'} as ${one ? 'it is' : 'they are'}.`
      );
    }

    // A preset or plan item with an assisted set moved to an exercise that
    // isn't a bodyweight one would then fail to log. Diary entries keep the modality they were logged with.
    if (!(
      isExerciseModality(keep.modality) && isBodyweightModality(keep.modality)
    )) {
      // The items are locked first: a preset or plan save rewrites an
      // item's sets under its row, so one can't add an assisted set between
      // this check and the move.
      await client.query(
        `SELECT wpe.id FROM workout_preset_exercises wpe
           JOIN workout_presets wp ON wp.id = wpe.workout_preset_id
         WHERE wpe.exercise_id = ANY($1::uuid[]) AND wp.user_id = $2
         ORDER BY wpe.id
         FOR UPDATE OF wpe`,
        [removeIds, userId]
      );
      await client.query(
        `SELECT a.id FROM workout_plan_template_assignments a
           JOIN workout_plan_templates t ON t.id = a.template_id
         WHERE a.exercise_id = ANY($1::uuid[]) AND t.user_id = $2
         ORDER BY a.id
         FOR UPDATE OF a`,
        [removeIds, userId]
      );
      const assisted = await client.query(ASSISTED_PLANNED_SETS_SQL, [
        removeIds,
        userId,
      ]);
      if (assisted.rows.length > 0) {
        throw new MergeExercisesError(
          'VALIDATION',
          'A workout preset or plan has a negative (assisted) weight for a removed exercise, which only a bodyweight exercise can take. Nothing was merged; keep a bodyweight exercise, or change those sets first.'
        );
      }
    }

    const keepPrimary = muscles(keep.primary_muscles, 'primary_muscles');
    const keepSecondary = muscles(keep.secondary_muscles, 'secondary_muscles');
    // One write per moved entry: the kept exercise's name, so progress shows
    // one series, and its muscles where the entry had none. An entry logged
    // without its own modality was read with its old exercise's; it keeps
    // that one, so a later change of the kept exercise's modality doesn't
    // change how it reads. The entries are locked
    // before they are read, and the counts come from the rows that moved.
    // `updated_at` stays, so a planned entry nobody started stays unstarted.
    // Every write names the owner too: on an install whose app connects as
    // the table owner, row-level security is skipped.
    const moved = (
      await client.query(
        `WITH old AS (
           SELECT e.id,
                  ${emptyMuscleColumnSql('primary_muscles', 'e')} AS no_primary,
                  ${emptyMuscleColumnSql('secondary_muscles', 'e')} AS no_secondary,
                  COALESCE(e.modality, x.modality) AS modality
           FROM exercise_entries e
           JOIN exercises x ON x.id = e.exercise_id
           WHERE e.exercise_id = ANY($2::uuid[]) AND e.user_id = $7
           FOR UPDATE OF e
         )
         UPDATE exercise_entries e SET
           exercise_id = $1,
           exercise_name = $3,
           primary_muscles = CASE WHEN $8::boolean AND old.no_primary
             THEN $4 ELSE e.primary_muscles END,
           secondary_muscles = CASE WHEN $9::boolean AND old.no_primary
             AND old.no_secondary THEN $5 ELSE e.secondary_muscles END,
           modality = COALESCE(e.modality, old.modality)
         FROM old
         WHERE e.id = old.id
         RETURNING (($8::boolean AND old.no_primary)
                    OR ($9::boolean AND old.no_primary AND old.no_secondary)) AS filled,
                   old.modality IS DISTINCT FROM $6 AS other_modality`,
        [
          keepId,
          removeIds,
          keep.name,
          JSON.stringify(keepPrimary),
          JSON.stringify(keepSecondary),
          keep.modality,
          userId,
          keepPrimary.length > 0,
          keepSecondary.length > 0,
        ]
      )
    ).rows as Array<{ filled: boolean; other_modality: boolean }>;
    const movedEntries = moved.length;
    // The kept exercise's own entries logged without muscles take them too,
    // as after update_exercise, so the series reads alike.
    const filled =
      moved.filter((row) => row.filled).length +
      (await fillEmptyEntryMuscles(client, userId, keepId));
    const otherModality = moved.filter((row) => row.other_modality).length;
    const movedPresetItems =
      (
        await client.query(
          `UPDATE workout_preset_exercises wpe SET exercise_id = $1
           FROM workout_presets wp
           WHERE wp.id = wpe.workout_preset_id AND wp.user_id = $3
             AND wpe.exercise_id = ANY($2::uuid[])`,
          [keepId, removeIds, userId]
        )
      ).rowCount ?? 0;
    const movedPlanItems =
      (
        await client.query(
          `UPDATE workout_plan_template_assignments a SET exercise_id = $1
           FROM workout_plan_templates t
           WHERE t.id = a.template_id AND t.user_id = $3
             AND a.exercise_id = ANY($2::uuid[])`,
          [keepId, removeIds, userId]
        )
      ).rowCount ?? 0;
    // The bar or machine remembered for a merged exercise moves to the kept
    // one unless it has its own (the first merged exercise's wins); the rest
    // go with their exercises.
    await client.query(
      `UPDATE exercise_equipment_links l SET exercise_id = $1, updated_at = NOW()
       WHERE l.user_id = $3
         AND l.exercise_id = (
           SELECT m.exercise_id FROM exercise_equipment_links m
           WHERE m.user_id = $3 AND m.exercise_id = ANY($2::uuid[])
           ORDER BY array_position($2::uuid[], m.exercise_id) LIMIT 1)
         AND NOT EXISTS (
           SELECT 1 FROM exercise_equipment_links k
           WHERE k.user_id = $3 AND k.exercise_id = $1)`,
      [keepId, removeIds, userId]
    );

    // Movement guides follow the exercise. Where the kept one (or an earlier
    // removed one) already has a guide for that source and view, it wins and
    // the other goes with its exercise.
    await client.query(
      `UPDATE exercise_movement_guides g SET exercise_id = $1
       WHERE g.id IN (
         SELECT DISTINCT ON (source, view) id FROM exercise_movement_guides m
         WHERE m.exercise_id = ANY($2::uuid[]) AND m.user_id = $3
           AND NOT EXISTS (
             SELECT 1 FROM exercise_movement_guides k
             WHERE k.exercise_id = $1 AND k.user_id = $3
               AND k.source = m.source AND k.view = m.view
           )
         ORDER BY source, view, updated_at DESC
       )`,
      [keepId, removeIds, userId]
    );
    // What was sent to Garmin as a removed exercise comes back as the kept one.
    await client.query(
      `UPDATE garmin_exercise_links SET exercise_id = $1
       WHERE exercise_id = ANY($2::uuid[]) AND user_id = $3`,
      [keepId, removeIds, userId]
    );
    const deleted = await client.query(
      'DELETE FROM exercises WHERE id = ANY($1::uuid[]) AND user_id = $2',
      [removeIds, userId]
    );
    if ((deleted.rowCount ?? 0) !== removeIds.length) {
      throw new Error(
        `Merging exercises deleted ${deleted.rowCount} of ${removeIds.length} exercises`
      );
    }
    // A library exercise kept can't be locked by this user, so check it
    // once more before committing: its owner may have made it private,
    // hidden it, or renamed it or changed its modality or muscles meanwhile.
    if (keep.user_id !== userId) {
      const still = (
        await client.query(
          `SELECT user_id, shared_with_public, is_quick_exercise, name,
                  modality, primary_muscles, secondary_muscles
           FROM exercises WHERE id = $1`,
          [keepId]
        )
      ).rows[0] as
        | Pick<
            MergeExerciseRow,
            | 'user_id'
            | 'shared_with_public'
            | 'is_quick_exercise'
            | 'name'
            | 'modality'
            | 'primary_muscles'
            | 'secondary_muscles'
          >
        | undefined;
      if (
        !still ||
        still.is_quick_exercise ||
        (still.user_id !== null && !still.shared_with_public)
      ) {
        throw new MergeExercisesError(
          'NOT_FOUND',
          `Exercise ${keepId} is no longer available to keep. Nothing was merged.`
        );
      }
      // The moved entries took the name, muscles and modality check read at
      // the start; the fill of its own entries read them again.
      if (
        still.name !== keep.name ||
        still.modality !== keep.modality ||
        still.primary_muscles !== keep.primary_muscles ||
        still.secondary_muscles !== keep.secondary_muscles
      ) {
        throw new MergeExercisesError(
          'BUSY',
          `Exercise ${keepId} was changed while merging. Nothing was merged; try again.`
        );
      }
    }
    await client.query('COMMIT');
    log(
      'info',
      `Merged exercises ${removeIds.join(', ')} into ${keepId} for user ${userId}`
    );
    return {
      keep_exercise_id: keepId,
      keep_name: keep.name,
      removed_exercise_ids: removeIds,
      moved_diary_entries: movedEntries,
      moved_preset_items: movedPresetItems,
      moved_plan_items: movedPlanItems,
      filled_entry_muscles: filled,
      other_modality_entries: otherModality,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    // lock_not_available (from lock_timeout) or a deadlock: another write
    // held one of the rows. The transaction rolled back, so retrying is safe.
    const code = (error as { code?: unknown } | null)?.code;
    // foreign_key_violation: a library exercise kept was deleted meanwhile
    // (it can't be locked by this user).
    if (code === '23503') {
      throw new MergeExercisesError(
        'NOT_FOUND',
        `Exercise not found: ${keepId}. Nothing was merged.`
      );
    }
    if (code === '55P03' || code === '40P01') {
      throw new MergeExercisesError(
        'BUSY',
        'These exercises are being changed by another request right now. Nothing was merged; try again in a moment.'
      );
    }
    throw error;
  } finally {
    client.release();
  }
}

export {
  mergeExercises,
  fillEmptyEntryMusclesForUser,
  findOwnExercisesNamed,
  hasAssistedPlannedSets,
};
export default {
  mergeExercises,
  fillEmptyEntryMusclesForUser,
  findOwnExercisesNamed,
  hasAssistedPlannedSets,
};
