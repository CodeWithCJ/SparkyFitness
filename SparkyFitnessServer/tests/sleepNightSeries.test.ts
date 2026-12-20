import { describe, expect, it } from 'vitest';
import {
  downsampleSeries,
  nightSeriesFromSamples,
  nightSeriesFromStored,
  sleepDeviceDetailsSchema,
} from '@workspace/shared';

const bed = Date.parse('2026-12-09T03:00:00Z');
const wake = Date.parse('2026-12-09T11:00:00Z');

describe('nightSeriesFromSamples', () => {
  const rows = [
    {
      metric: 'heart_rate',
      source_provider: 'garmin',
      samples: [
        { t: '2026-12-09T05:00:00Z', bpm: 52 },
        { t: '2026-12-09T04:00:00Z', bpm: 55 },
        { t: '2026-12-09T04:00:00Z', bpm: 99 },
        { t: '2026-12-09T02:00:00Z', bpm: 70 },
        { t: '2026-12-09T06:00:00Z', bpm: 0 },
      ],
    },
    {
      metric: 'heart_rate',
      source_provider: 'HealthKit',
      samples: [{ t: '2026-12-09T05:30:00Z', bpm: 60 }],
    },
    {
      metric: 'stress',
      source_provider: 'garmin',
      samples: [
        { t: '2026-12-09T04:00:00Z', level: -1 },
        { t: '2026-12-09T04:03:00Z', level: 12 },
      ],
    },
    {
      metric: 'hrv',
      source_provider: 'garmin',
      samples: [{ t: '2026-12-09T04:05:00Z', rmssd_ms: 48 }],
    },
  ];

  it("keeps the night's own source inside the night, in order, once per instant", () => {
    expect(
      nightSeriesFromSamples(rows, 'heart_rate', 'Garmin', bed, wake)
    ).toEqual([
      { t: '2026-12-09T04:00:00.000Z', v: 55 },
      { t: '2026-12-09T05:00:00.000Z', v: 52 },
    ]);
  });

  it('falls back to every source when the night has none of its own', () => {
    expect(
      nightSeriesFromSamples(rows, 'heart_rate', 'apple_health', bed, wake)
    ).toHaveLength(3);
  });

  it('drops a negative stress level and reads HRV as RMSSD', () => {
    expect(nightSeriesFromSamples(rows, 'stress', 'garmin', bed, wake)).toEqual(
      [{ t: '2026-12-09T04:03:00.000Z', v: 12 }]
    );
    expect(nightSeriesFromSamples(rows, 'hrv', 'garmin', bed, wake)).toEqual([
      { t: '2026-12-09T04:05:00.000Z', v: 48 },
    ]);
  });
});

describe('nightSeriesFromStored', () => {
  it('cuts to the night, sorts, and keeps ends', () => {
    expect(
      nightSeriesFromStored(
        [
          { t: '2026-12-09T05:00:00Z', v: 2, end: '2026-12-09T05:01:00Z' },
          { t: '2026-12-09T04:00:00Z', v: 1 },
          { t: '2026-12-09T12:00:00Z', v: 3 },
          { t: 'nope', v: 4 },
          'junk',
        ],
        bed,
        wake
      )
    ).toEqual([
      { t: '2026-12-09T04:00:00.000Z', v: 1 },
      {
        t: '2026-12-09T05:00:00.000Z',
        v: 2,
        end: '2026-12-09T05:01:00.000Z',
      },
    ]);
    expect(nightSeriesFromStored(null, bed, wake)).toEqual([]);
  });
});

describe('downsampleSeries', () => {
  const points = Array.from({ length: 1000 }, (_, i) => ({
    t: new Date(bed + i * 1000).toISOString(),
    v: i % 2 === 0 ? 50 : 60,
  }));

  it('averages a long series into at most the cap', () => {
    const out = downsampleSeries(points, 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.every((p) => p.v === 55)).toBe(true);
  });

  it('leaves short series and events alone', () => {
    expect(downsampleSeries(points.slice(0, 10), 100)).toHaveLength(10);
    const events = points.map(({ t }) => ({ t }));
    expect(downsampleSeries(events, 100)).toHaveLength(1000);
  });
});

describe('sleepDeviceDetailsSchema', () => {
  it('accepts what the Garmin service sends and refuses unknown score parts', () => {
    expect(
      sleepDeviceDetailsSchema.safeParse({
        score_breakdown: {
          overall: { value: 93, qualifier: 'EXCELLENT' },
          deepPercentage: {
            value: 22,
            qualifier: 'GOOD',
            optimal_start: 16,
            optimal_end: 33,
          },
        },
        score_feedback: 'POSITIVE_LONG_AND_DEEP',
        sleep_need: { baseline: 480, actual: 500, feedback: 'INCREASED' },
        nap_seconds: 1200,
        skin_temp_deviation_c: -0.3,
      }).success
    ).toBe(true);
    expect(
      sleepDeviceDetailsSchema.safeParse({
        score_breakdown: { madeUp: { value: 1 } },
      }).success
    ).toBe(false);
  });
});
