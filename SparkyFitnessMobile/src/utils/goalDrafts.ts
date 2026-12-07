/**
 * A nullable goal (a ceiling that can be unset) is edited as a blank field:
 * blank is "no limit" and an explicit "0" is a zero ceiling.
 */
export const nullableGoalToDraft = (
  value: number | null | undefined
): string =>
  value === null || value === undefined ? '' : String(Number(value.toFixed(2)));

export const draftToNullableGoal = (text: string): number | null =>
  text.trim() === '' ? null : Number(text.replace(',', '.'));
