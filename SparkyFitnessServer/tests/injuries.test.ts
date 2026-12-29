import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import injuryRoutes from '../routes/v2/injuryRoutes.js';
import {
  addInjuryCheckin,
  createInjury,
  listInjuries,
  InjuryNotStartedError,
  InjuryRecoveredError,
} from '../models/injuryRepository.js';

vi.mock('../models/injuryRepository.js', () => {
  class InjurySideError extends Error {}
  class InjuryDatesError extends Error {}
  class InjuryRecoveredError extends Error {}
  class InjuryEntryNotFoundError extends Error {}
  class InjuryNotStartedError extends Error {}
  return {
    InjurySideError,
    InjuryDatesError,
    InjuryRecoveredError,
    InjuryEntryNotFoundError,
    InjuryNotStartedError,
    addInjuryCheckin: vi.fn(),
    createInjury: vi.fn(),
    deleteInjury: vi.fn(),
    deleteInjuryCheckin: vi.fn(),
    getInjury: vi.fn(),
    listInjuries: vi.fn(),
    updateInjury: vi.fn(),
  };
});

let actingAs = 'owner';
const app = express();
app.use(express.json());
app.use(
  (
    req: express.Request,
    _res: express.Response,
    next: express.NextFunction
  ) => {
    req.userId = 'owner';
    req.authenticatedUserId = actingAs;
    req.originalUserId = actingAs;
    next();
  }
);
app.use('/api/v2/injuries', injuryRoutes);
app.use(errorHandler);

const id = '11111111-1111-4111-8111-111111111111';
const calf = { area: 'calf', side: 'left', started_on: '2026-12-01' };
const rating = { moment: 'after', pain: 4, entry_date: '2026-12-02' };

describe('injury routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actingAs = 'owner';
  });

  it('refuses someone acting for the owner', async () => {
    actingAs = 'delegate';
    expect((await request(app).get('/api/v2/injuries')).status).toBe(403);
    expect(
      (await request(app).post('/api/v2/injuries').send(calf)).status
    ).toBe(403);
    expect(listInjuries).not.toHaveBeenCalled();
    expect(createInjury).not.toHaveBeenCalled();
  });

  it('needs a side for a limb and none for the midline', async () => {
    for (const body of [
      { ...calf, side: 'none' },
      { ...calf, area: 'lowerBack' },
    ]) {
      const res = await request(app).post('/api/v2/injuries').send(body);
      expect(res.status).toBe(400);
    }
    expect(createInjury).not.toHaveBeenCalled();
  });

  it.each([-1, 11, 2.5])('rejects pain %s', async (pain) => {
    const res = await request(app)
      .post(`/api/v2/injuries/${id}/checkins`)
      .send({ ...rating, pain });
    expect(res.status).toBe(400);
  });

  it.each([0, 10])('accepts pain %s', async (pain) => {
    vi.mocked(addInjuryCheckin).mockResolvedValue({
      id,
      injury_id: id,
      moment: 'after',
      pain,
      entry_date: '2026-12-02',
      checked_at: '2026-12-02T10:00:00.000Z',
      exercise_entry_id: null,
    });
    const res = await request(app)
      .post(`/api/v2/injuries/${id}/checkins`)
      .send({ ...rating, pain });
    expect(res.status).toBe(201);
  });

  it('answers 409 for a recovered injury', async () => {
    vi.mocked(addInjuryCheckin).mockRejectedValue(new InjuryRecoveredError());
    const res = await request(app)
      .post(`/api/v2/injuries/${id}/checkins`)
      .send(rating);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INJURY_RECOVERED');
  });

  it('answers 409 for a day before the injury started', async () => {
    vi.mocked(addInjuryCheckin).mockRejectedValue(new InjuryNotStartedError());
    const res = await request(app)
      .post(`/api/v2/injuries/${id}/checkins`)
      .send(rating);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INJURY_NOT_STARTED');
  });

  it('answers 404 for a malformed id', async () => {
    const res = await request(app).get('/api/v2/injuries/nope');
    expect(res.status).toBe(404);
  });
});
