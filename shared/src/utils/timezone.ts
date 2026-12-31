// ---------------------------------------------------------------------------
// Day string operations (no timezone needed)
// ---------------------------------------------------------------------------

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Returns true if `value` is a valid YYYY-MM-DD date string. */
export function isDayString(value: string): boolean {
  const m = DAY_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  // Use UTC Date to validate the actual day (e.g. Feb 30)
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Returns the day of week for a YYYY-MM-DD string.
 * 0 = Sunday, 1 = Monday, ... 6 = Saturday.
 * Uses Sakamoto's algorithm -- no Date object needed.
 */
export function dayOfWeek(day: string): number {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day string: ${day}`);
  let y = Number(m[1]);
  const month = Number(m[2]);
  const d = Number(m[3]);
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  if (month < 3) y -= 1;
  return (
    (y +
      Math.floor(y / 4) -
      Math.floor(y / 100) +
      Math.floor(y / 400) +
      t[month - 1]! +
      d) %
    7
  );
}

/** Add (or subtract) `n` days to a YYYY-MM-DD string. Returns a new YYYY-MM-DD string. */
export function addDays(day: string, n: number): string {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day string: ${day}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  d.setUTCDate(d.getUTCDate() + n);
  return formatUtcDate(d);
}

/**
 * Add `n` calendar months to a YYYY-MM-DD string. A day the target month does
 * not have becomes its last day (31 January + 1 month is 28 or 29 February).
 */
export function addMonths(day: string, n: number): string {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day string: ${day}`);
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1 + n;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return formatUtcDate(
    new Date(Date.UTC(year, monthIndex, Math.min(Number(m[3]), lastDay)))
  );
}

