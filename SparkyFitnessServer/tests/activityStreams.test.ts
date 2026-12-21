import { describe, expect, it } from 'vitest';
import {
  buildActivityStreams,
  computeRouteDistanceMeters,
  deriveGpsTrackMetrics,
  haversineMeters,
  MAX_GPS_HOP_SPEED_MPS,
  PAUSE_GAP_SECONDS,
  SPEED_WINDOW_SECONDS,
  type ActivityTrackSample,
} from '@workspace/shared';

const START = Date.parse('2026-12-13T11:43:53Z');
const at = (seconds: number): string =>
  new Date(START + seconds * 1000).toISOString();

describe('computeRouteDistanceMeters', () => {
  it('computes cumulative Haversine distance for a normal closed loop', () => {
    // 4-leg square loop (~111 m per leg north/south, ~70 m east/west at lat 51)
    // returning to start so net displacement is 0 while route distance > 350 m.
    const corners = [
      { lat: 51.0, lon: 0.0 },
      { lat: 51.001, lon: 0.0 },
      { lat: 51.001, lon: 0.001 },
      { lat: 51.0, lon: 0.001 },
      { lat: 51.0, lon: 0.0 },
    ];
    const points = corners.map((c, i) => ({ ...c, t: at(i * 30) }));
    const expected = corners.reduce(
      (sum, c, i) => (i === 0 ? 0 : sum + haversineMeters(corners[i - 1], c)),
      0
    );

    const distance = computeRouteDistanceMeters(points);
    expect(distance).not.toBeNull();
    expect(distance as number).toBeCloseTo(expected, 4);
  });

  it('filters out an isolated mid-track GPS teleport spike and recovers the bridge leg', () => {
    const clean = Array.from({ length: 10 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * 0.0001,
      lon: 0.0,
    }));
    const expectedClean = computeRouteDistanceMeters(clean)!;

    // Teleport point #4 ~55 km north in 5 seconds (> 11,000 m/s).
    const spiked = clean.map((p, i) =>
      i === 4 ? { ...p, lat: 51.5, lon: 0.0 } : p
    );

    const spikedDistance = computeRouteDistanceMeters(spiked);
    expect(spikedDistance).not.toBeNull();
    expect(spikedDistance as number).toBeCloseTo(expectedClean, 1);
  });

  it('drops a cold-start teleport spike at point 0 without losing subsequent route distance', () => {
    const validTail = Array.from({ length: 6 }, (_, i) => ({
      t: at((i + 1) * 5),
      lat: 51.0 + i * 0.0001,
      lon: 0.0,
    }));
    const expectedTail = computeRouteDistanceMeters(validTail)!;

    const withColdStartSpike = [
      { t: at(0), lat: 51.5, lon: 0.0 },
      ...validTail,
    ];
    expect(computeRouteDistanceMeters(withColdStartSpike)).toBeCloseTo(
      expectedTail,
      1
    );
  });

  it('skips hops across a pause gap longer than PAUSE_GAP_SECONDS', () => {
    // Two separate 50 m stretches separated by a 5-minute pause during which
    // the device relocated 2 km away.
    const leg1 = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(20), lat: 51.00045, lon: 0.0 },
    ];
    const leg2 = [
      { t: at(320), lat: 51.02, lon: 0.0 },
      { t: at(340), lat: 51.02045, lon: 0.0 },
    ];
    const expected =
      haversineMeters(leg1[0], leg1[1]) + haversineMeters(leg2[0], leg2[1]);

    const distance = computeRouteDistanceMeters([...leg1, ...leg2]);
    expect(distance).not.toBeNull();
    expect(distance as number).toBeCloseTo(expected, 2);
  });

  it('returns null when fewer than 2 valid coordinate points exist or distance is zero', () => {
    expect(computeRouteDistanceMeters([])).toBeNull();
    expect(
      computeRouteDistanceMeters([{ t: at(0), lat: 51.0, lon: 0.0 }])
    ).toBeNull();
    // Coordinate-free / Null Island / out-of-range points do not count.
    expect(
      computeRouteDistanceMeters([
        { t: at(0), lat: 0, lon: 0 },
        { t: at(10), lat: 95, lon: 0 },
        { t: at(20), lat: null, lon: null },
        { t: at(30), lat: 51.0, lon: 0.0 },
      ])
    ).toBeNull();
    // Stationary points at the same coordinate yield 0 distance -> null.
    expect(
      computeRouteDistanceMeters([
        { t: at(0), lat: 51.0, lon: 0.0 },
        { t: at(10), lat: 51.0, lon: 0.0 },
      ])
    ).toBeNull();
    // Two-point GPS teleport -> all hops rejected -> null.
    expect(
      computeRouteDistanceMeters([
        { t: at(0), lat: 51.0, lon: 0.0 },
        { t: at(5), lat: 52.0, lon: 0.0 },
      ])
    ).toBeNull();
  });

  it('sorts unsorted timestamped points and supports custom option bounds', () => {
    const p0 = { t: at(0), lat: 51.0, lon: 0.0 };
    const p1 = { t: at(10), lat: 51.0005, lon: 0.0 }; // ~55.6 m -> 5.56 m/s
    const p2 = { t: at(20), lat: 51.001, lon: 0.0 };
    const expected = haversineMeters(p0, p1) + haversineMeters(p1, p2);

    expect(computeRouteDistanceMeters([p2, p0, p1])).toBeCloseTo(expected, 4);
    // Stricter ceiling below 5.56 m/s rejects both hops.
    expect(
      computeRouteDistanceMeters([p0, p1, p2], { maxSpeedMps: 4 })
    ).toBeNull();
  });

  it('sums untimed valid coordinates while ignoring gross spatial outliers', () => {
    const points = [
      { lat: 51.0, lon: 0.0 },
      { lat: 51.001, lon: 0.0 },
      { lat: 51.002, lon: 0.0 },
      { lat: 10.0, lon: 10.0 }, // > 500 km outlier
    ];
    const expected =
      haversineMeters(points[0], points[1]) +
      haversineMeters(points[1], points[2]);
    expect(computeRouteDistanceMeters(points)).toBeCloseTo(expected, 4);
  });
});

