import { describe, expect, it } from 'vitest';
import {
  effortSamplesFromGpsTrack,
  keepTrackPoints,
  pointsWithCoordinates,
} from '@workspace/shared';
import {
  calibrateIndoorTelemetry,
  extractGarminGpsPoints,
  extractGarminLaps,
  type ExtractedGpsPoint,
  type ExtractedLap,
} from '../services/garmin/garminTelemetryExtractors.js';

// A treadmill run as Garmin Connect sends it: no coordinates, but power,
// distance and running dynamics on every row.
const treadmillPayload = {
  details: {
    metricDescriptors: [
      { key: 'directPower', metricsIndex: 0 },
      { key: 'directHeartRate', metricsIndex: 1 },
      { key: 'directTimestamp', metricsIndex: 2 },
      { key: 'directSpeed', metricsIndex: 3 },
      { key: 'directDoubleCadence', metricsIndex: 4 },
      { key: 'sumDistance', metricsIndex: 5 },
      { key: 'directGroundContactTime', metricsIndex: 6 },
      { key: 'directVerticalOscillation', metricsIndex: 7 },
      { key: 'directStrideLength', metricsIndex: 8 },
    ],
    activityDetailMetrics: [
      { metrics: [0, 73, 1796814551000, 0, 0, 0, null, null, null] },
      { metrics: [370, 132, 1796815704000, 2.5, 158, 1000, 291, 8.73, 96.4] },
      { metrics: [360, 140, 1796816704000, 2.5, 160, 2000, 288, 8.5, 97] },
    ],
  },
};

describe('Garmin indoor telemetry', () => {
  it('reads power, distance and running dynamics from detail metrics', () => {
    const points = extractGarminGpsPoints(treadmillPayload);
    expect(points).toHaveLength(3);
    expect(points[1]).toMatchObject({
      latitude: 0,
      longitude: 0,
      power_watts: 370,
      distance_meters: 1000,
      ground_contact_time_ms: 291,
      stride_length_cm: 96.4,
      heart_rate_bpm: 132,
    });
    // Garmin Connect reports vertical oscillation in centimetres.
    expect(points[1].vertical_oscillation_mm).toBeCloseTo(87.3);
  });

  it('reads steps a minute, not one foot, when Garmin sends both', () => {
    // Garmin lists directRunCadence (one foot) before directDoubleCadence.
    const [point] = extractGarminGpsPoints({
      details: {
        metricDescriptors: [
          { key: 'directTimestamp', metricsIndex: 0 },
          { key: 'directRunCadence', metricsIndex: 1 },
          { key: 'directDoubleCadence', metricsIndex: 2 },
        ],
        activityDetailMetrics: [{ metrics: [1796815704000, 79, 158] }],
      },
    });
    expect(point.cadence).toBe(158);
  });

  it('keeps an indoor track without coordinates', () => {
    const kept = keepTrackPoints([
      { t: '2026-12-09T10:00:00Z', lat: 0, lon: 0, hr: 120, dist: 0 },
      { t: '2026-12-09T10:00:01Z', lat: 0, lon: 0, hr: 121, dist: 3 },
      { t: '2026-12-09T10:00:02Z', lat: 0, lon: 0 },
    ]);
    expect(kept).toEqual([
      { t: '2026-12-09T10:00:00Z', hr: 120, dist: 0 },
      { t: '2026-12-09T10:00:01Z', hr: 121, dist: 3 },
    ]);
    expect(pointsWithCoordinates(kept)).toEqual([]);
  });

  it('drops coordinate-less points from a track that has a route', () => {
    const kept = keepTrackPoints([
      { t: 'a', lat: 40, lon: -74, hr: 120 },
      { t: 'b', lat: 0, lon: 0, hr: 121 },
      { t: 'c', lat: 40.001, lon: -74, hr: 122 },
    ]);
    expect(kept.map((p) => p.t)).toEqual(['a', 'c']);
  });

  it('measures splits on an indoor track from the device distance', () => {
    const samples = effortSamplesFromGpsTrack([
      { t: '2026-12-09T10:00:00Z', dist: 0 },
      { t: '2026-12-09T10:05:00Z', dist: 1000 },
    ]);
    const last = samples.at(-1);
    expect(last?.meters).toBe(1000);
    expect((last?.seconds ?? 0) - (samples[0]?.seconds ?? 0)).toBe(300);
  });

  it('measures nothing on an indoor track without device distance', () => {
    expect(
      effortSamplesFromGpsTrack([
        { t: '2026-12-09T10:00:00Z' },
        { t: '2026-12-09T10:05:00Z' },
      ])
    ).toEqual([]);
  });
});

