import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import { UnknownLabMarkerError } from '../utils/errors.js';
import errorHandler from '../middleware/errorHandler.js';
import labResultRoutes from '../routes/v2/labResultRoutes.js';
import * as reports from '../models/labReportRepository.js';
import * as labRepo from '../models/labResultRepository.js';

vi.mock('../models/labReportRepository.js', () => ({
  listLabReports: vi.fn(),
  getLabReport: vi.fn(),
  deleteLabReport: vi.fn(),
  updateLabReport: vi.fn(),
}));

vi.mock('../models/labResultRepository.js', () => ({
  listLabMarkers: vi.fn(),
  createLabMarker: vi.fn(),
  createLabReport: vi.fn(),
  updateLabMarker: vi.fn(),
  deleteLabMarker: vi.fn(),
  listLabResults: vi.fn(),
  listLatestLabResults: vi.fn(),
  getLabResultById: vi.fn(),
  createLabResult: vi.fn(),
  updateLabResult: vi.fn(),
  deleteLabResult: vi.fn(),
  importLabReport: vi.fn(),
  deleteLabReports: vi.fn(),
  deleteResultsForMarkerKey: vi.fn(),
  listLabMarkerAliases: vi.fn(),
  deleteLabMarkerAlias: vi.fn(),
  mergeLabMarkers: vi.fn(),
  listLabMarkerNames: vi.fn(),
  setLabMarkerName: vi.fn(),
  deleteLabMarkerName: vi.fn(),
}));

vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'test-user-id';
    req.authenticatedUserId = 'test-user-id';
    next();
  },
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn(
    () =>
      (
        _req: express.Request,
        _res: express.Response,
        next: express.NextFunction
      ) =>
        next()
  ),
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/lab-results', labResultRoutes);
app.use(errorHandler);

const ID = uuidv4();
const result = {
  id: ID,
  user_id: 'test-user-id',
  marker_key: 'hba1c',
  custom_marker_id: null,
  entry_date: '2026-09-12',
  value_numeric: 5.1,
  value_text: null,
  unit: '%',
  ref_range_low: 4.8,
  ref_range_high: 5.6,
  lab_name: null,
  notes: null,
  source: 'manual' as const,
  created_at: '2026-09-12T10:00:00.000Z',
  updated_at: '2026-09-12T10:00:00.000Z',
};

