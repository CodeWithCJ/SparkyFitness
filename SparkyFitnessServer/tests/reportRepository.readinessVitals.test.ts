import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMockDbClient,
  type MockDbClient,
} from './helpers/mockDbClient.js';
import { getReadinessVitals } from '../models/reportRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../config/logging', () => ({ log: vi.fn() }));

describe('getReadinessVitals', () => {
  let client: MockDbClient;

  const answer = (rows: {
    sleep?: unknown[];
    rhr?: unknown[];
    hrv?: unknown[];
    respiration?: unknown[];
    rhrBaseline?: unknown;
    hrvBaseline?: unknown;
    respirationBaseline?: unknown;
    skinSamples?: unknown[];
    ouraDeviation?: unknown[];
  }) => {
    client.query.mockImplementation(async (text: string) => {
      const which = text.includes('avg_overnight_hrv')
        ? 'hrv'
        : text.includes('average_respiration_value')
          ? 'respiration'
          : 'rhr';
      if (text.includes('health_metric_samples')) {
        return { rows: rows.skinSamples ?? [] };
      }
      if (text.includes('custom_measurements')) {
        return { rows: rows.ouraDeviation ?? [] };
      }
      if (text.includes('PERCENTILE_CONT')) {
        return { rows: [rows[`${which}Baseline`]] };
      }
      if (text.includes('sleep_hours')) return { rows: rows.sleep ?? [] };
      return { rows: rows[which] ?? [] };
    });
  };

  beforeEach(() => {
    client = createMockDbClient();
    vi.mocked(getClient).mockResolvedValue(client as never);
  });

  it('averages the recent nights of the newest source against its earlier usual', async () => {
    answer({
      sleep: [{ sleep_hours: '7.5' }],
      rhr: [
        { day: '2026-10-13', value: '52', source: 'Garmin' },
        { day: '2026-10-12', value: '54', source: 'Garmin' },
        // Another source's night never enters the average.
        { day: '2026-10-11', value: '70', source: 'Oura' },
        { day: '2026-10-10', value: '50', source: 'Garmin' },
      ],
      hrv: [
        { day: '2026-10-12', value: '40', source: 'Garmin' },
        { day: '2026-10-09', value: '90', source: 'Garmin' },
      ],
      respiration: [{ day: '2026-10-13', value: '15', source: 'Garmin' }],
      rhrBaseline: { baseline: '50', spread: '2.5', nights: '12' },
      hrvBaseline: { baseline: '68', spread: '0.12', nights: '9' },
      respirationBaseline: { baseline: '14', spread: '0.4', nights: '30' },
    });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-07',
      '2026-08-08'
    );
    expect(vitals).toEqual({
      sleepHours: 7.5,
      restingHeartRate: {
        current: 52,
        lastNight: 52,
        recentNights: 3,
        baseline: 50,
        spread: 2.5,
        nights: 12,
      },
      hrv: {
        // Geometric mean of 40 and 90.
        current: expect.closeTo(60, 6),
        lastNight: 40,
        recentNights: 2,
        baseline: 68,
        spread: 0.12,
        nights: 9,
      },
      respiration: { current: 15, baseline: 14, spread: 0.4, nights: 30 },
      skinTemperature: null,
    });
    const baselineCalls = client.query.mock.calls.filter(([text]) =>
      String(text).includes('PERCENTILE_CONT')
    );
    expect(baselineCalls).toHaveLength(3);
    for (const [text, params] of baselineCalls) {
      expect(text).toContain('source = $4');
      // The usual stops where the recent nights begin.
      expect(params).toEqual(['u1', '2026-08-08', '2026-10-07', 'Garmin']);
    }
    // HRV is judged on ln(HRV), the others on their own scale.
    const hrvCall = baselineCalls.find(([text]) =>
      String(text).includes('avg_overnight_hrv')
    )!;
    expect(hrvCall[0]).toContain('STDDEV_SAMP(LN(');
    expect(client.release).toHaveBeenCalled();
  });

  it('has no last night when the newest reading is older than yesterday', async () => {
    answer({
      rhr: [{ day: '2026-10-09', value: '52', source: 'Garmin' }],
      rhrBaseline: { baseline: '50', spread: '2', nights: '20' },
    });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-07',
      '2026-08-08'
    );
    expect(vitals.restingHeartRate?.lastNight).toBeNull();
    expect(vitals.respiration).toBeNull();
  });

  it("returns a new device's recent nights with no baseline nights, so readiness can say it is learning", async () => {
    // A Garmin watch replaced an Apple Watch: Garmin has recent nights only.
    answer({
      rhr: [
        { day: '2026-10-13', value: '55', source: 'garmin' },
        { day: '2026-10-12', value: '51', source: 'garmin' },
      ],
      rhrBaseline: { baseline: null, spread: null, nights: '0' },
    });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-07',
      '2026-08-08'
    );
    expect(vitals.restingHeartRate).toEqual({
      current: 53,
      lastNight: 55,
      recentNights: 2,
      baseline: 53,
      spread: null,
      nights: 0,
    });
  });

  it('skips the baseline when no recent night has a reading', async () => {
    answer({ sleep: [{ sleep_hours: '6' }] });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-07',
      '2026-08-08'
    );
    expect(vitals).toMatchObject({
      sleepHours: 6,
      hrv: null,
      restingHeartRate: null,
      respiration: null,
    });
    expect(
      client.query.mock.calls.some(([text]) =>
        String(text).includes('PERCENTILE_CONT')
      )
    ).toBe(false);
  });

  it('compares skin temperature with the same source and site only', async () => {
    const night = (day: string, wrist: number, body?: number) => ({
      day,
      source_provider: 'healthkit',
      samples: [
        { timestamp: `${day}T06:00:00Z`, site: 'wrist', celsius: wrist },
        ...(body === undefined
          ? []
          : [{ timestamp: `${day}T06:00:00Z`, site: 'body', celsius: body }]),
      ],
    });
    answer({
      skinSamples: [
        night('2026-10-13', 34.9),
        night('2026-10-10', 34.2, 36.6),
        night('2026-10-09', 34.4, 36.7),
        night('2026-10-08', 34.3),
      ],
    });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-11',
      '2026-08-13'
    );
    // Wrist nights only: the body readings never enter the baseline.
    expect(vitals.skinTemperature).toEqual({
      current: 34.9,
      baseline: 34.3,
      spread: expect.closeTo(0.1, 5),
      nights: 3,
      previous: null,
    });
  });

  it("reads Oura's nightly deviation when it is the newest reading", async () => {
    answer({
      ouraDeviation: [
        { day: '2026-10-09', value: '0.1' },
        { day: '2026-10-10', value: '-0.1' },
        { day: '2026-10-11', value: '0.6' },
        { day: '2026-10-12', value: '0.7' },
      ],
    });
    const vitals = await getReadinessVitals(
      'u1',
      '2026-10-13',
      '2026-10-11',
      '2026-08-13'
    );
    // Recent nights never enter the usual; the night before is kept for the
    // two-nights-running rule.
    expect(vitals.skinTemperature).toMatchObject({
      current: 0.7,
      baseline: 0,
      nights: 2,
      previous: 0.6,
    });
  });
});
