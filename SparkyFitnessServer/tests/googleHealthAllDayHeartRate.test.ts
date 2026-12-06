import { vi, beforeEach, describe, expect, it } from 'vitest';
import { addDays, dayToUtcRange } from '@workspace/shared';
import { log } from '../config/logging.js';
import { fetchHeartRateSamples } from '../integrations/googlehealth/googleHealthService.js';
import { upsertSamplesByDay } from '../services/healthMetricSampleWriter.js';
import { runWithAbortSignal } from '../utils/abortScope.js';
import {
  MAX_ALL_DAY_HEART_RATE_DAYS,
  syncAllDayHeartRate,
} from '../integrations/googlehealth/googleHealthAllDayHeartRate.js';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../integrations/googlehealth/googleHealthService.js', () => ({
  fetchHeartRateSamples: vi.fn(),
}));
vi.mock('../services/healthMetricSampleWriter.js', () => ({
  upsertSamplesByDay: vi.fn(),
}));

const userId = 'user-1';
const TZ = 'America/New_York';
// Well after both test days have ended in New York.
const NOW = Date.parse('2026-11-05T12:00:00Z');

/** A Google Health `heart-rate` data point as the v4 API returns it. */
function point(iso: string, bpm: number | string) {
  return {
    name: `users/me/dataTypes/heart-rate/dataPoints/${iso}`,
    heartRate: {
      sampleTime: { physicalTime: iso, utcOffset: '-18000s' },
      beatsPerMinute: String(bpm),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(upsertSamplesByDay).mockResolvedValue(1);
});

describe('syncAllDayHeartRate', () => {
  it('requests each calendar day in the person zone and merges it in that day window', async () => {
    vi.mocked(fetchHeartRateSamples)
      .mockResolvedValueOnce({
        dataPoints: [
          point('2026-11-03T05:00:10Z', 61.4),
          point('2026-11-03T05:00:00Z', 60),
        ],
      })
      .mockResolvedValueOnce({
        dataPoints: [point('2026-11-04T23:59:50Z', 72)],
      });

    const result = await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-04',
      TZ,
      'token',
      0,
      NOW
    );

    // EST is UTC-5, so each New York day starts at 05:00 UTC.
    expect(vi.mocked(fetchHeartRateSamples).mock.calls).toEqual([
      [userId, '2026-11-03T05:00:00.000Z', '2026-11-04T05:00:00.000Z', 'token'],
      [userId, '2026-11-04T05:00:00.000Z', '2026-11-05T05:00:00.000Z', 'token'],
    ]);

    expect(upsertSamplesByDay).toHaveBeenCalledTimes(2);
    expect(vi.mocked(upsertSamplesByDay).mock.calls[0]).toEqual([
      userId,
      userId,
      'heart_rate',
      'Google Health',
      [
        {
          entry_date: '2026-11-03',
          timestamp: new Date('2026-11-03T05:00:00Z'),
          bpm: 60,
        },
        {
          entry_date: '2026-11-03',
          timestamp: new Date('2026-11-03T05:00:10Z'),
          bpm: 61,
        },
      ],
      {
        mode: 'merge',
        window: {
          startMs: Date.parse('2026-11-03T05:00:00Z'),
          endMs: Date.parse('2026-11-04T05:00:00Z') - 1,
        },
        keepLinked: true,
        skipLinkedDuplicates: true,
      },
    ]);
    // A reading late in the UTC evening still belongs to the New York day.
    expect(vi.mocked(upsertSamplesByDay).mock.calls[1][4]).toEqual([
      {
        entry_date: '2026-11-04',
        timestamp: new Date('2026-11-04T23:59:50Z'),
        bpm: 72,
      },
    ]);
    expect(result).toEqual({
      daysWritten: 2,
      samplesReceived: 3,
      failedDays: [],
    });
  });

  it('writes the same day the same way on a re-sync', async () => {
    const day = { dataPoints: [point('2026-11-03T12:00:00Z', 65)] };
    vi.mocked(fetchHeartRateSamples).mockResolvedValue(day);

    await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-03',
      TZ,
      'token',
      0,
      NOW
    );
    await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-03',
      TZ,
      'token',
      0,
      NOW
    );

    const [first, second] = vi.mocked(upsertSamplesByDay).mock.calls;
    expect(second).toEqual(first);
    // A fixed whole-day window, not one fitted to the readings, so the second
    // write replaces the first instead of adding to it.
    expect(first[5]?.window).toEqual({
      startMs: Date.parse('2026-11-03T05:00:00Z'),
      endMs: Date.parse('2026-11-04T05:00:00Z') - 1,
    });
  });

  it('leaves a day with no readings as stored', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });

    const result = await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-03',
      TZ,
      'token',
      0,
      NOW
    );

    expect(upsertSamplesByDay).not.toHaveBeenCalled();
    expect(result).toEqual({
      daysWritten: 0,
      samplesReceived: 0,
      failedDays: [],
    });
  });

  it('skips unreadable data points', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({
      dataPoints: [
        point('not-a-time', 70),
        point('2026-11-03T12:00:00Z', 'n/a'),
        point('2026-11-03T12:00:05Z', 0),
      ],
    });

    await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-03',
      TZ,
      'token',
      0,
      NOW
    );

    expect(upsertSamplesByDay).not.toHaveBeenCalled();
  });

  it('does not request days that have not started yet', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });

    await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-04',
      TZ,
      'token',
      0,
      Date.parse('2026-11-03T20:00:00Z')
    );

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(1);
  });

  it('logs and skips a failed day and still syncs the others', async () => {
    vi.mocked(fetchHeartRateSamples)
      .mockRejectedValueOnce(new Error('quota exceeded'))
      .mockResolvedValueOnce({
        dataPoints: [point('2026-11-04T12:00:00Z', 70)],
      });
    vi.mocked(upsertSamplesByDay).mockResolvedValueOnce(1);

    const result = await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-04',
      TZ,
      'token',
      0,
      NOW
    );

    expect(upsertSamplesByDay).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      daysWritten: 1,
      samplesReceived: 1,
      failedDays: ['2026-11-03'],
    });
  });

  it('counts a failed write as a failed day', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({
      dataPoints: [point('2026-11-03T12:00:00Z', 70)],
    });
    vi.mocked(upsertSamplesByDay).mockRejectedValueOnce(new Error('db down'));

    const result = await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2026-11-03',
      TZ,
      'token',
      0,
      NOW
    );

    expect(result.failedDays).toEqual(['2026-11-03']);
    expect(result.daysWritten).toBe(0);
  });

  it('fetches only the latest 365 days when the range is longer', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });
    const endDate = '2026-11-04';
    // Inclusive, so an offset of 365 is 366 days.
    const startDate = addDays(endDate, -MAX_ALL_DAY_HEART_RATE_DAYS);
    const firstDay = addDays(endDate, -(MAX_ALL_DAY_HEART_RATE_DAYS - 1));

    await syncAllDayHeartRate(userId, startDate, endDate, TZ, 'token', 0, NOW);

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(
      MAX_ALL_DAY_HEART_RATE_DAYS
    );
    const { start } = dayToUtcRange(firstDay, TZ);
    expect(vi.mocked(fetchHeartRateSamples).mock.calls[0]?.[1]).toBe(
      start.toISOString()
    );
    expect(log).toHaveBeenCalledWith(
      'warn',
      `[googleHealthAllDayHeartRate] All-day heart rate for user ${userId} requested ${MAX_ALL_DAY_HEART_RATE_DAYS + 1} days; processing the most recent ${MAX_ALL_DAY_HEART_RATE_DAYS}.`
    );
  });

  it('keeps already-started days when the range also includes a year of future days', async () => {
    vi.mocked(fetchHeartRateSamples).mockResolvedValue({ dataPoints: [] });

    await syncAllDayHeartRate(
      userId,
      '2026-11-03',
      '2027-11-05',
      TZ,
      'token',
      0,
      NOW
    );

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(3);
    expect(
      vi.mocked(fetchHeartRateSamples).mock.calls.map((call) => call[1])
    ).toEqual([
      dayToUtcRange('2026-11-03', TZ).start.toISOString(),
      dayToUtcRange('2026-11-04', TZ).start.toISOString(),
      dayToUtcRange('2026-11-05', TZ).start.toISOString(),
    ]);
    expect(log).not.toHaveBeenCalledWith(
      'warn',
      expect.stringMatching(/processing the most recent/)
    );
  });

  it('stops the loop when the sync is aborted and does not fetch further days', async () => {
    const controller = new AbortController();
    const reason = new Error('provider sync stopped');
    vi.mocked(fetchHeartRateSamples).mockImplementation(async () => {
      controller.abort(reason);
      throw reason;
    });

    await expect(
      runWithAbortSignal(controller.signal, () =>
        syncAllDayHeartRate(
          userId,
          '2026-11-03',
          '2026-11-05',
          TZ,
          'token',
          0,
          NOW
        )
      )
    ).rejects.toBe(reason);

    expect(fetchHeartRateSamples).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalledWith(
      'warn',
      expect.stringMatching(/Could not sync all-day heart rate/)
    );
  });
});
