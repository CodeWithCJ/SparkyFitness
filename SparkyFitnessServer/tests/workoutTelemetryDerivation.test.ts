import { describe, expect, it } from 'vitest';
import {
  deriveLaps,
  deriveWorkoutTelemetry,
  LapSampleWorkBudgetError,
  lapSampleWorkExceedsBudget,
  MAX_LAP_SAMPLE_WORK,
  type LapWindow,
  type TelemetryGpsPoint,
} from '../services/workoutTelemetryDerivation.js';
import type { HrSample } from '@workspace/shared';

const at = (seconds: number): string =>
  new Date(
    Date.parse('2026-08-04T09:00:00.000Z') + seconds * 1000
  ).toISOString();

const LAPS: LapWindow[] = [
  { lap_index: 1, start_time: at(0), end_time: at(60) },
  { lap_index: 2, start_time: at(60), end_time: at(120) },
];

describe('deriveLaps', () => {
  it('returns nothing when there are no laps', () => {
    expect(deriveLaps([], [], [])).toEqual([]);
  });

  it('assigns a boundary sample to the later lap only', () => {
    // The point at t=60 sits exactly on the lap 1 / lap 2 boundary. A closed
    // interval on both sides would count it twice and inflate both laps.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, hr: 100 },
      { t: at(60), lat: 0, lon: 0, hr: 200 },
    ];
    const laps = deriveLaps(LAPS, points, []);
    expect(laps[0].avg_heart_rate).toBe(100);
    expect(laps[1].avg_heart_rate).toBe(200);
  });

  it('computes duration from the window', () => {
    const laps = deriveLaps(LAPS, [], []);
    expect(laps.map((l) => l.duration_seconds)).toEqual([60, 60]);
  });

  it('keeps laps that have no telemetry, carrying nulls', () => {
    // Dropping them would silently renumber the remaining laps.
    const laps = deriveLaps(LAPS, [], []);
    expect(laps).toHaveLength(2);
    expect(laps[0].avg_heart_rate).toBeNull();
    expect(laps[0].distance_meters).toBeNull();
  });

  it('prefers the device cumulative distance over recomputing from coordinates', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, dist: 100 },
      { t: at(30), lat: 0, lon: 0, dist: 350 },
    ];
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].distance_meters).toBe(250);
  });

  it('falls back to great-circle distance when the device sends none', () => {
    // One degree of latitude is ~111km; a 0.001 degree step is ~111m.
    // Uses lon: 1 (not 0,0) because Null Island is treated as an uninitialized fix.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 1 },
      { t: at(30), lat: 0.001, lon: 1 },
    ];
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].distance_meters).toBeGreaterThan(100);
    expect(laps[0].distance_meters).toBeLessThan(120);
  });

  it('keeps lap distance spike-safe when a lap boundary point is an isolated GPS teleport', () => {
    // 50 s lap moving steadily at ~4.45 m/s, except the last point in the lap
    // teleports ~111 km north before returning on track in lap 2.
    const points: TelemetryGpsPoint[] = Array.from({ length: 15 }, (_, i) => ({
      t: at(i * 5),
      lat: i === 11 ? 52.0 : 51.0 + i * 0.0002,
      lon: 0.0,
    }));
    const laps = deriveLaps([LAPS[0]], points, []);
    // 10 clean 5 s steps (~222 m), not ~111,000 m.
    expect(laps[0].distance_meters).toBeGreaterThan(200);
    expect(laps[0].distance_meters).toBeLessThan(260);
  });

  it('does not mix synthetic GPS dist=0 with a device cumulative distance counter in deriveLaps', () => {
    // Point 0 omits device `dist`, while points at 30 s and 50 s carry device
    // cumulative distance (5000 m and 5100 m) across ~200 m of GPS movement.
    // Must fall back to GPS route distance (~200 m), NOT compute 5100 - 0 = 5100 m.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 51, lon: 0 },
      { t: at(30), lat: 51.0009, lon: 0, dist: 5000 },
      { t: at(50), lat: 51.0018, lon: 0, dist: 5100 },
    ];
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].distance_meters).toBeGreaterThan(190);
    expect(laps[0].distance_meters).toBeLessThan(215);
  });

  it('separates elevation gain from loss', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, alt: 100 },
      { t: at(10), lat: 0, lon: 0, alt: 130 },
      { t: at(20), lat: 0, lon: 0, alt: 110 },
    ];
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].elevation_gain_meters).toBe(30);
    expect(laps[0].elevation_loss_meters).toBe(20);
  });

  it('prefers the dedicated HR series over heart rate carried on trackpoints', () => {
    // Indoor workouts have HR but no GPS, so the series is authoritative.
    const points: TelemetryGpsPoint[] = [{ t: at(0), lat: 0, lon: 0, hr: 999 }];
    const hr: HrSample[] = [
      { t: at(0), bpm: 120 },
      { t: at(30), bpm: 140 },
    ];
    const laps = deriveLaps([LAPS[0]], points, hr);
    expect(laps[0].avg_heart_rate).toBe(130);
    expect(laps[0].max_heart_rate).toBe(140);
  });

  it('handles a lap with an unparseable window without throwing', () => {
    const laps = deriveLaps(
      [{ lap_index: 1, start_time: 'nope', end_time: 'also-nope' }],
      [],
      []
    );
    expect(laps[0].duration_seconds).toBe(0);
    expect(laps[0].avg_speed_mps).toBeNull();
  });

  it('returns laps ordered by index', () => {
    const laps = deriveLaps([LAPS[1], LAPS[0]], [], []);
    expect(laps.map((l) => l.lap_index)).toEqual([1, 2]);
  });

  it('fails closed with LapSampleWorkBudgetError when overlapping laps exceed MAX_LAP_SAMPLE_WORK (CWE-400)', () => {
    // Exact boundary check: 1,000 points x 250 laps === MAX_LAP_SAMPLE_WORK
    // succeeds, while 251 laps (251,000 visits) exceeds budget and throws
    // LapSampleWorkBudgetError instead of returning [].
    const boundaryPoints: TelemetryGpsPoint[] = Array.from(
      { length: 1_000 },
      (_, i) => ({ t: at(i), hr: 140, speed: 3 })
    );
    const maxBudgetLaps = Math.floor(
      MAX_LAP_SAMPLE_WORK / boundaryPoints.length
    );
    const atBudget: LapWindow[] = Array.from(
      { length: maxBudgetLaps },
      (_, i) => ({
        lap_index: i + 1,
        start_time: at(0),
        end_time: at(boundaryPoints.length),
      })
    );
    expect(lapSampleWorkExceedsBudget(atBudget, boundaryPoints, [])).toBe(
      false
    );
    expect(deriveLaps(atBudget, boundaryPoints, [])).toHaveLength(
      maxBudgetLaps
    );

    const overBudget: LapWindow[] = [
      ...atBudget,
      {
        lap_index: maxBudgetLaps + 1,
        start_time: at(0),
        end_time: at(boundaryPoints.length),
      },
    ];
    expect(lapSampleWorkExceedsBudget(overBudget, boundaryPoints, [])).toBe(
      true
    );
    expect(() => deriveLaps(overBudget, boundaryPoints, [])).toThrow(
      LapSampleWorkBudgetError
    );

    // Combined GPS + HR sample visits count toward the same budget.
    const halfHr: HrSample[] = Array.from({ length: 500 }, (_, i) => ({
      t: at(i),
      bpm: 140,
    }));
    const halfGps: TelemetryGpsPoint[] = boundaryPoints.slice(0, 500);
    expect(lapSampleWorkExceedsBudget(atBudget, halfGps, halfHr)).toBe(false);
    expect(lapSampleWorkExceedsBudget(overBudget, halfGps, halfHr)).toBe(true);
    expect(() => deriveLaps(overBudget, halfGps, halfHr)).toThrow(
      LapSampleWorkBudgetError
    );

    // Adversarial 1,000 full-session overlapping laps over 10,000 GPS points
    // rejects immediately in O(laps * log N) with a generous CI-safe ceiling.
    const pointCount = 10_000;
    const points: TelemetryGpsPoint[] = Array.from(
      { length: pointCount },
      (_, i) => ({
        t: at(i),
        lat: 51.0 + i * 0.00004,
        lon: 0.0,
        alt: 100 + (i % 10),
        hr: 140,
      })
    );
    const overlappingLaps: LapWindow[] = Array.from(
      { length: 1_000 },
      (_, i) => ({
        lap_index: i + 1,
        start_time: at(0),
        end_time: at(pointCount),
      })
    );

    const started = performance.now();
    expect(lapSampleWorkExceedsBudget(overlappingLaps, points, [])).toBe(true);
    expect(() => deriveLaps(overlappingLaps, points, [])).toThrow(
      LapSampleWorkBudgetError
    );
    const elapsedMs = performance.now() - started;

    expect(elapsedMs).toBeLessThan(2_000);
  });

  it('derives 100 legitimate non-overlapping laps over 10,000 points accurately within bounded time', () => {
    const pointCount = 10_000;
    const lapCount = 100;
    const lapSeconds = pointCount / lapCount; // 100 s per lap
    const points: TelemetryGpsPoint[] = Array.from(
      { length: pointCount },
      (_, i) => ({
        t: at(i),
        lat: 51.0 + i * 0.00004, // ~4.45 m/s
        lon: 0.0,
        alt: 50 + (i % 20) * 0.1,
        hr: 130 + (Math.floor(i / lapSeconds) % 20),
      })
    );
    const laps: LapWindow[] = Array.from({ length: lapCount }, (_, i) => ({
      lap_index: i + 1,
      start_time: at(i * lapSeconds),
      end_time: at((i + 1) * lapSeconds),
    }));

    const started = performance.now();
    const derived = deriveLaps(laps, points, []);
    const elapsedMs = performance.now() - started;

    expect(elapsedMs).toBeLessThan(2_000);
    expect(derived).toHaveLength(lapCount);
    expect(derived[0].duration_seconds).toBe(lapSeconds);
    expect(derived[0].avg_heart_rate).toBe(130);
    expect(derived[0].moving_time_seconds).toBe(lapSeconds - 1);
    expect(derived[0].distance_meters).toBeGreaterThan(420);
    expect(derived[0].distance_meters).toBeLessThan(460);
    expect(derived[lapCount - 1].lap_index).toBe(lapCount);
    expect(derived[lapCount - 1].avg_heart_rate).toBe(149);
  });
});

