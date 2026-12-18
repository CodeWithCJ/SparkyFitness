import {
  draftToNullableGoal,
  nullableGoalToDraft,
} from '../../src/utils/goalDrafts';

describe('nullable goal drafts', () => {
  it('keeps an unset goal blank and a zero goal as "0"', () => {
    expect(nullableGoalToDraft(null)).toBe('');
    expect(nullableGoalToDraft(undefined)).toBe('');
    expect(nullableGoalToDraft(0)).toBe('0');
    expect(nullableGoalToDraft(25)).toBe('25');
  });

  it('saves a cleared field as null and an explicit zero as 0', () => {
    expect(draftToNullableGoal('')).toBeNull();
    expect(draftToNullableGoal('  ')).toBeNull();
    expect(draftToNullableGoal('0')).toBe(0);
    expect(draftToNullableGoal('12,5')).toBe(12.5);
  });
});
