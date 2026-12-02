import { describe, it, expect, vi } from 'vitest';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import path from 'node:path';
import fs from 'node:fs';
import clinicalRecordRoutes from '../routes/v2/clinicalRecordRoutes.js';

// Mock auth & permissions middlewares
vi.mock('../middleware/authMiddleware.js', () => ({
  authenticate: (req: Request, _res: Response, next: NextFunction) => {
    req.userId = 'test-user-123';
    req.authenticatedUserId = 'test-user-123';
    next();
  },
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: () => (_req: Request, _res: Response, next: NextFunction) => next(),
}));

// Mock measurementService & labResultRepository
vi.mock('../services/measurementService.js', () => ({
  default: {
    processHealthData: vi.fn().mockResolvedValue({
      processed: [{ id: 1 }, { id: 2 }],
      skipped: [],
      errors: [],
    }),
  },
}));

vi.mock('../models/labResultRepository.js', () => ({
  listLabMarkers: vi.fn().mockResolvedValue([]),
  listLabResults: vi.fn().mockResolvedValue([]),
  importLabReport: vi.fn().mockResolvedValue({
    report: { id: 'report-abc-123' },
    results: [{ id: 'res-1' }, { id: 'res-2' }],
  }),
}));

describe('Clinical Record Routes (/api/v2/clinical-records)', () => {
  const app = express();
  app.use(express.json());
  app.use('/api/v2/clinical-records', clinicalRecordRoutes);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res
      .status(err.name === 'ValidationError' ? 400 : 500)
      .json({ error: err.message });
  });

  it('returns 400 for unparseable uploads', async () => {
    const res = await request(app)
      .post('/api/v2/clinical-records/preview')
      .attach('file', Buffer.from('not an xml or zip'), 'corrupted.txt');

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('Failed to parse clinical record');
  });

  it('POST /preview parses uploaded XML and returns counts and items', async () => {
    const fixturePath = path.resolve(
      __dirname,
      'fixtures/sample_mychart_vitals_and_labs.xml'
    );
    if (!fs.existsSync(fixturePath)) return;

    const res = await request(app)
      .post('/api/v2/clinical-records/preview')
      .attach('file', fixturePath);

    expect(res.status).toBe(200);
    expect(res.body.vitalsCount).toBeGreaterThan(0);
    expect(res.body.labsCount).toBeGreaterThan(0);
    expect(Array.isArray(res.body.vitals)).toBe(true);
    expect(Array.isArray(res.body.labs)).toBe(true);
  });

  it('POST /import ingests parsed entries via JSON body', async () => {
    const res = await request(app)
      .post('/api/v2/clinical-records/import')
      .send({
        vitals: [
          {
            kind: 'systolic',
            sparkyType: 'blood_pressure_systolic',
            value: 120,
            unit: 'mmHg',
            isoDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
          },
        ],
        labs: [
          {
            markerName: 'Glucose',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueNumeric: 95,
            unit: 'mg/dL',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.vitalsImported).toBe(2); // mocked measurementService
    expect(res.body.labsImported).toBe(2); // mocked labResultRepository
    expect(res.body.labReportId).toBe('report-abc-123');
  });

  it('POST /import filters out qualitative or non-numeric labs before calling importLabReport', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importLabReport).mockClear();

    const res = await request(app)
      .post('/api/v2/clinical-records/import')
      .send({
        labs: [
          {
            markerName: 'Strep A',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueText: 'Negative',
            unit: '',
          },
          {
            markerName: 'Glucose',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueNumeric: 95,
            unit: 'mg/dL',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.labsSkipped).toBe(1);
    expect(labRepo.importLabReport).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importLabReport).mock.calls[0][1];
    expect(payload.client_request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0]).toEqual({
      marker_key: 'fasting_glucose',
      marker_name: null,
      value_numeric: 95,
      unit: 'mg/dL',
      ref_range_low: null,
      ref_range_high: null,
    });
  });

  it('POST /import preserves numeric 0 values and does not skip them', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importLabReport).mockClear();

    const res = await request(app)
      .post('/api/v2/clinical-records/import')
      .send({
        labs: [
          {
            markerName: 'Protein, Urine',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueNumeric: 0,
            unit: 'mg/dL',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.labsSkipped).toBe(0);
    expect(labRepo.importLabReport).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importLabReport).mock.calls[0][1];
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0].value_numeric).toBe(0);
  });

  it('POST /import does not invoke importLabReport when all labs are qualitative', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importLabReport).mockClear();

    const res = await request(app)
      .post('/api/v2/clinical-records/import')
      .send({
        labs: [
          {
            markerName: 'COVID-19 Rapid',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueText: 'Negative',
            unit: '',
          },
          {
            markerName: 'Influenza A',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueText: 'Not Detected',
            unit: '',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.labsSkipped).toBe(2);
    expect(res.body.labsImported).toBe(0);
    expect(labRepo.importLabReport).not.toHaveBeenCalled();
  });

  it('POST /import skips already-existing lab results and maps LOINC codes to built-in presets', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importLabReport).mockClear();
    vi.mocked(labRepo.listLabResults).mockResolvedValueOnce([
      {
        id: 'existing-res-1',
        user_id: 'test-user-123',
        marker_key: 'fasting_glucose',
        custom_marker_id: null,
        entry_date: '2026-11-27',
        value_numeric: 95,
        value_text: null,
        unit: 'mg/dL',
        ref_range_low: 70,
        ref_range_high: 99,
        lab_name: null,
        notes: null,
        source: 'report',
        created_at: '2026-11-27T10:00:00Z',
        updated_at: '2026-11-27T10:00:00Z',
      },
    ]);

    const res = await request(app)
      .post('/api/v2/clinical-records/import')
      .send({
        labs: [
          {
            markerName: 'Glucose',
            loinc: '2345-7',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueNumeric: 95,
            unit: 'mg/dL',
          },
          {
            markerName: 'Cholesterol, LDL (Calculated)',
            loinc: '13457-7',
            entryDate: '2026-11-27',
            recordedAt: '2026-11-27T10:00:00Z',
            valueNumeric: 110,
            unit: 'mg/dL',
          },
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.labsSkipped).toBe(1);
    expect(labRepo.importLabReport).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importLabReport).mock.calls[0][1];
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0]).toMatchObject({
      marker_key: 'ldl',
      marker_name: null,
      value_numeric: 110,
    });
  });
});
