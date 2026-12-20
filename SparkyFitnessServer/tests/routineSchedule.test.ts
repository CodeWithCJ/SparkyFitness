import { describe, expect, it } from 'vitest';
import {
  addDays,
  isRoutineDueOn,
  routineRule,
  routineStreak,
  upcomingRoutineReminders,
  updateCustomCategoriesRequestSchema,
  type RoutineCategoryLike,
} from '@workspace/shared';

const dailyRoutine: RoutineCategoryLike = {
  id: 'r-daily',
  is_routine: true,
  schedule_type: 'daily',
};

describe('routineRule', () => {
  it('returns null for a category that is not a routine', () => {
    expect(routineRule({ id: 'c1', is_routine: false })).toBeNull();
    expect(routineRule({ id: 'c2' })).toBeNull();
  });

  it('maps routine columns onto the medication schedule rule', () => {
    expect(
      routineRule({
        id: 'r1',
        is_routine: true,
        schedule_type: 'specific_days',
        schedule_days_of_week: [1, 3, 5],
        schedule_start_date: '2026-06-20',
      })
    ).toEqual({
      schedule_type_id: 'specific_days',
      days_of_week: [1, 3, 5],
      interval_days: null,
      start_date: '2026-06-20',
    });
  });

  it('treats a routine with no schedule as daily', () => {
    expect(routineRule({ id: 'r1', is_routine: true })).toEqual({
      schedule_type_id: 'daily',
      days_of_week: null,
      interval_days: null,
      start_date: null,
    });
  });
});

describe('isRoutineDueOn', () => {
  it('is false for a non-routine', () => {
    expect(isRoutineDueOn({ id: 'c1', is_routine: false }, '2026-06-22')).toBe(
      false
    );
  });

  it('is due every day for a daily schedule or no schedule', () => {
    expect(isRoutineDueOn(dailyRoutine, '2026-06-22')).toBe(true);
    expect(isRoutineDueOn({ id: 'r2', is_routine: true }, '2026-06-23')).toBe(
      true
    );
  });

  it('checks weekdays for a specific-days schedule', () => {
    const routine: RoutineCategoryLike = {
      id: 'r-mon-wed-fri',
      is_routine: true,
      schedule_type: 'specific_days',
      schedule_days_of_week: [1, 3, 5],
    };
    expect(isRoutineDueOn(routine, '2026-06-22')).toBe(true); // Monday
    expect(isRoutineDueOn(routine, '2026-06-23')).toBe(false); // Tuesday
    expect(isRoutineDueOn(routine, '2026-06-24')).toBe(true); // Wednesday
  });

  it('checks the interval and start date for an every-n-days schedule', () => {
    const routine: RoutineCategoryLike = {
      id: 'r-every-3',
      is_routine: true,
      schedule_type: 'every_n_days',
      schedule_interval_days: 3,
      schedule_start_date: '2026-06-20',
    };
    expect(isRoutineDueOn(routine, '2026-06-19')).toBe(false);
    expect(isRoutineDueOn(routine, '2026-06-20')).toBe(true);
    expect(isRoutineDueOn(routine, '2026-06-21')).toBe(false);
    expect(isRoutineDueOn(routine, '2026-06-23')).toBe(true);
  });
});

describe('routineStreak', () => {
  it('counts today when done and walking back over consecutive days', () => {
    const done = new Set(['2026-06-24', '2026-06-25', '2026-06-26']);
    expect(routineStreak(done, dailyRoutine, '2026-06-26')).toBe(3);
  });

  it('starts at yesterday when today is not done yet', () => {
    const done = new Set(['2026-06-24', '2026-06-25', '2026-06-26']);
    expect(routineStreak(done, dailyRoutine, '2026-06-27')).toBe(3);
  });

  it('breaks the streak on a due day that was not done', () => {
    const done = new Set(['2026-06-24', '2026-06-26']);
    expect(routineStreak(done, dailyRoutine, '2026-06-26')).toBe(1);
  });

  it('skips days the routine is not due', () => {
    const routine: RoutineCategoryLike = {
      id: 'r-mon-wed-fri',
      is_routine: true,
      schedule_type: 'specific_days',
      schedule_days_of_week: [1, 3, 5],
    };
    const done = new Set(['2026-06-22', '2026-06-24', '2026-06-26']);
    expect(routineStreak(done, routine, '2026-06-26')).toBe(3);
    // Saturday: not due, so the streak still runs through Friday.
    expect(routineStreak(done, routine, '2026-06-27')).toBe(3);
  });

  it('stops at the schedule start date for every-n-days routines', () => {
    const routine: RoutineCategoryLike = {
      id: 'r-every-2',
      is_routine: true,
      schedule_type: 'every_n_days',
      schedule_interval_days: 2,
      schedule_start_date: '2026-06-20',
    };
    const done = new Set([
      '2026-06-16',
      '2026-06-18',
      '2026-06-20',
      '2026-06-22',
      '2026-06-24',
    ]);
    expect(routineStreak(done, routine, '2026-06-24')).toBe(3);
  });

  it('is zero for a non-routine', () => {
    expect(
      routineStreak(
        new Set(['2026-06-26']),
        { id: 'c1', is_routine: false },
        '2026-06-26'
      )
    ).toBe(0);
  });
});

