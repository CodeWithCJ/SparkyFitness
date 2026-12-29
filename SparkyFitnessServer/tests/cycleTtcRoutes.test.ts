import { vi, beforeEach, describe, expect, it } from 'vitest';
// @ts-expect-error supertest has no bundled types in this project
import request from 'supertest';
import express from 'express';
import cycleRepository from '../models/cycleRepository.js';
import cycleService from '../services/cycleService.js';
import cycleRoutes from '../routes/v2/cycleRoutes.js';

vi.mock('../models/cycleRepository.js');
vi.mock('../services/cycleService.js');
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn(async () => 'UTC'),
}));

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.userId = 'testUser';
  next();
});
app.use('/api/v2/cycle', cycleRoutes);

describe('Cycle TTC Routes', () => {
  beforeEach(() => vi.clearAllMocks());

  it('POST /tests creates a test entry', async () => {
    const entry = {
      id: '550e8400-e29b-41d4-a716-446655440001',
      user_id: 'testUser',
      entry_date: '2026-03-12',
      test_type: 'opk',
      result: 'peak',
      notes: null,
    };
    vi.mocked(cycleRepository.createTestEntry).mockResolvedValue(entry);

    const res = await request(app)
      .post('/api/v2/cycle/tests')
      .send({ entry_date: '2026-03-12', test_type: 'opk', result: 'peak' });

    expect(res.statusCode).toBe(201);
    expect(res.body).toEqual(entry);
    expect(cycleRepository.createTestEntry).toHaveBeenCalledWith('testUser', {
      entry_date: '2026-03-12',
      test_type: 'opk',
      result: 'peak',
    });
  });

  it('POST /tests rejects invalid test_type', async () => {
    const res = await request(app).post('/api/v2/cycle/tests').send({
      entry_date: '2026-03-12',
      test_type: 'blood-test',
      result: 'positive',
    });

    expect(res.statusCode).toBe(400);
  });

  it('GET /tests returns tests in date range', async () => {
    const list = [
      {
        id: '550e8400-e29b-41d4-a716-446655440001',
        entry_date: '2026-03-12',
        test_type: 'opk',
        result: 'peak',
      },
    ];
    vi.mocked(cycleRepository.listTestEntries).mockResolvedValue(list);

    const res = await request(app)
      .get('/api/v2/cycle/tests')
      .query({ startDate: '2026-03-01', endDate: '2026-03-31' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(list);
    expect(cycleRepository.listTestEntries).toHaveBeenCalledWith(
      'testUser',
      '2026-03-01',
      '2026-03-31'
    );
  });

  it('DELETE /tests/:id deletes a test entry', async () => {
    vi.mocked(cycleRepository.deleteTestEntry).mockResolvedValue(true);

    const res = await request(app).delete(
      '/api/v2/cycle/tests/550e8400-e29b-41d4-a716-446655440001'
    );

    expect(res.statusCode).toBe(204);
    expect(cycleRepository.deleteTestEntry).toHaveBeenCalledWith(
      'testUser',
      '550e8400-e29b-41d4-a716-446655440001'
    );
  });

  it('DELETE /tests/:id returns 404 if not found', async () => {
    vi.mocked(cycleRepository.deleteTestEntry).mockResolvedValue(false);

    const res = await request(app).delete(
      '/api/v2/cycle/tests/550e8400-e29b-41d4-a716-446655440002'
    );

    expect(res.statusCode).toBe(404);
  });

  it('GET /fertility returns computed fertility data', async () => {
    const data = {
      ovulationEstimate: {
        date: '2026-03-15',
        basis: 'calendar',
        confidence: 'medium',
      },
      conceptionProbability: { probability: 0.1, band: 'medium' },
      fertileWindowSeries: [],
      dpo: null,
      bbtShiftStatus: {
        coverline: null,
        confirmedOvulationDate: null,
        isConfirmed: false,
      },
    };
    vi.mocked(cycleService.getFertility).mockResolvedValue(data as any);

    const res = await request(app)
      .get('/api/v2/cycle/fertility')
      .query({ date: '2026-03-10' });

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual(data);
    expect(cycleService.getFertility).toHaveBeenCalledWith(
      'testUser',
      '2026-03-10'
    );
  });

  const entryId = '550e8400-e29b-41d4-a716-446655440001';
  const body = {
    entry_date: '2026-03-12',
    tested_at: '2026-03-12T19:15:00.000Z',
    test_type: 'opk',
    result: 'invalid',
    tc_ratio: 1.2,
    notes: 'darker line',
  };

  it('PUT /tests/:id replaces the entry for the signed-in user', async () => {
    vi.mocked(cycleRepository.updateTestEntry).mockResolvedValue({
      id: entryId,
      ...body,
    });

    const res = await request(app)
      .put(`/api/v2/cycle/tests/${entryId}`)
      .send(body);

    expect(res.statusCode).toBe(200);
    expect(cycleRepository.updateTestEntry).toHaveBeenCalledWith(
      'testUser',
      entryId,
      body
    );
  });

  it('PUT /tests/:id returns 404 for an entry that is not theirs', async () => {
    vi.mocked(cycleRepository.updateTestEntry).mockResolvedValue(null);

    const res = await request(app)
      .put(`/api/v2/cycle/tests/${entryId}`)
      .send(body);

    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['a pregnancy result on an ovulation test', { result: 'faint' }],
    ['a ratio above the limit', { tc_ratio: 11 }],
    ['a ratio on a pregnancy test', { test_type: 'hpt', result: 'positive' }],
    ['a time without a zone', { tested_at: '2026-03-12 19:15' }],
  ])('rejects %s', async (_label, change) => {
    const res = await request(app)
      .post('/api/v2/cycle/tests')
      .send({ ...body, ...change });

    expect(res.statusCode).toBe(400);
    expect(cycleRepository.createTestEntry).not.toHaveBeenCalled();
  });
});