describe('Lab result routes (v2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('markers', () => {
    it('lists the custom markers', async () => {
      vi.mocked(labRepo.listLabMarkers).mockResolvedValue([]);
      const res = await request(app).get('/api/v2/lab-results/markers');
      expect(res.statusCode).toBe(200);
      expect(labRepo.listLabMarkers).toHaveBeenCalledWith(
        'test-user-id',
        'test-user-id'
      );
    });

    it('rejects a reversed range', async () => {
      const res = await request(app)
        .post('/api/v2/lab-results/markers')
        .send({ name: 'ApoB', ref_range_low: 9, ref_range_high: 3 });
      expect(res.statusCode).toBe(400);
      expect(labRepo.createLabMarker).not.toHaveBeenCalled();
    });

    it('creates a marker', async () => {
      vi.mocked(labRepo.createLabMarker).mockResolvedValue({
        id: ID,
        user_id: 'test-user-id',
        name: 'ApoB',
        unit: 'mg/dL',
        ref_range_low: null,
        ref_range_high: 90,
        created_at: result.created_at,
        updated_at: result.updated_at,
      });
      const res = await request(app)
        .post('/api/v2/lab-results/markers')
        .send({ name: 'ApoB', unit: 'mg/dL', ref_range_high: 90 });
      expect(res.statusCode).toBe(201);
      expect(labRepo.createLabMarker).toHaveBeenCalledWith(
        'test-user-id',
        expect.objectContaining({ name: 'ApoB', unit: 'mg/dL' }),
        'test-user-id'
      );
    });

    it('returns 404 for a malformed or unknown marker id', async () => {
      expect(
        (await request(app).delete('/api/v2/lab-results/markers/nope'))
          .statusCode
      ).toBe(404);
      vi.mocked(labRepo.deleteLabMarker).mockResolvedValue(false);
      expect(
        (await request(app).delete(`/api/v2/lab-results/markers/${ID}`))
          .statusCode
      ).toBe(404);
    });
  });

  describe('merging markers', () => {
    const summary = {
      dry_run: true,
      moved: 2,
      deleted_markers: 1,
      unit_conflicts: [],
      same_day: [],
    };

    it('previews a merge into a built-in marker', async () => {
      vi.mocked(labRepo.mergeLabMarkers).mockResolvedValue(summary);
      const res = await request(app)
        .post('/api/v2/lab-results/markers/merge')
        .send({
          target: { marker_key: 'total_cholesterol' },
          sources: [{ custom_marker_id: ID }],
          dry_run: true,
        });
      expect(res.statusCode).toBe(200);
      expect(res.body).toEqual(summary);
      expect(labRepo.mergeLabMarkers).toHaveBeenCalledWith(
        'test-user-id',
        {
          target: { marker_key: 'total_cholesterol' },
          sources: [{ custom_marker_id: ID }],
          dry_run: true,
        },
        'test-user-id'
      );
    });

    it('rejects merging a marker into itself or an unknown key', async () => {
      const self = await request(app)
        .post('/api/v2/lab-results/markers/merge')
        .send({
          target: { custom_marker_id: ID },
          sources: [{ custom_marker_id: ID }],
        });
      expect(self.statusCode).toBe(400);
      const unknown = await request(app)
        .post('/api/v2/lab-results/markers/merge')
        .send({
          target: { marker_key: 'not_a_marker' },
          sources: [{ custom_marker_id: ID }],
        });
      expect(unknown.statusCode).toBe(400);
      const both = await request(app)
        .post('/api/v2/lab-results/markers/merge')
        .send({
          target: { marker_key: 'hba1c', custom_marker_id: ID },
          sources: [{ custom_marker_id: uuidv4() }],
        });
      expect(both.statusCode).toBe(400);
      expect(labRepo.mergeLabMarkers).not.toHaveBeenCalled();
    });

    it("returns 404 when a marker is not the user's", async () => {
      vi.mocked(labRepo.mergeLabMarkers).mockResolvedValue(null);
      const res = await request(app)
        .post('/api/v2/lab-results/markers/merge')
        .send({
          target: { marker_key: 'hba1c' },
          sources: [{ custom_marker_id: ID }],
        });
      expect(res.statusCode).toBe(404);
    });

    it('lists and deletes aliases', async () => {
      vi.mocked(labRepo.listLabMarkerAliases).mockResolvedValue([]);
      expect(
        (await request(app).get('/api/v2/lab-results/markers/aliases'))
          .statusCode
      ).toBe(200);
      expect(
        (await request(app).delete('/api/v2/lab-results/markers/aliases/x'))
          .statusCode
      ).toBe(404);
      vi.mocked(labRepo.deleteLabMarkerAlias).mockResolvedValue(true);
      expect(
        (await request(app).delete(`/api/v2/lab-results/markers/aliases/${ID}`))
          .statusCode
      ).toBe(200);
    });
  });

  describe('built-in marker names', () => {
    it('lists, sets and clears a name', async () => {
      vi.mocked(labRepo.listLabMarkerNames).mockResolvedValue([]);
      expect(
        (await request(app).get('/api/v2/lab-results/markers/names')).statusCode
      ).toBe(200);

      const named = {
        marker_key: 'hba1c',
        display_name: 'A1C',
        updated_at: '2026-12-08T00:00:00.000Z',
      };
      vi.mocked(labRepo.setLabMarkerName).mockResolvedValue(named);
      const set = await request(app)
        .put('/api/v2/lab-results/markers/names/hba1c')
        .send({ display_name: '  A1C ' });
      expect(set.statusCode).toBe(200);
      expect(labRepo.setLabMarkerName).toHaveBeenCalledWith(
        'test-user-id',
        'hba1c',
        'A1C',
        'test-user-id'
      );

      vi.mocked(labRepo.deleteLabMarkerName).mockResolvedValue(false);
      expect(
        (await request(app).delete('/api/v2/lab-results/markers/names/hba1c'))
          .statusCode
      ).toBe(404);
    });

    it('refuses an unknown marker key and an empty name', async () => {
      vi.mocked(labRepo.setLabMarkerName).mockClear();
      expect(
        (
          await request(app)
            .put('/api/v2/lab-results/markers/names/not_a_marker')
            .send({ display_name: 'X' })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await request(app)
            .put('/api/v2/lab-results/markers/names/hba1c')
            .send({ display_name: '  ' })
        ).statusCode
      ).toBe(400);
      expect(labRepo.setLabMarkerName).not.toHaveBeenCalled();
    });
  });

  describe('moving a result', () => {
    it('accepts one target marker and refuses two', async () => {
      vi.mocked(labRepo.updateLabResult).mockResolvedValue(result);
      expect(
        (
          await request(app)
            .put(`/api/v2/lab-results/entries/${ID}`)
            .send({ marker_key: 'ldl' })
        ).statusCode
      ).toBe(200);
      expect(
        (
          await request(app)
            .put(`/api/v2/lab-results/entries/${ID}`)
            .send({ marker_key: 'ldl', custom_marker_id: ID })
        ).statusCode
      ).toBe(400);
      expect(
        (
          await request(app)
            .put(`/api/v2/lab-results/entries/${ID}`)
            .send({ marker_key: 'nope' })
        ).statusCode
      ).toBe(400);
    });
  });

  describe('fasting', () => {
    it('accepts the flag on a new result and on an edit', async () => {
      vi.mocked(labRepo.createLabResult).mockResolvedValue({
        ...result,
        fasting: true,
      });
      const created = await request(app)
        .post('/api/v2/lab-results/entries')
        .send({
          marker_key: 'hba1c',
          entry_date: '2026-09-12',
          value_numeric: 5.1,
          fasting: true,
        });
      expect(created.statusCode).toBe(201);
      expect(labRepo.createLabResult).toHaveBeenCalledWith(
        'test-user-id',
        expect.objectContaining({ fasting: true }),
        'test-user-id'
      );

      vi.mocked(labRepo.updateLabResult).mockResolvedValue({
        ...result,
        fasting: null,
      });
      const edited = await request(app)
        .put(`/api/v2/lab-results/entries/${ID}`)
        .send({ fasting: null });
      expect(edited.statusCode).toBe(200);
      expect(labRepo.updateLabResult).toHaveBeenCalledWith(
        'test-user-id',
        ID,
        expect.objectContaining({ fasting: null }),
        'test-user-id'
      );
    });

    it('rejects a fasting value that is not a boolean', async () => {
      const res = await request(app)
        .put(`/api/v2/lab-results/entries/${ID}`)
        .send({ fasting: 'yes' });
      expect(res.statusCode).toBe(400);
    });
  });

  describe('entries', () => {
    it('lists with filters and a default limit', async () => {
      vi.mocked(labRepo.listLabResults).mockResolvedValue([result]);
      const res = await request(app).get(
        '/api/v2/lab-results/entries?markerKey=hba1c'
      );
      expect(res.statusCode).toBe(200);
      expect(labRepo.listLabResults).toHaveBeenCalledWith(
        'test-user-id',
        expect.objectContaining({ markerKey: 'hba1c', limit: 1000 }),
        'test-user-id'
      );
    });

    it('returns 400 for conflicting filters', async () => {
      const res = await request(app).get(
        `/api/v2/lab-results/entries?markerKey=hba1c&markerId=${ID}`
      );
      expect(res.statusCode).toBe(400);
    });

    it('returns the latest result per marker', async () => {
      vi.mocked(labRepo.listLatestLabResults).mockResolvedValue([result]);
      const res = await request(app).get('/api/v2/lab-results/latest');
      expect(res.body).toHaveLength(1);
    });

    it('creates several results for one marker on one day', async () => {
      vi.mocked(labRepo.createLabResult).mockResolvedValue(result);
      const body = {
        marker_key: 'hba1c',
        entry_date: '2026-09-12',
        value_numeric: 5.1,
        unit: '%',
      };
      expect(
        (await request(app).post('/api/v2/lab-results/entries').send(body))
          .statusCode
      ).toBe(201);
      expect(
        (await request(app).post('/api/v2/lab-results/entries').send(body))
          .statusCode
      ).toBe(201);
      expect(labRepo.createLabResult).toHaveBeenCalledTimes(2);
    });

    it('returns 400 for an invalid body', async () => {
      const res = await request(app)
        .post('/api/v2/lab-results/entries')
        .send({ marker_key: 'hba1c', entry_date: '2026-09-12' });
      expect(res.statusCode).toBe(400);
    });

    it('returns 400 when the custom marker is not the user’s', async () => {
      vi.mocked(labRepo.createLabResult).mockResolvedValue(null);
      const res = await request(app).post('/api/v2/lab-results/entries').send({
        custom_marker_id: ID,
        entry_date: '2026-09-12',
        value_numeric: 3,
      });
      expect(res.statusCode).toBe(400);
    });

    it('validates and forwards a linked result revision and reports a stale edit', async () => {
      const url = `/api/v2/lab-results/entries/${ID}`;
      for (const report_revision of [0, null, 1.5, '2']) {
        await request(app)
          .put(url)
          .send({ report_revision, notes: 'New note' })
          .expect(400);
      }
      expect(labRepo.updateLabResult).not.toHaveBeenCalled();
      const edit = { report_revision: 2, notes: 'New note' };
      vi.mocked(labRepo.updateLabResult).mockRejectedValueOnce(
        Object.assign(new Error('Report changed'), { status: 409 })
      );
      await request(app).put(url).send(edit).expect(409);
      expect(labRepo.updateLabResult).toHaveBeenCalledWith(
        'test-user-id',
        ID,
        edit,
        'test-user-id'
      );
    });

    it('updates a result and 404s when it is missing', async () => {
      vi.mocked(labRepo.updateLabResult).mockResolvedValueOnce(result);
      expect(
        (
          await request(app)
            .put(`/api/v2/lab-results/entries/${ID}`)
            .send({ notes: 'fasting' })
        ).statusCode
      ).toBe(200);
      vi.mocked(labRepo.updateLabResult).mockResolvedValueOnce(null);
      expect(
        (
          await request(app)
            .put(`/api/v2/lab-results/entries/${ID}`)
            .send({ notes: 'fasting' })
        ).statusCode
      ).toBe(404);
    });

    it('answers a database range violation with 400, not 500', async () => {
      const dbError = Object.assign(new Error('violates check constraint'), {
        code: '23514',
        constraint: 'lab_results_ref_range_check',
      });
      vi.mocked(labRepo.updateLabResult).mockRejectedValue(dbError);
      const res = await request(app)
        .put(`/api/v2/lab-results/entries/${ID}`)
        .send({ ref_range_high: 5 });
      expect(res.statusCode).toBe(400);
      expect(res.body.error).toBe(
        'ref_range_low must not exceed ref_range_high'
      );
    });

    it('deletes a result', async () => {
      vi.mocked(labRepo.deleteLabResult).mockResolvedValue(true);
      const res = await request(app).delete(
        `/api/v2/lab-results/entries/${ID}`
      );
      expect(res.statusCode).toBe(200);
    });
  });

  describe('imports', () => {
    const reportBody = {
      lab_name: 'Quest',
      entry_date: '2026-09-12',
      results: [
        { marker_key: 'hba1c', value_numeric: 5.1, unit: '%' },
        { marker_name: 'ApoB', value_numeric: 80, unit: 'mg/dL' },
      ],
    };

    it('saves a reviewed report', async () => {
      vi.mocked(labRepo.importLabReport).mockResolvedValue({
        report: {
          id: ID,
          user_id: 'test-user-id',
          lab_name: 'Quest',
          collected_on: '2026-09-12',
          created_at: result.created_at,
        },
        results: [result],
      });
      const res = await request(app)
        .post('/api/v2/lab-results/imports')
        .send(reportBody);
      expect(res.statusCode).toBe(201);
      expect(labRepo.importLabReport).toHaveBeenCalledWith(
        'test-user-id',
        expect.objectContaining({ entry_date: '2026-09-12' }),
        'test-user-id'
      );
    });

    it('rejects a result with both or neither marker, and an empty report', async () => {
      const post = (results: unknown[]) =>
        request(app)
          .post('/api/v2/lab-results/imports')
          .send({ entry_date: '2026-09-12', results });
      expect(
        (
          await post([
            { marker_key: 'hba1c', marker_name: 'x', value_numeric: 1 },
          ])
        ).statusCode
      ).toBe(400);
      expect((await post([{ value_numeric: 1 }])).statusCode).toBe(400);
      expect((await post([])).statusCode).toBe(400);
      expect(labRepo.importLabReport).not.toHaveBeenCalled();
    });

    it('deletes every import, or one report', async () => {
      vi.mocked(labRepo.deleteLabReports).mockResolvedValue({
        reports: 2,
        results: 9,
        markers: 1,
      });
      const all = await request(app).delete('/api/v2/lab-results/imports');
      expect(all.body).toEqual({ reports: 2, results: 9, markers: 1 });
      expect(labRepo.deleteLabReports).toHaveBeenLastCalledWith(
        'test-user-id',
        null,
        'test-user-id'
      );

      await request(app).delete(`/api/v2/lab-results/imports/${ID}`);
      expect(labRepo.deleteLabReports).toHaveBeenLastCalledWith(
        'test-user-id',
        ID,
        'test-user-id'
      );
    });

    it('answers 404 for an unknown or malformed report id', async () => {
      vi.mocked(labRepo.deleteLabReports).mockResolvedValue(null);
      expect(
        (await request(app).delete(`/api/v2/lab-results/imports/${ID}`))
          .statusCode
      ).toBe(404);
      expect(
        (await request(app).delete('/api/v2/lab-results/imports/nope'))
          .statusCode
      ).toBe(404);
    });
  });

  describe('deleting the results of a built-in marker', () => {
    it('deletes them by marker key', async () => {
      vi.mocked(labRepo.deleteResultsForMarkerKey).mockResolvedValue(3);
      const res = await request(app).delete(
        '/api/v2/lab-results/entries?markerKey=hba1c'
      );
      expect(res.body).toEqual({ results: 3 });
    });

    it('rejects a missing or unknown marker key', async () => {
      expect(
        (await request(app).delete('/api/v2/lab-results/entries')).statusCode
      ).toBe(400);
      expect(
        (
          await request(app).delete(
            '/api/v2/lab-results/entries?markerKey=nope'
          )
        ).statusCode
      ).toBe(400);
      expect(labRepo.deleteResultsForMarkerKey).not.toHaveBeenCalled();
    });
  });
});

