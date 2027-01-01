import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildTrainingConsistency,
  filterEntriesByModality,
  trainingConsistencyQuerySchema,
} from '@workspace/shared';
import reportService from '../services/reportService.js';
import reportRepository from '../models/reportRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';

vi.mock('../models/trainingBreakRepository.js', () => ({
  listTrainingBreaks: vi.fn(async () => []),
}));
vi.mock('../models/reportRepository.js');
vi.mock('../models/preferenceRepository.js');
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));

const USER = '00000000-0000-4000-a000-000000000001';

function entry(date: string, muscles: string[], sets = 3, warmups = 0) {
  return {
    entry_date: date,
    exercise_name: 'Lift',
    exercises: { primary_muscles: muscles },
    sets: [
      ...Array.from({ length: warmups }, () => ({
        set_type: 'warmup',
        reps: 10,
        weight: 20,
      })),
      ...Array.from({ length: sets }, () => ({
        set_type: 'normal',
        reps: 8,
        weight: 60,
      })),
    ],
  };
}

// 2026-10-02 is a Friday; its week starts Monday 2026-09-28.
const TODAY = '2026-10-02';

describe('buildTrainingConsistency', () => {
  it('starts weeks on the chosen weekday', () => {
    const sundayFirst = buildTrainingConsistency([], TODAY, 2, 0);
    expect(sundayFirst.firstDayOfWeek).toBe(0);
    expect(sundayFirst.weeks.map((w) => w.weekStart)).toEqual([
      '2026-09-20',
      '2026-09-27',
    ]);
    // Thursday-first: Friday 2026-10-02 falls in the week of 2026-10-01.
    const thursdayFirst = buildTrainingConsistency([], TODAY, 1, 4);
    expect(thursdayFirst.weeks[0]!.weekStart).toBe('2026-10-01');
  });

  it('lays weeks out Monday to Sunday, oldest first, ending with this week', () => {
    const result = buildTrainingConsistency([], TODAY, 4);
    expect(result.weeks.map((w) => w.weekStart)).toEqual([
      '2026-09-07',
      '2026-09-14',
      '2026-09-21',
      '2026-09-28',
    ]);
    expect(result.trainingDays).toEqual([]);
    expect(result.weeklyStreak).toEqual({ current: 0, longest: 0 });
  });

  it('counts distinct training days and puts a Sunday in the earlier week', () => {
    const result = buildTrainingConsistency(
      [
        entry('2026-10-01', ['Chest']),
        entry('2026-10-01', ['Triceps']),
        entry('2026-09-28', ['Chest']),
        entry('2026-09-27', ['Back']),
      ],
      TODAY,
      4
    );
    expect(result.trainingDays).toEqual([
      '2026-09-27',
      '2026-09-28',
      '2026-10-01',
    ]);
    expect(result.weeks.map((w) => w.workoutDays)).toEqual([0, 0, 1, 2]);
  });

  it('ignores entries outside the window and in the future', () => {
    const result = buildTrainingConsistency(
      [entry('2026-08-01', ['Chest']), entry('2026-10-03', ['Chest'])],
      TODAY,
      4
    );
    expect(result.trainingDays).toEqual([]);
  });

  it('builds the weekly streak from consecutive weeks with a workout', () => {
    const result = buildTrainingConsistency(
      [
        entry('2026-09-08', ['Chest']),
        entry('2026-09-15', ['Chest']),
        // week of 09-21 skipped
        entry('2026-09-29', ['Chest']),
      ],
      TODAY,
      4
    );
    expect(result.weeklyStreak).toEqual({ current: 1, longest: 2 });
  });

  it('does not break the streak for a current week with no workout yet', () => {
    const result = buildTrainingConsistency(
      [
        entry('2026-09-10', ['Chest']),
        entry('2026-09-17', ['Chest']),
        entry('2026-09-24', ['Chest']),
      ],
      TODAY,
      4
    );
    expect(result.weeklyStreak).toEqual({ current: 3, longest: 3 });
  });

  it('breaks the streak when last week was empty too', () => {
    const result = buildTrainingConsistency(
      [entry('2026-09-10', ['Chest'])],
      TODAY,
      4
    );
    expect(result.weeklyStreak).toEqual({ current: 0, longest: 1 });
  });

  it('totals working sets per muscle for this and last week, without warmups', () => {
    const result = buildTrainingConsistency(
      [
        entry('2026-09-29', ['Chest', 'Triceps'], 4, 2),
        entry('2026-10-01', ['Chest'], 3),
        entry('2026-09-22', ['Chest'], 5),
        entry('2026-09-10', ['Chest'], 9),
      ],
      TODAY,
      4
    );
    expect(result.muscleSets.thisWeek).toEqual({ Chest: 7, Triceps: 4 });
    expect(result.muscleSets.lastWeek).toEqual({ Chest: 5 });
  });
});

