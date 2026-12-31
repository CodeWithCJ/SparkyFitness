/**
 * The best time of day for a run, from the forecast hours. Heat counts most
 * (the same chart that eases pace targets), then rain, wind and cold. It is a
 * convenience, not a safety forecast: hours with thunderstorms, freezing rain,
 * heavy snow or gales are never offered.
 */
import type { WeatherConditionsHour } from '../schemas/api/WeatherConditions.api.zod.ts';
import { heatPaceAdjustment } from './heatPace.ts';
import { isDarkAt } from './sunTimes.ts';

export const RUN_WINDOW_DEFAULT_EARLIEST_HOUR = 5;
export const RUN_WINDOW_DEFAULT_LATEST_HOUR = 21;
/** Forecast hours to ask for, so a morning read still reaches tomorrow morning. */
export const RUN_WINDOW_FORECAST_HOURS = 36;

const MS_PER_HOUR = 60 * 60 * 1000;
/** WMO codes for thunder, freezing drizzle or rain, and heavy snow. */
const SEVERE_CODES = new Set([56, 57, 66, 67, 75, 86, 95, 96, 99]);
/** WMO codes for rain. */
const RAIN_CODES = new Set([51, 53, 55, 61, 63, 65, 80, 81, 82]);
const GALE_MPS = 17;
/** The penalty of an hour too hot for any pace target. */
const NO_TARGETS_HEAT = 15;
/** An hour slower than this by heat is not a good one. */
const GOOD_SLOWER_PERCENT = 3;
/** The heat penalty above which heat alone rules an hour out. */
const HEAT_BLOCKS = GOOD_SLOWER_PERCENT * 1.5;

export type RunWindowIssue = 'heat' | 'rain' | 'wind' | 'cold';
/** Null when the forecast says nothing about rain. */
export type RunWindowRain = 'dry' | 'possible' | 'likely' | null;

export interface RunWindowHour {
  /** ISO instant the hour starts. */
  time: string;
  temperatureCelsius: number;
  rain: RunWindowRain;
  dark: boolean;
  good: boolean;
}

interface RunWindowSpan {
  start: string;
  end: string;
  temperatureCelsius: number;
  rain: RunWindowRain;
}

export type RunWindow = { hours: RunWindowHour[] } & (
  | { kind: 'anyTime' }
  | ({ kind: 'best' } & RunWindowSpan)
  | ({
      kind: 'leastBad';
      issue: RunWindowIssue;
      /** Every hour on offer has the same trouble. */
      allDay: boolean;
      /** Too hot and humid for pace targets even at the best time. */
      tooHot: boolean;
    } & RunWindowSpan)
);

export interface RunWindowInput {
  hours: readonly WeatherConditionsHour[];
  place: { lat: number; lon: number };
  /** The `YYYY-MM-DD` day to choose for, as `localClock` words days. */
  day: string;
  now: Date;
  /** The person's clock: the day and hour (0 to 23) of an instant. */
  localClock: (at: Date) => { day: string; hour: number };
  earliestHour: number;
  /** The hour the run must be over by (24 = midnight). */
  latestHour: number;
  avoidDark: boolean;
  workoutMinutes: number;
}

interface ScoredHour extends RunWindowHour {
  at: number;
  penalties: Record<RunWindowIssue, number>;
  total: number;
  tooHot: boolean;
}

function scoreHour(
  hour: WeatherConditionsHour,
  dark: boolean
): ScoredHour | null {
  const temperature = hour.temperatureCelsius;
  if (temperature === null || hour.dewPointCelsius === null) return null;
  const heat = heatPaceAdjustment(temperature, hour.dewPointCelsius);
  if (!heat) return null;
  const code = hour.weatherCode ?? null;
  const chance = hour.precipitationProbability ?? null;
  const wind = hour.windSpeedMps ?? null;
  const wet = code !== null && RAIN_CODES.has(code);
  const rain: RunWindowRain =
    wet || (chance !== null && chance >= 60)
      ? 'likely'
      : chance === null
        ? null
        : chance >= 30
          ? 'possible'
          : 'dry';
  const slower = heat.kind === 'adjust' ? heat.percent : NO_TARGETS_HEAT;
  const penalties: Record<RunWindowIssue, number> = {
    heat: slower * 1.5,
    rain: rain === 'likely' ? 4 : rain === 'possible' ? 1.5 : 0,
    wind: wind === null ? 0 : wind >= 11 ? 4 : wind >= 8 ? 2 : 0,
    cold: temperature <= -10 ? 4 : temperature <= 0 ? 1.5 : 0,
  };
  return {
    time: hour.time,
    at: Date.parse(hour.time),
    temperatureCelsius: temperature,
    rain,
    dark,
    good:
      slower <= GOOD_SLOWER_PERCENT &&
      rain !== 'likely' &&
      penalties.wind < 4 &&
      temperature > -10,
    penalties,
    total: penalties.heat + penalties.rain + penalties.wind + penalties.cold,
    tooHot: heat.kind === 'noPaceTargets',
  };
}

