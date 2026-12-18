import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSleepAnalytics } from '../services/sleepAnalyticsService.js';
import sleepRepository from '../models/sleepRepository.js';

vi.mock('../models/sleepRepository');
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

function night(stages: Array<[string, number]>) {
  const duration = stages.reduce((sum, [, seconds]) => sum + seconds, 0);
  return {
    entry_date: '2026-10-24',
    source: 'Health Connect',
    bedtime: new Date('2026-10-23T23:00:00Z'),
    wake_time: new Date(
      new Date('2026-10-23T23:00:00Z').getTime() + duration * 1000
    ),
    duration_in_seconds: duration,
    time_asleep_in_seconds: duration,
    stage_events: stages.map(([stage_type, duration_in_seconds]) => ({
      stage_type,
      duration_in_seconds,
    })),
  };
}

type Day = { stagePercentages: Record<string, number> };

describe('sleep analytics stage totals', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('puts each named stage in its own share, starting from 0', async () => {
    vi.mocked(
      sleepRepository.getSleepEntriesWithAllDetailsByUserIdAndDateRange
    ).mockResolvedValue([
      night([
        ['deep', 3600],
        ['light', 3600],
        ['rem', 3600],
        ['awake', 3600],
      ]),
    ]);
    const [day] = (await getSleepAnalytics(
      'user-1',
      '2026-10-24',
      '2026-10-24'
    )) as Day[];
    expect(day.stagePercentages).toEqual({
      deep: 25,
      light: 25,
      rem: 25,
      awake: 25,
      unspecified: 0,
    });
  });

  it('shows asleep without a stage (#4126) as unspecified, not light', async () => {
    vi.mocked(
      sleepRepository.getSleepEntriesWithAllDetailsByUserIdAndDateRange
    ).mockResolvedValue([night([['asleep', 7200]])]);
    const [day] = (await getSleepAnalytics(
      'user-1',
      '2026-10-24',
      '2026-10-24'
    )) as Day[];
    expect(day.stagePercentages.unspecified).toBe(100);
    expect(day.stagePercentages.light).toBe(0);
  });
});
