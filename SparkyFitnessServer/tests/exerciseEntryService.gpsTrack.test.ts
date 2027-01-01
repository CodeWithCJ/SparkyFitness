import { vi, beforeEach, describe, expect, it } from 'vitest';
import { reapplyActivityEdits } from '../services/activityEditService.js';
import { MAX_WORKOUT_TRACK_POINTS } from '@workspace/shared';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import * as workoutTelemetryRepo from '../models/workoutTelemetryRepository.js';
import { getClient } from '../db/poolManager.js';
import { attachGpsTrackToExerciseEntry } from '../services/exerciseEntryService.js';
import { attachWeatherToExerciseEntry } from '../services/weatherService.js';
import { MAX_LAP_SAMPLE_WORK } from '../services/workoutTelemetryDerivation.js';

// Runs after the write, on a connection of its own.
vi.mock('../services/activityEditService.js', () => ({
  reapplyActivityEdits: vi.fn(),
}));
vi.mock('../config/logging', () => ({ log: vi.fn() }));
vi.mock('../db/poolManager', () => ({ getClient: vi.fn() }));
// The weather lookup runs after the commit and would otherwise borrow this
// test's database client.
vi.mock('../services/weatherService', () => ({
  attachWeatherToExerciseEntry: vi.fn(),
}));
vi.mock('../models/exercise', () => ({ default: {} }));
vi.mock('../models/exerciseEntry', () => ({
  default: {
    getExerciseEntryOwnerId: vi.fn(),
    getExerciseEntryById: vi.fn(),
    _updateExerciseEntryTelemetryOnlyWithClient: vi.fn(),
  },
}));
vi.mock('../models/workoutPresetRepository', () => ({ default: {} }));
vi.mock('../models/activityDetailsRepository', () => ({ default: {} }));
vi.mock('../models/preferenceRepository', () => ({ default: {} }));
vi.mock('../models/userRepository', () => ({ default: {} }));
vi.mock('../models/workoutTelemetryRepository', () => ({
  _bulkInsertExerciseEntryGpsPointsWithClient: vi.fn(),
  _bulkInsertExerciseEntryLapsWithClient: vi.fn(),
}));

const userId = 'user-1';
const entryId = 'entry-1';

// About 11 m north per fix, one fix every 5 s, climbing 1 m each time.
const points = Array.from({ length: 6 }, (_, i) => ({
  t: new Date(Date.UTC(2026, 9, 6, 10, 0, i * 5)).toISOString(),
  lat: 51.5 + i * 0.0001,
  lon: -0.12,
  alt: 10 + i,
  speed: 2.2,
}));

const client = { query: vi.fn(), release: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue(client as never);
  client.query.mockImplementation(async (sql: string) =>
    String(sql).includes('FOR NO KEY UPDATE')
      ? { rows: [{ id: entryId }] }
      : { rows: [] }
  );
  vi.mocked(exerciseEntryRepository.getExerciseEntryOwnerId).mockResolvedValue(
    userId
  );
  vi.mocked(exerciseEntryRepository.getExerciseEntryById).mockResolvedValue({
    id: entryId,
    entry_date: '2026-10-06',
  });
});

