import type {
  CustomRunProgramInput,
  RaceDistance,
  RaceLevel,
  Season,
  SeasonBlock,
  SeasonBlockResponse,
  UpdateSeasonBlockBody,
  UpsertRunProgramBody,
} from '@workspace/shared';
import { customProgramId } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import {
  createCustomRunProgramWith,
  upsertRunProgramWith,
  type Client,
} from './runProgramRepository.js';

/** The dates as YYYY-MM-DD text: the driver would turn a DATE into a JS Date. */
const COLUMNS = `id, kind, program_id, race_distance, start_level, run_days,
  lifting_days, status, started_program_id,
  to_char(start_date, 'YYYY-MM-DD') AS start_day,
  to_char(end_date, 'YYYY-MM-DD') AS end_day`;

interface Row {
  id: string;
  kind: SeasonBlockResponse['kind'];
  program_id: string | null;
  race_distance: RaceDistance | null;
  start_level: RaceLevel | null;
  run_days: number[];
  lifting_days: number[];
  status: SeasonBlockResponse['status'];
  started_program_id: string | null;
  start_day: string;
  end_day: string;
}

const mapBlock = (row: Row): SeasonBlockResponse => ({
  id: row.id,
  kind: row.kind,
  program_id: row.program_id,
  start_date: row.start_day,
  end_date: row.end_day,
  run_days: row.run_days.map(Number),
  lifting_days: row.lifting_days.map(Number),
  status: row.status,
  started_program_id: row.started_program_id,
});

/** Null when the person has none. */
function mapSeason(rows: Row[]): Season | null {
  const race = rows.at(-1);
  if (!race?.race_distance || !race.start_level) return null;
  return {
    race_date: race.end_day,
    race_distance: race.race_distance,
    level: race.start_level,
    blocks: rows.map(mapBlock),
  };
}

async function readSeason(
  client: Client,
  userId: string,
  lock = ''
): Promise<Season | null> {
  const result = await client.query(
    `SELECT ${COLUMNS} FROM training_blocks
      WHERE user_id = $1 ORDER BY position ${lock}`,
    [userId]
  );
  return mapSeason(result.rows as Row[]);
}

async function inTransaction<T>(
  userId: string,
  work: (client: Client) => Promise<T>
): Promise<T> {
  const client = await getClient(userId);
  try {
    await client.query('BEGIN');
    // One change to a person's season at a time, a replacement included: it
    // takes the old rows away, so locking them alone would not be enough.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
      `training_blocks:${userId}`,
    ]);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function getSeason(userId: string): Promise<Season | null> {
  const client = await getClient(userId);
  try {
    return await readSeason(client, userId);
  } finally {
    client.release();
  }
}

/** Saves a season in place of the one there is. */
export async function replaceSeason(
  userId: string,
  season: {
    distance: RaceDistance;
    level: RaceLevel;
    blocks: readonly SeasonBlock[];
    liftingDays: readonly number[];
  }
): Promise<void> {
  await inTransaction(userId, async (client) => {
    await client.query('DELETE FROM training_blocks WHERE user_id = $1', [
      userId,
    ]);
    for (const [position, block] of season.blocks.entries()) {
      const race = block.kind === 'race';
      await client.query(
        `INSERT INTO training_blocks
           (user_id, position, kind, program_id, race_distance, start_level,
            start_date, end_date, run_days, lifting_days)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::smallint[], $10::smallint[])`,
        [
          userId,
          position,
          block.kind,
          block.programId,
          race ? season.distance : null,
          race ? season.level : null,
          block.startDay,
          block.endDay,
          block.runDays,
          season.liftingDays,
        ]
      );
    }
  });
}

/** Removes the season; a program already started keeps running. */
export async function deleteSeason(userId: string): Promise<void> {
  await inTransaction(userId, (client) =>
    client.query('DELETE FROM training_blocks WHERE user_id = $1', [userId])
  );
}

/** Changes a waiting block's days. False when there is no such block. */
export async function updateWaitingBlock(
  userId: string,
  id: string,
  { run_days, lifting_days }: UpdateSeasonBlockBody
): Promise<boolean> {
  return inTransaction(userId, async (client) => {
    const result = await client.query(
      `UPDATE training_blocks SET
         run_days = COALESCE($3::smallint[], run_days),
         lifting_days = COALESCE($4::smallint[], lifting_days),
         updated_at = NOW()
       WHERE user_id = $1 AND id = $2 AND status = 'waiting'`,
      [userId, id, run_days ?? null, lifting_days ?? null]
    );
    return (result.rowCount ?? 0) > 0;
  });
}

/**
 * Skips a waiting block that is not the race and is the next one to come.
 * False when it is not.
 */
export async function skipBlock(userId: string, id: string): Promise<boolean> {
  return inTransaction(userId, async (client) => {
    const season = await readSeason(client, userId);
    const next = season?.blocks.find((b) => b.status === 'waiting');
    if (next?.id !== id || next.kind === 'race') return false;
    await client.query(
      `UPDATE training_blocks SET status = 'skipped', updated_at = NOW()
        WHERE user_id = $1 AND id = $2`,
      [userId, id]
    );
    return true;
  });
}

/** What starting a block makes of the run program. */
export interface BlockProgram {
  /** Saved as one of the person's own programs first, for the race block. */
  custom?: CustomRunProgramInput;
  program: Omit<UpsertRunProgramBody, 'program_id'> & { program_id?: string };
}

/**
 * Starts a block: its program becomes the run program and the block is marked,
 * together or not at all. Null when it is not the next one waiting, so a
 * repeated request starts nothing twice.
 */
export async function startBlock(
  userId: string,
  id: string,
  programFor: (block: SeasonBlockResponse, season: Season) => BlockProgram
): Promise<SeasonBlockResponse | null> {
  return inTransaction(userId, async (client) => {
    const season = await readSeason(client, userId, 'FOR UPDATE');
    const block = season?.blocks.find((b) => b.status === 'waiting');
    if (!season || block?.id !== id) return null;
    const { custom, program } = programFor(block, season);
    const programId = custom
      ? customProgramId(
          (await createCustomRunProgramWith(client, userId, custom)).id
        )
      : (program.program_id ?? '');
    await upsertRunProgramWith(client, userId, {
      ...program,
      program_id: programId,
    });
    await client.query(
      `UPDATE training_blocks
          SET status = 'started', started_program_id = $3, updated_at = NOW()
        WHERE user_id = $1 AND id = $2`,
      [userId, id, programId]
    );
    return { ...block, status: 'started', started_program_id: programId };
  });
}

/** The person's active rotating plans on a day; most have one or none. */
export async function getRotatingPlans(
  userId: string,
  day: string
): Promise<{ id: string; name: string; training_days: number[] }[]> {
  const client = await getClient(userId);
  try {
    const result = await client.query(
      `SELECT id, plan_name, training_days FROM workout_plan_templates
        WHERE user_id = $1 AND is_active = TRUE
          AND schedule_type = 'sequential'
          AND start_date <= $2::date
          AND (end_date IS NULL OR end_date >= $2::date)
        ORDER BY id LIMIT 2`,
      [userId, day]
    );
    return result.rows.map(
      (row: {
        id: number;
        plan_name: string;
        training_days: number[] | null;
      }) => ({
        id: String(row.id),
        name: row.plan_name,
        training_days: (row.training_days ?? []).map(Number),
      })
    );
  } finally {
    client.release();
  }
}
