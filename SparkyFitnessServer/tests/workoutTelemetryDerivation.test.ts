import { describe, expect, it } from 'vitest';
import {
  deriveLaps,
  deriveWorkoutTelemetry,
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
    const points: TelemetryGpsPoint[] = [
      { t: at(0), lat: 0, lon: 0 },
      { t: at(30), lat: 0.001, lon: 0 },
    ];
    const laps = deriveLaps([LAPS[0]], points, []);
    expect(laps[0].distance_meters).toBeGreaterThan(100);
    expect(laps[0].distance_meters).toBeLessThan(120);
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
