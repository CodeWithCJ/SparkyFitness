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

  it('never averages sources: a carried-forward reading loses to a fresh one, in any row order', () => {
    const rows = [
      // garmin read 40 on the 20th and 52 on the 21st; withings has nothing new
      // on the 21st, so its row only repeats the 40 it carried forward.
      { entry_date: '2026-11-20', vo2_max: 40, source_provider: 'withings' },
      { entry_date: '2026-11-20', vo2_max: 40, source_provider: 'garmin' },
      { entry_date: '2026-11-21', vo2_max: 40, source_provider: 'withings' },
      { entry_date: '2026-11-21', vo2_max: 52, source_provider: 'garmin' },
    ];
    const expected = [
      { day: '2026-11-20', value: 40 },
      { day: '2026-11-21', value: 52 },
    ];
    expect(dailyVo2MaxReadings([], rows)).toEqual(expected);
    expect(dailyVo2MaxReadings([], [...rows].reverse())).toEqual(expected);
  });

  it('breaks a tie between fresh readings by source name, not row order', () => {
    const rows = [
      { entry_date: '2026-11-21', vo2_max: 52, source_provider: 'garmin' },
      { entry_date: '2026-11-21', vo2_max: 40, source_provider: 'withings' },
    ];
    expect(dailyVo2MaxReadings([], rows)).toEqual([
      { day: '2026-11-21', value: 52 },
    ]);
    expect(dailyVo2MaxReadings([], [...rows].reverse())).toEqual([
      { day: '2026-11-21', value: 52 },
    ]);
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

  it("reads the range endpoint's real row shape (date / timestamp, no entry_date)", () => {
    expect(
      dailyVo2MaxReadings(
        [
          {
            category_id: 'c1',
            date: '2026-11-20',
            hour: 8,
            value: '46',
            timestamp: '2026-11-20T08:00:00.000Z',
          },
          {
            category_id: 'c1',
            date: '2026-11-20',
            hour: 18,
            value: '48',
            timestamp: '2026-11-20T18:00:00.000Z',
          },
        ] as never,
        []
      )
    ).toEqual([{ day: '2026-11-20', value: 48 }]);
  });

  it('skips a row with no day instead of failing the whole chart', () => {
    expect(
      dailyVo2MaxReadings(
        [
          { value: '50' },
          { entry_date: null, date: null, value: '51' },
          { date: '2026-11-20', value: '47' },
        ],
        [{ vo2_max: 44 } as never, { entry_date: '2026-11-19', vo2_max: 43 }]
      )
    ).toEqual([
      { day: '2026-11-19', value: 43 },
      { day: '2026-11-20', value: 47 },
    ]);
  });
});
