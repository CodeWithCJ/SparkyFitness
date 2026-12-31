import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import bowelTrackingRoutes from '../routes/v2/bowelTrackingRoutes.js';
import bowelTrackingService from '../services/bowelTrackingService.js';

vi.mock('../services/bowelTrackingService.js', () => ({
  MAX_HISTORY_DAYS: 366,
  default: {
    getDaySummary: vi.fn(),
    getHistory: vi.fn(),
    getContext: vi.fn(),
    getMovements: vi.fn(),
    createMovement: vi.fn(),
    updateMovement: vi.fn(),
    deleteMovement: vi.fn(),
    markNoMovement: vi.fn(),
    unmarkNoMovement: vi.fn(),
    countImportable: vi.fn(),
    importFromSymptoms: vi.fn(),
  },
}));

const session = vi.hoisted(() => ({ actingUserId: 'owner' }));
const permissionTypes = vi.hoisted(() => [] as string[]);

vi.mock('../middleware/checkPermissionMiddleware.js', () => ({
  default: vi.fn((type: string) => {
    permissionTypes.push(type);
    return (
      _req: express.Request,
      _res: express.Response,
      next: express.NextFunction
    ) => next();
  }),
}));

vi.mock('../middleware/onBehalfOfMiddleware.js', () => ({
  default: (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner';
    req.authenticatedUserId = session.actingUserId;
    req.originalUserId = session.actingUserId;
    next();
  },
}));

const app = express();
app.use(express.json());
app.use('/api/v2/bowel-tracking', bowelTrackingRoutes);
app.use(errorHandler);

const base = '/api/v2/bowel-tracking';
const row = { id: 'm1' } as never;

describe('bowel tracking routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    session.actingUserId = 'owner';
  });

  it('is guarded by the symptom permission, not check-in', () => {
    expect(permissionTypes).toEqual(['symptoms']);
  });

  it('answers 201 for a new movement and 200 for a repeated client_id', async () => {
    const create = vi.mocked(bowelTrackingService.createMovement);
    create.mockResolvedValueOnce({ row, created: true });
    create.mockResolvedValueOnce({ row, created: false });
    const body = { entry_date: '2026-03-01', bristol_type: 4 };

    expect((await request(app).post(`${base}/entries`).send(body)).status).toBe(
      201
    );
    expect((await request(app).post(`${base}/entries`).send(body)).status).toBe(
      200
    );
    expect(create).toHaveBeenCalledWith('owner', 'owner', body);
  });

  it.each([
    { entry_date: '2026-03-01', bristol_type: 8 },
    { entry_date: '2026-03-01', colour: 'purple' },
    { entry_date: '2026-03-01', pain: 11 },
    { entry_date: 'March 1' },
  ])('refuses %o', async (body) => {
    const res = await request(app).post(`${base}/entries`).send(body);
    expect(res.status).toBe(400);
    expect(bowelTrackingService.createMovement).not.toHaveBeenCalled();
  });

  it('refuses a range that is backwards or too long', async () => {
    for (const range of [
      'startDate=2026-03-02&endDate=2026-03-01',
      'startDate=2024-01-01&endDate=2026-01-01',
    ]) {
      const res = await request(app).get(`${base}/history?${range}`);
      expect(res.status).toBe(400);
    }
    expect(bowelTrackingService.getHistory).not.toHaveBeenCalled();
  });

  it('answers 409 when marking a day that has a movement', async () => {
    vi.mocked(bowelTrackingService.markNoMovement).mockResolvedValue(false);
    const res = await request(app)
      .post(`${base}/no-movement`)
      .send({ entry_date: '2026-03-01' });
    expect(res.status).toBe(409);
  });

  it('answers 404 for a movement that is not there', async () => {
    vi.mocked(bowelTrackingService.deleteMovement).mockResolvedValue(false);
    const res = await request(app).delete(
      `${base}/entries/00000000-0000-4000-8000-000000000000`
    );
    expect(res.status).toBe(404);
  });

  it('keeps the import to the owner', async () => {
    session.actingUserId = 'delegate';
    expect((await request(app).get(`${base}/import`)).status).toBe(403);
    expect((await request(app).post(`${base}/import`)).status).toBe(403);
    expect(bowelTrackingService.importFromSymptoms).not.toHaveBeenCalled();

    session.actingUserId = 'owner';
    vi.mocked(bowelTrackingService.importFromSymptoms).mockResolvedValue(3);
    const res = await request(app).post(`${base}/import`);
    expect(res.body).toEqual({ imported: 3 });
  });
});
