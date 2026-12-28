import {
  recoverySleepStage,
  recoveryVitalStage,
} from '../../src/utils/recoveryVitalStages';

describe('recoveryVitalStage', () => {
  const pulseRange = { low: 48, high: 56 };

  it.each([
    [44, 5],
    [43.9, 2],
    [48, 4],
    [50, 4],
    [50.1, 3],
    [56, 3],
    [59.9, 2],
    [60, 1],
  ] as const)(
    'compares resting pulse %s in the lower direction',
    (value, stage) => {
      expect(recoveryVitalStage('rhr', value, pulseRange)).toBe(stage);
    }
  );

  it.each([
    [44, 1],
    [44.1, 2],
    [48, 3],
    [53.9, 3],
    [54, 4],
    [56, 4],
    [60, 5],
    [60.1, 2],
  ] as const)('compares HRV %s in the higher direction', (value, stage) => {
    expect(recoveryVitalStage('hrv', value, pulseRange)).toBe(stage);
  });

  it.each(['resp', 'wrist'] as const)(
    'treats %s deviations in both directions alike',
    (key) => {
      const range = { low: 32, high: 36 };
      expect(recoveryVitalStage(key, 30)).toBeUndefined();
      expect(recoveryVitalStage(key, 30, range)).toBe(1);
      expect(recoveryVitalStage(key, 31, range)).toBe(2);
      expect(recoveryVitalStage(key, 32, range)).toBe(3);
      expect(recoveryVitalStage(key, 36, range)).toBe(3);
      expect(recoveryVitalStage(key, 37, range)).toBe(2);
      expect(recoveryVitalStage(key, 38, range)).toBe(1);
    }
  );

  it('allows SpO₂ above the personal range through 100%', () => {
    const range = { low: 95, high: 97 };
    expect(recoveryVitalStage('spo2', 96, range)).toBe(3);
    expect(recoveryVitalStage('spo2', 96.5, range)).toBe(4);
    expect(recoveryVitalStage('spo2', 100, range)).toBe(5);
    expect(recoveryVitalStage('spo2', 100.1, range)).toBeUndefined();
  });

  it.each([null, undefined, 0, -1, NaN, Infinity])(
    'does not classify an invalid reading of %s',
    (value) => {
      expect(recoveryVitalStage('hrv', value, pulseRange)).toBeUndefined();
    }
  );

  it.each([
    { low: 56, high: 48 },
    { low: 48, high: 48 },
    { low: NaN, high: 56 },
    { low: 48, high: Infinity },
  ])('does not classify a reading against an invalid range %j', (range) => {
    expect(recoveryVitalStage('hrv', 52, range)).toBeUndefined();
  });
});

describe('recoverySleepStage', () => {
  it.each([
    [383, 1],
    [384, 2],
    [431, 2],
    [432, 3],
    [479, 3],
    [480, 4],
    [600, 4],
  ] as const)(
    'classifies %s minutes against an eight-hour target',
    (minutes, stage) => {
      expect(recoverySleepStage(minutes, 8)).toBe(stage);
    }
  );

  it('uses the rounded minute target and requires both valid inputs', () => {
    expect(recoverySleepStage(434, 7.24)).toBe(4);
    expect(recoverySleepStage(null, 8)).toBeUndefined();
    expect(recoverySleepStage(0, 8)).toBeUndefined();
    expect(recoverySleepStage(480, undefined)).toBeUndefined();
    expect(recoverySleepStage(480, Infinity)).toBeUndefined();
  });
});
