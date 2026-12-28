import { nutritionDayReason, type CompletenessStatus } from '@workspace/shared';
const date = '2026-12-01';
const today = '2026-12-02';
function food(
  explicitStatus: CompletenessStatus | null,
  derivedHasEntries = true
) {
  return {
    date,
    categories: [
      { category: 'food' as const, explicitStatus, derivedHasEntries },
    ],
  };
}
describe('eligibility for historical intake averages', () => {
  it('requires a finished day and a log even with a manual confirmation', () => {
    expect(
      nutritionDayReason(today, today, 2000, 2000, 50, food('complete'))
    ).toBe('unfinished');
    expect(
      nutritionDayReason(date, today, 0, 2000, 0, food('complete', false))
    ).toBe('unlogged');
    expect(nutritionDayReason(date, today, 0, 2000, 0, food(null))).toBe(
      'included'
    );
  });
  it('honors manual decisions before the optional goal fraction', () => {
    expect(
      nutritionDayReason(date, today, 200, 2000, 50, food('complete'))
    ).toBe('included');
    expect(
      nutritionDayReason(date, today, 2200, 2000, 0, food('partial'))
    ).toBe('partial');
    expect(nutritionDayReason(date, today, 500, 2000, 0)).toBe('included');
    expect(nutritionDayReason(date, today, 999, 2000, 50)).toBe('belowGoal');
    expect(nutritionDayReason(date, today, 1000, 2000, 50)).toBe('included');
    expect(nutritionDayReason(date, today, 1, null, 50)).toBe('included');
  });
});
