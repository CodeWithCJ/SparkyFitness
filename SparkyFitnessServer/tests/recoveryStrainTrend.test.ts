import { recoveryStrainTrend } from '@workspace/shared';
import { describe, expect, it } from 'vitest';

describe('recoveryStrainTrend', () => {
  it('joins by calendar date, preserving zero scores and gaps in either series', () => {
    expect(
      recoveryStrainTrend(
        [
          { day: '2026-10-24', score: 0 },
          { day: '2026-10-25', score: null },
          { day: '2026-10-26', score: 52 },
        ],
        [
          { date: '2026-10-26', strain: { score: 0 } },
          { date: '2026-10-23', strain: { score: 99 } },
          { date: '2026-10-25', strain: { score: 48 } },
        ]
      )
    ).toEqual([
      { day: '2026-10-24', recovery: 0, strain: null },
      { day: '2026-10-25', recovery: null, strain: 48 },
      { day: '2026-10-26', recovery: 52, strain: 0 },
    ]);
  });
});