describe('upcomingRoutineReminders', () => {
  const brush: RoutineCategoryLike = {
    id: 'brush',
    is_routine: true,
    schedule_type: 'daily',
    reminder_times: ['08:00', '21:00'],
  };
  const shave: RoutineCategoryLike = {
    id: 'shave',
    is_routine: true,
    schedule_type: 'specific_days',
    schedule_days_of_week: [1, 3, 5],
    reminder_times: ['07:30'],
  };
  const notRoutine: RoutineCategoryLike = {
    id: 'not-routine',
    is_routine: false,
    reminder_times: ['09:00'],
  };

  it('lists slots for due days only and sorts by date and time', () => {
    const reminders = upcomingRoutineReminders(
      [brush, shave, notRoutine],
      '2026-06-22',
      3
    );
    expect(reminders.map((r) => `${r.date} ${r.time} ${r.categoryId}`)).toEqual(
      [
        '2026-06-22 07:30 shave',
        '2026-06-22 08:00 brush',
        '2026-06-22 21:00 brush',
        '2026-06-23 08:00 brush',
        '2026-06-23 21:00 brush',
        '2026-06-24 07:30 shave',
        '2026-06-24 08:00 brush',
        '2026-06-24 21:00 brush',
      ]
    );
  });

  it('skips reminder times that already passed today', () => {
    const reminders = upcomingRoutineReminders([brush], '2026-06-22', 2, {
      now: { date: '2026-06-22', time: '09:00' },
    });
    expect(reminders.map((r) => `${r.date} ${r.time}`)).toEqual([
      '2026-06-22 21:00',
      '2026-06-23 08:00',
      '2026-06-23 21:00',
    ]);
  });

  it('caps the total number of reminders', () => {
    const many: RoutineCategoryLike = {
      id: 'many',
      is_routine: true,
      reminder_times: ['08:00', '12:00', '21:00'],
    };
    expect(upcomingRoutineReminders([many], '2026-06-22', 7)).toHaveLength(20);
    expect(
      upcomingRoutineReminders([many, brush], '2026-06-22', 7, { cap: 4 })
    ).toHaveLength(4);
  });
});

describe('routineStreak over long histories', () => {
  it('counts a streak longer than ten years in full', () => {
    const done = new Set<string>();
    let day = '2026-12-20';
    for (let i = 0; i < 3700; i += 1) {
      done.add(day);
      day = addDays(day, -1);
    }
    expect(
      routineStreak(done, { id: 'r', is_routine: true }, '2026-12-20')
    ).toBe(3700);
  });

  it('ends at once for a schedule that is never due', () => {
    expect(
      routineStreak(
        new Set(['2026-12-19']),
        {
          id: 'r',
          is_routine: true,
          schedule_type: 'specific_days',
          schedule_days_of_week: [],
        },
        '2026-12-20'
      )
    ).toBe(0);
  });

  it('does not walk days before the every-n-days anchor without a start date', () => {
    const started = Date.now();
    expect(
      routineStreak(
        new Set(['0100-01-01', '2019-01-01']),
        {
          id: 'r',
          is_routine: true,
          schedule_type: 'every_n_days',
          schedule_interval_days: 1,
        },
        '2019-01-01'
      )
    ).toBe(0);
    expect(Date.now() - started).toBeLessThan(250);
  });

  it('returns zero at once for an incomplete schedule with an old tick', () => {
    const started = Date.now();
    expect(
      routineStreak(
        new Set(['0100-01-01']),
        { id: 'r', is_routine: true, schedule_type: 'every_n_days' },
        '2026-12-20'
      )
    ).toBe(0);
    expect(Date.now() - started).toBeLessThan(250);
  });
});

describe('routine start date validation', () => {
  it('refuses a day that does not exist', () => {
    expect(
      updateCustomCategoriesRequestSchema.safeParse({
        schedule_start_date: '2026-02-31',
      }).success
    ).toBe(false);
    expect(
      updateCustomCategoriesRequestSchema.safeParse({
        schedule_start_date: '2026-02-28',
      }).success
    ).toBe(true);
    expect(
      updateCustomCategoriesRequestSchema.safeParse({
        schedule_start_date: null,
      }).success
    ).toBe(true);
  });
});
