/**
 * Importing a lab report saves a lab_reports row and all of its results in one
 * transaction, and deleting a report deletes the results it saved (and any
 * custom marker that leaves empty) without touching results typed by hand.
 *
 * Skipped unless a test database is reachable.
 */

import { labResultsByDate, labPlottedResults } from '@workspace/shared';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { hasTestDatabase, ownerClient } from './helpers/singleClientPool.js';
import { vi, describe, it, expect, beforeAll, afterAll } from 'vitest';
import { endPool } from '../db/poolManager.js';
import {
  setLabMarkerName,
  updateLabResult,
  createLabResult,
  createLabReport,
  listLatestLabResults,
  deleteLabReports,
  deleteResultsForMarkerKey,
  importLabReport,
  listLabMarkers,
  listLabResults,
} from '../models/labResultRepository.js';

async function isDbReachable(): Promise<boolean> {
  if (!hasTestDatabase()) return false;
  const probe = ownerClient();
  try {
    await probe.connect();
    await probe.query('SELECT 1');
    return true;
  } catch (error) {
    if (process.env.REQUIRE_TEST_DB === '1') throw error;
    return false;
  } finally {
    await probe.end().catch(() => {});
  }
}

const RUN = await isDbReachable();

afterAll(async () => {
  if (RUN) await endPool();
});

