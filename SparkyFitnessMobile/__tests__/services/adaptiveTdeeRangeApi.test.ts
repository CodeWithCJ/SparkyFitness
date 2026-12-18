import { fetchAdaptiveTdeeRange } from '../../src/services/api/reportsApi';
import { apiFetch } from '../../src/services/api/apiClient';

jest.mock('../../src/services/api/apiClient', () => ({ apiFetch: jest.fn() }));

const api = jest.mocked(apiFetch);

beforeEach(() => jest.resetAllMocks());

test('asks for the window and returns the validated answer', async () => {
  api.mockResolvedValue({
    granularity: 'daily',
    days: [
      {
        date: '2026-11-02',
        tdee: 2500,
        confidence: 'HIGH',
        isFallback: false,
        daysOfData: 40,
        estimateStatus: 'adaptive',
      },
    ],
  });
  const result = await fetchAdaptiveTdeeRange('2026-11-01', '2026-11-02');
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      endpoint:
        '/api/adaptive-tdee/range?startDate=2026-11-01&endDate=2026-11-02',
    })
  );
  expect(result.granularity).toBe('daily');
  expect(result.days[0]?.tdee).toBe(2500);
});

test('refuses an answer that is not the contract', async () => {
  api.mockResolvedValue({ granularity: 'hourly', days: [] });
  await expect(
    fetchAdaptiveTdeeRange('2026-11-01', '2026-11-02')
  ).rejects.toThrow();
});

test('passes on a failed request', async () => {
  api.mockRejectedValue(new Error('offline'));
  await expect(
    fetchAdaptiveTdeeRange('2026-11-01', '2026-11-02')
  ).rejects.toThrow('offline');
});
