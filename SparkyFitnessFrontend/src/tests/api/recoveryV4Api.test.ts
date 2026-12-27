import { apiCall, HttpApiError } from '@/api/api';
import {
  getLatestAppleHealthNight,
  getRecoveryV4,
} from '@/api/Reports/recoveryV4Api';

jest.mock('@/api/api', () => ({
  ...jest.requireActual('@/api/api'),
  apiCall: jest.fn(),
}));

it('retains the selected and saved inputs separately and accepts rows with withheld inputs', async () => {
  const snapshot = {
    date: '2000-01-03',
    score: 44,
    status: 'ok',
    core: 45,
    sleepLoss: 1,
    vitalLoss: 0,
    feelingDelta: 0,
    referenceNights: 38,
    source: 'healthkit',
    missing: [],
  };
  const nightInputs = {
    wakeAt: '2000-01-03T08:30:00Z',
    hrv: 46,
    rhr: 62,
    sleepMinutes: 404,
    wrist: null,
    resp: 14.5,
    spo2: 96,
    ranges: { hrv: { low: 40, high: 55 } },
    dailyFallback: { spo2: { date: '2000-01-02' } },
  };
  jest.mocked(apiCall).mockResolvedValue({
    end: snapshot.date,
    days: 7,
    rows: [
      { ...snapshot, date: '2000-01-02' },
      {
        ...snapshot,
        nightInputs: { ...nightInputs, hrv: 49 },
        morning: {
          state: 'fixed',
          score: snapshot.score,
          point: { ...snapshot, nightInputs },
          fixedAt: '2000-01-03T10:00:00Z',
          readyAt: null,
        },
      },
    ],
  });
  const result = await getRecoveryV4(snapshot.date, 7);
  expect(result).not.toBeNull();
  expect(result?.rows[0]?.nightInputs).toBeUndefined();
  expect(result?.rows[1]?.nightInputs?.hrv).toBe(49);
  expect(result?.rows[1]?.morning?.point?.nightInputs).toEqual(nightInputs);
});

it('treats a missing recovery endpoint as an older server', async () => {
  jest.mocked(apiCall).mockResolvedValue(null);
  await expect(getRecoveryV4('2000-01-03', 7)).resolves.toBeNull();
  expect(apiCall).toHaveBeenCalledWith(
    '/reports/recovery-v4?end=2000-01-03&days=7',
    { method: 'GET', suppress404Toast: true }
  );
});

describe('Apple Health history rate limit', () => {
  const recent = '2000-04-13';
  const earlier = '2000-01-14';
  const start = '2000-01-01';
  const userId = 'subject';
  const rateLimit = new HttpApiError(
    'Too many requests',
    429,
    undefined,
    undefined,
    2
  );

  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(apiCall).mockReset();
  });

  afterEach(() => jest.useRealTimers());

  it('waits for Retry-After and retries the same window', async () => {
    const measurements = { sleepMinutes: 420, hrv: 64, rhr: 49, wrist: null };
    jest
      .mocked(apiCall)
      .mockResolvedValueOnce({ end: recent, days: 90, rows: [] })
      .mockRejectedValueOnce(rateLimit)
      .mockResolvedValueOnce({
        end: earlier,
        days: 30,
        rows: [
          {
            date: start,
            score: null,
            status: 'learning',
            core: null,
            sleepLoss: null,
            vitalLoss: null,
            feelingDelta: 0,
            referenceNights: 0,
            source: 'healthkit',
            missing: [],
            appleHealthNight: measurements,
          },
        ],
      });

    const signal = new AbortController().signal;
    const promise = getLatestAppleHealthNight(start, recent, userId, signal);
    await jest.advanceTimersByTimeAsync(1999);
    expect(apiCall).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1);
    await expect(promise).resolves.toEqual({ date: start, measurements });
    expect(
      jest.mocked(apiCall).mock.calls.map(([endpoint]) => endpoint)
    ).toEqual([
      `/reports/recovery-v4?end=${recent}&days=90&userId=${userId}`,
      `/reports/recovery-v4?end=${earlier}&days=30&userId=${userId}`,
      `/reports/recovery-v4?end=${earlier}&days=30&userId=${userId}`,
    ]);
  });

  it('cancels the delay when the scan is aborted', async () => {
    jest.mocked(apiCall).mockRejectedValueOnce(rateLimit);
    const controller = new AbortController();
    const promise = getLatestAppleHealthNight(
      start,
      recent,
      userId,
      controller.signal
    );
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AbortError',
    });
    await jest.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
    await jest.advanceTimersByTimeAsync(2000);
    expect(apiCall).toHaveBeenCalledTimes(1);
  });

  it('does not retry the same window indefinitely', async () => {
    jest.mocked(apiCall).mockRejectedValue(rateLimit);
    const signal = new AbortController().signal;
    const promise = getLatestAppleHealthNight(start, recent, userId, signal);
    const assertion = expect(promise).rejects.toBe(rateLimit);
    await jest.advanceTimersByTimeAsync(2000);
    await assertion;
    expect(apiCall).toHaveBeenCalledTimes(2);
  });
});
