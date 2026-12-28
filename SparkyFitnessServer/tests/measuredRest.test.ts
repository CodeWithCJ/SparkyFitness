import { describe, expect, it } from 'vitest';
import { measuredRestSeconds } from '@workspace/shared';

const at = (time: string) => `2026-12-26T${time}Z`;

const first = { completed_at: at('10:00:00.000'), started_at: null };
const second = {
  completed_at: at('10:03:00.000'),
  started_at: at('10:02:10.000'),
};
const third = {
  completed_at: at('10:06:00.000'),
  started_at: at('10:05:00.400'),
};

describe('measuredRestSeconds (#2840)', () => {
  it('runs from the completion of a set to the start of the next one', () => {
    const sets = [first, second, third];
    expect(measuredRestSeconds(first, sets)).toBe(130);
    expect(measuredRestSeconds(second, sets)).toBe(120);
  });

  it('follows the order the sets were completed in, not the list order', () => {
    // A superset lists exercise A's sets before B's, but they alternate.
    const a1 = first;
    const b1 = {
      completed_at: at('10:01:00.000'),
      started_at: at('10:00:12.000'),
    };
    const a2 = second;
    const sets = [a1, a2, b1];
    expect(measuredRestSeconds(a1, sets)).toBe(12);
    expect(measuredRestSeconds(b1, sets)).toBe(70);
  });

  it('is null after the last set and for a set that was not completed', () => {
    const open = { completed_at: null, started_at: at('10:09:00.000') };
    const sets = [first, second, open];
    expect(measuredRestSeconds(second, sets)).toBeNull();
    expect(measuredRestSeconds(open, sets)).toBeNull();
  });

  it('is null when the next set has no start, and never skips past it', () => {
    const noStart = { completed_at: at('10:03:00.000'), started_at: null };
    const olderServer = { completed_at: at('10:03:00.000') };
    expect(measuredRestSeconds(first, [first, noStart, third])).toBeNull();
    expect(measuredRestSeconds(first, [first, olderServer, third])).toBeNull();
  });

  it('is null when the next set started before this one was completed', () => {
    const overlapping = {
      completed_at: at('10:03:00.000'),
      started_at: at('09:59:30.000'),
    };
    expect(measuredRestSeconds(first, [first, overlapping])).toBeNull();
  });

  it('shows a start right at the completion as 0', () => {
    const immediate = {
      completed_at: at('10:01:00.000'),
      started_at: at('10:00:00.000'),
    };
    expect(measuredRestSeconds(first, [first, immediate])).toBe(0);
  });

  it('is null when sets were completed at the same instant', () => {
    const twin = { completed_at: first.completed_at, started_at: null };
    expect(measuredRestSeconds(first, [first, twin, second])).toBeNull();
    const secondTwin = { completed_at: second.completed_at, started_at: null };
    expect(measuredRestSeconds(first, [first, second, secondTwin])).toBeNull();
  });

  it('matches times written with an offset, as the report session has them', () => {
    // json_build_object prints timestamptz in the database's time zone.
    const sessionSets = [
      { completed_at: '2026-12-26T11:00:00+01:00', started_at: null },
      {
        completed_at: '2026-12-26T11:03:00+01:00',
        started_at: '2026-12-26T11:02:10+01:00',
      },
    ];
    expect(measuredRestSeconds(first, sessionSets)).toBe(130);
  });

  it('ignores unreadable times', () => {
    expect(
      measuredRestSeconds({ completed_at: 'soon' }, [first, second])
    ).toBeNull();
  });
});
