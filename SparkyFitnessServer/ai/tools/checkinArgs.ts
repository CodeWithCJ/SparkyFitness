import {
  dayToUtcRange,
  instantHourMinuteInZone,
  instantToDay,
  instantToDayWithOffset,
  localDateTimeToUtc,
  todayInZone,
  type RecordZone,
} from '@workspace/shared';
import { normalizeActionArgs } from './dates.js';
import { settleDate } from './crossActionKeys.js';
import { convertMeasurement, convertWeight } from './unitConversion.js';
import {
  manageCheckinSchema,
  metricsUnset,
  type ManageCheckinInput,
} from './schemas/checkin.js';

// How the check-in tool reads a call and converts what it logs. Shared with the
// chat approval check, which must compare the same values the tool would save.

export const VALID_ACTIONS = [
  'log_biometrics',
  'log_custom_metric',
  'list_categories',
  'create_category',
  'log_mood',
  'log_fasting',
  'list_fasting',
  'update_fasting',
  'delete_fasting',
  'log_sleep',
  'list_checkin_diary',
  'get_fasting_status',
  'get_biometrics_history',
  'get_custom_metrics_history',
  'get_oral_care_summary',
  'log_blood_pressure',
  'get_blood_pressure_summary',
  'list_immunizations',
];

/** The call as the tool runs it: action inferred and the day filled in. */
export function normalizeCheckinArgs(
  rawArgs: unknown,
  tz: string
): Record<string, unknown> {
  // Empty placeholders (metrics [], "[]" or null; limit/offset/fast_id null or
  // "") must not pick the action or reach a strict schema without them.
  const input: Record<string, unknown> = {
    ...(rawArgs as Record<string, unknown>),
  };
  if ('metrics' in input && metricsUnset(input.metrics)) {
    delete input.metrics;
  }
  for (const key of ['limit', 'offset', 'fast_id']) {
    const value = input[key];
    if (
      key in input &&
      (value === null ||
        value === undefined ||
        (typeof value === 'string' && value.trim() === ''))
    ) {
      delete input[key];
    }
  }
  const normalized = normalizeActionArgs(input, tz, VALID_ACTIONS, (args) => {
    // Blood pressure first: a reading with a note (`notes`) would
    // otherwise read as a mood check-in, whose schema then rejects the
    // pressure fields.
    if (args.systolic_mmhg !== undefined || args.diastolic_mmhg !== undefined) {
      return 'log_blood_pressure';
    }
    if (
      args.mood_value !== undefined ||
      args.energy_value !== undefined ||
      args.focus_value !== undefined ||
      (args.notes !== undefined && args.category_name === undefined)
    ) {
      return 'log_mood';
    }
    if (
      args.sleep_score !== undefined ||
      args.duration_seconds !== undefined ||
      args.bedtime !== undefined ||
      args.wake_time !== undefined
    ) {
      return 'log_sleep';
    }
    if (args.start_time !== undefined || args.fasting_status !== undefined) {
      return 'log_fasting';
    }
    if (args.category_name !== undefined && args.value !== undefined) {
      return 'log_custom_metric';
    }
    if (
      args.weight !== undefined ||
      args.steps !== undefined ||
      args.height !== undefined ||
      args.body_fat !== undefined ||
      args.neck !== undefined ||
      args.waist !== undefined ||
      args.hips !== undefined ||
      args.muscle_mass !== undefined ||
      args.bone_mass !== undefined ||
      args.body_water !== undefined ||
      args.bmr !== undefined
    ) {
      return 'log_biometrics';
    }
    if (args.category_name !== undefined) {
      return 'create_category';
    }
    // null, "" and [] are how models leave a field unset.
    const given = (value: unknown) =>
      value !== undefined &&
      value !== null &&
      !(typeof value === 'string' && value.trim() === '') &&
      !(Array.isArray(value) && value.length === 0);
    if (
      args.start_date ||
      args.end_date ||
      given(args.metrics) ||
      (!args.entry_date &&
        !args.date &&
        (given(args.limit) || given(args.offset)))
    ) {
      return 'get_biometrics_history';
    }
    if (args.entry_date) {
      return 'list_checkin_diary';
    }
    return 'list_checkin_diary'; // fallback
  }) as Record<string, unknown>;

  settleDate(normalized, manageCheckinSchema);
  // Default missing entry_date to today's date string for logging actions
  const loggingActions = [
    'log_biometrics',
    'log_mood',
    'log_sleep',
    'log_custom_metric',
  ];
  if (
    normalized.entry_date === undefined &&
    loggingActions.includes(normalized.action as string)
  ) {
    normalized.entry_date = todayInZone(tz);
  }

  return normalized;
}

