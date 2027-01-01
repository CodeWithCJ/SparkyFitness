import type {
  TrainingBreak,
  TrainingBreakReturnChoice,
} from '@workspace/shared';
import {
  withClient,
  withTransaction,
  type DatabaseClient,
  type TransactionClient,
} from '../db/clientScope.js';

/** The dates as YYYY-MM-DD text: the driver would turn a DATE into a JS Date. */
const COLUMNS = `id, reason, activity, return_choice, return_program_id,
  return_run_target,
  to_char(start_date, 'YYYY-MM-DD') AS start_date,
  to_char(end_date, 'YYYY-MM-DD') AS end_date,
  to_char(checked_on, 'YYYY-MM-DD') AS checked_on,
  to_char(cleared_on, 'YYYY-MM-DD') AS cleared_on,
  to_char(resolved_on, 'YYYY-MM-DD') AS resolved_on`;

/** Everything about a break but its id. */
export type TrainingBreakFields = Omit<TrainingBreak, 'id'>;

/** Thrown when the dates would overlap other time off. */
export class TrainingBreakOverlapError extends Error {}

const mapRow = (row: TrainingBreak): TrainingBreak => ({
  id: row.id,
  reason: row.reason,
  start_date: row.start_date,
  end_date: row.end_date,
  activity: row.activity,
  checked_on: row.checked_on,
  cleared_on: row.cleared_on,
  return_choice: row.return_choice,
  resolved_on: row.resolved_on,
  return_program_id: row.return_program_id,
  return_run_target: row.return_run_target,
});

async function listWith(
  db: DatabaseClient,
  userId: string,
  since: string
): Promise<TrainingBreak[]> {
  const result = await db.query(
    `SELECT ${COLUMNS} FROM training_breaks
     WHERE user_id = $1 AND (end_date IS NULL OR end_date >= $2::date)
     ORDER BY training_breaks.start_date`,
    [userId, since]
  );
  return (result.rows as TrainingBreak[]).map(mapRow);
}

/** Time off that is still on or ended on or after `since`, oldest first. */
export async function listTrainingBreaks(
  userId: string,
  since: string,
  actorUserId: string
): Promise<TrainingBreak[]> {
  return withClient({ targetUserId: userId, actorUserId }, (db) =>
    listWith(db, userId, since)
  );
}

/** One change at a time per person, so two saves never leave an overlap. */
async function lockBreaks(
  db: TransactionClient,
  userId: string
): Promise<void> {
  await db.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('training_breaks:' || $1, 0))",
    [userId]
  );
}

async function refuseOverlap(
  db: DatabaseClient,
  userId: string,
  start: string,
  end: string | null,
  exceptId: string | null
): Promise<void> {
  const clash = await db.query(
    `SELECT 1 FROM training_breaks
     WHERE user_id = $1 AND id IS DISTINCT FROM $4::uuid
       AND start_date <= COALESCE($3::date, 'infinity'::date)
       AND COALESCE(end_date, 'infinity'::date) >= $2::date
     LIMIT 1`,
    [userId, start, end, exceptId]
  );
  if (clash.rows.length > 0) throw new TrainingBreakOverlapError();
}

export async function createTrainingBreak(
  userId: string,
  fields: Pick<
    TrainingBreakFields,
    'reason' | 'start_date' | 'end_date' | 'activity' | 'cleared_on'
  >,
  actorUserId: string
): Promise<TrainingBreak> {
  return withTransaction({ targetUserId: userId, actorUserId }, async (db) => {
    await lockBreaks(db, userId);
    await refuseOverlap(db, userId, fields.start_date, fields.end_date, null);
    const result = await db.query(
      `INSERT INTO training_breaks (user_id, reason, start_date, end_date, activity, cleared_on)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${COLUMNS}`,
      [
        userId,
        fields.reason,
        fields.start_date,
        fields.end_date,
        fields.activity,
        fields.cleared_on,
      ]
    );
    return mapRow(result.rows[0] as TrainingBreak);
  });
}

/**
 * Reads the break under the person's lock and saves what `change` makes of it:
 * new fields, or null to delete it. `change` also gets the first day of the
 * next time off, and may throw to refuse. False when there is no such break.
 */
export async function changeTrainingBreak(
  userId: string,
  id: string,
  change: (
    current: TrainingBreak,
    nextStart: string | null
  ) => TrainingBreakFields | null,
  actorUserId: string
): Promise<boolean> {
  return withTransaction({ targetUserId: userId, actorUserId }, async (db) => {
    await lockBreaks(db, userId);
    const found = await db.query(
      `SELECT ${COLUMNS} FROM training_breaks WHERE id = $1 AND user_id = $2`,
      [id, userId]
    );
    if (!found.rows[0]) return false;
    const current = mapRow(found.rows[0] as TrainingBreak);
    const next = await db.query(
      `SELECT to_char(MIN(start_date), 'YYYY-MM-DD') AS day
       FROM training_breaks WHERE user_id = $1 AND start_date > $2::date`,
      [userId, current.start_date]
    );
    const fields = change(current, next.rows[0]?.day ?? null);
    if (fields === null) {
      await db.query(
        'DELETE FROM training_breaks WHERE id = $1 AND user_id = $2',
        [id, userId]
      );
      return true;
    }
    await refuseOverlap(db, userId, fields.start_date, fields.end_date, id);
    await db.query(
      `UPDATE training_breaks SET reason = $3, start_date = $4, end_date = $5,
         activity = $6, checked_on = $7, cleared_on = $8, return_choice = $9,
         resolved_on = $10, return_program_id = $11, return_run_target = $12,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [
        id,
        userId,
        fields.reason,
        fields.start_date,
        fields.end_date,
        fields.activity,
        fields.checked_on,
        fields.cleared_on,
        fields.return_choice,
        fields.resolved_on,
        fields.return_program_id,
        fields.return_run_target,
      ]
    );
    return true;
  });
}

/**
 * Records how the person comes back, once: false when it was already chosen,
 * so a repeated tap never eases the program twice.
 */
export async function claimTrainingBreakReturn(
  userId: string,
  id: string,
  choice: TrainingBreakReturnChoice,
  today: string,
  actorUserId: string
): Promise<boolean> {
  return withClient({ targetUserId: userId, actorUserId }, async (db) => {
    const result = await db.query(
      `UPDATE training_breaks SET return_choice = $3, resolved_on = $4,
         updated_at = NOW()
       WHERE id = $1 AND user_id = $2 AND return_choice IS NULL
       RETURNING id`,
      [id, userId, choice, today]
    );
    return result.rows.length > 0;
  });
}

/** What easing the program did, or, with `undo`, that it could not be done. */
export async function setTrainingBreakReturnProgram(
  userId: string,
  id: string,
  outcome: { programId: string; target: number } | 'undo',
  actorUserId: string
): Promise<void> {
  await withClient({ targetUserId: userId, actorUserId }, async (db) => {
    if (outcome === 'undo') {
      await db.query(
        `UPDATE training_breaks SET return_choice = NULL, resolved_on = NULL,
           updated_at = NOW() WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      return;
    }
    await db.query(
      `UPDATE training_breaks SET return_program_id = $3,
         return_run_target = $4, updated_at = NOW()
       WHERE id = $1 AND user_id = $2`,
      [id, userId, outcome.programId, outcome.target]
    );
  });
}
