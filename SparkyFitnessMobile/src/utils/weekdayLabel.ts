import { getAppLocale } from '../localization';

/** A weekday's name in the app's language, 0 = Sunday. */
export const weekdayLabel = (
  day: number,
  style: 'narrow' | 'short' | 'long'
): string =>
  // 2024-01-07 was a Sunday, so day 0 is Sunday.
  new Date(2024, 0, 7 + day).toLocaleDateString(getAppLocale(), {
    weekday: style,
  });
