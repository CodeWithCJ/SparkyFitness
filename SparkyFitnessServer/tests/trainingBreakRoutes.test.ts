import { beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error TS7016 supertest typing
import request from 'supertest';
import express from 'express';
import errorHandler from '../middleware/errorHandler.js';
import { TrainingBreakOverlapError } from '../models/trainingBreakRepository.js';
import trainingBreakRoutes from '../routes/v2/trainingBreakRoutes.js';
import * as service from '../services/trainingBreakService.js';

vi.mock('../models/trainingBreakRepository.js', () => ({
  TrainingBreakOverlapError: class TrainingBreakOverlapError extends Error {},
}));
vi.mock('../services/trainingBreakService.js', () => ({
  TrainingBreakDatesError: class TrainingBreakDatesError extends Error {},
  getTrainingBreaks: vi.fn(),
  startTrainingBreak: vi.fn(),
  updateTrainingBreak: vi.fn(),
  deleteTrainingBreak: vi.fn(),
  endTrainingBreak: vi.fn(),
  stillOffTraining: vi.fn(),
  returnToTraining: vi.fn(),
}));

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
app.use('/tb', trainingBreakRoutes);
app.use(errorHandler);

const ID = '22222222-2222-4222-8222-222222222222';
const body = {
  reason: 'away',
  start_date: '2026-12-10',
  end_date: '2026-12-16',
  activity: 'none',
};
const answer = { today: '2026-12-10', breaks: [] } as unknown as Awaited<
  ReturnType<typeof service.startTrainingBreak>
>;

beforeEach(() => {
  vi.clearAllMocks();
  actingAs = 'owner';
});

describe('training break routes', () => {
  it('refuses a helper everything, so the reason stays with the person', async () => {
    actingAs = 'helper';
    expect((await request(app).get('/tb')).status).toBe(403);
    expect((await request(app).post('/tb').send(body)).status).toBe(403);
    expect(service.getTrainingBreaks).not.toHaveBeenCalled();
    expect(service.startTrainingBreak).not.toHaveBeenCalled();
  });

  it('starts time off', async () => {
    vi.mocked(service.startTrainingBreak).mockResolvedValue(answer);
    const res = await request(app).post('/tb').send(body);
    expect(res.status).toBe(201);
    expect(service.startTrainingBreak).toHaveBeenCalledWith(
      'owner',
      expect.objectContaining(body)
    );
  });

  it('refuses easy training while sick and an end before the start', async () => {
    for (const bad of [
      { ...body, reason: 'sick', activity: 'easy' },
      { ...body, end_date: '2026-12-09' },
      { ...body, start_date: '2026-02-30' },
    ]) {
      expect((await request(app).post('/tb').send(bad)).status).toBe(400);
    }
    expect(service.startTrainingBreak).not.toHaveBeenCalled();
  });

  it('answers an overlap with 409', async () => {
    vi.mocked(service.startTrainingBreak).mockRejectedValue(
      new TrainingBreakOverlapError()
    );
    expect((await request(app).post('/tb').send(body)).status).toBe(409);
  });

  it('answers 404 for an unknown or malformed id', async () => {
    vi.mocked(service.updateTrainingBreak).mockResolvedValue(null);
    expect((await request(app).put(`/tb/${ID}`).send(body)).status).toBe(404);
    expect((await request(app).delete('/tb/nope')).status).toBe(404);
    expect(service.deleteTrainingBreak).not.toHaveBeenCalled();
  });

  it('keeps or ends the time off by the answer to a check-in', async () => {
    const path = `/tb/${ID}/check-in`;
    await request(app).post(path).send({ still_off: true });
    expect(service.stillOffTraining).toHaveBeenCalledWith('owner', ID);
    expect(service.endTrainingBreak).not.toHaveBeenCalled();
    await request(app).post(path).send({ still_off: false });
    expect(service.endTrainingBreak).toHaveBeenCalledWith('owner', ID);
  });
});
