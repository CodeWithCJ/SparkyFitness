import { getHydrationNutritionRange } from '@/api/Reports/reportsService';
import { apiCall } from '@/api/api';

jest.mock('@/api/api', () => ({ apiCall: jest.fn() }));
const mockApiCall = jest.mocked(apiCall);

beforeEach(() => {
  mockApiCall.mockReset();
  mockApiCall.mockResolvedValue({ days: [] });
});

it('splits a multi-year range into sequential, inclusive windows for the active profile', async () => {
  const day = (date: string) => ({
    date,
    water_ml: 1000,
    caffeine_mg: 0,
    alcohol_g: 0,
  });
  mockApiCall
    .mockResolvedValueOnce({ days: [day('2026-01-01')] })
    .mockResolvedValueOnce({ days: [day('2027-01-02')] });

  const result = await getHydrationNutritionRange(
    '2026-01-01',
    '2027-06-30',
    'profile'
  );
  expect(result.days.map((row) => row.date)).toEqual([
    '2026-01-01',
    '2027-01-02',
  ]);
  expect(
    mockApiCall.mock.calls.map(([url]) => {
      const params = new URLSearchParams(String(url).split('?')[1]);
      return [params.get('start'), params.get('end'), params.get('userId')];
    })
  ).toEqual([
    ['2026-01-01', '2027-01-01', 'profile'],
    ['2027-01-02', '2027-06-30', 'profile'],
  ]);
});

it('propagates a failed chunk rather than returning partial data', async () => {
  mockApiCall
    .mockResolvedValueOnce({ days: [] })
    .mockRejectedValueOnce(new Error('unavailable'));
  await expect(
    getHydrationNutritionRange('2026-01-01', '2027-06-30')
  ).rejects.toThrow('unavailable');
});

it('rejects an inverted range', async () => {
  await expect(
    getHydrationNutritionRange('2026-02-01', '2026-01-01')
  ).rejects.toThrow();
  expect(mockApiCall).not.toHaveBeenCalled();
});

it.each([
  ['2024-02-29', '2026-02-28', 2],
  ['2023-02-28', '2026-02-28', 3],
  ['2021-02-28', '2026-02-28', 5],
])('covers %s through %s without gaps', async (start, end, expectedCalls) => {
  await getHydrationNutritionRange(start, end);
  const windows = mockApiCall.mock.calls.map(([url]) => {
    const params = new URLSearchParams(String(url).split('?')[1]);
    return { start: params.get('start'), end: params.get('end') };
  });
  expect(windows).toHaveLength(expectedCalls);
  expect(windows[0]?.start).toBe(start);
  expect(windows[windows.length - 1]?.end).toBe(end);
  for (let i = 1; i < windows.length; i++) {
    const previousEnd = new Date(`${windows[i - 1]?.end}T00:00:00Z`);
    previousEnd.setUTCDate(previousEnd.getUTCDate() + 1);
    expect(windows[i]?.start).toBe(previousEnd.toISOString().slice(0, 10));
  }
});
