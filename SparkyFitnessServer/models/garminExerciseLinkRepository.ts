import { getClient } from '../db/poolManager.js';

/** Garmin's name for an exercise; `exercise` is '' for a category alone. */
export interface GarminExerciseCode {
  category: string;
  exercise: string;
}

export interface GarminExerciseLink extends GarminExerciseCode {
  exerciseId: string;
}

/**
 * Remembers which exercise was sent under each code, and forgets the codes in
 * `cleared`, which no longer stand for one exercise.
 */
export async function saveLinks(
  userId: string,
  links: GarminExerciseLink[],
  cleared: GarminExerciseCode[] = []
): Promise<void> {
  if (links.length === 0 && cleared.length === 0) return;
  const client = await getClient(userId);
  try {
    await client.query(
      `WITH forgotten AS (
         DELETE FROM garmin_exercise_links l
         USING jsonb_to_recordset($3::jsonb) AS c(category text, exercise text)
         WHERE l.user_id = $1
           AND l.garmin_category = c.category AND l.garmin_exercise = c.exercise
       )
       INSERT INTO garmin_exercise_links
         (user_id, garmin_category, garmin_exercise, exercise_id, sent_at)
       SELECT $1, r.category, r.exercise, r."exerciseId", now()
       FROM jsonb_to_recordset($2::jsonb)
         AS r(category text, exercise text, "exerciseId" uuid)
       ON CONFLICT (user_id, garmin_category, garmin_exercise) DO UPDATE SET
         exercise_id = EXCLUDED.exercise_id,
         sent_at = EXCLUDED.sent_at`,
      [userId, JSON.stringify(links), JSON.stringify(cleared)]
    );
  } finally {
    client.release();
  }
}

/** The exercise last sent to Garmin under this code, or null. */
export async function findLinkedExerciseId(
  userId: string,
  code: GarminExerciseCode
): Promise<string | null> {
  const client = await getClient(userId);
  try {
    // Garmin gives an exercise sent as a category alone the category's name,
    // so that reads as either code; the full one wins.
    const { rows } = await client.query(
      `SELECT exercise_id FROM garmin_exercise_links
       WHERE user_id = $1 AND garmin_category = $2
         AND (garmin_exercise = $3 OR (garmin_exercise = '' AND $3 = $2))
       ORDER BY garmin_exercise DESC
       LIMIT 1`,
      [userId, code.category, code.exercise]
    );
    return (
      (rows[0] as { exercise_id: string } | undefined)?.exercise_id ?? null
    );
  } finally {
    client.release();
  }
}

/**
 * An exercise whose name is the same once capitals, spaces and punctuation are
 * left out ("Rope Press-down" for "Rope Pressdown"): the person's own first,
 * and never a hidden one. `compactName` holds only a-z and 0-9.
 */
export async function findExerciseIdByCompactName(
  userId: string,
  compactName: string
): Promise<string | null> {
  const client = await getClient(userId);
  try {
    const { rows } = await client.query(
      `SELECT id FROM exercises
       WHERE lower(regexp_replace(name, '[[:space:][:punct:]]', '', 'g')) = $2
         AND (user_id = $1 OR shared_with_public = TRUE)
         AND is_quick_exercise IS NOT TRUE
       ORDER BY (user_id IS NOT DISTINCT FROM $1) DESC, created_at, id
       LIMIT 1`,
      [userId, compactName]
    );
    return (rows[0] as { id: string } | undefined)?.id ?? null;
  } finally {
    client.release();
  }
}

export default { saveLinks, findLinkedExerciseId, findExerciseIdByCompactName };
