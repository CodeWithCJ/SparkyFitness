import { describe, expect, it } from 'vitest';
import {
  addDays,
  computeBedtimeGuidance,
  type BedtimeNight,
} from '@workspace/shared';

// 2026-10-22 is a Thursday, so tonight's wake-up is on a Friday.
const TODAY = '2026-10-22';

function nights(
  count: number,
  overrides: Partial<BedtimeNight> = {},
  newest = TODAY
): BedtimeNight[] {
  return Array.from({ length: count }, (_, index) => ({
    day: addDays(newest, -index),
    bedHour: 23,
    wakeHour: 6.5,
    inBedHours: 7.5,
    asleepHours: 7.5 - 20 / 60,
    ...overrides,
  }));
}

const guide = (list: BedtimeNight[], needHours = 8.25, date = TODAY) =>
  computeBedtimeGuidance({ date, today: TODAY, needHours, nights: list });

describe('computeBedtimeGuidance', () => {
  it('holds the suggestion to 45 minutes before the usual bedtime', () => {
    // 06:30 - 8 h 15 - 20 min is 21:55, more than 45 min before 23:00.
    expect(guide(nights(14))).toEqual({
      suggestedBedtime: '22:15',
      wakeTime: '06:30',
      settlingMinutes: 20,
      limitApplied: true,
      nightsUsed: 14,
      // Two Fridays in 14 nights: too few to use on their own.
      reason: 'overall_wake',
    });
  });

  it('suggests wake less need less settling when that is a small step', () => {
    const result = guide(nights(14, { bedHour: 22.25 }));
    expect(result.suggestedBedtime).toBe('21:55');
    expect(result.limitApplied).toBe(false);
  });

  it('never holds back a suggestion later than the usual bedtime', () => {
    const result = guide(nights(14, { bedHour: 20 }));
    expect(result.suggestedBedtime).toBe('21:55');
    expect(result.limitApplied).toBe(false);
  });

  it('works across midnight', () => {
    const list = nights(14, { wakeHour: 9 }).map((night, index) => ({
      ...night,
      bedHour: index % 2 === 0 ? 23.75 : 0.25,
    }));
    // 09:00 - 8 h - 20 min is 00:40; the usual bedtime is midnight.
    const result = guide(list, 8);
    expect(result.suggestedBedtime).toBe('00:40');
    expect(result.limitApplied).toBe(false);
    // A longer need is held to 45 minutes before midnight.
    expect(guide(list, 10).suggestedBedtime).toBe('23:15');
  });

  it('gives no time with fewer than 7 recent nights', () => {
    const result = guide([
      ...nights(6),
      // Older nights don't make up the number.
      ...nights(20, {}, addDays(TODAY, -14)),
    ]);
    expect(result).toMatchObject({
      suggestedBedtime: null,
      wakeTime: null,
      nightsUsed: 6,
      reason: 'not_enough_nights',
    });
  });

  it('uses the wake time of tomorrow’s weekday from 3 samples', () => {
    const list = nights(28).map((night) =>
      // Fridays.
      ['2026-10-16', '2026-10-09', '2026-10-02'].includes(night.day)
        ? { ...night, wakeHour: 5.5 }
        : night
    );
    expect(guide(list)).toMatchObject({
      wakeTime: '05:30',
      reason: 'weekday_wake',
    });
  });

  it('falls back to the overall wake time with under 3 samples', () => {
    const result = guide(nights(10, { wakeHour: 7 }));
    expect(result).toMatchObject({
      wakeTime: '07:00',
      reason: 'overall_wake',
    });
  });

  it('keeps settling time between 0 and 60 minutes', () => {
    expect(guide(nights(14, { inBedHours: 9 })).settlingMinutes).toBe(60);
    expect(guide(nights(14, { asleepHours: 8 })).settlingMinutes).toBe(0);
    expect(guide(nights(14, { asleepHours: null })).settlingMinutes).toBe(0);
  });

  it('keeps the recent window on real nights for a night still ahead', () => {
    const result = guide(nights(7, {}, addDays(TODAY, -7)), 8, '2026-10-24');
    expect(result.nightsUsed).toBe(7);
  });
});