const lapAt = (distance: number, speed: number): ExtractedLap =>
  extractGarminLaps({
    laps: [
      {
        lapIndex: 1,
        startTimeGMT: '2026-12-09T10:00:00Z',
        duration: distance / speed,
        distance,
        averageSpeed: speed,
        maxSpeed: speed,
      },
    ],
  })[0];

describe('calibrateIndoorTelemetry', () => {
  // The run behind this: the watch measured 4625.4 m, calibrated to 4506 m.
  const laps = [lapAt(1609.34, 2.369), lapAt(3016.06, 2.4)];
  const points = extractGarminGpsPoints(treadmillPayload).map((p, i) =>
    i === 2 ? { ...p, distance_meters: 4625.4 } : p
  );

  it('scales laps and per-second readings to the calibrated total', () => {
    const result = calibrateIndoorTelemetry(laps, points, 4506);
    const factor = 4506 / 4625.4;
    expect(result.factor).toBeCloseTo(factor);
    expect(result.laps[0].distance_meters).toBeCloseTo(1609.34 * factor);
    expect(result.laps[0].avg_speed_mps).toBeCloseTo(2.369 * factor);
    expect(result.laps[0].duration_seconds).toBe(laps[0].duration_seconds);
    expect(
      result.laps.reduce((sum, lap) => sum + (lap.distance_meters ?? 0), 0)
    ).toBeCloseTo(4506);
    expect(result.points[2].distance_meters).toBeCloseTo(4506);
    expect(result.points[1].speed_mps).toBeCloseTo(2.5 * factor);
    expect(result.points[1].stride_length_cm).toBeCloseTo(96.4 * factor);
    expect(result.points[1].heart_rate_bpm).toBe(132);
  });

  it('falls back to the lap sum without per-second distance', () => {
    const bare = points.map((p) => ({ ...p, distance_meters: null }));
    const result = calibrateIndoorTelemetry(laps, bare, 4506);
    expect(result.factor).toBeCloseTo(4506 / 4625.4);
  });

  it('does not scale laps from a total that is missing a lap distance', () => {
    const partial = [
      lapAt(1000, 2.5),
      { ...lapAt(1000, 2.5), distance_meters: null },
    ];
    const result = calibrateIndoorTelemetry(partial, points, 4506);
    expect(result.laps[0].distance_meters).toBe(1000);
    expect(result.laps[0].avg_speed_mps).toBe(2.5);
  });

  it('leaves laps alone when the activity has no readings at all', () => {
    const result = calibrateIndoorTelemetry(laps, [], 4506);
    expect(result.factor).toBe(1);
    expect(result.laps).toBe(laps);
  });

  it.each([
    ['0.5% up', 1005],
    ['0.5% down', 995],
    ['30% up', 1300],
    ['30% down', 700],
  ])('scales at the inclusive boundary of %s', (_label, total) => {
    const flat = points.map((p, i) => ({
      ...p,
      distance_meters: i === 2 ? 1000 : null,
    }));
    expect(calibrateIndoorTelemetry(laps, flat, total).factor).not.toBe(1);
  });

  it('leaves an outdoor track as recorded', () => {
    const outdoor: ExtractedGpsPoint[] = points.map((p) => ({
      ...p,
      latitude: 40,
      longitude: -74,
    }));
    const result = calibrateIndoorTelemetry(laps, outdoor, 4506);
    expect(result.factor).toBe(1);
    expect(result.laps).toBe(laps);
  });

  it.each([
    ['totals that already agree', 4620],
    ['a total too far off to be a calibration', 2000],
    ['no total', null],
  ])('leaves %s alone', (_label, total) => {
    expect(calibrateIndoorTelemetry(laps, points, total).factor).toBe(1);
  });
});
