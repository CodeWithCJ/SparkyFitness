import type { Race } from '../schemas/api/Races.api.zod.ts';
import { RACE_DISTANCE_METERS } from './raceTimePredictions.ts';

/** The distances a best is kept for. */
export const RACE_BEST_DISTANCES = [
  '5k',
  '10k',
  'half_marathon',
  'marathon',
] as const;
export type RaceBestDistance = (typeof RACE_BEST_DISTANCES)[number];

/** How far an official distance may be from a standard one and still be it. */
const STANDARD_TOLERANCE = 0.03;

export function raceStandardOf(
  distanceKm: number | null | undefined
): RaceBestDistance | null {
  if (!distanceKm) return null;
  return (
    RACE_BEST_DISTANCES.find((key) => {
      const km = RACE_DISTANCE_METERS[key] / 1000;
      return Math.abs(distanceKm - km) <= km * STANDARD_TOLERANCE;
    }) ?? null
  );
}

/** Watches rarely measure a course exactly, and rarely short. */
export function runFitsRaceDistance(
  runKm: number,
  raceKm: number | null | undefined
): boolean {
  return !raceKm || (runKm >= raceKm * 0.9 && runKm <= raceKm * 1.15);
}

export interface RaceBest {
  distance: RaceBestDistance;
  race: Race;
}

/**
 * The fastest official time per standard distance. Official times only, never
 * GPS ones, and no trail races: courses differ too much to compare.
 */
export function raceBests(races: readonly Race[]): RaceBest[] {
  return RACE_BEST_DISTANCES.flatMap((distance) => {
    let best: Race | null = null;
    for (const race of races) {
      if (race.surface === 'trail' || race.official_seconds === null) continue;
      if (raceStandardOf(race.distance_km) !== distance) continue;
      const time = best?.official_seconds ?? Infinity;
      // An equal time keeps the earlier day.
      if (
        race.official_seconds < time ||
        (race.official_seconds === time && race.race_date < best!.race_date)
      ) {
        best = race;
      }
    }
    return best ? [{ distance, race: best }] : [];
  });
}

export interface RaceLogSections {
  /** Today or later with no result yet, soonest first. */
  coming: Race[];
  /** Everything else, newest year and newest race first. */
  past: { year: string; races: Race[] }[];
}

export function splitRaceLog(
  races: readonly Race[],
  today: string
): RaceLogSections {
  const isComing = (race: Race) =>
    race.race_date >= today && race.official_seconds === null;
  const coming = races
    .filter(isComing)
    .sort((a, b) => a.race_date.localeCompare(b.race_date));
  const past: RaceLogSections['past'] = [];
  for (const race of races
    .filter((item) => !isComing(item))
    .sort((a, b) => b.race_date.localeCompare(a.race_date))) {
    const year = race.race_date.slice(0, 4);
    const group = past[past.length - 1];
    if (group?.year === year) group.races.push(race);
    else past.push({ year, races: [race] });
  }
  return { coming, past };
}

/** Easy weeks to take before the next plan: common practice, not a rule. */
export function raceRecoveryWeeks(
  distanceKm: number | null | undefined
): number | null {
  if (!distanceKm) return null;
  // 3% over a standard distance is still that distance.
  if (distanceKm <= 10 * (1 + STANDARD_TOLERANCE)) return 1;
  const half = RACE_DISTANCE_METERS.half_marathon / 1000;
  return distanceKm <= half * (1 + STANDARD_TOLERANCE) ? 2 : 3;
}

/** Seconds per kilometre over the official distance, or null. */
export function racePaceSecondsPerKm(race: Race): number | null {
  return race.official_seconds && race.distance_km
    ? race.official_seconds / race.distance_km
    : null;
}
