import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MAX_WORKOUT_TRACK_POINTS } from '@workspace/shared';
import * as genericHealthRepo from '../models/genericHealthRepository.js';
import * as workoutTelemetryRepo from '../models/workoutTelemetryRepository.js';
import { getClient } from '../db/poolManager.js';

vi.mock('../db/poolManager.js', () => ({
  getClient: vi.fn(),
}));

describe('Generic Health & Workout Telemetry Repositories', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery, release: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
  });

  it('upsertHealthMetricSamples should query health_metric_samples', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'hms-1',
          user_id: 'user-1',
          metric: 'heart_rate',
          entry_date: '2026-07-29',
          source_provider: 'garmin',
          device_name: 'Forerunner 965',
          samples: [{ t: '2026-07-29T08:00:00.000Z', bpm: 72 }],
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });

    const result = await genericHealthRepo.upsertHealthMetricSamples(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        metric: 'heart_rate',
        entry_date: '2026-07-29',
        source_provider: 'garmin',
        samples: [{ t: '2026-07-29T08:00:00.000Z', bpm: 72 }],
      }
    );

    expect(result.metric).toBe('heart_rate');
    expect(result.samples).toHaveLength(1);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('getHealthMetricSamples should query health_metric_samples by metric and date range', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'hms-1',
          user_id: 'user-1',
          metric: 'spo2',
          entry_date: '2026-07-29',
          source_provider: 'garmin',
          device_name: null,
          samples: [{ t: '2026-07-29T12:00:00.000Z', percentage: 97 }],
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });

    const results = await genericHealthRepo.getHealthMetricSamples(
      'user-1',
      'user-1',
      'spo2',
      '2026-07-29',
      '2026-07-29'
    );

    expect(results).toHaveLength(1);
    expect(results[0].metric).toBe('spo2');
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringContaining('WHERE user_id = $1 AND metric = $2'),
      ['user-1', 'spo2', '2026-07-29', '2026-07-29']
    );
  });

  it('upsertDailyHealthMetrics should query daily_health_metrics', async () => {
    const totalCaloriesCapturedAt = new Date('2026-07-29T12:00:00Z');
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'daily-1',
          user_id: 'user-1',
          entry_date: '2026-07-29',
          source_provider: 'garmin',
          total_steps: 10500,
          body_battery_highest: 95,
        },
      ],
    });

    const result = await genericHealthRepo.upsertDailyHealthMetrics(
      'user-1',
      'user-1',
      {
        user_id: 'user-1',
        entry_date: '2026-07-29',
        source_provider: 'garmin',
        total_steps: 10500,
        body_battery_highest: 95,
        total_calories: 2400,
        total_calories_captured_at: totalCaloriesCapturedAt,
      }
    );

    expect(result.total_steps).toBe(10500);
    expect(result.body_battery_highest).toBe(95);
    expect(mockQuery).toHaveBeenCalledWith(
      expect.stringMatching(
        /total_calories_captured_at[\s\S]*EXCLUDED\.total_calories_captured_at > daily_health_metrics\.total_calories_captured_at/
      ),
      expect.arrayContaining([totalCaloriesCapturedAt])
    );
    expect(mockQuery.mock.calls[0]?.[1]).toHaveLength(47);
    expect(mockQuery.mock.calls[0]?.[1]?.[12]).toEqual(totalCaloriesCapturedAt);
  });

  it('keeps a newer total-calorie sample when a delayed older sample is upserted', async () => {
    const newerCapturedAt = new Date('2026-07-29T18:00:00Z');
    const olderCapturedAt = new Date('2026-07-29T12:00:00Z');
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'daily-1',
            total_calories: 2200,
            total_calories_captured_at: newerCapturedAt,
          },
        ],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'daily-1',
            total_calories: 2200,
            total_calories_captured_at: newerCapturedAt,
          },
        ],
      });

    const baseMetric = {
      user_id: 'user-1',
      entry_date: '2026-07-29',
      source_provider: 'health_connect',
    } as const;

    await genericHealthRepo.upsertDailyHealthMetrics('user-1', 'user-1', {
      ...baseMetric,
      total_calories: 2200,
      total_calories_captured_at: newerCapturedAt,
    });
    const delayedResult = await genericHealthRepo.upsertDailyHealthMetrics(
      'user-1',
      'user-1',
      {
        ...baseMetric,
        total_calories: 1400,
        total_calories_captured_at: olderCapturedAt,
      }
    );

    const delayedUpsertSql = String(mockQuery.mock.calls[1]?.[0]);
    expect(delayedUpsertSql).toMatch(
      /total_calories = CASE[\s\S]*EXCLUDED\.total_calories IS NOT NULL[\s\S]*daily_health_metrics\.total_calories_captured_at IS NULL[\s\S]*EXCLUDED\.total_calories_captured_at > daily_health_metrics\.total_calories_captured_at[\s\S]*THEN EXCLUDED\.total_calories[\s\S]*ELSE daily_health_metrics\.total_calories[\s\S]*END/
    );
    expect(delayedUpsertSql).toMatch(
      /total_calories_captured_at = CASE[\s\S]*THEN EXCLUDED\.total_calories_captured_at[\s\S]*ELSE daily_health_metrics\.total_calories_captured_at[\s\S]*END/
    );
    expect(delayedResult.total_calories).toBe(2200);
    expect(delayedResult.total_calories_captured_at).toEqual(newerCapturedAt);
    expect(mockQuery.mock.calls[1]?.[1]?.[11]).toBe(1400);
    expect(mockQuery.mock.calls[1]?.[1]?.[12]).toEqual(olderCapturedAt);
  });

  it('keeps the resting part with the total it arrived with', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'daily-1' }] });

    await genericHealthRepo.upsertDailyHealthMetrics('user-1', 'user-1', {
      user_id: 'user-1',
      entry_date: '2026-07-29',
      source_provider: 'garmin',
      active_calories: 400,
      bmr_calories: 800,
      total_calories: 1200,
      total_calories_resting: 800,
      total_calories_captured_at: new Date('2026-07-29T12:00:00Z'),
    });

    const sql = String(mockQuery.mock.calls[0]?.[0]);
    expect(sql).toMatch(
      /total_calories_resting = CASE\s+WHEN EXCLUDED\.total_calories IS NOT NULL\s+AND \(\s+daily_health_metrics\.total_calories_captured_at IS NULL\s+OR EXCLUDED\.total_calories_captured_at > daily_health_metrics\.total_calories_captured_at\s+\)\s+THEN EXCLUDED\.total_calories_resting\s+ELSE daily_health_metrics\.total_calories_resting\s+END/
    );
    // The day's own measurements merge as before.
    expect(sql).toMatch(
      /bmr_calories = COALESCE\(EXCLUDED\.bmr_calories, daily_health_metrics\.bmr_calories\),/
    );
    expect(sql).toMatch(
      /active_calories = COALESCE\(EXCLUDED\.active_calories, daily_health_metrics\.active_calories\),/
    );
    expect(mockQuery.mock.calls[0]?.[1]?.[46]).toBe(800);
  });

  it('stores no resting part without a total', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'daily-1' }] });

    await genericHealthRepo.upsertDailyHealthMetrics('user-1', 'user-1', {
      user_id: 'user-1',
      entry_date: '2026-07-29',
      source_provider: 'garmin',
      bmr_calories: 800,
      total_calories_resting: 800,
    });

    expect(mockQuery.mock.calls[0]?.[1]?.[10]).toBe(800);
    expect(mockQuery.mock.calls[0]?.[1]?.[46]).toBeNull();
  });

  it('gets one device total per day from every source', async () => {
    const capturedAt = new Date('2026-07-29T12:00:00Z');
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          entry_date: '2026-07-29',
          source_provider: 'garmin',
          total_calories: 2550,
          captured_at: capturedAt,
        },
        {
          entry_date: '2026-07-29',
          source_provider: 'health_connect',
          total_calories: 2400,
          captured_at: capturedAt,
        },
        {
          entry_date: '2026-07-30',
          source_provider: 'garmin',
          total_calories: 2300,
          captured_at: capturedAt,
        },
      ],
    });

    const rows = await genericHealthRepo.getDeviceTotalCaloriesByDateRange(
      'user-1',
      'actor-1',
      '2026-07-29',
      '2026-07-30'
    );

    expect(rows).toEqual([
      {
        entry_date: '2026-07-29',
        source_provider: 'health_connect',
        total_calories: 2400,
        captured_at: capturedAt,
      },
      {
        entry_date: '2026-07-30',
        source_provider: 'garmin',
        total_calories: 2300,
        captured_at: capturedAt,
      },
    ]);
    const sql = mockQuery.mock.calls[0]?.[0] as string;
    expect(sql).toMatch(
      /COALESCE\(total_calories_captured_at, updated_at, created_at\) AS captured_at/
    );
    // The total's own resting part, for Device Projection.
    expect(sql).toMatch(/total_calories_resting::float8 AS resting_calories/);
    expect(sql).not.toMatch(/bmr_calories|active_calories/);
    expect(sql).not.toMatch(/source_provider =/);
    expect(mockQuery.mock.calls[0]?.[1]).toEqual([
      'user-1',
      '2026-07-29',
      '2026-07-30',
    ]);
  });

  it('getDailyHealthMetrics selects daily health metrics with episodic metric carry-forward subqueries', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'daily-1',
          user_id: 'user-1',
          entry_date: '2026-07-29',
          source_provider: 'garmin',
          total_steps: 8000,
          vo2_max: 52.5,
          fitness_age: 28.0,
          lactate_threshold_bpm: 168,
          lactate_threshold_speed_mps: 3.85,
          walking_asymmetry_percentage: 1.2,
          hill_score: 65,
          race_prediction_5k_seconds: 1200,
          race_prediction_10k_seconds: 2500,
          race_prediction_half_marathon_seconds: 5600,
          race_prediction_marathon_seconds: 12000,
          endurance_score: 72,
        },
      ],
    });

    const rows = await genericHealthRepo.getDailyHealthMetrics(
      'user-1',
      'actor-1',
      '2026-07-29',
      '2026-07-30'
    );

    expect(getClient).toHaveBeenCalledWith('user-1', 'actor-1');
    expect(rows).toHaveLength(1);
    expect(rows[0].vo2_max).toBe(52.5);
    expect(rows[0].fitness_age).toBe(28.0);
    expect(rows[0].lactate_threshold_bpm).toBe(168);
    expect(rows[0].hill_score).toBe(65);
    expect(rows[0].endurance_score).toBe(72);

    const sql = String(mockQuery.mock.calls[0]?.[0]);
    // Verifies carry-forward subqueries for episodic metrics
    expect(sql).toMatch(
      /COALESCE\(\s*dhm\.vo2_max,\s*\(SELECT vo2_max FROM daily_health_metrics d2[\s\S]*WHERE d2\.user_id = dhm\.user_id[\s\S]*AND d2\.source_provider = dhm\.source_provider[\s\S]*AND d2\.entry_date < dhm\.entry_date[\s\S]*AND d2\.vo2_max IS NOT NULL[\s\S]*ORDER BY d2\.entry_date DESC LIMIT 1\)\s*\) AS vo2_max/
    );
    expect(sql).toMatch(
      /COALESCE\(\s*dhm\.fitness_age,\s*\(SELECT fitness_age FROM daily_health_metrics d2/
    );
    expect(sql).toMatch(
      /COALESCE\(\s*dhm\.lactate_threshold_bpm,\s*\(SELECT lactate_threshold_bpm FROM daily_health_metrics d2/
    );
    expect(sql).toMatch(
      /COALESCE\(\s*dhm\.hill_score,\s*\(SELECT hill_score FROM daily_health_metrics d2/
    );
    expect(sql).toMatch(
      /COALESCE\(\s*dhm\.endurance_score,\s*\(SELECT endurance_score FROM daily_health_metrics d2/
    );
    expect(mockQuery).toHaveBeenCalledWith(expect.any(String), [
      'user-1',
      '2026-07-29',
      '2026-07-30',
    ]);
  });

  it('bulkInsertExerciseEntryLaps should query exercise_entry_laps', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          id: 'lap-1',
          user_id: 'user-1',
          exercise_entry_id: 'ex-1',
          entry_date: '2026-07-29',
          lap_index: 1,
          start_time: new Date('2026-07-29T08:00:00Z'),
          end_time: new Date('2026-07-29T08:05:00Z'),
          duration_seconds: 300,
        },
      ],
    });

    const results = await workoutTelemetryRepo.bulkInsertExerciseEntryLaps(
      'user-1',
      'user-1',
      [
        {
          user_id: 'user-1',
          exercise_entry_id: 'ex-1',
          entry_date: '2026-07-29',
          lap_index: 1,
          start_time: new Date('2026-07-29T08:00:00Z'),
          end_time: new Date('2026-07-29T08:05:00Z'),
          duration_seconds: 300,
        },
      ]
    );

    expect(results).toHaveLength(1);
    expect(results[0].lap_index).toBe(1);
  });

  it('bulkInsertExerciseEntryGpsPoints locks parent exercise_entries FOR NO KEY UPDATE in sorted order and groups flat points into one row per workout', async () => {
    const statements: string[] = [];
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const trimmed = sql.trim();
      statements.push(trimmed);
      if (trimmed.includes('FROM exercise_entries')) {
        const ids = (params?.[0] as string[]) ?? [];
        return { rows: ids.map((id) => ({ id })) };
      }
      if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
        return {
          rows: [
            {
              id: `gps-${String(params?.[1])}`,
              user_id: params?.[0],
              exercise_entry_id: params?.[1],
              entry_date: params?.[2],
              points: JSON.parse(String(params?.[3] ?? '[]')),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const results = await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
      'user-1',
      'user-1',
      [
        {
          user_id: 'user-1',
          exercise_entry_id: 'ex-2',
          entry_date: '2026-07-29',
          timestamp: new Date('2026-07-29T08:02:00Z'),
          latitude: 37.776,
          longitude: -122.42,
        },
        {
          user_id: 'user-1',
          exercise_entry_id: 'ex-1',
          entry_date: '2026-07-29',
          timestamp: new Date('2026-07-29T08:01:00Z'),
          latitude: 37.7749,
          longitude: -122.4194,
        },
        {
          user_id: 'user-1',
          exercise_entry_id: 'ex-1',
          entry_date: '2026-07-29',
          timestamp: new Date('2026-07-29T08:01:05Z'),
          latitude: 37.775,
          longitude: -122.4195,
        },
      ]
    );

    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toBe(
      'SELECT id FROM exercise_entries WHERE id = ANY($1::uuid[]) AND user_id = $2 ORDER BY id FOR NO KEY UPDATE'
    );
    // Deduplicated and sorted ascending before locking to prevent deadlocks.
    expect(mockQuery.mock.calls[1]?.[1]).toEqual([['ex-1', 'ex-2'], 'user-1']);
    expect(statements[2]).toContain('INSERT INTO exercise_entry_gps_points');
    expect(statements[3]).toContain('INSERT INTO exercise_entry_gps_points');
    expect(statements[4]).toBe('COMMIT');
    // One row per distinct exercise_entry_id, in deterministic sorted order.
    expect(results).toHaveLength(2);
    expect(results[0].exercise_entry_id).toBe('ex-1');
    expect(results[0].points).toHaveLength(2);
    expect(results[0].points[0].lat).toBe(37.7749);
    expect(results[1].exercise_entry_id).toBe('ex-2');
    expect(results[1].points).toHaveLength(1);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('bulkInsertExerciseEntryGpsPoints persists coordinate-free indoor points without undefined or NaN and reads them back cleanly', async () => {
    let writtenJson = '';
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const trimmed = sql.trim();
      if (trimmed.includes('FROM exercise_entries')) {
        return { rows: [{ id: 'ex-indoor-1' }] };
      }
      if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
        writtenJson = String(params?.[3] ?? '[]');
        return {
          rows: [
            {
              id: 'gps-indoor-1',
              user_id: params?.[0],
              exercise_entry_id: params?.[1],
              entry_date: params?.[2],
              points: JSON.parse(writtenJson),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const inserted =
      await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
        'user-1',
        'user-1',
        [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-indoor-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:01:00Z'),
            latitude: null,
            longitude: null,
            heart_rate_bpm: 145,
            power_watts: 220,
            speed_mps: Number.NaN,
            cadence: undefined,
          },
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-indoor-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:01:05Z'),
            heart_rate_bpm: 150,
            distance_meters: 40,
          },
        ]
      );

    const writtenPoints = JSON.parse(writtenJson);
    expect(writtenPoints).toEqual([
      { t: '2026-07-29T08:01:00.000Z', hr: 145, power: 220 },
      { t: '2026-07-29T08:01:05.000Z', hr: 150, dist: 40 },
    ]);
    expect(writtenJson).not.toContain('lat');
    expect(writtenJson).not.toContain('lon');
    expect(writtenJson).not.toContain('NaN');
    expect(writtenJson).not.toContain('null');

    // Read path preserves coordinate-free indoor points identically.
    mockQuery.mockResolvedValueOnce({ rows: inserted });
    const loaded = await workoutTelemetryRepo.getGpsPointsForExerciseEntry(
      'ex-indoor-1',
      'user-1'
    );
    expect(loaded?.points).toEqual(writtenPoints);
  });

  it('bulkInsertExerciseEntryGpsPoints skips inserting an entry when all points are empty', async () => {
    const results = await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
      'user-1',
      'user-1',
      [
        {
          user_id: 'user-1',
          exercise_entry_id: 'ex-empty-1',
          entry_date: '2026-07-29',
          timestamp: new Date('2026-07-29T08:01:00Z'),
          latitude: null,
          longitude: null,
          heart_rate_bpm: Number.NaN,
        },
      ]
    );

    expect(mockQuery).not.toHaveBeenCalled();
    expect(results).toEqual([]);
  });

  it('bulkInsertExerciseEntryGpsPoints rolls back without writing when parent exercise_entries rows are missing', async () => {
    const statements: string[] = [];
    mockQuery.mockImplementation(async (sql: string) => {
      statements.push(sql.trim());
      return { rows: [] };
    });

    const results = await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
      'user-1',
      'user-1',
      [
        {
          user_id: 'user-1',
          exercise_entry_id: 'missing-ex-1',
          entry_date: '2026-07-29',
          timestamp: new Date('2026-07-29T08:01:00Z'),
          latitude: 51.0,
          longitude: -0.1,
        },
      ]
    );

    expect(results).toEqual([]);
    expect(statements).toEqual([
      'BEGIN',
      'SELECT id FROM exercise_entries WHERE id = ANY($1::uuid[]) AND user_id = $2 ORDER BY id FOR NO KEY UPDATE',
      'ROLLBACK',
    ]);
    expect(mockClient.release).toHaveBeenCalledTimes(1);
  });

  it('bulkInsertExerciseEntryGpsPoints round-trips mixed GPS + coordinate-free sensor tracks while dropping bad coordinates', async () => {
    let writtenJson = '';
    mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
      const trimmed = sql.trim();
      if (trimmed.includes('FROM exercise_entries')) {
        return { rows: [{ id: 'ex-mixed-1' }] };
      }
      if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
        writtenJson = String(params?.[3] ?? '[]');
        return {
          rows: [
            {
              id: 'gps-mixed-1',
              user_id: params?.[0],
              exercise_entry_id: params?.[1],
              entry_date: params?.[2],
              points: JSON.parse(writtenJson),
            },
          ],
        };
      }
      return { rows: [] };
    });

    const inserted =
      await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
        'user-1',
        'user-1',
        [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-mixed-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:00Z'),
            latitude: 51.0,
            longitude: -0.1,
            heart_rate_bpm: 135,
          },
          // Valid coordinate-free HR/power point between GPS fixes
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-mixed-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:30Z'),
            latitude: null,
            longitude: null,
            heart_rate_bpm: 152,
            power_watts: 260,
          },
          // Null Island on an outdoor track must be dropped
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-mixed-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:40Z'),
            latitude: 0,
            longitude: 0,
            heart_rate_bpm: 155,
          },
          // Half-coordinate row must be dropped
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-mixed-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:45Z'),
            latitude: 51.001,
            longitude: null,
            heart_rate_bpm: 156,
          },
          // Second valid GPS fix
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-mixed-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:01:00Z'),
            latitude: 51.002,
            longitude: -0.1,
            heart_rate_bpm: 160,
          },
        ]
      );

    const writtenPoints = JSON.parse(writtenJson);
    expect(writtenPoints).toEqual([
      { t: '2026-07-29T08:00:00.000Z', lat: 51.0, lon: -0.1, hr: 135 },
      { t: '2026-07-29T08:00:30.000Z', hr: 152, power: 260 },
      { t: '2026-07-29T08:01:00.000Z', lat: 51.002, lon: -0.1, hr: 160 },
    ]);

    // Read path must preserve the mixed coordinate-free HR/power point too.
    mockQuery.mockResolvedValueOnce({ rows: inserted });
    const loaded = await workoutTelemetryRepo.getGpsPointsForExerciseEntry(
      'ex-mixed-1',
      'user-1'
    );
    expect(loaded?.points).toEqual(writtenPoints);
  });

  describe('persistWorkoutTrackAndLapsAtomically', () => {
    it('locks exercise_entries FOR NO KEY UPDATE, reads existing track, upserts merged track and laps, and commits in one transaction', async () => {
      const statements: string[] = [];
      let persistedJson = '';
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (
          trimmed.includes(
            'FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE'
          )
        ) {
          return { rows: [{ id: 'ex-1' }] };
        }
        if (trimmed.includes('SELECT * FROM exercise_entry_gps_points')) {
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: 'user-1',
                exercise_entry_id: 'ex-1',
                entry_date: '2026-07-29',
                points: [
                  {
                    t: '2026-07-29T08:00:00.000Z',
                    lat: 51.0,
                    lon: -0.1,
                    hr: 130,
                  },
                ],
              },
            ],
          };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
          persistedJson = String(params?.[3] ?? '[]');
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: params?.[0],
                exercise_entry_id: params?.[1],
                entry_date: params?.[2],
                points: JSON.parse(persistedJson),
              },
            ],
          };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_laps')) {
          return {
            rows: [
              {
                id: 'lap-1',
                user_id: 'user-1',
                exercise_entry_id: 'ex-1',
                entry_date: '2026-07-29',
                lap_index: 1,
                start_time: new Date('2026-07-29T08:00:00.000Z'),
                end_time: new Date('2026-07-29T08:00:30.000Z'),
                duration_seconds: 30,
              },
            ],
          };
        }
        return { rows: [] };
      });

      const buildPlan = vi.fn((existing) => ({
        gpsRows: [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-1',
            entry_date: '2026-07-29',
            timestamp: new Date(existing[0].t),
            latitude: existing[0].lat ?? null,
            longitude: existing[0].lon ?? null,
            heart_rate_bpm: existing[0].hr ?? null,
          },
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:30.000Z'),
            latitude: null,
            longitude: null,
            heart_rate_bpm: 155,
          },
        ],
        laps: [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-1',
            entry_date: '2026-07-29',
            lap_index: 1,
            start_time: new Date('2026-07-29T08:00:00.000Z'),
            end_time: new Date('2026-07-29T08:00:30.000Z'),
            duration_seconds: 30,
          },
        ],
      }));

      const result =
        await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'actor-1',
          'ex-1',
          { readExistingTrack: true },
          buildPlan
        );

      expect(getClient).toHaveBeenCalledWith('user-1', 'actor-1');
      expect(statements[0]).toBe('BEGIN');
      expect(statements[1]).toBe(
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE'
      );
      expect(mockQuery.mock.calls[1]?.[1]).toEqual(['ex-1', 'user-1']);
      expect(statements[2]).toContain(
        'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1'
      );
      expect(statements[3]).toContain('INSERT INTO exercise_entry_gps_points');
      expect(statements[4]).toContain('INSERT INTO exercise_entry_laps');
      expect(statements[5]).toBe('COMMIT');
      expect(buildPlan).toHaveBeenCalledWith([
        { t: '2026-07-29T08:00:00.000Z', lat: 51.0, lon: -0.1, hr: 130 },
      ]);
      expect(JSON.parse(persistedJson)).toEqual([
        { t: '2026-07-29T08:00:00.000Z', lat: 51.0, lon: -0.1, hr: 130 },
        { t: '2026-07-29T08:00:30.000Z', hr: 155 },
      ]);
      expect(result.gpsRows[0].points).toHaveLength(2);
      expect(result.laps).toHaveLength(1);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('skips reading the existing track when readExistingTrack is false while still writing track and laps under the row lock', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (trimmed.includes('FOR NO KEY UPDATE')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: params?.[0],
                exercise_entry_id: params?.[1],
                entry_date: params?.[2],
                points: JSON.parse(String(params?.[3] ?? '[]')),
              },
            ],
          };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_laps')) {
          return { rows: [{ id: 'lap-1', lap_index: 1 }] };
        }
        return { rows: [] };
      });

      const buildPlan = vi.fn(() => ({
        gpsRows: [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-1',
            entry_date: '2026-07-29',
            timestamp: new Date('2026-07-29T08:00:00.000Z'),
            latitude: 51.0,
            longitude: -0.1,
          },
        ],
        laps: [
          {
            user_id: 'user-1',
            exercise_entry_id: 'ex-1',
            entry_date: '2026-07-29',
            lap_index: 1,
            start_time: new Date('2026-07-29T08:00:00.000Z'),
            end_time: new Date('2026-07-29T08:01:00.000Z'),
            duration_seconds: 60,
          },
        ],
      }));

      const result =
        await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'ex-1',
          { readExistingTrack: false },
          buildPlan
        );

      expect(buildPlan).toHaveBeenCalledWith([]);
      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        expect.stringContaining('INSERT INTO exercise_entry_gps_points'),
        expect.stringContaining('INSERT INTO exercise_entry_laps'),
        'COMMIT',
      ]);
      expect(result.gpsRows).toHaveLength(1);
      expect(result.laps).toHaveLength(1);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('reads the stored track under the lock and writes only laps when gpsRows is omitted', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (trimmed.includes('FOR NO KEY UPDATE')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        if (trimmed.includes('SELECT * FROM exercise_entry_gps_points')) {
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: 'user-1',
                exercise_entry_id: 'ex-1',
                entry_date: '2026-07-29',
                points: [
                  { t: '2026-07-29T08:00:00.000Z', lat: 51.0, lon: -0.1 },
                ],
              },
            ],
          };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_laps')) {
          return { rows: [{ id: 'lap-1', lap_index: 1 }] };
        }
        return { rows: [] };
      });

      const result =
        await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'ex-1',
          { readExistingTrack: true },
          (existing) => {
            expect(existing).toEqual([
              { t: '2026-07-29T08:00:00.000Z', lat: 51.0, lon: -0.1 },
            ]);
            return {
              laps: [
                {
                  user_id: 'user-1',
                  exercise_entry_id: 'ex-1',
                  entry_date: '2026-07-29',
                  lap_index: 1,
                  start_time: new Date('2026-07-29T08:00:00.000Z'),
                  end_time: new Date('2026-07-29T08:01:00.000Z'),
                  duration_seconds: 60,
                },
              ],
            };
          }
        );

      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
        expect.stringContaining('INSERT INTO exercise_entry_laps'),
        'COMMIT',
      ]);
      expect(result.gpsRows).toEqual([]);
      expect(result.laps).toHaveLength(1);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('commits the track write without touching laps when buildPlan omits laps', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (trimmed.includes('FOR NO KEY UPDATE')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: params?.[0],
                exercise_entry_id: params?.[1],
                entry_date: params?.[2],
                points: JSON.parse(String(params?.[3] ?? '[]')),
              },
            ],
          };
        }
        return { rows: [] };
      });

      const result =
        await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'ex-1',
          { readExistingTrack: true },
          () => ({
            gpsRows: [
              {
                user_id: 'user-1',
                exercise_entry_id: 'ex-1',
                entry_date: '2026-07-29',
                timestamp: new Date('2026-07-29T08:00:00.000Z'),
                latitude: 51.0,
                longitude: -0.1,
              },
            ],
            laps: undefined,
          })
        );

      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
        expect.stringContaining('INSERT INTO exercise_entry_gps_points'),
        'COMMIT',
      ]);
      expect(result.gpsRows).toHaveLength(1);
      expect(result.laps).toEqual([]);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back without writing when the parent exercise_entries row is missing', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string) => {
        statements.push(sql.trim());
        return { rows: [] };
      });
      const buildPlan = vi.fn();

      const result =
        await workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'missing-entry',
          { readExistingTrack: true },
          buildPlan
        );

      expect(result).toEqual({ gpsRows: [], laps: [] });
      expect(buildPlan).not.toHaveBeenCalled();
      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        'ROLLBACK',
      ]);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back and releases the client when buildPlan or insert throws', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (trimmed.includes('FOR NO KEY UPDATE')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        return { rows: [] };
      });

      await expect(
        workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'ex-1',
          { readExistingTrack: true },
          () => {
            throw new Error('merge failed');
          }
        )
      ).rejects.toThrow('merge failed');

      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
        'ROLLBACK',
      ]);
      expect(mockClient.release).toHaveBeenCalledTimes(1);
    });

    it('rejects tracks exceeding MAX_WORKOUT_TRACK_POINTS with TrackPointBudgetError and rolls back', async () => {
      const statements: string[] = [];
      mockQuery.mockImplementation(async (sql: string) => {
        const trimmed = sql.trim();
        statements.push(trimmed);
        if (trimmed.includes('FOR NO KEY UPDATE')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        return { rows: [] };
      });

      const oversized = Array.from(
        { length: MAX_WORKOUT_TRACK_POINTS + 1 },
        (_, i) => ({
          user_id: 'user-1',
          exercise_entry_id: 'ex-1',
          entry_date: '2026-07-29',
          timestamp: new Date(Date.UTC(2026, 6, 29, 8, 0, i)),
          latitude: 51.0,
          longitude: -0.1,
        })
      );

      await expect(
        workoutTelemetryRepo.persistWorkoutTrackAndLapsAtomically(
          'user-1',
          'user-1',
          'ex-1',
          { readExistingTrack: true },
          () => ({ gpsRows: oversized })
        )
      ).rejects.toBeInstanceOf(workoutTelemetryRepo.TrackPointBudgetError);

      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
        'SELECT * FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
        'ROLLBACK',
      ]);
      expect(mockClient.release).toHaveBeenCalledTimes(1);

      // Standalone bulkInsertExerciseEntryGpsPoints enforces an explicit caller
      // ceiling while leaving callers without one (e.g. FIT up to 100k records,
      // Garmin) unblocked.
      statements.length = 0;
      await expect(
        workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
          'user-1',
          'user-1',
          oversized,
          MAX_WORKOUT_TRACK_POINTS
        )
      ).rejects.toBeInstanceOf(workoutTelemetryRepo.TrackPointBudgetError);
      expect(statements).toEqual([
        'BEGIN',
        'SELECT id FROM exercise_entries WHERE id = ANY($1::uuid[]) AND user_id = $2 ORDER BY id FOR NO KEY UPDATE',
        'ROLLBACK',
      ]);

      // Without an explicit ceiling, valid >50k imports (e.g. FIT/Garmin) still succeed.
      mockQuery.mockImplementation(async (sql: string, params?: unknown[]) => {
        const trimmed = sql.trim();
        if (trimmed.includes('FROM exercise_entries')) {
          return { rows: [{ id: 'ex-1' }] };
        }
        if (trimmed.startsWith('INSERT INTO exercise_entry_gps_points')) {
          return {
            rows: [
              {
                id: 'gps-1',
                user_id: params?.[0],
                exercise_entry_id: params?.[1],
                entry_date: params?.[2],
                points: JSON.parse(String(params?.[3] ?? '[]')),
              },
            ],
          };
        }
        return { rows: [] };
      });
      const insertedLarge =
        await workoutTelemetryRepo.bulkInsertExerciseEntryGpsPoints(
          'user-1',
          'user-1',
          oversized
        );
      expect(insertedLarge[0].points).toHaveLength(
        MAX_WORKOUT_TRACK_POINTS + 1
      );
    });
  });

  describe('merge-write concurrency primitives', () => {
    it('acquireHealthMetricSampleLockWithClient takes a transaction-scoped advisory lock keyed to the (user, metric, day, provider) tuple', async () => {
      const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };

      await genericHealthRepo.acquireHealthMetricSampleLockWithClient(
        client,
        'user-1',
        'heart_rate',
        '2026-07-29',
        'garmin'
      );

      expect(client.query).toHaveBeenCalledWith(
        'SELECT pg_advisory_xact_lock(hashtext($1))',
        ['user-1:heart_rate:2026-07-29:garmin']
      );
    });

    it('the lock key is distinct per provider — two providers on the same day/metric must not block each other', async () => {
      const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };

      await genericHealthRepo.acquireHealthMetricSampleLockWithClient(
        client,
        'user-1',
        'heart_rate',
        '2026-07-29',
        'garmin'
      );
      await genericHealthRepo.acquireHealthMetricSampleLockWithClient(
        client,
        'user-1',
        'heart_rate',
        '2026-07-29',
        'HealthKit'
      );

      const keys = client.query.mock.calls.map((call) => call[1][0]);
      expect(new Set(keys).size).toBe(2);
    });

    it('getHealthMetricSampleRowForUpdateWithClient SELECTs FOR UPDATE scoped to the exact (user, metric, day, provider) row', async () => {
      const client = {
        query: vi.fn().mockResolvedValue({
          rows: [
            {
              id: 'hms-1',
              samples: [{ t: '2026-07-29T08:00:00.000Z', bpm: 72 }],
            },
          ],
        }),
      };

      const row =
        await genericHealthRepo.getHealthMetricSampleRowForUpdateWithClient(
          client,
          'user-1',
          'heart_rate',
          '2026-07-29',
          'HealthKit'
        );

      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining('FOR UPDATE'),
        ['user-1', 'heart_rate', '2026-07-29', 'HealthKit']
      );
      expect(row?.id).toBe('hms-1');
    });

    it('getHealthMetricSampleRowForUpdateWithClient returns null rather than undefined when no row exists', async () => {
      const client = { query: vi.fn().mockResolvedValue({ rows: [] }) };

      const row =
        await genericHealthRepo.getHealthMetricSampleRowForUpdateWithClient(
          client,
          'user-1',
          'heart_rate',
          '2026-07-29',
          'HealthKit'
        );

      expect(row).toBeNull();
    });
  });
});

