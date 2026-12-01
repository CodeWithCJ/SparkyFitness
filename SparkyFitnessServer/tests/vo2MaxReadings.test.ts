import { describe, expect, it } from 'vitest';
import { dailyVo2MaxReadings } from '@workspace/shared';

describe('dailyVo2MaxReadings', () => {
  it('keeps one reading per day, oldest first, and drops empty or invalid ones', () => {
    expect(
      dailyVo2MaxReadings(undefined, [
        { entry_date: '2026-11-20', vo2_max: 46.5 },
        { entry_date: '2026-09-01', vo2_max: 44 },
        { entry_date: '2026-10-01', vo2_max: null },
        { entry_date: '2026-10-02', vo2_max: 0 },
        { entry_date: '2026-10-03', vo2_max: '45.5' },
      ])
    ).toEqual([
      { day: '2026-09-01', value: 44 },
      { day: '2026-10-03', value: 45.5 },
      { day: '2026-11-20', value: 46.5 },
    ]);
    expect(dailyVo2MaxReadings(undefined, undefined)).toEqual([]);
  });

  it('never averages sources: a stale carried-forward reading is not mixed into a fresh one', () => {
    expect(
      dailyVo2MaxReadings(
        [],
        [
          { entry_date: '2026-11-21', vo2_max: 52 },
          { entry_date: '2026-11-21', vo2_max: 40 },
        ]
      )
    ).toEqual([{ day: '2026-11-21', value: 52 }]);
  });

  it('prefers the phone reading on a day that has both', () => {
    expect(
      dailyVo2MaxReadings(
        [{ entry_date: '2026-11-20', value: '47' }],
        [
          { entry_date: '2026-11-20', vo2_max: 44 },
          { entry_date: '2026-11-19', vo2_max: 43 },
        ]
      )
    ).toEqual([
      { day: '2026-11-19', value: 43 },
      { day: '2026-11-20', value: 47 },
    ]);
  });

  it('takes the latest custom reading of a day', () => {
    expect(
      dailyVo2MaxReadings(
        [
          {
            entry_date: '2026-11-20',
            entry_timestamp: '2026-11-20T18:00:00Z',
            value: 48,
          },
          {
            entry_date: '2026-11-20',
            entry_timestamp: '2026-11-20T08:00:00Z',
            value: 46,
          },
          { entry_date: '2026-11-20', value: 0 },
        ],
        []
      )
    ).toEqual([{ day: '2026-11-20', value: 48 }]);
  });
});
