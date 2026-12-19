import { beforeEach, describe, expect, it, vi } from 'vitest';

const saveSleepDeviceDetails = vi.fn();
const getSleepNightRow = vi.fn();
const getMetricSamplesAroundNight = vi.fn();
vi.mock('../models/sleepNightRepository.js', () => ({
  saveSleepDeviceDetails: (...a: unknown[]) => saveSleepDeviceDetails(...a),
  getSleepNightRow: (...a: unknown[]) => getSleepNightRow(...a),
  getMetricSamplesAroundNight: (...a: unknown[]) =>
    getMetricSamplesAroundNight(...a),
}));
vi.mock('../config/logging.js', () => ({ log: vi.fn() }));

import {
  getSleepNight,
  storeSleepDeviceDetails,
} from '../services/sleepNightService.js';

beforeEach(() => {
  vi.clearAllMocks();
  saveSleepDeviceDetails.mockResolvedValue(undefined);
  getMetricSamplesAroundNight.mockResolvedValue([]);
});

describe('storeSleepDeviceDetails', () => {
  it('stores details and series that match the contract', async () => {
    await storeSleepDeviceDetails(
      'u',
      'u',
      'sleep-1',
      { nap_seconds: 600 },
      { movement: [{ t: '2026-12-09T04:00:00Z', v: 1 }] }
    );
    expect(saveSleepDeviceDetails).toHaveBeenCalledWith(
      'u',
      'u',
      'sleep-1',
      { nap_seconds: 600 },
      { movement: [{ t: '2026-12-09T04:00:00Z', v: 1 }] }
    );
  });

  it('leaves out what does not match, and empty objects', async () => {
    await storeSleepDeviceDetails('u', 'u', 'sleep-1', { nap_seconds: -5 }, {});
    expect(saveSleepDeviceDetails).toHaveBeenCalledWith(
      'u',
      'u',
      'sleep-1',
      null,
      null
    );
  });
});

describe('getSleepNight', () => {
  it('is null for a night that is not this person’s', async () => {
    getSleepNightRow.mockResolvedValue(null);
    expect(await getSleepNight('u', 'u', 'sleep-1')).toBeNull();
    expect(getMetricSamplesAroundNight).not.toHaveBeenCalled();
  });

  it('joins the samples in the night with the stored series', async () => {
    getSleepNightRow.mockResolvedValue({
      id: 'sleep-1',
      source: 'garmin',
      bedtime: new Date('2026-12-09T03:00:00Z'),
      wake_time: '2026-12-09T11:00:00Z',
      device_details: { score_feedback: 'POSITIVE_DEEP' },
      overnight_series: {
        respiration: [{ t: '2026-12-09T04:00:00Z', v: 14 }],
        spo2: 'broken',
      },
    });
    getMetricSamplesAroundNight.mockResolvedValue([
      {
        metric: 'heart_rate',
        source_provider: 'garmin',
        samples: [
          { t: '2026-12-09T04:00:00Z', bpm: 50 },
          { t: '2026-12-09T12:00:00Z', bpm: 80 },
        ],
      },
    ]);

    const night = await getSleepNight('u', 'acting', 'sleep-1');

    expect(getMetricSamplesAroundNight).toHaveBeenCalledWith(
      'u',
      'acting',
      ['heart_rate', 'hrv', 'stress', 'body_battery'],
      new Date('2026-12-09T03:00:00Z'),
      new Date('2026-12-09T11:00:00Z')
    );
    expect(night?.details).toEqual({ score_feedback: 'POSITIVE_DEEP' });
    expect(night?.series.heart_rate).toEqual([
      { t: '2026-12-09T04:00:00.000Z', v: 50 },
    ]);
    // A stored series that no longer matches is shown as none, not an error.
    expect(night?.series.respiration).toEqual([]);
    expect(night?.series.spo2).toEqual([]);
    expect(night?.bedtime).toBe('2026-12-09T03:00:00.000Z');
  });

  it('has no details for a night without any', async () => {
    getSleepNightRow.mockResolvedValue({
      id: 'sleep-2',
      source: 'manual',
      bedtime: '2026-12-09T03:00:00Z',
      wake_time: '2026-12-09T11:00:00Z',
      device_details: null,
      overnight_series: null,
    });
    const night = await getSleepNight('u', 'u', 'sleep-2');
    expect(night?.details).toBeNull();
    expect(night?.series.movement).toEqual([]);
  });
});
