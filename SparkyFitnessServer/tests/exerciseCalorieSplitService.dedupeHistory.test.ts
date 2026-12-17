import { beforeEach, describe, expect, it, vi } from 'vitest';
import exerciseEntryRepository from '../models/exerciseEntry.js';
import preferenceRepository from '../models/preferenceRepository.js';
import calorieRuleHistoryRepository from '../models/calorieRuleHistoryRepository.js';
import {
  annotateUserExerciseSessions,
  getDedupedDailyExerciseCalorieSplits,
} from '../services/exerciseCalorieSplitService.js';

vi.mock('../models/exerciseEntry.js', () => ({
  default: {
    getDailyExerciseCalorieSplitRange: vi.fn(),
    getExerciseCalorieEntryRowsRange: vi.fn(),
  },
}));
vi.mock('../models/preferenceRepository.js', () => ({
  default: { getUserPreferences: vi.fn() },
}));
vi.mock('../models/calorieRuleHistoryRepository.js', () => ({
  default: { getCalorieRuleHistory: vi.fn() },
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

const USER = 'user-1';

const row = (
  id: string,
  entry_date: string,
  source: string,
  entry_time: string,
  calories_burned: number
) => ({
  id,
  entry_date,
  entry_time,
  duration_minutes: 30,
  calories_burned,
  calories_applied: null,
  source,
  exercise_name: 'Run',
  category: null,
  exercise_preset_entry_id: null,
  steps: 0,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
    calorie_burn_dedup_mode: 'prefer_wearable',
  } as never);
  vi.mocked(
    calorieRuleHistoryRepository.getCalorieRuleHistory
  ).mockResolvedValue([
    { effective_date: '-infinity', calorie_burn_dedup_mode: 'off' },
    {
      effective_date: '2026-12-17',
      calorie_burn_dedup_mode: 'prefer_wearable',
    },
  ] as never);
});

describe('date-effective calorie-burn deduplication', () => {
  it('uses the history mode on each day of a range', async () => {
    vi.mocked(
      exerciseEntryRepository.getExerciseCalorieEntryRowsRange
    ).mockResolvedValue([
      row('manual-old', '2026-12-10', 'manual', '10:00', 200),
      row('garmin-old', '2026-12-10', 'garmin', '10:10', 240),
      row('manual-new', '2026-12-17', 'manual', '10:00', 200),
      row('garmin-new', '2026-12-17', 'garmin', '10:10', 240),
    ]);

    const splits = await getDedupedDailyExerciseCalorieSplits(
      USER,
      '2026-12-10',
      '2026-12-17'
    );

    expect(
      splits.map((split) => [split.entry_date, split.other_calories])
    ).toEqual([
      ['2026-12-10', 440],
      ['2026-12-17', 240],
    ]);
    expect(
      exerciseEntryRepository.getDailyExerciseCalorieSplitRange
    ).not.toHaveBeenCalled();
  });

  it('keeps the fast grouped query when every day in the range is off', async () => {
    vi.mocked(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).mockResolvedValue([
      { effective_date: '-infinity', calorie_burn_dedup_mode: 'off' },
    ] as never);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      calorie_burn_dedup_mode: 'off',
    } as never);
    vi.mocked(
      exerciseEntryRepository.getDailyExerciseCalorieSplitRange
    ).mockResolvedValue([
      {
        entry_date: '2026-12-10',
        active_calories: 0,
        other_calories: 440,
        activity_steps: 0,
      },
    ]);

    const splits = await getDedupedDailyExerciseCalorieSplits(
      USER,
      '2026-12-10',
      '2026-12-10'
    );

    expect(splits[0].other_calories).toBe(440);
    expect(
      exerciseEntryRepository.getExerciseCalorieEntryRowsRange
    ).not.toHaveBeenCalled();
  });

  it('checks only the range start and history change days and chunks wide ranges', async () => {
    const getRows = vi.mocked(
      exerciseEntryRepository.getExerciseCalorieEntryRowsRange
    );
    getRows.mockImplementation(async (_userId, startDate, endDate) =>
      startDate <= '2026-12-17' && endDate >= '2026-12-17'
        ? [
            row('manual-new', '2026-12-17', 'manual', '10:00', 200),
            row('garmin-new', '2026-12-17', 'garmin', '10:10', 240),
          ]
        : []
    );

    const splits = await getDedupedDailyExerciseCalorieSplits(
      USER,
      '2026-11-01',
      '2026-12-31'
    );

    expect(splits.map((split) => split.entry_date)).toEqual(['2026-12-17']);
    expect(getRows.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['2026-11-01', '2026-12-01'],
      ['2026-12-02', '2026-12-31'],
    ]);
  });

  it('annotates a selected day with that day’s recorded mode', async () => {
    const sessions = [
      {
        type: 'individual',
        id: 'manual',
        name: 'Run',
        entry_date: '2026-12-10',
        entry_time: '10:00',
        duration_minutes: 30,
        calories_burned: 200,
        source: 'manual',
      },
      {
        type: 'individual',
        id: 'garmin',
        name: 'Run',
        entry_date: '2026-12-10',
        entry_time: '10:10',
        duration_minutes: 30,
        calories_burned: 240,
        source: 'garmin',
      },
    ] as never;

    const counted = (
      items: Awaited<ReturnType<typeof annotateUserExerciseSessions>>
    ) =>
      items.map(
        (session) => (session as { calorie_counted?: boolean }).calorie_counted
      );

    const historical = await annotateUserExerciseSessions(
      USER,
      sessions,
      '2026-12-10'
    );
    expect(counted(historical)).toEqual([undefined, undefined]);

    const current = await annotateUserExerciseSessions(
      USER,
      sessions,
      '2026-12-17'
    );
    expect(counted(current)).toEqual([false, true]);
    expect(
      calorieRuleHistoryRepository.getCalorieRuleHistory
    ).toHaveBeenCalledWith(USER, '2026-12-17', '2026-12-17');
  });
});