describe('POST /api/v2/lab-results/reports', () => {
  const path = '/api/v2/lab-results/reports';
  const body = {
    client_request_id: uuidv4(),
    entry_date: '2026-09-12',
    collected_time: '08:30',
    results: [{ marker_key: 'hdl', value_numeric: 62, unit: 'mg/dL' }],
  };
  it.each([false, true])(
    'returns the saved group on replay=%s',
    async (replayed) => {
      const saved = {
        report: {
          id: uuidv4(),
          user_id: 'test-user-id',
          lab_name: null,
          collected_on: body.entry_date,
          created_at: result.created_at,
        },
        results: [result],
      };
      vi.mocked(labRepo.createLabReport).mockResolvedValueOnce({
        ...saved,
        replayed,
      });
      const response = await request(app).post(path).send(body);
      expect(response.status).toBe(replayed ? 200 : 201);
      expect(response.body).toEqual(saved);
      expect(labRepo.createLabReport).toHaveBeenCalledWith(
        'test-user-id',
        body,
        'test-user-id'
      );
    }
  );
  it.each([
    { collected_time: '24:00' },
    { collected_time: '9:00' },
    { entry_date: '2026-02-29' },
    { origin: 'csv' },
    { client_request_id: null },
    { results: [] },
    { results: Array(201).fill(body.results[0]) },
  ])('rejects an invalid group %#', async (invalid) => {
    vi.mocked(labRepo.createLabReport).mockClear();
    await request(app)
      .post(path)
      .send({ ...body, ...invalid })
      .expect(400);
    expect(labRepo.createLabReport).not.toHaveBeenCalled();
  });
  it('returns the row of an unavailable custom marker', async () => {
    vi.mocked(labRepo.createLabReport).mockRejectedValueOnce(
      new UnknownLabMarkerError(0)
    );
    const res = await request(app)
      .post(path)
      .send({
        ...body,
        results: [{ custom_marker_id: uuidv4(), value_numeric: 1 }],
      })
      .expect(400);
    expect(res.body.details.results[0].custom_marker_id._errors).toHaveLength(
      1
    );
  });
  it('returns a conflict for a request key from another origin', async () => {
    vi.mocked(labRepo.createLabReport).mockRejectedValueOnce(
      Object.assign(new Error('Key conflict'), { status: 409 })
    );
    await request(app).post(path).send(body).expect(409);
  });
  it('reports validation errors at the row that supplied them', async () => {
    const res = await request(app)
      .post(path)
      .send({
        ...body,
        results: [
          ...body.results,
          { ...body.results[0], value_text: 'positive' },
        ],
      })
      .expect(400);
    expect(res.body.details.results[1].value_numeric._errors).toHaveLength(1);
  });
});