describe.runIf(RUN)('lab report imports', () => {
  let db: pg.Client;
  const userId = randomUUID();
  const otherUserId = randomUUID();

  const reportRows = async (id?: string) =>
    Number(
      (
        await db.query(
          'SELECT count(*) FROM public.lab_reports WHERE user_id = $1 AND NOT retired AND ($2::uuid IS NULL OR id = $2::uuid)',
          [userId, id ?? null]
        )
      ).rows[0].count
    );

  beforeAll(async () => {
    db = ownerClient();
    await db.connect();
    for (const id of [userId, otherUserId]) {
      await db.query(
        'INSERT INTO public."user" (id, email, email_verified) VALUES ($1, $2, true)',
        [id, `lab-import-${id}@example.test`]
      );
    }
  });

  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id = ANY($1::uuid[])', [
      [userId, otherUserId],
    ]);
    await db.end();
  });

  const importReport = (labName = 'Quest') =>
    importLabReport(userId, {
      lab_name: labName,
      entry_date: '2026-09-12',
      results: [
        {
          marker_key: 'hba1c',
          value_numeric: 5.1,
          unit: '%',
          ref_range_low: 4.8,
          ref_range_high: 5.6,
        },
        {
          marker_name: 'ApoB',
          value_numeric: 80,
          unit: 'mg/dL',
          ref_range_low: null,
          ref_range_high: 90,
        },
        {
          marker_name: 'apob',
          value_numeric: 82,
          unit: 'mg/dL',
          ref_range_low: null,
          ref_range_high: 90,
        },
      ],
    });

  it('uses collection time for both the current draw and its comparison unit', async () => {
    const user = randomUUID();
    await db.query(
      'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
      [user, user + '@example.test']
    );
    try {
      for (const [collected_time, unit] of [
        ['12:00', ''],
        ['10:40', 'mmol/L'],
        ['08:02', 'mg/dL'],
      ]) {
        await createLabReport(user, {
          entry_date: '2026-06-12',
          collected_time,
          client_request_id: randomUUID(),
          results: [{ marker_key: 'glucose', unit, value_numeric: 1 }],
        });
      }
      const latest = await listLatestLabResults(user);
      expect(latest).toHaveLength(1);
      expect(latest[0]).toMatchObject({
        unit: '',
        latest_numeric_unit: 'mmol/L',
      });
    } finally {
      await db.query('DELETE FROM public."user" WHERE id=$1', [user]);
    }
  });

  it('keeps the most recent numeric unit separate from the latest result per marker', async () => {
    const record = (date: string, unit: string, numeric = true) =>
      createLabResult(otherUserId, {
        marker_key: 'glucose',
        entry_date: date,
        source: 'manual',
        unit,
        ...(numeric ? { value_numeric: 1 } : { value_text: 'Pending' }),
      });
    await record('2026-01-02', 'mg/dL');
    await record('2026-01-01', 'mmol/L');
    await record('2026-01-03', 'other', false);
    const blank = await record('2026-01-04', '');
    await createLabResult(otherUserId, {
      custom_marker_name: 'Unqualified',
      entry_date: '2026-01-05',
      source: 'manual',
      unit: '',
      value_numeric: 4,
    });
    const latest = await listLatestLabResults(otherUserId);
    expect(latest.find((row) => row.marker_key === 'glucose')).toMatchObject({
      id: blank!.id,
      unit: '',
      latest_numeric_unit: 'mg/dL',
      has_unit_history: true,
    });
    expect(latest.find((row) => row.custom_marker_id)).toMatchObject({
      unit: '',
      latest_numeric_unit: null,
      has_unit_history: false,
    });
    // A text observation still establishes that the marker has had a unit.
    await createLabResult(otherUserId, {
      custom_marker_name: 'Unqualified',
      entry_date: '2026-01-01',
      source: 'manual',
      unit: 'mg/dL',
      value_text: 'trace',
    });
    expect(
      (await listLatestLabResults(otherUserId)).find(
        (row) => row.custom_marker_id
      )
    ).toMatchObject({
      unit: '',
      latest_numeric_unit: null,
      has_unit_history: true,
    });
    expect(await listLatestLabResults(userId)).toEqual([]);
  });

  it('saves the report and every result, tagged with the report', async () => {
    const saved = await importReport();

    expect(saved.report.lab_name).toBe('Quest');
    expect(saved.report.collected_on).toBe('2026-09-12');
    expect(saved.results).toHaveLength(3);
    expect(saved.results.every((r) => r.source === 'report')).toBe(true);
    const linked = await db.query(
      'SELECT count(*) FROM public.lab_results WHERE report_id = $1',
      [saved.report.id]
    );
    expect(Number(linked.rows[0].count)).toBe(3);

    await deleteLabReports(userId, saved.report.id);
  });

  it('creates a custom marker once for results that name it in any case', async () => {
    const saved = await importReport();

    const markers = await listLabMarkers(userId);
    expect(markers.filter((m) => m.name.toLowerCase() === 'apob')).toHaveLength(
      1
    );
    const customIds = new Set(
      saved.results.map((r) => r.custom_marker_id).filter(Boolean)
    );
    expect(customIds.size).toBe(1);

    await deleteLabReports(userId, saved.report.id);
  });

  const waitForBlockedWriter = () =>
    vi.waitFor(async () => {
      const blockers = await db.query(
        'SELECT 1 FROM pg_stat_activity WHERE pg_backend_pid()=ANY(pg_blocking_pids(pid))'
      );
      expect(blockers.rowCount).toBeGreaterThan(0);
    });
  it('keeps an existing custom name stable until the whole group is saved', async () => {
    const { rows } = await db.query(
      "INSERT INTO lab_markers(user_id,name,unit) VALUES ($1,'A-test','%'),($1,'Z-test','%') RETURNING id,name",
      [userId]
    );
    const first = rows.find((r) => r.name === 'A-test').id;
    const last = rows.find((r) => r.name === 'Z-test').id;
    await db.query('BEGIN');
    await db.query('SELECT id FROM lab_markers WHERE id=$1 FOR UPDATE', [last]);
    const save = createLabReport(userId, {
      entry_date: '2026-06-12',
      client_request_id: randomUUID(),
      results: ['A-test', 'a-TEST', 'Z-test'].map((custom_marker_name) => ({
        custom_marker_name,
        value_numeric: 1,
        unit: '%',
      })),
    });
    try {
      await waitForBlockedWriter();
      // A rename must wait before its name check, even if it targets a
      // different marker that the batch has not looked up yet.
      const lock = await db.query(
        'SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired',
        [`lab-markers:${userId}`]
      );
      expect(lock.rows[0].acquired).toBe(false);
      // NOWAIT probes the row lock needed by a rename without creating a deadlock.
      await expect(
        db.query(
          'SELECT id FROM lab_markers WHERE id=$1 FOR NO KEY UPDATE NOWAIT',
          [first]
        )
      ).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await db.query('ROLLBACK');
      const saved = await save;
      await db.query('DELETE FROM lab_reports WHERE id=$1', [saved.report.id]);
      await db.query('DELETE FROM lab_markers WHERE id=ANY($1::uuid[])', [
        [first, last],
      ]);
    }
    expect((await save).results.map((r) => r.custom_marker_id)).toEqual([
      first,
      first,
      last,
    ]);
  });

  it('does not create an explicitly selected name reserved for a built-in', async () => {
    await setLabMarkerName(userId, 'hba1c', 'A1C (Quest)');
    await expect(
      createLabReport(userId, {
        entry_date: '2026-06-12',
        client_request_id: randomUUID(),
        results: [
          {
            custom_marker_name: 'A1C (QUEST)',
            unit: '%',
            value_numeric: 5,
            explicit_marker: true,
          },
        ],
      })
    ).rejects.toMatchObject({ code: '23505' });
    expect(
      (await listLabMarkers(userId)).some((m) => m.name === 'A1C (QUEST)')
    ).toBe(false);
  });

  it('stores typed rows together, preserving positions and replaying exactly once', async () => {
    const data = {
      entry_date: '2026-06-12',
      lab_name: 'Lab A',
      collected_time: '00:00',
      client_request_id: randomUUID(),
      results: [
        {
          marker_key: 'hdl',
          value_numeric: 60,
          unit: 'mg/dL',
          notes: 'First draw',
        },
        { custom_marker_name: 'Screen', value_text: 'Negative', unit: '' },
        { marker_key: 'hdl', value_numeric: 62, unit: 'mg/dL' },
      ],
    };
    const [first, second] = await Promise.all([
      createLabReport(userId, data),
      createLabReport(userId, data),
    ]);
    expect(first.replayed).not.toBe(second.replayed);
    expect(first.results).toEqual(second.results);
    expect(first.report).toMatchObject({
      origin: 'manual',
      revision: 1,
      collected_time: '00:00',
    });
    expect(first.results.map((r) => r.report_position)).toEqual([0, 1, 2]);
    expect(
      first.results.every(
        (r) => r.report_id === first.report.id && r.source === 'manual'
      )
    ).toBe(true);
    expect(first.results[0]?.notes).toBe('First draw');
    expect(first.results[1]?.value_text).toBe('Negative');
    expect(await deleteLabReports(userId, null)).toEqual({
      reports: 0,
      results: 0,
      markers: 0,
    });
    const latest = await listLatestLabResults(userId);
    expect(latest.find((r) => r.marker_key === 'hdl')?.value_numeric).toBe(62);
    const [firstRow] = first.results;
    if (!firstRow) throw new Error('Expected a saved result');
    const edited = await updateLabResult(userId, firstRow.id, {
      notes: 'Revised',
      lab_name: data.lab_name,
      entry_date: data.entry_date,
    });
    expect(edited).toMatchObject({
      notes: 'Revised',
      collected_time: data.collected_time,
    });
    for (const change of [
      { lab_name: 'Different lab' },
      { entry_date: '2026-06-13' },
    ]) {
      await expect(
        updateLabResult(userId, firstRow.id, change)
      ).rejects.toMatchObject({ status: 409 });
    }
    for (const invalid of [
      { revision: 0 },
      { collected_time: '24:00' },
      { collected_time: '12:00:01' },
    ]) {
      await expect(
        db.query(
          'UPDATE lab_reports SET revision=$2,collected_time=$3 WHERE id=$1',
          [
            first.report.id,
            invalid.revision ?? 1,
            invalid.collected_time ?? null,
          ]
        )
      ).rejects.toMatchObject({ code: '23514' });
    }
    await expect(
      db.query('UPDATE lab_results SET report_position=-1 WHERE id=$1', [
        firstRow.id,
      ])
    ).rejects.toMatchObject({ code: '23514' });
    const imported = {
      entry_date: data.entry_date,
      client_request_id: data.client_request_id,
      results: [{ marker_key: 'hdl', value_numeric: 65, unit: 'mg/dL' }],
    };
    await expect(importLabReport(userId, imported)).rejects.toMatchObject({
      status: 409,
    });
    await db.query('DELETE FROM lab_reports WHERE id=$1', [first.report.id]);
    await db.query('DELETE FROM lab_markers WHERE id=$1', [
      first.results[1]?.custom_marker_id,
    ]);
  });

  it('keeps same-day groups separate and sorts by known time ahead of unknown time', async () => {
    const data = {
      entry_date: '2026-06-12',
      lab_name: 'Lab A',
      results: [{ marker_key: 'hdl', value_numeric: 65, unit: 'mg/dL' }],
    };
    const ids: string[] = [];
    for (const time of ['17:00', '08:30', null]) {
      const saved = await createLabReport(userId, {
        ...data,
        client_request_id: randomUUID(),
        collected_time: time,
      });
      ids.push(saved.report.id);
    }
    const history = await listLabResults(userId, {
      markerKey: 'hdl',
      limit: 10,
    });
    expect(history.map((r) => r.report_id)).toEqual(ids);
    expect(labPlottedResults(history).map((r) => r.report_id)).toEqual(
      [...ids].reverse()
    );
    const timed = history[0];
    if (!timed) throw new Error('Missing timed entry');
    expect(
      labResultsByDate([
        { ...timed, report_position: 1 },
        { ...timed, report_position: 0 },
      ])[0]?.results.map((r) => r.report_position)
    ).toEqual([0, 1]);
    expect(
      labPlottedResults([
        { ...timed, id: 'b' },
        { ...timed, id: 'a' },
        { ...timed, id: '0', report_position: 1 },
      ]).map((r) => r.id)
    ).toEqual(['a', 'b', '0']);
    expect(history.map((r) => r.collected_time)).toEqual([
      '17:00',
      '08:30',
      null,
    ]);
    expect(
      (await listLatestLabResults(userId)).find((r) => r.marker_key === 'hdl')
        ?.report_id
    ).toBe(ids[0]);
    await db.query('DELETE FROM lab_reports WHERE id=ANY($1::uuid[])', [ids]);
  });

  it('locks new marker names in the same order across import and manual saves', async () => {
    const entry_date = '2026-06-12';
    const results = ['Concurrent A', 'Concurrent B'].map((marker_name) => ({
      marker_name,
      unit: 'x',
      value_numeric: 1,
    }));
    const [legacy, manual] = await Promise.all([
      importLabReport(userId, { entry_date, results }),
      createLabReport(userId, {
        entry_date,
        client_request_id: randomUUID(),
        results: [...results].reverse().map(({ marker_name, ...row }) => ({
          ...row,
          custom_marker_name: marker_name,
        })),
      }),
    ]);
    const ids = legacy.results.map((r) => r.custom_marker_id);
    expect(manual.results.map((r) => r.custom_marker_id)).toEqual(
      [...ids].reverse()
    );
    await db.query('DELETE FROM lab_reports WHERE id=ANY($1::uuid[])', [
      [legacy.report.id, manual.report.id],
    ]);
    await db.query('DELETE FROM lab_markers WHERE id=ANY($1::uuid[])', [ids]);
  });

  it('rolls back the entire group for a foreign custom marker', async () => {
    const foreign = await createLabResult(otherUserId, {
      custom_marker_name: 'Other',
      value_text: 'Negative',
      unit: '',
      entry_date: '2026-06-12',
      source: 'manual',
    });
    if (!foreign?.custom_marker_id) throw new Error('Expected custom marker');
    const count = await reportRows();
    await expect(
      createLabReport(userId, {
        client_request_id: randomUUID(),
        entry_date: '2026-06-12',
        results: [
          { marker_key: 'hdl', value_numeric: 60, unit: 'mg/dL' },
          {
            custom_marker_id: foreign.custom_marker_id,
            value_numeric: 1,
            unit: '',
          },
        ],
      })
    ).rejects.toThrow('results[1]');
    expect(await reportRows()).toBe(count);
    expect(
      await listLabResults(userId, { markerKey: 'hdl', limit: 10 })
    ).toHaveLength(0);
    await db.query('DELETE FROM lab_markers WHERE id=$1', [
      foreign.custom_marker_id,
    ]);
  });

  it('saves nothing when one result is rejected', async () => {
    const before = await reportRows();
    await expect(
      importLabReport(userId, {
        lab_name: 'Broken',
        entry_date: '2026-09-12',
        results: [
          {
            marker_key: 'hba1c',
            value_numeric: 5.1,
            unit: '%',
            ref_range_low: null,
            ref_range_high: null,
          },
          {
            marker_key: 'ldl',
            value_numeric: 100,
            unit: 'mg/dL',
            ref_range_low: 9,
            ref_range_high: 3,
          },
        ],
      })
    ).rejects.toMatchObject({ code: '23514' });

    expect(await reportRows()).toBe(before);
    const stray = await listLabResults(userId, { markerKey: 'ldl', limit: 10 });
    expect(stray).toHaveLength(0);
  });

  it('deletes one report with its results and the marker it leaves empty', async () => {
    await createLabResult(userId, {
      marker_key: 'hba1c',
      entry_date: '2026-03-01',
      value_numeric: 5.4,
      unit: '%',
      source: 'manual',
    });
    const saved = await importReport();

    const outcome = await deleteLabReports(userId, saved.report.id);

    expect(outcome).toEqual({ reports: 1, results: 3, markers: 1 });
    expect(await reportRows(saved.report.id)).toBe(0);
    const kept = await listLabResults(userId, {
      markerKey: 'hba1c',
      limit: 10,
    });
    expect(kept.map((r) => r.entry_date)).toEqual(['2026-03-01']);
    expect(
      (await listLabMarkers(userId)).some(
        (m) => m.name.toLowerCase() === 'apob'
      )
    ).toBe(false);

    await deleteResultsForMarkerKey(userId, 'hba1c');
  });

  it('keeps a custom marker that still has results from elsewhere', async () => {
    const first = await importReport('Lab one');
    const second = await importReport('Lab two');

    const outcome = await deleteLabReports(userId, first.report.id);

    expect(outcome).toEqual({ reports: 1, results: 3, markers: 0 });
    expect(
      (await listLabMarkers(userId)).some(
        (m) => m.name.toLowerCase() === 'apob'
      )
    ).toBe(true);

    await deleteLabReports(userId, second.report.id);
  });

  it('deletes every imported report and leaves hand-typed results', async () => {
    await createLabResult(userId, {
      marker_key: 'ldl',
      entry_date: '2026-03-01',
      value_numeric: 120,
      unit: 'mg/dL',
      source: 'manual',
    });
    await importReport('A');
    await importReport('B');

    const outcome = await deleteLabReports(userId, null);

    expect(outcome).toMatchObject({ reports: 2, results: 6 });
    expect(await reportRows()).toBe(0);
    const typed = await listLabResults(userId, { markerKey: 'ldl', limit: 10 });
    expect(typed).toHaveLength(1);

    await deleteResultsForMarkerKey(userId, 'ldl');
  });

  it('limits single and bulk import deletion to imported origins, even with shared markers', async () => {
    const manual = await importReport();
    const csv = await importReport();
    const legacy = await importReport();
    const sharedMarker = manual.results.find(
      (r) => r.custom_marker_id
    )?.custom_marker_id;
    expect(sharedMarker).toBeTruthy();
    // Seed the two new origins ahead of their respective entry points.
    await db.query("UPDATE lab_reports SET origin = 'manual' WHERE id = $1", [
      manual.report.id,
    ]);
    await db.query("UPDATE lab_reports SET origin = 'csv' WHERE id = $1", [
      csv.report.id,
    ]);

    expect(await deleteLabReports(userId, manual.report.id)).toBeNull();
    expect(await deleteLabReports(userId, csv.report.id)).toEqual({
      reports: 1,
      results: 3,
      markers: 0,
    });
    expect(await reportRows(legacy.report.id)).toBe(1);
    expect(await deleteLabReports(userId, null)).toEqual({
      reports: 1,
      results: 3,
      markers: 0,
    });
    expect(await deleteLabReports(userId, null)).toEqual({
      reports: 0,
      results: 0,
      markers: 0,
    });
    expect(await reportRows(manual.report.id)).toBe(1);
    const kept = await db.query<{ id: string }>(
      'SELECT id FROM lab_results WHERE user_id = $1 AND report_id = $2',
      [userId, manual.report.id]
    );
    expect(kept.rows.map((r) => r.id).sort()).toEqual(
      manual.results.map((r) => r.id).sort()
    );
    expect(await listLabMarkers(userId)).toContainEqual(
      expect.objectContaining({ id: sharedMarker })
    );

    await db.query('DELETE FROM lab_reports WHERE id = $1', [manual.report.id]);
    await db.query('DELETE FROM lab_markers WHERE id = $1', [sharedMarker]);
  });

  it.each(['COMMIT', 'ROLLBACK'] as const)(
    'rechecks pending marker references after %s',
    async (outcome) => {
      const saved = await importReport();
      const markerId = saved.results.find(
        (r) => r.custom_marker_id
      )?.custom_marker_id;
      if (!markerId) throw new Error('Expected a custom marker');
      await db.query('BEGIN');
      let pending = true;
      try {
        await db.query(
          "INSERT INTO lab_results (user_id, custom_marker_id, value_numeric, unit) VALUES ($1,$2,90,'mg/dL')",
          [userId, markerId]
        );
        const deletion = deleteLabReports(userId, saved.report.id);
        await waitForBlockedWriter();
        await db.query(outcome);
        pending = false;
        const committed = outcome === 'COMMIT';
        expect(await deletion).toEqual({
          reports: 1,
          results: 3,
          markers: committed ? 0 : 1,
        });
        expect(
          (await listLabMarkers(userId)).some((m) => m.id === markerId)
        ).toBe(committed);
        const results = await listLabResults(userId, { markerId, limit: 10 });
        expect(results.map((r) => r.value_numeric)).toEqual(
          committed ? [90] : []
        );
      } finally {
        if (pending) await db.query('ROLLBACK');
        await db.query('DELETE FROM lab_markers WHERE id=$1', [markerId]);
      }
    }
  );

  it('deletes CSV reports in bulk and rejects unknown origins', async () => {
    const saved = await importReport();
    await expect(
      db.query("UPDATE lab_reports SET origin = 'other' WHERE id = $1", [
        saved.report.id,
      ])
    ).rejects.toMatchObject({
      code: '23514',
      constraint: 'lab_reports_origin_check',
    });
    await db.query("UPDATE lab_reports SET origin = 'csv' WHERE id = $1", [
      saved.report.id,
    ]);
    expect(await deleteLabReports(userId, null)).toEqual({
      reports: 1,
      results: 3,
      markers: 1,
    });
  });

  it('answers null for a report that is not the user’s', async () => {
    const saved = await importReport();

    expect(await deleteLabReports(otherUserId, saved.report.id)).toBeNull();
    expect(await reportRows(saved.report.id)).toBe(1);

    await deleteLabReports(userId, saved.report.id);
  });

  it('deletes every result of one built-in marker and nothing else', async () => {
    for (const date of ['2026-03-01', '2026-09-12']) {
      await createLabResult(userId, {
        marker_key: 'hba1c',
        entry_date: date,
        value_numeric: 5.2,
        unit: '%',
        source: 'manual',
      });
    }
    await createLabResult(userId, {
      marker_key: 'ldl',
      entry_date: '2026-09-12',
      value_numeric: 100,
      unit: 'mg/dL',
      source: 'manual',
    });

    expect(await deleteResultsForMarkerKey(userId, 'hba1c')).toBe(2);
    expect(
      await listLabResults(userId, { markerKey: 'ldl', limit: 10 })
    ).toHaveLength(1);

    await deleteResultsForMarkerKey(userId, 'ldl');
  });

  it('returns the saved report when the same client key is sent again', async () => {
    const key = randomUUID();
    const body = {
      client_request_id: key,
      lab_name: 'Quest',
      entry_date: '2026-09-12',
      results: [
        {
          marker_key: 'hba1c',
          value_numeric: 5.1,
          unit: '%',
          ref_range_low: 4.8,
          ref_range_high: 5.6,
        },
        {
          marker_name: 'Retry marker',
          value_numeric: 7,
          unit: 'x',
          ref_range_low: null,
          ref_range_high: null,
        },
      ],
    };
    const before = await reportRows();

    const first = await importLabReport(userId, body);
    const again = await importLabReport(userId, body);

    expect(again.report.id).toBe(first.report.id);
    expect(again.results.map((r) => r.id).sort()).toEqual(
      first.results.map((r) => r.id).sort()
    );
    expect(await reportRows()).toBe(before + 1);
    const linked = await db.query(
      'SELECT count(*) FROM public.lab_results WHERE report_id = $1',
      [first.report.id]
    );
    expect(Number(linked.rows[0].count)).toBe(2);

    await deleteLabReports(userId, first.report.id);
  });

  it('saves two reports sent at once with the same key only once', async () => {
    const key = randomUUID();
    const body = {
      client_request_id: key,
      lab_name: 'Quest',
      entry_date: '2026-09-12',
      results: [
        {
          marker_key: 'ldl',
          value_numeric: 100,
          unit: 'mg/dL',
          ref_range_low: null,
          ref_range_high: 99,
        },
      ],
    };

    const [a, b] = await Promise.all([
      importLabReport(userId, body),
      importLabReport(userId, body),
    ]);

    expect(a.report.id).toBe(b.report.id);
    const rows = await db.query(
      'SELECT count(*) FROM public.lab_reports WHERE user_id = $1 AND client_request_id = $2',
      [userId, key]
    );
    expect(Number(rows.rows[0].count)).toBe(1);

    await deleteLabReports(userId, a.report.id);
  });

  it('keeps the same key of two users apart', async () => {
    const key = randomUUID();
    const body = {
      client_request_id: key,
      lab_name: null,
      entry_date: '2026-09-12',
      results: [
        {
          marker_key: 'hba1c',
          value_numeric: 5,
          unit: '%',
          ref_range_low: null,
          ref_range_high: null,
        },
      ],
    };

    const mine = await importLabReport(userId, body);
    const theirs = await importLabReport(otherUserId, body);

    expect(theirs.report.id).not.toBe(mine.report.id);
    expect(theirs.report.user_id).toBe(otherUserId);

    await deleteLabReports(userId, mine.report.id);
    await deleteLabReports(otherUserId, theirs.report.id);
  });

  it('creates a new marker with its first result in one step', async () => {
    const saved = await createLabResult(userId, {
      custom_marker_name: 'Zonulin',
      entry_date: '2026-09-12',
      value_numeric: 40,
      unit: 'ng/mL',
      ref_range_low: null,
      ref_range_high: 107,
      source: 'manual',
    });

    const marker = (await listLabMarkers(userId)).find(
      (m) => m.name === 'Zonulin'
    );
    expect(marker).toMatchObject({ unit: 'ng/mL', ref_range_high: 107 });
    expect(saved?.custom_marker_id).toBe(marker?.id);

    // The same name in another case reuses the marker.
    const second = await createLabResult(userId, {
      custom_marker_name: 'ZONULIN',
      entry_date: '2026-10-01',
      value_numeric: 35,
      unit: 'ng/mL',
      source: 'manual',
    });
    expect(second?.custom_marker_id).toBe(marker?.id);

    await db.query('DELETE FROM public.lab_markers WHERE id = $1', [
      marker?.id,
    ]);
  });

  it('saves two results racing to create the same new marker, on one marker', async () => {
    const save = (value: number) =>
      createLabResult(userId, {
        custom_marker_name: 'Race marker',
        entry_date: '2026-09-12',
        value_numeric: value,
        unit: 'x',
        source: 'manual',
      });

    const [a, b] = await Promise.all([save(1), save(2)]);

    expect(a?.custom_marker_id).toBeTruthy();
    expect(b?.custom_marker_id).toBe(a?.custom_marker_id);
    const markers = (await listLabMarkers(userId)).filter(
      (m) => m.name === 'Race marker'
    );
    expect(markers).toHaveLength(1);

    await db.query('DELETE FROM public.lab_markers WHERE id = $1', [
      a?.custom_marker_id,
    ]);
  });

  it('leaves no marker behind when the result with a new name is rejected', async () => {
    await expect(
      createLabResult(userId, {
        // The marker itself is valid; the result fails its own check (no
        // value at all), after the marker was created in the transaction.
        custom_marker_name: 'Never saved',
        entry_date: '2026-09-12',
        value_numeric: null,
        value_text: null,
        unit: 'x',
        source: 'manual',
      })
    ).rejects.toMatchObject({ code: '23514' });

    const markers = await listLabMarkers(userId);
    expect(markers.some((m) => m.name === 'Never saved')).toBe(false);
  });
});
