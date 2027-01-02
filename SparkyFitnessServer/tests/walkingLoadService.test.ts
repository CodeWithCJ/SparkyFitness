import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dayWalkingLoad, LIGHT_WALK_STEPS_PER_MINUTE } from '@workspace/shared';

const m = vi.hoisted(() => ({
  getWalkingStepsByDay: vi.fn(),
  getWorkoutClocks: vi.fn(),
  saveWalkingLoads: vi.fn(),
  log: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: m.log }));
vi.mock('../models/genericHealthRepository.js', () => ({
  getWalkingStepsByDay: m.getWalkingStepsByDay,
}));
vi.mock('../models/reportRepository.js', () => ({
  default: { getWorkoutClocks: m.getWorkoutClocks },
}));
vi.mock('../models/dailyWalkingLoadRepository.js', async () => {
  const { daysInRange } = await import('@workspace/shared');
  return {
    // Every day has steps to look at and none is saved.
    getStepRowVersions: async (_user: string, start: string, end: string) =>
      new Map(daysInRange(start, end).map((day) => [day, ['garmin@1']])),
    getStoredWalkingLoads: async () => [],
    saveWalkingLoads: m.saveWalkingLoads,
    deleteWalkingLoads: async () => {},
  };
});

import {
  clearWalkingLoadMemory,
  WALKING_LOAD_VERSION,
} from '../services/walkingLoadCache.js';
import { getDailyWalkingLoads } from '../services/walkingLoadService.js';

const at = (day: string, hour: number, minute: number) =>
  new Date(
    `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`
  ).toISOString();
const briskHalfHour = (day: string, hour: number) =>
  Array.from({ length: 30 }, (_, minute) => ({
    t: at(day, hour, minute),
    steps: 110,
    seconds: 60,
  }));

describe('getDailyWalkingLoads', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearWalkingLoadMemory();
    m.getWorkoutClocks.mockResolvedValue([]);
  });

  it('reads the steps of the range and the workouts from the day before, once each', async () => {
    m.getWalkingStepsByDay.mockResolvedValue([]);
    await getDailyWalkingLoads('u1', '2026-09-16', '2026-10-13', 'UTC');
    expect(m.getWalkingStepsByDay).toHaveBeenCalledTimes(1);
    expect(m.getWalkingStepsByDay).toHaveBeenCalledWith(
      'u1',
      '2026-09-16',
      '2026-10-13',
      LIGHT_WALK_STEPS_PER_MINUTE
    );
    expect(m.getWorkoutClocks).toHaveBeenCalledWith(
      'u1',
      '2026-09-15',
      '2026-10-14'
    );
  });

  it('gives each day the walking load Strain credits, leaving days without any out', async () => {
    const walk = briskHalfHour('2026-10-12', 9);
    m.getWalkingStepsByDay.mockResolvedValue([
      { day: '2026-10-12', totalSteps: 3300, samples: walk },
      { day: '2026-10-13', totalSteps: 500, samples: [] },
    ]);
    const loads = await getDailyWalkingLoads(
      'u1',
      '2026-10-12',
      '2026-10-13',
      'UTC'
    );
    expect(loads).toEqual([{ day: '2026-10-12', load: dayWalkingLoad(walk) }]);
    expect(loads[0]!.load).toBeGreaterThan(0);
  });

  it('never counts a walk twice with the workout it was logged as', async () => {
    m.getWalkingStepsByDay.mockResolvedValue([
      {
        day: '2026-10-12',
        totalSteps: 6600,
        samples: [
          ...briskHalfHour('2026-10-12', 9),
          ...briskHalfHour('2026-10-12', 18),
        ],
      },
    ]);
    m.getWorkoutClocks.mockResolvedValue([
      {
        entry_date: '2026-10-12',
        entry_time: '18:00:00',
        record_timezone: null,
        duration_minutes: 30,
      },
    ]);
    const [day] = await getDailyWalkingLoads(
      'u1',
      '2026-10-12',
      '2026-10-12',
      'UTC'
    );
    expect(day!.load).toBe(dayWalkingLoad(briskHalfHour('2026-10-12', 9)));
  });

  it('leaves out the minutes after midnight of a workout started the day before', async () => {
    m.getWalkingStepsByDay.mockResolvedValue([
      {
        day: '2026-10-13',
        totalSteps: 3300,
        samples: briskHalfHour('2026-10-13', 0),
      },
    ]);
    m.getWorkoutClocks.mockResolvedValue([
      {
        entry_date: '2026-10-12',
        entry_time: '23:30:00',
        record_timezone: null,
        duration_minutes: 90,
      },
    ]);
    const loads = await getDailyWalkingLoads(
      'u1',
      '2026-10-13',
      '2026-10-13',
      'UTC'
    );
    expect(loads).toEqual([]);
  });

  // A failure here means saved loads would be wrong after an update: raise
  // WALKING_LOAD_VERSION in walkingLoadCache.ts, then update these figures.
  it('pins the formula the saved loads were worked out with', () => {
    const steps = [
      { t: at('2026-10-12', 9, 0), steps: 30, seconds: 60 },
      { t: at('2026-10-12', 9, 1), steps: 70, seconds: 60 },
      { t: at('2026-10-12', 9, 2), steps: 110, seconds: 60 },
      { t: at('2026-10-12', 9, 3), steps: 1650, seconds: 900 },
    ];
    expect(WALKING_LOAD_VERSION).toBe(1);
    expect(dayWalkingLoad(steps)).toBeCloseTo(32.7, 6);
  });

  it('reads as no walking when the steps cannot be read', async () => {
    m.getWalkingStepsByDay.mockRejectedValue(new Error('db down'));
    await expect(
      getDailyWalkingLoads('u1', '2026-10-12', '2026-10-13', 'UTC')
    ).resolves.toEqual([]);
    expect(m.log).toHaveBeenCalledWith(
      'warn',
      expect.stringContaining('walking load'),
      expect.any(Error)
    );
  });
});
