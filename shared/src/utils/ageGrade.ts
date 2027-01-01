import {
  AGE_GRADE_DISTANCES_KM,
  AGE_GRADE_FIRST_AGE,
  AGE_GRADE_TABLES,
} from './ageGradeTables.ts';

export type AgeGradeSex = 'male' | 'female';

/** The tables only know these two; anything else is null and the person chooses. */
export function ageGradeSexFromGender(
  gender: string | null | undefined
): AgeGradeSex | null {
  const value = gender?.trim().toLowerCase();
  return value === 'male' || value === 'female' ? value : null;
}

/** Whole years on a day, both YYYY-MM-DD. */
export function ageOnDay(dateOfBirth: string, day: string): number | null {
  const born = /^(\d{4})-(\d{2}-\d{2})/.exec(dateOfBirth);
  const on = /^(\d{4})-(\d{2}-\d{2})/.exec(day);
  if (!born || !on) return null;
  return Number(on[1]) - Number(born[1]) - (on[2]! < born[2]! ? 1 : 0);
}

/** The score itself: the age standard over the time taken, as a whole percent. */
export function ageGradePercentFrom(
  openSeconds: number,
  factor: number,
  seconds: number
): number {
  return Math.round((openSeconds / factor / seconds) * 100);
}

/** A distance this close to a listed one is that distance (42.20 stored for 42.195). */
const DISTANCE_TOLERANCE_KM = 0.01;

/**
 * The best time for an age over a distance between 5 km and the marathon,
 * reading between the listed distances on a logarithmic scale, as the tables'
 * authors do.
 */
function ageStandardSeconds(
  sex: AgeGradeSex,
  age: number,
  distanceKm: number
): number | null {
  const table = AGE_GRADE_TABLES[sex];
  const factors = table.factors[age - AGE_GRADE_FIRST_AGE];
  if (!factors) return null;
  const distances: readonly number[] = AGE_GRADE_DISTANCES_KM;
  const upper = distances.findIndex(
    (km) => km >= distanceKm - DISTANCE_TOLERANCE_KM
  );
  if (upper < 0) return null;
  const standard = (index: number) =>
    table.openSeconds[index]! / factors[index]!;
  if (Math.abs(distances[upper]! - distanceKm) < DISTANCE_TOLERANCE_KM) {
    return standard(upper);
  }
  if (upper === 0) return null;
  const low = distances[upper - 1]!;
  const share = Math.log(distanceKm / low) / Math.log(distances[upper]! / low);
  return standard(upper - 1) * (1 - share) + standard(upper) * share;
}

export interface AgeGradeInput {
  sex: AgeGradeSex;
  /** YYYY-MM-DD */
  dateOfBirth: string;
  /** YYYY-MM-DD: age is the one on race day. */
  raceDate: string;
  distanceKm: number;
  seconds: number;
  surface: 'road' | 'trail' | 'track';
}

/**
 * Null when the tables have nothing to say: they cover road races from 5 km to
 * the marathon only.
 */
export function ageGradePercent(input: AgeGradeInput): number | null {
  if (input.surface !== 'road' || input.seconds <= 0) return null;
  const age = ageOnDay(input.dateOfBirth, input.raceDate);
  if (age === null) return null;
  const standard = ageStandardSeconds(input.sex, age, input.distanceKm);
  return standard === null
    ? null
    : ageGradePercentFrom(standard, 1, input.seconds);
}

/**
 * A race's age grade, or null when there is no result, no date of birth or the
 * tables do not cover it. Takes the race as the log holds it.
 */
export function raceAgeGrade(
  race: {
    race_date: string;
    distance_km: number | null;
    official_seconds: number | null;
    surface: AgeGradeInput['surface'];
  },
  dateOfBirth: string | null | undefined,
  sex: AgeGradeSex
): number | null {
  if (!race.official_seconds || !race.distance_km || !dateOfBirth) return null;
  return ageGradePercent({
    sex,
    dateOfBirth,
    raceDate: race.race_date,
    distanceKm: race.distance_km,
    seconds: race.official_seconds,
    surface: race.surface,
  });
}
