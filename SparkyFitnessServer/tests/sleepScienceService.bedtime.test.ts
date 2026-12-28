import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays, bedtimeGuidanceResponseSchema } from '@workspace/shared';
import { getBedtime } from '../services/sleepScienceService.js';
import sleepScienceRepository from '../models/sleepScienceRepository.js';
import reportRepository from '../models/reportRepository.js';
import preferenceRepository from '../models/preferenceRepository.js';
import heartRateZoneService from '../services/heartRateZoneService.js';

vi.mock('../models/sleepScienceRepository');
vi.mock('../models/reportRepository');
vi.mock('../models/preferenceRepository');
vi.mock('../services/heartRateZoneService');
vi.mock('../services/reportService.js', () => ({
  getRecoveryScore: vi.fn().mockResolvedValue(null),
}));
vi.mock('../utils/timezoneLoader', () => ({
  loadUserTimezone: vi.fn().mockResolvedValue('UTC'),
}));
vi.mock('../config/logging', () => ({
  log: vi.fn(),
}));

const TODAY = '2026-10-22';

/** A night from 23:00 to 06:30, filed under the day it ended. */
function night(index: number, asleepHours: number) {
  const day = addDays(TODAY, -index);
  return {
    date: day,
    sleepDurationHours: '7.5',
    timeAsleepHours: String(asleepHours),
    sleepStartTimestampGMT: String(Date.parse(`${addDays(day, -1)}T23:00:00Z`)),
    sleepEndTimestampGMT: String(Date.parse(`${day}T06:30:00Z`)),
  };
}

describe('getBedtime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`));
    vi.mocked(sleepScienceRepository.getSleepProfile).mockResolvedValue({
      baseline_sleep_need: '7.5',
    });
    vi.mocked(sleepScienceRepository.getSleepHistory).mockResolvedValue(
      Array.from({ length: 14 }, (_, index) => night(index, 7))
    );
    vi.mocked(reportRepository.getTrainingLoadSessions).mockResolvedValue([]);
    vi.mocked(heartRateZoneService.resolveZonesForUser).mockResolvedValue({
      floors: [95, 114, 133, 152, 171],
    } as never);
    vi.mocked(preferenceRepository.getUserPreferences).mockResolvedValue({
      target_bedtime: '22:30:00',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers in the shared contract and counts sleep debt once', async () => {
    const result = await getBedtime('user-1', TODAY);
    expect(bedtimeGuidanceResponseSchema.parse(result)).toEqual(result);
    // Every night is 0.5 h short, so the need is 7.5 + 0.5 x 0.25 = 7.63 h.
    expect(result.sleepNeedHours).toBe(7.63);
    // 06:30 - 7 h 37.5 min - 30 min = 22:22.5, a tie that rounds later.
    expect(result).toMatchObject({
      suggestedBedtime: '22:25',
      wakeTime: '06:30',
      settlingMinutes: 30,
      nightsNeeded: 7,
      targetBedtime: '22:30',
    });
  });

  it('writes nothing, also for a night ahead', async () => {
    await getBedtime('user-1', addDays(TODAY, 2));
    expect(sleepScienceRepository.upsertDailyNeed).not.toHaveBeenCalled();
  });

  it('counts today’s training towards tonight', async () => {
    await getBedtime('user-1', TODAY);
    expect(reportRepository.getTrainingLoadSessions).toHaveBeenCalledWith(
      'user-1',
      TODAY,
      TODAY
    );
  });
});
