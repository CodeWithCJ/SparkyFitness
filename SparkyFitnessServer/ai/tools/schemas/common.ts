import { z } from 'zod';
import { isDayString } from '@workspace/shared';
import { VALID_PROVIDER_TYPES } from '../../../constants/foodProviders.js';

// Models fill unused fields with null, '' or ' '. z.coerce.number() would turn
// those into 0, which stores a 0 goal or a known 0 g nutrient, so they mean
// "not given". An explicit 0 is still a 0; booleans and arrays are refused.
export const blankAsUndefined = (v: unknown) =>
  v === null || (typeof v === 'string' && v.trim() === '') ? undefined : v;
export const goalNumber = () =>
  z.preprocess((v) => {
    const value = blankAsUndefined(v);
    return typeof value === 'boolean' || Array.isArray(value) ? NaN : value;
  }, z.coerce.number().min(0).optional());

// Models send flags as strings, and z.coerce.boolean() reads "false" as
// true. Accepted: booleans, the numbers 1/0, and the strings true/false/1/0
// (trimmed, any case). null and blank strings mean not set. Anything else is
// left for z.boolean() to reject.
export function parseFlag(value: unknown): unknown {
  if (value === null) return undefined;
  if (value === 1 || value === 0) return value === 1;
  if (typeof value !== 'string') return value;
  const word = value.trim().toLowerCase();
  if (word === '') return undefined;
  if (word === 'true' || word === '1') return true;
  if (word === 'false' || word === '0') return false;
  return value;
}

export const flagSchema = z.preprocess(parseFlag, z.boolean().optional());

// Models often send whole numbers as strings ("20"), or null for "not set".
// Other strings are left for z.number() to reject.
export const pageNumber = (schema: z.ZodNumber) =>
  z.preprocess((value) => {
    if (value === null) return undefined;
    if (typeof value !== 'string') return value;
    const text = value.trim();
    if (text === '') return undefined;
    return /^\d+$/.test(text) ? Number(text) : value;
  }, schema.optional());

// Day-string input. Accepts strict YYYY-MM-DD plus the forgiving forms small
// local models commonly emit: "today"/"yesterday"/"tomorrow" keywords and ISO
// timestamps ("2026-07-10T00:00:00"). Handlers call normalizeDayKeywords()
// (ai/tools/dates.ts) on rawArgs before their strict per-action parse, so
// services always receive plain YYYY-MM-DD day strings. Rejecting these forms
// at the published-schema layer instead would fail inside the AI SDK before
// execute() runs, surfacing a raw Zod dump the model can't recover from.
export const DAY_INPUT_REGEX =
  /^(?:\d{4}-\d{2}-\d{2}(?:[T ].*)?|today|yesterday|tomorrow)$/i;
const DAY_INPUT_MESSAGE =
  'Date must be in YYYY-MM-DD format (or "today", "yesterday", "tomorrow")';

// Shared by the date params: "today" and an omitted date both resolve with the
// timezone from the active account's profile (loadUserTimezone, which returns UTC when
// none is set or it is invalid).
export const DAY_TIMEZONE_NOTE =
  'Days are calendar days in the active account\'s profile timezone (UTC if none is set), so "today" resolves there.';

// Use at call sites that re-describe a shared date schema: zod's describe()
// replaces the shared description, so the note has to be added again.
export const withDayNote = (text: string) =>
  `${text.replace(/[.\s]+$/, '')}. ${DAY_TIMEZONE_NOTE}`;

// Date validation (YYYY-MM-DD)
export const dateSchema = z
  .string()
  .regex(DAY_INPUT_REGEX, DAY_INPUT_MESSAGE)
  .describe(
    `Date in YYYY-MM-DD format, or "today"/"yesterday"/"tomorrow". ${DAY_TIMEZONE_NOTE}`
  );

// Wall-clock time of day for a diary entry. Matches the web contract
// (timeStringSchema in shared/schemas/api/ExerciseEntries.api.zod.ts): 24-hour
// HH:MM, optionally with seconds. Optional everywhere — entries logged without
// a time keep a NULL entry_time, exactly as they do from the web.
export const optionalEntryTimeSchema = z
  .string()
  .regex(
    /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/,
    'Entry time must be in 24-hour HH:MM format.'
  )
  .optional()
  .describe(
    'Time of day for the entry in 24-hour HH:MM format (e.g. "08:30", "19:45"). Only set this when the user states or clearly implies a time; omit it otherwise.'
  );

// Pagination
export const paginationSchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(50)
    .default(20)
    .describe('Maximum results to return (1-50)'),
  offset: z.coerce
    .number()
    .int()
    .min(0)
    .default(0)
    .describe('Number of results to skip for pagination'),
});

// Enums
export const mealTypeEnum = z
  .enum(['breakfast', 'lunch', 'dinner', 'snacks'])
  .describe('Meal type category');

export const setTypeEnum = z
  .enum(['Working Set', 'Warmup', 'Drop Set', 'Failure'])
  .describe('Type of exercise set');

