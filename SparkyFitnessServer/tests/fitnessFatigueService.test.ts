import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../config/logging.js', () => ({ log: vi.fn() }));
vi.mock('../utils/timezoneLoader.js', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../models/reportRepository.js', () => ({
  default: {
    getTrainingLoadSessions: vi.fn(),
    getReadinessVitals: vi.fn(),
  },
}));
vi.mock('../models/userRepository.js', () => ({
  default: { getUserProfile: vi.fn() },
}));
vi.mock('../services/heartRateZoneService.js', () => ({
  default: { resolveZonesForUser: vi.fn() },
}));
vi.mock('../models/sleepScienceRepository.js', () => ({
  default: { getDailyNeed: vi.fn() },
}));
vi.mock('../models/measurementRepository.js', () => ({ default: {} }));
vi.mock('../models/preferenceRepository.js', () => ({ default: {} }));
vi.mock('../models/medicationRepository.js', () => ({ default: {} }));
vi.mock('../models/medicationEntryRepository.js', () => ({ default: {} }));
vi.mock('../models/symptomRepository.js', () => ({ default: {} }));
vi.mock('../models/injectionRepository.js', () => ({ default: {} }));
vi.mock('../models/titrationRepository.js', () => ({ default: {} }));
vi.mock('../services/goalService.js', () => ({ default: {} }));
vi.mock('../services/bmrService.js', () => ({ default: {} }));
vi.mock('../services/sleepAnalyticsService.js', () => ({ default: {} }));
vi.mock('../services/customNutrientService.js', () => ({ default: {} }));
vi.mock('../services/walkingLoadService.js', () => ({
  getDailyWalkingLoads: vi.fn(),
}));

import reportRepository from '../models/reportRepository.js';
import userRepository from '../models/userRepository.js';
import heartRateZoneService from '../services/heartRateZoneService.js';
import sleepScienceRepository from '../models/sleepScienceRepository.js';
import { addDays, CURVE_DAYS, WARMUP_DAYS } from '@workspace/shared';
import { getDailyWalkingLoads } from '../services/walkingLoadService.js';
import {
  getFitnessFatigue,
  getRecoveryScore,
} from '../services/reportService.js';

const repo = vi.mocked(reportRepository);
const users = vi.mocked(userRepository);
const sleep = vi.mocked(sleepScienceRepository);
const zones = vi.mocked(heartRateZoneService);

const noVitals = {
  sleepHours: null,
  restingHeartRate: null,
  hrv: null,
  respiration: null,
  skinTemperature: null,
};
/** Seven nights of HRV sitting in the person's usual range. */
const usualHrv = {
  current: 60,
  lastNight: 60,
  recentNights: 7,
  baseline: 60,
  spread: 0.1,
  nights: 40,
};

describe('getFitnessFatigue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    users.getUserProfile.mockResolvedValue(null);
    zones.resolveZonesForUser.mockResolvedValue({
      floors: [95, 114, 133, 152, 171],
    } as Awaited<ReturnType<typeof zones.resolveZonesForUser>>);
    sleep.getDailyNeed.mockResolvedValue(null);
    repo.getTrainingLoadSessions.mockResolvedValue([]);
    repo.getReadinessVitals.mockResolvedValue(noVitals);
    vi.mocked(getDailyWalkingLoads).mockResolvedValue([]);
  });

  it('reports no data and no score for someone with nothing logged', async () => {
    const result = await getFitnessFatigue('u1', 'u1');
    expect(result.fitnessFatigue.status).toBe('noData');
    expect(result.readiness).toMatchObject({ score: null, level: 'noData' });
  });

  it('reads the 90-day window plus the warm-up and the baseline range from the repository', async () => {
    await getFitnessFatigue('u1', 'u1');
    const [, start, end] = repo.getTrainingLoadSessions.mock.calls[0]!;
    const days =
      (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) /
      86_400_000;
    expect(days).toBe(CURVE_DAYS + WARMUP_DAYS - 1);
    const [, today, yesterday, baselineStart] =
      repo.getReadinessVitals.mock.calls[0]!;
    expect(yesterday < today).toBe(true);
    expect(baselineStart < yesterday).toBe(true);
  });

  it('builds the curve from walking too, over the same window as the workouts', async () => {
    const days: string[] = [];
    vi.mocked(getDailyWalkingLoads).mockImplementation(
      async (_user, start, end) => {
        days.push(start, end);
        // A big walking week and nothing logged.
        return Array.from({ length: 7 }, (_, i) => ({
          day: addDays(end, -i),
          load: 200,
        }));
      }
    );
    const result = await getFitnessFatigue('u1', 'u1');
    const [, start, end] = repo.getTrainingLoadSessions.mock.calls[0]!;
    expect(days).toEqual([start, end]);
    expect(result.fitnessFatigue.status).not.toBe('noData');
    expect(result.fitnessFatigue.today?.load).toBe(200);
    // A sudden week of walking is fatigue before it is fitness.
    expect(result.fitnessFatigue.today!.fatigue).toBeGreaterThan(
      result.fitnessFatigue.today!.fitness
    );
  });

  it("scores sleep against the person's own sleep need", async () => {
    sleep.getDailyNeed.mockResolvedValue({ total_need: '6' });
    repo.getReadinessVitals.mockResolvedValue({ ...noVitals, sleepHours: 6 });
    const result = await getFitnessFatigue('u1', 'u1');
    expect(result.readiness.factors.sleep).toBe(100);
  });

  it('falls back to the default need when no daily need is stored', async () => {
    repo.getReadinessVitals.mockResolvedValue({ ...noVitals, sleepHours: 4 });
    const result = await getFitnessFatigue('u1', 'u1');
    // 4 of the default 8.25 hours, the default Sleep Science uses too.
    expect(result.readiness.factors.sleep).toBe(48);
  });
});

describe('getRecoveryScore', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    users.getUserProfile.mockResolvedValue(null);
    zones.resolveZonesForUser.mockResolvedValue({
      floors: [95, 114, 133, 152, 171],
    } as Awaited<ReturnType<typeof zones.resolveZonesForUser>>);
    repo.getTrainingLoadSessions.mockResolvedValue([]);
    vi.mocked(getDailyWalkingLoads).mockResolvedValue([]);
  });

  it('scores the morning of the given day against the need it is given', async () => {
    repo.getReadinessVitals.mockResolvedValue({
      ...noVitals,
      sleepHours: 6,
      hrv: usualHrv,
    });
    const score = await getRecoveryScore('user-1', '2026-11-04', 8);
    // HRV in range (0.45 at 100) and 6 of the 8 hours needed (0.25 at 75).
    expect(score).toBe(91);
    expect(repo.getReadinessVitals).toHaveBeenCalledWith(
      'user-1',
      '2026-11-04',
      // The last seven nights, and the 60 before them as the usual.
      '2026-10-29',
      '2026-08-30'
    );
    // The caller's need wins over the stored one, which it is replacing.
    expect(sleep.getDailyNeed).not.toHaveBeenCalled();
  });

  it('is null from sleep alone, without HRV or resting heart rate', async () => {
    repo.getReadinessVitals.mockResolvedValue({ ...noVitals, sleepHours: 8 });
    expect(await getRecoveryScore('user-1', '2026-11-04', 8)).toBeNull();
  });

  it('is null with no sleep, vitals or training to go on', async () => {
    repo.getReadinessVitals.mockResolvedValue(noVitals);
    expect(await getRecoveryScore('user-1', '2026-11-04', 8)).toBeNull();
  });
});
