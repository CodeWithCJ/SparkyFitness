import { vi, beforeEach, describe, expect, it } from 'vitest';
import { fetchHeartRateSamples } from '../integrations/googlehealth/googleHealthService.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import {
  downsampleToMinutes,
  MAX_INTRADAY_DAYS,
  syncIntradayHeartRate,
} from '../integrations/googlehealth/googleHealthIntradayHeartRate.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../integrations/googlehealth/googleHealthService.js', () => ({
  fetchHeartRateSamples: vi.fn(),
}));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn().mockResolvedValue(1),
}));
// parseHeartRateSamples lives beside workout code that imports the DB layer.
vi.mock('../models/workoutTelemetryRepository.js', () => ({
  getWorkoutEntriesWithoutHeartRate: vi.fn(),
}));
vi.mock('../services/exerciseEntryService.js', () => ({
  default: { attachWatchTelemetryToExerciseEntry: vi.fn() },
}));

/** A Google Health `heart-rate` data point as the v4 API returns it. */
function point(iso: string, bpm: number) {
  return {
    heartRate: {
      beatsPerMinute: String(bpm),
      sampleTime: { physicalTime: iso, utcOffset: '28800s' },
    },
    dataSource: { device: { displayName: 'Fitbit Air' } },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('downsampleToMinutes', () => {
  it('averages readings into one sample per clock minute', () => {
    const result = downsampleToMinutes([
      { t: '2026-12-06T08:09:01.000Z', bpm: 70 },
      { t: '2026-12-06T08:09:30.000Z', bpm: 73 },
      { t: '2026-12-06T08:09:59.000Z', bpm: 76 },
      { t: '2026-12-06T08:10:02.000Z', bpm: 80 },
    ]);
    expect(result).toEqual([
      { t: '2026-12-06T08:09:00.000Z', bpm: 73 },
      { t: '2026-12-06T08:10:00.000Z', bpm: 80 },
    ]);
  });

  it('returns nothing for no readings', () => {
    expect(downsampleToMinutes([])).toEqual([]);
  });
});

describe('syncIntradayHeartRate', () => {
  const NOW = Date.parse('2026-12-06T09:00:00Z'); // 17:00 in Perth

  it('fetches and writes one local day at a time, capped at now', async () => {
    vi.mocked(fetchHeartRateSamples)
      // Dec 5 (Perth)
      .mockResolvedValueOnce({
        dataPoints: [point('2026-12-05T10:00:20Z', 60)],
      })
      // Dec 6 (Perth), newest first as the API returns them
      .mockResolvedValueOnce({
        dataPoints: [
          point('2026-12-06T08:10:05Z', 80),
          point('2026-12-06T08:09:40Z', 74),
          point('2026-12-06T08:09:10Z', 70),
        ],
      });

    const written = await syncIntradayHeartRate(
      'user-1',
      '2026-12-05',
      '2026-12-06',
      'Australia/Perth',
      'token',
      NOW,
      0
    );

    expect(written).toBe(3);
    // Perth midnight Dec 5 = 16:00Z Dec 4; the last day stops at "now".
    expect(fetchHeartRateSamples).toHaveBeenNthCalledWith(
      1,
      'user-1',
      '2026-12-04T16:00:00.000Z',
      '2026-12-05T16:00:00.000Z',
      'token'
    );
    expect(fetchHeartRateSamples).toHaveBeenNthCalledWith(
      2,
      'user-1',
      '2026-12-05T16:00:00.000Z',
      '2026-12-06T09:00:00.000Z',
      'token'
    );

    const calls = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(calls).toHaveLength(2);

    const [, , metric, source, day1, opts1] = calls[0];
    expect(metric).toBe('heart_rate');
    expect(source).toBe('Google Health');
    expect(day1).toEqual([
      {
        entry_date: '2026-12-05',
        timestamp: new Date('2026-12-05T10:00:00Z'),
        bpm: 60,
      },
    ]);
    expect(opts1).toEqual({
      mode: 'merge',
      window: {
        startMs: Date.parse('2026-12-04T16:00:00Z'),
        endMs: Date.parse('2026-12-05T16:00:00Z'),
      },
      keepLinked: true,
      skipLinkedMinutes: true,
      days: ['2026-12-05'],
    });

    const [, , , , day2, opts2] = calls[1];
    expect(day2).toEqual([
      {
        entry_date: '2026-12-06',
        timestamp: new Date('2026-12-06T08:09:00Z'),
        bpm: 72,
      },
      {
        entry_date: '2026-12-06',
        timestamp: new Date('2026-12-06T08:10:00Z'),
        bpm: 80,
      },
    ]);
    expect(opts2).toEqual({
      mode: 'merge',
      window: {
        startMs: Date.parse('2026-12-05T16:00:00Z'),
        endMs: NOW,
      },
      keepLinked: true,
      skipLinkedMinutes: true,
      days: ['2026-12-06'],
    });
  });

  it('keeps only the most recent MAX_INTRADAY_DAYS of a longer range', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });

    await syncIntradayHeartRate(
      'user-1',
      '2020-01-01',
      '2026-12-06',
      'Australia/Perth',
      'token',
      NOW,
      0
    );

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(MAX_INTRADAY_DAYS);
    const calls = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(calls).toHaveLength(MAX_INTRADAY_DAYS);
    expect(calls[0][5]?.days).toEqual(['2025-12-07']);
    expect(calls[calls.length - 1][5]?.days).toEqual(['2026-12-06']);
  });

  it('drops future days before applying the cap', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });

    // Runs a year past today: without trimming first, the cap would keep only
    // future days and Dec 5-6 would never be fetched.
    await syncIntradayHeartRate(
      'user-1',
      '2026-12-05',
      '2027-12-06',
      'Australia/Perth',
      'token',
      NOW,
      0
    );

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(2);
    const days = vi
      .mocked(upsertSamplesByDay)
      .mock.calls.map((call) => call[5]?.days);
    expect(days).toEqual([['2026-12-05'], ['2026-12-06']]);
  });

  it('does nothing for a range entirely in the future', async () => {
    const written = await syncIntradayHeartRate(
      'user-1',
      '2026-12-07',
      '2026-12-07',
      'Australia/Perth',
      'token',
      NOW,
      0
    );
    expect(written).toBe(0);
    expect(fetchHeartRateSamples).not.toHaveBeenCalled();
    expect(upsertSamplesByDay).not.toHaveBeenCalled();
  });
});
