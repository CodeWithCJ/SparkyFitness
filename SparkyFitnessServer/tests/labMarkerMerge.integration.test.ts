/**
 * Merging lab markers moves every result onto the target, deletes the user's
 * own source markers and saves each source as an alias, so a later import of
 * the same name lands on the target instead of creating the duplicate again
 * (#4045). Results also carry a fasting flag.
 *
 * Skipped unless a test database is reachable.
 */

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  createLabMarker,
  createLabResult,
  deleteLabMarkerAlias,
  deleteLabMarkerName,
  importLabReport,
  listLabMarkerAliases,
  listLabMarkerNames,
  listLabMarkers,
  listLabResults,
  mergeLabMarkers,
  setLabMarkerName,
  updateLabMarker,
  updateLabResult,
} from '../models/labResultRepository.js';

function ownerClient() {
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
  if (process.env.SKIP_RLS_MATRIX === '1') return false;
  if (!process.env.SPARKY_FITNESS_DB_HOST) return false;
  if (!/(^|[_-])test([_-]|$)/i.test(process.env.SPARKY_FITNESS_DB_NAME ?? ''))
    return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

afterAll(async () => {
  if (RUN) await endPool();
});

describe.runIf(RUN)('lab marker merge, aliases and fasting', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const otherUserId = randomUUID();

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const id of [userId, otherUserId]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `lab-merge-${id}@example.test`]
      );
    }
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [userId, otherUserId],
    ]);
    await db.end();
  });

  const reset = async () => {
    await db.query('DELETE FROM public.lab_reports WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.lab_results WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.lab_marker_aliases WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.lab_marker_names WHERE user_id = $1', [
      userId,
    ]);
    await db.query('DELETE FROM public.lab_markers WHERE user_id = $1', [
      userId,
    ]);
  };

  const importCholesterol = (name: string, date: string, value: number) =>
    importLabReport(userId, {
      lab_name: 'Quest',
      entry_date: date,
      results: [
        name === 'builtin'
          ? {
              marker_key: 'total_cholesterol',
              value_numeric: value,
              unit: 'mg/dL',
            }
          : { marker_name: name, value_numeric: value, unit: 'mg/dL' },
      ],
    });

  it('previews a merge without changing anything', async () => {
    await reset();
    await importCholesterol('F CHOLESTEROL, TOTAL', '2024-03-01', 190);
    await importCholesterol('F CHOLESTEROL, TOTAL', '2025-03-01', 185);
    await importCholesterol('builtin', '2025-03-01', 180);
    const [old] = await listLabMarkers(userId);

    const preview = await mergeLabMarkers(userId, {
      target: { marker_key: 'total_cholesterol' },
      sources: [{ custom_marker_id: old.id }],
      dry_run: true,
    });

    expect(preview).toEqual({
      dry_run: true,
      moved: 2,
      deleted_markers: 1,
      unit_conflicts: [],
      same_day: [{ entry_date: '2025-03-01', count: 2 }],
    });
    expect(await listLabMarkers(userId)).toHaveLength(1);
    expect(await listLabMarkerAliases(userId)).toEqual([]);
  });

  it('moves the results, deletes the source and remembers its name', async () => {
    const [old] = await listLabMarkers(userId);
    const merged = await mergeLabMarkers(userId, {
      target: { marker_key: 'total_cholesterol' },
      sources: [{ custom_marker_id: old.id }],
      dry_run: false,
    });

    expect(merged?.moved).toBe(2);
    expect(await listLabMarkers(userId)).toEqual([]);
    const results = await listLabResults(userId, {
      markerKey: 'total_cholesterol',
      limit: 100,
    });
    expect(results).toHaveLength(3);
    const aliases = await listLabMarkerAliases(userId);
    expect(aliases).toHaveLength(1);
    expect(aliases[0]).toMatchObject({
      alias_name: 'F CHOLESTEROL, TOTAL',
      marker_key: 'total_cholesterol',
      custom_marker_id: null,
    });
  });

  it('saves a later import of the merged name to the target', async () => {
    const saved = await importCholesterol(
      'f cholesterol, total',
      '2026-03-01',
      175
    );

    expect(saved.results[0].marker_key).toBe('total_cholesterol');
    expect(saved.results[0].custom_marker_id).toBeNull();
    expect(await listLabMarkers(userId)).toEqual([]);
  });

  it('saves a typed result with the merged name to the target', async () => {
    const created = await createLabResult(userId, {
      custom_marker_name: 'F Cholesterol, Total',
      entry_date: '2026-04-01',
      value_numeric: 170,
      unit: 'mg/dL',
      source: 'manual',
    });

    expect(created?.marker_key).toBe('total_cholesterol');
    expect(await listLabMarkers(userId)).toEqual([]);
  });

  it('forgets the alias when a marker is given that name on purpose', async () => {
    await createLabMarker(userId, {
      name: 'F Cholesterol, Total',
      unit: 'mg/dL',
    });

    expect(await listLabMarkerAliases(userId)).toEqual([]);
  });

  it('merges a built-in marker into a custom one and redirects it', async () => {
    await reset();
    await importCholesterol('builtin', '2025-01-01', 200);
    const mine = await createLabMarker(userId, {
      name: 'My cholesterol',
      unit: 'mmol/L',
    });

    const merged = await mergeLabMarkers(userId, {
      target: { custom_marker_id: mine.id },
      sources: [{ marker_key: 'total_cholesterol' }],
      dry_run: false,
    });

    expect(merged).toMatchObject({
      moved: 1,
      deleted_markers: 0,
      unit_conflicts: [{ unit: 'mg/dL', count: 1 }],
    });
    const saved = await importCholesterol('builtin', '2026-01-01', 190);
    expect(saved.results[0].custom_marker_id).toBe(mine.id);
    expect(saved.results[0].marker_key).toBeNull();
  });

  it('points older aliases at the new target when their target is merged', async () => {
    const [mine] = await listLabMarkers(userId);
    const next = await createLabMarker(userId, {
      name: 'Cholesterol (all)',
      unit: '',
    });

    await mergeLabMarkers(userId, {
      target: { custom_marker_id: next.id },
      sources: [{ custom_marker_id: mine.id }],
      dry_run: false,
    });

    const aliases = await listLabMarkerAliases(userId);
    expect(
      aliases.map((a) => a.alias_name ?? a.alias_marker_key).sort()
    ).toEqual(['My cholesterol', 'total_cholesterol']);
    expect(aliases.every((a) => a.custom_marker_id === next.id)).toBe(true);
  });

  it('drops an alias of the target itself when a built-in is merged back', async () => {
    const [next] = await listLabMarkers(userId);
    await mergeLabMarkers(userId, {
      target: { marker_key: 'total_cholesterol' },
      sources: [{ custom_marker_id: next.id }],
      dry_run: false,
    });

    const aliases = await listLabMarkerAliases(userId);
    expect(
      aliases.some((a) => a.alias_marker_key === 'total_cholesterol')
    ).toBe(false);
    expect(aliases.every((a) => a.marker_key === 'total_cholesterol')).toBe(
      true
    );
    const id = aliases[0].id;
    expect(await deleteLabMarkerAlias(userId, id)).toBe(true);
    expect(await deleteLabMarkerAlias(userId, id)).toBe(false);
  });

  it("refuses another person's marker and changes nothing", async () => {
    await reset();
    const theirs = await createLabMarker(otherUserId, {
      name: 'Theirs',
      unit: '',
    });
    const mine = await createLabMarker(userId, { name: 'Mine', unit: '' });

    const merged = await mergeLabMarkers(userId, {
      target: { custom_marker_id: mine.id },
      sources: [{ custom_marker_id: theirs.id }],
      dry_run: false,
    });

    expect(merged).toBeNull();
    expect(await listLabMarkers(otherUserId)).toHaveLength(1);
  });

  it('renames a custom marker', async () => {
    const [mine] = await listLabMarkers(userId);
    const renamed = await updateLabMarker(userId, mine.id, {
      name: 'Total cholesterol (old lab)',
    });
    expect(renamed?.name).toBe('Total cholesterol (old lab)');
  });

  it('lets only one concurrent rename claim a name across custom and built-in markers', async () => {
    await reset();
    const mine = await createLabMarker(userId, { name: 'Original', unit: '%' });

    // Allow both name checks to read, but hold back the writes. Without the
    // per-user lock both checks pass before either table has the new name.
    await db.query('BEGIN');
    let writes;
    let results;
    try {
      await db.query('LOCK TABLE lab_markers, lab_marker_names IN SHARE MODE');
      writes = Promise.allSettled([
        updateLabMarker(userId, mine.id, { name: 'A1C (Quest)' }),
        setLabMarkerName(userId, 'hba1c', 'A1C (QUEST)'),
      ]);
      await vi.waitFor(
        async () => {
          // Both writers are blocked by us, directly or via the first writer.
          const waiting = await db.query(`
            WITH blocked AS (
              SELECT pid FROM pg_locks
              WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
            )
            SELECT pid FROM blocked
            UNION
            SELECT pid FROM pg_locks
            WHERE NOT granted AND pg_blocking_pids(pid) && ARRAY(SELECT pid FROM blocked)
          `);
          expect(waiting.rowCount).toBe(2);
        },
        { timeout: 3000 }
      );
    } finally {
      await db.query('ROLLBACK');
      results = await writes;
    }
    expect(results?.filter((r) => r.status === 'rejected')).toMatchObject([
      { reason: { code: '23505' } },
    ]);
    const claimed = await db.query(
      `SELECT name FROM lab_markers WHERE user_id = $1 AND lower(name) = $2
       UNION ALL
       SELECT display_name FROM lab_marker_names WHERE user_id = $1 AND lower(display_name) = $2`,
      [userId, 'a1c (quest)']
    );
    expect(claimed.rowCount).toBe(1);
  });

  it('keeps the fasting flag: report default, per-result override, edits', async () => {
    await reset();
    const saved = await importLabReport(userId, {
      lab_name: 'Quest',
      entry_date: '2026-05-01',
      fasting: true,
      results: [
        { marker_key: 'fasting_glucose', value_numeric: 90, unit: 'mg/dL' },
        {
          marker_key: 'hba1c',
          value_numeric: 5.2,
          unit: '%',
          fasting: null,
        },
      ],
    });
    expect(saved.results.map((r) => r.fasting)).toEqual([true, null]);

    const typed = await createLabResult(userId, {
      marker_key: 'total_cholesterol',
      entry_date: '2026-05-02',
      value_numeric: 180,
      unit: 'mg/dL',
      source: 'manual',
    });
    expect(typed?.fasting).toBeNull();

    const edited = await updateLabResult(userId, typed!.id, { fasting: false });
    expect(edited?.fasting).toBe(false);
    const untouched = await updateLabResult(userId, typed!.id, { notes: 'x' });
    expect(untouched?.fasting).toBe(false);
  });

  it('moves one result to another marker and refuses a marker not owned', async () => {
    await reset();
    const saved = await importCholesterol('builtin', '2026-06-01', 190);
    const mine = await createLabMarker(userId, { name: 'Misc', unit: '' });
    const id = saved.results[0].id;

    const moved = await updateLabResult(userId, id, {
      custom_marker_id: mine.id,
    });
    expect(moved).toMatchObject({
      marker_key: null,
      custom_marker_id: mine.id,
    });
    expect(moved?.value_numeric).toBe(190);

    const back = await updateLabResult(userId, id, {
      marker_key: 'ldl',
    });
    expect(back).toMatchObject({ marker_key: 'ldl', custom_marker_id: null });

    const theirs = await createLabMarker(otherUserId, { name: 'X', unit: '' });
    expect(
      await updateLabResult(userId, id, { custom_marker_id: theirs.id })
    ).toBeNull();
    const [still] = await listLabResults(userId, {
      markerKey: 'ldl',
      limit: 10,
    });
    expect(still.id).toBe(id);
    await db.query('DELETE FROM public.lab_markers WHERE user_id = $1', [
      otherUserId,
    ]);
  });

  it('names a built-in marker and matches that name on import', async () => {
    await reset();
    const named = await setLabMarkerName(userId, 'hba1c', 'A1C (Quest)');
    expect(named).toMatchObject({
      marker_key: 'hba1c',
      display_name: 'A1C (Quest)',
    });
    expect(await listLabMarkerNames(userId)).toHaveLength(1);

    const saved = await importLabReport(userId, {
      lab_name: 'Quest',
      entry_date: '2026-06-02',
      results: [{ marker_name: 'a1c (quest)', value_numeric: 5.3, unit: '%' }],
    });
    expect(saved.results[0].marker_key).toBe('hba1c');
    expect(await listLabMarkers(userId)).toEqual([]);

    await expect(
      createLabMarker(userId, { name: 'A1C (QUEST)', unit: '%' })
    ).rejects.toMatchObject({ code: '23505' });

    await createLabMarker(userId, { name: 'Taken', unit: '' });
    await expect(
      setLabMarkerName(userId, 'ldl', 'taken')
    ).rejects.toMatchObject({ code: '23505' });

    expect(await deleteLabMarkerName(userId, 'hba1c')).toBe(true);
    expect(await listLabMarkerNames(userId)).toEqual([]);
  });

  it('turns a merged built-in marker’s own name into an alias of the target', async () => {
    await reset();
    await setLabMarkerName(userId, 'fasting_glucose', 'Morning sugar');
    await createLabResult(userId, {
      marker_key: 'fasting_glucose',
      entry_date: '2026-06-03',
      value_numeric: 91,
      unit: 'mg/dL',
      source: 'manual',
    });

    await mergeLabMarkers(userId, {
      target: { marker_key: 'glucose' },
      sources: [{ marker_key: 'fasting_glucose' }],
      dry_run: false,
    });

    expect(await listLabMarkerNames(userId)).toEqual([]);
    const later = await createLabResult(userId, {
      custom_marker_name: 'morning sugar',
      entry_date: '2026-06-04',
      value_numeric: 95,
      unit: 'mg/dL',
      source: 'manual',
    });
    expect(later?.marker_key).toBe('glucose');
  });
});