const isSevere = (hour: WeatherConditionsHour): boolean =>
  SEVERE_CODES.has(hour.weatherCode ?? -1) ||
  (hour.windSpeedMps ?? 0) >= GALE_MPS;

/** Every run of `length` back-to-back hours. */
function blocks(pool: readonly ScoredHour[], length: number): ScoredHour[][] {
  const found: ScoredHour[][] = [];
  for (let i = 0; i + length <= pool.length; i++) {
    const block = pool.slice(i, i + length);
    if (block[length - 1]!.at - block[0]!.at === (length - 1) * MS_PER_HOUR) {
      found.push(block);
    }
  }
  return found;
}

const worst = (block: readonly ScoredHour[]) =>
  Math.max(...block.map((h) => h.total));
const mean = (values: readonly number[]) =>
  values.reduce((sum, v) => sum + v, 0) / values.length;
/** The worst hour decides; the average breaks ties. */
const blockScore = (block: readonly ScoredHour[]) =>
  worst(block) + mean(block.map((h) => h.total)) / 10;

function spanOf(block: readonly ScoredHour[]): RunWindowSpan {
  const rains = block.map((h) => h.rain);
  return {
    start: block[0]!.time,
    end: new Date(block[block.length - 1]!.at + MS_PER_HOUR).toISOString(),
    temperatureCelsius: mean(block.map((h) => h.temperatureCelsius)),
    rain: rains.includes('likely')
      ? 'likely'
      : rains.includes('possible')
        ? 'possible'
        : rains.includes(null)
          ? null
          : 'dry',
  };
}

/**
 * The best window on `input.day` long enough for the workout, or null when no
 * stretch of the forecast fits it.
 */
export function chooseRunWindow(input: RunWindowInput): RunWindow | null {
  const {
    place,
    day,
    now,
    localClock,
    earliestHour,
    latestHour,
    avoidDark,
    workoutMinutes,
  } = input;
  let severe = false;
  const candidates: ScoredHour[] = [];
  for (const hour of input.hours) {
    const at = new Date(hour.time);
    const clock = localClock(at);
    if (
      clock.day !== day ||
      at < now ||
      clock.hour < earliestHour ||
      clock.hour + 1 > latestHour
    ) {
      continue;
    }
    if (isSevere(hour)) {
      severe = true;
      continue;
    }
    // The middle of the hour speaks for it.
    const dark = isDarkAt(
      new Date(at.getTime() + MS_PER_HOUR / 2),
      place.lat,
      place.lon
    );
    const scored = scoreHour(hour, dark);
    if (scored) candidates.push(scored);
  }
  const length = Math.max(1, Math.ceil(workoutMinutes / 60));
  let pool = candidates;
  // With no daylight long enough (a polar night, or evenings only), the dark
  // hours are better than no answer.
  if (avoidDark) {
    const light = candidates.filter((h) => !h.dark);
    if (blocks(light, length).length > 0) pool = light;
  }
  const options = blocks(pool, length);
  if (options.length === 0) return null;
  const best = options.reduce((a, b) =>
    blockScore(b) < blockScore(a) ? b : a
  );
  const hours: RunWindowHour[] = pool.map(
    ({ time, temperatureCelsius, rain, dark, good }) => ({
      time,
      temperatureCelsius,
      rain,
      dark,
      good,
    })
  );

  if (best.every((h) => h.good)) {
    const totals = pool.map((h) => h.total);
    if (
      !severe &&
      pool.length === candidates.length &&
      pool.length >= 3 &&
      pool.every((h) => h.good) &&
      Math.max(...totals) - Math.min(...totals) <= 1
    ) {
      return { kind: 'anyTime', hours };
    }
    // Widen to the hours either side that are just as good.
    const limit = worst(best) + 0.5;
    const fits = (h: ScoredHour | undefined, neighbor: ScoredHour) =>
      !!h &&
      h.good &&
      h.total <= limit &&
      Math.abs(h.at - neighbor.at) === MS_PER_HOUR;
    let from = pool.indexOf(best[0]!);
    let to = pool.indexOf(best[best.length - 1]!);
    while (fits(pool[from - 1], pool[from]!)) from--;
    while (fits(pool[to + 1], pool[to]!)) to++;
    return { kind: 'best', hours, ...spanOf(pool.slice(from, to + 1)) };
  }

  const issues: RunWindowIssue[] = ['heat', 'rain', 'wind', 'cold'];
  // Only a problem that made an hour not good can be the one named.
  const rulesOut = (issue: RunWindowIssue, h: ScoredHour) =>
    h.penalties[issue] > (issue === 'heat' ? HEAT_BLOCKS : 3.9);
  const weight = (issue: RunWindowIssue) =>
    Math.max(
      ...best.map((h) => (rulesOut(issue, h) ? h.penalties[issue] : 0))
    );
  const issue = issues.reduce((a, b) => (weight(b) > weight(a) ? b : a));
  return {
    kind: 'leastBad',
    hours,
    issue,
    allDay: pool.every((h) => h.penalties[issue] > 0 && !h.good),
    tooHot: best.some((h) => h.tooHot),
    ...spanOf(best),
  };
}
