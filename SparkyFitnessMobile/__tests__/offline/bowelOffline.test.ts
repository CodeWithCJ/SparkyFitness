import type { BowelDaySummaryResponse } from '@workspace/shared';
import {
  localBowelMovement,
  overlayBowelDay,
} from '../../src/offline/bowelOffline';
import { BOWEL_LOG } from '../../src/offline/wellnessQueue';
import type { OutboxRow } from '../../src/offline/types';
import { bowelReminderDate } from '../../src/services/bowelReminderService';

const saved: BowelDaySummaryResponse = {
  entry_date: '2026-03-07',
  count: 0,
  no_movement: true,
  last: localBowelMovement(
    { entry_date: '2026-03-05', occurred_at: '2026-03-05T08:00:00.000Z' },
    'stored'
  ),
  days_since_last: 2,
  last_7_days_count: 1,
  week: [
    { date: '2026-03-05', count: 1, no_movement: false },
    { date: '2026-03-06', count: 0, no_movement: false },
    { date: '2026-03-07', count: 0, no_movement: true },
  ],
  entries: [],
};

const row = (entryDate: string, entityId: string, payload: object) =>
  ({
    kind: BOWEL_LOG,
    entityId,
    entryDate,
    payload,
    createdAt: Date.parse(`${entryDate}T09:00:00.000Z`),
  }) as unknown as OutboxRow;

describe('overlayBowelDay', () => {
  it('shows a waiting movement and drops the no movement mark', () => {
    const day = overlayBowelDay(saved, [
      row('2026-03-07', 'a', {
        create: { entry_date: '2026-03-07', bristol_type: 4 },
      }),
    ]);
    expect(day.count).toBe(1);
    expect(day.no_movement).toBe(false);
    expect(day.entries[0].bristol_type).toBe(4);
    expect(day.last?.entry_date).toBe('2026-03-07');
    expect(day.days_since_last).toBe(0);
    expect(day.last_7_days_count).toBe(2);
  });

  it("counts another day's waiting movement in the week", () => {
    const day = overlayBowelDay(saved, [
      row('2026-03-06', 'b', { create: { entry_date: '2026-03-06' } }),
    ]);
    expect(day.entries).toHaveLength(0);
    expect(day.week[1].count).toBe(1);
    expect(day.no_movement).toBe(true);
    expect(day.days_since_last).toBe(1);
  });
});

describe('bowelReminderDate', () => {
  const now = new Date(2026, 2, 7, 12, 0);

  it('is 09:00 the set number of days after the last logged day', () => {
    expect(bowelReminderDate('2026-03-07', 2, now, 'UTC')).toEqual(
      new Date(2026, 2, 9, 9, 0)
    );
  });

  it('moves to the next 09:00 when that has passed', () => {
    expect(bowelReminderDate('2026-03-01', 2, now, 'UTC')).toEqual(
      new Date(2026, 2, 8, 9, 0)
    );
  });
});
