import {
  addDays,
  todayInZone,
  utcToLocalDateTimeInput,
} from '@workspace/shared';

// Matches an ISO timestamp so "2026-07-10T18:00:00Z" (or a lowercase "t")
// can be trimmed to its day.
const ISO_TIMESTAMP_PREFIX = /^\d{4}-\d{2}-\d{2}[Tt ]/;

/** Turns one day keyword or ISO timestamp into the user's YYYY-MM-DD. */
export function normalizeDayValue(value: unknown, tz: string): unknown {
  if (typeof value !== 'string') return value;
  const keyword = value.trim().toLowerCase();
  if (keyword === 'today' || keyword === 'now') return todayInZone(tz);
  if (keyword === 'yesterday') return addDays(todayInZone(tz), -1);
  if (keyword === 'tomorrow') return addDays(todayInZone(tz), 1);
  if (ISO_TIMESTAMP_PREFIX.test(value)) return value.slice(0, 10);
  return value;
}

/**
 * Normalizes forgiving date inputs on a raw tool-arguments object before the
 * strict per-action parse. Small local models routinely pass "today" or a full
 * ISO timestamp instead of a YYYY-MM-DD day string; rather than failing the
 * call (which small models rarely recover from), coerce in the user's
 * timezone:
 *
 * - "today" / "now"    -> today's day string in tz
 * - "yesterday"        -> yesterday in tz
 * - "tomorrow"         -> tomorrow in tz
 * - "YYYY-MM-DDT..."   -> "YYYY-MM-DD"
 *
 * Only keys whose name contains "date" (entry_date, start_date, target_date,
 * date, ...) are touched, so free-text fields like food names are never
 * rewritten. Cloud models already emit valid day strings and pass through
 * untouched. The published day schemas (schemas/common.ts) accept these forms
 * so validation cannot fail inside the AI SDK before execute() runs.
 */
export function normalizeDayKeywords(rawArgs: unknown, tz: string): unknown {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return rawArgs;
  }
  const out: Record<string, unknown> = {
    ...(rawArgs as Record<string, unknown>),
  };
  for (const [key, value] of Object.entries(out)) {
    if (key.toLowerCase().includes('date')) {
      out[key] = normalizeDayValue(value, tz);
    }
  }
  return out;
}

/**
 * Normalizes tool arguments by:
 * 1. Un-nesting any arguments structured like { action_name: { arg1, arg2 } } where the action_name matches one of the validActions.
 * 2. Inferring the action based on an optional inference function.
 * 3. Normalizing day keywords ("today", "yesterday", etc. via normalizeDayKeywords).
 */
export function normalizeActionArgs(
  rawArgs: unknown,
  tz: string,
  validActions: string[],
  inferAction?: (args: Record<string, any>) => string | undefined
): unknown {
  if (!rawArgs || typeof rawArgs !== 'object' || Array.isArray(rawArgs)) {
    return rawArgs;
  }
  const out = { ...(rawArgs as Record<string, any>) };

  // 1. Un-nest actions (e.g. {"update_preferences": {"default_weight_unit": "lbs"}})
  for (const actionKey of validActions) {
    if (
      out[actionKey] &&
      typeof out[actionKey] === 'object' &&
      !Array.isArray(out[actionKey])
    ) {
      out.action = actionKey;
      Object.assign(out, out[actionKey]);
      delete out[actionKey];
    }
  }

  // 2. Infer action if still missing
  if (!out.action && inferAction) {
    const inferred = inferAction(out);
    if (inferred) {
      out.action = inferred;
    }
  }

  // 3. Normalize day keywords
  return normalizeDayKeywords(out, tz);
}

/**
 * Replaces an item's UTC instant `at` with the user's local `date` and `time`.
 * A model is not told the offset and gets UTC arithmetic in prose wrong, so
 * every instant a tool returns is shown as the web UI shows it.
 */
export function withLocalDateTime<T extends { at: string }>(
  item: T,
  tz: string
): Omit<T, 'at'> & { date: string; time: string } {
  const { at, ...rest } = item;
  const [date, time] = utcToLocalDateTimeInput(at, tz).split('T');
  return { ...rest, date: date ?? '', time: time ?? '' };
}