describe('reportService.getTrainingConsistency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads 26 weeks back from the Monday of this week and drops synced calorie rows', async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      first_day_of_week: 1,
    } as never);
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([
      entry('2026-10-01', ['Chest']),
      { ...entry('2026-10-02', ['Chest']), exercise_name: 'Active Calories' },
    ]);

    const result = await reportService.getTrainingConsistency(USER, USER);

    expect(reportRepository.getExerciseEntries).toHaveBeenCalledWith(
      USER,
      '2026-04-06',
      '2026-10-02'
    );
    expect(result.weeks).toHaveLength(26);
    expect(result.trainingDays).toEqual(['2026-10-01']);
  });

  it("starts the weeks on the account's first day of the week", async () => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      first_day_of_week: 0,
    } as never);
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([]);

    const result = await reportService.getTrainingConsistency(USER, USER);

    // 2026-10-02 is a Friday; its Sunday-first week starts 2026-09-27.
    expect(reportRepository.getExerciseEntries).toHaveBeenCalledWith(
      USER,
      '2026-04-05',
      '2026-10-02'
    );
    expect(result.firstDayOfWeek).toBe(0);
    expect(result.weeks[result.weeks.length - 1]!.weekStart).toBe('2026-09-27');
  });
});

describe('reportService.getStrengthVolume', () => {
  beforeEach(() => {
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      first_day_of_week: 1,
    } as never);
    vi.mocked(reportRepository.getBodyWeightReadings).mockResolvedValue([]);
    vi.mocked(reportRepository.getRecoveryReadings).mockResolvedValue([]);
  });

  it('builds this/last week volume from entries and reads only', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([
      {
        ...entry('2026-09-29', ['Chest'], 12),
        exercise_modality: 'weight_reps',
      },
      {
        ...entry('2026-09-30', ['Chest'], 3),
        exercise_name: 'Active Calories',
      },
    ] as never);
    const result = await reportService.getStrengthVolume(USER, USER);
    expect(result.range).toEqual({ min: 10, max: 20 });
    expect(result.thisWeekStart).toBe('2026-09-28');
    expect(result.muscles[0]).toMatchObject({
      muscle: 'Chest',
      thisWeek: 12,
      thisWeekStatus: 'inRange',
    });
    expect(result.deload.status).toBe('notEnoughData');
    expect(reportRepository.getExerciseEntries).toHaveBeenCalledWith(
      USER,
      '2026-08-24',
      '2026-10-02'
    );
    vi.useRealTimers();
  });

  it('does not count a plan-prefilled workout nobody has started', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([
      { ...entry('2026-09-29', ['Chest'], 12), exercise_source: 'Manual' },
      {
        ...entry('2026-09-30', ['Chest'], 12),
        exercise_source: 'Workout Plan',
        edited: false,
        session: null,
      },
    ] as never);
    const result = await reportService.getStrengthVolume(USER, USER);
    expect(result.muscles[0]).toMatchObject({ muscle: 'Chest', thisWeek: 12 });
    vi.useRealTimers();
  });
});

