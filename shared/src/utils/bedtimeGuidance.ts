/**
 * When to go to bed tonight: the usual wake time of tomorrow's weekday, less
 * tonight's sleep need and the time it usually takes to fall asleep and lie
 * awake, never much earlier than the person usually goes to bed.
 *
 * Clock times are decimal hours on a 24 hour circle. No user-facing text: the
 * apps word the reason ids.
 */
import { median } from './baselineBand.ts';
import { addDays, dayOfWeek } from './timezone.ts';

export const BEDTIME_RECENT_DAYS = 14;
export const BEDTIME_WAKE_HISTORY_DAYS = 56;
export const BEDTIME_MIN_NIGHTS = 7;
export const BEDTIME_MIN_WEEKDAY_SAMPLES = 3;
export const BEDTIME_MAX_SETTLING_MINUTES = 60;
export const BEDTIME_MAX_SHIFT_MINUTES = 45;
const BEDTIME_ROUNDING_MINUTES = 5;
const DAY_MINUTES = 24 * 60;

export interface BedtimeNight {
  /** The calendar day the sleep is filed under: the day it ended. */
  day: string;
  bedHour: number | null;
  wakeHour: number | null;
  inBedHours: number | null;
  asleepHours: number | null;
}

export interface BedtimeGuidanceResult {
  /** `HH:MM`, or null while there are too few nights. */
  suggestedBedtime: string | null;
  wakeTime: string | null;
  settlingMinutes: number | null;
  /** The suggestion was held to a small step before the usual bedtime. */
  limitApplied: boolean;
  /** Recent nights with a bedtime and a wake time. */
  nightsUsed: number;
  reason: 'not_enough_nights' | 'weekday_wake' | 'overall_wake';
}

/** Median of clock times (decimal hours) treated as points on a circle. */
export function circularMedian(values: readonly number[], period = 24): number {
  if (values.length === 0) return 0;
  const twoPi = 2 * Math.PI;
  let sumSin = 0;
  let sumCos = 0;
  for (const value of values) {
    const angle = (value / period) * twoPi;
    sumSin += Math.sin(angle);
    sumCos += Math.cos(angle);
  }
  const center = (Math.atan2(sumSin, sumCos) / twoPi) * period;
  const unwrapped = values.map((value) => {
    let delta = (((value - center) % period) + period) % period;
    if (delta > period / 2) delta -= period;
    return center + delta;
  });
  return ((median(unwrapped) % period) + period) % period;
}

const wrapMinutes = (minutes: number) =>
  ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

/** How many minutes `earlier` is before `later`, from -12 h to 12 h. */
const minutesBefore = (earlier: number, later: number) =>
  wrapMinutes(later - earlier + DAY_MINUTES / 2) - DAY_MINUTES / 2;

const toClock = (minutes: number) => {
  const wrapped = wrapMinutes(Math.round(minutes));
  const hours = Math.floor(wrapped / 60);
  return `${String(hours).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
};

const isNumber = (value: number | null): value is number => value !== null;

/**
 * The guidance for the night that starts on `date`. `nights` holds one entry
 * per day (its main sleep), in any order; `today` keeps the recent window on
 * real nights when `date` is still ahead.
 */
export function computeBedtimeGuidance({
  date,
  today,
  needHours,
  nights,
}: {
  date: string;
  today: string;
  needHours: number;
  nights: readonly BedtimeNight[];
}): BedtimeGuidanceResult {
  const lastDay = date < today ? date : today;
  const within = (days: number) => {
    const firstDay = addDays(lastDay, 1 - days);
    return nights.filter(
      (night) => night.day >= firstDay && night.day <= lastDay
    );
  };
  const recent = within(BEDTIME_RECENT_DAYS).filter(
    (night) => night.bedHour !== null && night.wakeHour !== null
  );
  if (recent.length < BEDTIME_MIN_NIGHTS) {
    return {
      suggestedBedtime: null,
      wakeTime: null,
      settlingMinutes: null,
      limitApplied: false,
      nightsUsed: recent.length,
      reason: 'not_enough_nights',
    };
  }

  const history = within(BEDTIME_WAKE_HISTORY_DAYS);
  const tomorrow = dayOfWeek(addDays(date, 1));
  const weekdayWakes = history
    .filter((night) => dayOfWeek(night.day) === tomorrow)
    .map((night) => night.wakeHour)
    .filter(isNumber);
  const useWeekday = weekdayWakes.length >= BEDTIME_MIN_WEEKDAY_SAMPLES;
  const wakeMinutes =
    circularMedian(
      useWeekday
        ? weekdayWakes
        : history.map((night) => night.wakeHour).filter(isNumber)
    ) * 60;

  const settling = recent
    .map((night) =>
      night.inBedHours !== null && night.asleepHours !== null
        ? (night.inBedHours - night.asleepHours) * 60
        : null
    )
    .filter(isNumber);
  const settlingMinutes = Math.round(
    Math.min(
      BEDTIME_MAX_SETTLING_MINUTES,
      Math.max(0, settling.length > 0 ? median(settling) : 0)
    )
  );

  const rounded = (minutes: number) =>
    Math.round(minutes / BEDTIME_ROUNDING_MINUTES) * BEDTIME_ROUNDING_MINUTES;
  let suggested = rounded(wakeMinutes - needHours * 60 - settlingMinutes);

  const usualBedtime =
    circularMedian(recent.map((night) => night.bedHour).filter(isNumber)) * 60;
  // Rounded towards the usual bedtime, so the step is never over the limit.
  const earliest =
    Math.ceil(
      Math.round(usualBedtime - BEDTIME_MAX_SHIFT_MINUTES) /
        BEDTIME_ROUNDING_MINUTES
    ) * BEDTIME_ROUNDING_MINUTES;
  const limitApplied = minutesBefore(suggested, earliest) > 0;
  if (limitApplied) suggested = earliest;

  return {
    suggestedBedtime: toClock(suggested),
    wakeTime: toClock(wakeMinutes),
    settlingMinutes,
    limitApplied,
    nightsUsed: recent.length,
    reason: useWeekday ? 'weekday_wake' : 'overall_wake',
  };
}
