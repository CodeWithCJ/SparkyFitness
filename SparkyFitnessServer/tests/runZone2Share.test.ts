import { describe, expect, it } from 'vitest';
import {
  resolveHeartRateZones,
  storedZone2Bounds,
  zone2ShareOfRun,
} from '@workspace/shared';

// Zones of a max heart rate of 200: zone 2 is 120 to 139 bpm.
const zones = resolveHeartRateZones({
  settings: { maxHeartRate: 200 },
  today: '2026-08-01',
});
const T0 = Date.parse('2026-08-01T10:00:00Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();
const lap = (lap_type: string | null, from: number, to: number) => ({
  lap_type,
  start_time: at(from),
  end_time: at(to),
});
/** One reading every 10 seconds. */
const beats = (from: number, to: number, bpm: number) =>
  Array.from({ length: (to - from) * 6 }, (_, i) => ({
    timestamp: T0 + from * 60_000 + i * 10_000,
    bpm,
  }));
const end = (minutes: number) => ({
  timestamp: T0 + minutes * 60_000,
  bpm: 100,
});

describe('zone2ShareOfRun', () => {
  it('counts the active laps only', () => {
    expect(
      zone2ShareOfRun(
        [lap('warmup', 0, 5), lap('active', 5, 15), lap('cooldown', 15, 20)],
        [
          // Walking in zone 2 does not count.
          ...beats(0, 5, 125),
          ...beats(5, 6, 110),
          ...beats(6, 12, 130),
          ...beats(12, 15, 150),
          ...beats(15, 20, 125),
        ],
        zones
      )
    ).toEqual({
      inZonePercent: 60,
      abovePercent: 30,
      belowPercent: 10,
      lowerBpm: 120,
      upperBpm: 139,
    });
  });

  it('keeps the parts at 100 percent when they round up', () => {
    const share = zone2ShareOfRun(
      [lap('active', 0, 200)],
      [...beats(0, 101, 130), ...beats(101, 200, 150), end(200)],
      zones
    );
    expect(share).toMatchObject({
      inZonePercent: 51,
      abovePercent: 49,
      belowPercent: 0,
    });
  });

  it("uses the run's stored zones in place of the settings", () => {
    const stored = storedZone2Bounds([
      { zone: 1, lowerBpm: 100, upperBpm: 129 },
      { zone: 2, lowerBpm: 130, upperBpm: 149 },
      { zone: 3, lowerBpm: 150, upperBpm: 169 },
    ]);
    const run = [lap('active', 0, 10)];
    const samples = [...beats(0, 5, 125), ...beats(5, 10, 145), end(10)];
    // By the settings (120 to 139), 125 is in zone 2 and 145 is above it.
    expect(zone2ShareOfRun(run, samples, zones)).toMatchObject({
      inZonePercent: 50,
      abovePercent: 50,
    });
    // By the stored zones (130 to 149), 125 is below and 145 is in zone 2.
    expect(zone2ShareOfRun(run, samples, zones, stored)).toEqual({
      inZonePercent: 50,
      abovePercent: 0,
      belowPercent: 50,
      lowerBpm: 130,
      upperBpm: 149,
    });
    // The stored zones need nothing from the person's own settings.
    expect(zone2ShareOfRun(run, samples, null, stored)).not.toBeNull();
    expect(zone2ShareOfRun(run, samples, null)).toBeNull();
    // A run only in zone 2 stores no zone 3; zone 2's end gives the floor.
    expect(
      storedZone2Bounds([{ zone: 2, lowerBpm: 120, upperBpm: 139 }])
    ).toEqual({ lowerBpm: 120, upperBpm: 139, aboveFloor: 140 });
    // Zone 3 has to start above zone 2.
    expect(
      storedZone2Bounds([
        { zone: 2, lowerBpm: 130, upperBpm: null },
        { zone: 3, lowerBpm: null, upperBpm: null },
      ])
    ).toBeNull();
  });

  it('says nothing when it cannot tell', () => {
    const run = [lap('active', 0, 10)];
    const samples = [...beats(0, 10, 130), end(10)];
    expect(zone2ShareOfRun([], samples, zones)).toBeNull();
    expect(
      zone2ShareOfRun([...run, lap(null, 10, 12)], samples, zones)
    ).toBeNull();
    expect(zone2ShareOfRun(run, [], zones)).toBeNull();
    // Heart rate for four of the ten minutes.
    expect(zone2ShareOfRun(run, beats(0, 4, 130), zones)).toBeNull();
    // Nothing known about the person's own heart rate.
    expect(
      zone2ShareOfRun(
        run,
        samples,
        resolveHeartRateZones({ today: '2026-08-01' })
      )
    ).toBeNull();
    // Reserve zones rest on the same typical maximum.
    expect(
      zone2ShareOfRun(
        run,
        samples,
        resolveHeartRateZones({
          settings: { method: 'heart_rate_reserve', restingHeartRate: 60 },
          today: '2026-08-01',
        })
      )
    ).toBeNull();
  });
});