export const fastingStatusEnum = z
  .enum(['ACTIVE', 'COMPLETED', 'CANCELLED'])
  .describe('Current status of a fasting window');

export const giIndexEnum = z
  .enum(['None', 'Very Low', 'Low', 'Medium', 'High', 'Very High'])
  .describe('Glycemic Index classification');

export const weightUnitEnum = z
  .enum(['kg', 'lbs', 'lb', 'g'])
  .describe('Unit for weight measurement');

export const heightUnitEnum = z
  .enum(['cm', 'in', 'inch', 'ft'])
  .describe('Unit for height measurement');

export const measurementsUnitEnum = z
  .enum(['cm', 'in', 'inch'])
  .describe('Unit for body measurements');

export const searchTypeEnum = z
  .enum(['exact', 'broad'])
  .describe('Type of search to perform');

// Food providers the chatbot tools may target explicitly: every searchable
// external provider, plus SparkyFitness' own database. Derived from the
// canonical list so the tool schema can never drift from what
// externalFoodSearchService actually handles.
export const foodProviderTypeEnum = z
  .enum(['internal', ...VALID_PROVIDER_TYPES])
  .describe('Food provider to search');

export const entryTypeEnum = z
  .enum(['food_entry', 'food_entry_meal'])
  .describe('Type of diary entry');

// UUID validation. The published JSON schema keeps `format: uuid` but drops
// Zod's ~170-character UUID regex, which every chat request would otherwise
// resend once per id field; validation still uses it.
export const uuidSchema = z
  .string()
  .uuid('Must be a valid UUID')
  .describe('UUID identifier')
  .meta({ pattern: undefined });

// Optional date with today default
export const optionalDateSchema = z
  .string()
  .regex(DAY_INPUT_REGEX, DAY_INPUT_MESSAGE)
  .optional()
  .describe(
    `Date in YYYY-MM-DD format (defaults to today). ${DAY_TIMEZONE_NOTE}`
  );

/** Maximum inclusive calendar-day span accepted by ranged tool inputs. */
export const MAX_TOOL_DATE_RANGE_DAYS = 366;

/** Inclusive day count for two YYYY-MM-DD strings, or Infinity if invalid. */
export function toolDateRangeSpanDays(
  startDate: string,
  endDate: string
): number {
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.floor((end - start) / 86_400_000) + 1;
}

/** Returns a validation message when a date range is invalid or too wide. */
export function toolDateRangeError(
  startDate: string,
  endDate: string,
  maxDays: number = MAX_TOOL_DATE_RANGE_DAYS,
  options: { allowDeferred?: boolean } = {}
): string | null {
  const { allowDeferred = true } = options;
  // Keywords and timestamps are normalized against the user's timezone in
  // execute(); leave their bounds for the handler instead of rejecting a
  // valid request at the published-schema layer. Execution-time validation
  // passes allowDeferred: false so any non-canonical value left after
  // normalization is rejected before a service sees it.
  if (!isDayString(startDate) || !isDayString(endDate)) {
    return allowDeferred ? null : 'Dates must be in YYYY-MM-DD format.';
  }
  if (startDate > endDate) {
    return 'start_date must be on or before end_date.';
  }
  if (toolDateRangeSpanDays(startDate, endDate) > maxDays) {
    return `Date range too large (maximum ${maxDays} days).`;
  }
  return null;
}

/** The same check for a range that may be open at either end or both. */
export function openDateRangeError(
  startDate: string | null,
  endDate: string | null
): string | null {
  const from = startDate ?? endDate;
  const to = endDate ?? startDate;
  if (!from || !to) return null;
  return toolDateRangeError(from, to, Infinity, { allowDeferred: false });
}

// Models often send a list of ids as one comma-separated string, or a
// single id where a list is expected.
export function splitIdList(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text.startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      // A cut-off list is left as a string so the ID check refuses it,
      // rather than acting on the IDs that made it through. A closed one
      // without quotes ([id, id]) is split below.
      if (!text.endsWith(']')) return text;
    }
  }
  return text
    .replace(/^\[|\]$/g, '')
    .split(/[\s,;]+/)
    .map((id) => id.trim().replace(/^["']|["']$/g, ''))
    .filter((id) => id.length > 0);
}

/**
 * Reads null, a blank, a left-out value and the given words as null, for a
 * field where null means something. Some MCP clients cannot send a real null.
 */
export const nullFrom =
  (...words: string[]) =>
  (value: unknown): unknown =>
    value === undefined ||
    (typeof value === 'string' &&
      ['', 'null', 'none', ...words].includes(
        value
          .trim()
          .toLowerCase()
          .replace(/[\s_-]+/g, ' ')
      ))
      ? null
      : value;

/**
 * Whether a value asks to clear a field: null, or the word for it. A blank is
 * left alone, since a client may send one for a field it did not fill in.
 */
export const asksToClear = (value: unknown): boolean =>
  value === null ||
  (typeof value === 'string' &&
    ['null', 'none'].includes(value.trim().toLowerCase()));
export const clearedAsNull = (value: unknown): unknown =>
  asksToClear(value) ? null : blankAsUndefined(value);
