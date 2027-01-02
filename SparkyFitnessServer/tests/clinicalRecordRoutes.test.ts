import { beforeEach, describe, it, expect, vi } from 'vitest';
import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express';
// @ts-expect-error TS(7016): supertest does not publish declarations in this workspace
import request from 'supertest';
import path from 'node:path';
import fs from 'node:fs';
import clinicalRecordRoutes, {
  clinicalImportRateLimiter,
} from '../routes/v2/clinicalRecordRoutes.js';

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
  existingClinicalRequestIds: vi.fn().mockResolvedValue(new Set()),
  listLabMarkers: vi.fn().mockResolvedValue([]),
  listLabMarkerAliases: vi.fn().mockResolvedValue([]),
  listLabMarkerNames: vi.fn().mockResolvedValue([]),
  listClinicalImportCandidates: vi.fn().mockResolvedValue([]),
  importClinicalLabBatch: vi.fn().mockImplementation((_user, { results }) => ({
    imported: results.length,
    reportId: results.length ? 'report-abc-123' : undefined,
  })),
}));

vi.mock('../models/immunizationRepository.js', () => ({
  listImmunizations: vi.fn().mockResolvedValue([]),
  importImmunizations: vi.fn().mockResolvedValue(1),
}));

vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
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
    expect(res.body.labsImported).toBe(1);
    expect(res.body.labReportId).toBe('report-abc-123');
  });

  it('POST /import filters out qualitative or non-numeric labs before calling importClinicalLabBatch', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importClinicalLabBatch).mockClear();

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
    expect(labRepo.importClinicalLabBatch).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importClinicalLabBatch).mock.calls[0][1];
    expect(payload.client_request_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0]).toEqual({
      clinicalSourceKey: expect.any(String),
      marker_key: 'glucose',
      custom_marker_name: null,
      value_numeric: 95,
      unit: 'mg/dL',
      ref_range_low: null,
      ref_range_high: null,
    });
  });

  it('POST /import preserves numeric 0 values and does not skip them', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importClinicalLabBatch).mockClear();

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
    expect(labRepo.importClinicalLabBatch).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importClinicalLabBatch).mock.calls[0][1];
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0].value_numeric).toBe(0);
  });

  it('POST /import does not invoke importClinicalLabBatch when all labs are qualitative', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importClinicalLabBatch).mockClear();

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
    expect(labRepo.importClinicalLabBatch).not.toHaveBeenCalled();
  });

  it('POST /import treats an older fasting_glucose result as the same glucose', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importClinicalLabBatch).mockClear();
    vi.mocked(labRepo.listClinicalImportCandidates).mockResolvedValueOnce([
      {
        hasClinicalSource: false,
        id: 'existing-res-2',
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
        ],
      });

    expect(res.status).toBe(201);
    expect(res.body.labsSkipped).toBe(1);
    // The skipped batch still needs a retry receipt.
    expect(labRepo.importClinicalLabBatch).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(labRepo.importClinicalLabBatch).mock.calls[0][1].results
    ).toEqual([]);
  });

  it('POST /import skips already-existing lab results and maps LOINC codes to built-in presets', async () => {
    const labRepo = await import('../models/labResultRepository.js');
    vi.mocked(labRepo.importClinicalLabBatch).mockClear();
    vi.mocked(labRepo.listClinicalImportCandidates).mockResolvedValueOnce([
      {
        hasClinicalSource: false,
        id: 'existing-res-1',
        user_id: 'test-user-123',
        marker_key: 'glucose',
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
    expect(labRepo.importClinicalLabBatch).toHaveBeenCalledTimes(1);
    const payload = vi.mocked(labRepo.importClinicalLabBatch).mock.calls[0][1];
    expect(payload.results).toHaveLength(1);
    expect(payload.results[0]).toMatchObject({
      marker_key: 'ldl',
      custom_marker_name: null,
      value_numeric: 110,
    });
  });

  describe('immunizations', () => {
    beforeEach(() => clinicalImportRateLimiter.reset());

    const xml = `<?xml version="1.0"?>
<ClinicalDocument xmlns="urn:hl7-org:v3"><component><structuredBody><component>
  <section><code code="11369-6"/><title>Immunizations</title>
    <entry><substanceAdministration moodCode="EVN">
      <statusCode code="completed"/>
      <effectiveTime value="20240301"/>
      <consumable><manufacturedProduct><manufacturedMaterial>
        <code code="208" codeSystem="2.16.840.1.113883.12.292" displayName="COVID-19"/>
      </manufacturedMaterial></manufacturedProduct></consumable>
    </substanceAdministration></entry>
  </section>
</component></structuredBody></component></ClinicalDocument>`;

    it('previews the vaccines found in an uploaded document', async () => {
      const res = await request(app)
        .post('/api/v2/clinical-records/preview')
        .attach('file', Buffer.from(xml), 'DOC0001.XML');
      expect(res.status).toBe(200);
      expect(res.body.immunizationsCount).toBe(1);
      expect(res.body.immunizations[0]).toMatchObject({
        vaccineName: 'COVID-19',
        vaccineCode: '208',
        administeredOn: '2024-03-01',
      });
    });

    it('keeps a second shot the same day with a different lot, skips an identical repeat', async () => {
      const repo = await import('../models/immunizationRepository.js');
      vi.mocked(repo.listImmunizations).mockResolvedValueOnce([
        {
          vaccine_name: 'COVID-19',
          administered_on: '2024-03-01',
          lot_number: 'A1',
          dose_number: null,
        },
      ] as never);
      vi.mocked(repo.importImmunizations).mockClear();
      vi.mocked(repo.importImmunizations).mockResolvedValueOnce(1);
      const res = await request(app)
        .post('/api/v2/clinical-records/import')
        .send({
          immunizations: [
            {
              vaccineName: 'COVID-19',
              administeredOn: '2024-03-01',
              lotNumber: 'A1',
            },
            {
              vaccineName: 'COVID-19',
              administeredOn: '2024-03-01',
              lotNumber: 'B2',
            },
            {
              vaccineName: 'covid-19',
              administeredOn: '2024-03-01',
              lotNumber: 'B2',
            },
          ],
        });
      expect(res.status).toBe(201);
      expect(res.body.immunizationsSkipped).toBe(2);
      expect(
        vi.mocked(repo.importImmunizations).mock.calls[0]?.[1]
      ).toMatchObject([{ lot_number: 'B2' }]);
    });

    it('imports reviewed vaccines, skipping one already recorded that day or dated ahead', async () => {
      const repo = await import('../models/immunizationRepository.js');
      vi.mocked(repo.listImmunizations).mockResolvedValueOnce([
        { vaccine_name: 'covid-19', administered_on: '2024-03-01' },
      ] as never);
      vi.mocked(repo.importImmunizations).mockClear();
      vi.mocked(repo.importImmunizations).mockResolvedValueOnce(1);
      const res = await request(app)
        .post('/api/v2/clinical-records/import')
        .send({
          immunizations: [
            { vaccineName: 'COVID-19', administeredOn: '2024-03-01' },
            {
              vaccineName: 'Tdap',
              vaccineCode: '115',
              administeredOn: '2023-05-04',
              doseNumber: 1,
            },
            { vaccineName: 'Booked', administeredOn: '2999-01-01' },
          ],
        });
      expect(res.status).toBe(201);
      expect(res.body.immunizationsImported).toBe(1);
      expect(res.body.immunizationsSkipped).toBe(1);
      expect(res.body.immunizationsFutureSkipped).toBe(1);
      expect(vi.mocked(repo.importImmunizations).mock.calls[0]?.[1]).toEqual([
        {
          vaccine_name: 'Tdap',
          vaccine_code: '115',
          administered_on: '2023-05-04',
          dose_number: 1,
          lot_number: null,
          administered_by: null,
          site: null,
        },
      ]);
    });

    it('reports a failed vaccine import without losing the rest', async () => {
      const repo = await import('../models/immunizationRepository.js');
      vi.mocked(repo.importImmunizations).mockRejectedValueOnce(
        new Error('boom')
      );
      const res = await request(app)
        .post('/api/v2/clinical-records/import')
        .send({
          immunizations: [
            { vaccineName: 'Tdap', administeredOn: '2023-05-04' },
          ],
        });
      expect(res.status).toBe(201);
      expect(res.body.immunizationsImported).toBe(0);
      expect(res.body.errors.join(' ')).toContain('immunizations');
    });
  });
});
