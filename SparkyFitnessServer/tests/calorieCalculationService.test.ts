import { vi, beforeEach, describe, expect, it } from 'vitest';
import measurementRepository from '../models/measurementRepository.js';
import userRepository from '../models/userRepository.js';
import {
  estimateCaloriesBurnedPerHour,
  prepareCalorieEstimator,
} from '../services/CalorieCalculationService.js';

vi.mock('../models/measurementRepository', () => ({
  default: {
    getLatestMeasurement: vi.fn(),
  },
}));
vi.mock('../models/userRepository', () => ({
  default: {
    getUserProfile: vi.fn(),
  },
}));
vi.mock('../utils/timezoneLoader', () => ({
  loadUserTimezone: vi.fn(),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const USER_ID = 'user-1';
const strengthExercise = { category: 'strength', level: 'intermediate' };

// With the default 70kg / age 30 / male profile, calories per hour is
// MET * 3.5 * 70 / 200 * 60 = MET * 73.5.
const calsForMet = (met: number) => Math.round(met * 73.5);

describe('estimateCaloriesBurnedPerHour', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(measurementRepository.getLatestMeasurement).mockResolvedValue(
      null
    );
    vi.mocked(userRepository.getUserProfile).mockResolvedValue(null);
  });

  it('returns calories_per_hour directly for cardio exercises that define it', async () => {
    const result = await estimateCaloriesBurnedPerHour(
      { category: 'cardio', calories_per_hour: 600 },
      USER_ID,
      []
    );
    expect(result).toBe(600);
  });

  it.each(['Mobility', 'stretching', 'Flexibility'])(
    'uses the stretching MET for %s',
    async (category) => {
      const result = await estimateCaloriesBurnedPerHour(
        { category, level: 'intermediate' },
        USER_ID,
        []
      );
      expect(result).toBe(calsForMet(2.5));
    }
  );

  it('rates straight working sets by their per-set Brzycki intensity', async () => {
    // 3x8 at 100kg: per-set 1RM = 100 / (1.0278 - 0.0278 * 8) ~= 124.2,
    // intensity ~= 0.81 -> MET 5.5. Feeding the 24 total reps into Brzycki
    // instead would rate this as intensity ~= 0.36 -> MET 2.5.
    const sets = Array.from({ length: 3 }, () => ({ reps: 8, weight: 100 }));
    const result = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      sets
    );
    expect(result).toBe(calsForMet(5.5));
  });

  it('rates high-rep light sets as lower intensity', async () => {
    // 3x20 at 50kg: intensity ~= 0.47 -> MET 3.5.
    const sets = Array.from({ length: 3 }, () => ({ reps: 20, weight: 50 }));
    const result = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      sets
    );
    expect(result).toBe(calsForMet(3.5));
  });

  it('lowers intensity when light warm-up sets dilute the average weight', async () => {
    const workingSets = Array.from({ length: 3 }, () => ({
      reps: 5,
      weight: 140,
    }));

    const withoutWarmup = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      workingSets
    );
    // avg 140 vs 1RM ~= 157.5 -> intensity ~= 0.89 -> MET 5.5
    expect(withoutWarmup).toBe(calsForMet(5.5));

    const withWarmup = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      [{ reps: 10, weight: 60 }, ...workingSets]
    );
    // avg 108 vs 1RM ~= 157.5 -> intensity ~= 0.69 -> MET 4.5
    expect(withWarmup).toBe(calsForMet(4.5));
  });

  // Volume counting (#3157) is about how many kilograms a session moved. The
  // estimate rates a session by its intensity, a ratio of weights from the same
  // sets, and its length by the logged time, so neither the weight per hand nor
  // the side of a set changes the rating.
  it('rates the same lift alike whether the logged weight is one dumbbell or the total', async () => {
    const oneDumbbell = Array.from({ length: 3 }, () => ({
      reps: 8,
      weight: 50,
    }));
    const bothDumbbells = oneDumbbell.map((set) => ({ ...set, weight: 100 }));
    const perHand = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      oneDumbbell
    );
    const total = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      bothDumbbells
    );
    expect(perHand).toBe(total);
    expect(perHand).toBe(calsForMet(5.5));
  });

  it('rates left and right sets the same as the same sets with no side', async () => {
    const unsided = Array.from({ length: 4 }, () => ({ reps: 8, weight: 30 }));
    const bySide = unsided.map((set, index) => ({
      ...set,
      side: index % 2 === 0 ? 'left' : 'right',
    }));
    expect(
      await estimateCaloriesBurnedPerHour(strengthExercise, USER_ID, bySide)
    ).toBe(
      await estimateCaloriesBurnedPerHour(strengthExercise, USER_ID, unsided)
    );
  });

  it('counts a per-side set logged once for both sides when averaging the session weight', async () => {
    // Heavy set with no side (did both sides) and a light set marked left.
    // Counted once each the average is 60 vs a 1RM of ~112.5 (intensity ~0.53,
    // MET 3.5); with the unsided set counted for both sides it is ~73
    // (intensity ~0.65, MET 4.5).
    const sets = [
      { reps: 5, weight: 100 },
      { reps: 5, weight: 20, side: 'left' },
    ];
    const asLogged = await estimateCaloriesBurnedPerHour(
      { ...strengthExercise, load_convention: 'total' },
      USER_ID,
      sets
    );
    const perSide = await estimateCaloriesBurnedPerHour(
      { ...strengthExercise, load_convention: 'per_side' },
      USER_ID,
      sets
    );
    expect(asLogged).toBe(calsForMet(3.5));
    expect(perSide).toBe(calsForMet(4.5));
  });

  it('falls back to the category MET when reps exceed the Brzycki validity range', async () => {
    const result = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      [{ reps: 40, weight: 20 }]
    );
    expect(result).toBe(calsForMet(5.0));
  });

  it('falls back to the category MET for bodyweight sets with no weight', async () => {
    const sets = Array.from({ length: 3 }, () => ({ reps: 12, weight: 0 }));
    const result = await estimateCaloriesBurnedPerHour(
      strengthExercise,
      USER_ID,
      sets
    );
    expect(result).toBe(calsForMet(5.0));
  });

  it('uses the sets supplied after preparation without another profile read', async () => {
    const estimate = await prepareCalorieEstimator(strengthExercise, USER_ID);
    expect(
      estimate([
        { reps: 8, weight: 40 },
        { reps: 8, weight: 40 },
      ])
    ).toBe(404);
    expect(
      estimate([
        { reps: 8, weight: 10 },
        { reps: 8, weight: 40 },
      ])
    ).toBe(257);
    expect(measurementRepository.getLatestMeasurement).toHaveBeenCalledTimes(1);
    expect(userRepository.getUserProfile).toHaveBeenCalledTimes(1);
  });

  it('prepares the same weight and gender adjustments for the locked calculation', async () => {
    vi.mocked(measurementRepository.getLatestMeasurement).mockResolvedValue({
      weight: 80,
    });
    vi.mocked(userRepository.getUserProfile).mockResolvedValue({
      gender: 'female',
    });
    const estimate = await prepareCalorieEstimator(strengthExercise, USER_ID);
    expect(estimate([{ reps: 8, weight: 40 }])).toBe(416);
  });
});
