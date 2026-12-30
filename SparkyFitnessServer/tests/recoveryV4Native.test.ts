import { describe, expect, it } from 'vitest';
import {
  calculateNativeRecoveryV4,
  type NativeRecoveryNight,
} from '../../shared/src/utils/recoveryV4Native.ts';
import { addDays } from '../../shared/src/utils/timezone.ts';

const last = '2000-04-04';

function night(
  offset: number,
  patch: Partial<NativeRecoveryNight> = {}
): NativeRecoveryNight {
  return {
    date: addDays(last, -offset),
    source: 'Example Watch',
    hrv: 55,
    rhr: 48,
    sleepMinutes: 480,
    wrist: 34,
    resp: 15,
    spo2: 97,
    ...patch,
  };
}

function history() {
  return Array.from({ length: 68 }, (_, offset) => night(offset));
}

function lastScore(nights: NativeRecoveryNight[]) {
  return calculateNativeRecoveryV4(last, 1, nights)[0]!;
}

describe('native Recovery V4', () => {
  it('uses the acute night and excludes the latest week from the reference', () => {
    const nights = history();
    nights[0] = night(0, {
      hrv: 55 * Math.exp(-0.2),
      rhr: 51,
      sleepMinutes: 390,
    });
    const result = lastScore(nights);
    expect(result).toMatchObject({
      date: last,
      status: 'ok',
      score: 0,
      core: 0,
      sleepLoss: 6,
      referenceNights: 60,
    });
    const previous = calculateNativeRecoveryV4(last, 2, nights)[0];
    const comparison = calculateNativeRecoveryV4(
      addDays(last, -1),
      1,
      nights
    )[0];
    expect(previous).toEqual(comparison);
  });

  it('requires both adequate older pairs and four recent source-consistent nights', () => {
    const nights = history().filter((_, offset) => offset < 4 || offset >= 8);
    expect(lastScore(nights)).toMatchObject({
      score: null,
      status: 'learning',
      missing: ['recentNights'],
    });
    const replaced = [
      ...history().slice(1),
      night(0, { source: 'Different Watch' }),
    ];
    expect(lastScore(replaced)).toMatchObject({
      score: null,
      status: 'learning',
      referenceNights: 0,
      missing: ['reference', 'recentNights'],
    });
  });

  it('selects one main session per day and does not backfill a missing cardiac metric from a nap', () => {
    const nights = history();
    nights[0] = night(0, { rhr: null });
    nights.push(night(0, { sleepMinutes: 30 }));
    expect(lastScore(nights)).toMatchObject({
      score: null,
      status: 'noData',
      referenceNights: 60,
      missing: ['rhr'],
    });
    expect(lastScore([])).toMatchObject({
      date: last,
      score: null,
      status: 'noData',
    });
  });

  it('does not debit an isolated low SpO₂ or substitute unavailable night observations', () => {
    const nights = history();
    nights[0] = night(0, { spo2: 91, resp: null, wrist: null });
    expect(lastScore(nights)).toMatchObject({
      score: 50,
      vitalLoss: 0,
      missing: ['wrist', 'resp', 'checkIn'],
    });
    nights[1] = night(1, { spo2: 91 });
    expect(lastScore(nights)).toMatchObject({ score: 48, vitalLoss: 2 });
  });

  it('uses the preceding closed Apple Health day with its own reference and a limited deduction', () => {
    const nights = history().map((entry) => ({
      ...entry,
      source: 'HealthKit',
      daily: { date: addDays(entry.date, -1), resp: 18, spo2: 96 },
    }));
    nights[0] = {
      ...nights[0]!,
      resp: null,
      spo2: null,
      daily: { date: addDays(last, -1), resp: 21, spo2: 92 },
    };
    const estimate = lastScore(nights);
    expect(estimate.vitalLoss).toBe(1.5);
    expect(estimate.measurements).toMatchObject({
      resp: 21,
      spo2: 92,
      dailyFallback: {
        resp: { date: addDays(last, -1) },
        spo2: { date: addDays(last, -1) },
      },
    });
    expect(estimate.measurements?.ranges.resp).toEqual({
      low: 17.1,
      high: 18.9,
    });
    expect(estimate.measurements?.ranges.spo2).toEqual({ low: 94, high: 98 });
    expect(estimate.measurements?.ranges.hrv?.low).toBeLessThan(55);
    expect(estimate.measurements?.ranges.hrv?.high).toBeGreaterThan(55);

    nights[0] = { ...nights[0]!, resp: 15, spo2: 97 };
    expect(lastScore(nights)).toMatchObject({
      vitalLoss: 0,
      measurements: { resp: 15, spo2: 97, dailyFallback: {} },
    });
  });

  it('rejects same-day aggregates and never applies night reference ranges to a daily substitute', () => {
    const nights = history().map((entry) => ({
      ...entry,
      source: 'HealthKit',
    }));
    nights[0] = night(0, {
      source: 'HealthKit',
      resp: null,
      spo2: null,
      daily: { date: last, resp: 20, spo2: 92 },
    });
    expect(lastScore(nights).measurements).toMatchObject({
      resp: null,
      spo2: null,
      dailyFallback: {},
    });
    nights[0]!.daily!.date = addDays(last, -1);
    const noDailyReference = lastScore(nights);
    expect(noDailyReference.vitalLoss).toBe(0);
    expect(noDailyReference.measurements?.resp).toBe(20);
    expect(noDailyReference.measurements?.ranges.resp).toBeUndefined();
    expect(noDailyReference.missing).toContain('resp');
  });

  it('uses a bounded check-in contribution and blocks good feeling during short sleep', () => {
    const nights = history();
    nights[0] = night(0, { mood: 70, energy: 5, focus: 5 });
    expect(lastScore(nights)).toMatchObject({ score: 53, feelingDelta: 3 });
    nights[0] = night(0, { mood: 70, energy: 5, focus: 5, sleepMinutes: 300 });
    expect(lastScore(nights)).toMatchObject({
      score: 38,
      sleepLoss: 12,
      feelingDelta: 0,
    });
    nights[0] = night(0, { mood: 70, energy: 1, focus: 5 });
    expect(lastScore(nights)).toMatchObject({ score: 48, feelingDelta: -1.8 });
  });

  it('uses previous-day Health Connect daily vitals with their own daily reference when night values are absent', () => {
    const nights = history().map((entry) => ({
      ...entry,
      source: 'Health Connect',
      resp: null as number | null,
      spo2: null as number | null,
      daily: { date: addDays(entry.date, -1), resp: 15.2, spo2: 97.5 },
    }));
    nights[0] = {
      ...nights[0]!,
      resp: null,
      spo2: null,
      daily: { date: addDays(last, -1), resp: 19, spo2: 93 },
    };
    const estimate = lastScore(nights);
    expect(estimate.measurements).toMatchObject({
      resp: 19,
      spo2: 93,
      dailyFallback: {
        resp: { date: addDays(last, -1) },
        spo2: { date: addDays(last, -1) },
      },
    });
    expect(estimate.measurements?.ranges.resp).toBeDefined();
    expect(estimate.measurements?.ranges.spo2).toBeDefined();

    nights[0] = { ...nights[0]!, resp: 15.4, spo2: 98 };
    const direct = lastScore(nights);
    expect(direct.measurements).toMatchObject({
      resp: 15.4,
      spo2: 98,
    });
    expect(direct.measurements?.dailyFallback).toEqual({});
  });

  it('keeps skin temperature baselines separated across measurement sites', () => {
    const nights = history().map((entry) => ({
      ...entry,
      source: 'Health Connect',
      wrist: 34.0,
      wristSite: 'wrist',
    }));
    // Switching to a finger reading must not compare against the wrist baseline.
    nights[0] = {
      ...nights[0]!,
      wrist: 32.0,
      wristSite: 'finger',
    };
    const switched = lastScore(nights);
    expect(switched.vitalLoss).toBe(0);
    expect(switched.measurements?.wrist).toBe(32.0);
    expect(switched.measurements?.ranges.wrist).toBeUndefined();
    expect(switched.missing).toContain('wrist');

    // Same-site wrist history still builds a range and scores deviations.
    nights[0] = { ...nights[0]!, wrist: 34.1, wristSite: 'wrist' };
    const sameSite = lastScore(nights);
    expect(sameSite.measurements?.ranges.wrist).toEqual({
      low: 33.7,
      high: 34.3,
    });
  });

  it('constrains the displayed oxygen reference to the percentage scale', () => {
    const nights = history().map((entry) => ({ ...entry, spo2: 99 }));
    expect(lastScore(nights).measurements?.ranges.spo2).toEqual({
      low: 97,
      high: 100,
    });
  });
});

it('distinguishes a resting-heart-rate-only night from a missing sync', () => {
  const withings = night(0, { source: 'Withings', hrv: null });
  expect(lastScore([withings])).toMatchObject({
    source: 'Withings',
    status: 'noData',
    score: null,
    missing: ['hrv'],
    measurements: { hrv: null, rhr: 48 },
  });
  expect(lastScore([])).toMatchObject({
    source: null,
    status: 'noData',
    score: null,
    missing: ['sleep', 'hrv', 'rhr'],
  });
});

it('is still learning after 28 nights including the trend buffer', () => {
  expect(lastScore(history().slice(0, 28))).toMatchObject({
    status: 'learning',
    score: null,
    referenceNights: 20,
    missing: ['reference'],
  });
});