describe('deriveWorkoutTelemetry', () => {
  it('summarises the series', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, alt: 10, speed: 1, cad: 80, power: 200 },
      { t: at(10), lat: 0, lon: 0, alt: 30, speed: 3, cad: 90, power: 240 },
    ];
    const telemetry = deriveWorkoutTelemetry(points, [
      { t: at(0), bpm: 100 },
      { t: at(10), bpm: 150 },
    ]);
    expect(telemetry).toMatchObject({
      avg_heart_rate: 125,
      max_heart_rate: 150,
      avg_speed_mps: 2,
      max_speed_mps: 3,
      avg_cadence: 85,
      max_cadence: 90,
      avg_power_watts: 220,
      elevation_gain_meters: 20,
      min_elevation_meters: 10,
      max_elevation_meters: 30,
    });
  });

  it('omits keys it cannot derive rather than writing nulls', () => {
    // The caller spreads this over client-supplied values, so a null here
    // would blank a field the device actually reported.
    const telemetry = deriveWorkoutTelemetry([], []);
    expect(telemetry).toEqual({});
  });

  it('derives nothing but heart rate for an indoor workout', () => {
    const telemetry = deriveWorkoutTelemetry(
      [],
      [
        { t: at(0), bpm: 110 },
        { t: at(10), bpm: 130 },
      ]
    );
    expect(telemetry).toEqual({ avg_heart_rate: 120, max_heart_rate: 130 });
  });
});

