import { describe, expect, it } from 'vitest';
import {
  computeSleepScore,
  midSleepSpreadMinutes,
  sleepScoreOf,
  sleepScoreSourceOf,
  SLEEP_NEED_FLOOR_HOURS,
} from '@workspace/shared';

const HOUR = 3600;
const regular = [180, 185, 175, 190, 182]; // mid-sleep about 03:00

describe('computeSleepScore', () => {
  it('scores a full, regular, undisturbed night near 100', () => {
    const result = computeSleepScore(
      {
        timeAsleepSeconds: 8.25 * HOUR,
        inBedSeconds: 8.6 * HOUR,
        awakeSeconds: 10 * 60,
        awakeCount: 1,
        stages: {
          deepSeconds: 1.4 * HOUR,
          remSeconds: 1.8 * HOUR,
          lightSeconds: 5 * HOUR,
        },
        midSleepMinutes: 182,
      },
      { needHours: 8.25, previousMidSleepMinutes: regular }
    );
    expect(result.score).toBeGreaterThanOrEqual(95);
    expect(result.parts.map((p) => p.key)).toEqual([
      'duration',
      'regularity',
      'interruptions',
      'stages',
    ]);
  });

  it('scores duration against the need and never penalises long sleep', () => {
    const short = computeSleepScore(
      { timeAsleepSeconds: 5 * HOUR },
      { needHours: 8 }
    );
    const long = computeSleepScore(
      { timeAsleepSeconds: 11 * HOUR },
      { needHours: 8 }
    );
    expect(short.score).toBeLessThan(40);
    expect(long.score).toBe(100);
  });

  it('floors the need so a low stored need cannot make short sleep score full', () => {
    const result = computeSleepScore(
      { timeAsleepSeconds: 5 * HOUR },
      { needHours: 4 }
    );
    expect(result.needHours).toBe(SLEEP_NEED_FLOOR_HOURS);
    expect(result.score).toBeLessThan(60);
  });

  it('drops a part with no data and rescales the rest', () => {
    const result = computeSleepScore(
      { timeAsleepSeconds: 8 * HOUR },
      { needHours: 8 }
    );
    const dropped = result.parts.filter((p) => p.score === null);
    expect(dropped.map((p) => p.key).sort()).toEqual(
      ['interruptions', 'regularity', 'stages'].sort()
    );
    expect(result.score).toBe(100);
  });

  it('ignores a light-only night as stage data', () => {
    const result = computeSleepScore(
      {
        timeAsleepSeconds: 8 * HOUR,
        stages: { deepSeconds: 0, remSeconds: 0, lightSeconds: 8 * HOUR },
      },
      { needHours: 8 }
    );
    expect(result.parts.find((p) => p.key === 'stages')?.score).toBeNull();
  });

  it('marks down an irregular schedule', () => {
    const irregular = computeSleepScore(
      { timeAsleepSeconds: 8 * HOUR, midSleepMinutes: 180 },
      { needHours: 8, previousMidSleepMinutes: [60, 300, 120, 360, 30] }
    );
    const steady = computeSleepScore(
      { timeAsleepSeconds: 8 * HOUR, midSleepMinutes: 180 },
      { needHours: 8, previousMidSleepMinutes: regular }
    );
    expect(irregular.score).toBeLessThan(steady.score as number);
    expect(irregular.parts.find((p) => p.key === 'regularity')?.score).toBe(0);
  });

  it('needs three earlier nights before regularity counts', () => {
    const result = computeSleepScore(
      { timeAsleepSeconds: 8 * HOUR, midSleepMinutes: 180 },
      { needHours: 8, previousMidSleepMinutes: [180, 200] }
    );
    expect(result.parts.find((p) => p.key === 'regularity')?.score).toBeNull();
  });

  it('marks down awake time and many awakenings, and falls back to efficiency', () => {
    const restless = computeSleepScore({
      timeAsleepSeconds: 7 * HOUR,
      awakeSeconds: 90 * 60,
      awakeCount: 9,
    });
    expect(restless.parts.find((p) => p.key === 'interruptions')?.score).toBe(
      0
    );
    const byEfficiency = computeSleepScore({
      timeAsleepSeconds: 6.3 * HOUR,
      inBedSeconds: 7.7 * HOUR,
    });
    const interruptions = byEfficiency.parts.find(
      (p) => p.key === 'interruptions'
    )?.score;
    expect(interruptions).not.toBeNull();
    expect(interruptions).toBeGreaterThan(40);
    expect(interruptions).toBeLessThan(70);
  });

  it('has no score without time asleep', () => {
    expect(computeSleepScore({ timeAsleepSeconds: 0 }).score).toBeNull();
  });

  it('skips regularity for naps under 3 hours', () => {
    const result = computeSleepScore(
      { timeAsleepSeconds: 90 * 60, midSleepMinutes: 840 },
      { previousMidSleepMinutes: [180, 185, 175] }
    );
    expect(result.parts.find((p) => p.key === 'regularity')?.score).toBeNull();
  });
});

describe('interruptions without awake data', () => {
  it('treats 0 awake time and 0 awakenings as not reported, as Withings sends', () => {
    const result = computeSleepScore({
      timeAsleepSeconds: 6.3 * HOUR,
      inBedSeconds: 7.7 * HOUR,
      awakeSeconds: 0,
      awakeCount: 0,
    });
    const interruptions = result.parts.find((p) => p.key === 'interruptions');
    // Falls back to efficiency (82%), not a full score for "no interruptions".
    expect(interruptions?.score).toBeGreaterThan(40);
    expect(interruptions?.score).toBeLessThan(70);
    const noBed = computeSleepScore({
      timeAsleepSeconds: 7 * HOUR,
      awakeSeconds: 0,
      awakeCount: 0,
    });
    expect(
      noBed.parts.find((p) => p.key === 'interruptions')?.score
    ).toBeNull();
  });
});

describe('midSleepSpreadMinutes', () => {
  it('treats times either side of midnight as close together', () => {
    const spread = midSleepSpreadMinutes([1430, 10, 1425, 15]);
    expect(spread).not.toBeNull();
    expect(spread as number).toBeLessThan(30);
  });

  it('is null with fewer than two times', () => {
    expect(midSleepSpreadMinutes([100])).toBeNull();
  });
});

describe('sleepScoreOf', () => {
  it("headlines the device's own score and falls back to Sparky's", () => {
    expect(sleepScoreOf({ sleep_score: 85, sparky_sleep_score: 78 })).toBe(85);
    expect(
      sleepScoreSourceOf({ sleep_score: 85, sparky_sleep_score: 78 })
    ).toBe('device');
    expect(sleepScoreOf({ sleep_score: null, sparky_sleep_score: 78 })).toBe(
      78
    );
    expect(
      sleepScoreSourceOf({ sleep_score: null, sparky_sleep_score: 78 })
    ).toBe('sparky');
  });

  it('treats 0 as no score, the placeholder several sources send', () => {
    expect(sleepScoreOf({ sleep_score: 0, sparky_sleep_score: 78 })).toBe(78);
    expect(
      sleepScoreOf({ sleep_score: '0', sparky_sleep_score: null })
    ).toBeNull();
    expect(sleepScoreSourceOf({})).toBeNull();
  });
});
