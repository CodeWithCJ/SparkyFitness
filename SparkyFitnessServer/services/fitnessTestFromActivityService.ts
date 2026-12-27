import { getClient } from '../db/poolManager.js';
import {
  effortSamplesFromDistanceSeries,
  effortSamplesFromGpsTrack,
  fitnessTestCandidatesFromRun,
  GPS_EFFORT_OPTIONS,
  hasCoordinates,
  keepTrackPoints,
  type CreateFitnessTestFromActivityBody,
  type EffortSample,
  type FitnessTestActivityCandidatesResponse,
  type FitnessTestResponse,
  type FitnessTestSurface,
  type GpsTrackPoint,
} from '@workspace/shared';
import {
  createFitnessTest,
  InvalidFitnessTestError,
  UnknownExerciseEntryError,
} from '../models/fitnessTestRepository.js';

/**
 * Counting a run that was recorded as an ordinary run (a synced Garmin run,
 * or one from any other source with a stored track) as a fitness test. The
 * measurement is read off the run's stored GPS track, else its distance
 * series, with the shared `fitnessTestCandidatesFromRun`: the fastest 5 km,
 * the farthest 12 minutes or the farthest 30 minutes inside the run, so a
 * warm-up and cool-down do not count. Owner-only, like the tests themselves.
 */

interface StoredRun {
  day: string;
  surface: FitnessTestSurface;
  samples: EffortSample[];
  existingTestId: string | null;
}

async function loadRun(
  userId: string,
  exerciseEntryId: string,
  authenticatedUserId?: string
): Promise<StoredRun> {
  const client = await getClient(userId, authenticatedUserId);
  try {
    const entry = await client.query(
      `SELECT to_char(entry_date, 'YYYY-MM-DD') AS day
         FROM exercise_entries WHERE id = $1 AND user_id = $2`,
      [exerciseEntryId, userId]
    );
    const day = entry.rows[0]?.day as string | undefined;
    if (!day) throw new UnknownExerciseEntryError();

    const track = await client.query(
      'SELECT points FROM exercise_entry_gps_points WHERE exercise_entry_id = $1',
      [exerciseEntryId]
    );
    const points = keepTrackPoints(
      (track.rows[0]?.points as GpsTrackPoint[] | undefined) ?? []
    );
    const outdoor = points.some(hasCoordinates);
    let samples = effortSamplesFromGpsTrack(
      points,
      GPS_EFFORT_OPTIONS.maxSpeedMps
    );
    if (samples.length < 2) {
      const series = await client.query(
        'SELECT points FROM exercise_entry_distance_series WHERE exercise_entry_id = $1',
        [exerciseEntryId]
      );
      const rows =
        (series.rows[0]?.points as [number, number][] | undefined) ?? [];
      samples = effortSamplesFromDistanceSeries(rows);
    }

    const existing = await client.query(
      'SELECT id FROM fitness_tests WHERE exercise_entry_id = $1 AND user_id = $2',
      [exerciseEntryId, userId]
    );
    return {
      day,
      surface: outdoor ? 'outdoor' : 'indoor',
      samples,
      existingTestId: existing.rows[0]?.id ? String(existing.rows[0].id) : null,
    };
  } finally {
    client.release();
  }
}

/** The tests a stored run can count as, and what each would give. */
export async function getFitnessTestCandidatesForActivity(
  userId: string,
  exerciseEntryId: string,
  authenticatedUserId?: string
): Promise<FitnessTestActivityCandidatesResponse> {
  const run = await loadRun(userId, exerciseEntryId, authenticatedUserId);
  return {
    exercise_entry_id: exerciseEntryId,
    test_date: run.day,
    surface: run.surface,
    existing_test_id: run.existingTestId,
    candidates: fitnessTestCandidatesFromRun(run.samples).map((c) => ({
      test_type: c.measurement.type,
      distance_meters: c.measurement.distanceMeters,
      duration_seconds: c.measurement.durationSeconds,
      split_distance_meters: c.measurement.splitDistanceMeters ?? null,
      start_seconds: Math.round(c.startSeconds),
      end_seconds: Math.round(c.endSeconds),
      result_value: c.outcome.resultValue,
      threshold_pace_seconds_per_km: c.outcome.paces.thresholdSecondsPerKm,
      equivalent_5k_seconds: c.outcome.paces.equivalent5kSeconds,
    })),
  };
}

/**
 * Saves the run as the chosen test, measured again here from the stored
 * track. A run that already counts as a test has it replaced (the repository
 * upserts on the entry), so the person can switch which test it counts as.
 */
export async function createFitnessTestFromActivity(
  userId: string,
  body: CreateFitnessTestFromActivityBody,
  authenticatedUserId?: string
): Promise<FitnessTestResponse> {
  const run = await loadRun(
    userId,
    body.exercise_entry_id,
    authenticatedUserId
  );
  const chosen = fitnessTestCandidatesFromRun(run.samples).find(
    (c) => c.measurement.type === body.test_type
  );
  if (!chosen) {
    throw new InvalidFitnessTestError(
      'This run does not hold a stretch that makes a believable test of this kind.'
    );
  }
  const indoor = run.surface === 'indoor';
  return createFitnessTest(
    userId,
    {
      test_type: chosen.measurement.type,
      test_date: run.day,
      distance_meters: chosen.measurement.distanceMeters,
      duration_seconds: chosen.measurement.durationSeconds,
      split_distance_meters: chosen.measurement.splitDistanceMeters ?? null,
      exercise_entry_id: body.exercise_entry_id,
      surface: run.surface,
      incline_percent: indoor ? (body.incline_percent ?? null) : null,
      incline_adjusted: true,
    },
    authenticatedUserId
  );
}