// Summing every positive sample-to-sample altitude delta banks GPS/barometer
// jitter as climb. On a real Apple Watch walk that produced 34.7 m of "gain"
// against the 13.1 m Apple Fitness reported for the same track. The series is
// now smoothed over a time window and accumulated with hysteresis.
describe('elevation gain rejects sensor noise', () => {
  it('does not count jitter around a flat altitude as climb', () => {
    // 1 s apart so the smoothing window covers them, oscillating +/-0.4 m —
    // well inside the ~0.7 m vertical accuracy these tracks report.
    const points: TelemetryGpsPoint[] = [];
    for (let i = 0; i < 60; i += 1) {
      points.push({
        t: at(i),
        lat: 0,
        lon: 0,
        alt: 100 + (i % 2 === 0 ? 0.4 : -0.4),
      });
    }
    const telemetry = deriveWorkoutTelemetry(points, []);
    // Raw summing would report ~24 m of ascent across this flat stretch.
    expect(telemetry.elevation_gain_meters ?? 0).toBe(0);
    expect(telemetry.elevation_loss_meters ?? 0).toBe(0);
  });

  it('still counts a genuine sustained climb', () => {
    // 1 m per sample for 30 samples = a real 30 m ascent.
    const points: TelemetryGpsPoint[] = [];
    for (let i = 0; i < 30; i += 1) {
      points.push({ t: at(i * 10), lat: 0, lon: 0, alt: 100 + i });
    }
    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.elevation_gain_meters).toBeGreaterThan(25);
    expect(telemetry.elevation_gain_meters).toBeLessThanOrEqual(29);
    expect(telemetry.elevation_loss_meters ?? 0).toBe(0);
  });

  it('does not let one noisy sample define the minimum elevation', () => {
    // A steady 100 m with a single 90 m dropout spike partway through.
    const points: TelemetryGpsPoint[] = [];
    for (let i = 0; i < 40; i += 1) {
      points.push({ t: at(i), lat: 0, lon: 0, alt: i === 20 ? 90 : 100 });
    }
    const telemetry = deriveWorkoutTelemetry(points, []);
    // Raw min would be exactly 90; the smoothed series barely dips.
    expect(telemetry.min_elevation_meters).toBeGreaterThan(98);
  });

  it('leaves a sparsely sampled track alone — nothing to average', () => {
    // 60 s between samples is wider than the smoothing window, so each point
    // is its own mean and only the threshold applies.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, alt: 100 },
      { t: at(60), lat: 0, lon: 0, alt: 120 },
      { t: at(120), lat: 0, lon: 0, alt: 110 },
    ];
    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.elevation_gain_meters).toBe(20);
    expect(telemetry.elevation_loss_meters).toBe(10);
  });
});

