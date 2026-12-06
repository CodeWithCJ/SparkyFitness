import { vi, beforeEach, describe, expect, it } from 'vitest';
import { fetchHeartRateSamples } from '../integrations/googlehealth/googleHealthService.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import {
  downsampleToMinutes,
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
  it('fetches the local days as UTC instants and merges per-minute samples', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({
      dataPoints: [
        // newest first, as the API returns them
        point('2026-12-06T08:10:05Z', 80),
        point('2026-12-06T08:09:40Z', 74),
        point('2026-12-06T08:09:10Z', 70),
        // 23:59 UTC on Dec 5 is 07:59 on Dec 6 in Perth
        point('2026-12-05T23:59:30Z', 60),
      ],
    });

    const written = await syncIntradayHeartRate(
      'user-1',
      '2026-12-05',
      '2026-12-06',
      'Australia/Perth',
      'token',
      Date.parse('2026-12-06T09:00:00Z')
    );

    expect(written).toBe(3);
    // Perth midnight Dec 5 = 16:00Z Dec 4; capped at "now", not Dec 7.
    expect(fetchHeartRateSamples).toHaveBeenCalledWith(
      'user-1',
      '2026-12-04T16:00:00.000Z',
      '2026-12-06T09:00:00.000Z',
      'token'
    );
    const [, , metric, source, samples, options] =
      vi.mocked(upsertSamplesByDay).mock.calls[0];
    expect(metric).toBe('heart_rate');
    expect(source).toBe('Google Health');
    expect(samples).toEqual([
      {
        entry_date: '2026-12-06',
        timestamp: new Date('2026-12-05T23:59:00Z'),
        bpm: 60,
      },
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
    expect(options).toEqual({
      mode: 'merge',
      window: {
        startMs: Date.parse('2026-12-04T16:00:00Z'),
        endMs: Date.parse('2026-12-06T09:00:00Z'),
      },
      keepLinked: true,
      days: ['2026-12-05', '2026-12-06'],
    });
  });

  it('does nothing for a range entirely in the future', async () => {
    const written = await syncIntradayHeartRate(
      'user-1',
      '2026-12-07',
      '2026-12-07',
      'Australia/Perth',
      'token',
      Date.parse('2026-12-06T09:00:00Z')
    );
    expect(written).toBe(0);
    expect(fetchHeartRateSamples).not.toHaveBeenCalled();
  });
});
