import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getClient } from '../db/poolManager.js';
import {
  createFitnessTest,
  InvalidFitnessTestError,
  UnknownExerciseEntryError,
} from '../models/fitnessTestRepository.js';
import {
  createFitnessTestFromActivity,
  getFitnessTestCandidatesForActivity,
} from '../services/fitnessTestFromActivityService.js';

vi.mock('../db/poolManager.js', () => ({ getClient: vi.fn() }));
vi.mock('../models/fitnessTestRepository.js', () => {
  class InvalidFitnessTestError extends Error {}
  class UnknownExerciseEntryError extends Error {}
  return {
    createFitnessTest: vi.fn(),
    InvalidFitnessTestError,
    UnknownExerciseEntryError,
  };
});

const entryId = '0b6f1c1e-6a52-4a8e-9a3b-2f1d4f5a9c10';
const query = vi.fn();
const release = vi.fn();

/**
 * A Garmin-style track: one point a second with the watch's own cumulative
 * distance. 200 s easy, a 25:00 5K, 60 s easy: under 30 minutes in all.
 */
function garminTrack(withCoordinates: boolean) {
  const start = Date.parse('2026-12-19T08:00:00Z');
  const points = [];
  let dist = 0;
  const stretches: [number, number][] = [
    [200, 2.5],
    [1500, 5000 / 1500],
    [60, 2.5],
  ];
  let t = 0;
  points.push({ t: new Date(start).toISOString(), dist: 0 });
  for (const [seconds, speed] of stretches) {
    for (let i = 0; i < seconds; i++) {
      t += 1;
      dist += speed;
      points.push({
        t: new Date(start + t * 1000).toISOString(),
        dist,
        ...(withCoordinates ? { lat: 51.5 + t * 1e-5, lon: -0.1 } : {}),
      });
    }
  }
  return points;
}

function respond(points: unknown[] | null, series: unknown = null) {
  query.mockImplementation(async (sql: string) => {
    if (sql.includes('FROM exercise_entries')) {
      return { rows: [{ day: '2026-12-19' }] };
    }
    if (sql.includes('exercise_entry_gps_points')) {
      return { rows: points ? [{ points }] : [] };
    }
    if (sql.includes('exercise_entry_distance_series')) {
      return { rows: series ? [{ points: series }] : [] };
    }
    if (sql.includes('FROM fitness_tests')) return { rows: [] };
    throw new Error(`unexpected query ${sql}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getClient).mockResolvedValue({ query, release } as never);
});

describe('fitness test from a synced run', () => {
  it('lists the tests a synced outdoor run can count as', async () => {
    respond(garminTrack(true));
    const result = await getFitnessTestCandidatesForActivity(
      'u1',
      entryId,
      'u1'
    );
    expect(result.surface).toBe('outdoor');
    expect(result.test_date).toBe('2026-12-19');
    expect(result.existing_test_id).toBeNull();
    const fiveK = result.candidates.find((c) => c.test_type === '5k')!;
    expect(fiveK.duration_seconds).toBe(1500);
    expect(Math.abs(fiveK.start_seconds - 200)).toBeLessThanOrEqual(1);
    expect(result.candidates.map((c) => c.test_type)).toContain('cooper');
    expect(release).toHaveBeenCalled();
  });

  it('refuses a run that is not the person’s', async () => {
    query.mockResolvedValue({ rows: [] });
    await expect(
      getFitnessTestCandidatesForActivity('u1', entryId, 'u1')
    ).rejects.toBeInstanceOf(UnknownExerciseEntryError);
    expect(release).toHaveBeenCalled();
  });

  it('saves the chosen test against the run, measured on the server', async () => {
    respond(garminTrack(true));
    vi.mocked(createFitnessTest).mockResolvedValue({ id: 't1' } as never);
    await createFitnessTestFromActivity(
      'u1',
      { exercise_entry_id: entryId, test_type: '5k', incline_percent: 2 },
      'u1'
    );
    expect(createFitnessTest).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        test_type: '5k',
        test_date: '2026-12-19',
        distance_meters: 5000,
        duration_seconds: 1500,
        exercise_entry_id: entryId,
        surface: 'outdoor',
        // An incline means nothing outdoors.
        incline_percent: null,
      }),
      'u1'
    );
  });

  it('treats a track with no GPS fixes as a treadmill run and keeps the incline', async () => {
    respond(garminTrack(false));
    vi.mocked(createFitnessTest).mockResolvedValue({ id: 't1' } as never);
    await createFitnessTestFromActivity(
      'u1',
      { exercise_entry_id: entryId, test_type: 'cooper', incline_percent: 1 },
      'u1'
    );
    expect(createFitnessTest).toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({
        test_type: 'cooper',
        duration_seconds: 720,
        surface: 'indoor',
        incline_percent: 1,
      }),
      'u1'
    );
  });

  it('falls back to the distance series of a run with no track', async () => {
    const series = Array.from({ length: 200 }, (_, i) => [i * 10, i * 30]);
    respond(null, series);
    const result = await getFitnessTestCandidatesForActivity(
      'u1',
      entryId,
      'u1'
    );
    expect(result.surface).toBe('indoor');
    expect(result.candidates.map((c) => c.test_type)).toEqual([
      '5k',
      '30min',
      'cooper',
    ]);
  });

  it('refuses a test the run does not hold', async () => {
    respond(garminTrack(true));
    await expect(
      createFitnessTestFromActivity(
        'u1',
        { exercise_entry_id: entryId, test_type: '30min' },
        'u1'
      )
    ).rejects.toBeInstanceOf(InvalidFitnessTestError);
    expect(createFitnessTest).not.toHaveBeenCalled();
  });
});
