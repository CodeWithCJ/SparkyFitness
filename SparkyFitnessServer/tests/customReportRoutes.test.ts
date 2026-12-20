import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import customReportRoutes from '../routes/v2/customReportRoutes.js';
import * as repo from '../models/customReportRepository.js';
import * as dataService from '../services/customReportService.js';
import { CUSTOM_REPORT_MAX_REPORTS } from '@workspace/shared';

vi.mock('../models/customReportRepository.js', async () => {
  // Keep the real error classes: the route tells them apart with instanceof.
  const actual = await vi.importActual<
    typeof import('../models/customReportRepository.js')
  >('../models/customReportRepository.js');
  return {
    CustomReportNameTakenError: actual.CustomReportNameTakenError,
    CustomReportLimitError: actual.CustomReportLimitError,
    listCustomReports: vi.fn(),
    createCustomReport: vi.fn(),
    updateCustomReport: vi.fn(),
    deleteCustomReport: vi.fn(),
  };
});
vi.mock('../services/customReportService.js', () => ({
  getCustomReportData: vi.fn(),
}));
vi.mock('../middleware/ipRateLimit.js', () => ({
  makeIpRateLimit: () => (_req: unknown, _res: unknown, next: () => void) =>
    next(),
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
vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    _req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => next(),
}));

const app = express();
app.use(express.json());
app.use('/api/v2/custom-reports', customReportRoutes);
app.use(errorHandler);

// A delegate: the signed-in person differs from the account being acted on.
const delegateApp = express();
delegateApp.use(express.json());
delegateApp.use((req, _res, next) => {
  req.originalUserId = 'delegate-user-id';
  next();
});
delegateApp.use('/api/v2/custom-reports', customReportRoutes);
delegateApp.use(errorHandler);

const ID = '3f1f2a54-6d6e-4a55-9a0e-0d3a8f1b2c3d';

const validConfig = () => ({
  version: 1,
  bucket: 'week',
  series: [
    {
      id: 'protein',
      label: 'Protein',
      source: { kind: 'metric', metric: 'protein' },
      axis: 'left',
      chart: 'line',
      color: 0,
      smoothing: 'none',
    },
    {
      id: 'weight',
      label: 'Weight',
      source: { kind: 'metric', metric: 'weight' },
      axis: 'right',
      chart: 'line',
      color: 1,
      smoothing: 'none',
    },
    {
      id: 'per_kg',
      label: 'Protein per kg',
      source: { kind: 'formula', expression: 'protein / weight' },
      axis: 'right',
      chart: 'bar',
      color: 2,
      smoothing: 'sma',
    },
  ],
});
const validBody = () => ({ name: 'Protein per kg', config: validConfig() });
const saved = () => ({
  id: ID,
  name: 'Protein per kg',
  config: validConfig(),
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/v2/custom-reports', () => {
  it('lists the person reports', async () => {
    vi.mocked(repo.listCustomReports).mockResolvedValue([saved() as never]);
    const res = await request(app).get('/api/v2/custom-reports');
    expect(res.status).toBe(200);
    expect(res.body.reports).toHaveLength(1);
    expect(repo.listCustomReports).toHaveBeenCalledWith(
      'test-user-id',
      'test-user-id'
    );
  });

  it('refuses someone acting on the owner behalf', async () => {
    const res = await request(delegateApp).get('/api/v2/custom-reports');
    expect(res.status).toBe(403);
    expect(repo.listCustomReports).not.toHaveBeenCalled();
  });
});

describe('POST /api/v2/custom-reports', () => {
  it('saves a valid report', async () => {
    vi.mocked(repo.createCustomReport).mockResolvedValue(saved() as never);
    const res = await request(app)
      .post('/api/v2/custom-reports')
      .send(validBody());
    expect(res.status).toBe(201);
    expect(res.body.id).toBe(ID);
    expect(repo.createCustomReport).toHaveBeenCalledWith(
      'test-user-id',
      expect.objectContaining({ name: 'Protein per kg' }),
      'test-user-id'
    );
  });

  it('refuses a formula that does not read, saying where', async () => {
    const body = validBody();
    body.config.series[2]!.source = {
      kind: 'formula',
      expression: 'protein /',
    };
    const res = await request(app).post('/api/v2/custom-reports').send(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.details)).toContain(
      'series.2.source.expression'
    );
    expect(repo.createCustomReport).not.toHaveBeenCalled();
  });

  it('refuses a formula that names neither a metric nor a series', async () => {
    const body = validBody();
    body.config.series[2]!.source = {
      kind: 'formula',
      expression: 'protein / bitcoin',
    };
    const res = await request(app).post('/api/v2/custom-reports').send(body);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body.details)).toContain(
      'is not one of your series'
    );
  });

  it('refuses a missing name, an unknown metric and a script in place of a formula', async () => {
    for (const body of [
      { config: validConfig() },
      { name: '   ', config: validConfig() },
      (() => {
        const b = validBody();
        b.config.series[0]!.source = {
          kind: 'metric',
          metric: 'bitcoin',
        } as never;
        return b;
      })(),
      (() => {
        const b = validBody();
        b.config.series[2]!.source = {
          kind: 'formula',
          expression: 'process.exit(1)',
        };
        return b;
      })(),
    ]) {
      const res = await request(app).post('/api/v2/custom-reports').send(body);
      expect(res.status).toBe(400);
    }
    expect(repo.createCustomReport).not.toHaveBeenCalled();
  });

  it('answers 409 when the name is taken or the limit is reached', async () => {
    vi.mocked(repo.createCustomReport).mockRejectedValueOnce(
      new repo.CustomReportNameTakenError()
    );
    const taken = await request(app)
      .post('/api/v2/custom-reports')
      .send(validBody());
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('REPORT_NAME_TAKEN');

    vi.mocked(repo.createCustomReport).mockRejectedValueOnce(
      new repo.CustomReportLimitError()
    );
    const limit = await request(app)
      .post('/api/v2/custom-reports')
      .send(validBody());
    expect(limit.status).toBe(409);
    expect(limit.body.code).toBe('REPORT_LIMIT');
    expect(limit.body.error).toContain(String(CUSTOM_REPORT_MAX_REPORTS));
  });

  it('refuses someone acting on the owner behalf', async () => {
    const res = await request(delegateApp)
      .post('/api/v2/custom-reports')
      .send(validBody());
    expect(res.status).toBe(403);
    expect(repo.createCustomReport).not.toHaveBeenCalled();
  });
});

