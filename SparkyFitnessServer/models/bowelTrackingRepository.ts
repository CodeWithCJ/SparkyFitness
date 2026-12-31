import { getClient } from '../db/poolManager.js';
import type {
  BowelMovementResponse,
  CreateBowelMovementBody,
  UpdateBowelMovementBody,
} from '@workspace/shared';

interface RawRow extends Omit<
  BowelMovementResponse,
  'occurred_at' | 'created_at' | 'updated_at'
> {
  occurred_at: Date | string;
  created_at: Date | string;
  updated_at: Date | string;
}

const COLUMNS = `id, user_id, entry_date, occurred_at, bristol_type, amount,
  colour, urgency, pain, straining, incomplete, blood, mucus,
  duration_seconds, notes, created_at, updated_at`;

const toIso = (value: Date | string): string => new Date(value).toISOString();

const mapRow = (row: RawRow): BowelMovementResponse => ({
  ...row,
  occurred_at: toIso(row.occurred_at),
  created_at: toIso(row.created_at),
  updated_at: toIso(row.updated_at),
});

type Client = Awaited<ReturnType<typeof getClient>>;

async function withClient<T>(
  userId: string,
  actingUserId: string,
  run: (client: Client) => Promise<T>
): Promise<T> {
  const client = await getClient(userId, actingUserId);
  try {
    return await run(client);
  } finally {
    client.release();
  }
}

async function withTransaction<T>(
  userId: string,
  actingUserId: string,
  run: (client: Client) => Promise<T>
): Promise<T> {
  return withClient(userId, actingUserId, async (client) => {
    await client.query('BEGIN');
    try {
      const result = await run(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });
}

/** A logged movement replaces a "no movement" mark on the same day. */
async function clearMarks(
  client: Client,
  userId: string,
  dates: string[]
): Promise<void> {
  if (dates.length === 0) return;
  await client.query(
    `DELETE FROM bowel_no_movement_days
      WHERE user_id = $1 AND entry_date = ANY($2::date[])`,
    [userId, dates]
  );
}

/** Saves a movement; a repeated `client_id` returns the saved one unchanged. */
async function createMovement(
  userId: string,
  actingUserId: string,
  data: CreateBowelMovementBody & { occurred_at: string }
): Promise<{ row: BowelMovementResponse; created: boolean }> {
  return withTransaction(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `INSERT INTO bowel_movements (
         user_id, entry_date, occurred_at, bristol_type, amount, colour,
         urgency, pain, straining, incomplete, blood, mucus,
         duration_seconds, notes, client_id,
         created_by_user_id, updated_by_user_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)
       ON CONFLICT (user_id, client_id) WHERE client_id IS NOT NULL
       DO NOTHING
       RETURNING ${COLUMNS}`,
      [
        userId,
        data.entry_date,
        data.occurred_at,
        data.bristol_type ?? null,
        data.amount ?? null,
        data.colour ?? null,
        data.urgency ?? null,
        data.pain ?? null,
        data.straining ?? 0,
        data.incomplete ?? false,
        data.blood ?? false,
        data.mucus ?? false,
        data.duration_seconds ?? null,
        data.notes ?? null,
        data.client_id ?? null,
        actingUserId,
      ]
    )) as { rows: RawRow[] };
    if (result.rows[0]) {
      await clearMarks(client, userId, [data.entry_date]);
      return { row: mapRow(result.rows[0]), created: true };
    }
    const existing = (await client.query(
      `SELECT ${COLUMNS} FROM bowel_movements
        WHERE user_id = $1 AND client_id = $2`,
      [userId, data.client_id]
    )) as { rows: RawRow[] };
    return { row: mapRow(existing.rows[0]!), created: false };
  });
}

const UPDATABLE_COLUMNS = [
  'entry_date',
  'occurred_at',
  'bristol_type',
  'amount',
  'colour',
  'urgency',
  'pain',
  'straining',
  'incomplete',
  'blood',
  'mucus',
  'duration_seconds',
  'notes',
] as const satisfies readonly (keyof UpdateBowelMovementBody)[];

/** Updates only the fields sent; `null` clears an optional field. */
async function updateMovement(
  userId: string,
  actingUserId: string,
  id: string,
  data: UpdateBowelMovementBody
): Promise<BowelMovementResponse | null> {
  const sets: string[] = [];
  const values: unknown[] = [userId, id, actingUserId];
  for (const column of UPDATABLE_COLUMNS) {
    if (data[column] === undefined) continue;
    values.push(data[column]);
    sets.push(`${column} = $${values.length}`);
  }
  return withTransaction(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `UPDATE bowel_movements SET
         ${[...sets, 'updated_by_user_id = $3', 'updated_at = NOW()'].join(',\n         ')}
       WHERE user_id = $1 AND id = $2
       RETURNING ${COLUMNS}`,
      values
    )) as { rows: RawRow[] };
    if (!result.rows[0]) return null;
    await clearMarks(client, userId, [result.rows[0].entry_date]);
    return mapRow(result.rows[0]);
  });
}