describe('moving time and moving speed', () => {
  // 10s stopped, 10s moving at 2 m/s, 10s stopped, 10s moving at 4 m/s.
  const MIXED: TelemetryGpsPoint[] = [
    { t: at(0), lat: 0, lon: 0, speed: 0 },
    { t: at(10), lat: 0, lon: 0, speed: 0 },
    { t: at(20), lat: 0, lon: 0, speed: 2 },
    { t: at(30), lat: 0, lon: 0, speed: 0 },
    { t: at(40), lat: 0, lon: 0, speed: 4 },
  ];

  it('counts only the intervals above the stop threshold', () => {
    // Two 10s intervals end on a moving sample (t=20 and t=40).
    const telemetry = deriveWorkoutTelemetry(MIXED, []);
    expect(telemetry.moving_time_seconds).toBe(20);
  });

  it('averages only the moving samples, not the stopped ones', () => {
    // (2 + 4) / 2 = 3, where a plain mean over all five would give 1.2.
    const telemetry = deriveWorkoutTelemetry(MIXED, []);
    expect(telemetry.avg_moving_speed_mps).toBe(3);
    expect(telemetry.avg_speed_mps).toBe(1.2);
  });

  it('integrates over uneven sample gaps rather than assuming a fixed rate', () => {
    const uneven: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 1 },
      { t: at(30), lat: 0, lon: 0, speed: 1 },
      { t: at(35), lat: 0, lon: 0, speed: 1 },
    ];
    // 30s + 5s, not 2 samples x some assumed interval.
    expect(deriveWorkoutTelemetry(uneven, []).moving_time_seconds).toBe(35);
  });

  it('treats GPS jitter below the threshold as stopped', () => {
    const jitter: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 0.05 },
      { t: at(10), lat: 0, lon: 0, speed: 0.08 },
    ];
    const telemetry = deriveWorkoutTelemetry(jitter, []);
    expect(telemetry.moving_time_seconds).toBeUndefined();
    expect(telemetry.avg_moving_speed_mps).toBeUndefined();
  });

  it('derives per-lap moving telemetry from that lap window only', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 2 },
      { t: at(30), lat: 0, lon: 0, speed: 2 },
      // Lap 2 is entirely stopped.
      { t: at(60), lat: 0, lon: 0, speed: 0 },
      { t: at(90), lat: 0, lon: 0, speed: 0 },
    ];
    const laps = deriveLaps(LAPS, points, []);
    expect(laps[0].moving_time_seconds).toBe(30);
    expect(laps[0].avg_moving_speed_mps).toBe(2);
    expect(laps[1].moving_time_seconds).toBeNull();
    expect(laps[1].avg_moving_speed_mps).toBeNull();
  });

  it('never reports more moving time than the lap lasted', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 3 },
      { t: at(30), lat: 0, lon: 0, speed: 3 },
      { t: at(59), lat: 0, lon: 0, speed: 3 },
    ];
    const laps = deriveLaps(LAPS, points, []);
    expect(laps[0].moving_time_seconds).toBeLessThanOrEqual(
      laps[0].duration_seconds
    );
  });

  it('excludes an auto-pause gap when cumulative distance does not advance', () => {
    const points: TelemetryGpsPoint[] = [];
    // 60 s at 5 m/s, a 300 s pause with no points, then 60 s at 5 m/s.
    for (let s = 0; s <= 60; s += 2) {
      points.push({ t: at(s), lat: 0, lon: 0, speed: 5, dist: s * 5 });
    }
    for (let s = 0; s <= 60; s += 2) {
      points.push({
        t: at(360 + s),
        lat: 0,
        lon: 0,
        speed: 5,
        dist: 300 + s * 5,
      });
    }
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(120);
    const laps = deriveLaps(
      [{ lap_index: 1, start_time: at(0), end_time: at(421) }],
      points,
      []
    );
    expect(laps[0].moving_time_seconds).toBe(120);
  });

  it('excludes a pause gap with small GPS drift below the stop threshold', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 5, dist: 0 },
      { t: at(10), lat: 0, lon: 0, speed: 5, dist: 50 },
      // 300 s pause where cumulative distance drifted by only 15 m (0.05 m/s).
      { t: at(310), lat: 0, lon: 0, speed: 5, dist: 65 },
      { t: at(320), lat: 0, lon: 0, speed: 5, dist: 115 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(20);
  });

  it('still counts a moving gap when cumulative distance advances', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 5, dist: 0 },
      // 30 s GPS dropout while still moving 150 m.
      { t: at(30), lat: 0, lon: 0, speed: 5, dist: 150 },
      { t: at(35), lat: 0, lon: 0, speed: 5, dist: 175 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(35);
  });

  it('keeps 1 Hz moving ticks when cumulative distance steps every other sample', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 3, dist: 0 },
      { t: at(1), lat: 0, lon: 0, speed: 3, dist: 0 },
      { t: at(2), lat: 0, lon: 0, speed: 3, dist: 6 },
      { t: at(3), lat: 0, lon: 0, speed: 3, dist: 6 },
      { t: at(4), lat: 0, lon: 0, speed: 3, dist: 12 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(4);
  });

  it('returns 0 instead of omitting moving_time_seconds when every moving-speed interval is a paused gap', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0, speed: 5, dist: 0 },
      { t: at(300), lat: 0, lon: 0, speed: 5, dist: 0 },
    ];
    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.moving_time_seconds).toBe(0);
    const laps = deriveLaps(
      [{ lap_index: 1, start_time: at(0), end_time: at(301) }],
      points,
      []
    );
    expect(laps[0].moving_time_seconds).toBe(0);
  });
});

