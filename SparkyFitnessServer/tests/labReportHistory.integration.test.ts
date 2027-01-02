import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, it, expect, vi } from 'vitest';
import * as labResults from '../models/labResultRepository.js';
import {
  clinicalImportExecuteRequestSchema,
  clinicalImportPreviewResponseSchema,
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

  it('corrects only the imported result and invalidates stale report and result edits', async () => {
    const user = await owner();
    const saved = await importLabReport(user, body());
    const first = saved.results[0]!;
    const sibling = saved.results[1]!;
    const id = saved.report.id;
    const correction = { entry_date: '2026-06-10', lab_name: 'Corrected' };
    expect(
      await updateLabResult(user, first.id, {
        ...correction,
        report_revision: 1,
      })
    ).toMatchObject({
      ...correction,
      report_revision: 2,
      report_origin: 'imported',
    });
    expect(first).toMatchObject({ report_origin: 'imported' });
    await expect(
      updateLabResult(user, sibling.id, { lab_name: null, report_revision: 1 })
    ).rejects.toMatchObject({ status: 409 });
    await expect(
      updateLabReport(user, id, {
        revision: 1,
        results: [{ ...hdl, id: first.id }],
      })
    ).rejects.toMatchObject({ status: 409 });
    const detail = labReportDetailSchema.parse(await getLabReport(user, id));
    expect(detail).toMatchObject({
      report: { revision: 2, lab_name: 'Lab', collected_on: '2026-06-12' },
      results: [
        { ...correction, id: first.id, report_origin: 'imported' },
        {
          id: sibling.id,
          lab_name: 'Lab',
          entry_date: '2026-06-12',
          report_revision: 2,
        },
      ],
    });
    expect(
      (await listLabResults(user, { limit: 10 })).find((r) => r.id === first.id)
    ).toMatchObject({ ...correction, report_origin: 'imported' });
    expect(
      (await listLatestLabResults(user)).find((r) => r.id === first.id)
    ).toMatchObject({ ...correction, report_origin: 'imported' });
    // A client without revision support can still clear just the lab name.
    expect(
      await updateLabResult(user, first.id, { lab_name: null })
    ).toMatchObject({
      entry_date: correction.entry_date,
      lab_name: null,
      report_revision: 3,
    });
  });

  it('allows corrections to manual rows in a CSV report', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const first = saved.results[0]!;
    expect(first.source).toBe('manual');
    await db.query("UPDATE lab_reports SET origin='csv' WHERE id=$1", [
      saved.report.id,
    ]);
    expect(
      await updateLabResult(user, first.id, {
        report_revision: 1,
        lab_name: 'Corrected',
      })
    ).toMatchObject({
      report_origin: 'csv',
      report_revision: 2,
      lab_name: 'Corrected',
    });
  });

  it('protects the parent manual report regardless of the result source', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const first = saved.results[0]!;
    await db.query("UPDATE lab_results SET source='report' WHERE id=$1", [
      first.id,
    ]);
    await expect(
      updateLabResult(user, first.id, {
        report_revision: 1,
        entry_date: '2026-06-11',
      })
    ).rejects.toMatchObject({ status: 409 });
    expect(
      await updateLabResult(user, first.id, { report_revision: 1, notes: 'ok' })
    ).toMatchObject({
      notes: 'ok',
      report_origin: 'manual',
      report_revision: 2,
      entry_date: '2026-06-12',
    });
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

  it('rejects a stale individual edit after a report correction and rolls back its revision bump', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const id = saved.report.id;
    const prior = saved.results[0]!;
    expect(prior.report_revision).toBe(1);
    const changed = {
      ...hdl,
      id: prior.id,
      unit: 'mmol/L',
      value_numeric: 1.6,
      ref_range_low: 1,
      ref_range_high: 2,
      fasting: true,
    };
    await updateLabReport(user, id, { revision: 1, results: [changed] });
    await expect(
      updateLabResult(user, prior.id, {
        ...hdl,
        report_revision: prior.report_revision!,
        notes: 'Stale',
        ref_range_low: null,
        ref_range_high: null,
        fasting: null,
      })
    ).rejects.toMatchObject({ status: 409 });
    const fresh = await getLabReport(user, id);
    expect(fresh).toMatchObject({
      report: { revision: 2 },
      results: [{ ...changed, notes: null, report_revision: 2 }],
    });
    expect(
      (await listLabResults(user, { limit: 10 }))[0]?.report_revision
    ).toBe(2);
    expect((await listLatestLabResults(user))[0]?.report_revision).toBe(2);
    expect(
      await updateLabResult(user, prior.id, {
        notes: 'Reviewed',
        report_revision: 2,
      })
    ).toMatchObject({ ...changed, report_revision: 3 });
    await expect(
      updateLabReport(user, id, { revision: 2, results: [changed] })
    ).rejects.toMatchObject({ status: 409 });
    expect((await getLabReport(user, id))?.report.revision).toBe(3);
  });

  it('retains a qualifier for the same numeric value, but respects a replacement, clear or different number', async () => {
    const user = await owner();
    const saved = await createLabReport(user, body());
    const id = saved.report.id;
    const row = { ...hdl, id: saved.results[0]!.id };
    await updateLabResult(user, row.id, { value_text: '<' });
    const replace = async (
      revision: number,
      changes: { value_text?: string | null; value_numeric?: number }
    ) => {
      const edit = updateLabReportBodySchema.parse({
        revision,
        results: [{ ...row, notes: 'Reviewed', ...changes }],
      });
      const updated = await updateLabReport(user, id, edit);
      return updated?.results[0]?.value_text;
    };
    expect(await replace(2, {})).toBe('<');
    expect(await replace(3, { value_text: null })).toBeNull();
    expect(await replace(4, { value_text: '>' })).toBe('>');
    expect(await replace(5, { value_numeric: 65 })).toBeNull();
  });

  const clinicalLab = {
    markerName: 'Glucose',
    loinc: '2345-7',
    entryDate: '2026-06-12',
    recordedAt: '2026-06-12T07:40:00Z',
    unit: 'mg/dL',
    valueNumeric: 92,
  };

  const secondLab = {
    ...clinicalLab,
    loinc: '2085-9',
    markerName: 'HDL Cholesterol',
    valueNumeric: 62,
  };

  const glucoseEntry = (stamp: string, ids = '') =>
    `<entry><observation classCode="OBS" moodCode="EVN">
        ${ids}
        <code code="2345-7"/><statusCode code="completed"/>
        <effectiveTime value="${stamp}"/><value value="92" unit="mg/dL"/>
      </observation></entry>`;

  const clinicalDocument = (entries: string, ids = '') =>
    Buffer.from(`<ClinicalDocument xmlns="urn:hl7-org:v3">
      ${ids}
      <component><structuredBody><component><section><code code="30954-2"/>
      ${entries}
      </section></component></structuredBody></component>
    </ClinicalDocument>`);

  const clinicalXml = (stamp: string, observationId = '', documentId = '') =>
    clinicalDocument(
      glucoseEntry(
        stamp,
        observationId ? `<id root="1.2.3" extension="${observationId}"/>` : ''
      ),
      documentId ? `<id root="1.2.4" extension="${documentId}"/>` : ''
    );

  const idA = '<id root="1.2.3" extension="A"/>';
  const idB = '<id root="1.2.3" extension="B"/>';
  const idC = '<id root="1.2.4" extension="C"/>';
  const unknownId = '<id nullFlavor="UNK" root="1.1"/>';
  it.each([
    { reverse: false, corrected: true, stamp: '20261127180000' },
    { reverse: true, corrected: true, stamp: '20261127180000' },
    { reverse: false, corrected: false, stamp: '20261127070000' },
    { reverse: true, corrected: false, stamp: '20261127070000' },
  ])(
    'keeps a distinct same-day glucose sample (reverse $reverse, corrected $corrected)',
    async ({ reverse, corrected, stamp }) => {
      const { executeClinicalImport, previewClinicalRecord } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const a = glucoseEntry('20261127070000', idA);
      const b = glucoseEntry(stamp, idB);
      const submit = (entries: string) =>
        executeClinicalImport(
          user,
          clinicalImportExecuteRequestSchema.parse({
            labs: previewClinicalRecord(
              clinicalDocument(entries),
              'glucose.xml',
              'UTC'
            ).labs,
            clientRequestId: randomUUID(),
            labFileId: randomUUID(),
          })
        );
      const first = await submit(a);
      if (corrected) {
        const stored = await getLabReport(user, first.labReportId!);
        await updateLabResult(user, stored!.results[0]!.id, {
          value_numeric: 98,
        });
      }
      const next = await submit(reverse ? b + a + b : a + b + b);
      expect(next).toMatchObject({
        labsImported: 1,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      expect(
        (await listLabResults(user, { limit: 10 }))
          .map((r) => r.value_numeric)
          .sort()
      ).toEqual([92, corrected ? 98 : 92]);
      await deleteLabReport(user, first.labReportId!, corrected ? 2 : 1);
      // Only A was released. Check B was really saved, even for identical values.
      expect(await submit(b)).toMatchObject({
        labsImported: 0,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      expect(await submit(a)).toMatchObject({ labsImported: 1, errors: [] });
    }
  );

  it.each([true, false])(
    'does not double-save a preview across client versions (older first %s)',
    async (olderFirst) => {
      const { executeClinicalImport, previewClinicalRecord } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const [sample] = previewClinicalRecord(
        clinicalXml('20261127070000', 'A'),
        'glucose.xml',
        'UTC'
      ).labs;
      const older = { ...sample!, sourceObservationKey: undefined };
      const submit = (old: boolean) =>
        executeClinicalImport(user, {
          labs: [old ? older : sample!],
          clientRequestId: randomUUID(),
        });
      expect(await submit(olderFirst)).toMatchObject({
        labsImported: 1,
        errors: [],
      });
      expect(await submit(!olderFirst)).toMatchObject({
        labsImported: 0,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      expect(await listLabResults(user, { limit: 10 })).toHaveLength(1);
    }
  );

  it('matches timestamp-only retries after correction until the last same-time observation is deleted', async () => {
    const { executeClinicalImport, previewClinicalRecord } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const other = await owner();
    const sample = (id: string) =>
      previewClinicalRecord(
        clinicalXml('20261127070000', id),
        'glucose.xml',
        'UTC'
      ).labs[0]!;
    const older = { ...sample('A'), sourceObservationKey: undefined };
    const file = randomUUID();
    const submit = (id: string) =>
      executeClinicalImport(user, {
        labs: [sample(id)],
        labFileId: file,
        clientRequestId: randomUUID(),
      });
    const oldClient = (target: string, key = randomUUID()) =>
      executeClinicalImport(
        target,
        clinicalImportExecuteRequestSchema.parse({
          labs: [older],
          clientRequestId: key,
        })
      );
    const correct = async (id: string) => {
      const saved = await submit(id);
      expect(saved).toMatchObject({ labsImported: 1, errors: [] });
      const report = await getLabReport(user, saved.labReportId!);
      const row = report!.results[0]!;
      expect(row).not.toHaveProperty('clinical_timestamp_key');
      await updateLabResult(user, row.id, { value_numeric: 98 });
      return saved.labReportId!;
    };
    const skipped = { labsImported: 0, labsDuplicateSkipped: 1, errors: [] };
    const first = await correct('A');
    expect(await oldClient(user, file)).toMatchObject(skipped);
    expect(
      (await listLabResults(user, { limit: 10 })).map((r) => r.value_numeric)
    ).toEqual([98]);
    expect(await oldClient(other, file)).toMatchObject({
      labsImported: 1,
      errors: [],
    });
    const second = await correct('B');
    await deleteLabReport(user, first, 2);
    expect(await oldClient(user)).toMatchObject(skipped);
    await deleteLabReport(user, second, 2);
    const delayed = await oldClient(user, file);
    expect(delayed.labsImported).toBe(0);
    expect(delayed.errors).toHaveLength(1);
    expect(await oldClient(user)).toMatchObject({
      labsImported: 1,
      errors: [],
    });
  });

  it.each([true, false])(
    'prefers the identified sample across the batch boundary (older first %s)',
    async (olderFirst) => {
      const { executeClinicalImport } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const identified = {
        ...clinicalLab,
        sourceObservationKey: 'a'.repeat(64),
      };
      const filler = Array.from({ length: 199 }, (_, i) => ({
        ...secondLab,
        valueNumeric: i + 1,
      }));
      const result = await executeClinicalImport(user, {
        labs: [
          olderFirst ? clinicalLab : identified,
          ...filler,
          olderFirst ? identified : clinicalLab,
        ],
        clientRequestId: randomUUID(),
      });
      expect(result).toMatchObject({
        labsImported: 200,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      // A timezone change on a later preview must still find the identified row.
      expect(
        await executeClinicalImport(user, {
          labs: [{ ...identified, recordedAt: '2026-06-12T07:40:00-07:00' }],
          clientRequestId: randomUUID(),
        })
      ).toMatchObject({ labsImported: 0, labsDuplicateSkipped: 1, errors: [] });
    }
  );

  it('distinguishes same-time observations without a client request or file ID', async () => {
    const { executeClinicalImport, previewClinicalRecord } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const submit = (id: string) =>
      executeClinicalImport(user, {
        labs: previewClinicalRecord(
          clinicalXml('20261127070000', id),
          'glucose.xml',
          'UTC'
        ).labs,
      });
    const first = await submit('A');
    expect(first).toMatchObject({ labsImported: 1, errors: [] });
    expect(await submit('B')).toMatchObject({ labsImported: 1, errors: [] });
    expect(await submit('A')).toMatchObject({
      labsImported: 0,
      labsDuplicateSkipped: 1,
      errors: [],
    });
    await deleteLabReport(user, first.labReportId!, 1);
    const retry = await submit('A');
    expect(retry.labsImported).toBe(0);
    expect(retry.errors).toHaveLength(1);
    expect(await listLabResults(user, { limit: 10 })).toHaveLength(1);
  });

  it.each([
    {
      change: 'file hash missing',
      firstHash: true,
      nextHash: false,
      zone: 'UTC',
    },
    {
      change: 'file hash available',
      firstHash: false,
      nextHash: true,
      zone: 'UTC',
    },
    {
      change: 'inferred offset',
      firstHash: true,
      nextHash: true,
      zone: 'America/Los_Angeles',
    },
  ])(
    'preserves a correction across previews with a changed $change',
    async ({ firstHash, nextHash, zone }) => {
      const { executeClinicalImport, previewClinicalRecord } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const fileId = randomUUID();
      const xml = clinicalXml('20261127100000');
      const preview = (timezone: string, withHash: boolean) => {
        const { labs } = clinicalImportPreviewResponseSchema.parse(
          previewClinicalRecord(xml, 'glucose.xml', timezone)
        );
        return clinicalImportExecuteRequestSchema.parse({
          labs,
          clientRequestId: randomUUID(),
          labFileId: withHash ? fileId : undefined,
        });
      };
      const initial = preview('UTC', firstHash);
      const repeat = preview(zone, nextHash);
      expect(repeat.labs?.[0]?.sourceObservationKey).toBeDefined();
      if (zone !== 'UTC') {
        expect(repeat.labs?.[0]?.recordedAt).not.toBe(
          initial.labs?.[0]?.recordedAt
        );
      }
      const first = await executeClinicalImport(user, initial);
      const stored = await getLabReport(user, first.labReportId!);
      await updateLabResult(user, stored!.results[0]!.id, {
        value_numeric: 98,
      });
      expect(await executeClinicalImport(user, repeat)).toMatchObject({
        labsImported: 0,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      expect(await listLabResults(user, { limit: 10 })).toMatchObject([
        { value_numeric: 98 },
      ]);
    }
  );

  it.each([
    {
      difference: 'observation ID',
      first: clinicalXml('20261127', 'A', 'doc1'),
      equivalent: clinicalXml('20261127', 'A', 'doc2'),
      other: clinicalXml('20261127', 'B', 'doc2'),
    },
    {
      difference: 'observation ID after reordering equivalent identifiers',
      first: clinicalDocument(glucoseEntry('20261127', idA + idB)),
      equivalent: clinicalDocument(
        glucoseEntry('20261127', unknownId + idB + idA + idB)
      ),
      other: clinicalDocument(glucoseEntry('20261127', idB)),
    },
    {
      difference: 'document ID after reordering fallback identifiers',
      first: clinicalDocument(glucoseEntry('20261127'), idC + idA),
      equivalent: clinicalDocument(glucoseEntry('20261127'), idA + idC),
      other: clinicalDocument(glucoseEntry('20261127'), idC),
    },
    {
      difference: 'time precision',
      first: clinicalXml('20261127', 'A'),
      other: clinicalXml('20261127000000', 'A'),
    },
    {
      difference: 'explicit offset',
      first: clinicalXml('20261101013000-0700', 'A'),
      equivalent: clinicalXml('20261101013000-07:00', 'A'),
      other: clinicalXml('20261101013000-0800', 'A'),
    },
    {
      difference: 'explicit UTC versus an inferred offset',
      first: clinicalXml('20261127100000Z', 'A'),
      equivalent: clinicalXml('20261127100000+0000', 'A'),
      other: clinicalXml('20261127100000', 'A'),
    },
    {
      difference: 'document ID without an observation ID',
      first: clinicalXml('20261127', '', 'doc1'),
      other: clinicalXml('20261127', '', 'doc2'),
    },
  ])(
    'distinguishes another source by $difference after a correction',
    async ({ first, equivalent, other }) => {
      const { executeClinicalImport, previewClinicalRecord } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const submit = (xml: Buffer) =>
        executeClinicalImport(
          user,
          clinicalImportExecuteRequestSchema.parse({
            labs: previewClinicalRecord(xml, 'glucose.xml', 'UTC').labs,
            clientRequestId: randomUUID(),
            labFileId: randomUUID(),
          })
        );
      const original = await submit(first);
      const stored = await getLabReport(user, original.labReportId!);
      await updateLabResult(user, stored!.results[0]!.id, {
        value_numeric: 98,
      });
      expect(await submit(equivalent ?? first)).toMatchObject({
        labsImported: 0,
        labsDuplicateSkipped: 1,
        errors: [],
      });
      expect(await submit(other)).toMatchObject({
        labsImported: 1,
        labsDuplicateSkipped: 0,
        errors: [],
      });
    }
  );

  it.each([1, 200])(
    'recognizes an edited legacy clinical report after filtering %i overlapping rows',
    async (count) => {
      const { executeClinicalImport } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const overlap = Array.from({ length: count }, (_, i) => ({
        ...clinicalLab,
        valueNumeric: i + 1,
      }));
      const labFileId = randomUUID();
      await executeClinicalImport(user, {
        labs: overlap,
        clientRequestId: randomUUID(),
      });
      // The old server hashed just the remaining rows with the file ID
      // and had no separate source key.
      const first = await executeClinicalImport(user, {
        labs: [secondLab],
        clientRequestId: labFileId,
      });
      await db.query(
        'UPDATE lab_results SET clinical_source_key=NULL WHERE report_id=$1',
        [first.labReportId]
      );
      const stored = await getLabReport(user, first.labReportId!);
      await updateLabResult(user, stored!.results[0]!.id, {
        value_numeric: 98,
      });
      expect(
        await executeClinicalImport(user, {
          labs: [...overlap, secondLab],
          labFileId,
          clientRequestId: randomUUID(),
        })
      ).toMatchObject({ labsImported: 0, labsDuplicateSkipped: count + 1 });
      expect(await listLabReports(user, list)).toHaveLength(2);
    }
  );

  it('rolls back clinical keys with a failed batch and scopes retries to the owner', async () => {
    const user = await owner();
    const other = await owner();
    const batch = {
      ...body(),
      results: [hdl, ldl].map((row) => ({
        ...row,
        clinicalSourceKey: randomUUID(),
      })),
    };
    await expect(
      labResults.importClinicalLabBatch(user, {
        ...batch,
        results: [
          batch.results[0]!,
          {
            ...batch.results[1]!,
            marker_key: null,
            custom_marker_id: randomUUID(),
          },
        ],
      })
    ).rejects.toMatchObject({ position: 1 });
    expect(await listLabReports(user, list)).toHaveLength(0);
    expect(await labResults.importClinicalLabBatch(user, batch)).toMatchObject({
      imported: 2,
    });
    const duplicate = { ...batch, client_request_id: randomUUID() };
    expect(await labResults.importClinicalLabBatch(user, duplicate)).toEqual({
      imported: 0,
    });
    expect(
      await labResults.importClinicalLabBatch(other, duplicate)
    ).toMatchObject({ imported: 2 });
  });

  it.each([false, true])(
    'keeps a corrected row when an unchanged sibling is filtered (legacy %s)',
    async (legacy) => {
      const { executeClinicalImport } =
        await import('../services/clinicalRecordIngestionService.js');
      const user = await owner();
      const labs = [clinicalLab, secondLab];
      const labFileId = randomUUID();
      const first = await executeClinicalImport(user, {
        labs,
        labFileId,
        clientRequestId: legacy ? labFileId : randomUUID(),
      });
      const id = first.labReportId!;
      if (legacy) {
        await db.query(
          'UPDATE lab_results SET clinical_source_key=NULL WHERE report_id=$1',
          [id]
        );
      }
      const saved = await getLabReport(user, id);
      await updateLabResult(user, saved!.results[0]!.id, { value_numeric: 98 });
      const preview = () =>
        executeClinicalImport(user, {
          labs,
          labFileId,
          clientRequestId: randomUUID(),
        });
      expect(await preview()).toMatchObject({
        labsImported: 0,
        labsDuplicateSkipped: 2,
        errors: [],
      });
      expect(await listLabReports(user, list)).toHaveLength(1);
      expect(
        (await getLabReport(user, id))?.results.map((r) => r.value_numeric)
      ).toEqual([98, 62]);
      if (!legacy) {
        // Drop just HDL. Its source is available again while the correction
        // remains protected, even though both original values now look new.
        await deleteLabResult(user, saved!.results[1]!.id);
        expect(await preview()).toMatchObject({
          labsImported: 1,
          labsDuplicateSkipped: 1,
          errors: [],
        });
        expect(
          (await listLabResults(user, { limit: 10 }))
            .map((r) => r.value_numeric)
            .sort()
        ).toEqual([62, 98]);
      }
    }
  );

  it('restores a missing result from an overlapping file while keeping the other report', async () => {
    const { executeClinicalImport } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const first = await executeClinicalImport(user, {
      labs: [clinicalLab],
      clientRequestId: randomUUID(),
    });
    const labFileId = randomUUID();
    const preview = () =>
      executeClinicalImport(user, {
        labs: [clinicalLab, secondLab],
        labFileId,
        clientRequestId: randomUUID(),
      });
    const saved = await preview();
    expect(saved).toMatchObject({ labsImported: 1, labsDuplicateSkipped: 1 });
    const stored = await getLabReport(user, saved.labReportId!);
    await updateLabResult(user, stored!.results[0]!.id, { value_numeric: 68 });
    await deleteLabReport(user, first.labReportId!, 1);
    expect(await preview()).toMatchObject({
      labsImported: 1,
      labsDuplicateSkipped: 1,
      errors: [],
    });
    expect(await listLabReports(user, list)).toHaveLength(2);
    expect(
      (await listLabResults(user, { limit: 10 }))
        .map((r) => r.value_numeric)
        .sort()
    ).toEqual([68, 92]);
  });

  it('keeps one live report across concurrent previews and corrections', async () => {
    const { executeClinicalImport } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const attempts = [randomUUID(), randomUUID()].map((clientRequestId) => ({
      labs: [clinicalLab],
      clientRequestId,
    }));
    const both = await Promise.all(
      attempts.map((attempt) => executeClinicalImport(user, attempt))
    );
    expect(both.map((x) => x.labsImported).sort()).toEqual([0, 1]);
    expect(both.map((x) => x.labsDuplicateSkipped).sort()).toEqual([0, 1]);
    const [report] = await listLabReports(user, list);
    const saved = await getLabReport(user, report!.id);
    await updateLabResult(user, saved!.results[0]!.id, { value_numeric: 99 });
    const correctedPreview = {
      labs: [clinicalLab],
      clientRequestId: randomUUID(),
    };
    expect(await executeClinicalImport(user, correctedPreview)).toMatchObject({
      labsImported: 0,
      labsDuplicateSkipped: 1,
      errors: [],
    });
    expect(await listLabReports(user, list)).toHaveLength(1);
    await deleteLabReport(user, report!.id, 2);
    // Both the racing preview and the later source-key match must leave
    // receipts even though neither inserted a result.
    for (const attempt of [...attempts, correctedPreview]) {
      const retry = await executeClinicalImport(user, attempt);
      expect(retry.labsImported).toBe(0);
      expect(retry.errors).toHaveLength(1);
    }
    expect(await listLabReports(user, list)).toHaveLength(0);
  });

  it('preserves clinical batch boundaries across a partially deleted import', async () => {
    const { executeClinicalImport } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const labs = Array.from({ length: 201 }, (_, i) => ({
      ...clinicalLab,
      valueNumeric: i + 1,
    }));
    const attempt = {
      labs,
      clientRequestId: randomUUID(),
      labFileId: randomUUID(),
    };
    expect(await executeClinicalImport(user, attempt)).toMatchObject({
      labsImported: 201,
      errors: [],
    });
    const large = (await listLabReports(user, list)).find(
      (x) => x.result_count === 200
    )!;
    expect(await deleteLabReport(user, large.id, large.revision)).toBe(true);
    const retry = await executeClinicalImport(user, attempt);
    expect(retry.labsImported).toBe(0);
    expect(retry.errors).toHaveLength(1);
    expect(await listLabReports(user, list)).toHaveLength(1);
    expect(
      await executeClinicalImport(user, {
        ...attempt,
        clientRequestId: randomUUID(),
      })
    ).toMatchObject({ labsImported: 200, labsDuplicateSkipped: 1, errors: [] });
  });
  it('allows a fresh clinical import after deletion without allowing a delayed retry', async () => {
    const { executeClinicalImport } =
      await import('../services/clinicalRecordIngestionService.js');
    const user = await owner();
    const labs = [clinicalLab];
    const attempt = {
      labs,
      labFileId: randomUUID(),
      clientRequestId: randomUUID(),
    };
    const duplicate = { ...attempt, clientRequestId: randomUUID() };
    const first = await executeClinicalImport(user, attempt);
    expect(first).toMatchObject({ labsImported: 1, errors: [] });
    expect(await executeClinicalImport(user, duplicate)).toMatchObject({
      labsImported: 0,
      labsDuplicateSkipped: 1,
    });
    expect(await labResults.deleteLabReports(user, null)).toMatchObject({
      reports: 1,
      results: 1,
    });
    for (const request of [attempt, duplicate]) {
      const retry = await executeClinicalImport(user, request);
      expect(retry.labsImported).toBe(0);
      expect(retry.errors).toHaveLength(1);
      expect(await listLabReports(user, list)).toHaveLength(0);
    }
    const fresh = await executeClinicalImport(user, {
      ...attempt,
      clientRequestId: randomUUID(),
    });
    expect(fresh).toMatchObject({ labsImported: 1, errors: [] });
    expect(fresh.labReportId).not.toBe(first.labReportId);
    expect(await listLabReports(user, list)).toHaveLength(1);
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