async function deleteMovement(
  userId: string,
  actingUserId: string,
  id: string
): Promise<boolean> {
  return withClient(userId, actingUserId, async (client) => {
    const result = await client.query(
      'DELETE FROM bowel_movements WHERE user_id = $1 AND id = $2',
      [userId, id]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/** Newest first. */
async function getMovementsRange(
  userId: string,
  actingUserId: string,
  startDate: string,
  endDate: string
): Promise<BowelMovementResponse[]> {
  return withClient(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `SELECT ${COLUMNS} FROM bowel_movements
        WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3
        ORDER BY entry_date DESC, occurred_at DESC`,
      [userId, startDate, endDate]
    )) as { rows: RawRow[] };
    return result.rows.map(mapRow);
  });
}

async function getMovementsByIds(
  userId: string,
  actingUserId: string,
  ids: string[]
): Promise<BowelMovementResponse[]> {
  return withClient(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `SELECT ${COLUMNS} FROM bowel_movements
        WHERE user_id = $1 AND id = ANY($2::uuid[])`,
      [userId, ids]
    )) as { rows: RawRow[] };
    return result.rows.map(mapRow);
  });
}

/** The latest movement on or before a day. */
async function getLastMovement(
  userId: string,
  actingUserId: string,
  onOrBefore: string
): Promise<BowelMovementResponse | null> {
  return withClient(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `SELECT ${COLUMNS} FROM bowel_movements
        WHERE user_id = $1 AND entry_date <= $2
        ORDER BY entry_date DESC, occurred_at DESC
        LIMIT 1`,
      [userId, onOrBefore]
    )) as { rows: RawRow[] };
    return result.rows[0] ? mapRow(result.rows[0]) : null;
  });
}

async function getNoMovementDays(
  userId: string,
  actingUserId: string,
  startDate: string,
  endDate: string
): Promise<string[]> {
  return withClient(userId, actingUserId, async (client) => {
    const result = (await client.query(
      `SELECT entry_date FROM bowel_no_movement_days
        WHERE user_id = $1 AND entry_date BETWEEN $2 AND $3`,
      [userId, startDate, endDate]
    )) as { rows: { entry_date: string }[] };
    return result.rows.map((row) => row.entry_date);
  });
}

/** Marks a day; false when the day already has a movement. */
async function markNoMovement(
  userId: string,
  actingUserId: string,
  date: string
): Promise<boolean> {
  return withTransaction(userId, actingUserId, async (client) => {
    const logged = await client.query(
      `SELECT 1 FROM bowel_movements
        WHERE user_id = $1 AND entry_date = $2 LIMIT 1`,
      [userId, date]
    );
    if ((logged.rowCount ?? 0) > 0) return false;
    await client.query(
      `INSERT INTO bowel_no_movement_days
         (user_id, entry_date, created_by_user_id, updated_by_user_id)
       VALUES ($1, $2, $3, $3)
       ON CONFLICT (user_id, entry_date) DO NOTHING`,
      [userId, date, actingUserId]
    );
    return true;
  });
}

async function unmarkNoMovement(
  userId: string,
  actingUserId: string,
  date: string
): Promise<void> {
  await withClient(userId, actingUserId, async (client) => {
    await client.query(
      `DELETE FROM bowel_no_movement_days
        WHERE user_id = $1 AND entry_date = $2`,
      [userId, date]
    );
  });
}

/** Symptom entries with a Bristol type that have no copy yet. Cycle entries stay. */
const IMPORTABLE = `FROM symptom_entries s
  WHERE s.user_id = $1
    AND s.bristol_type BETWEEN 1 AND 7
    AND s.source <> 'cycle'
    AND NOT EXISTS (
      SELECT 1 FROM bowel_movements b
       WHERE b.user_id = s.user_id AND b.source_symptom_entry_id = s.id
    )`;

async function countImportable(userId: string): Promise<number> {
  return withClient(userId, userId, async (client) => {
    const result = (await client.query(
      `SELECT COUNT(*)::int AS count ${IMPORTABLE}`,
      [userId]
    )) as { rows: { count: number }[] };
    return result.rows[0]?.count ?? 0;
  });
}

/** Copies them; the symptom entries are left as they are. */
async function importFromSymptoms(userId: string): Promise<number> {
  return withTransaction(userId, userId, async (client) => {
    const result = (await client.query(
      `INSERT INTO bowel_movements (
         user_id, entry_date, occurred_at, bristol_type, notes,
         source_symptom_entry_id, created_by_user_id, updated_by_user_id
       )
       SELECT s.user_id, s.entry_date, COALESCE(s.started_at, s.logged_at),
              s.bristol_type, s.context_text, s.id, $1, $1
       ${IMPORTABLE}
       ON CONFLICT DO NOTHING
       RETURNING entry_date`,
      [userId]
    )) as { rows: { entry_date: string }[] };
    await clearMarks(
      client,
      userId,
      result.rows.map((row) => row.entry_date)
    );
    return result.rows.length;
  });
}

export default {
  createMovement,
  updateMovement,
  deleteMovement,
  getMovementsRange,
  getMovementsByIds,
  getLastMovement,
  getNoMovementDays,
  markNoMovement,
  unmarkNoMovement,
  countImportable,
  importFromSymptoms,
};