describe('report history', () => {
  const base = '/api/v2/lab-results/reports';
  const path = base + '/' + ID;
  const row = { id: uuidv4(), marker_key: 'hdl', value_numeric: 45 };
  const body = { revision: 1, results: [row] };
  it('validates pagination and scopes the request to the acting user', async () => {
    vi.mocked(reports.listLabReports).mockResolvedValueOnce([]);
    await request(app)
      .get(base + '?limit=10&offset=5')
      .expect(200, []);
    expect(reports.listLabReports).toHaveBeenCalledWith(
      'test-user-id',
      { limit: 10, offset: 5 },
      'test-user-id'
    );
    await request(app)
      .get(base + '?limit=5000')
      .expect(400);
    await request(app)
      .get(base + '?offset=-2')
      .expect(400);
  });
  it('returns 404 for malformed and inaccessible reports', async () => {
    await request(app)
      .get(base + '/bad')
      .expect(404);
    vi.mocked(reports.getLabReport).mockResolvedValueOnce(null);
    await request(app).get(path).expect(404);
    vi.mocked(reports.updateLabReport).mockResolvedValueOnce(null);
    await request(app).put(path).send(body).expect(404);
    vi.mocked(reports.deleteLabReport).mockResolvedValueOnce(false);
    await request(app).delete(path).send({ revision: 1 }).expect(404);
  });
  it('requires a revision and a nonempty unique set of measurements, and rejects origin changes', async () => {
    for (const invalid of [
      { revision: 0 },
      { revision: undefined },
      { origin: 'manual' },
      { results: [] },
      { results: [row, row] },
      { results: [{ ...row, id: undefined, value_text: 'other' }] },
    ]) {
      await request(app)
        .put(path)
        .send({ ...body, ...invalid })
        .expect(400);
    }
    await request(app).delete(path).send({}).expect(400);
  });
  it('can retain legacy numeric and text values and returns a stale edit conflict', async () => {
    const edit = {
      revision: 2,
      results: [{ ...row, value_text: 'qualified' }],
    };
    vi.mocked(reports.updateLabReport).mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { status: 409 })
    );
    await request(app).put(path).send(edit).expect(409);
    expect(reports.updateLabReport).toHaveBeenCalledWith(
      'test-user-id',
      ID,
      edit,
      'test-user-id'
    );
  });
  it('deletes the requested revision only', async () => {
    vi.mocked(reports.deleteLabReport).mockResolvedValueOnce(true);
    await request(app).delete(path).send({ revision: 2 }).expect(204);
    expect(reports.deleteLabReport).toHaveBeenCalledWith(
      'test-user-id',
      ID,
      2,
      'test-user-id'
    );
  });
});
