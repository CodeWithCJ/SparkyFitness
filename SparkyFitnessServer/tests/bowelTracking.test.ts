import { describe, expect, it } from 'vitest';
import {
  averageBristol,
  bowelCalendarDays,
  bowelDays,
  bristolConsistency,
  daysSinceLastMovement,
  knownBowelCount,
  needsBowelWarning,
  summarizeBowelRange,
  usualTimeWindow,
} from '@workspace/shared';

const movement = (entry_date: string, bristol_type: number | null = 4) => ({
  entry_date,
  bristol_type,
});

describe('bowel tracking rules', () => {
  it('groups the Bristol types', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(bristolConsistency)).toEqual([
      'hard',
      'hard',
      'typical',
      'typical',
      'loose',
      'loose',
      'loose',
    ]);
    expect(bristolConsistency(null)).toBeNull();
  });

  it('keeps an unlogged day apart from a day marked "no movement"', () => {
    const days = bowelDays(
      [movement('2026-03-01')],
      ['2026-03-02'],
      '2026-03-01',
      '2026-03-03'
    );
    expect(days.map(knownBowelCount)).toEqual([1, 0, null]);
  });

  it('ignores a mark on a day that has a movement', () => {
    const [day] = bowelDays(
      [movement('2026-03-01')],
      ['2026-03-01'],
      '2026-03-01',
      '2026-03-01'
    );
    expect(day).toEqual({
      date: '2026-03-01',
      count: 1,
      no_movement: false,
    });
  });

  it('averages over logged days only and counts marked runs', () => {
    const movements = [
      movement('2026-03-01', 1),
      movement('2026-03-01', 4),
      movement('2026-03-04', 7),
      movement('2026-03-05', null),
    ];
    const days = bowelDays(
      movements,
      ['2026-03-02', '2026-03-03'],
      '2026-03-01',
      '2026-03-07'
    );
    const summary = summarizeBowelRange(days, movements);
    expect(summary).toMatchObject({
      movements: 4,
      logged_days: 5,
      no_movement_days: 2,
      per_day: 0.8,
      longest_no_movement_run: 2,
      consistency: { hard: 1, typical: 1, loose: 1 },
      typed_movements: 3,
    });
    expect(averageBristol(movements)).toBe(4);
  });

  it('gives no average for a range with nothing logged', () => {
    const days = bowelDays([], [], '2026-03-01', '2026-03-03');
    expect(summarizeBowelRange(days, []).per_day).toBeNull();
    expect(averageBristol([])).toBeNull();
  });

  it('names a usual time only with enough movements, past midnight too', () => {
    expect(usualTimeWindow([7, 8, 7, 8])).toBeNull();
    expect(usualTimeWindow([7, 7, 8, 8, 20])).toMatchObject({
      start_hour: 7,
      end_hour: 9,
      count: 4,
      total: 5,
    });
    expect(usualTimeWindow([23, 0, 23, 0, 12])).toMatchObject({
      start_hour: 23,
      end_hour: 1,
    });
  });

  it('warns for blood, black or red only', () => {
    expect(needsBowelWarning({ blood: true })).toBe(true);
    expect(needsBowelWarning({ colour: 'black' })).toBe(true);
    expect(needsBowelWarning({ colour: 'red' })).toBe(true);
    expect(needsBowelWarning({ colour: 'brown', blood: false })).toBe(false);
  });

  it('counts whole days since the last movement', () => {
    expect(daysSinceLastMovement('2026-02-27', '2026-03-02')).toBe(3);
    expect(daysSinceLastMovement('2026-03-02', '2026-03-02')).toBe(0);
    expect(daysSinceLastMovement(null, '2026-03-02')).toBeNull();
  });
});

describe('bowelCalendarDays', () => {
  const movement = (bristol_type: number | null, time: string) => ({
    entry_date: '2026-03-04',
    bristol_type,
    occurred_at: `2026-03-04T${time}:00.000Z`,
  });

  it('keeps every movement in time order and pictures the most unusual', () => {
    const day = bowelCalendarDays([
      movement(4, '20:00'),
      movement(1, '07:00'),
      movement(null, '09:00'),
      movement(6, '12:00'),
    ]).get('2026-03-04');

    expect(day).toEqual({
      icon: 1,
      groups: ['hard', null, 'loose', 'typical'],
    });
  });

  it('takes the later of two equally unusual types', () => {
    const day = bowelCalendarDays([
      movement(7, '18:00'),
      movement(1, '07:00'),
    ]).get('2026-03-04');

    expect(day?.icon).toBe(7);
  });

  it('has no picture for a day without a type', () => {
    const day = bowelCalendarDays([movement(null, '07:00')]).get('2026-03-04');

    expect(day).toEqual({ icon: null, groups: [null] });
  });
});
