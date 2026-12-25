/** A child account stops being one on this birthday. */
export const CHILD_ACCOUNT_ADULT_AGE = 18;

/**
 * The calendar day (`YYYY-MM-DD`) a person turns 18. Someone born on
 * 29 February turns 18 on 1 March.
 */
export function eighteenthBirthday(dateOfBirth: string): string {
  const year = Number(dateOfBirth.slice(0, 4)) + CHILD_ACCOUNT_ADULT_AGE;
  const rest = dateOfBirth.slice(5, 10);
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${String(year).padStart(4, '0')}-${rest === '02-29' && !isLeap ? '03-01' : rest}`;
}

/** True while `today` is before the person's 18th birthday. */
export function isUnderEighteen(dateOfBirth: string, today: string): boolean {
  return today < eighteenthBirthday(dateOfBirth);
}