describe('GPS-only speed derivation (no device speed)', () => {
  // 0.0002° latitude every 5 s ≈ 22.24 m / 5 s ≈ 4.448 m/s (typical cycling/run pace).
  const STEP_DEG = 0.0002;
  const EXPECTED_SPEED_MPS = 4.448;

  it('derives avg/max speed, moving time, and moving speed when gpsPoints omit speed', () => {
    const points: TelemetryGpsPoint[] = Array.from({ length: 25 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * STEP_DEG,
      lon: 0.0,
    }));

    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    expect(telemetry.max_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    expect(telemetry.avg_moving_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    // All 24 moving 5 s intervals (0..120 s) count, including the initial < 30 s
    // smoothing warm-up window.
    expect(telemetry.moving_time_seconds).toBe(120);
  });

  it('counts moving time for short GPS-only stretches under the 30 s speed window', () => {
    const points: TelemetryGpsPoint[] = Array.from({ length: 5 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * STEP_DEG,
      lon: 0.0,
    }));

    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.moving_time_seconds).toBe(20);
    expect(telemetry.avg_speed_mps).toBeUndefined();
    expect(telemetry.max_speed_mps).toBeUndefined();

    const laps = deriveLaps(
      [{ lap_index: 1, start_time: at(0), end_time: at(25) }],
      points,
      []
    );
    expect(laps[0].moving_time_seconds).toBe(20);
  });

  it('evaluates consecutive GPS fixes across intervening HR-only points in movingTimeSeconds', () => {
    // GPS fixes at 0 s and 20 s (~89 m apart -> 4.45 m/s) with 1 Hz HR-only
    // points in between, plus another GPS fix at 40 s (~178 m total).
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 51.0, lon: 0.0 },
      ...Array.from({ length: 19 }, (_, i) => ({
        t: at(i + 1),
        hr: 140 + (i % 5),
      })),
      { t: at(20), lat: 51.0 + 4 * STEP_DEG, lon: 0.0 },
      ...Array.from({ length: 19 }, (_, i) => ({
        t: at(21 + i),
        hr: 145 + (i % 5),
      })),
      { t: at(40), lat: 51.0 + 8 * STEP_DEG, lon: 0.0 },
    ];

    // First 20 s segment (under 30 s speed window) counts all 20 s despite 1 Hz HR-only points.
    const shortTelemetry = deriveWorkoutTelemetry(points.slice(0, 21), []);
    expect(shortTelemetry.moving_time_seconds).toBe(20);

    // Full 40 s segment counts all 40 s and derives accurate ~4.45 m/s speed (not doubled).
    const fullTelemetry = deriveWorkoutTelemetry(points, []);
    expect(fullTelemetry.moving_time_seconds).toBe(40);
    expect(fullTelemetry.avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    expect(fullTelemetry.max_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);

    // Pause > 60 s with HR-only samples during the pause is still excluded.
    const withPause: TelemetryGpsPoint[] = [
      ...points.slice(0, 21), // 0..20 s moving
      { t: at(60), hr: 95 },
      { t: at(100), hr: 90 },
      { t: at(140), lat: 51.0 + 4 * STEP_DEG, lon: 0.0 }, // resumed after 120 s pause
      { t: at(150), hr: 135 },
      { t: at(160), lat: 51.0 + 8 * STEP_DEG, lon: 0.0 }, // 140..160 s moving
    ];
    expect(deriveWorkoutTelemetry(withPause, []).moving_time_seconds).toBe(40);
  });

  it('does not bleed 30 s smoothed GPS speed into stationary intervals for moving_time_seconds', () => {
    // Move steadily for 0..60 s (every 5 s), then stand still at the final
    // coordinate for 60..120 s (every 5 s). Smoothed speed stays > 0.1 m/s for
    // 65..85 s, so moving_time_seconds must use unsmoothed hops -> 60 s, not 85 s.
    const stopLat = 51.0 + 12 * STEP_DEG;
    const points: TelemetryGpsPoint[] = [];
    for (let i = 0; i <= 12; i++) {
      points.push({ t: at(i * 5), lat: 51.0 + i * STEP_DEG, lon: 0.0 });
    }
    for (let i = 13; i <= 24; i++) {
      points.push({ t: at(i * 5), lat: stopLat, lon: 0.0 });
    }

    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.moving_time_seconds).toBe(60);

    const laps = deriveLaps(LAPS, points, []);
    // Lap 1 [0, 60): 11 moving 5 s intervals = 55 s; Lap 2 [60, 120): completely stationary -> null.
    expect(laps[0].moving_time_seconds).toBe(55);
    expect(laps[1].moving_time_seconds).toBeNull();
  });

  it('does not double-count an interval already evaluated by an intervening speed sample', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), dist: 0 },
      { t: at(10), speed: 3 },
      { t: at(20), dist: 60 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(20);
  });

  it('excludes long speed-observation gaps over PAUSE_GAP_SECONDS without distance evidence', () => {
    const points: TelemetryGpsPoint[] = [
      { t: at(0), speed: 3 },
      { t: at(5), speed: 3 },
      { t: at(60), hr: 95 },
      { t: at(180), hr: 90 },
      { t: at(300), speed: 3 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(5);
  });

  it('skips pause gaps when deriving moving time from GPS-only points', () => {
    const points: TelemetryGpsPoint[] = [];
    // First 60 s moving (0..60 s, every 5 s).
    for (let i = 0; i <= 12; i++) {
      points.push({ t: at(i * 5), lat: 51.0 + i * STEP_DEG, lon: 0.0 });
    }
    // 5-minute pause (t=60 -> t=360) with no points, then 60 s moving (360..420 s).
    for (let i = 0; i <= 12; i++) {
      points.push({
        t: at(360 + i * 5),
        lat: 51.0 + (12 + i) * STEP_DEG,
        lon: 0.0,
      });
    }

    const telemetry = deriveWorkoutTelemetry(points, []);
    // Both 60 s moving stretches count while the 300 s pause gap is excluded.
    expect(telemetry.moving_time_seconds).toBe(120);
    expect(telemetry.avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
  });

  it('rejects GPS teleport spikes when deriving speed', () => {
    const points: TelemetryGpsPoint[] = Array.from({ length: 25 }, (_, i) => ({
      t: at(i * 5),
      lat: i === 10 ? 52.0 : 51.0 + i * STEP_DEG, // ~111 km teleport spike at i=10
      lon: 0.0,
    }));

    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.max_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    expect(telemetry.avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
  });

  it('preserves device-reported speed over GPS-derived speed', () => {
    const points: TelemetryGpsPoint[] = Array.from({ length: 20 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * STEP_DEG,
      lon: 0.0,
      speed: 7.5,
    }));

    const telemetry = deriveWorkoutTelemetry(points, []);
    expect(telemetry.avg_speed_mps).toBe(7.5);
    expect(telemetry.max_speed_mps).toBe(7.5);
    expect(telemetry.avg_moving_speed_mps).toBe(7.5);
    expect(telemetry.moving_time_seconds).toBe(95);

    // Partial device speeds: device-reported points win, missing ones derive from GPS.
    const mixed: TelemetryGpsPoint[] = points.map((p, i) => ({
      ...p,
      speed: i >= 15 ? 9.0 : null,
    }));
    const mixedTelemetry = deriveWorkoutTelemetry(mixed, []);
    expect(mixedTelemetry.max_speed_mps).toBe(9.0);
    expect(mixedTelemetry.avg_speed_mps).toBeGreaterThan(EXPECTED_SPEED_MPS);
    expect(mixedTelemetry.avg_speed_mps).toBeLessThan(9.0);
  });

  it('does not let synthetic GPS-derived dist veto device-reported speed in movingTimeSeconds', () => {
    // Repeated valid coords at 0/10/20 s with device speed=3 at 0 & 10 s and
    // omitted speed & dist at 20 s: prepareTelemetryPoints backfills synthetic
    // GPS dist=0, which must NOT trigger the device-dist pause guard on the
    // 0->10 s interval.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 51.0, lon: 0.0, speed: 3 },
      { t: at(10), lat: 51.0, lon: 0.0, speed: 3 },
      { t: at(20), lat: 51.0, lon: 0.0 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(10);

    // By contrast, when the device itself reports unchanged cumulative `dist`,
    // the auto-pause guard still fires and excludes the 0->10 s interval.
    const withMeasuredDist: TelemetryGpsPoint[] = [
      { t: at(0), lat: 51.0, lon: 0.0, speed: 3, dist: 0 },
      { t: at(10), lat: 51.0, lon: 0.0, speed: 3, dist: 0 },
      { t: at(20), lat: 51.0, lon: 0.0 },
    ];
    expect(
      deriveWorkoutTelemetry(withMeasuredDist, []).moving_time_seconds
    ).toBe(0);
  });

  it('derives lap speeds and moving time from GPS-only points without device speed', () => {
    const points: TelemetryGpsPoint[] = Array.from({ length: 25 }, (_, i) => ({
      t: at(i * 5),
      lat: 51.0 + i * STEP_DEG,
      lon: 0.0,
    }));
    const laps = deriveLaps(LAPS, points, []);
    expect(laps[0].avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    expect(laps[1].avg_speed_mps).toBeCloseTo(EXPECTED_SPEED_MPS, 1);
    // Half-open [0, 60) and [60, 120) each contain 12 points -> 11 x 5 s = 55 s.
    expect(laps[0].moving_time_seconds).toBe(55);
    expect(laps[1].moving_time_seconds).toBe(55);
  });

  it('uses coordinate hop when only one observation carries measuredDist in no-speed movingTimeSeconds', () => {
    // Point 0 omits device `dist` (receives synthetic GPS dist=0 from
    // deriveGpsTrackMetrics), while points at 30 s and 50 s carry device
    // cumulative distance (5000 m and 5100 m) across ~100 m GPS steps with no
    // speed field. The 0->30 s hop must use the validated coordinate hop (~100 m
    // -> ~3.34 m/s) instead of subtracting synthetic 0 from 5000 m, crediting
    // the full 50 s moving time rather than only 20 s.
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 51, lon: 0 },
      { t: at(30), lat: 51.0009, lon: 0, dist: 5000 },
      { t: at(50), lat: 51.0018, lon: 0, dist: 5100 },
    ];
    expect(deriveWorkoutTelemetry(points, []).moving_time_seconds).toBe(50);
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].moving_time_seconds).toBe(50);
  });
});
