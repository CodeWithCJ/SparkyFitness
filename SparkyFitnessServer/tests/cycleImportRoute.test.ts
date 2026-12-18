import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';
import express from 'express';
import cycleRepository from '../models/cycleRepository.js';
import cycleImportRepository from '../models/cycleImportRepository.js';
import cycleService from '../services/cycleService.js';
import cycleRoutes from '../routes/v2/cycleRoutes.js';

vi.mock('../models/cycleRepository.js');
vi.mock('../models/cycleImportRepository.js');
vi.mock('../services/cycleService.js');
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'Europe/London'),
}));

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use((req, _res, next) => {
  req.userId = 'testUser';
  next();
});
app.use('/api/v2/cycle', cycleRoutes);

const day = {
  date: '2026-01-03',
  flow: 'heavy',
  symptoms: ['cramps'],
  moods: ['sad'],
  unmatched: ['Symptom: Acne'],
};

describe('POST /api/v2/cycle/import (#1819)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the days for the signed-in person and works the cycles out again', async () => {
    const counts = {
      flowDays: 1,
      symptoms: 1,
      moods: 1,
      tests: 0,
      intercourse: 0,
      bodySigns: 0,
      notes: 1,
      keptExisting: 0,
    };
    vi.mocked(cycleImportRepository.importCycleDays).mockResolvedValue(counts);
    vi.mocked(cycleRepository.getSettings).mockResolvedValue({
      birth_control_method: 'none',
    });

    const res = await request(app)
      .post('/api/v2/cycle/import')
      .send({ format: 'flo', keepUnmatchedAsNotes: true, days: [day] });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(counts);
    expect(cycleImportRepository.importCycleDays).toHaveBeenCalledWith(
      'testUser',
      'Europe/London',
      { format: 'flo', keepUnmatchedAsNotes: true, days: [day] }
    );
    expect(cycleService.recomputeCycles).toHaveBeenCalledWith(
      'testUser',
      'none'
    );
  });

  it.each([
    ['no days', { format: 'flo', keepUnmatchedAsNotes: true, days: [] }],
    [
      'an unknown format',
      { format: 'clue', keepUnmatchedAsNotes: true, days: [day] },
    ],
    [
      'a symptom Sparky does not track',
      {
        format: 'csv',
        keepUnmatchedAsNotes: true,
        days: [{ ...day, symptoms: ['made_up'] }],
      },
    ],
    [
      'a bad date',
      {
        format: 'csv',
        keepUnmatchedAsNotes: true,
        days: [{ ...day, date: '03/01/2026' }],
      },
    ],
  ])('refuses %s', async (_name, body) => {
    const res = await request(app).post('/api/v2/cycle/import').send(body);
    expect(res.statusCode).toBe(400);
    expect(cycleImportRepository.importCycleDays).not.toHaveBeenCalled();
  });
});
