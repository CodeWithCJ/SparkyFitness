import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import * as labResults from '../models/labResultRepository.js';
import {
  labPlottedResults,
  updateLabReportBodySchema,
  labReportSummarySchema,
  labReportDetailSchema,
} from '@workspace/shared';
import { ownerClient, hasTestDatabase } from './helpers/singleClientPool.js';
import { endPool } from '../db/poolManager.js';
import {
  listLatestLabResults,
  listLabResults,
  createLabReport,
  createLabResult,
  deleteLabMarker,
  deleteLabResult,
  deleteResultsForMarkerKey,
  importLabReport,
  updateLabResult,
  mergeLabMarkers,
} from '../models/labResultRepository.js';
import {
  getLabReport,
  listLabReports,
  deleteLabReport,
  updateLabReport,
} from '../models/labReportRepository.js';

describe.runIf(hasTestDatabase())('lab report history', () => {
  const db = ownerClient();
  const delegate = randomUUID();
  const owners = [delegate];
  async function owner() {
    const id = randomUUID();
    owners.push(id);
    await db.query(
      'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
      [id, id + '@example.test']
    );
    return id;
  }
  beforeAll(async () => {
    await db.connect();
    await db.query(
      'INSERT INTO public."user" (id,email,email_verified) VALUES ($1,$2,true)',
      [delegate, delegate + '@example.test']
    );
  });
  afterAll(async () => {
    await db.query('DELETE FROM public."user" WHERE id=ANY($1::uuid[])', [
      owners,
    ]);
    await db.end();
    await endPool();
  });
  const hdl = { marker_key: 'hdl', unit: 'mg/dL', value_numeric: 62 };
  const ldl = { marker_key: 'ldl', unit: 'mg/dL', value_numeric: 85 };
  const body = () => ({
    entry_date: '2026-06-12',
    collected_time: '07:40',
    lab_name: 'Lab',
    client_request_id: randomUUID(),
    results: [hdl, ldl],
  });
  const list = { offset: 0, limit: 10 };

  it('retires only keyed empty reports, removes unkeyed empty reports and keeps live reports on upgrade', async () => {
    const user = await owner();
    const input = body();
    const deleted = await importLabReport(user, input);
    const live = await importLabReport(user, body());
    const unkeyed = { ...body(), client_request_id: undefined };
    const emptyUnkeyed = await importLabReport(user, unkeyed);
    const liveUnkeyed = await importLabReport(user, unkeyed);
    await db.query('DELETE FROM lab_results WHERE report_id IN ($1, $2)', [
      deleted.report.id,
      emptyUnkeyed.report.id,
    ]);
    await expect(importLabReport(user, input)).rejects.toMatchObject({
      status: 409,
    });
    const migration = await readFile(
      new URL(
        '../db/migrations/20261230113000_retire_lab_report_requests.sql',
        import.meta.url
      ),
      'utf8'
    );
    await db.query('BEGIN');
    try {
      for (let run = 0; run < 2; run++) {
        await db.query(migration);
        const { rows } = await db.query(
          'SELECT retired,lab_name,collected_on,collected_time,created_by_user_id,updated_by_user_id,client_request_id FROM lab_reports WHERE id=$1',
          [deleted.report.id]
        );
        expect(rows[0]).toEqual({
          retired: true,
          lab_name: null,
          collected_on: null,
          collected_time: null,
          created_by_user_id: null,
          updated_by_user_id: null,
          client_request_id: input.client_request_id,
        });
        const active = await db.query(
          'SELECT id,lab_name FROM lab_reports WHERE user_id=$1 AND NOT retired',
          [user]
        );
        expect(active.rows).toHaveLength(2);
        expect(active.rows).toEqual(
          expect.arrayContaining([
            { id: live.report.id, lab_name: input.lab_name },
            { id: liveUnkeyed.report.id, lab_name: input.lab_name },
          ])
        );
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('applies unit changes to standalone results without locking their collection fields', async () => {
    const user = await owner();
    const saved = await createLabResult(user, {
      entry_date: '2026-06-12',
      lab_name: 'Old lab',
      source: 'manual',
      marker_key: 'sodium',
      unit: 'mEq/L',
      value_numeric: 140,
      ref_range_low: 136,
      ref_range_high: 144,
    });
    expect(
      await updateLabResult(user, saved!.id, {
        marker_key: 'magnesium',
        unit: 'mmol/L',
        value_numeric: 1,
        lab_name: 'New lab',
        entry_date: '2026-06-11',
      })
    ).toMatchObject({
      report_id: null,
      lab_name: 'New lab',
      entry_date: '2026-06-11',
      ref_range_low: null,
      ref_range_high: null,
    });
  });

  it('requires unit equivalence for both markers when moving an entry', async () => {
    const user = await owner();
    const row = {
      marker_key: 'sodium',
      unit: 'mEq/L',
      value_numeric: 140,
      ref_range_low: 136,
      ref_range_high: 144,
    };
    const saved = await createLabReport(user, {
      ...body(),
      results: [row, row, row],
    });
    const move = (index: number, marker_key: string) =>
      updateLabResult(user, saved.results[index]!.id, {
        marker_key,
        unit: 'mmol/L',
      });
    expect(await move(0, 'magnesium')).toMatchObject({
      ref_range_low: null,
      ref_range_high: null,
    });
    expect(await move(1, 'sodium')).toMatchObject({
      ref_range_low: 136,
      ref_range_high: 144,
    });
    expect(
      await updateLabResult(user, saved.results[2]!.id, {
        marker_key: 'magnesium',
        unit: 'mmol/L',
        ref_range_low: 1,
        ref_range_high: 2,
      })
    ).toMatchObject({ ref_range_low: 1, ref_range_high: 2 });
  });

  it('resolves repeated additions through merge aliases and respects explicit choices', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    await mergeLabMarkers(user, {
      sources: [{ marker_key: 'hdl' }],
      target: { marker_key: 'ldl' },
      dry_run: false,
    });
    // Remove the alias from a separate connection between the two inserts.
    const insert = labResults.insertResult;
    const spy = vi
      .spyOn(labResults, 'insertResult')
      .mockImplementationOnce(async (...args) => {
        const row = await insert(...args);
        const removed = await db.query(
          "DELETE FROM lab_marker_aliases WHERE user_id=$1 AND alias_marker_key='hdl'",
          [user]
        );
        expect(removed.rowCount).toBe(1);
        return row;
      });
    try {
      const updated = await updateLabReport(user, saved.report.id, {
        revision: 2,
        results: [hdl, hdl, { ...hdl, explicit_marker: true }],
      });
      expect(spy).toHaveBeenCalledTimes(3);
      expect(updated?.results.map((row) => row.marker_key)).toEqual([
        'ldl',
        'ldl',
        'hdl',
      ]);
    } finally {
      spy.mockRestore();
    }
  });

  it('invalidates stale edits once per merged report and preserves fasting and order', async () => {
    const user = await owner();
    const saved = await createLabReport(user, {
      ...body(),
      results: [{ ...hdl, fasting: true }, hdl, ldl],
    });
    const id = saved.report.id;
    const merge = {
      target: { marker_key: 'ldl' },
      sources: [{ marker_key: 'hdl' }],
    };
    await mergeLabMarkers(user, { ...merge, dry_run: true });
    expect((await getLabReport(user, id))?.report.revision).toBe(1);
    await mergeLabMarkers(user, { ...merge, dry_run: false });
    const after = await getLabReport(user, id);
    expect(after?.report.revision).toBe(2);
    expect(after?.results.map((row) => row.id)).toEqual(
      saved.results.map((row) => row.id)
    );
    expect(after?.results.map((row) => row.marker_key)).toEqual([
      'ldl',
      'ldl',
      'ldl',
    ]);
    expect(after?.results[0]?.fasting).toBe(true);
    await expect(
      updateLabReport(user, id, { revision: 1, results: [ldl] })
    ).rejects.toMatchObject({ status: 409 });
    await updateLabResult(user, saved.results[0]!.id, { marker_key: 'hdl' });
    expect((await getLabReport(user, id))?.report.revision).toBe(3);
  });

  it('clears obsolete bounds without dropping replacements or same-unit edits', async () => {
    const user = await owner();
    const saved = await createLabReport(user, {
      ...body(),
      results: [{ ...hdl, ref_range_low: 40, ref_range_high: 100 }],
    });
    const row = { id: saved.results[0]!.id, ...hdl };
    const kept = await updateLabReport(user, saved.report.id, {
      revision: 1,
      results: [{ ...row, unit: 'mg/dl' }],
    });
    expect(kept?.results[0]).toMatchObject({
      ref_range_low: 40,
      ref_range_high: 100,
    });
    const changed = await updateLabReport(user, saved.report.id, {
      revision: 2,
      results: [{ ...row, unit: 'mmol/L', ref_range_high: 3 }],
    });
    expect(changed?.results[0]).toMatchObject({
      unit: 'mmol/L',
      ref_range_low: null,
      ref_range_high: 3,
    });
    expect(
      await updateLabResult(user, row.id, { unit: 'mg/dL' })
    ).toMatchObject({ ref_range_low: null, ref_range_high: null });
  });

  it('rejects delayed retries of a deleted report and removes its collection details', async () => {
    const user = await owner();
    const draft = body();
    const saved = await createLabReport(user, draft);
    expect(await deleteLabReport(user, saved.report.id, 1)).toBe(true);
    await expect(createLabReport(user, draft)).rejects.toMatchObject({
      status: 409,
    });
    expect(await listLabReports(user, list)).toEqual([]);
    expect(await getLabReport(user, saved.report.id)).toBeNull();
    const { rows } = await db.query(
      'SELECT retired,lab_name,collected_on,collected_time FROM lab_reports WHERE id=$1',
      [saved.report.id]
    );
    expect(rows).toEqual([
      {
        retired: true,
        lab_name: null,
        collected_on: null,
        collected_time: null,
      },
    ]);
    expect(
      (
        await db.query('SELECT id FROM lab_results WHERE report_id=$1', [
          saved.report.id,
        ])
      ).rowCount
    ).toBe(0);
  });
  it('paginates by collection time, omits standalone entries and hides emptied groups without losing retry keys', async () => {
    const user = await owner();
    const retry = body();
    const a = await createLabReport(user, retry);
    const b = await createLabReport(user, {
      ...body(),
      collected_time: '06:00',
    });
    await createLabResult(user, {
      ...hdl,
      entry_date: retry.entry_date,
      source: 'manual',
    });
    const first = await listLabReports(user, { limit: 1, offset: 0 });
    expect(labReportSummarySchema.array().parse(first)).toMatchObject([
      { id: a.report.id, result_count: 2, marker_ids: ['hdl', 'ldl'] },
    ]);
    expect((await listLabReports(user, { limit: 1, offset: 1 }))[0]?.id).toBe(
      b.report.id
    );
    for (const row of a.results) await deleteLabResult(user, row.id);
    expect(await getLabReport(user, a.report.id)).toBeNull();
    expect(await deleteLabReport(user, a.report.id, 3)).toBe(false);
    expect(await listLabReports(user, list)).toHaveLength(1);
    await expect(createLabReport(user, retry)).rejects.toMatchObject({
      status: 409,
    });
    const scrubbed = await db.query(
      'SELECT retired,lab_name,collected_on,collected_time FROM lab_reports WHERE id=$1',
      [a.report.id]
    );
    expect(scrubbed.rows).toEqual([
      {
        retired: true,
        lab_name: null,
        collected_on: null,
        collected_time: null,
      },
    ]);
  });

  it('edits, adds and removes ordered rows without changing origin or moving other reports', async () => {
    const user = await owner();
    const original = await importLabReport(user, body());
    const other = await createLabReport(user, body());
    const id = original.report.id;
    const first = original.results[0]!;
    await db.query(
      "UPDATE lab_results SET entry_date='2026-06-10',lab_name='Legacy' WHERE id=$1",
      [first.id]
    );
    const edit = {
      revision: 1,
      results: [
        { custom_marker_name: 'New', unit: '', value_text: 'Negative' },
        { ...hdl, id: first.id, value_numeric: 65 },
      ],
    };
    const detail = labReportDetailSchema.parse(
      await updateLabReport(user, id, edit)
    );
    expect(detail.report).toMatchObject({ revision: 2, origin: 'imported' });
    expect(detail.results).toMatchObject([
      { value_text: 'Negative', source: 'report' },
      {
        id: first.id,
        lab_name: 'Legacy',
        entry_date: '2026-06-10',
        value_numeric: 65,
        source: 'report',
      },
    ]);
    await expect(updateLabReport(user, id, edit)).rejects.toMatchObject({
      status: 409,
    });
    const changed = await updateLabReport(user, id, {
      ...edit,
      revision: 2,
      entry_date: '2026-06-11',
      lab_name: null,
      collected_time: '23:50',
      results: [{ ...hdl, id: first.id }],
    });
    expect(changed?.results).toMatchObject([
      {
        id: first.id,
        entry_date: '2026-06-11',
        lab_name: null,
        collected_time: '23:50',
      },
    ]);
    await expect(deleteLabReport(user, id, 2)).rejects.toMatchObject({
      status: 409,
    });
    expect(await deleteLabReport(user, id, 3)).toBe(true);
    expect(await getLabReport(user, id)).toBeNull();
    expect((await getLabReport(user, other.report.id))?.results).toEqual(
      other.results
    );
  });

  it('rejects foreign or moved result IDs, and rolls back removal and newly created markers after an invalid addition', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const other = await createLabReport(user, body());
    const id = saved.report.id;
    expect(await getLabReport(delegate, id)).toBeNull();
    expect(await deleteLabReport(delegate, id, 1)).toBe(false);
    for (const row of [
      { ...hdl, id: other.results[0]!.id },
      { ...ldl, id: saved.results[0]!.id },
    ]) {
      await expect(
        updateLabReport(user, id, { revision: 1, results: [row] })
      ).rejects.toThrow('Retained results');
    }
    await expect(
      updateLabReport(user, id, {
        revision: 1,
        results: [
          { custom_marker_name: '!New', value_numeric: 3, unit: '' },
          { custom_marker_id: randomUUID(), value_numeric: 2, unit: '' },
        ],
      })
    ).rejects.toThrow('Unknown custom marker');
    expect(
      (await db.query('SELECT id FROM lab_markers WHERE user_id=$1', [user]))
        .rowCount
    ).toBe(0);
    expect(await getLabReport(user, id)).toEqual({
      report: saved.report,
      results: saved.results,
    });
  });

  it('rejects stale writes after single edits, row deletion and both marker deletion paths', async () => {
    const user = await owner();
    const saved = await createLabReport(user, {
      ...body(),
      results: [
        hdl,
        hdl,
        ldl,
        { custom_marker_name: 'Custom', unit: '', value_numeric: 1 },
      ],
    });
    const id = saved.report.id;
    await updateLabResult(user, saved.results[0]!.id, { notes: 'Changed' });
    await expect(deleteLabReport(user, id, 1)).rejects.toMatchObject({
      status: 409,
    });
    await deleteLabResult(user, saved.results[0]!.id);
    await deleteResultsForMarkerKey(user, 'hdl');
    await deleteLabMarker(user, saved.results[3]!.custom_marker_id!);
    expect(await getLabReport(user, id)).toMatchObject({
      report: { revision: 5 },
      results: [ldl],
    });
    await expect(
      updateLabReport(user, id, { revision: 4, results: [ldl] })
    ).rejects.toMatchObject({ status: 409 });
  });

  it('allows exactly one writer at a revision and returns the new state on create replay', async () => {
    const user = await owner();
    const input = body();
    const { report } = await createLabReport(user, input);
    const edit = () =>
      updateLabReport(user, report.id, { revision: 1, results: [hdl] });
    const settled = await Promise.allSettled([edit(), edit()]);
    expect(settled.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(settled.find((r) => r.status === 'rejected')).toMatchObject({
      reason: { status: 409 },
    });
    expect(await createLabReport(user, input)).toMatchObject({
      replayed: true,
      report: { revision: 2 },
      results: [hdl],
    });
  });

  it('lets a reports-only delegate read but never replace or remove a report', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const id = saved.report.id;
    await db.query(
      `INSERT INTO family_access(owner_user_id,family_user_id,family_email,access_permissions,is_active,status)
    VALUES($1,$2,$3,'{"can_view_reports":true}'::jsonb,true,'active')`,
      [user, delegate, delegate + '@example.test']
    );
    expect((await getLabReport(user, id, delegate))?.results).toEqual(
      saved.results
    );
    expect(
      await updateLabReport(user, id, { revision: 1, results: [hdl] }, delegate)
    ).toBeNull();
    expect(await deleteLabReport(user, id, 1, delegate)).toBe(false);
    expect((await getLabReport(user, id))?.results).toEqual(saved.results);
  });
  it('uses report order for the target unit when previewing a merge', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    await updateLabReport(user, saved.report.id, {
      revision: 1,
      results: [
        { ...hdl, unit: 'mmol/L' },
        { ...hdl, id: saved.results[0]!.id },
        { ...ldl, id: saved.results[1]!.id, unit: 'mmol/L' },
      ],
    });
    const preview = await mergeLabMarkers(user, {
      sources: [{ marker_key: 'ldl' }],
      target: { marker_key: 'hdl' },
      dry_run: true,
    });
    expect(preview?.unit_conflicts).toEqual([{ unit: 'mmol/L', count: 1 }]);
  });
  it('keeps optional metadata, latest result and plotted order after prepending a repeat', async () => {
    const user = await owner();
    const saved = await createLabReport(user, {
      ...body(),
      results: [
        { ...hdl, notes: 'original', ref_range_low: 30, ref_range_high: 80 },
      ],
    });
    const id = saved.results[0]!.id;
    const data = updateLabReportBodySchema.parse({
      revision: 1,
      results: [
        { ...hdl, value_numeric: 50 },
        { id, marker_key: 'hdl', value_numeric: 61 },
      ],
    });
    const updated = await updateLabReport(user, saved.report.id, data);
    expect(updated?.results[1]).toMatchObject({
      id,
      unit: 'mg/dL',
      notes: 'original',
      ref_range_low: 30,
      ref_range_high: 80,
    });
    expect((await listLatestLabResults(user))[0]?.id).toBe(id);
    const history = await listLabResults(user, { limit: 10 });
    expect(labPlottedResults(history).map((r) => r.value_numeric)).toEqual([
      50, 61,
    ]);
  });
});
