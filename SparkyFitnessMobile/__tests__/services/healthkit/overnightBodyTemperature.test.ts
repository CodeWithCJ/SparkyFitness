import { overnightBodyTemperatures } from '../../../src/services/healthkit/overnightBodyTemperature';
import type { AggregatedSleepSession } from '../../../src/types/healthRecords';

const session = (
  entry_date: string,
  bedtime: string,
  wake_time: string,
  asleepSeconds: number,
  extra: Partial<AggregatedSleepSession> = {}
): AggregatedSleepSession =>
  ({
    type: 'SleepSession',
    source: 'HealthKit',
    timestamp: bedtime,
    entry_date,
    bedtime,
    wake_time,
    duration_in_seconds: asleepSeconds,
    time_asleep_in_seconds: asleepSeconds,
    deep_sleep_seconds: 0,
    light_sleep_seconds: 0,
    rem_sleep_seconds: 0,
    awake_sleep_seconds: 0,
    stage_events: [],
    ...extra,
  }) as AggregatedSleepSession;

const at = (iso: string, celsius: number, source?: string) => ({
  ms: Date.parse(iso),
  celsius,
  ...(source ? { source } : {}),
});

const NIGHT = session(
  '2026-08-23',
  '2026-08-22T23:00:00.000Z',
  '2026-08-23T07:00:00.000Z',
  8 * 3600,
  { record_timezone: 'America/Chicago' }
);

describe('overnightBodyTemperatures', () => {
  test('averages the readings inside the night and dates it to the wake day', () => {
    const result = overnightBodyTemperatures(
      [NIGHT],
      [
        at('2026-08-23T01:00:00.000Z', 35.0),
        at('2026-08-23T03:00:00.000Z', 35.4),
        at('2026-08-23T05:00:00.000Z', 35.2),
      ]
    );

    expect(result).toEqual([
      {
        value: 35.2,
        date: '2026-08-23',
        timestamp: '2026-08-23T07:00:00.000Z',
        site: 'body',
        record_timezone: 'America/Chicago',
      },
    ]);
  });

  test('ignores readings outside the sleep, so a daytime check does not count', () => {
    const result = overnightBodyTemperatures(
      [NIGHT],
      [
        at('2026-08-22T15:00:00.000Z', 36.9),
        at('2026-08-23T02:00:00.000Z', 35.1),
        at('2026-08-23T12:00:00.000Z', 37.0),
      ]
    );

    expect(result).toHaveLength(1);
    expect(result[0].value).toBe(35.1);
  });

  test('gives no record for a night with no reading inside it', () => {
    expect(
      overnightBodyTemperatures([NIGHT], [at('2026-08-23T12:00:00.000Z', 36.9)])
    ).toEqual([]);
  });

  test('drops implausible readings', () => {
    const result = overnightBodyTemperatures(
      [NIGHT],
      [
        at('2026-08-23T01:00:00.000Z', 0),
        at('2026-08-23T02:00:00.000Z', 120),
        at('2026-08-23T03:00:00.000Z', 35.0),
      ]
    );

    expect(result[0].value).toBe(35);
  });

  test('uses the longest sleep of the wake day so a nap does not replace the night', () => {
    const nap = session(
      '2026-08-23',
      '2026-08-23T18:00:00.000Z',
      '2026-08-23T18:40:00.000Z',
      40 * 60
    );

    const result = overnightBodyTemperatures(
      [nap, NIGHT],
      [
        at('2026-08-23T02:00:00.000Z', 35.0),
        at('2026-08-23T18:20:00.000Z', 36.5),
      ]
    );

    expect(result).toHaveLength(1);
    expect(result[0].value).toBe(35);
    expect(result[0].timestamp).toBe('2026-08-23T07:00:00.000Z');
  });

  test('returns one record per night, oldest first', () => {
    const next = session(
      '2026-08-24',
      '2026-08-23T23:00:00.000Z',
      '2026-08-24T07:00:00.000Z',
      8 * 3600
    );

    const result = overnightBodyTemperatures(
      [next, NIGHT],
      [
        at('2026-08-23T02:00:00.000Z', 35.0),
        at('2026-08-24T02:00:00.000Z', 35.6),
      ]
    );

    expect(result.map((r) => [r.date, r.value])).toEqual([
      ['2026-08-23', 35],
      ['2026-08-24', 35.6],
    ]);
  });

  test('returns nothing without readings or sleep', () => {
    expect(overnightBodyTemperatures([NIGHT], [])).toEqual([]);
    expect(
      overnightBodyTemperatures([], [at('2026-08-23T02:00:00.000Z', 35)])
    ).toEqual([]);
  });

  test('averages one source only when two wrote readings that night', () => {
    const result = overnightBodyTemperatures(
      [NIGHT],
      [
        at('2026-08-23T01:00:00.000Z', 35.0, 'com.ring'),
        at('2026-08-23T03:00:00.000Z', 35.2, 'com.ring'),
        at('2026-08-23T05:00:00.000Z', 35.4, 'com.ring'),
        at('2026-08-23T04:00:00.000Z', 37.0, 'com.thermometer'),
      ]
    );
    expect(result.map((r) => r.value)).toEqual([35.2]);
  });

  test('dates nights by wake_time in record_timezone even when device-local entry_date shifted (#4713)', () => {
    // Synced later from Honolulu (UTC-10), where both London mornings fall on
    // device-local 2024-01-14 (00:30 HST and 20:00 HST).
    const jan14London = session(
      '2024-01-14',
      '2024-01-14T02:30:00.000Z',
      '2024-01-14T10:30:00.000Z',
      8 * 3600,
      { record_timezone: 'UTC' }
    );
    const jan15London = session(
      '2024-01-14',
      '2024-01-14T22:00:00.000Z',
      '2024-01-15T06:00:00.000Z',
      8 * 3600,
      { record_timezone: 'UTC' }
    );

    const result = overnightBodyTemperatures(
      [jan14London, jan15London],
      [
        at('2024-01-14T05:00:00.000Z', 36.1),
        at('2024-01-15T02:00:00.000Z', 36.4),
      ]
    );

    expect(result).toEqual([
      {
        value: 36.1,
        date: '2024-01-14',
        timestamp: '2024-01-14T10:30:00.000Z',
        site: 'body',
        record_timezone: 'UTC',
      },
      {
        value: 36.4,
        date: '2024-01-15',
        timestamp: '2024-01-15T06:00:00.000Z',
        site: 'body',
        record_timezone: 'UTC',
      },
    ]);
  });

  test('falls back safely to entry_date when record_timezone is absent or invalid', () => {
    const invalidTzSession = session(
      '2024-01-15',
      '2024-01-14T22:00:00.000Z',
      '2024-01-15T06:00:00.000Z',
      8 * 3600,
      { record_timezone: 'Not/A_Real_Zone' }
    );

    const result = overnightBodyTemperatures(
      [invalidTzSession],
      [at('2024-01-15T02:00:00.000Z', 36.3)]
    );

    expect(result).toHaveLength(1);
    expect(result[0].date).toBe('2024-01-15');
    expect(result[0].value).toBe(36.3);
  });
});
