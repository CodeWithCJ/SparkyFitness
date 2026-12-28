import { vi, beforeEach, describe, expect, it } from 'vitest';
import { addDays, percentMaxFloors } from '@workspace/shared';

const m = vi.hoisted(() => ({
  buildReadiness: vi.fn(),
  getReadinessHeadline: vi.fn(),
  getTrainingLoadSessions: vi.fn(),
  getWorkoutClocks: vi.fn(),
  resolveZonesForUser: vi.fn(),
  getSleepEntries: vi.fn(),
  explainSleepScore: vi.fn(),
  getHealthMetricSamples: vi.fn(),
  saveWalkingLoads: vi.fn(),
}));

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../services/reportService.js', () => ({
  default: {
    buildReadiness: m.buildReadiness,
    getReadinessHeadline: m.getReadinessHeadline,
  },
}));
vi.mock('../models/reportRepository.js', () => ({
  default: {
    getTrainingLoadSessions: m.getTrainingLoadSessions,
    getWorkoutClocks: m.getWorkoutClocks,
  },
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: m.resolveZonesForUser },
}));
vi.mock('../models/sleepRepository.js', () => ({
  default: { getSleepEntriesByUserIdAndDateRange: m.getSleepEntries },
}));
vi.mock('../models/sleepScoreRepository.js', () => ({
  explainSleepScore: m.explainSleepScore,
}));
vi.mock('../models/genericHealthRepository.js', () => ({
  getHealthMetricSamples: m.getHealthMetricSamples,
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

import { clearWalkingLoadMemory } from '../services/walkingLoadCache.js';
import {
  getDailyScores,
  getDailyScoresRange,
} from '../services/dailyScoresService.js';

const DAY = '2026-11-02';

const readiness = (score: number | null) => ({
  score,
  level: score === null ? 'noData' : 'high',
  factors: {},
  weakest: null,
});

beforeEach(() => {
  vi.clearAllMocks();
  clearWalkingLoadMemory();
  m.buildReadiness.mockResolvedValue(readiness(72));
  m.getReadinessHeadline.mockResolvedValue({ score: 72 });
  m.getTrainingLoadSessions.mockResolvedValue([]);
  m.getWorkoutClocks.mockResolvedValue([]);
  m.resolveZonesForUser.mockResolvedValue({ floors: percentMaxFloors(190) });
  m.getHealthMetricSamples.mockResolvedValue([]);
  m.getSleepEntries.mockResolvedValue([]);
  m.explainSleepScore.mockResolvedValue(null);
});

describe('getDailyScores', () => {
  it('has nothing to say about a day with no data', async () => {
    const result = await getDailyScores('u1', DAY);
    expect(result.date).toBe(DAY);
    expect(result.strain.status).toBe('noData');
    expect(result.strain.score).toBeNull();
    expect(result.sleep.status).toBe('noData');
  });

  it('counts a lifting session by its sets and says when effort was assumed', async () => {
    m.getTrainingLoadSessions.mockResolvedValue([
      {
        day: DAY,
        durationMinutes: 60,
        avgHeartRate: null,
        zoneSeconds: null,
        muscularLoad: 240,
        effortAssumed: true,
      },
    ]);
    const { strain } = await getDailyScores('u1', DAY);
    expect(strain.components.muscular).toBe(240);
    expect(strain.components.cardio).toBe(0);
    expect(strain.effortAssumed).toBe(true);
    expect(strain.score).toBeGreaterThan(0);
    expect(strain.status).toBe('learning');
  });

  it('leaves heart rate inside a workout out of the all-day load', async () => {
    const at = (minute: number, bpm: number) => ({
      t: new Date(Date.UTC(2026, 10, 2, 10, minute)).toISOString(),
      bpm,
    });
    // 10:00 to 10:20 at zone 3, all inside a workout that started at 10:00.
    m.getHealthMetricSamples.mockResolvedValue([
      {
        metric: 'heart_rate',
        entry_date: DAY,
        samples: [0, 5, 10, 15, 20].map((minute) => at(minute, 125)),
      },
    ]);
    m.getWorkoutClocks.mockResolvedValue([
      {
        entry_date: DAY,
        entry_time: '09:59:00',
        record_timezone: 'UTC',
        duration_minutes: 30,
      },
    ]);
    const { strain } = await getDailyScores('u1', DAY);
    expect(strain.components.allDay).toBe(0);

    m.getWorkoutClocks.mockResolvedValue([]);
    const outside = await getDailyScores('u1', DAY);
    expect(outside.strain.components.allDay).toBeGreaterThan(0);
  });

  it('credits brisk walking from steps, taking the provider with the most steps', async () => {
    const at = (minute: number) =>
      new Date(Date.UTC(2026, 10, 2, 12, minute)).toISOString();
    m.getHealthMetricSamples.mockImplementation(
      async (_u: string, _a: string, metric: string) =>
        metric === 'steps'
          ? [
              {
                metric: 'steps',
                entry_date: DAY,
                source_provider: 'garmin',
                samples: [{ t: at(0), steps: 1650, seconds: 900 }],
              },
              {
                metric: 'steps',
                entry_date: DAY,
                source_provider: 'SparkyFitness Mobile',
                samples: Array.from({ length: 20 }, (_, minute) => ({
                  t: at(minute),
                  steps: 115,
                  seconds: 60,
                })),
              },
            ]
          : []
    );
    const { strain } = await getDailyScores('u1', DAY);
    expect(strain.briskWalkingMinutes).toBe(20);
    // 20 minutes x zone 2 = 40; walking is not capped.
    expect(strain.components.allDay).toBe(40);
    expect(strain.level).not.toBe('noData');
    expect(strain.score).toBeGreaterThan(0);
  });

  it('counts past walking days toward the hardest-day reference', async () => {
    // 30 past days of 300 minutes at 120 steps a minute (600 points a day).
    const walkingDay = (day: string) => ({
      metric: 'steps',
      entry_date: day,
      source_provider: 'garmin',
      samples: Array.from({ length: 20 }, (_, block) => ({
        t: `${day}T${String(8 + Math.floor(block / 4)).padStart(2, '0')}:${String((block % 4) * 15).padStart(2, '0')}:00.000Z`,
        steps: 1800,
        seconds: 900,
      })),
    });
    const past = Array.from({ length: 30 }, (_, i) =>
      walkingDay(addDays(DAY, -(i + 1)))
    );
    m.getHealthMetricSamples.mockImplementation(
      async (_u: string, _a: string, metric: string) =>
        metric === 'steps' ? [...past, walkingDay(DAY)] : []
    );
    const { strain } = await getDailyScores('u1', DAY);
    expect(strain.anchor).toBe(600);
    expect(strain.components.allDay).toBe(600);
    expect(strain.score).toBe(100);
    expect(strain.status).toBe('ok');
  });

  it("headlines the device's own sleep score and keeps Sparky's beside it", async () => {
    m.getSleepEntries.mockResolvedValue([
      {
        id: 's1',
        entry_date: DAY,
        bedtime: '2026-11-01T23:00:00Z',
        wake_time: '2026-11-02T07:00:00Z',
        duration_in_seconds: 8 * 3600,
        time_asleep_in_seconds: 7.5 * 3600,
        sleep_score: 84,
        sparky_sleep_score: 78,
        source: 'Oura',
      },
    ]);
    m.explainSleepScore.mockResolvedValue({
      score: 78,
      needHours: 8,
      parts: [{ key: 'duration', weight: 45, score: 90, points: 40 }],
    });
    const { sleep } = await getDailyScores('u1', DAY);
    expect(sleep.score).toBe(84);
    expect(sleep.scoreSource).toBe('device');
    expect(sleep.sparkyScore).toBe(78);
    expect(sleep.deviceScore).toBe(84);
    expect(sleep.source).toBe('Oura');
    expect(sleep.parts).toHaveLength(1);
  });

  it("falls back to Sparky's score when the source gave none", async () => {
    m.getSleepEntries.mockResolvedValue([
      {
        id: 's2',
        entry_date: DAY,
        bedtime: '2026-11-01T23:00:00Z',
        duration_in_seconds: 8 * 3600,
        time_asleep_in_seconds: 7.5 * 3600,
        sleep_score: null,
        sparky_sleep_score: 78,
        source: 'Health Connect',
      },
    ]);
    m.explainSleepScore.mockResolvedValue({
      score: 78,
      needHours: 8,
      parts: [],
    });
    const { sleep } = await getDailyScores('u1', DAY);
    expect(sleep.score).toBe(78);
    expect(sleep.scoreSource).toBe('sparky');
    expect(sleep.deviceScore).toBeNull();
  });

  it('headlines the stored sparky_sleep_score instead of recomputing on read', async () => {
    m.getSleepEntries.mockResolvedValue([
      {
        id: 's3',
        entry_date: DAY,
        bedtime: '2026-11-01T23:00:00Z',
        duration_in_seconds: 8 * 3600,
        time_asleep_in_seconds: 7.5 * 3600,
        sleep_score: null,
        sparky_sleep_score: 74,
        source: 'Health Connect',
      },
    ]);
    m.explainSleepScore.mockResolvedValue({
      score: 82,
      needHours: 7,
      parts: [{ key: 'duration', weight: 45, score: 100, points: 45 }],
    });
    const { sleep } = await getDailyScores('u1', DAY);
    expect(sleep.score).toBe(74);
    expect(sleep.sparkyScore).toBe(74);
    expect(sleep.parts).toHaveLength(1);
  });

  it('shares a walk that crosses midnight, less the workout after it', async () => {
    const before = addDays(DAY, -1);
    // 23:30 to 00:30 brisk, with a workout from 00:15 on.
    m.getHealthMetricSamples.mockImplementation(
      async (_u: string, _a: string, metric: string) =>
        metric === 'steps'
          ? [
              {
                metric: 'steps',
                entry_date: before,
                source_provider: 'garmin',
                samples: [
                  { t: `${before}T23:30:00.000Z`, steps: 7200, seconds: 3600 },
                ],
              },
            ]
          : []
    );
    m.getWorkoutClocks.mockResolvedValue([
      {
        entry_date: DAY,
        entry_time: '00:15:00',
        record_timezone: 'UTC',
        duration_minutes: 30,
      },
    ]);
    const first = await getDailyScores('u1', before);
    const second = await getDailyScores('u1', DAY);
    expect(first.strain.briskWalkingMinutes).toBe(30);
    expect(second.strain.briskWalkingMinutes).toBe(15);
  });

  it('reads past steps once, then only the day itself', async () => {
    await getDailyScores('u1', DAY);
    const stepReads = () =>
      m.getHealthMetricSamples.mock.calls.filter((c) => c[2] === 'steps');
    expect(stepReads()).toHaveLength(2);
    m.getHealthMetricSamples.mockClear();
    await getDailyScores('u1', DAY);
    expect(stepReads()).toEqual([
      ['u1', 'u1', 'steps', addDays(DAY, -1), addDays(DAY, 1)],
    ]);
  });

  it('still scores when the walking history cannot be saved', async () => {
    m.saveWalkingLoads.mockRejectedValueOnce(new Error('db down'));
    m.getTrainingLoadSessions.mockResolvedValue([
      {
        day: DAY,
        durationMinutes: 60,
        avgHeartRate: null,
        zoneSeconds: null,
        muscularLoad: 240,
        effortAssumed: false,
      },
    ]);
    const { strain } = await getDailyScores('u1', DAY);
    expect(strain.score).toBeGreaterThan(0);
  });

  it('a failing recovery read leaves the other scores', async () => {
    m.buildReadiness.mockRejectedValue(new Error('boom'));
    const result = await getDailyScores('u1', DAY);
    expect(result.recovery.score).toBeNull();
    expect(result.recovery.status).toBe('noData');
    expect(result.strain.status).toBe('noData');
  });

  it('reports a recovery still learning the usual range', async () => {
    m.buildReadiness.mockResolvedValue({
      ...readiness(null),
      learning: ['hrv'],
    });
    const { recovery } = await getDailyScores('u1', DAY);
    expect(recovery.status).toBe('learning');
  });

  describe('getDailyScoresRange', () => {
    it('scores every day of the range, each against its own history', async () => {
      const start = addDays(DAY, -2);
      // A brisk 30-minute walk on the first day only.
      m.getHealthMetricSamples.mockImplementation(
        async (_u: string, _a: string, metric: string) =>
          metric === 'steps'
            ? [
                {
                  metric: 'steps',
                  entry_date: start,
                  source_provider: 'garmin',
                  samples: [
                    { t: `${start}T12:00:00.000Z`, steps: 1800, seconds: 900 },
                    { t: `${start}T12:15:00.000Z`, steps: 1800, seconds: 900 },
                  ],
                },
              ]
            : []
      );
      m.getSleepEntries.mockResolvedValue([
        {
          id: 's1',
          entry_date: DAY,
          bedtime: '2026-11-01T23:00:00Z',
          duration_in_seconds: 8 * 3600,
          sleep_score: null,
          sparky_sleep_score: 77,
          source: 'healthkit',
        },
      ]);
      const result = await getDailyScoresRange('u1', start, DAY);
      expect(result.days.map((d) => d.date)).toEqual([
        start,
        addDays(DAY, -1),
        DAY,
      ]);
      expect(result.days[0].strain.score).toBeGreaterThan(0);
      // A day with nothing is "no data", never 0.
      expect(result.days[1].strain).toEqual({ score: null, status: 'noData' });
      expect(result.days[2].sleep).toEqual({
        score: 77,
        scoreSource: 'sparky',
      });
      expect(result.days[0].sleep).toEqual({ score: null, scoreSource: null });
      expect(result.days[2].recovery).toEqual({ score: 72, status: 'ok' });
      // Recovery is worked out once per day; Strain and Sleep read the range once.
      expect(m.getReadinessHeadline).toHaveBeenCalledTimes(3);
      expect(m.buildReadiness).not.toHaveBeenCalled();
      expect(m.getTrainingLoadSessions).toHaveBeenCalledTimes(1);
      expect(m.getSleepEntries).toHaveBeenCalledTimes(1);
    });

    it('says when a day of the range is still learning', async () => {
      m.getReadinessHeadline.mockResolvedValue({
        score: null,
        learning: ['hrv'],
      });
      const result = await getDailyScoresRange('u1', DAY, DAY);
      expect(result.days[0].recovery).toEqual({
        score: null,
        status: 'learning',
      });
    });

    it('leaves a failed part empty instead of failing the range', async () => {
      m.getReadinessHeadline.mockRejectedValue(new Error('boom'));
      const result = await getDailyScoresRange('u1', DAY, DAY);
      expect(result.days[0].recovery).toEqual({
        score: null,
        status: 'noData',
      });
    });
  });
});