/** Lexicographic comparison of two YYYY-MM-DD strings. Returns -1, 0, or 1. */
export function compareDays(a: string, b: string): -1 | 0 | 1 {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/** Convert a YYYY-MM-DD string to a local-midnight Date for calendar/date-picker widgets. */
export function dayToPickerDate(day: string): Date {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day string: ${day}`);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Convert a local Date to a YYYY-MM-DD string using local getters. */
export function localDateToDay(date: Date): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Whole-day count from `a` to `b` (b - a). Negative if b precedes a. */
export function daysBetween(a: string, b: string): number {
  const ma = DAY_RE.exec(a);
  const mb = DAY_RE.exec(b);
  if (!ma || !mb) throw new Error(`Invalid day string: ${a} / ${b}`);
  const ua = Date.UTC(Number(ma[1]), Number(ma[2]) - 1, Number(ma[3]));
  const ub = Date.UTC(Number(mb[1]), Number(mb[2]) - 1, Number(mb[3]));
  return Math.round((ub - ua) / 86_400_000);
}

/** Every day from `start` to `end` inclusive; empty when `end` precedes `start`. */
export function daysInRange(start: string, end: string): string[] {
  const days: string[] = [];
  const count = daysBetween(start, end);
  for (let i = 0; i <= count; i++) days.push(addDays(start, i));
  return days;
}

// ---------------------------------------------------------------------------
// Timezone-aware operations
// ---------------------------------------------------------------------------

/** Returns true if `tz` is a valid IANA timezone identifier. */
export function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Returns today's date as YYYY-MM-DD in the given timezone.
 */
export function todayInZone(tz: string): string {
  return instantToDay(new Date(), tz);
}

/**
 * Converts an arbitrary instant to a YYYY-MM-DD string in the given timezone.
 *
 * Assembles the string from `formatToParts` rather than relying on a locale
 * (e.g. 'en-CA') to imply YYYY-MM-DD ordering. Some runtimes — notably Firefox
 * on Linux, which applies OS regional preferences to explicitly-requested
 * locales — format 'en-CA' as MM/DD/YYYY, which would leak a non-ISO date into
 * API params and date parsing. Reading named parts is ordering-independent.
 */
const dayFormatters = new Map<string, Intl.DateTimeFormat>();
const MAX_DAY_FORMATTERS = 50;

function dayFormatter(tz: string): Intl.DateTimeFormat {
  const known = dayFormatters.get(tz);
  if (known) return known;
  const made = Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // Building one is the costly part, so it is kept, within a bound.
  if (dayFormatters.size >= MAX_DAY_FORMATTERS) dayFormatters.clear();
  dayFormatters.set(tz, made);
  return made;
}

export function instantToDay(ts: Date | string | number, tz: string): string {
  const date = ts instanceof Date ? ts : new Date(ts);
  const parts = dayFormatter(tz).formatToParts(date);
  let year = '';
  let month = '';
  let day = '';
  for (const p of parts) {
    if (p.type === 'year') year = p.value;
    if (p.type === 'month') month = p.value;
    if (p.type === 'day') day = p.value;
  }
  return `${year}-${month}-${day}`;
}

/** Returns the current hour and minute in the given timezone. */
export function userHourMinute(tz: string): { hour: number; minute: number } {
  return instantHourMinute(new Date(), tz);
}

/**
 * The current wall clock in a timezone as "HH:MM".
 *
 * Anything that compares "now" against a user's configured times -- meal
 * default_time, an entry-time prefill -- needs the clock in the user's own
 * zone, not the process's. Reading the server clock instead put a 15:16 drink
 * for a UTC-4 user at 19:16, which lands on a different meal.
 */
export function clockInZone(tz: string): string {
  const { hour, minute } = userHourMinute(tz);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Returns the hour and minute of an instant in the given timezone. */
export function instantHourMinute(
  ts: Date | string | number,
  tz: string
): { hour: number; minute: number } {
  const date = ts instanceof Date ? ts : new Date(ts);
  const parts = Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(date);
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value);
    if (p.type === 'minute') minute = Number(p.value);
  }
  // hour12:false can return 24 for midnight in some engines
  if (hour === 24) hour = 0;
  return { hour, minute };
}

/**
 * Returns the half-open UTC range `[start, end)` for a calendar day in the given timezone.
 *
 * For example, `dayToUtcRange('2024-03-10', 'America/New_York')` returns the UTC
 * instants corresponding to midnight-to-midnight in Eastern time on that day
 * (which spans a DST transition).
 *
 * Implementation: use `Intl.DateTimeFormat.formatToParts` to find the UTC offset
 * at the target day's midnight, then construct exact UTC instants.
 */
export function dayToUtcRange(
  day: string,
  tz: string
): { start: Date; end: Date } {
  const start = midnightUtcInstant(day, tz);
  const nextDay = addDays(day, 1);
  const end = midnightUtcInstant(nextDay, tz);
  return { start, end };
}

/** Returns the half-open UTC range for a range of calendar days `[startDay, endDay]` inclusive. */
export function dayRangeToUtcRange(
  startDay: string,
  endDay: string,
  tz: string
): { start: Date; end: Date } {
  const start = midnightUtcInstant(startDay, tz);
  const end = midnightUtcInstant(addDays(endDay, 1), tz);
  return { start, end };
}

// ---------------------------------------------------------------------------
// Fixed-offset operations (for Health Connect UTC offsets)
// ---------------------------------------------------------------------------

/** Converts an instant to a YYYY-MM-DD string using a fixed UTC offset in minutes. */
export function instantToDayWithOffset(
  ts: Date | string | number,
  offsetMinutes: number
): string {
  const date = ts instanceof Date ? ts : new Date(ts);
  const localMs = date.getTime() + offsetMinutes * 60_000;
  return formatUtcDate(new Date(localMs));
}

/** Returns the hour and minute of an instant using a fixed UTC offset in minutes. */
export function instantHourMinuteWithOffset(
  ts: Date | string | number,
  offsetMinutes: number
): { hour: number; minute: number } {
  const date = ts instanceof Date ? ts : new Date(ts);
  const localMs = date.getTime() + offsetMinutes * 60_000;
  const local = new Date(localMs);
  return { hour: local.getUTCHours(), minute: local.getUTCMinutes() };
}

// ---------------------------------------------------------------------------
// Record-zone precedence (per-entry recording timezone metadata)
// ---------------------------------------------------------------------------

/** Real-world UTC offsets top out at ±14:00 (spec maximum). */
const MAX_UTC_OFFSET_MINUTES = 14 * 60;

/**
 * The zone a health record was captured in: a full IANA timezone, or a fixed
 * UTC offset in minutes for sources that only report an offset. A fixed
 * offset cannot follow DST, so a session spanning a transition can show up to
 * 1h skew on one endpoint — accepted trade-off.
 */
export type RecordZone =
  { kind: 'tz'; tz: string } | { kind: 'offset'; minutes: number };

/**
 * Resolves per-record timezone metadata with the standard precedence:
 * valid IANA timezone -> integer UTC offset within ±14h -> null (caller falls
 * back to the profile timezone). Never throws.
 *
 * The integer-within-range check is deliberately stricter than the inline
 * precedence chains in measurementService.resolveHealthEntryDate, which pass
 * NaN through; moving those chains onto this helper is a behavior change, not
 * a pure refactor. Stored metadata bypasses the ingestion caps (direct API
 * writes forward offsets raw), so an out-of-range value must fail here rather
 * than drive display.
 */
export function resolveRecordZone(
  recordTimezone: string | null | undefined,
  recordUtcOffsetMinutes: number | null | undefined
): RecordZone | null {
  if (
    typeof recordTimezone === 'string' &&
    recordTimezone !== '' &&
    isValidTimeZone(recordTimezone)
  ) {
    return { kind: 'tz', tz: recordTimezone };
  }
  if (
    typeof recordUtcOffsetMinutes === 'number' &&
    Number.isInteger(recordUtcOffsetMinutes) &&
    Math.abs(recordUtcOffsetMinutes) <= MAX_UTC_OFFSET_MINUTES
  ) {
    return { kind: 'offset', minutes: recordUtcOffsetMinutes };
  }
  return null;
}

/** Returns the hour and minute of an instant in a record zone (IANA or fixed offset). */
export function instantHourMinuteInZone(
  ts: Date | string | number,
  zone: RecordZone
): { hour: number; minute: number } {
  return zone.kind === 'tz'
    ? instantHourMinute(ts, zone.tz)
    : instantHourMinuteWithOffset(ts, zone.minutes);
}

/**
 * Extracts the UTC offset (in minutes) from an ISO datetime string's explicit
 * `±HH:MM` (or `±HHMM`) suffix. An explicit offset is a recording-zone claim;
 * `Z` is not (APIs routinely normalize instants to UTC), so `Z`-suffixed,
 * naive, date-only, and unparseable strings all return null, as does the
 * RFC 3339 unknown-offset form `-00:00`. The suffix only counts on a
 * complete `YYYY-MM-DD` + time datetime — a stray `±HH:MM` on a malformed
 * string (e.g. free-text from a chat model) is not a zone claim.
 */
export function utcOffsetMinutesFromIsoString(
  timeStr: string | null | undefined
): number | null {
  if (typeof timeStr !== 'string') return null;
  const m =
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?([+-])(\d{2}):?(\d{2})$/.exec(
      timeStr.trim()
    );
  if (!m) return null;
  const hours = Number(m[2]);
  const mins = Number(m[3]);
  if (mins > 59) return null;
  const total = hours * 60 + mins;
  if (total > MAX_UTC_OFFSET_MINUTES) return null;
  // RFC 3339 §4.3: "-00:00" declares the local offset unknown — like `Z`,
  // not a zone claim. "+00:00" is a genuine UTC claim and stays 0.
  if (m[1] === '-' && total === 0) return null;
  return m[1] === '-' ? -total : total;
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function formatUtcDate(d: Date): string {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Find the UTC instant corresponding to midnight (00:00) of `day` in timezone `tz`.
 *
 * Strategy — two-pass offset resolution:
 * 1. Guess UTC midnight of the calendar date and sample the tz offset there.
 * 2. Compute a candidate result using that offset.
 * 3. Re-sample the offset at the *candidate* instant. If it differs (the offset
 *    changed between the guess and actual midnight — e.g. Australia/Lord_Howe),
 *    recompute with the corrected offset.
 * 4. If DST spring-forward means midnight doesn't exist, the result is the
 *    first valid instant of that day (e.g. 01:00 local → the gap is skipped).
 */
function midnightUtcInstant(day: string, tz: string): Date {
  const m = DAY_RE.exec(day);
  if (!m) throw new Error(`Invalid day string: ${day}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const dayNum = Number(m[3]);

  const fmt = Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });

  const targetMidnightUtcMs = Date.UTC(year, month - 1, dayNum, 0, 0);

  // Sample the UTC offset (in ms) at a given instant
  function offsetAt(utcMs: number): number {
    const parts = fmt.formatToParts(new Date(utcMs));
    const pv = (type: string) => {
      const p = parts.find((p) => p.type === type);
      return p ? Number(p.value) : 0;
    };
    let h = pv('hour');
    if (h === 24) h = 0;
    const localAsUtcMs = Date.UTC(
      pv('year'),
      pv('month') - 1,
      pv('day'),
      h,
      pv('minute')
    );
    return localAsUtcMs - utcMs;
  }

  // Pass 1: offset at UTC midnight of the target date
  const offset1 = offsetAt(targetMidnightUtcMs);
  let resultMs = targetMidnightUtcMs - offset1;

  // Pass 2: offset at the candidate result may differ (e.g. DST changed between
  // UTC midnight and local midnight). If so, recompute with the corrected offset.
  const offset2 = offsetAt(resultMs);
  if (offset2 !== offset1) {
    resultMs = targetMidnightUtcMs - offset2;
  }

  // Verify: the result should map to the target day in the target tz.
  // If DST spring-forward skips midnight, adjust forward to the first valid instant.
  const checkParts = fmt.formatToParts(new Date(resultMs));
  const checkDay = Number(checkParts.find((p) => p.type === 'day')!.value);
  const checkMonth = Number(checkParts.find((p) => p.type === 'month')!.value);

  if (checkDay !== dayNum || checkMonth !== month) {
    for (let bump = 15 * 60_000; bump <= 120 * 60_000; bump += 15 * 60_000) {
      const tryParts = fmt.formatToParts(new Date(resultMs + bump));
      const tryDay = Number(tryParts.find((p) => p.type === 'day')!.value);
      const tryMonth = Number(tryParts.find((p) => p.type === 'month')!.value);
      if (tryDay === dayNum && tryMonth === month) {
        resultMs = resultMs + bump;
        break;
      }
    }
  }

  return new Date(resultMs);
}

