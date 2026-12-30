/**
 * Live location links against a migrated PostgreSQL: who can read or change
 * one, and that positions are gone after each way a share can end.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UpdateLiveShareBody } from '@workspace/shared';
import { endPool, getClient, getSystemClient } from '../db/poolManager.js';
import {
  createLiveShare,
  deleteExpiredLiveShares,
  deleteLiveShare,
  findLiveShareByTokenHash,
  finishLiveShare,
  updateLiveShare,
} from '../models/liveShareRepository.js';

async function isDbReachable(): Promise<boolean> {
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  const probe = new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
  const required =
    process.env.CI === 'true' || process.env.REQUIRE_TEST_DB === '1';
  try {
    await probe.connect();
    await probe.query('SELECT 1 FROM public.live_shares LIMIT 0');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}
const reachable = await isDbReachable();

async function system<Row extends pg.QueryResultRow = pg.QueryResultRow>(
  sql: string,
  values: unknown[] = []
): Promise<Row[]> {
  const client: pg.PoolClient = await getSystemClient();
  try {
    return (await client.query<Row>(sql, values)).rows;
  } finally {
    client.release();
  }
}

const owner = randomUUID();
const other = randomUUID();
const newHash = () =>
  (randomUUID() + randomUUID()).replaceAll('-', '').slice(0, 64);

const at = (lat: number, on_trail = true): UpdateLiveShareBody => ({
  activity: 'run',
  position: { lat, lon: 4.9 },
  position_age_seconds: 0,
  on_trail,
  paused: false,
  elapsed_seconds: 60,
  distance_meters: 200,
});

async function share(showTrail = false) {
  const tokenHash = newHash();
  const { id } = await createLiveShare(owner, {
    tokenHash,
    activity: 'run',
    hours: 4,
    showTrail,
  });
  return { id, tokenHash };
}

describe.skipIf(!reachable)('live shares', () => {
  beforeAll(async () => {
    for (const id of [owner, other]) {
      await system(
        `INSERT INTO "user" (id, name, email, email_verified)
         VALUES ($1, 'Test', $2, TRUE)`,
        [id, `live-${id}@example.com`]
      );
    }
  });

  afterAll(async () => {
    await system('UPDATE global_settings SET enable_live_sharing = TRUE');
    await system('DELETE FROM "user" WHERE id = ANY($1::uuid[])', [
      [owner, other],
    ]);
    await endPool();
  });

  it('keeps only the newest position while the trail is off', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, at(52.1));
    await updateLiveShare(owner, id, at(52.2));
    expect(await findLiveShareByTokenHash(tokenHash)).toMatchObject({
      lat: 52.2,
      lon: 4.9,
      trail: [],
      elapsed_seconds: 60,
      distance_meters: 200,
    });
  });

  it('keeps the age of the position when an update brings no newer one', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, {
      ...at(52.1),
      position_age_seconds: 300,
    });
    await updateLiveShare(owner, id, {
      ...at(0),
      position: null,
      paused: true,
    });
    const row = await findLiveShareByTokenHash(tokenHash);
    expect(row).toMatchObject({ lat: 52.1, paused: true });
    expect(row?.seconds_since_update).toBeGreaterThanOrEqual(300);
  });

  it('adds only positions away from the start to the trail', async () => {
    const { id, tokenHash } = await share(true);
    await updateLiveShare(owner, id, at(52.1, false));
    await updateLiveShare(owner, id, at(52.2));
    await updateLiveShare(owner, id, at(52.2));
    await updateLiveShare(owner, id, at(52.3));
    expect((await findLiveShareByTokenHash(tokenHash))?.trail).toEqual([
      { lat: 52.2, lon: 4.9 },
      { lat: 52.3, lon: 4.9 },
    ]);
  });

  it('does not let one person touch another person’s share', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, at(52.1));
    expect(await updateLiveShare(other, id, at(10))).toBe(false);
    await finishLiveShare(other, id);
    await deleteLiveShare(other, id);
    expect(await findLiveShareByTokenHash(tokenHash)).toMatchObject({
      lat: 52.1,
      ended: false,
    });

    const client: pg.PoolClient = await getClient(other);
    try {
      const { rows } = await client.query('SELECT id FROM live_shares');
      expect(rows).toEqual([]);
    } finally {
      client.release();
    }
  });

  it('hides the table from the read-only SQL of the AI tools', async () => {
    const { id } = await share();
    const client: pg.PoolClient = await getClient(owner);
    try {
      const read = 'SELECT id FROM live_shares WHERE id = $1';
      expect((await client.query(read, [id])).rows).toHaveLength(1);
      await client.query('BEGIN READ ONLY');
      expect((await client.query(read, [id])).rows).toEqual([]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('erases the position when the recording ends, and takes no more', async () => {
    const { id, tokenHash } = await share(true);
    await updateLiveShare(owner, id, at(52.1));
    await finishLiveShare(owner, id);
    // One that was still on its way must not bring the position back.
    expect(await updateLiveShare(owner, id, at(52.2))).toBe(false);
    expect(await findLiveShareByTokenHash(tokenHash)).toMatchObject({
      ended: true,
      lat: null,
      lon: null,
      trail: [],
      distance_meters: null,
      elapsed_seconds: null,
    });
  });

  it('deletes everything when sharing is stopped', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, at(52.1));
    await deleteLiveShare(owner, id);
    expect(await findLiveShareByTokenHash(tokenHash)).toBeNull();
    expect(
      await system('SELECT id FROM live_shares WHERE id = $1', [id])
    ).toEqual([]);
  });

  it('stops at the limit by itself, and the cleanup deletes the row', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, at(52.1));
    // As after a crash: nothing ever told the server the recording ended.
    await system(
      'UPDATE live_shares SET expires_at = now() - make_interval(secs => 1) WHERE id = $1',
      [id]
    );
    expect(await findLiveShareByTokenHash(tokenHash)).toBeNull();
    expect(await updateLiveShare(owner, id, at(52.2))).toBe(false);
    await deleteExpiredLiveShares();
    expect(
      await system('SELECT id FROM live_shares WHERE id = $1', [id])
    ).toEqual([]);
  });

  it('ends an earlier link that was still running', async () => {
    const first = await share();
    await updateLiveShare(owner, first.id, at(52.1));
    const second = await share();
    expect(await findLiveShareByTokenHash(first.tokenHash)).toBeNull();
    expect(await findLiveShareByTokenHash(second.tokenHash)).not.toBeNull();
  });

  it('hides and deletes every link once an admin turns sharing off', async () => {
    const { id, tokenHash } = await share();
    await updateLiveShare(owner, id, at(52.1));
    await system('UPDATE global_settings SET enable_live_sharing = FALSE');
    expect(await findLiveShareByTokenHash(tokenHash)).toBeNull();
    await deleteExpiredLiveShares();
    expect(
      await system('SELECT id FROM live_shares WHERE id = $1', [id])
    ).toEqual([]);
  });
});
