import type {
  CustomRunProgramInput,
  RaceDistance,
  RaceLevel,
  PlannedSeason,
  SeasonBlock,
  SeasonBlockResponse,
  UpsertRunGoalsBody,
  UpsertRunProgramBody,
} from '@workspace/shared';
import { customProgramId } from '@workspace/shared';
import { getClient } from '../db/poolManager.js';
import { upsertRunGoalsWith } from './runGoalRepository.js';
import { lockTrainingInTransaction } from '../utils/trainingLocks.js';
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
function mapSeason(rows: Row[]): PlannedSeason | null {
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
): Promise<PlannedSeason | null> {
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

export async function getSeason(userId: string): Promise<PlannedSeason | null> {
  const client = await getClient(userId);
  try {
    return await readSeason(client, userId);
  } finally {
    client.release();
  }
}

/** Writes blocks after the ones at the first `offset` places. */
async function insertBlocks(
  client: Client,
  userId: string,
  season: {
    distance: RaceDistance;
    level: RaceLevel;
    blocks: readonly SeasonBlock[];
    liftingDays: readonly number[];
  },
  offset = 0
): Promise<void> {
  for (const [index, block] of season.blocks.entries()) {
    const race = block.kind === 'race';
    await client.query(
      `INSERT INTO training_blocks
         (user_id, position, kind, program_id, race_distance, start_level,
          start_date, end_date, run_days, lifting_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::smallint[], $10::smallint[])`,
      [
        userId,
        offset + index,
        block.kind,
        block.programId,
        race ? season.distance : null,
        race ? season.level : null,
        block.startDay,
        block.endDay,
        block.runDays,
        block.liftingDays ?? season.liftingDays,
      ]
    );
  }
}

/**
 * Saves a season in place of the one there is, and the race goals that go
 * with it in the same transaction: both are saved or neither. The race name
 * is kept only for the same race day, judged on the row this write updates.
 */
export async function replaceSeason(
  userId: string,
  season: Parameters<typeof insertBlocks>[2],
  goals?: UpsertRunGoalsBody
): Promise<void> {
  await inTransaction(userId, async (client) => {
    await client.query('DELETE FROM training_blocks WHERE user_id = $1', [
      userId,
    ]);
    await insertBlocks(client, userId, season);
    if (goals) {
      // A row to lock, so the decision below reads the one that is updated.
      await client.query(
        `INSERT INTO run_goals (user_id) VALUES ($1)
         ON CONFLICT ON CONSTRAINT uq_run_goals_user DO NOTHING`,
        [userId]
      );
      const current = await client.query(
        `SELECT to_char(race_date, 'YYYY-MM-DD') AS race_day
           FROM run_goals WHERE user_id = $1 FOR UPDATE`,
        [userId]
      );
      const sameRace = current.rows[0]?.race_day === goals.race_date;
      await upsertRunGoalsWith(client, userId, {
        ...goals,
        ...(!sameRace && { race_name: null }),
      });
    }
  });
}

/** Removes the season; a program already started keeps running. */
export async function deleteSeason(userId: string): Promise<void> {
  await inTransaction(userId, (client) =>
    client.query('DELETE FROM training_blocks WHERE user_id = $1', [userId])
  );
}

/**
 * Puts other blocks in place of the ones still to come. False when those are
 * no longer the ones named, so a change never undoes a start or a skip.
 */
export async function replaceWaitingBlocks(
  userId: string,
  waiting: readonly string[],
  blocksFor: (season: PlannedSeason) => readonly SeasonBlock[]
): Promise<boolean> {
  return inTransaction(userId, async (client) => {
    const season = await readSeason(client, userId);
    const current = season?.blocks.filter((b) => b.status === 'waiting') ?? [];
    if (
      !season ||
      current.length === 0 ||
      current.map((b) => b.id).join() !== waiting.join()
    ) {
      return false;
    }
    const blocks = blocksFor(season);
    await client.query(
      "DELETE FROM training_blocks WHERE user_id = $1 AND status = 'waiting'",
      [userId]
    );
    // Blocks are started and skipped in order, so the kept ones come first.
    await insertBlocks(
      client,
      userId,
      {
        distance: season.race_distance,
        level: season.level,
        blocks,
        // As the race block had them, for a block that names none.
        liftingDays: current.at(-1)!.lifting_days,
      },
      season.blocks.length - current.length
    );
    return true;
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
  programFor: (
    block: SeasonBlockResponse,
    season: PlannedSeason
  ) => BlockProgram
): Promise<SeasonBlockResponse | null> {
  return inTransaction(userId, async (client) => {
    // The lock every other change to the run program takes, so none of them
    // saves against the program this start is about to replace.
    await lockTrainingInTransaction(client, userId);
    const season = await readSeason(client, userId, 'FOR UPDATE');
    const block = season?.blocks.find((b) => b.status === 'waiting');
    if (!season || block?.id !== id) return null;
    const { custom, program } = programFor(block, season);
    const programId = custom
      ? customProgramId(
          (await createCustomRunProgramWith(client, userId, custom)).id
        )
      : (program.program_id ?? '');
    // A block starts a fresh program: the same one already running would
    // otherwise keep its adjusted workouts, efforts and completed days.
    await client.query(
      'DELETE FROM run_programs WHERE user_id = $1 AND program_id = $2',
      [userId, programId]
    );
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

/**
 * Runs `work` under the season lock, unless a later block has started with
 * lifting days of its own. Null then, so what the earlier block sets besides
 * its program never overwrites the later block's days.
 */
export async function whileLatestStart<T>(
  userId: string,
  id: string,
  work: () => Promise<T>
): Promise<T | null> {
  return inTransaction(userId, async (client) => {
    const season = await readSeason(client, userId);
    const started = season?.blocks.filter((b) => b.status === 'started') ?? [];
    const at = started.findIndex((b) => b.id === id);
    // A season removed or replaced since has nothing to hand over.
    if (at < 0) return null;
    const overtaken = started
      .slice(at + 1)
      .some((b) => b.lifting_days.length > 0);
    return overtaken ? null : work();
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
