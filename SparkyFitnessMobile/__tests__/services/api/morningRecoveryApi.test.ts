import { apiFetch } from '../../../src/services/api/apiClient';
import { ApiError } from '../../../src/services/api/errors';
import { fetchMorningRecovery } from '../../../src/services/api/reportsApi';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

const mockApiFetch = jest.mocked(apiFetch);

const point = {
  date: '2026-11-02',
  score: 40,
  status: 'ok',
  core: 40,
  sleepLoss: null,
  vitalLoss: 0,
  feelingDelta: 0,
  referenceNights: 38,
  source: 'HealthKit',
  missing: [],
};

const response = (rows: unknown[]) => ({ end: point.date, days: 7, rows });

describe('fetchMorningRecovery', () => {
  it('reads the requested day and keeps the original fixed score', async () => {
    const row = {
      ...point,
      morning: {
        state: 'fixed',
        score: 38,
        fixedAt: '2026-11-02T08:30:00Z',
        readyAt: null,
      },
    };
    mockApiFetch.mockResolvedValueOnce(response([row]));
    await expect(fetchMorningRecovery('2026-11-02', 7)).resolves.toEqual([row]);
    expect(mockApiFetch).toHaveBeenLastCalledWith(
      expect.objectContaining({
        endpoint: '/api/reports/recovery-v4?end=2026-11-02&days=7',
        logResponseBody: false,
      })
    );
  });

  it('treats a 404 as an older server', async () => {
    mockApiFetch.mockRejectedValueOnce(new ApiError('Not found', 404));
    await expect(fetchMorningRecovery('2026-11-02', 7)).resolves.toBeNull();
  });

  it('keeps the learning status when there is no calculated score yet', async () => {
    const row = {
      ...point,
      score: null,
      status: 'learning',
      morning: {
        state: 'historical',
        score: null,
        fixedAt: null,
        readyAt: null,
      },
    };
    mockApiFetch.mockResolvedValueOnce(response([row]));
    await expect(fetchMorningRecovery('2026-11-02', 7)).resolves.toEqual([row]);
  });

  it('keeps saved and current measurements separate with range and source information', async () => {
    const savedInputs = {
      wakeAt: '2026-11-02T07:30:00Z',
      hrv: 48,
      rhr: 53,
      wrist: null,
      resp: 16,
      spo2: null,
      sleepMinutes: 446,
      ranges: { resp: { low: 15, high: 18 } },
      dailyFallback: { resp: { date: '2026-11-01' } },
    };
    const row = {
      ...point,
      source: 'HealthKit',
      nightInputs: { ...savedInputs, spo2: 97 },
      morning: {
        state: 'fixed',
        score: 38,
        fixedAt: '2026-11-02T08:30:00Z',
        readyAt: null,
        point: { ...point, score: 38, nightInputs: savedInputs },
      },
    };
    mockApiFetch.mockResolvedValueOnce(response([row]));
    await expect(fetchMorningRecovery('2026-11-02', 7)).resolves.toEqual([row]);
  });

  it('propagates operational failures instead of reporting an older server', async () => {
    const failure = new ApiError('Server error', 500);
    mockApiFetch.mockRejectedValueOnce(failure);
    await expect(fetchMorningRecovery('2026-11-02', 7)).rejects.toBe(failure);
  });

  it('rejects malformed or out-of-range scores', async () => {
    mockApiFetch.mockResolvedValueOnce(
      response([
        {
          ...point,
          score: 120,
          morning: {
            state: 'provisional',
            score: 120,
            fixedAt: null,
            readyAt: null,
          },
        },
      ])
    );
    await expect(fetchMorningRecovery('2026-11-02', 7)).rejects.toThrow();
  });
});
