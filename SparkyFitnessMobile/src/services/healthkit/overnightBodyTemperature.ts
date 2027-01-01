import {
  instantToDay,
  instantToDayWithOffset,
  isValidTimeZone,
} from '@workspace/shared';
import type { AggregatedSleepSession } from '../../types/healthRecords';
import { toLocalDateString } from '../../utils/dateUtils';

/** A plausible body or skin temperature in °C; anything else is a bad reading. */
const MIN_CELSIUS = 20;
const MAX_CELSIUS = 45;

export interface BodyTemperatureReading {
  /** Reading time, epoch ms. */
  ms: number;
  celsius: number;
  /** The app or device that wrote it, so two writers are never averaged. */
  source?: string;
}

export interface OvernightBodyTemperature {
  /** Mean of the readings taken inside the night's sleep, in °C. */
  value: number;
  /** The wake day the night belongs to (in its recorded timezone when known). */
  date: string;
  /** When the night ended, so the server dates and orders the reading. */
  timestamp: string;
  record_timezone?: string;
  /** Tells this reading apart from the wrist temperature on the same source. */
  site: 'body';
}

/**
 * The readings of the one source that wrote the most of them during the night,
 * so a ring and a thermometer writing Body Temperature are never mixed.
 */
const singleSourceReadings = (
  readings: BodyTemperatureReading[]
): BodyTemperatureReading[] => {
  const bySource = new Map<string, BodyTemperatureReading[]>();
  for (const reading of readings) {
    const key = reading.source ?? '';
    const group = bySource.get(key);
    if (group) group.push(reading);
    else bySource.set(key, [reading]);
  }
  let best: BodyTemperatureReading[] = [];
  for (const group of bySource.values()) {
    if (group.length > best.length) best = group;
  }
  return best;
};

/**
 * Wake calendar day of a sleep session in the timezone it was recorded in
 * (matching SleepingWristTemperature and the server's SleepSession date
 * resolution), falling back to the device-local wake day when no valid
 * timezone metadata was recorded.
 */
const wakeDayOfSession = (session: AggregatedSleepSession): string | null => {
  const wakeMs = session.wake_time ? Date.parse(session.wake_time) : NaN;
  if (Number.isFinite(wakeMs)) {
    if (session.record_timezone && isValidTimeZone(session.record_timezone)) {
      return instantToDay(session.wake_time, session.record_timezone);
    }
    if (
      typeof session.record_utc_offset_minutes === 'number' &&
      Number.isFinite(session.record_utc_offset_minutes)
    ) {
      return instantToDayWithOffset(
        session.wake_time,
        session.record_utc_offset_minutes
      );
    }
  }
  if (session.entry_date) {
    return session.entry_date;
  }
  return Number.isFinite(wakeMs) ? toLocalDateString(session.wake_time) : null;
};

/**
 * One reading per wake day: the mean of the body temperature readings that fall
 * inside that day's longest sleep, for a ring or watch that writes Body
 * Temperature through the night. When more than one app or device wrote readings
 * that night, only the one with the most readings counts.
 *
 * Body Temperature is stored as one value per day, so a night cannot be
 * recovered from the stored value; this works from the raw readings. A night
 * with no reading inside its sleep gets no record, so a daytime check never
 * stands in for it.
 */
export const overnightBodyTemperatures = (
  sessions: AggregatedSleepSession[],
  readings: BodyTemperatureReading[]
): OvernightBodyTemperature[] => {
  const valid = readings.filter(
    (r) =>
      Number.isFinite(r.ms) &&
      Number.isFinite(r.celsius) &&
      r.celsius >= MIN_CELSIUS &&
      r.celsius <= MAX_CELSIUS
  );
  if (valid.length === 0) return [];

  // Longest sleep per wake day, so a nap never replaces the night.
  const primaryByDay = new Map<string, AggregatedSleepSession>();
  for (const session of sessions) {
    const wakeDay = wakeDayOfSession(session);
    if (!wakeDay) continue;
    const asleep =
      session.time_asleep_in_seconds > 0
        ? session.time_asleep_in_seconds
        : session.duration_in_seconds;
    const current = primaryByDay.get(wakeDay);
    const currentAsleep = current
      ? current.time_asleep_in_seconds > 0
        ? current.time_asleep_in_seconds
        : current.duration_in_seconds
      : -1;
    if (asleep > currentAsleep) primaryByDay.set(wakeDay, session);
  }

  const nights: OvernightBodyTemperature[] = [];
  for (const [date, session] of primaryByDay) {
    const startMs = Date.parse(session.bedtime);
    const endMs = Date.parse(session.wake_time);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
    const inNight = singleSourceReadings(
      valid.filter((r) => r.ms >= startMs && r.ms <= endMs)
    );
    if (inNight.length === 0) continue;
    const mean =
      inNight.reduce((sum, r) => sum + r.celsius, 0) / inNight.length;
    nights.push({
      value: Math.round(mean * 100) / 100,
      date,
      timestamp: session.wake_time,
      site: 'body',
      ...(session.record_timezone
        ? { record_timezone: session.record_timezone }
        : {}),
    });
  }
  return nights.sort((a, b) => a.date.localeCompare(b.date));
};