type BiometricsArgs = Extract<ManageCheckinInput, { action: 'log_biometrics' }>;

/**
 * The columns a log_biometrics call writes, in storage units (kg, cm), with the
 * units its values were read in.
 */
export function toStoredBiometrics(
  args: BiometricsArgs,
  prefs: {
    default_weight_unit?: string | null;
    default_measurement_unit?: string | null;
  }
) {
  const defaultWeightUnit = prefs.default_weight_unit || 'kg';
  const defaultMeasurementUnit = prefs.default_measurement_unit || 'cm';
  // These resolved units are also what the confirmation text reports: falling
  // back to a literal 'kg'/'cm' there would tell the user a different unit than
  // the one the value was actually interpreted as.
  const mUnit = args.measurements_unit || defaultMeasurementUnit;
  const wUnit = args.weight_unit || defaultWeightUnit;
  const hUnit = args.height_unit || defaultMeasurementUnit;
  const measurements: Record<string, number> = {};
  const set = (column: string, value: number | null | undefined) => {
    if (value !== null && value !== undefined) measurements[column] = value;
  };
  const weight = (value: number | null | undefined) =>
    value === null || value === undefined
      ? value
      : convertWeight(value, wUnit, 'kg');
  const length = (value: number | null | undefined, unit: string) =>
    value === null || value === undefined
      ? value
      : convertMeasurement(value, unit, 'cm');
  set('weight', weight(args.weight));
  set('height', length(args.height, hUnit));
  set('body_fat_percentage', args.body_fat);
  set('neck', length(args.neck, mUnit));
  set('waist', length(args.waist, mUnit));
  set('hips', length(args.hips, mUnit));
  set('steps', args.steps);
  // Smart-scale composition. Masses are stored in kg like weight; body water is
  // already a percentage and needs no conversion.
  set('muscle_mass_kg', weight(args.muscle_mass));
  set('bone_mass_kg', weight(args.bone_mass));
  set('body_water_percentage', args.body_water);
  set('bmr', args.bmr);
  return { measurements, wUnit, mUnit, hUnit };
}

/**
 * When a log_sleep call says the person slept. A missing side comes from the
 * duration; with neither, they woke 7 hours after their midnight on entry_date
 * (07:00, except on a DST-change day).
 */
export function resolveSleepTimes(
  args: {
    entry_date: string;
    bedtime?: string | null;
    wake_time?: string | null;
    duration_seconds?: number | null;
  },
  tz: string
): { bedtime: string; wakeTime: string; duration: number } {
  const duration = args.duration_seconds ?? 28800; // Default 8h
  const shift = (from: string, seconds: number) =>
    new Date(new Date(from).getTime() + seconds * 1000).toISOString();
  let bedtime = args.bedtime || undefined;
  let wakeTime = args.wake_time || undefined;
  if (!bedtime && !wakeTime) {
    // Local midnight + 7h is off by the shifted hour on DST-transition days,
    // which is acceptable for a sleep-log default.
    wakeTime = shift(
      dayToUtcRange(args.entry_date, tz).start.toISOString(),
      7 * 3600
    );
  }
  bedtime ??= shift(wakeTime as string, -duration);
  wakeTime ??= shift(bedtime, duration);
  return { bedtime, wakeTime, duration };
}

