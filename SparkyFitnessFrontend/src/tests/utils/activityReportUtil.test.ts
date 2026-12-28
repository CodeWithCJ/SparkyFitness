/**
 * Tests for processChartData in activityReportUtil.ts
 *
 * These tests document both the correct expected behaviour and the known
 * bugs that need to be fixed:
 *
 * Bug 1 – Index misalignment: unknown descriptor keys (directCadence,
 *   directPower) are not handled, so currentDataIndex is not incremented
 *   for them. Any known key that appears AFTER an unknown key in the
 *   descriptor list will be mapped to the wrong metrics-array column,
 *   producing wrong values (e.g. heart rate reading a cadence column).
 *   Fix: use descriptor.metricsIndex directly instead of counting.
 *
 * Bug 2 – sumDistance required: the function returns [] when sumDistance
 *   is absent from the descriptor list, making all charts empty for
 *   activities that don't track distance (cardio, soccer).
 *   Fix: make sumDistance optional; proceed without distance data.
 */

import {
  processChartData,
  processGpsPointsToChartData,
  extractUnsampledHeartRateSamples,
  extractUnsampledHeartRateSummary,
  extractElevationGain,
  getActivityIcon,
  getEventTypeLabel,
  readActivityStats,
  readActivityStatsFromRelational,
  formatDuration,
  formatPace,
  formatSpeed,
  computeElapsedAverageSpeedMps,
} from '@/utils/activityReportUtil';
import {
  computeTimeInZones,
  defaultHeartRateZones,
  type GpsTrackPoint,
} from '@workspace/shared';
import { ActivityDetailsResponse } from '@/types/exercises';
import { ChartDataPoint } from '@/types/reports';

// ── i18next ─────────────────────────────────────────────────────────────────
jest.mock('i18next', () => ({
  t: (key: string) => key,
}));

// ── helpers ──────────────────────────────────────────────────────────────────

/** Identity distance converter (km → km). */
const identityConvert = (value: number, _from: string, _to: string): number =>
  value;

/** Build an ActivityDetailsResponse with the given descriptor keys and sample rows. */
function makeActivityData(
  descriptorKeys: string[],
  metrics: string[][]
): ActivityDetailsResponse {
  return {
    activity: {
      details: {
        metricDescriptors: descriptorKeys.map((key, i) => ({
          metricsIndex: i,
          key,
          unit: { key: 'unit' },
        })),
        activityDetailMetrics: metrics.map((row) => ({ metrics: row })),
      },
    },
  };
}

// ── Timestamp constants ───────────────────────────────────────────────────────
// Use absolute Unix timestamps (> 1_000_000_000_000 ms threshold in the code)
const T0 = 1741534000000; // start
const T1 = T0 + 10000; // +10 s
const T2 = T0 + 20000; // +20 s

// ═══════════════════════════════════════════════════════════════════════════════
// 1. Guard clauses – should always return []
// ═══════════════════════════════════════════════════════════════════════════════

