import { describe, expect, it } from 'vitest';
import { pickGarminHeartRateZones } from '../services/garminHeartRateZoneImport.js';

const entry = (sport: string, overrides: Record<string, unknown> = {}) => ({
  sport,
  trainingMethod: 'HR_MAX',
  maxHeartRateUsed: 190,
  restingHeartRateUsed: 52,
  zone1Floor: 95,
  zone2Floor: 114,
  zone3Floor: 133,
  zone4Floor: 152,
  zone5Floor: 171,
  ...overrides,
});

describe('pickGarminHeartRateZones', () => {
  it('prefers running zones over the default profile', () => {
    const picked = pickGarminHeartRateZones([
      entry('DEFAULT'),
      entry('RUNNING', { maxHeartRateUsed: 192, zone1Floor: 96 }),
    ]);
    expect(picked).toEqual({
      sport: 'RUNNING',
      max_heart_rate: 192,
      resting_heart_rate: 52,
      custom_floors: [96, 114, 133, 152, 171],
    });
  });

  it('falls back to the default profile, then any sport with usable floors', () => {
    expect(
      pickGarminHeartRateZones([entry('CYCLING'), entry('DEFAULT')])?.sport
    ).toBe('DEFAULT');
    expect(pickGarminHeartRateZones([entry('CYCLING')])?.sport).toBe('CYCLING');
  });

  it('skips an entry whose floors are missing or not ascending', () => {
    expect(
      pickGarminHeartRateZones([
        entry('RUNNING', { zone3Floor: null }),
        entry('DEFAULT', { zone4Floor: 100 }),
      ])
    ).toBeNull();
    expect(
      pickGarminHeartRateZones([
        entry('RUNNING', { zone3Floor: null }),
        entry('DEFAULT'),
      ])?.sport
    ).toBe('DEFAULT');
  });

  it('drops a max or resting heart rate outside the allowed range', () => {
    const picked = pickGarminHeartRateZones([
      entry('DEFAULT', { maxHeartRateUsed: 40, restingHeartRateUsed: null }),
    ]);
    expect(picked?.max_heart_rate).toBeNull();
    expect(picked?.resting_heart_rate).toBeNull();
  });

  it('returns null for anything that is not a list of entries', () => {
    expect(pickGarminHeartRateZones(undefined)).toBeNull();
    expect(pickGarminHeartRateZones([])).toBeNull();
    expect(pickGarminHeartRateZones([null, 3])).toBeNull();
  });
});