// `YYYY-MM-DD HH:MM` in `zone`. Models read a bare UTC instant as local time,
// so times handed to them are converted first; the day is kept because a
// bedtime or a fast often starts the day before.
export function formatLocalDateTime(
  ts: Date | string,
  zone: RecordZone
): string {
  const day =
    zone.kind === 'tz'
      ? instantToDay(ts, zone.tz)
      : instantToDayWithOffset(ts, zone.minutes);
  const { hour, minute } = instantHourMinuteInZone(ts, zone);
  return `${day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

// A few minutes of slack covers a client clock that runs ahead of the server.
export const FUTURE_SLACK_MS = 5 * 60 * 1000;

// Date and time required; T or space separator; optional seconds and fraction;
// optional Z, +hh:mm or +hhmm offset.
const FASTING_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

function isValidCalendarDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  if (hour > 23 || minute > 59 || second > 59) return false;
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function fastingInstant(value: string, tz: string): Date {
  const text = value.trim();
  const match = FASTING_ISO_RE.exec(text);
  if (!match) return new Date(NaN);
  const [, y, mo, d, h, mi, s, frac, offset] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = s ? Number(s) : 0;
  if (!isValidCalendarDateTime(year, month, day, hour, minute, second)) {
    return new Date(NaN);
  }
  if (offset) {
    if (offset.toUpperCase() !== 'Z') {
      const digits = offset.slice(1).replace(':', '');
      if (Number(digits.slice(0, 2)) > 23 || Number(digits.slice(2)) > 59) {
        return new Date(NaN);
      }
    }
    const normalizedOffset =
      offset.length === 5 ? `${offset.slice(0, 3)}:${offset.slice(3)}` : offset;
    return new Date(
      `${y}-${mo}-${d}T${h}:${mi}${s ? `:${s}${frac ?? ''}` : ''}${normalizedOffset.toUpperCase()}`
    );
  }
  // Without an offset PostgreSQL would read the time in its own zone.
  const base = localDateTimeToUtc(`${y}-${mo}-${d}T${h}:${mi}`, tz);
  if (Number.isNaN(base.getTime())) return new Date(NaN);
  // localDateTimeToUtc drops seconds and milliseconds, so add them back here.
  const fracMs = frac ? Number(frac.slice(1).padEnd(3, '0').slice(0, 3)) : 0;
  return new Date(base.getTime() + second * 1000 + fracMs);
}

/**
 * The instants and length of a fast, read the way the fasting routes read them,
 * or why it cannot be saved. A time without an offset is in the user's zone.
 */
export function resolveFastingWindow(
  startTime: string | Date,
  endTime: string | Date | null | undefined,
  tz: string
):
  | { start: string; end: string | null; durationMinutes: number | null }
  | { error: string } {
  const read = (value: string | Date) =>
    value instanceof Date ? value : fastingInstant(value, tz);
  const start = read(startTime);
  if (Number.isNaN(start.getTime())) {
    return { error: 'start_time must be an ISO 8601 date and time.' };
  }
  if (!endTime) {
    return { start: start.toISOString(), end: null, durationMinutes: null };
  }
  const end = read(endTime);
  if (Number.isNaN(end.getTime())) {
    return { error: 'end_time must be an ISO 8601 date and time.' };
  }
  if (end <= start) return { error: 'end_time must be after start_time.' };
  if (end.getTime() > Date.now() + FUTURE_SLACK_MS) {
    return { error: 'end_time cannot be in the future.' };
  }
  return {
    start: start.toISOString(),
    end: end.toISOString(),
    durationMinutes: Math.round((end.getTime() - start.getTime()) / 60000),
  };
}

/** The status update_fasting saves: an end time ends a fast still running. */
export function resolveFastStatus(
  args: { end_time?: string; fasting_status?: 'COMPLETED' | 'CANCELLED' },
  savedStatus: string | null | undefined
): 'COMPLETED' | 'CANCELLED' | undefined {
  return (
    args.fasting_status ??
    (args.end_time && savedStatus === 'ACTIVE' ? 'COMPLETED' : undefined)
  );
}