describe('PUT /api/v2/custom-reports/:id', () => {
  it('replaces a report', async () => {
    vi.mocked(repo.updateCustomReport).mockResolvedValue(saved() as never);
    const res = await request(app)
      .put(`/api/v2/custom-reports/${ID}`)
      .send(validBody());
    expect(res.status).toBe(200);
    expect(repo.updateCustomReport).toHaveBeenCalledWith(
      'test-user-id',
      ID,
      expect.anything(),
      'test-user-id'
    );
  });

  it('answers 404 for a report the person does not have', async () => {
    vi.mocked(repo.updateCustomReport).mockResolvedValue(null);
    const res = await request(app)
      .put(`/api/v2/custom-reports/${ID}`)
      .send(validBody());
    expect(res.status).toBe(404);
  });

  it('answers 400 for an id that is not a uuid, and 409 for a name already used', async () => {
    expect(
      (
        await request(app)
          .put('/api/v2/custom-reports/not-an-id')
          .send(validBody())
      ).status
    ).toBe(400);
    vi.mocked(repo.updateCustomReport).mockRejectedValueOnce(
      new repo.CustomReportNameTakenError()
    );
    expect(
      (await request(app).put(`/api/v2/custom-reports/${ID}`).send(validBody()))
        .status
    ).toBe(409);
  });
});

describe('DELETE /api/v2/custom-reports/:id', () => {
  it('deletes, or answers 404, or refuses a bad id', async () => {
    vi.mocked(repo.deleteCustomReport).mockResolvedValueOnce(true);
    expect(
      (await request(app).delete(`/api/v2/custom-reports/${ID}`)).status
    ).toBe(200);
    vi.mocked(repo.deleteCustomReport).mockResolvedValueOnce(false);
    expect(
      (await request(app).delete(`/api/v2/custom-reports/${ID}`)).status
    ).toBe(404);
    expect((await request(app).delete('/api/v2/custom-reports/1')).status).toBe(
      400
    );
  });
});

describe('GET /api/v2/custom-reports/data', () => {
  it('reads the metrics once each over the range', async () => {
    vi.mocked(dataService.getCustomReportData).mockResolvedValue({
      metrics: { protein: { '2026-11-01': 120 } },
    });
    const res = await request(app).get(
      '/api/v2/custom-reports/data?metrics=protein,protein&startDate=2026-11-01&endDate=2026-11-30'
    );
    expect(res.status).toBe(200);
    expect(res.body.metrics.protein['2026-11-01']).toBe(120);
    expect(dataService.getCustomReportData).toHaveBeenCalledWith(
      'test-user-id',
      {
        metrics: ['protein'],
        startDate: '2026-11-01',
        endDate: '2026-11-30',
      }
    );
  });

  it('is not shadowed by the :id routes', async () => {
    vi.mocked(dataService.getCustomReportData).mockResolvedValue({
      metrics: {},
    });
    const res = await request(app).get(
      '/api/v2/custom-reports/data?metrics=steps&startDate=2026-11-01&endDate=2026-11-02'
    );
    expect(res.status).toBe(200);
  });

  it('refuses unknown metrics, no metrics, too many, and a bad or overlong range', async () => {
    for (const query of [
      'metrics=nope&startDate=2026-11-01&endDate=2026-11-02',
      'startDate=2026-11-01&endDate=2026-11-02',
      'metrics=mood,energy,focus,steps,protein,fat,carbs,calories,caffeine,alcohol,weight,water,iron&startDate=2026-11-01&endDate=2026-11-02',
      'metrics=steps&startDate=2026-11-05&endDate=2026-11-02',
      'metrics=steps&startDate=2019-01-01&endDate=2026-11-02',
    ]) {
      const res = await request(app).get(
        `/api/v2/custom-reports/data?${query}`
      );
      expect(res.status, query).toBe(400);
    }
    expect(dataService.getCustomReportData).not.toHaveBeenCalled();
  });

  it('refuses someone acting on the owner behalf', async () => {
    const res = await request(delegateApp).get(
      '/api/v2/custom-reports/data?metrics=steps&startDate=2026-11-01&endDate=2026-11-02'
    );
    expect(res.status).toBe(403);
  });
});