describe('processChartData – guard clauses', () => {
  it('returns [] when metrics array is empty', () => {
    const activityData = makeActivityData(
      ['directTimestamp', 'sumDistance', 'directHeartRate'],
      []
    );
    const result = processChartData(
      [],
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(result).toEqual([]);
  });

  it('returns [] when metricDescriptors is missing', () => {
    const activityData: ActivityDetailsResponse = {
      activity: {
        details: {
          // no metricDescriptors
          activityDetailMetrics: [{ metrics: [String(T0), '0', '120'] }],
        },
      },
    };
    const result = processChartData(
      [{ metrics: [String(T0), '0', '120'] }],
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(result).toEqual([]);
  });

  it('returns [] when directTimestamp descriptor is missing', () => {
    const activityData = makeActivityData(
      ['sumDistance', 'directHeartRate'],
      [['1000', '120']]
    );
    const result = processChartData(
      [{ metrics: ['1000', '120'] }],
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(result).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 2. Happy path – all known descriptors present
// ═══════════════════════════════════════════════════════════════════════════════

describe('processChartData – happy path with sumDistance', () => {
  // Descriptors: directTimestamp(0), sumDistance(1), directHeartRate(2), directSpeed(3)
  // Cumulative distances: 0 m, 500 m, 1000 m
  const descriptors = [
    'directTimestamp',
    'sumDistance',
    'directHeartRate',
    'directSpeed',
  ];
  const rows: string[][] = [
    [String(T0), '0', '120', '3.0'],
    [String(T1), '500', '130', '3.2'],
    [String(T2), '1000', '140', '3.5'],
  ];

  it('returns one data point per sample (or sampled subset)', () => {
    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(result.length).toBeGreaterThan(0);
  });

  it('reads heart rate from the correct column', () => {
    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    // All heart rates must be in the 120–140 range (not distance or speed values)
    result.forEach((point: ChartDataPoint) => {
      if (point.heartRate !== null) {
        expect(point.heartRate).toBeGreaterThanOrEqual(120);
        expect(point.heartRate).toBeLessThanOrEqual(140);
      }
    });
  });

  it('calculates relative distance starting from 0', () => {
    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    const first = result[0];
    expect(first?.distance).toBeCloseTo(0, 3);
  });

  it('last point distance equals total activity distance in km', () => {
    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    const last = result[result.length - 1];
    // 1000 m cumulative - 0 m initial = 1000 m = 1.0 km
    expect(last?.distance).toBeCloseTo(1.0, 2);
  });

  it('converts distance to miles when distanceUnit is miles', () => {
    const toMiles = (value: number) => value * 0.621371;
    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      toMiles,
      'miles'
    );
    const last = result[result.length - 1];
    // 1.0 km → ~0.621 miles
    expect(last?.distance).toBeCloseTo(0.621, 2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 3. Bug 1 – index misalignment with unknown descriptor keys
//
// Real Garmin data for running/soccer includes directCadence and directPower,
// which are not in the hardcoded list. When they appear after a known key the
// current counting logic still produces the right index — but if they appear
// BEFORE a known key the index will be off by the number of unknown keys.
//
// Using metricsIndex from the descriptor object directly fixes this regardless
// of ordering.
// ═══════════════════════════════════════════════════════════════════════════════

describe('processChartData – Bug 1: unknown descriptor keys', () => {
  it('reads correct heart rate when unknown keys appear before directHeartRate', () => {
    // Descriptors: directTimestamp(0), UNKNOWN(1), directHeartRate(2), directSpeed(3)
    // With the counting bug, directHeartRate gets index 1 (wrong → reads unknown data).
    // With the metricsIndex fix, directHeartRate gets index 2 (correct → reads 135).
    const descriptors = [
      'directTimestamp',
      'directUnknownField',
      'directHeartRate',
      'directSpeed',
    ];
    const rows: string[][] = [
      [String(T0), '999', '135', '2.8'],
      [String(T1), '999', '140', '2.9'],
      [String(T2), '999', '138', '3.0'],
    ];

    // We need sumDistance somewhere for the function to not short-circuit.
    // Add it as an extra known column at position 4.
    const descriptorsWithDist = [...descriptors, 'sumDistance'];
    const rowsWithDist = rows.map((r, i) => [...r, String(i * 500)]);

    const activityData = makeActivityData(descriptorsWithDist, rowsWithDist);
    const result = processChartData(
      rowsWithDist.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );

    result.forEach((point: ChartDataPoint) => {
      if (point.heartRate !== null) {
        // Correct: 135–140. Bug would produce 999 (unknown field value).
        expect(point.heartRate).toBeGreaterThanOrEqual(135);
        expect(point.heartRate).toBeLessThanOrEqual(140);
      }
    });
  });

  it('reads correct heart rate when directCadence appears before directHeartRate', () => {
    // Real soccer/running pattern: directTimestamp, directCadence, directHeartRate
    const descriptors = [
      'directTimestamp',
      'directCadence',
      'directHeartRate',
      'sumDistance',
    ];
    const rows: string[][] = [
      [String(T0), '85', '137', '0'],
      [String(T1), '87', '140', '500'],
      [String(T2), '84', '135', '1000'],
    ];

    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );

    result.forEach((point: ChartDataPoint) => {
      if (point.heartRate !== null) {
        // Correct: 135–140. Bug would produce 85–87 (cadence values).
        expect(point.heartRate).toBeGreaterThanOrEqual(135);
        expect(point.heartRate).toBeLessThanOrEqual(140);
      }
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 4. Bug 2 – sumDistance missing should not return []
//
// Activities like cardio and soccer often have no sumDistance in their
// metricDescriptors. The current code returns [] in that case, making
// all charts empty. After the fix, the function should return chart data
// with distance=0 for every point.
// ═══════════════════════════════════════════════════════════════════════════════

describe('processChartData – Bug 2: sumDistance missing', () => {
  it('returns non-empty chart data when sumDistance is absent', () => {
    // Cardio / soccer: only timestamp + heart rate
    const descriptors = ['directTimestamp', 'directHeartRate', 'directSpeed'];
    const rows: string[][] = [
      [String(T0), '120', '0'],
      [String(T1), '130', '0.1'],
      [String(T2), '125', '0.2'],
    ];

    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );

    // After fix: should return data points, not an empty array.
    expect(result.length).toBeGreaterThan(0);
  });

  it('still reads heart rate correctly when sumDistance is absent', () => {
    const descriptors = ['directTimestamp', 'directHeartRate'];
    const rows: string[][] = [
      [String(T0), '137'],
      [String(T1), '140'],
      [String(T2), '135'],
    ];

    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );

    result.forEach((point: ChartDataPoint) => {
      if (point.heartRate !== null) {
        expect(point.heartRate).toBeGreaterThanOrEqual(135);
        expect(point.heartRate).toBeLessThanOrEqual(140);
      }
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 5. Sorting – data points are ordered by timestamp
// ═══════════════════════════════════════════════════════════════════════════════

describe('processChartData – timestamp ordering', () => {
  it('sorts out-of-order samples by timestamp', () => {
    const descriptors = ['directTimestamp', 'sumDistance', 'directHeartRate'];
    // Deliberately out of order: T2, T0, T1
    const rows: string[][] = [
      [String(T2), '1000', '140'],
      [String(T0), '0', '120'],
      [String(T1), '500', '130'],
    ];

    const activityData = makeActivityData(descriptors, rows);
    const result = processChartData(
      rows.map((r) => ({ metrics: r })),
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );

    for (let i = 1; i < result.length; i++) {
      expect(result[i]!.timestamp).toBeGreaterThanOrEqual(
        result[i - 1]!.timestamp
      );
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 6. extractElevationGain – provider field name compatibility
// ═══════════════════════════════════════════════════════════════════════════════

describe('extractElevationGain – provider field name compatibility', () => {
  it('returns 0 for null/undefined', () => {
    expect(extractElevationGain(null)).toBe(0);
    expect(extractElevationGain(undefined)).toBe(0);
  });

  it('returns 0 when no elevation field is present', () => {
    expect(extractElevationGain({ distance: 5000, duration: 1800 })).toBe(0);
  });

  it('reads elevationGain (Garmin Connect API activity list)', () => {
    expect(extractElevationGain({ elevationGain: 150 })).toBe(150);
  });

  it('reads totalAscent (Garmin workout sessions)', () => {
    expect(extractElevationGain({ totalAscent: 200 })).toBe(200);
  });

  it('reads totalElevationGainInMeters (Garmin mobile SDK)', () => {
    expect(extractElevationGain({ totalElevationGainInMeters: 75 })).toBe(75);
  });

  it('reads total_elevation_gain (Strava)', () => {
    expect(extractElevationGain({ total_elevation_gain: 320 })).toBe(320);
  });

  it('prefers elevationGain over totalAscent when both present', () => {
    expect(extractElevationGain({ elevationGain: 150, totalAscent: 999 })).toBe(
      150
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 7. getActivityIcon – activity type to emoji mapping
// ═══════════════════════════════════════════════════════════════════════════════

describe('getActivityIcon – activity type emoji mapping', () => {
  it('returns 🏃 for undefined/null/unknown', () => {
    expect(getActivityIcon(undefined)).toBe('🏃');
    expect(getActivityIcon(null)).toBe('🏃');
    expect(getActivityIcon('unknown_activity_xyz')).toBe('🏃');
  });

  // Garmin typeKey values
  it('returns 🚴 for cycling (Garmin)', () => {
    expect(getActivityIcon('cycling')).toBe('🚴');
    expect(getActivityIcon('indoor_cycling')).toBe('🚴');
    expect(getActivityIcon('mountain_biking')).toBe('🚴');
  });

  it('returns 🏃 for running (Garmin)', () => {
    expect(getActivityIcon('running')).toBe('🏃');
    expect(getActivityIcon('treadmill_running')).toBe('🏃');
    expect(getActivityIcon('trail_running')).toBe('🏃');
  });

  it('returns 🧘 for a stretching exercise', () => {
    expect(getActivityIcon('90/90 Hamstring', 'stretching')).toBe('🧘');
  });

  it('returns ⚽ for soccer (Garmin)', () => {
    expect(getActivityIcon('soccer')).toBe('⚽');
  });

  it('returns 💪 for indoor_cardio (Garmin)', () => {
    expect(getActivityIcon('indoor_cardio')).toBe('💪');
    expect(getActivityIcon('cardio_training')).toBe('💪');
  });

  it('returns 🚶 for walking/hiking (Garmin)', () => {
    expect(getActivityIcon('walking')).toBe('🚶');
    expect(getActivityIcon('hiking')).toBe('🚶');
  });

  // Strava sport_type values (PascalCase)
  it('returns 🚴 for Strava Ride types', () => {
    expect(getActivityIcon('Ride')).toBe('🚴');
    expect(getActivityIcon('VirtualRide')).toBe('🚴');
  });

  it('returns 🏃 for Strava Run types', () => {
    expect(getActivityIcon('Run')).toBe('🏃');
    expect(getActivityIcon('VirtualRun')).toBe('🏃');
  });

  it('returns 🏊 for swimming (Garmin + Strava)', () => {
    expect(getActivityIcon('lap_swimming')).toBe('🏊');
    expect(getActivityIcon('Swim')).toBe('🏊');
  });

  it('detects sports keywords from activityName when typeKey is generic or unknown', () => {
    expect(getActivityIcon('other', 'Swimming Open Water Aigina Other')).toBe(
      '🏊'
    );
    expect(getActivityIcon('custom', 'Morning Run around Central Park')).toBe(
      '🏃'
    );
    expect(getActivityIcon(null, 'Evening Bike Ride')).toBe('🚴');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 8. getEventTypeLabel – filter out uncategorized event types
// ═══════════════════════════════════════════════════════════════════════════════

describe('getEventTypeLabel – hide uncategorized events', () => {
  it('returns null for null/undefined', () => {
    expect(getEventTypeLabel(null)).toBeNull();
    expect(getEventTypeLabel(undefined)).toBeNull();
  });

  it('returns null for "uncategorized" string', () => {
    expect(getEventTypeLabel('uncategorized')).toBeNull();
    expect(getEventTypeLabel('Uncategorized')).toBeNull();
    expect(getEventTypeLabel('UNCATEGORIZED')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(getEventTypeLabel('')).toBeNull();
  });

  it('returns null for object with typeKey "uncategorized"', () => {
    expect(getEventTypeLabel({ typeKey: 'uncategorized' })).toBeNull();
  });

  it('returns null for object with missing typeKey', () => {
    expect(getEventTypeLabel({ typeKey: '' })).toBeNull();
  });

  it('returns the label for a valid string event type', () => {
    expect(getEventTypeLabel('race')).toBe('race');
    expect(getEventTypeLabel('training')).toBe('training');
  });

  it('returns typeKey for a valid object event type', () => {
    expect(getEventTypeLabel({ typeKey: 'race' })).toBe('race');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9. readActivityStats – waterEstimated extraction
// ═══════════════════════════════════════════════════════════════════════════════

describe('readActivityStats – waterEstimated', () => {
  it('extracts waterEstimated from Garmin activity data', () => {
    const activityData = {
      activity: {
        activity: {
          waterEstimated: 4358,
          distance: 7.16,
          duration: 285,
          calories: 2001,
          averageHR: 134,
          activityName: 'Hiking',
          activityType: { typeKey: 'hiking' },
        },
      },
    } as unknown as ActivityDetailsResponse;

    const stats = readActivityStats(activityData);
    expect(stats.waterEstimated).toBe(4358);
  });

  it('returns null when waterEstimated is absent', () => {
    const activityData = {
      activity: {
        activity: {
          distance: 5.0,
          duration: 30,
          calories: 300,
        },
      },
    } as unknown as ActivityDetailsResponse;

    const stats = readActivityStats(activityData);
    expect(stats.waterEstimated).toBeNull();
  });

  it('returns null when waterEstimated is 0', () => {
    const activityData = {
      activity: {
        activity: {
          waterEstimated: 0,
          distance: 2.0,
        },
      },
    } as unknown as ActivityDetailsResponse;

    const stats = readActivityStats(activityData);
    expect(stats.waterEstimated).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 9b. readActivityStatsFromRelational – NULL columns must stay null, not 0
//
// `Number(null)` and `Number('')` both evaluate to 0, which is finite. A bare
// Number.isFinite check on that cast can't distinguish "the device reported
// 0" from "no data was ever collected", so a NULL weather_temp_celsius or
// min/max_elevation_meters column was rendering as a fabricated 0°C / 0m.
// ═══════════════════════════════════════════════════════════════════════════════

describe('readActivityStatsFromRelational – NULL vs. 0 for nullable numeric columns', () => {
  it('keeps weatherTempCelsius null when the column is null (not fabricated 0)', () => {
    const entry = {
      distance: 1.03,
      duration_minutes: 23.8,
      weather_temp_celsius: null,
      min_elevation_meters: null,
      max_elevation_meters: null,
    };

    const stats = readActivityStatsFromRelational(entry);
    expect(stats.weatherTempCelsius).toBeNull();
    expect(stats.minElevation).toBeNull();
    expect(stats.maxElevation).toBeNull();
  });

  it('keeps a genuine 0°C or sea-level 0m reading intact', () => {
    const entry = {
      distance: 1.03,
      duration_minutes: 23.8,
      weather_temp_celsius: 0,
      min_elevation_meters: 0,
      max_elevation_meters: 0,
    };

    const stats = readActivityStatsFromRelational(entry);
    expect(stats.weatherTempCelsius).toBe(0);
    expect(stats.minElevation).toBe(0);
    expect(stats.maxElevation).toBe(0);
  });

  it('treats an empty-string numeric column (as Postgres NUMERIC can arrive) as null', () => {
    const entry = {
      distance: 1.03,
      duration_minutes: 23.8,
      weather_temp_celsius: '',
      min_elevation_meters: '',
      max_elevation_meters: '',
    };

    const stats = readActivityStatsFromRelational(entry);
    expect(stats.weatherTempCelsius).toBeNull();
    expect(stats.minElevation).toBeNull();
    expect(stats.maxElevation).toBeNull();
  });

  it('derives Avg Pace from distance and elapsed time, not the mean sample speed', () => {
    // Real values from a synced Apple Health walk: mean-of-samples gave
    // 17:00 min/km while distance/elapsed is 23:08, and only the latter can
    // be reconciled with the distance and duration shown beside it.
    const entry = {
      distance: 1.03,
      duration_minutes: 23.827,
      elapsed_time_seconds: 1430,
      avg_speed_mps: 0.98,
    };

    const stats = readActivityStatsFromRelational(entry);
    // 1430s / 60 / 1.03km = 23.14 min/km
    expect(stats.pace).toBeCloseTo(23.14, 1);
  });

  it('falls back to duration_minutes when elapsed time is absent', () => {
    const entry = {
      distance: 2,
      duration_minutes: 30,
      avg_speed_mps: 0.98,
    };

    const stats = readActivityStatsFromRelational(entry);
    expect(stats.pace).toBeCloseTo(15, 5);
  });

  it('falls back to avg_speed_mps when there is no distance (indoor entries)', () => {
    const entry = {
      duration_minutes: 30,
      avg_speed_mps: 2,
    };

    const stats = readActivityStatsFromRelational(entry);
    // 1000 / (2 * 60) = 8.333 min/km
    expect(stats.pace).toBeCloseTo(8.333, 2);
  });

  it('returns null pace when neither distance nor speed is available', () => {
    const stats = readActivityStatsFromRelational({ duration_minutes: 30 });
    expect(stats.pace).toBeNull();
  });

  it('preserves a real negative elevation (below sea level)', () => {
    const entry = {
      distance: 1.03,
      duration_minutes: 23.8,
      min_elevation_meters: -5.5,
      max_elevation_meters: 3.2,
    };

    const stats = readActivityStatsFromRelational(entry);
    expect(stats.minElevation).toBe(-5.5);
    expect(stats.maxElevation).toBe(3.2);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 10. formatDuration & formatPace – issue #1907 unit and pace formatting
// ═══════════════════════════════════════════════════════════════════════════════

describe('formatDuration', () => {
  it('formats duration under 1 hour without unit by default', () => {
    expect(formatDuration(2247)).toBe('37:27');
  });

  it('formats duration under 1 hour with m:s unit', () => {
    expect(formatDuration(2247, true)).toBe('37:27 m:s');
  });

  it('formats duration over 1 hour with h:m:s unit when requested', () => {
    expect(formatDuration(3685, true)).toBe('1:01:25 h:m:s');
  });
});

describe('formatPace', () => {
  it('returns null for null, undefined, 0 or negative pace', () => {
    expect(formatPace(null)).toBeNull();
    expect(formatPace(undefined)).toBeNull();
    expect(formatPace(0)).toBeNull();
    expect(formatPace(-5)).toBeNull();
  });

  it('formats decimal min/km into M:SS min/km (issue #1907 example: 6.88 -> 6:53 min/km)', () => {
    expect(formatPace(6.88, 'km')).toBe('6:53 min/km');
  });

  it('formats decimal min/mi into M:SS min/mi when miles is specified', () => {
    expect(formatPace(5.5, 'miles')).toBe('5:30 min/mi');
  });

  it('handles rounding when seconds round to 60', () => {
    expect(formatPace(5.999, 'km')).toBe('6:00 min/km');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 11. processGpsPointsToChartData – GPS-hop speed & cumulative distance fallback
// ═══════════════════════════════════════════════════════════════════════════════

describe('processGpsPointsToChartData', () => {
  const latAtMetersNorth = (meters: number) => 51.5 + meters / 111_194.9;
  const isoAtSec = (sec: number) =>
    new Date(Date.UTC(2026, 9, 6, 7, 0, sec)).toISOString();

  it('derives cumulative distance, speed, and pace from coordinate-only GPS points', () => {
    // 5 m/s northbound (18 km/h cycling) over 60 s with no device speed or dist
    const points: GpsTrackPoint[] = [0, 15, 30, 45, 60].map((sec) => ({
      t: isoAtSec(sec),
      lat: latAtMetersNorth(sec * 5),
      lon: -0.12,
    }));

    const result = processGpsPointsToChartData(points, identityConvert, 'km');
    expect(result).toHaveLength(5);
    expect(result[0]?.distance).toBeCloseTo(0, 3);
    expect(result[4]?.distance).toBeCloseTo(0.3, 2); // 300 m = 0.3 km

    // Points >= 30 s get 30 s-smoothed speed (~5.0 m/s) and pace (~3.33 min/km)
    expect(result[2]?.speed).toBeCloseTo(5.0, 1);
    expect(result[3]?.speed).toBeCloseTo(5.0, 1);
    expect(result[4]?.speed).toBeCloseTo(5.0, 1);
    expect(result[4]?.pace).toBeCloseTo(1000 / (5 * 60), 1);
  });

  it('converts derived GPS distance to miles when distanceUnit is miles', () => {
    const toMiles = (value: number) => value * 0.621371;
    const points: GpsTrackPoint[] = [0, 30, 60].map((sec) => ({
      t: isoAtSec(sec),
      lat: latAtMetersNorth(sec * 5),
      lon: -0.12,
    }));

    const result = processGpsPointsToChartData(points, toMiles, 'miles');
    expect(result[2]?.distance).toBeCloseTo(0.3 * 0.621371, 2);
  });

  it('preserves device-reported speed and distance verbatim (including 0 m/s stops)', () => {
    const points: GpsTrackPoint[] = [
      {
        t: isoAtSec(0),
        lat: latAtMetersNorth(0),
        lon: -0.12,
        dist: 100,
        speed: 4.25,
      },
      {
        t: isoAtSec(30),
        lat: latAtMetersNorth(150),
        lon: -0.12,
        dist: 260,
        speed: 0,
      },
      {
        t: isoAtSec(60),
        lat: latAtMetersNorth(300),
        lon: -0.12,
        dist: 410,
        speed: 6.5,
      },
    ];

    const result = processGpsPointsToChartData(points, identityConvert, 'km');
    expect(result.map((p) => p.speed)).toEqual([4.25, 0, 6.5]);
    expect(result.map((p) => p.distance)).toEqual([0, 0.16, 0.31]);
  });

  it('anchors on earliest device distance when leading points omit dist', () => {
    const points: GpsTrackPoint[] = [
      { t: isoAtSec(0), lat: latAtMetersNorth(0), lon: -0.12 },
      { t: isoAtSec(30), lat: latAtMetersNorth(150), lon: -0.12, dist: 500 },
      { t: isoAtSec(60), lat: latAtMetersNorth(300), lon: -0.12, dist: 650 },
    ];

    const result = processGpsPointsToChartData(points, identityConvert, 'km');
    expect(result[0]?.distance).toBeCloseTo(0, 3);
    expect(result[1]?.distance).toBeCloseTo(0, 3);
    expect(result[2]?.distance).toBeCloseTo(0.15, 3);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 12. formatSpeed & avgSpeedMps extraction
// ═══════════════════════════════════════════════════════════════════════════════

describe('formatSpeed', () => {
  it('returns null for null, undefined, 0, negative, or non-finite values', () => {
    expect(formatSpeed(null)).toBeNull();
    expect(formatSpeed(undefined)).toBeNull();
    expect(formatSpeed(0)).toBeNull();
    expect(formatSpeed(-3)).toBeNull();
    expect(formatSpeed(Number.NaN)).toBeNull();
  });

  it('formats m/s into km/h and mph to one decimal place', () => {
    expect(formatSpeed(5, 'km')).toBe('18.0 km/h');
    expect(formatSpeed(5, 'miles')).toBe('11.2 mph');
  });

  it('exposes avgSpeedMps from readActivityStatsFromRelational', () => {
    const stats = readActivityStatsFromRelational({
      duration_minutes: 30,
      avg_speed_mps: 6.25,
    });
    expect(stats.avgSpeedMps).toBe(6.25);
  });
});

describe('computeElapsedAverageSpeedMps', () => {
  const makePoint = (
    sec: number,
    speed: number,
    distance = 0
  ): ChartDataPoint => ({
    timestamp: Date.UTC(2026, 9, 6, 7, 0, sec),
    activityDuration: sec / 60,
    distance,
    speed,
    pace: speed > 0 ? 1000 / (speed * 60) : 0,
    heartRate: null,
    runCadence: 0,
    elevation: null,
  });

  it('prefers distance divided by elapsed duration (including chart span when duration is null)', () => {
    const chartData = [
      makePoint(0, 5, 0),
      makePoint(30, 0, 0.15),
      makePoint(60, 0, 0.15),
    ];
    // 0.15 km over 60 s = 2.5 m/s (9.0 km/h), not 5.0 m/s (18.0 km/h)
    expect(computeElapsedAverageSpeedMps(chartData, 0.15, null)).toBeCloseTo(
      2.5,
      5
    );
  });

  it('includes zero-speed stopped intervals with elapsed-time weighting when distance is absent', () => {
    // 30 s moving at 5 m/s + 30 s stopped at 0 m/s -> 2.5 m/s (9.0 km/h)
    const chartData = [
      makePoint(0, 5),
      makePoint(15, 5),
      makePoint(30, 0),
      makePoint(60, 0),
    ];
    const avg = computeElapsedAverageSpeedMps(chartData, null, null);
    expect(avg).toBeCloseTo(2.5, 5);
    expect(formatSpeed(avg, 'km')).toBe('9.0 km/h');
  });

  it('returns null when all speed samples are 0 and distance is absent', () => {
    const chartData = [makePoint(0, 0), makePoint(30, 0), makePoint(60, 0)];
    expect(computeElapsedAverageSpeedMps(chartData, null, null)).toBeNull();
  });
});

describe('extractUnsampledHeartRateSummary, extractUnsampledHeartRateSamples & legacy Strava elapsed_time', () => {
  it('captures an index-1 peak across >100 provider samples even when processChartData downsamples it away', () => {
    const rows: string[][] = [];
    for (let i = 0; i < 120; i++) {
      const hr = i === 1 ? 180 : i === 3 ? 98 : 120;
      rows.push([String(T0 + i * 1000), String(hr)]);
    }
    const activityData = makeActivityData(
      ['directTimestamp', 'directHeartRate'],
      rows
    );
    const metrics = rows.map((r) => ({ metrics: r }));

    // Downsampled chart drops index 1 and 3 (samplingRate = floor(120 / 50) = 2)
    const sampled = processChartData(
      metrics,
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(sampled.some((p) => p.heartRate === 180)).toBe(false);

    const summary = extractUnsampledHeartRateSummary(metrics, activityData);
    expect(summary).toEqual({ min: 98, avg: 120, max: 180 });
  });

  it('extracts all 7,201 1-second samples for a 2-hour provider workout so computeTimeInZones totals 7,200 s instead of 3,000 s while chart stays ~50 points', () => {
    const rows: string[][] = Array.from({ length: 7201 }, (_, i) => [
      String(T0 + i * 1000),
      '140',
    ]);
    const activityData = makeActivityData(
      ['directTimestamp', 'directHeartRate'],
      rows
    );
    const metrics = rows.map((r) => ({ metrics: r }));
    const floors = defaultHeartRateZones().floors;

    // Chart data remains downsampled to ~50 points (51 points = 50 intervals of 144 s,
    // which would be capped at 60 s each -> 3,000 s if fed into computeTimeInZones).
    const sampledChart = processChartData(
      metrics,
      activityData,
      'SILENT',
      identityConvert,
      'km'
    );
    expect(sampledChart).toHaveLength(51);
    const downsampledZones = computeTimeInZones(
      sampledChart.map((p) => ({
        t: new Date(p.timestamp).toISOString(),
        bpm: p.heartRate ?? 0,
      })),
      floors
    );
    expect(
      downsampledZones.reduce((sum, z) => sum + z.seconds_in_zone, 0)
    ).toBe(3000);

    // Unsampled provider HR samples preserve every 1-second interval -> 7,200 s.
    const unsampledSamples = extractUnsampledHeartRateSamples(
      metrics,
      activityData
    );
    expect(unsampledSamples).toHaveLength(7201);
    const zones = computeTimeInZones(unsampledSamples, floors);
    expect(zones).toEqual([
      {
        zone_index: 3,
        zone_lower_bpm: 133,
        zone_upper_bpm: 151,
        seconds_in_zone: 7200,
      },
    ]);
  });

  it('extractUnsampledHeartRateSamples respects metricsIndex, filters invalid rows, and sorts by timestamp', () => {
    const descriptors = [
      'directTimestamp',
      'directCadence',
      'directHeartRate',
      'sumDistance',
    ];
    const rows: string[][] = [
      [String(T2), '85', '150', '1000'],
      [String(T0), '80', '135', '0'],
      ['not-a-timestamp', '82', '140', '200'],
      [String(T1), '83', '0', '500'],
      [String(T1 + 1000), '84', '145', 'not-a-distance'],
      [String(T1), '84', '142', '500'],
    ];
    const activityData = makeActivityData(descriptors, rows);
    const metrics = rows.map((r) => ({ metrics: r }));

    expect(extractUnsampledHeartRateSamples(metrics, activityData)).toEqual([
      { t: new Date(T0).toISOString(), bpm: 135 },
      { t: new Date(T1).toISOString(), bpm: 142 },
      { t: new Date(T2).toISOString(), bpm: 150 },
    ]);
  });

  it('extractUnsampledHeartRateSamples returns [] when metrics or required descriptors are missing', () => {
    expect(extractUnsampledHeartRateSamples([], undefined)).toEqual([]);
    const missingHr = makeActivityData(
      ['directTimestamp', 'sumDistance'],
      [[String(T0), '0']]
    );
    expect(
      extractUnsampledHeartRateSamples(
        missingHr.activity?.details?.activityDetailMetrics,
        missingHr
      )
    ).toEqual([]);
  });

  it('preserves Strava elapsed_time in readActivityStats so elapsed speed uses elapsed_time over moving_time', () => {
    const activityData = {
      activity: {
        activity: {
          sport_type: 'Ride',
          distance: 10000,
          moving_time: 1800,
          elapsed_time: 3600,
        },
      },
    } as unknown as ActivityDetailsResponse;

    const stats = readActivityStats(activityData);
    expect(stats.distance).toBe(10);
    expect(stats.duration).toBe(30);
    expect(stats.elapsedTimeSeconds).toBe(3600);
    expect(
      formatSpeed(
        computeElapsedAverageSpeedMps(
          [],
          stats.distance,
          stats.elapsedTimeSeconds ?? (stats.duration ?? 0) * 60
        ),
        'km'
      )
    ).toBe('10.0 km/h');
  });
});
