import { apiFetch } from '../../../src/services/api/apiClient';
import { ApiError } from '../../../src/services/api/errors';
import { fetchMorningRecovery } from '../../../src/services/api/reportsApi';

jest.mock('../../../src/services/api/apiClient', () => ({
  apiFetch: jest.fn(),
}));

const mockApiFetch = jest.mocked(apiFetch);

describe('fetchMorningRecovery', () => {
  it('reads the requested day and keeps the original fixed score', async () => {
    const row = {
      date: '2026-11-02',
      score: 40,
      morning: { state: 'fixed', score: 38, fixedAt: '2026-11-02T08:30:00Z' },
    };
    mockApiFetch.mockResolvedValueOnce({ rows: [row] });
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
      date: '2026-11-02',
      score: null,
      status: 'learning',
      morning: { state: 'historical', score: null, fixedAt: null },
    };
    mockApiFetch.mockResolvedValueOnce({ rows: [row] });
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
      date: '2026-11-02',
      score: 40,
      source: 'HealthKit',
      nightInputs: { ...savedInputs, spo2: 97 },
      morning: {
        state: 'fixed',
        score: 38,
        fixedAt: '2026-11-02T08:30:00Z',
        point: { source: 'HealthKit', nightInputs: savedInputs },
      },
    };
    mockApiFetch.mockResolvedValueOnce({ rows: [row] });
    await expect(fetchMorningRecovery('2026-11-02', 7)).resolves.toEqual([row]);
  });

  it('propagates operational failures instead of reporting an older server', async () => {
    const failure = new ApiError('Server error', 500);
    mockApiFetch.mockRejectedValueOnce(failure);
    await expect(fetchMorningRecovery('2026-11-02', 7)).rejects.toBe(failure);
  });

  it('rejects malformed or out-of-range scores', async () => {
    mockApiFetch.mockResolvedValueOnce({
      rows: [
        {
          date: '2026-11-02',
          score: 120,
          morning: { state: 'provisional', score: 120, fixedAt: null },
        },
      ],
    });
    await expect(fetchMorningRecovery('2026-11-02', 7)).rejects.toThrow();
  });
});
