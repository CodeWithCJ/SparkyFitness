/**
 * The strength a dose was logged with, against a migrated PostgreSQL, and the medication
 * markers a report keeps when an app from before them saves it.
 *
 * Skipped when no database is reachable, like the other integration tests.
 */
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SYNCED_MEDICATION_SOURCE,
  type SaveCustomReportBody,
} from '@workspace/shared';
import { endPool } from '../db/poolManager.js';
import {
  createCustomReport,
  updateCustomReport,
} from '../models/customReportRepository.js';
import medicationEntryRepository, {
  type SyncedMedicationEntryInput,
} from '../models/medicationEntryRepository.js';

const userId = randomUUID();
const medicationId = randomUUID();

function client() {
  return new pg.Client({
    host: process.env.SPARKY_FITNESS_DB_HOST,
    port: Number(process.env.SPARKY_FITNESS_DB_PORT) || 5432,
    database: process.env.SPARKY_FITNESS_DB_NAME,
    user: process.env.SPARKY_FITNESS_DB_USER,
    password: process.env.SPARKY_FITNESS_DB_PASSWORD,
    connectionTimeoutMillis: 2000,
  });
}

async function isDbReachable(): Promise<boolean> {
  // CI provisions the database for this file: a missing host or a failed probe
  // is a failure there, not a reason to skip.
  const required = process.env.REQUIRE_TEST_DB === '1';
  if (!process.env.SPARKY_FITNESS_DB_HOST) {
    if (required) {
      throw new Error('REQUIRE_TEST_DB=1 needs SPARKY_FITNESS_DB_HOST.');
    }
    return false;
  }
  const probe = client();
  try {
    await probe.connect();
    await probe.query('SELECT 1 FROM public.medication_entries LIMIT 0');
    return true;
  } catch (error) {
    if (required) throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const reachable = await isDbReachable();

describe.skipIf(!reachable)('dose strength snapshot (PostgreSQL)', () => {
  let db: pg.Client;
  const setStrength = (value: number | null, unit: string | null) =>
    db.query(
      'UPDATE medications SET strength_value = $2, strength_unit = $3 WHERE id = $1',
      [medicationId, value, unit]
    );
  const strengthOf = async (id: string) => {
    const { rows } = await db.query(
      `SELECT strength_value_snapshot::float AS value, strength_unit_snapshot AS unit
         FROM medication_entries WHERE id = $1`,
      [id]
    );
    return rows[0];
  };

  beforeAll(async () => {
    db = client();
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
      [userId, `strength-${userId}@example.test`]
    );
    await db.query(
      `INSERT INTO medications (id, user_id, name, dose_amount, dose_unit, strength_value, strength_unit)
       VALUES ($1, $2, 'Test tablet', 1, 'tablet', 10, 'mg')`,
      [medicationId, userId]
    );
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = $1', [userId]);
    await db.end();
    await endPool();
  });

  it('keeps the strength of the day it was logged, for logged and synced doses', async () => {
    // A dose taken after the medication's last edit; the edit is the setup above.
    const now = new Date();
    const synced: SyncedMedicationEntryInput = {
      medication_id: medicationId,
      status: 'taken',
      taken_at: now.toISOString(),
      scheduled_for: null,
      entry_date: now.toISOString().slice(0, 10),
      med_name_snapshot: 'Test tablet',
      dose_amount_snapshot: 1,
      dose_amount_from_provider: true,
      dose_unit_snapshot: 'tablet',
      dose_unit_from_provider: false,
      nutrients_snapshot: null,
      notes: null,
      source: SYNCED_MEDICATION_SOURCE,
      source_id: randomUUID(),
    };
    const logged = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: '2026-01-01T08:00:00Z',
      entry_date: '2026-01-01',
    });
    const first = await medicationEntryRepository.upsertSyncedEntry(
      userId,
      synced
    );
    await setStrength(20, 'mg');
    const again = await medicationEntryRepository.upsertSyncedEntry(
      userId,
      synced
    );
    const later = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: '2026-01-03T08:00:00Z',
      entry_date: '2026-01-03',
    });

    expect(again.id).toBe(first.id);
    expect(await strengthOf(logged.id)).toEqual({ value: 10, unit: 'mg' });
    expect(await strengthOf(first.id)).toEqual({ value: 10, unit: 'mg' });
    expect(await strengthOf(later.id)).toEqual({ value: 20, unit: 'mg' });
  });

  it('gives a synced dose older than the last edit no strength, rather than the current one', async () => {
    const old = await medicationEntryRepository.upsertSyncedEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: '2026-01-02T08:00:00Z',
      scheduled_for: null,
      entry_date: '2026-01-02',
      med_name_snapshot: 'Test tablet',
      dose_amount_snapshot: 1,
      dose_amount_from_provider: true,
      dose_unit_snapshot: 'tablet',
      dose_unit_from_provider: false,
      nutrients_snapshot: null,
      notes: null,
      source: SYNCED_MEDICATION_SOURCE,
      source_id: randomUUID(),
    });
    expect(await strengthOf(old.id)).toEqual({ value: null, unit: null });
  });

  it('keeps the strength for a dose taken before an unrelated medication edit', async () => {
    await setStrength(30, 'mg');
    const taken = new Date(Date.now() + 1000);
    await db.query(
      'UPDATE medications SET strength_changed_at = $2 WHERE id = $1',
      [medicationId, new Date(taken.getTime() - 60_000)]
    );
    // Metadata writes such as a sync of the same medication move updated_at only.
    await db.query('UPDATE medications SET notes = $2 WHERE id = $1', [
      medicationId,
      'synced',
    ]);
    const kept = await medicationEntryRepository.upsertSyncedEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: taken.toISOString(),
      scheduled_for: null,
      entry_date: taken.toISOString().slice(0, 10),
      med_name_snapshot: 'Test tablet',
      dose_amount_snapshot: 1,
      dose_amount_from_provider: true,
      dose_unit_snapshot: 'tablet',
      dose_unit_from_provider: false,
      nutrients_snapshot: null,
      notes: null,
      source: SYNCED_MEDICATION_SOURCE,
      source_id: randomUUID(),
    });
    expect(await strengthOf(kept.id)).toEqual({ value: 30, unit: 'mg' });
  });

  it('leaves an unknown strength unknown when a logged dose joins an imported one', async () => {
    await setStrength(null, null);
    const imported = await medicationEntryRepository.upsertSyncedEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: '2026-02-01T08:00:00Z',
      scheduled_for: null,
      entry_date: '2026-02-01',
      med_name_snapshot: 'Test tablet',
      dose_amount_snapshot: 1,
      dose_amount_from_provider: true,
      dose_unit_snapshot: 'tablet',
      dose_unit_from_provider: false,
      nutrients_snapshot: null,
      notes: null,
      source: SYNCED_MEDICATION_SOURCE,
      source_id: randomUUID(),
    });
    await setStrength(5, 'mg');
    const merged = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      status: 'taken',
      taken_at: '2026-02-01T08:01:00Z',
      entry_date: '2026-02-01',
    });
    expect(merged.id).toBe(imported.id);
    expect(await strengthOf(imported.id)).toEqual({ value: null, unit: null });
  });

  it('gives a snoozed dose the strength of the day it is taken', async () => {
    const scheduleId = randomUUID();
    await db.query(
      `INSERT INTO medication_schedules (id, medication_id, user_id, schedule_type_id, time_of_day)
       VALUES ($1, $2, $3, 'daily', '08:00')`,
      [scheduleId, medicationId, userId]
    );
    await setStrength(10, 'mg');
    const snoozed = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      schedule_id: scheduleId,
      status: 'snoozed',
      taken_at: '2026-03-01T08:00:00Z',
      entry_date: '2026-03-01',
    });
    expect(await strengthOf(snoozed.id)).toEqual({ value: 10, unit: 'mg' });
    await setStrength(20, 'mg');
    const taken = await medicationEntryRepository.createEntry(userId, {
      medication_id: medicationId,
      schedule_id: scheduleId,
      status: 'taken',
      entry_date: '2026-03-01',
    });
    expect(taken.id).toBe(snoozed.id);
    expect(await strengthOf(taken.id)).toEqual({ value: 20, unit: 'mg' });
  });

  it('keeps report markers an older app leaves out and clears them on request', async () => {
    const body = (medicationIds?: string[]): SaveCustomReportBody => ({
      name: 'Marked',
      config: {
        version: 1,
        bucket: 'day',
        series: [],
        ...(medicationIds ? { medicationIds } : {}),
      },
    });
    const { id } = await createCustomReport(userId, body([medicationId]));
    const idsAfter = async (next: SaveCustomReportBody) =>
      (await updateCustomReport(userId, id, next))?.config.medicationIds;
    expect(await idsAfter(body())).toEqual([medicationId]);
    expect(await idsAfter(body([]))).toEqual([]);
    expect(await idsAfter(body())).toEqual([]);
  });
});