describe('attachGpsTrackToExerciseEntry', () => {
  it('locks exercise_entries FOR NO KEY UPDATE before modifying track, laps, and summary in one transaction', async () => {
    await attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, {
      points,
      laps: [{ lap_index: 7, start_time: points[0].t, end_time: points[5].t }],
    });

    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
      [entryId, userId]
    );
    expect(client.query).toHaveBeenCalledWith(
      'DELETE FROM exercise_entry_laps WHERE exercise_entry_id = $1',
      [entryId]
    );
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(reapplyActivityEdits).toHaveBeenCalledWith(userId, 'actor-1');
    const lockOrder = client.query.mock.invocationCallOrder[1];
    const gpsInsertOrder = vi.mocked(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).mock.invocationCallOrder[0];
    const lapInsertOrder = vi.mocked(
      workoutTelemetryRepo._bulkInsertExerciseEntryLapsWithClient
    ).mock.invocationCallOrder[0];
    expect(lockOrder).toBeLessThan(gpsInsertOrder);
    expect(lockOrder).toBeLessThan(lapInsertOrder);
    expect(attachWeatherToExerciseEntry).toHaveBeenCalledWith(userId, entryId, {
      lat: points[0].lat,
      lon: points[0].lon,
      t: points[0].t,
    });
    const gpsCall = vi.mocked(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).mock.calls[0];
    expect(gpsCall[2]).toHaveLength(6);
    expect(gpsCall[3]).toBe(MAX_WORKOUT_TRACK_POINTS);
    expect(gpsCall[2][0]).toMatchObject({
      exercise_entry_id: entryId,
      entry_date: '2026-10-06',
      altitude_meters: 10,
    });
    const lapCall = vi.mocked(
      workoutTelemetryRepo._bulkInsertExerciseEntryLapsWithClient
    ).mock.calls[0];
    // Laps are renumbered densely from 1 whatever the client sent.
    expect(lapCall[2].map((l) => l.lap_index)).toEqual([1]);
    const telemetry = vi.mocked(
      exerciseEntryRepository._updateExerciseEntryTelemetryOnlyWithClient
    ).mock.calls[0][3] as Record<string, number>;
    expect(telemetry.avg_speed_mps).toBeCloseTo(2.2, 1);
    expect(client.release).toHaveBeenCalled();
  });

  it('rolls back with 404 without modifying track or laps when the entry is deleted before the FOR NO KEY UPDATE lock', async () => {
    client.query.mockResolvedValue({ rows: [] });

    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, { points })
    ).rejects.toMatchObject({ status: 404 });

    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query).toHaveBeenNthCalledWith(
      2,
      'SELECT id FROM exercise_entries WHERE id = $1 AND user_id = $2 FOR NO KEY UPDATE',
      [entryId, userId]
    );
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).not.toHaveBeenCalled();
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryLapsWithClient
    ).not.toHaveBeenCalled();
    expect(attachWeatherToExerciseEntry).not.toHaveBeenCalled();
    expect(client.release).toHaveBeenCalled();
  });

  it('refuses an invalid timestamp instead of saving a shorter track', async () => {
    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, {
        points: [{ ...points[0], t: 'not-a-time' }, points[1]],
      })
    ).rejects.toMatchObject({ status: 400 });

    expect(getClient).not.toHaveBeenCalled();
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).not.toHaveBeenCalled();
  });

  it('rolls back and releases the connection when a write fails', async () => {
    vi.mocked(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).mockRejectedValue(new Error('boom'));

    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, { points })
    ).rejects.toThrow('boom');

    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalled();
  });

  it('refuses an entry that belongs to someone else', async () => {
    vi.mocked(
      exerciseEntryRepository.getExerciseEntryOwnerId
    ).mockResolvedValue('other-user');

    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, { points })
    ).rejects.toMatchObject({ status: 404 });
    expect(getClient).not.toHaveBeenCalled();
  });

  it('refuses tracks exceeding MAX_WORKOUT_TRACK_POINTS before derivation', async () => {
    const oversized = Array.from(
      { length: MAX_WORKOUT_TRACK_POINTS + 1 },
      () => points[0]
    );
    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, {
        points: oversized,
      })
    ).rejects.toMatchObject({ status: 400 });

    expect(getClient).not.toHaveBeenCalled();
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).not.toHaveBeenCalled();
  });

  it('refuses overlapping laps exceeding MAX_LAP_SAMPLE_WORK with 400 before deleting existing laps', async () => {
    const densePoints = Array.from({ length: 1_000 }, (_, i) => ({
      t: new Date(Date.UTC(2026, 9, 6, 10, 0, i)).toISOString(),
      lat: 51.5 + i * 0.00004,
      lon: -0.12,
      speed: 3,
    }));
    const overBudgetLapCount = Math.floor(MAX_LAP_SAMPLE_WORK / 1_000) + 1;
    const overlappingLaps = Array.from(
      { length: overBudgetLapCount },
      (_, i) => ({
        lap_index: i + 1,
        start_time: densePoints[0].t,
        end_time: new Date(Date.UTC(2026, 9, 6, 10, 0, 1_000)).toISOString(),
      })
    );

    await expect(
      attachGpsTrackToExerciseEntry(userId, 'actor-1', entryId, {
        points: densePoints,
        laps: overlappingLaps,
      })
    ).rejects.toMatchObject({ status: 400 });

    // Must reject before acquiring a DB client or executing DELETE FROM exercise_entry_laps.
    expect(getClient).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryGpsPointsWithClient
    ).not.toHaveBeenCalled();
    expect(
      workoutTelemetryRepo._bulkInsertExerciseEntryLapsWithClient
    ).not.toHaveBeenCalled();
  });
});