describe('deriveGpsTrackMetrics', () => {
  it('fills missing cumulative dist and 30s-smoothed speed from GPS coordinates', () => {
    // 0.0001° lat every 5 s ≈ 2.224 m/s.
    const track: ActivityTrackSample[] = Array.from({ length: 15 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * 0.0001,
      lon: 0.0,
      hr: 130 + i,
    }));

    const enriched = deriveGpsTrackMetrics(track);
    expect(enriched).toHaveLength(15);
    expect(enriched[0].dist).toBe(0);
    // First < 30 s stays unset so short GPS jitter does not create sprints.
    expect(enriched[0].speed).toBeUndefined();
    expect(enriched[5].speed).toBeUndefined(); // t = 25 s
    expect(enriched[6].speed).toBeCloseTo(2.224, 1); // t = 30 s
    expect(enriched[14].speed).toBeCloseTo(2.224, 1);
    expect(enriched[14].dist).toBeCloseTo(14 * 11.12, 0);
    // Non-derived telemetry fields are preserved.
    expect(enriched[6].hr).toBe(136);
  });

  it('preserves finite non-negative device dist and speed (including 0)', () => {
    const track: ActivityTrackSample[] = Array.from({ length: 10 }, (_, i) => ({
      t: at(i * 10),
      lat: 51.0 + i * 0.0002,
      lon: 0.0,
      dist: i * 50,
      speed: i === 5 ? 0 : 4.2,
    }));

    const enriched = deriveGpsTrackMetrics(track);
    expect(enriched[5].speed).toBe(0);
    expect(enriched[5].dist).toBe(250);
    expect(enriched[9].speed).toBe(4.2);
    expect(enriched[9].dist).toBe(450);
  });

  it('resets speed window across a pause gap and rejects teleport spikes', () => {
    const track: ActivityTrackSample[] = [];
    for (let i = 0; i <= 12; i++) {
      track.push({
        t: at(i * 5),
        lat: 51.0 + (i === 5 ? 0.5 : i * 0.0001), // teleport spike at i=5
        lon: 0.0,
      });
    }
    // Pause gap > PAUSE_GAP_SECONDS (120 s) followed by resumed movement.
    for (let i = 0; i <= 10; i++) {
      track.push({
        t: at(180 + i * 5),
        lat: 51.0012 + i * 0.0001,
        lon: 0.0,
      });
    }

    const enriched = deriveGpsTrackMetrics(track);
    const derivedSpeeds = enriched
      .map((p) => p.speed)
      .filter((s): s is number => typeof s === 'number');
    expect(derivedSpeeds.length).toBeGreaterThan(0);
    expect(Math.max(...derivedSpeeds)).toBeLessThan(MAX_GPS_HOP_SPEED_MPS);
    expect(Math.max(...derivedSpeeds)).toBeCloseTo(2.224, 1);

    // Points within SPEED_WINDOW_SECONDS after resuming from the pause have no derived speed.
    const resumeIndex = 13;
    expect(enriched[resumeIndex].speed).toBeUndefined();
    expect(enriched[resumeIndex + 4].speed).toBeUndefined(); // +20 s < 30 s
    expect(enriched[resumeIndex + 6].speed).toBeCloseTo(2.224, 1); // +30 s

    // buildActivityStreams stays consistent with the same spike filtering.
    const streams = buildActivityStreams(track);
    const streamSpeeds = streams.points
      .map((p) => p.speed)
      .filter((s): s is number => s !== null);
    expect(Math.max(...streamSpeeds)).toBeCloseTo(2.224, 1);
    expect(PAUSE_GAP_SECONDS).toBe(60);
    expect(SPEED_WINDOW_SECONDS).toBe(30);
  });

  it('handles coordinate-free indoor tracks with and without device dist', () => {
    const indoorWithDist: ActivityTrackSample[] = Array.from(
      { length: 10 },
      (_, i) => ({ t: at(i * 10), dist: i * 30, hr: 140 })
    );
    const enrichedWithDist = deriveGpsTrackMetrics(indoorWithDist);
    expect(enrichedWithDist[3].speed).toBeCloseTo(3.0, 2);

    const indoorHrOnly: ActivityTrackSample[] = [
      { t: at(0), hr: 130 },
      { t: at(30), hr: 140 },
    ];
    const enrichedHrOnly = deriveGpsTrackMetrics(indoorHrOnly);
    expect(enrichedHrOnly[1].dist).toBeUndefined();
    expect(enrichedHrOnly[1].speed).toBeUndefined();
  });

  it('does not double-count distance when a coordinate-free stored-dist point precedes a GPS fix', () => {
    const p0 = { lat: 51.0, lon: 0.0 };
    const p2 = { lat: 51.0009, lon: 0.0 }; // ~100.1 m north of p0
    const p3 = { lat: 51.00135, lon: 0.0 }; // ~150.1 m north of p0
    const expectedToP2 = haversineMeters(p0, p2);
    const expectedToP3 = expectedToP2 + haversineMeters(p2, p3);

    const track: ActivityTrackSample[] = [
      { t: at(0), ...p0, dist: 0 },
      // Coordinate-free intermediate sample carrying stored cumulative distance.
      { t: at(10), dist: 50, hr: 145 },
      // Next GPS fixes omit `dist`; distance must advance from p0's anchor (0 m),
      // not add the full 100 m hop on top of the 50 m intermediate reading.
      { t: at(20), ...p2 },
      { t: at(30), ...p3 },
    ];

    const enriched = deriveGpsTrackMetrics(track);
    expect(enriched[1].dist).toBe(50);
    expect(enriched[2].dist).toBeCloseTo(expectedToP2, 2);
    expect(enriched[3].dist).toBeCloseTo(expectedToP3, 2);

    const streams = buildActivityStreams(track);
    expect(streams.points[2]?.distanceMeters).toBeCloseTo(expectedToP2, 2);
    expect(streams.points[3]?.distanceMeters).toBeCloseTo(expectedToP3, 2);

    // Monotonicity: if stored dist on a coordinate-free point exceeds straight-line
    // GPS displacement (e.g. an out-and-back bend), cumulative distance never drops.
    const bentTrack: ActivityTrackSample[] = [
      { t: at(0), ...p0, dist: 0 },
      { t: at(10), dist: 120 },
      { t: at(20), lat: 51.0003, lon: 0.0 }, // ~33 m straight-line from p0
      { t: at(30), lat: 51.00075, lon: 0.0 }, // +50 m from t=20
    ];
    const enrichedBent = deriveGpsTrackMetrics(bentTrack);
    expect(enrichedBent[2].dist).toBe(120);
    expect(enrichedBent[3].dist).toBeCloseTo(
      120 +
        haversineMeters(
          { lat: 51.0003, lon: 0.0 },
          { lat: 51.00075, lon: 0.0 }
        ),
      2
    );
  });

  it('does not stamp carried distance onto HR-only points between GPS fixes (prevents doubled speed)', () => {
    // 0.0024° lat ≈ 266.9 m over 60 s -> true speed ~4.45 m/s.
    // An intervening HR-only point at t=30 s must not receive dist=0, which
    // would otherwise make fillSpeed compute 266.9 / 30 ≈ 8.9 m/s.
    const start = { lat: 51.0, lon: 0.0 };
    const end = { lat: 51.0024, lon: 0.0 };
    const expectedMeters = haversineMeters(start, end);
    const expectedSpeed = expectedMeters / 60;

    const track: ActivityTrackSample[] = [
      { t: at(0), ...start },
      { t: at(30), hr: 145 },
      { t: at(60), ...end },
    ];

    const enriched = deriveGpsTrackMetrics(track);
    expect(enriched[0].dist).toBe(0);
    expect(enriched[1].dist).toBeUndefined();
    expect(enriched[1].speed).toBeUndefined();
    expect(enriched[2].dist).toBeCloseTo(expectedMeters, 2);
    expect(enriched[2].speed).toBeCloseTo(expectedSpeed, 2);

    const streams = buildActivityStreams(track);
    expect(streams.points[1]?.distanceMeters).toBeNull();
    expect(streams.points[2]?.speed).toBeCloseTo(expectedSpeed, 2);
  });

  it('resets fillSpeed window across a pause between GPS fixes even when HR-only samples sit inside the pause', () => {
    // GPS fixes at 0 s and 70 s (> PAUSE_GAP_SECONDS) with 10 s HR-only samples
    // in between, followed by a GPS fix 44.48 m farther at 80 s and another at
    // 100 s (30 s after resuming at 70 s).
    const track: ActivityTrackSample[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(10), hr: 110 },
      { t: at(20), hr: 105 },
      { t: at(30), hr: 100 },
      { t: at(40), hr: 95 },
      { t: at(50), hr: 95 },
      { t: at(60), hr: 98 },
      { t: at(70), lat: 51.0, lon: 0.0 },
      { t: at(80), lat: 51.0004, lon: 0.0 }, // ~44.48 m in 10 s after pause
      { t: at(100), lat: 51.0012, lon: 0.0 }, // ~133.44 m in 30 s after pause
    ];

    const enriched = deriveGpsTrackMetrics(track);
    // Must not bridge across the 70 s pause to derive 44.48 / 80 = 0.556 m/s.
    expect(enriched[7].speed).toBeUndefined(); // t = 70 s
    expect(enriched[8].speed).toBeUndefined(); // t = 80 s (only 10 s since resume)
    // Once 30 s have elapsed since resuming at t = 70 s, speed derives cleanly.
    expect(enriched[9].speed).toBeCloseTo(4.448, 1);

    const streams = buildActivityStreams(track);
    const pointAt80 = streams.points.find((p) => p.elapsedSeconds === 80);
    expect(pointAt80?.speed).toBeNull();
  });
});
