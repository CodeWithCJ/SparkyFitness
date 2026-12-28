import { apiCall } from '@/api/api';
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
      {
        ...snapshot,
        date: '2000-01-02',
        morning: {
          state: 'historical',
          score: null,
          fixedAt: null,
          readyAt: null,
        },
      },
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
    { method: 'GET', suppress404Toast: true, suppressErrorToast: true }
  );
});

describe('latest Apple Health night', () => {
  const start = '2000-01-01';
  const end = '2004-12-31';
  const signal = new AbortController().signal;

  beforeEach(() => jest.mocked(apiCall).mockReset());

  it('uses one request across the whole report period and returns the night', async () => {
    const night = {
      date: start,
      measurements: { sleepMinutes: 420, hrv: 64, rhr: 49, wrist: null },
    };
    jest.mocked(apiCall).mockResolvedValueOnce(night);
    await expect(
      getLatestAppleHealthNight(start, end, 'subject', signal)
    ).resolves.toEqual(night);
    expect(apiCall).toHaveBeenCalledTimes(1);
    expect(apiCall).toHaveBeenCalledWith(
      `/reports/apple-health-night?start=${start}&end=${end}&userId=subject`,
      {
        method: 'GET',
        signal,
        suppress404Toast: true,
        suppressErrorToast: true,
      }
    );
  });

  it('ends after one request when no Apple Health night exists', async () => {
    jest.mocked(apiCall).mockResolvedValueOnce(null);
    await expect(
      getLatestAppleHealthNight(start, end, undefined, signal)
    ).resolves.toBeNull();
    expect(apiCall).toHaveBeenCalledTimes(1);
  });
});
