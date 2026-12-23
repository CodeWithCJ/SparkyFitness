import { formatDayLabelWithOtherYear } from '../../src/utils/dayLabel';

describe('formatDayLabelWithOtherYear', () => {
  it('leaves out the year for a day in the same year', () => {
    expect(formatDayLabelWithOtherYear('2026-12-06', '2026-12-21')).not.toMatch(
      /2026/
    );
  });

  it('adds the year for a day in another year', () => {
    expect(formatDayLabelWithOtherYear('2027-01-07', '2026-12-21')).toMatch(
      /2027/
    );
    expect(formatDayLabelWithOtherYear('2025-12-31', '2026-01-01')).toMatch(
      /2025/
    );
  });
});
