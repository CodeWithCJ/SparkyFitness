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

  it('resets lastAnchorMetersIndex cleanly when a pause gap starts on an HR-only sample', () => {
    const track: ActivityTrackSample[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(10), lat: 51.0004, lon: 0.0 },
      // 90 s gap starting on an HR-only sample (no meters), followed by GPS fixes.
      { t: at(100), hr: 110 },
      { t: at(110), lat: 51.0004, lon: 0.0 },
      { t: at(120), lat: 51.0008, lon: 0.0 },
      { t: at(140), lat: 51.0016, lon: 0.0 },
    ];
    const enriched = deriveGpsTrackMetrics(track);
    // Must not anchor back across the pause to t=10 for t=110 or t=120.
    expect(enriched[3].speed).toBeUndefined();
    expect(enriched[4].speed).toBeUndefined();
    // 30 s after resuming GPS at t=110 -> 0.0012° lat (~133.44 m) / 30 s ≈ 4.448 m/s.
    expect(enriched[5].speed).toBeCloseTo(4.448, 1);
  });

  it('derives speed in linear time on tracks with 20,000 HR-only samples between GPS fixes (CWE-407)', () => {
    const COUNT = 20_000;
    const start: ActivityTrackSample = { t: at(0), lat: 51.0, lon: 0.0 };
    // Blocks of samples 1 ms apart, within the pause gap.
    const hrOnly = (fromSeconds: number): ActivityTrackSample[] =>
      Array.from({ length: COUNT }, (_, i) => ({
        t: at(fromSeconds + (i + 1) / 1000),
        hr: 135,
      }));
    const gps = (fromSeconds: number): ActivityTrackSample[] =>
      Array.from({ length: COUNT }, (_, i) => ({
        t: at(fromSeconds + (i + 1) / 1000),
        lat: 51.0012 + i * 0.00000004,
        lon: 0.0,
      }));

    // ~177.9 m over 40 s -> ~4.45 m/s
    const endpointsTrack = [
      start,
      ...hrOnly(0),
      { t: at(40), lat: 51.0016, lon: 0.0 },
    ];
    // Adversarial quadratic case: the anchor of every trailing GPS point falls
    // inside the HR-only block.
    const adversarialTrack = [start, ...hrOnly(0), ...gps(30)];
    // The same samples with nothing to search back through.
    const easyTrack = [start, ...gps(30), ...hrOnly(50)];

    const enrichedEndpoints = deriveGpsTrackMetrics(endpointsTrack);
    expect(enrichedEndpoints[COUNT + 1].speed).toBeCloseTo(4.448, 1);
    // First trailing GPS point (t=30.001 s) bridges to t=0 (~133.44 m / 30.001 s ≈ 4.448 m/s).
    const enrichedAdv = deriveGpsTrackMetrics(adversarialTrack);
    expect(enrichedAdv[COUNT + 1].speed).toBeCloseTo(4.448, 1);

    // Compared with the easy track rather than a fixed limit, because CI
    // machines differ in speed. The fastest of a few runs leaves out pauses.
    const tracks = [easyTrack, endpointsTrack, adversarialTrack];
    const fastest = tracks.map(() => Infinity);
    for (let run = 0; run < 5; run++) {
      tracks.forEach((track, i) => {
        const startMs = performance.now();
        deriveGpsTrackMetrics(track);
        fastest[i] = Math.min(fastest[i], performance.now() - startMs);
      });
    }
    const [easyMs, endpointsMs, adversarialMs] = fastest;
    expect(endpointsMs).toBeLessThan(easyMs * 4);
    expect(adversarialMs).toBeLessThan(easyMs * 4);
  });
});

