import { describe, expect, it } from 'vitest';
import {
  computeTimeInCyclingPowerZones,
  cyclingIntensity,
  cyclingPowerZoneFloors,
  cyclingPowerZoneIndex,
  cyclingTestResult,
  estimateCyclingFtp,
  powerCurve,
  resolveCyclingFtp,
  summarizeCyclingPower,
  wattsPerKilogram,
} from '@workspace/shared';

const START = Date.parse('2026-12-01T08:00:00Z');
const ride = (seconds: number, watts: number | null, offset = 0) =>
  Array.from({ length: seconds }, (_, i) => ({
    t: new Date(START + (offset + i) * 1000).toISOString(),
    power: watts,
  }));

describe('cycling power zones', () => {
  it('starts each zone at the first whole watt of its percentage', () => {
    expect(cyclingPowerZoneFloors(250)).toEqual([
      0, 140, 190, 228, 265, 303, 376,
    ]);
    expect(cyclingPowerZoneFloors(200)).toEqual([
      0, 112, 152, 182, 212, 242, 301,
    ]);
  });

  it('leaves no reading between two zones and keeps 150% in zone 6', () => {
    expect(cyclingPowerZoneIndex(0, 200)).toBe(0);
    expect(cyclingPowerZoneIndex(111.9, 200)).toBe(0);
    expect(cyclingPowerZoneIndex(112, 200)).toBe(1);
    expect(cyclingPowerZoneIndex(151.5, 200)).toBe(1);
    expect(cyclingPowerZoneIndex(300, 200)).toBe(5);
    expect(cyclingPowerZoneIndex(301, 200)).toBe(6);
  });

  it('adds up time per zone, without holding across a dropout', () => {
    const points = [...ride(60, 100), ...ride(60, 320, 600)];
    const zones = computeTimeInCyclingPowerZones(points, 200);
    // The reading before the gap is held for at most 30 seconds.
    expect(zones).toEqual([89, 0, 0, 0, 0, 0, 60]);
    expect(computeTimeInCyclingPowerZones([], 200)).toEqual(
      new Array(7).fill(0)
    );
  });
});

describe('cycling ride figures', () => {
  it('summarizes a ride and ignores sensor spikes', () => {
    const points = [...ride(120, 200), ...ride(1, 9000, 120)];
    expect(summarizeCyclingPower(points)).toMatchObject({
      averageWatts: 200,
      maxWatts: 200,
      normalizedWatts: 200,
    });
  });

  it('has nothing to say without power', () => {
    expect(summarizeCyclingPower(ride(600, null))).toBeNull();
    expect(summarizeCyclingPower(ride(600, 0))).toBeNull();
    expect(summarizeCyclingPower(ride(59, 200))).toBeNull();
  });

  it('works out intensity and watts per kilogram', () => {
    expect(cyclingIntensity(200, 250)).toBe(0.8);
    expect(cyclingIntensity(null, 250)).toBeNull();
    expect(cyclingIntensity(200, null)).toBeNull();
    expect(wattsPerKilogram(200, 80)).toBe(2.5);
    expect(wattsPerKilogram(200, null)).toBeNull();
    expect(wattsPerKilogram(200, 0)).toBeNull();
  });
});

describe('cycling threshold', () => {
  const curveOf = (points: ReturnType<typeof ride>) => {
    const durations = [60, 1200];
    return {
      durations,
      recent: powerCurve(points, durations).map((watts) =>
        watts === null ? null : { watts, entryDate: '2026-12-01' }
      ),
    };
  };

  it('is 95% of the best 20 minutes, with the day of that ride', () => {
    expect(estimateCyclingFtp(curveOf(ride(1200, 256)))).toEqual({
      watts: 243,
      entryDate: '2026-12-01',
    });
  });

  it('gives nothing without 20 minutes of power', () => {
    expect(estimateCyclingFtp(curveOf(ride(1199, 256)))).toBeNull();
    expect(estimateCyclingFtp(undefined)).toBeNull();
  });

  it("prefers the rider's own value, and ignores one out of range", () => {
    const estimate = { watts: 243, entryDate: '2026-12-01' };
    expect(resolveCyclingFtp(260, estimate)).toEqual({
      watts: 260,
      source: 'set',
    });
    expect(resolveCyclingFtp(10, estimate)).toEqual({
      ...estimate,
      source: 'estimated',
    });
    expect(resolveCyclingFtp(null, null)).toBeNull();
  });
});

describe('20 minute test', () => {
  it('suggests 95% of the best 20 minutes of the ride', () => {
    const points = [...ride(600, 120), ...ride(1200, 256, 600)];
    expect(cyclingTestResult(points)).toEqual({
      bestWatts: 256,
      ftpWatts: 243,
    });
  });

  it('gives no result without 20 unbroken minutes', () => {
    const paused = [...ride(700, 256), ...ride(700, 256, 1000)];
    expect(cyclingTestResult(paused)).toBeNull();
    expect(cyclingTestResult(ride(600, 256))).toBeNull();
  });
});
