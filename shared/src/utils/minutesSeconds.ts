/**
 * Typing a workout time as minutes and seconds (#3732) in place of decimal
 * minutes. Values are whole seconds; `formatRaceTime` shows them (`m:ss`, or
 * `h:mm:ss` from an hour).
 */

/**
 * Reads a typed time as whole seconds: `7:30`, `1:02:30`, or minutes on their
 * own (`7`, `7.5`, `7,5`). Null when empty or not a time.
 */
export function parseMinutesSeconds(text: string): number | null {
  const trimmed = text.trim();
  if (/^\d+([.,]\d*)?$|^[.,]\d+$/.test(trimmed)) {
    return Math.round(Number(trimmed.replace(',', '.')) * 60);
  }
  const match = /^(?:(\d+):)?(\d+):(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const [, hours, minutes, seconds] = match;
  if (Number(seconds) >= 60) return null;
  if (hours !== undefined && Number(minutes) >= 60) return null;
  return Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds);
}

/**
 * Digits typed on a number pad, which has no colon, as a time that fills in
 * from the right: `7` is 0:07, `730` is 7:30 and `10230` is 1:02:30. Anything
 * that is not a digit is ignored, so it can be run on its own output while
 * typing. Empty when there is nothing but zeros.
 */
export function fillMinutesSeconds(text: string): string {
  const digits = text.replace(/\D/g, '').replace(/^0+/, '').slice(0, 6);
  if (digits === '') return '';
  const padded = digits.padStart(3, '0');
  const seconds = padded.slice(-2);
  const rest = padded.slice(0, -2);
  return rest.length > 2
    ? `${rest.slice(0, -2)}:${rest.slice(-2)}:${seconds}`
    : `${rest}:${seconds}`;
}

/**
 * The seconds in text made by `fillMinutesSeconds`. A field still being typed
 * can hold 0:75, which counts as 75 seconds. Null when empty.
 */
export function filledSeconds(text: string): number | null {
  const parts = text.split(':');
  if (text === '' || parts.some((part) => !/^\d+$/.test(part))) return null;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}