describe('buildActivityStreams rawDistanceSpan', () => {
  it('preserves exact pre-bucketed distance endpoints when downsampled into 600 buckets', () => {
    // 781 1 Hz samples spanning 0..780 s and 0..3960 m (exact 3960 / 780 m/s),
    // downsampled into buckets where bucket[0].distanceMeters is no longer 0.
    const track: ActivityTrackSample[] = Array.from(
      { length: 781 },
      (_, i) => ({
        t: at(i),
        dist: (3960 * i) / 780,
        hr: 145,
      })
    );

    const streams = buildActivityStreams(track, { maxPoints: 600 });
    expect(streams.points.length).toBeLessThanOrEqual(600);
    // Bucket 0 covers multiple samples so its distanceMeters (> 0) differs from raw start (0).
    expect(streams.points[0]?.distanceMeters).toBeGreaterThan(0);
    expect(streams.rawDistanceSpan).toEqual({
      startElapsedSeconds: 0,
      endElapsedSeconds: 780,
      startMeters: 0,
      endMeters: 3960,
    });
  });

  it('captures the first and last distance observations when surrounded by HR-only samples', () => {
    const track: ActivityTrackSample[] = [
      { t: at(0), hr: 110 },
      { t: at(10), dist: 25, hr: 120 },
      { t: at(40), dist: 145, hr: 130 },
      { t: at(50), hr: 115 },
    ];
    const streams = buildActivityStreams(track);
    expect(streams.rawDistanceSpan).toEqual({
      startElapsedSeconds: 10,
      endElapsedSeconds: 40,
      startMeters: 25,
      endMeters: 145,
    });
  });

  it('returns null when fewer than two distance samples exist or distance decreases', () => {
    expect(buildActivityStreams([]).rawDistanceSpan).toBeNull();
    expect(
      buildActivityStreams([
        { t: at(0), hr: 120 },
        { t: at(10), dist: 50, hr: 125 },
        { t: at(20), hr: 130 },
      ]).rawDistanceSpan
    ).toBeNull();
    expect(
      buildActivityStreams([
        { t: at(0), dist: 500 },
        { t: at(30), dist: 100 },
      ]).rawDistanceSpan
    ).toBeNull();
  });

  it('does not mix synthetic GPS dist=0 with a later device cumulative dist counter', () => {
    // Point 0 omits device `dist` (receiving synthetic GPS meters = 0), while
    // later points carry an offset device counter (5000 m -> 8600 m over 750 s).
    const track: ActivityTrackSample[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(30), lat: 51.0009, lon: 0.0, dist: 5000 },
      { t: at(780), lat: 51.0333, lon: 0.0, dist: 8600 },
    ];
    expect(buildActivityStreams(track).rawDistanceSpan).toEqual({
      startElapsedSeconds: 30,
      endElapsedSeconds: 780,
      startMeters: 5000,
      endMeters: 8600,
    });

    // When only a single device `dist` reading exists alongside GPS-only points,
    // return null rather than subtracting synthetic GPS 0 from the device counter.
    const singleDeviceDist: ActivityTrackSample[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(30), lat: 51.0009, lon: 0.0, dist: 5000 },
      { t: at(60), lat: 51.0018, lon: 0.0 },
    ];
    expect(buildActivityStreams(singleDeviceDist).rawDistanceSpan).toBeNull();

    // Pure GPS-only tracks (no device `dist`) still expose their GPS span.
    const gpsOnly: ActivityTrackSample[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      { t: at(30), lat: 51.0009, lon: 0.0 },
      { t: at(60), lat: 51.0018, lon: 0.0 },
    ];
    const gpsSpan = buildActivityStreams(gpsOnly).rawDistanceSpan;
    expect(gpsSpan).not.toBeNull();
    expect(gpsSpan?.startElapsedSeconds).toBe(0);
    expect(gpsSpan?.endElapsedSeconds).toBe(60);
    expect(gpsSpan?.startMeters).toBe(0);
    expect(gpsSpan?.endMeters).toBeCloseTo(
      haversineMeters({ lat: 51.0, lon: 0.0 }, { lat: 51.0009, lon: 0.0 }) +
        haversineMeters({ lat: 51.0009, lon: 0.0 }, { lat: 51.0018, lon: 0.0 }),
      2
    );
  });
});