/** A client that answers by statement, so a test reads like the flow it checks. */
function bloodPressureClient(options: {
  stored?: Record<string, unknown> | null;
  upsertRows?: unknown[];
  failUpdateWith?: unknown;
}) {
  const statements: string[] = [];
  const params: unknown[][] = [];
  const query = vi.fn(async (text: string, values?: unknown[]) => {
    const sql = text.trim();
    statements.push(sql);
    params.push(values ?? []);
    if (sql.startsWith('SELECT source_provider')) {
      return { rows: options.stored ? [options.stored] : [] };
    }
    if (sql.startsWith('UPDATE vitals_entries')) {
      if (options.failUpdateWith) throw options.failUpdateWith;
      return { rows: [{ id: 'v1' }] };
    }
    if (sql.startsWith('INSERT INTO vitals_entries')) {
      return { rows: options.upsertRows ?? [{ id: 'row' }] };
    }
    return { rows: [] };
  });
  const client = { query, release: vi.fn() };
  (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(client);
  const sqlStarting = (prefix: string) =>
    statements.filter((statement) => statement.startsWith(prefix));
  return { client, statements, params, sqlStarting };
}

const stored = (over: Record<string, unknown> = {}) => ({
  source_provider: 'manual',
  systolic_mmhg: '120',
  diastolic_mmhg: '80',
  ...over,
});

describe('editing a blood pressure reading', () => {
  beforeEach(() => vi.clearAllMocks());

  it('reads, checks and writes in one transaction with the row locked', async () => {
    const { statements, client } = bloodPressureClient({ stored: stored() });
    const result = await genericHealthRepo.updateBloodPressure(
      'v1',
      'user-1',
      'user-1',
      { systolic_mmhg: 130 }
    );
    expect(result.status).toBe('ok');
    expect(statements[0]).toBe('BEGIN');
    expect(statements[1]).toContain('FOR UPDATE');
    expect(statements[2]).toMatch(/^UPDATE vitals_entries/);
    expect(statements[3]).toBe('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('refuses an edit that leaves systolic at or below the stored diastolic, writing nothing', async () => {
    const { statements } = bloodPressureClient({ stored: stored() });
    const result = await genericHealthRepo.updateBloodPressure(
      'v1',
      'user-1',
      'user-1',
      { systolic_mmhg: 70 }
    );
    expect(result.status).toBe('invalid');
    expect(statements).toEqual([
      'BEGIN',
      expect.stringContaining('FOR UPDATE'),
      'ROLLBACK',
    ]);
  });

  it('refuses an edit that raises diastolic to the stored systolic', async () => {
    bloodPressureClient({ stored: stored() });
    const result = await genericHealthRepo.updateBloodPressure(
      'v1',
      'user-1',
      'user-1',
      { diastolic_mmhg: 125 }
    );
    expect(result.status).toBe('invalid');
  });

  it('answers not_found and rolls back for a reading that is not there', async () => {
    const { statements } = bloodPressureClient({ stored: null });
    const result = await genericHealthRepo.updateBloodPressure(
      'v1',
      'user-1',
      'user-1',
      { note: 'x' }
    );
    expect(result.status).toBe('not_found');
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('rolls back and answers duplicate when the new time is taken', async () => {
    const { statements } = bloodPressureClient({
      stored: stored(),
      failUpdateWith: { code: '23505', constraint: 'uq_vitals_entry' },
    });
    const result = await genericHealthRepo.updateBloodPressure(
      'v1',
      'user-1',
      'user-1',
      { timestamp: new Date('2026-11-20T08:00:00Z') }
    );
    expect(result.status).toBe('duplicate');
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  it('rolls back and rethrows any other failure', async () => {
    const { statements } = bloodPressureClient({
      stored: stored(),
      failUpdateWith: new Error('db down'),
    });
    await expect(
      genericHealthRepo.updateBloodPressure('v1', 'user-1', 'user-1', {
        note: 'x',
      })
    ).rejects.toThrow('db down');
    expect(statements.at(-1)).toBe('ROLLBACK');
  });

  describe('a synced reading', () => {
    const syncedRow = stored({ source_provider: 'healthkit' });

    it("takes arm, position, pulse and a note, and remembers each as the person's", async () => {
      const { sqlStarting, params } = bloodPressureClient({
        stored: syncedRow,
      });
      const result = await genericHealthRepo.updateBloodPressure(
        'v1',
        'user-1',
        'user-1',
        {
          arm: 'left',
          body_position: 'sitting',
          pulse_bpm: 64,
          note: 'rested',
        }
      );
      expect(result.status).toBe('ok');
      const [update] = sqlStarting('UPDATE vitals_entries');
      expect(update).toContain('context_overrides');
      expect(update).not.toContain('systolic_mmhg =');
      const updateParams = params.find((p) => Array.isArray(p.at(-1)));
      expect(updateParams?.at(-1)).toEqual([
        'pulse_bpm',
        'arm',
        'body_position',
        'note',
      ]);
    });

    it('remembers a cleared field too, so a later sync does not bring it back', async () => {
      const { params } = bloodPressureClient({ stored: syncedRow });
      await genericHealthRepo.updateBloodPressure('v1', 'user-1', 'user-1', {
        arm: null,
        note: null,
      });
      const updateParams = params.find((p) => Array.isArray(p.at(-1)));
      expect(updateParams?.at(-1)).toEqual(['arm', 'note']);
      // The nulls themselves are written.
      expect(updateParams).toContain(null);
    });

    it('does not mark context the change leaves alone', async () => {
      const { sqlStarting } = bloodPressureClient({ stored: syncedRow });
      await genericHealthRepo.updateBloodPressure('v1', 'user-1', 'user-1', {
        timestamp: undefined,
      } as never);
      expect(sqlStarting('UPDATE vitals_entries')[0] ?? '').not.toContain(
        'context_overrides = ARRAY'
      );
    });

    it('keeps its measured values and time', async () => {
      for (const changes of [
        { systolic_mmhg: 120 },
        { diastolic_mmhg: 70 },
        { timestamp: new Date('2026-11-20T08:00:00Z') },
        { entry_date: '2026-11-20' },
      ]) {
        const { sqlStarting } = bloodPressureClient({ stored: syncedRow });
        const result = await genericHealthRepo.updateBloodPressure(
          'v1',
          'user-1',
          'user-1',
          changes
        );
        expect(result.status).toBe('not_editable');
        expect(sqlStarting('UPDATE vitals_entries')).toHaveLength(0);
      }
    });
  });
});

describe('bulk upsert of vitals', () => {
  beforeEach(() => vi.clearAllMocks());

  const entry = (over: Record<string, unknown> = {}) => ({
    user_id: 'user-1',
    entry_date: '2026-11-20',
    timestamp: new Date('2026-11-20T08:00:00Z'),
    source_provider: 'garmin',
    ...over,
  });

  it('drops an impossible value instead of aborting the batch', async () => {
    const { client } = bloodPressureClient({});
    await genericHealthRepo.bulkUpsertVitals('user-1', 'user-1', [
      entry({ systolic_mmhg: 310, diastolic_mmhg: 80 }),
      entry({
        timestamp: new Date('2026-11-20T09:00:00Z'),
        systolic_mmhg: 120,
        diastolic_mmhg: 80,
      }),
    ]);
    const calls = client.query.mock.calls;
    expect(calls).toHaveLength(2);
    // Parameters 4 and 5 are systolic and diastolic.
    expect(calls[0]?.[1]?.[3]).toBeNull();
    expect(calls[0]?.[1]?.[4]).toBe(80);
    expect(calls[1]?.[1]?.[3]).toBe(120);
  });

  it('drops an impossible pulse and keeps the blood pressure (#4700)', async () => {
    const { client } = bloodPressureClient({});
    await genericHealthRepo.bulkUpsertVitals(
      'user-1',
      'user-1',
      [0, 24, 251, 25, 62.4, 250].map((pulse_bpm, i) =>
        entry({
          timestamp: new Date(Date.UTC(2026, 10, 20, 8, i)),
          systolic_mmhg: 120,
          diastolic_mmhg: 80,
          pulse_bpm,
        })
      )
    );
    const params = client.query.mock.calls.map((call) => call[1]);
    expect(params.map((p) => p?.[3])).toEqual(Array(6).fill(120));
    // Parameter 8 is the pulse.
    expect(params.map((p) => p?.[7])).toEqual([null, null, null, 25, 62, 250]);
  });

  it('skips a pair whose systolic is not above diastolic and goes on with the rest', async () => {
    const { client } = bloodPressureClient({});
    const written = await genericHealthRepo.bulkUpsertVitals(
      'user-1',
      'user-1',
      [
        entry({ systolic_mmhg: 80, diastolic_mmhg: 90 }),
        entry({
          timestamp: new Date('2026-11-20T09:00:00Z'),
          systolic_mmhg: 120,
          diastolic_mmhg: 80,
        }),
      ]
    );
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(written).toHaveLength(1);
  });

  it('keeps the merged row valid in the statement, so one rejected merge cannot stop the batch', async () => {
    const { client } = bloodPressureClient({});
    await genericHealthRepo.bulkUpsertVitals('user-1', 'user-1', [
      entry({ diastolic_mmhg: 90 }),
    ]);
    const sql = String(client.query.mock.calls[0]?.[0]);
    expect(sql).toMatch(/DO UPDATE SET[\s\S]*WHERE/);
    expect(sql).toContain(
      'COALESCE(EXCLUDED.systolic_mmhg, vitals_entries.systolic_mmhg)'
    );
    expect(sql).toContain(
      '> COALESCE(EXCLUDED.diastolic_mmhg, vitals_entries.diastolic_mmhg)'
    );
  });

  it('leaves a stored reading out of the result when its merge was refused', async () => {
    bloodPressureClient({ upsertRows: [] });
    const written = await genericHealthRepo.bulkUpsertVitals(
      'user-1',
      'user-1',
      [entry({ diastolic_mmhg: 90 })]
    );
    expect(written).toEqual([]);
  });

  it('keeps what the person set or cleared (pulse, arm, position, note) over a sync', async () => {
    const { client } = bloodPressureClient({});
    await genericHealthRepo.bulkUpsertVitals('user-1', 'user-1', [
      entry({
        systolic_mmhg: 122,
        diastolic_mmhg: 79,
        pulse_bpm: 64,
        arm: 'left',
        body_position: 'sitting',
        note: 'morning',
      }),
    ]);
    const sql = String(client.query.mock.calls[0]?.[0]);
    for (const field of ['pulse_bpm', 'arm', 'body_position', 'note']) {
      expect(sql).toContain(
        `'${field}' = ANY(vitals_entries.context_overrides)`
      );
    }
    expect(client.query.mock.calls[0]?.[1]?.slice(12)).toEqual([
      'left',
      'sitting',
      'morning',
    ]);
  });
});

describe('finding a nearby blood pressure reading', () => {
  it('returns the stored instant of the nearest reading of a source', async () => {
    const { client } = bloodPressureClient({});
    client.query.mockResolvedValueOnce({
      rows: [{ timestamp: '2026-11-20T08:00:00.000Z' }],
    });
    const found = await genericHealthRepo.findNearbyBloodPressureTimestamp(
      'user-1',
      'user-1',
      'withings',
      new Date('2026-11-20T08:00:12Z'),
      30,
      { systolic: 120, diastolic: 80 }
    );
    expect(found).toEqual(new Date('2026-11-20T08:00:00.000Z'));
    expect(client.query.mock.calls[0]?.[1]).toEqual([
      'user-1',
      'withings',
      new Date('2026-11-20T08:00:12Z'),
      30,
      120,
      80,
    ]);
  });

  it('only matches a stored reading whose values agree with the incoming ones', async () => {
    const { client } = bloodPressureClient({});
    client.query.mockResolvedValueOnce({ rows: [] });
    await genericHealthRepo.findNearbyBloodPressureTimestamp(
      'user-1',
      'user-1',
      'withings',
      new Date('2026-11-20T08:00:12Z'),
      30,
      { systolic: 131, diastolic: null }
    );
    const sql = String(client.query.mock.calls[0]?.[0]);
    // Two cuff readings seconds apart are two readings: a different stored
    // value is not the same reading, and a missing half does not block a match.
    expect(sql).toContain('systolic_mmhg IS NULL OR $5::numeric IS NULL');
    expect(sql).toContain('diastolic_mmhg IS NULL OR $6::numeric IS NULL');
    expect(client.query.mock.calls[0]?.[1]?.slice(4)).toEqual([131, null]);
  });
});

describe('deleting a blood pressure reading', () => {
  it('clears only the blood pressure of a row that also holds another vital', async () => {
    const { client } = bloodPressureClient({});
    client.query.mockResolvedValueOnce({ rows: [{ n: '1' }] });
    const deleted = await genericHealthRepo.deleteBloodPressure(
      'v1',
      'user-1',
      'user-1'
    );
    expect(deleted).toBe(true);
    const sql = String(client.query.mock.calls[0]?.[0]);
    // Glucose and temperature rows are cleared, never deleted.
    expect(sql).toContain('blood_glucose_mgdl IS NOT NULL');
    expect(sql).toContain('body_temperature_celsius IS NOT NULL');
    expect(sql).toContain('SET systolic_mmhg = NULL');
    expect(sql).toContain("context_overrides = '{}'");
    expect(sql).toContain('WHERE v.id = t.id AND NOT t.keep');
    expect(client.query.mock.calls[0]?.[1]).toEqual(['v1', 'user-1']);
  });

  it('answers false when there is no such reading', async () => {
    const { client } = bloodPressureClient({});
    client.query.mockResolvedValueOnce({ rows: [{ n: '0' }] });
    expect(
      await genericHealthRepo.deleteBloodPressure('v1', 'user-1', 'user-1')
    ).toBe(false);
    expect(client.release).toHaveBeenCalled();
  });
});

describe('getWalkingStepsByDay', () => {
  const mockQuery = vi.fn();
  const mockClient = { query: mockQuery, release: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    (getClient as ReturnType<typeof vi.fn>).mockResolvedValue(mockClient);
  });

  it('getWalkingStepsByDay reads one row per day, under the user, and maps the walking intervals', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        {
          day: '2026-12-01',
          total: '1950',
          walking: [['2026-12-01T12:00:00Z', 1650, 900]],
        },
        { day: '2026-12-03', total: 200, walking: [] },
      ],
    });

    const days = await genericHealthRepo.getWalkingStepsByDay(
      'user-1',
      '2026-11-30',
      '2026-12-03',
      40
    );

    expect(getClient).toHaveBeenCalledWith('user-1');
    const [sql, params] = mockQuery.mock.calls[0]!;
    expect(params).toEqual(['user-1', '2026-11-30', '2026-12-03', 40]);
    // One provider per day, workout samples out, the cadence test in SQL.
    expect(sql).toContain("metric = 'steps'");
    expect(sql).toContain("s->>'ex' IS NULL");
    expect(sql).toContain('LIMIT 5000');
    expect(sql).toContain("(s->>'seconds')::float8 <= 3600");
    expect(sql).toContain('DISTINCT ON (day)');
    expect(sql).toContain('i.steps * 60 >= $4 * i.seconds');
    expect(days).toEqual([
      {
        day: '2026-12-01',
        totalSteps: 1950,
        samples: [{ t: '2026-12-01T12:00:00Z', steps: 1650, seconds: 900 }],
      },
      { day: '2026-12-03', totalSteps: 200, samples: [] },
    ]);
    expect(mockClient.release).toHaveBeenCalled();
  });
});