/**
 * Calculate age in years from a YYYY-MM-DD string, respecting a given timezone.
 * If timezone is not provided, defaults to local time.
 */
export function calculateAge(dob: string, tz?: string): number {
  if (!dob) return 0;

  const targetTz =
    tz && isValidTimeZone(tz)
      ? tz
      : typeof Intl !== 'undefined'
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : 'UTC';

  const todayStr = todayInZone(targetTz);
  const todayParts = todayStr.split('-');
  const todayYear = parseInt(todayParts[0] || '0', 10);
  const todayMonth = parseInt(todayParts[1] || '0', 10);
  const todayDay = parseInt(todayParts[2] || '0', 10);

  const dobParts = dob.split('-');
  const dobYear = parseInt(dobParts[0] || '0', 10);
  const dobMonth = parseInt(dobParts[1] || '0', 10);
  const dobDay = parseInt(dobParts[2] || '0', 10);

  let age = todayYear - dobYear;
  if (todayMonth < dobMonth || (todayMonth === dobMonth && todayDay < dobDay)) {
    age--;
  }
  return age;
}

/**
 * Parses a local datetime string (e.g. "YYYY-MM-DDTHH:mm") in a given timezone and returns a UTC Date.
 */
export function localDateTimeToUtc(localDateTimeStr: string, tz: string): Date {
  const [datePart, timePart] = localDateTimeStr.split('T');
  if (!datePart || !timePart) return new Date(localDateTimeStr);

  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute] = timePart.split(':').map(Number);
  if (
    year == null ||
    month == null ||
    day == null ||
    hour == null ||
    minute == null
  ) {
    return new Date(localDateTimeStr);
  }

  const fmt = Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });

  const targetLocalUtcMs = Date.UTC(year, month - 1, day, hour, minute);

  function offsetAt(utcMs: number): number {
    const parts = fmt.formatToParts(new Date(utcMs));
    const pv = (type: string) => {
      const p = parts.find((p) => p.type === type);
      return p ? Number(p.value) : 0;
    };
    let h = pv('hour');
    if (h === 24) h = 0;
    const localAsUtcMs = Date.UTC(
      pv('year'),
      pv('month') - 1,
      pv('day'),
      h,
      pv('minute')
    );
    return localAsUtcMs - utcMs;
  }

  // The offsets a day either side cover any clock change near the target.
  // Each gives a candidate instant; a candidate is real when it reads back as
  // the target wall-clock time. The same rule then holds east and west of UTC:
  // - repeated hour (clocks go back): both are real, take the later one, the
  //   second occurrence;
  // - missing hour (clocks go forward): neither is, use the offset from before
  //   the change, which lands the same distance after it (02:30 -> 03:30).
  const DAY_MS = 24 * 60 * 60 * 1000;
  const offsetBefore = offsetAt(targetLocalUtcMs - DAY_MS);
  const offsetAfter = offsetAt(targetLocalUtcMs + DAY_MS);
  const candidates = [
    targetLocalUtcMs - offsetBefore,
    targetLocalUtcMs - offsetAfter,
  ];
  const real = candidates.filter(
    (ms) => ms + offsetAt(ms) === targetLocalUtcMs
  );
  const resultMs =
    real.length > 0 ? Math.max(...real) : targetLocalUtcMs - offsetBefore;

  return new Date(resultMs);
}

/**
 * The instant to stamp on something logged for `day` without a time of its
 * own: `now` when `day` is today in `tz`, otherwise local noon of `day`. Either
 * way the instant falls on `day` in `tz`, which `now` alone would not for a
 * backdated entry.
 */
export function instantForDay(
  day: string,
  tz: string,
  now: Date = new Date()
): Date {
  if (instantToDay(now, tz) === day) return now;
  return localDateTimeToUtc(`${day}T12:00`, tz);
}

/**
 * Formats a UTC instant as a `YYYY-MM-DDTHH:mm` string in the given timezone, suitable
 * for a `datetime-local` input value. Inverse of {@link localDateTimeToUtc}. Uses
 * hourCycle 'h23' so midnight renders as `00`, not `24`. Returns '' on invalid input.
 */
export function utcToLocalDateTimeInput(iso: string, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const get = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '';
    const date = `${get('year')}-${get('month')}-${get('day')}`;
    const time = `${get('hour')}:${get('minute')}`;
    return date.includes('NaN') || time.includes('NaN')
      ? ''
      : `${date}T${time}`;
  } catch {
    return '';
  }
}