describe('filterEntriesByModality (#3516)', () => {
  const lift = {
    ...entry('2026-10-01', ['Chest']),
    exercise_modality: 'weight_reps',
    exercise_category: 'strength',
  };
  // A walk synced from a watch: category Other, no sets.
  const walk = {
    entry_date: '2026-10-02',
    exercise_name: 'Walk',
    exercise_category: 'Other',
    exercise_modality: null,
    sets: [],
  };
  const run = {
    entry_date: '2026-10-03',
    exercise_name: 'Run',
    exercise_category: 'cardio',
    exercise_modality: 'duration_distance',
    sets: [{ set_type: 'normal', duration: 1800, distance: 5 }],
  };

  it('keeps everything for all', () => {
    expect(filterEntriesByModality([lift, walk, run], 'all')).toHaveLength(3);
  });

  it('counts only lifting for strength, so a walk or a run does not mark a strength day', () => {
    expect(filterEntriesByModality([lift, walk, run], 'strength')).toEqual([
      lift,
    ]);
  });

  it('counts the walk and the run, not the lift, for cardio', () => {
    expect(filterEntriesByModality([lift, walk, run], 'cardio')).toEqual([
      walk,
      run,
    ]);
  });

  it('treats a duration-only cardio workout as cardio but keeps a strength hold', () => {
    const elliptical = {
      entry_date: '2026-10-05',
      exercise_name: 'Elliptical',
      exercise_category: 'Cardio',
      exercise_modality: 'duration',
      sets: [{ set_type: 'normal', duration: 1800 }],
    };
    const plank = {
      entry_date: '2026-10-06',
      exercise_name: 'Plank',
      exercise_category: 'strength',
      exercise_modality: 'duration',
      sets: [{ set_type: 'normal', duration: 60 }],
    };
    const timedOther = {
      entry_date: '2026-10-07',
      exercise_name: 'Workout',
      exercise_category: 'Other',
      exercise_modality: 'duration',
      sets: [{ set_type: 'normal', duration: 2400 }],
    };
    const stretching = {
      entry_date: '2026-10-08',
      exercise_name: 'Hamstring stretch',
      exercise_category: 'Stretching',
      exercise_modality: 'weight_reps',
      sets: [{ set_type: 'normal', reps: 1 }],
    };
    // A first Google Health or Fitbit run: category Other, so the derived
    // modality is weight_reps, with one set holding only a time and distance.
    const syncedRun = {
      entry_date: '2026-10-09',
      exercise_name: 'Running',
      exercise_category: 'Other',
      exercise_modality: 'weight_reps',
      sets: [{ set_type: 'normal', duration: 1500, distance: 4 }],
    };
    const all = [elliptical, plank, timedOther, stretching, syncedRun];
    expect(filterEntriesByModality(all, 'strength')).toEqual([plank]);
    expect(filterEntriesByModality(all, 'cardio')).toEqual([
      elliptical,
      timedOther,
      stretching,
      syncedRun,
    ]);
  });

  it('gives a streak and training days from strength only', () => {
    const strengthOnly = buildTrainingConsistency(
      filterEntriesByModality([lift, walk, run], 'strength'),
      '2026-10-04'
    );
    expect(strengthOnly.trainingDays).toEqual(['2026-10-01']);
  });
});

describe('training consistency query', () => {
  it('defaults to every workout', () => {
    expect(trainingConsistencyQuerySchema.parse({}).modality).toBe('all');
  });

  it('accepts strength and cardio and refuses anything else', () => {
    expect(
      trainingConsistencyQuerySchema.parse({ modality: 'strength' }).modality
    ).toBe('strength');
    expect(
      trainingConsistencyQuerySchema.safeParse({ modality: 'yoga' }).success
    ).toBe(false);
  });
});

describe('reportService.getTrainingConsistency by modality (#3516)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-02T12:00:00Z'));
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      first_day_of_week: 1,
    } as never);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves out a walk-only day under strength', async () => {
    vi.mocked(reportRepository.getExerciseEntries).mockResolvedValue([
      {
        ...entry('2026-10-01', ['Chest']),
        exercise_modality: 'weight_reps',
        exercise_category: 'strength',
      },
      {
        entry_date: '2026-09-30',
        exercise_name: 'Walk',
        exercise_category: 'Other',
        sets: [],
      },
    ] as never);

    const strength = await reportService.getTrainingConsistency(
      USER,
      USER,
      'strength'
    );
    const all = await reportService.getTrainingConsistency(USER, USER);

    expect(strength.trainingDays).toEqual(['2026-10-01']);
    expect(all.trainingDays).toEqual(['2026-09-30', '2026-10-01']);
  });
});
